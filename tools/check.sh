#!/usr/bin/env bash
# Runs project commands inside a resource-capped container, one at a time.
# Usage: tools/check.sh <install|typecheck|lint|build|test-server|test-server-embedded|test-web|test-connectors|test-matrix|test-mail|test-dav|run> [args...]
#   tools/check.sh test-server people        # only test files matching "people"
#   tools/check.sh test-server-embedded      # the same server tests on the embedded database (PGlite), no PostgreSQL
#   PHILOTES_CHECK_MOUNT=/some/dir tools/check.sh run ...   # also mounts that host folder, at the same path
#   tools/check.sh run npm view fastify version
#   tools/check.sh test-matrix               # the tests that need a Matrix homeserver (a throwaway one is started)
#   PHILOTES_WITH_MATRIX=1 tools/check.sh run node probe.mjs   # any command, with the throwaway homeserver up
#   tools/check.sh test-mail                 # the tests that need an IMAP/SMTP server (a throwaway one is started)
#   PHILOTES_WITH_MAIL=1 tools/check.sh run node probe.mjs     # any command, with the throwaway mail server up
#   tools/check.sh test-dav                  # the tests that need a CalDAV/CardDAV server (a throwaway one is started)
#   PHILOTES_WITH_DAV=1 tools/check.sh run node probe.mjs      # any command, with the throwaway DAV server up
# Why a wrapper: the development machine also hosts unrelated production
# services, so every build/test runs with a memory ceiling, on fixed CPU
# cores, behind a lock (never two heavy runs at once).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMG="${PHILOTES_NODE_IMAGE:-node:24.22.3}"
PG_IMG="${PHILOTES_PG_IMAGE:-postgres:18.7-alpine}"
NET="philotes-dev"
DB="philotes-dev-db"
# Pinned by digest (Synapse 1.167.0): the tests talk to a real homeserver.
MX_IMG="${PHILOTES_SYNAPSE_IMAGE:-ghcr.io/element-hq/synapse@sha256:e2fe2a5087ace65923dee10611996212f56219bccc56888e3585b95426dd0044}"
MX="philotes-dev-matrix"
MX_NAME="philotes.test"
MX_SECRET="philotes-dev-only-registration-secret"
# Pinned by digest (GreenMail standalone 2.1.17): the tests talk to a real IMAP and SMTP server.
MAIL_IMG="${PHILOTES_GREENMAIL_IMAGE:-greenmail/standalone@sha256:5ea864820ea8f3ab478c816690ca5c7aded46f57d063100daf28a74ec785f103}"
MAIL="philotes-dev-mail"
MAIL_PASSWORD="philotes-dev-only"
# Pinned by digest (Radicale 3.9.3): the tests talk to a real CalDAV and CardDAV server.
DAV_IMG="${PHILOTES_RADICALE_IMAGE:-tomsquest/docker-radicale@sha256:8f25c3b88ec5993184590434d3c13f6c9f9717be96e386aa3b50b4feca8487d1}"
DAV="philotes-dev-dav"
MEM="${PHILOTES_CHECK_MEM:-4g}"
CPUSET="${PHILOTES_CHECK_CPUSET:-4-7}"
RUN_TIMEOUT="${PHILOTES_CHECK_TIMEOUT:-15m}"
LOCK="${TMPDIR:-/tmp}/philotes-check.lock"

cmd="${1:-}"; shift || true
case "$cmd" in
  install)     inner="npm install" ;;
  typecheck)   inner="npm run typecheck" ;;
  lint)        inner="npm run lint" ;;
  build)       inner="npm run build" ;;
  test-server) inner="npm run test -w server -- ${*:-}" ;;
  # No TEST_DATABASE_URL: a test that reached for PostgreSQL would fail instead of passing unnoticed.
  test-server-embedded) inner="env -u TEST_DATABASE_URL PHILOTES_TEST_DB=embedded npm run test -w server -- ${*:-}" ;;
  test-web)    inner="npm run test -w web -- ${*:-}" ;;
  test-connectors) inner="npm run test -w @philotes/connector-whatsapp -- ${*:-}" ;;
  test-matrix) inner="npm run test:matrix -w server -- ${*:-}" ;;
  test-mail)   inner="npm run test:mail -w server -- ${*:-}" ;;
  test-dav)    inner="npm run test:dav -w server -- ${*:-}" ;;
  run)         inner="$*" ;;
  *) echo "usage: tools/check.sh <install|typecheck|lint|build|test-server|test-server-embedded|test-web|test-connectors|test-matrix|test-mail|test-dav|run> [args]" >&2; exit 2 ;;
esac

exec 9>"$LOCK"
if ! flock -w 1500 9; then echo "check.sh: another run held the lock for 25 min; giving up" >&2; exit 75; fi

# Refuse to start when the host is short on memory (ceiling + 3 GB headroom).
avail_kb=$(awk '/MemAvailable/ {print $2}' /proc/meminfo)
need_kb=$(( (${MEM%g} + 3) * 1024 * 1024 ))
if [ "$avail_kb" -lt "$need_kb" ]; then
  echo "check.sh: not enough free memory (${avail_kb} kB available, need ${need_kb} kB); try again later" >&2; exit 75
fi

docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
if [ "$cmd" = "test-server" ] || [ "$cmd" = "test-connectors" ] || [ "$cmd" = "test-matrix" ] || [ "$cmd" = "test-mail" ] || [ "$cmd" = "test-dav" ] || [ "$cmd" = "run" ]; then
  if ! docker inspect -f '{{.State.Running}}' "$DB" 2>/dev/null | grep -q true; then
    docker rm -f "$DB" >/dev/null 2>&1 || true
    # Throwaway development database: data lives in memory, no published
    # port, reachable only on the philotes-dev network. Not for real data.
    docker run -d --name "$DB" --network "$NET" \
      --cpuset-cpus "$CPUSET" --cpus 2 --memory 768m --memory-swap 768m --oom-score-adj 1000 \
      --tmpfs /var/lib/postgresql:rw,size=512m \
      -e POSTGRES_USER=philotes -e POSTGRES_PASSWORD=philotes-dev-only -e POSTGRES_DB=philotes_test \
      "$PG_IMG" >/dev/null
    for _ in $(seq 1 30); do
      docker exec "$DB" pg_isready -U philotes -d philotes_test >/dev/null 2>&1 && break
      sleep 1
    done
  fi
fi

with_matrix=0
if [ "$cmd" = "test-matrix" ] || [ "${PHILOTES_WITH_MATRIX:-0}" = "1" ]; then
  with_matrix=1
  docker rm -f "$MX" >/dev/null 2>&1 || true
  # Throwaway homeserver: everything in memory, no published port, no federation, rate limits off
  # (tests send in bursts). Removed when this run ends. Not for real data.
  mx_config=$(cat <<YAML
server_name: "$MX_NAME"
pid_file: /data/homeserver.pid
listeners:
  - port: 8008
    type: http
    bind_addresses: ["0.0.0.0"]
    resources: [{names: [client], compress: false}]
database: {name: sqlite3, args: {database: /data/homeserver.db}}
media_store_path: /data/media_store
signing_key_path: /data/signing.key
registration_shared_secret: "$MX_SECRET"
macaroon_secret_key: "philotes-dev-only-macaroon"
form_secret: "philotes-dev-only-form"
report_stats: false
trusted_key_servers: []
max_upload_size: 50M
rc_message: {per_second: 1000, burst_count: 1000}
rc_registration: {per_second: 1000, burst_count: 1000}
rc_login:
  address: {per_second: 1000, burst_count: 1000}
  account: {per_second: 1000, burst_count: 1000}
  failed_attempts: {per_second: 1000, burst_count: 1000}
rc_joins:
  local: {per_second: 1000, burst_count: 1000}
  remote: {per_second: 1000, burst_count: 1000}
rc_invites:
  per_room: {per_second: 1000, burst_count: 1000}
  per_user: {per_second: 1000, burst_count: 1000}
  per_issuer: {per_second: 1000, burst_count: 1000}
YAML
)
  docker run -d --name "$MX" --network "$NET" \
    --cpuset-cpus "$CPUSET" --cpus 2 --memory 1g --memory-swap 1g --oom-score-adj 1000 \
    --user 991:991 --tmpfs /data:rw,size=256m,uid=991,gid=991 -e MX_CONFIG="$mx_config" \
    --entrypoint sh "$MX_IMG" -c 'printf "%s\n" "$MX_CONFIG" > /data/homeserver.yaml && python -m synapse.app.homeserver -c /data/homeserver.yaml --generate-keys && exec python -m synapse.app.homeserver -c /data/homeserver.yaml' >/dev/null
  mx_up=0
  for _ in $(seq 1 60); do
    if docker exec "$MX" curl -fsS http://localhost:8008/health >/dev/null 2>&1; then mx_up=1; break; fi
    sleep 1
  done
  if [ "$mx_up" != 1 ]; then
    echo "check.sh: the throwaway Matrix homeserver did not start:" >&2; docker logs --tail 20 "$MX" >&2 || true
    docker rm -f "$MX" >/dev/null 2>&1 || true; exit 1
  fi
fi

with_mail=0
if [ "$cmd" = "test-mail" ] || [ "${PHILOTES_WITH_MAIL:-0}" = "1" ]; then
  with_mail=1
  docker rm -f "$MAIL" >/dev/null 2>&1 || true
  # Throwaway mail server: everything in memory, no published port, removed when this run ends.
  # Accounts ana@, bob@ and carol@example.com log in with their address; more can be made through
  # its HTTP API on port 8080. It accepts connections a moment before its accounts exist, so the
  # tests retry their first login. Not for real data.
  docker run -d --name "$MAIL" --network "$NET" \
    --cpuset-cpus "$CPUSET" --cpus 1 --memory 512m --memory-swap 512m --oom-score-adj 1000 \
    -e JAVA_OPTS="-Xmx256m -Djava.net.preferIPv4Stack=true" \
    -e GREENMAIL_OPTS="-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=ana:${MAIL_PASSWORD}@example.com,bob:${MAIL_PASSWORD}@example.com,carol:${MAIL_PASSWORD}@example.com -Dgreenmail.users.login=email" \
    "$MAIL_IMG" >/dev/null
  mail_up=0
  for _ in $(seq 1 60); do
    if docker logs "$MAIL" 2>&1 | grep -q "Starting GreenMail API server"; then mail_up=1; break; fi
    sleep 1
  done
  if [ "$mail_up" != 1 ]; then
    echo "check.sh: the throwaway mail server did not start:" >&2; docker logs --tail 20 "$MAIL" >&2 || true
    docker rm -f "$MAIL" >/dev/null 2>&1 || true; exit 1
  fi
fi

with_dav=0
if [ "$cmd" = "test-dav" ] || [ "${PHILOTES_WITH_DAV:-0}" = "1" ]; then
  with_dav=1
  docker rm -f "$DAV" >/dev/null 2>&1 || true
  # Throwaway calendar and contacts server: everything in memory, no published port, removed when
  # this run ends. Accounts ana@, bob@ and carol@example.com log in with their address; each one's
  # home is /<address>/ and starts empty (tests create their calendars and address books).
  dav_config=$(printf '[server]\nhosts = 0.0.0.0:5232\n[auth]\ntype = htpasswd\nhtpasswd_filename = /tmp/users\nhtpasswd_encryption = plain\n[storage]\nfilesystem_folder = /data/collections\n[logging]\nlevel = warning\n')
  dav_users=$(printf 'ana@example.com:%s\nbob@example.com:%s\ncarol@example.com:%s\n' "$MAIL_PASSWORD" "$MAIL_PASSWORD" "$MAIL_PASSWORD")
  docker run -d --name "$DAV" --network "$NET" \
    --cpuset-cpus "$CPUSET" --cpus 1 --memory 256m --memory-swap 256m --oom-score-adj 1000 \
    --user 2999:2999 --tmpfs /data:rw,size=64m,mode=1777 --tmpfs /tmp:rw,size=8m,mode=1777 \
    -e DAV_CONFIG="$dav_config" -e DAV_USERS="$dav_users" \
    --entrypoint sh "$DAV_IMG" -c 'printf "%s\n" "$DAV_CONFIG" > /tmp/config && printf "%s\n" "$DAV_USERS" > /tmp/users && exec /venv/bin/radicale --config /tmp/config' >/dev/null
  dav_up=0
  for _ in $(seq 1 30); do
    if docker exec "$DAV" python3 -c 'import socket; socket.create_connection(("127.0.0.1", 5232), 1)' >/dev/null 2>&1; then dav_up=1; break; fi
    sleep 1
  done
  if [ "$dav_up" != 1 ]; then
    echo "check.sh: the throwaway DAV server did not start:" >&2; docker logs --tail 20 "$DAV" >&2 || true
    docker rm -f "$DAV" >/dev/null 2>&1 || true; exit 1
  fi
fi

mkdir -p "$ROOT/.cache/npm" "$ROOT/.cache/home"
extra_mount=()
if [ -n "${PHILOTES_CHECK_MOUNT:-}" ]; then
  case "$PHILOTES_CHECK_MOUNT" in /*) ;; *) echo "check.sh: PHILOTES_CHECK_MOUNT must be an absolute path" >&2; exit 2 ;; esac
  [ -d "$PHILOTES_CHECK_MOUNT" ] || { echo "check.sh: $PHILOTES_CHECK_MOUNT is not a directory" >&2; exit 2; }
  extra_mount=(-v "$PHILOTES_CHECK_MOUNT:$PHILOTES_CHECK_MOUNT")
fi
name="philotes-check-$$"
set +e
timeout --kill-after=30s "$RUN_TIMEOUT" docker run --rm --init --name "$name" --network "$NET" \
  --cpuset-cpus "$CPUSET" --cpus 3 --memory "$MEM" --memory-swap "$MEM" --oom-score-adj 1000 \
  --user "$(id -u):$(id -g)" \
  -e HOME=/app/.cache/home -e npm_config_cache=/app/.cache/npm -e CI=1 \
  -e NODE_OPTIONS="--max-old-space-size=3072" \
  -e TEST_DATABASE_URL="postgres://philotes:philotes-dev-only@${DB}:5432/philotes_test" \
  -e SECRET_KEY="philotes-dev-only-secret-key-not-for-real-data" -e DATA_DIR=/tmp \
  -e TEST_MATRIX_URL="$([ "$with_matrix" = 1 ] && echo "http://${MX}:8008")" -e TEST_MATRIX_SERVER_NAME="$MX_NAME" -e TEST_MATRIX_REGISTRATION_SECRET="$MX_SECRET" \
  -e TEST_MAIL_HOST="$([ "$with_mail" = 1 ] && echo "$MAIL")" -e TEST_MAIL_PASSWORD="$MAIL_PASSWORD" \
  -e TEST_DAV_URL="$([ "$with_dav" = 1 ] && echo "http://${DAV}:5232")" -e TEST_DAV_PASSWORD="$MAIL_PASSWORD" \
  -v "$ROOT":/app ${extra_mount[@]+"${extra_mount[@]}"} -w /app "$IMG" sh -c "$inner"
rc=$?
set -e
if [ "$with_matrix" = 1 ]; then docker rm -f "$MX" >/dev/null 2>&1 || true; fi
if [ "$with_mail" = 1 ]; then docker rm -f "$MAIL" >/dev/null 2>&1 || true; fi
if [ "$with_dav" = 1 ]; then docker rm -f "$DAV" >/dev/null 2>&1 || true; fi
if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then
  docker rm -f "$name" >/dev/null 2>&1 || true
  echo "check.sh: run killed (exit $rc): time limit $RUN_TIMEOUT or memory ceiling $MEM" >&2
fi
exit $rc

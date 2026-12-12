#!/usr/bin/env bash
# Runs project commands inside a resource-capped container, one at a time.
# Usage: tools/check.sh <install|typecheck|lint|build|test-server|test-web|test-connectors|run> [args...]
#   tools/check.sh test-server people        # only test files matching "people"
#   tools/check.sh run npm view fastify version
# Why a wrapper: the development machine also hosts unrelated production
# services, so every build/test runs with a memory ceiling, on fixed CPU
# cores, behind a lock (never two heavy runs at once).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMG="${PHILOTES_NODE_IMAGE:-node:24.22.3}"
PG_IMG="${PHILOTES_PG_IMAGE:-postgres:18.7-alpine}"
NET="philotes-dev"
DB="philotes-dev-db"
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
  test-web)    inner="npm run test -w web -- ${*:-}" ;;
  test-connectors) inner="npm run test -w @philotes/connector-whatsapp -- ${*:-}" ;;
  run)         inner="$*" ;;
  *) echo "usage: tools/check.sh <install|typecheck|lint|build|test-server|test-web|test-connectors|run> [args]" >&2; exit 2 ;;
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
if [ "$cmd" = "test-server" ] || [ "$cmd" = "test-connectors" ] || [ "$cmd" = "run" ]; then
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

mkdir -p "$ROOT/.cache/npm" "$ROOT/.cache/home"
name="philotes-check-$$"
set +e
timeout --kill-after=30s "$RUN_TIMEOUT" docker run --rm --init --name "$name" --network "$NET" \
  --cpuset-cpus "$CPUSET" --cpus 3 --memory "$MEM" --memory-swap "$MEM" --oom-score-adj 1000 \
  --user "$(id -u):$(id -g)" \
  -e HOME=/app/.cache/home -e npm_config_cache=/app/.cache/npm -e CI=1 \
  -e NODE_OPTIONS="--max-old-space-size=3072" \
  -e TEST_DATABASE_URL="postgres://philotes:philotes-dev-only@${DB}:5432/philotes_test" \
  -e SECRET_KEY="philotes-dev-only-secret-key-not-for-real-data" -e DATA_DIR=/tmp \
  -v "$ROOT":/app -w /app "$IMG" sh -c "$inner"
rc=$?
set -e
if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then
  docker rm -f "$name" >/dev/null 2>&1 || true
  echo "check.sh: run killed (exit $rc): time limit $RUN_TIMEOUT or memory ceiling $MEM" >&2
fi
exit $rc

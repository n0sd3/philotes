#!/usr/bin/env bash
# Prepares the optional Matrix bridges of Philotes: Synapse and one mautrix bridge per network.
# Run it from the repository, after the base installation (.env with DB_PASSWORD and SECRET_KEY), once per network:
#   tools/bridges-setup.sh instagram discord
#   tools/bridges-setup.sh messenger telegram
#   docker compose up -d
# Networks: instagram, messenger, discord, telegram.
#
# Idempotent: it creates only what is missing and never overwrites a secret, a database or a config that exists.
# It needs only Docker (with Compose v2) and bash: secrets come from /dev/urandom, configs are written and edited
# inside the Synapse and bridge images (python, yq). It never prints a secret.
#
# Telegram needs the owner's own API id and hash (https://my.telegram.org, "API development tools"). Put them in .env as
# MATRIX_TELEGRAM_API_ID and MATRIX_TELEGRAM_API_HASH, or type them when asked; without them Telegram is skipped.
#
# What it does: writes the MATRIX_* variables, COMPOSE_FILE and COMPOSE_PROFILES into .env; creates the database role
# philotes_matrix and the databases synapse (collation C) and mautrix_<network> in the existing db service; writes
# Synapse's homeserver.yaml and signing key into its volume; generates each bridge's config.yaml from the image's own
# example, edits it, generates its appservice registration and copies that into Synapse's volume.
# DOCKER and ENV_FILE may be overridden (used to dry-run the script with a stub).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
DOCKER="${DOCKER:-docker}"
ALL_NETWORKS="instagram messenger discord telegram"

die() { echo "bridges-setup: $*" >&2; exit 1; }
say() { echo "bridges-setup: $*"; }

compose() {
  "$DOCKER" compose --project-directory "$ROOT" --env-file "$ENV_FILE" \
    -f "$ROOT/docker-compose.yml" -f "$ROOT/docker-compose.bridges.yml" "$@"
}

# network -> compose service, appservice id (also the ghost prefix and bot name), port, binary, bridge API
network_info() {
  case "$1" in
    instagram) SERVICE=mautrix-instagram AS_ID=instagram PORT=29336 BIN=mautrix-meta API=v3 ;;
    messenger) SERVICE=mautrix-messenger AS_ID=facebook PORT=29335 BIN=mautrix-meta API=v3 ;;
    discord) SERVICE=mautrix-discord AS_ID=discord PORT=29334 BIN=mautrix-discord API=v1 ;;
    telegram) SERVICE=mautrix-telegram AS_ID=telegram PORT=29337 BIN=mautrix-telegram API=v3 ;;
    *) return 1 ;;
  esac
}

rand_hex() { od -An -vtx1 -N32 /dev/urandom | tr -d ' \n'; }

# The last KEY= line wins, as in Compose; surrounding quotes and a trailing CR are dropped.
env_get() {
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  case "$line" in
    \"*\") line="${line#\"}"; line="${line%\"}" ;;
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
  esac
  printf '%s' "$line"
}

# Replaces the first KEY= line (an empty one copied from .env.example included), drops repeats, or appends.
# Written to a private temporary file and moved, so .env is never half written and ends up readable only by its owner.
env_put() {
  local key="$1" value="$2" tmp="$ENV_FILE.tmp.$$" line done=0
  (
    umask 077
    {
      while IFS= read -r line || [ -n "$line" ]; do
        if [[ "$line" == "$key="* ]]; then
          [ "$done" = 1 ] && continue
          line="$key=$value"
          done=1
        fi
        printf '%s\n' "$line"
      done < "$ENV_FILE"
      [ "$done" = 1 ] || printf '%s=%s\n' "$key" "$value"
    } > "$tmp"
  )
  mv "$tmp" "$ENV_FILE"
}

env_default() {
  if [ -z "$(env_get "$1")" ]; then
    env_put "$1" "$2"
    say ".env: $1 added"
  fi
}

# Adds an item to a separated list in .env (MATRIX_CHANNELS, COMPOSE_PROFILES, COMPOSE_FILE); never removes one.
env_list_add() {
  local key="$1" item="$2" sep="$3" current
  current="$(env_get "$key")"
  [[ "$current" =~ ^[A-Za-z0-9._:,/-]*$ ]] || die "$key in .env must be a plain list (no quotes, spaces or comments on the line)"
  case "$sep$current$sep" in *"$sep$item$sep"*) return 0 ;; esac
  env_put "$key" "${current:+$current$sep}$item"
  say ".env: $item added to $key"
}

# ---------------------------------------------------------------- checks
[ "$#" -gt 0 ] || die "usage: tools/bridges-setup.sh <instagram|messenger|discord|telegram>..."
NETWORKS=""
for n in "$@"; do
  network_info "$n" || die "unknown network '$n' (use: $ALL_NETWORKS)"
  case " $NETWORKS " in *" $n "*) ;; *) NETWORKS="$NETWORKS $n" ;; esac
done

command -v "$DOCKER" >/dev/null 2>&1 || die "Docker is not installed"
"$DOCKER" compose version >/dev/null 2>&1 || die "Docker Compose v2 ('docker compose') is not available"
[ -f "$ROOT/docker-compose.bridges.yml" ] || die "docker-compose.bridges.yml is missing"
[ -f "$ENV_FILE" ] || die "$ENV_FILE does not exist: finish the base installation first (README, Instalação)"
[ -n "$(env_get DB_PASSWORD)" ] && [ -n "$(env_get SECRET_KEY)" ] ||
  die "set DB_PASSWORD and SECRET_KEY in $ENV_FILE first (README, Instalação)"

# One run at a time: two runs would both read .env, and the last one to write would drop the other's network or secret.
LOCK_DIR="$ENV_FILE.bridges-setup.lock"
mkdir "$LOCK_DIR" 2>/dev/null || die "another bridges-setup is running (if none is, remove the folder $LOCK_DIR)"
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

# ---------------------------------------------------------------- Telegram keys
TG_API_ID=""
TG_API_HASH=""
case " $NETWORKS " in
  *" telegram "*)
    TG_API_ID="$(env_get MATRIX_TELEGRAM_API_ID)"
    TG_API_HASH="$(env_get MATRIX_TELEGRAM_API_HASH)"
    if { [ -z "$TG_API_ID" ] || [ -z "$TG_API_HASH" ]; } && [ -t 0 ]; then
      echo "Telegram needs your own API id and hash: log in at https://my.telegram.org, open"
      echo "'API development tools' and create an application (any name). Leave empty to skip Telegram."
      read -r -p "api_id: " TG_API_ID
      if [ -n "$TG_API_ID" ]; then read -r -s -p "api_hash (not shown): " TG_API_HASH; echo; fi
    fi
    if [[ "$TG_API_ID" =~ ^[0-9]{1,12}$ ]] && [[ "$TG_API_HASH" =~ ^[0-9a-f]{32}$ ]]; then
      env_default MATRIX_TELEGRAM_API_ID "$TG_API_ID"
      env_default MATRIX_TELEGRAM_API_HASH "$TG_API_HASH"
    else
      say "Telegram skipped: MATRIX_TELEGRAM_API_ID (digits) and MATRIX_TELEGRAM_API_HASH (32 hex characters)"
      say "  from https://my.telegram.org are missing or malformed in .env. Add them and run this again."
      NETWORKS="${NETWORKS/ telegram/}"
    fi
    ;;
esac
[ -n "${NETWORKS// /}" ] || die "nothing to set up"

# ---------------------------------------------------------------- secrets and names
env_default MATRIX_SERVER_NAME "philotes.local"
env_default MATRIX_REGISTRATION_SECRET "$(rand_hex)"
env_default MATRIX_PROVISIONING_SECRET "$(rand_hex)"
env_default MATRIX_DB_PASSWORD "$(rand_hex)"

SERVER_NAME="$(env_get MATRIX_SERVER_NAME)"
[[ "$SERVER_NAME" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] ||
  die "MATRIX_SERVER_NAME must be lower-case letters, digits, dots and dashes"
# The bridges' sample configs use example.com; a config still on it is taken for one that was never adjusted.
[ "$SERVER_NAME" != "example.com" ] || die "MATRIX_SERVER_NAME cannot be example.com"
MATRIX_REGISTRATION_SECRET="$(env_get MATRIX_REGISTRATION_SECRET)"
MATRIX_PROVISIONING_SECRET="$(env_get MATRIX_PROVISIONING_SECRET)"
MATRIX_DB_PASSWORD="$(env_get MATRIX_DB_PASSWORD)"
# This script reads .env more simply than Compose does (no inline comments, escapes or interpolation), and the values
# go into YAML unescaped: anything but plain characters would give Synapse and the app two different secrets.
for name in MATRIX_REGISTRATION_SECRET MATRIX_PROVISIONING_SECRET; do
  [[ "${!name}" =~ ^[A-Za-z0-9._-]{16,}$ ]] ||
    die "$name in .env must be 16 or more letters, digits, dots, dashes or underscores (no quotes, spaces or comments on the line)"
done
# Goes into postgres:// URIs and SQL literals unescaped.
[[ "$MATRIX_DB_PASSWORD" =~ ^[A-Za-z0-9]+$ ]] || die "MATRIX_DB_PASSWORD must be letters and digits only"
# Secrets reach containers only through the environment (docker compose run -e NAME), never through arguments.
# Exported names must be the .env names: Compose prefers the shell's value, so a variable called DB_PASSWORD here
# would replace the application's database password in every compose call below.
export MATRIX_PROVISIONING_SECRET MATRIX_DB_PASSWORD TG_API_HASH

# The overlay refuses an empty MATRIX_CHANNELS; until the first bridge is done, the compose calls below get a placeholder.
# A network enters MATRIX_CHANNELS and COMPOSE_PROFILES only after its bridge is ready.
if [ -z "$(env_get MATRIX_CHANNELS)" ]; then export MATRIX_CHANNELS=pending; fi

# ---------------------------------------------------------------- databases
say "starting the database"
compose up -d --wait db >/dev/null

# Synapse refuses any collation but C. Each database belongs to philotes_matrix: on PostgreSQL 15+ only the owner may
# create tables in "public". The bridges never get the credentials of Philotes' own database, and cannot connect to it.
{
  echo "SELECT 'CREATE ROLE philotes_matrix LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'philotes_matrix')\\gexec"
  echo "REVOKE CONNECT ON DATABASE philotes FROM PUBLIC;"
  echo "SELECT 'CREATE DATABASE synapse OWNER philotes_matrix ENCODING ''UTF8'' LOCALE_PROVIDER libc LC_COLLATE ''C'' LC_CTYPE ''C'' TEMPLATE template0' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'synapse')\\gexec"
  for n in $NETWORKS; do
    echo "SELECT 'CREATE DATABASE mautrix_$n OWNER philotes_matrix' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'mautrix_$n')\\gexec"
  done
} | compose exec -T db psql -q -v ON_ERROR_STOP=1 -U philotes -d postgres >/dev/null
# Separate and silent: an error message would echo the statement, password included.
echo "ALTER ROLE philotes_matrix WITH LOGIN PASSWORD '$MATRIX_DB_PASSWORD';" |
  compose exec -T db psql -q -v ON_ERROR_STOP=1 -U philotes -d postgres >/dev/null 2>&1 ||
  die "could not set the password of the database role philotes_matrix"
say "databases ready"

# ---------------------------------------------------------------- Synapse
# Root only for this one-off (the service runs as 991): it writes into the volume and hands it to 991.
ROOT_RUN=(run --rm --no-deps -T --user 0 --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER)

SYNAPSE_INIT='
set -eu
mkdir -p /data/appservices
if [ -s /data/homeserver.yaml ]; then
  cat > /dev/null
else
  (umask 077 && cat > /data/homeserver.yaml.new)
  mv /data/homeserver.yaml.new /data/homeserver.yaml
  echo "bridges-setup: synapse: homeserver.yaml written"
fi
if [ ! -s /data/signing.key ]; then
  python -m synapse.app.homeserver -c /data/homeserver.yaml --generate-keys > /dev/null
  echo "bridges-setup: synapse: signing key generated"
fi
chown 991:991 /data /data/homeserver.yaml /data/signing.key /data/appservices
chmod 600 /data/homeserver.yaml /data/signing.key
'
# Used only when the volume has no homeserver.yaml yet; an existing one is never touched.
compose "${ROOT_RUN[@]}" --entrypoint sh synapse -c "$SYNAPSE_INIT" <<YAML
# Written once by tools/bridges-setup.sh. Client API only, no federation, accounts only through the shared secret.
server_name: "$SERVER_NAME"
report_stats: false
listeners:
  - port: 8008
    type: http
    tls: false
    bind_addresses: ["0.0.0.0"]
    x_forwarded: false
    resources:
      - names: [client]
        compress: false
database:
  name: psycopg2
  args:
    host: db
    port: 5432
    dbname: synapse
    user: philotes_matrix
    password: "$MATRIX_DB_PASSWORD"
    cp_min: 2
    cp_max: 5
media_store_path: /data/media_store
signing_key_path: /data/signing.key
registration_shared_secret: "$MATRIX_REGISTRATION_SECRET"
macaroon_secret_key: "$(rand_hex)"
form_secret: "$(rand_hex)"
enable_registration: false
trusted_key_servers: []
suppress_key_server_warning: true
federation_domain_whitelist: []
url_preview_enabled: false
max_upload_size: 50M
# The only local users are the owner's own connection accounts, so the defaults only get in their way:
# Philotes joins every portal a bridge creates (default: 10 at once, then one per 10 s), a reply with captioned
# photos is several events (default: 0.2/s, burst 10), and every new Discord chat is an invite (default: burst 5).
rc_joins:
  local:
    per_second: 1
    burst_count: 50
rc_message:
  per_second: 10
  burst_count: 50
rc_invites:
  per_user:
    per_second: 1
    burst_count: 20
YAML

# ---------------------------------------------------------------- bridges
# Runs inside the bridge image as root: config from the image's own example, edited with the image's yq, then the
# registration. A config still on the example domain was never adjusted (the bridge ran before this script): redo it.
BRIDGE_INIT='
set -eu
: "${EDIT:?}" "${MATRIX_PROVISIONING_SECRET:?}" "${MATRIX_DB_PASSWORD:?}"
cd /data
if [ -f config.yaml ] && [ "$(yq e ".homeserver.domain" config.yaml)" = "example.com" ]; then
  rm -f config.yaml registration.yaml
fi
if [ ! -f config.yaml ]; then
  if [ "$API" = v1 ]; then cp /opt/mautrix-discord/example-config.yaml config.yaml; else "$BIN" -c config.yaml -e > /dev/null || true; fi
  [ -s config.yaml ] || { echo "bridges-setup: $SERVICE: the image wrote no example config" >&2; exit 1; }
  yq e -i "$EDIT" config.yaml
  rm -f registration.yaml
  echo "bridges-setup: $SERVICE: config.yaml written"
fi
if [ ! -f registration.yaml ]; then
  "$BIN" -g -c config.yaml -r registration.yaml > /dev/null || true
  [ -s registration.yaml ] || { echo "bridges-setup: $SERVICE: no registration generated" >&2; exit 1; }
  echo "bridges-setup: $SERVICE: registration.yaml written"
fi
chown -R 1337:1337 /data
chmod 600 config.yaml registration.yaml
'

# Trap: the bridge writes its registration as root 0600, which Synapse (991) cannot read. A copy owned by 991 goes into
# Synapse's own volume, so Synapse never mounts a bridge volume (they hold the provisioning secret and database password).
COPY_REGISTRATION='
set -eu
f="/data/appservices/$1.yaml"
cat > "$f.new"
if [ ! -s "$f.new" ]; then rm -f "$f.new"; echo "bridges-setup: empty registration for $1" >&2; exit 1; fi
if cmp -s "$f.new" "$f"; then rm -f "$f.new"; else mv "$f.new" "$f"; : > /data/appservices/.reload; echo REGISTRATION_CHANGED; fi
chown 991:991 "$f"
chmod 600 "$f"
'

COMMON_EDIT='
  .homeserver.address = "http://synapse:8008" |
  .homeserver.domain = "'"$SERVER_NAME"'" |
  .logging.min_level = "info" |
  .logging.writers |= map(select(.type != "file"))'

for n in $NETWORKS; do
  network_info "$n"
  DB_URI='"postgres://philotes_matrix:" + strenv(MATRIX_DB_PASSWORD) + "@db/mautrix_'"$n"'?sslmode=disable"'
  if [ "$API" = v1 ]; then
    # mautrix-discord (bridge v1): database, permissions and provisioning live under appservice/bridge.
    EDIT="$COMMON_EDIT"' |
      .appservice.address = "http://'"$SERVICE:$PORT"'" |
      .appservice.hostname = "0.0.0.0" |
      .appservice.port = '"$PORT"' |
      .appservice.id = "'"$AS_ID"'" |
      .appservice.bot.username = "'"$AS_ID"'bot" |
      .appservice.database.type = "postgres" |
      .appservice.database.uri = '"$DB_URI"' |
      .bridge.username_template = "'"$AS_ID"'_{{.}}" |
      .bridge.permissions = {"'"$SERVER_NAME"'": "user"} |
      .bridge.provisioning.prefix = "/_matrix/provision" |
      .bridge.provisioning.shared_secret = strenv(MATRIX_PROVISIONING_SECRET) |
      .bridge.federate_rooms = false |
      .bridge.encryption.allow = false |
      .bridge.double_puppet_server_map = {} |
      .bridge.login_shared_secret_map = {} |
      .bridge.backfill.forward_limits.initial = {"dm": 0, "channel": 0, "thread": 0} |
      .bridge.backfill.forward_limits.missed = {"dm": 0, "channel": 0, "thread": 0}'
  else
    # bridgev2 (meta, telegram). Both meta instances default to id "facebook": Synapse refuses two appservices with
    # one id, and the ghost prefix must match the channel, so id, bot and username_template are always explicit.
    EDIT="$COMMON_EDIT"' |
      .appservice.address = "http://'"$SERVICE:$PORT"'" |
      .appservice.hostname = "0.0.0.0" |
      .appservice.port = '"$PORT"' |
      .appservice.id = "'"$AS_ID"'" |
      .appservice.bot.username = "'"$AS_ID"'bot" |
      .appservice.username_template = "'"$AS_ID"'_{{.}}" |
      .database.type = "postgres" |
      .database.uri = '"$DB_URI"' |
      .provisioning.shared_secret = strenv(MATRIX_PROVISIONING_SECRET) |
      .bridge.permissions = {"'"$SERVER_NAME"'": "user"} |
      .bridge.cleanup_on_logout.enabled = true |
      .bridge.cleanup_on_logout.manual.private = "delete" |
      .matrix.federate_rooms = false |
      .encryption.allow = false |
      .backfill.enabled = false |
      .double_puppet.servers = {} |
      .double_puppet.secrets = {}'
    # Without cleanup_on_logout a new login leaves the old portals behind as orphans that silently swallow messages.
    case "$n" in
      instagram | messenger) EDIT="$EDIT"' | .network.thread_backfill.batch_count = 0' ;;
      telegram) EDIT="$EDIT"' | .network.api_id = '"$TG_API_ID"' | .network.api_hash = strenv(TG_API_HASH)' ;;
    esac
  fi
  export EDIT
  say "$SERVICE: preparing (the first run downloads the image)"
  extra_env=()
  if [ "$n" = telegram ]; then extra_env=(-e TG_API_HASH); fi
  compose "${ROOT_RUN[@]}" -e EDIT -e MATRIX_PROVISIONING_SECRET -e MATRIX_DB_PASSWORD "${extra_env[@]}" \
    -e "API=$API" -e "BIN=$BIN" -e "SERVICE=$SERVICE" --entrypoint sh "$SERVICE" -c "$BRIDGE_INIT" < /dev/null

  out="$(compose run --rm --no-deps -T --user 0 --cap-add DAC_OVERRIDE --entrypoint cat "$SERVICE" /data/registration.yaml < /dev/null |
    compose "${ROOT_RUN[@]}" --entrypoint sh synapse -c "$COPY_REGISTRATION" sh "$n")"
  case "$out" in *REGISTRATION_CHANGED*) say "synapse: registration of $SERVICE installed" ;; esac

  # The overlay refuses to load without MATRIX_CHANNELS, so it enters COMPOSE_FILE only once a bridge is ready:
  # a run that failed earlier leaves plain "docker compose" commands working.
  env_list_add MATRIX_CHANNELS "$n" ,
  env_list_add COMPOSE_PROFILES "$n" ,
  env_list_add COMPOSE_FILE docker-compose.yml :
  env_list_add COMPOSE_FILE docker-compose.bridges.yml :
done

# Synapse reads its appservice list only at start. A changed registration leaves a marker in Synapse's volume, which
# Synapse removes when it starts: so a run that was interrupted before this point still gets its restart on the next
# run. All profiles on, so a running synapse is seen whatever .env lists.
if COMPOSE_PROFILES="${ALL_NETWORKS// /,}" compose ps --services --status running 2>/dev/null | grep -qx synapse &&
  COMPOSE_PROFILES="${ALL_NETWORKS// /,}" compose exec -T synapse test -e /data/appservices/.reload < /dev/null; then
  say "restarting synapse to load the new registrations"
  COMPOSE_PROFILES="${ALL_NETWORKS// /,}" compose restart synapse >/dev/null
fi

say "done: $(env_get MATRIX_CHANNELS)"
say "next: docker compose up -d   (from $ROOT; .env now names both compose files and the profiles)"
say "then in Philotes, Connections: add a connection of the network, start it and log in."

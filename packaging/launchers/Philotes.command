#!/bin/sh
# Philotes launcher. Everything stays inside this folder.
cd "$(dirname "$0")" || exit 1
# Opening this file was the owner's decision about the whole folder: without this, macOS may still refuse the
# bundled Node (a downloaded archive marks every file it holds, not only this one).
xattr -dr com.apple.quarantine . 2>/dev/null || true
if [ ! -f runtime/node ] || [ ! -f app/server/dist/main.js ]; then
  echo "Philotes is incomplete: runtime/node or the app folder is missing."
  echo "The archive was probably not extracted completely. Extract it again."
  exit 1
fi
if [ ! -x runtime/node ]; then
  echo "runtime/node lost its permission to run. In this folder, run:  chmod +x runtime/node"
  exit 1
fi
# Settings left in this computer's environment by other programs must not change how Philotes runs:
# without them it uses the database inside this folder and answers only on this computer.
unset DATABASE_URL SECRET_KEY HOST PORT NODE_ENV NODE_OPTIONS TRUST_PROXY WEB_DIST
DATA_DIR="$PWD/data"
PHILOTES_OPEN_BROWSER="${PHILOTES_OPEN_BROWSER:-1}"
export DATA_DIR PHILOTES_OPEN_BROWSER
exec ./runtime/node app/server/dist/main.js

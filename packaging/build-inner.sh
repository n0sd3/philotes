#!/bin/sh
# Runs inside tools/check.sh (node:24.22.3 container, project mounted at /app). Do not run by hand.
# usage: sh packaging/build-inner.sh <version> <platform>...
set -eu
version="$1"; shift
npm run build -w shared && npm run build -w server && npm run build -w web && npm run build -w @philotes/connector-whatsapp
# The WhatsApp connector ships as our code plus a manifest of its packages; the app downloads those when asked (v0.9).
python3 -I packaging/connector-manifest.test.py

rm -rf .cache/portable/stage
mkdir -p .cache/portable/stage/shared .cache/portable/stage/server .cache/portable/stage/web .cache/portable/stage/connectors/whatsapp
cd .cache/portable/stage
cp ../../../package.json ../../../package-lock.json .
cp ../../../shared/package.json shared/; cp ../../../server/package.json server/
cp ../../../web/package.json web/; cp ../../../connectors/whatsapp/package.json connectors/whatsapp/
# Production dependencies of shared + server only: no connector, no dev tools, no install scripts.
npm ci --omit=dev --ignore-scripts -w @philotes/shared -w @philotes/server

# Workspace links become real copies (package.json + dist); the web and connector links are dropped.
rm -f node_modules/@philotes/shared node_modules/@philotes/server node_modules/@philotes/web node_modules/@philotes/connector-whatsapp
mkdir -p node_modules/@philotes/shared
cp ../../../shared/package.json node_modules/@philotes/shared/; cp -r ../../../shared/dist node_modules/@philotes/shared/dist
cp ../../../shared/package.json shared/; cp -r ../../../shared/dist shared/dist
cp ../../../server/package.json server/; cp -r ../../../server/dist server/dist
rm -rf web connectors; mkdir web; cp -r ../../../web/dist web/dist
# The connector's own code and the list of its packages, none of the packages themselves (libsignal is GPL-3.0).
mkdir -p connectors/whatsapp/scripts
cp ../../../connectors/whatsapp/package.json ../../../connectors/whatsapp/README.md ../../../connectors/whatsapp/LICENSE connectors/whatsapp/
cp -r ../../../connectors/whatsapp/dist connectors/whatsapp/dist
cp ../../../connectors/whatsapp/scripts/patch-lib.mjs connectors/whatsapp/scripts/
python3 -I ../../../packaging/connector-manifest.py ../../../package-lock.json connectors/whatsapp/component-manifest.json
rm -f package-lock.json
echo "node_modules/@philotes:"; ls -la node_modules/@philotes
if [ -n "$(find . -type l ! -path '*/.bin/*')" ]; then echo "symlinks left in the stage:" >&2; find . -type l ! -path '*/.bin/*' >&2; exit 1; fi
for bad in libzapitu-rf libsignal typescript vitest vite eslint drizzle-kit; do
  if [ -e "node_modules/$bad" ]; then echo "unexpected package in the stage: $bad" >&2; exit 1; fi
done
cd ../../..
python3 packaging/assemble.py "$version" .cache/portable/stage dist-portable "$@"

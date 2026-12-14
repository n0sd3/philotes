#!/usr/bin/env bash
# Runs the linux-x64 portable folder in a container with NO Node, NO network, and probes it.
# usage: packaging/verify-linux.sh        (after tools/portable.sh linux-x64; exit 0 = every check passed)
# Checks: starts, /api/v1/health 200, GET / is the web app, a second start says "already running" and exits 0,
# files appear only under data/ (inside the folder: the rest of the machine is not watched), SIGTERM and SIGHUP
# stop it cleanly (exit 0), a database exists under data/db, a restart keeps the same secret.key.
set -uo pipefail
cd "$(dirname "$0")/.."
src="${PHILOTES_VERIFY_SRC:-$(ls dist-portable/Philotes-*-linux-x64.tar.gz | head -1)}"
# A scratch copy inside the repository (.cache/ is git-ignored), removed and recreated on every run.
work="$PWD/.cache/portable/verify"
IMG="${PHILOTES_VERIFY_IMAGE:-debian:bookworm-slim}"
[ -n "$src" ] || { echo "no linux-x64 archive in dist-portable/; run tools/portable.sh linux-x64" >&2; exit 2; }
# The archive itself, as a user would unpack it (modes and layout included); a folder is accepted for debugging.
rm -rf -- "$work"; mkdir -p "$work"
if [ -d "$src" ]; then cp -a "$src" "$work/Philotes"; else tar -xzf "$src" -C "$work"; fi
docker image inspect "$IMG" >/dev/null 2>&1 || docker pull "$IMG" >/dev/null
docker rm -f philotes-v08-portable-run >/dev/null 2>&1
timeout 240 docker run --rm --network none --cpuset-cpus 4-7 --cpus 2 --memory 2g --memory-swap 2g --oom-score-adj 1000 \
  --name philotes-v08-portable-run --user "$(id -u):$(id -g)" \
  -v "$work/Philotes":/Philotes -v "$PWD/packaging/probe.mjs":/probe.mjs:ro -w /Philotes "$IMG" \
  timeout 200 sh -c '
fail=0
step() { echo "== $*"; }
bad() { echo "CHECK FAILED: $*"; fail=1; }
command -v node >/dev/null 2>&1 && bad "this image has a node of its own"
touch /tmp/marker
step "start 1"
PHILOTES_OPEN_BROWSER=0 ./philotes.sh >/tmp/run1.log 2>&1 &
pid=$!
./runtime/node /probe.mjs /tmp/run1.log || bad "probe 1"
step "second start"
out=$(PHILOTES_OPEN_BROWSER=0 timeout 30 ./philotes.sh 2>&1); rc=$?
echo "$out"; echo "exit $rc"
[ "$rc" = 0 ] || bad "second start exit $rc"
echo "$out" | grep -qi "already" || bad "second start did not say it is already running"
step "files outside data/ changed since start (must be none)"
find /Philotes -newer /tmp/marker ! -path "/Philotes/data" ! -path "/Philotes/data/*" ! -type d | head -20 | tee /tmp/outside
[ -s /tmp/outside ] && bad "files written outside data/"
cp data/secret.key /tmp/secret.1 2>/dev/null || bad "no data/secret.key"
[ -s data/db/PG_VERSION ] || bad "no database under data/db"
step "SIGTERM"
kill -TERM $pid; wait $pid; rc=$?
echo "exit $rc"; [ "$rc" = 0 ] || bad "SIGTERM exit $rc (expected 0)"
step "start 2 (reuse the data)"
PHILOTES_OPEN_BROWSER=0 ./philotes.sh >/tmp/run2.log 2>&1 &
pid=$!
./runtime/node /probe.mjs /tmp/run2.log || bad "probe 2"
cmp -s data/secret.key /tmp/secret.1 || bad "secret.key changed on restart"
step "SIGHUP (what closing the terminal window sends)"
kill -HUP $pid; wait $pid; rc=$?; echo "exit $rc"; [ "$rc" = 0 ] || bad "SIGHUP exit $rc"
[ -e data/philotes.lock ] && bad "the lock file is still there after the stop"
step "log 1 (ids only, no personal data expected)"; sed -n 1,15p /tmp/run1.log
step "data/"; ls -la data
[ "$fail" = 0 ] && echo "ALL CHECKS PASSED" || echo "SOME CHECKS FAILED"
exit $fail'
rc=$?
docker rm -f philotes-v08-portable-run >/dev/null 2>&1
exit $rc

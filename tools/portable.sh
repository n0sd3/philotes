#!/usr/bin/env bash
# Builds the portable folders and archives under dist-portable/ (git-ignored).
# Usage: tools/portable.sh [linux-x64|win-x64|macos-arm64|macos-x64|all]   (default: all)
# Output: Philotes-<version>-<platform>/ (the folder), its .zip (Windows) or .tar.gz, and SHA256SUMS.txt.
# Everything heavy runs through tools/check.sh (memory ceiling, cores 4-7, one run at a time).
set -euo pipefail
cd "$(dirname "$0")/.."
which="${1:-all}"
case "$which" in
  all) platforms="win-x64 macos-arm64 macos-x64 linux-x64" ;;
  linux-x64|win-x64|macos-arm64|macos-x64) platforms="$which" ;;
  *) echo "usage: tools/portable.sh [linux-x64|win-x64|macos-arm64|macos-x64|all]" >&2; exit 2 ;;
esac
# Version: root package.json if it has one, else server/package.json.
version="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' package.json | head -1)"
[ -n "$version" ] || version="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' server/package.json | head -1)"
[ -n "$version" ] || { echo "portable.sh: no version found" >&2; exit 1; }
exec tools/check.sh run sh packaging/build-inner.sh "$version" $platforms

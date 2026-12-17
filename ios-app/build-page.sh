#!/bin/bash
# Builds the Socratic Review page from anki-socratic/ and puts it in the app as
# Resources/web/index.html (the built-in page). Run before xcodegen / Xcode.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$repo/anki-socratic"
(cd companion/build && npm ci --silent --prefer-offline --no-audit --no-fund)
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app "$work/app" > /dev/null
(cd "$work/app" && zip -qr "$work/app.zip" .)
mkdir -p "$work/dist"
cp -R companion/dist/. "$work/dist/"
OSR_SRC_ZIP="$work/app.zip" OSR_APP_DIR="$work/build-app" OSR_DIST_DIR="$work/dist" node companion/build/build.mjs | tail -1
web="${1:-$here/Resources/web}"
mkdir -p "$web/js"
cp "$work/dist/web/index.html" "$web/index.html"
cp "$work/dist/web/js/colpkg.wasm.js" "$web/js/"
if [ -d "$work/dist/web/oni" ]; then
  rm -rf "$web/oni"
  cp -R "$work/dist/web/oni" "$web/oni"
fi
if [ "$#" -gt 0 ]; then cp "$work/dist/web/sw.js" "$web/"; fi
echo "Built-in page: $web/index.html ($(wc -c < "$web/index.html") bytes)"

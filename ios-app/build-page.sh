#!/bin/bash
# Builds the Socratic Review page from anki-socratic/ and puts it in the app as
# Resources/web/index.html (the built-in page). Run before xcodegen / Xcode.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"
bash "$here/decoder.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$repo/anki-socratic"
(cd companion/build && npm ci --silent)
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app "$work/app" > /dev/null
(cd "$work/app" && zip -qr "$work/app.zip" .)
mkdir -p "$work/dist"
cp -R companion/dist/. "$work/dist/"
OSR_SRC_ZIP="$work/app.zip" OSR_APP_DIR="$work/build-app" OSR_DIST_DIR="$work/dist" node companion/build/build.mjs | tail -1
mkdir -p "$here/Resources/web"
cp "$work/dist/Socratic Review.html" "$here/Resources/web/index.html"
echo "Built-in page: $here/Resources/web/index.html ($(wc -c < "$here/Resources/web/index.html") bytes)"

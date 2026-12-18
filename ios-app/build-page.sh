#!/bin/bash
# Builds the Socratic Review page from anki-socratic/ and puts it in the app as
# Resources/web/index.html (the built-in page) plus its hashed files in web/assets/.
# Run before xcodegen / Xcode.
# With OSR_PREBUILT_WEB set to the web/ folder from anki-socratic/tools/build_release.sh,
# it copies that build instead of building again (CI: every app ships the same bytes).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"
web="${1:-$here/Resources/web}"
if [ -n "${OSR_PREBUILT_WEB:-}" ]; then
  test -s "$OSR_PREBUILT_WEB/index.html"
  rm -rf "$web" && mkdir -p "$web/js"
  cp "$OSR_PREBUILT_WEB/index.html" "$web/index.html"
  cp "$OSR_PREBUILT_WEB/js/colpkg.wasm.js" "$web/js/"
  cp -R "$OSR_PREBUILT_WEB/assets" "$web/assets"
  [ -d "$OSR_PREBUILT_WEB/oni" ] && cp -R "$OSR_PREBUILT_WEB/oni" "$web/oni"
  if [ "$#" -gt 0 ]; then cp "$OSR_PREBUILT_WEB/sw.js" "$web/"; fi
  echo "Built-in page (prebuilt): $web/index.html ($(wc -c < "$web/index.html") bytes)"
  exit 0
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$repo/anki-socratic"
(cd companion/build && npm ci --silent --prefer-offline --no-audit --no-fund)
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app "$work/app" > /dev/null
(cd "$work/app" && zip -qr "$work/app.zip" .)
mkdir -p "$work/dist"
cp -R companion/dist/. "$work/dist/"
OSR_SRC_ZIP="$work/app.zip" OSR_APP_DIR="$work/build-app" OSR_DIST_DIR="$work/dist" node companion/build/build.mjs | tail -1
mkdir -p "$web/js"
cp "$work/dist/web/index.html" "$web/index.html"
cp "$work/dist/web/js/colpkg.wasm.js" "$web/js/"
rm -rf "$web/assets"
cp -R "$work/dist/web/assets" "$web/assets"
if [ -d "$work/dist/web/oni" ]; then
  rm -rf "$web/oni"
  cp -R "$work/dist/web/oni" "$web/oni"
fi
if [ "$#" -gt 0 ]; then cp "$work/dist/web/sw.js" "$web/"; fi
echo "Built-in page: $web/index.html ($(wc -c < "$web/index.html") bytes)"

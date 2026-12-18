#!/bin/bash
# One build of the Socrates page for every device.
#
#   anki-socratic/tools/build_release.sh OUT_DIR
#
# Writes, all from the same build:
#   OUT_DIR/Socratic Review.html   single-file page (Tailscale VM, Safari, "open in browser")
#   OUT_DIR/web/                   hosted page + lazy files (Mac, iPad/iPhone, Windows apps)
#   OUT_DIR/bridge/                the Node bridge folder for the cloud VM, page included
#   OUT_DIR/version.txt            the version shown in Settings > Build
#
# The version is OSR_VERSION if set (CI sets VERSION + run number, e.g. 2.7.41),
# otherwise "<VERSION>-dev". ios-app/build-page.sh and mac-app/build.sh reuse
# OUT_DIR/web when OSR_PREBUILT_WEB points at it, so every app carries these exact bytes.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
pkg="$(cd "$here/.." && pwd)"           # anki-socratic/
repo="$(cd "$pkg/.." && pwd)"
out="${1:?usage: build_release.sh OUT_DIR}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"

export OSR_VERSION="${OSR_VERSION:-$(tr -d '[:space:]' < "$repo/VERSION")-dev}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cd "$pkg"
(cd companion/build && npm ci --silent --prefer-offline --no-audit --no-fund)
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app "$work/app" > /dev/null
(cd "$work/app" && zip -qr "$work/app.zip" .)
mkdir -p "$work/dist"
cp -R companion/dist/. "$work/dist/"
OSR_SRC_ZIP="$work/app.zip" OSR_APP_DIR="$work/build-app" OSR_DIST_DIR="$work/dist" \
  node companion/build/build.mjs | tail -3

rm -rf "$out/web" "$out/bridge"
cp "$work/dist/Socratic Review.html" "$out/Socratic Review.html"
cp -R "$work/dist/web" "$out/web"
# The optional games pack: the app downloads it itself; this file is the offline copy.
cp "$work/dist/Socrates-Games-Pack.osrpack" "$out/Socrates-Games-Pack.osrpack"

# Cloud VM bridge folder: what deploy-to-cloud-vm.sh uploads to ~/socratic-bridge.
mkdir -p "$out/bridge/anki_addon"
for f in socratic-bridge.mjs ankimcp-proxy.mjs anki-headless.py setup-cloud-vm.sh deploy-to-cloud-vm.sh \
         CLOUD_VM_SETUP.md "Start Socratic Review.command" "Start Socratic Review.bat"; do
  [ -f "$work/dist/$f" ] && cp "$work/dist/$f" "$out/bridge/"
done
printf '# Headless Anki sync helpers for Socratic Bridge\n' > "$out/bridge/anki_addon/__init__.py"
cp addon/sync.py addon/cards.py "$out/bridge/anki_addon/"
cp "$out/Socratic Review.html" "$out/bridge/"
cp -R "$out/web" "$out/bridge/web"

echo "$OSR_VERSION" > "$out/version.txt"
echo "Socrates $OSR_VERSION: $out ($(wc -c < "$out/Socratic Review.html") bytes single-file)"

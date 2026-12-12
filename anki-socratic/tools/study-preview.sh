#!/bin/bash
# Run npm ci in companion/build first.
set -eo pipefail
cd "$(dirname "$0")/.."
out="$PWD/../StudyBuild"
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app "$work/app" >/dev/null
(cd "$work/app" && zip -qr "$work/src.zip" .)
cp -R companion/dist "$work/dist"
OSR_SRC_ZIP="$work/src.zip" OSR_APP_DIR="$work/build" OSR_DIST_DIR="$work/dist" node companion/build/build.mjs | tail -1
cp "$work/dist/Socratic Review.html" "$out/"
cp "$work/src.zip" "$out/Web.zip"


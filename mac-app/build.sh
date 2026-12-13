#!/bin/bash
# Builds "Socrates.app" from SocraticReviewApp.swift (needs Xcode or the
# Command Line Tools: xcode-select --install). Usage:
#   ./build.sh            build into ./build
#   ./build.sh --install  build and copy to /Applications (or ~/Applications)
set -euo pipefail
cd "$(dirname "$0")"
APP="build/Socrates.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/socrates-clang"
cp SocraticReviewApp.swift build/main.swift
if [ -d /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk ]; then export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk; fi
bash ../ios-app/decoder.sh
cp ../ios-app/build/Decoder/ZstdLicense.txt "$APP/Contents/Resources/"
clang -O2 -mmacosx-version-min=13.0 -c ../ios-app/build/Decoder/zstddeclib.c -o build/decoder.o
swiftc -import-objc-header ../ios-app/Decoder.h build/decoder.o -O -whole-module-optimization -target "$(uname -m)-apple-macos13.0" -o "$APP/Contents/MacOS/Socrates" build/main.swift ../ios-app/Sources/Studio/*.swift
swift make-icon.swift build/icon-1024.png "$APP/Contents/Resources/AppIcon.icns"
cp Info.plist "$APP/Contents/Info.plist"
bash ../anki-socratic/tools/study-preview.sh
cp ../ios-app/CollectionTools.js "$APP/Contents/Resources/"
if [ -f "../StudyBuild/Socratic Review.html" ]; then
    mkdir -p "$APP/Contents/Resources/bridge"
    cp "../StudyBuild/Socratic Review.html" ../anki-socratic/companion/dist/socratic-bridge.mjs "$APP/Contents/Resources/bridge/"
fi
cp ../anki-socratic/claude-app/js/{core,colx}.js "$APP/Contents/Resources/"
cp StudyRecorder.js "$APP/Contents/Resources/"
cp ../anki-socratic/addon/methods/*.md "$APP/Contents/Resources/"
cp ../anki-socratic/claude-app/oni/fonts/poppins/* "$APP/Contents/Resources/"
codesign --force --deep -s - "$APP"
echo "Built $APP"

if [ "${1:-}" = "--install" ]; then
  DEST=/Applications
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  if [ -e "$DEST/Socrates.app" ]; then
    echo "Existing installation left intact. Replace it manually after testing."
    exit 1
  fi
  cp -R "$APP" "$DEST/"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/Socrates.app" || true
  echo "Installed to $DEST/Socrates.app"
fi

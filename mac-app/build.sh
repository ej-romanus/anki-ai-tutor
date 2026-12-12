#!/bin/bash
# Builds "Socrates.app" from SocraticReviewApp.swift (needs Xcode or the
# Command Line Tools: xcode-select --install). Usage:
#   ./build.sh            build into ./build
#   ./build.sh --install  build and copy to /Applications (or ~/Applications)
set -euo pipefail
cd "$(dirname "$0")"
APP="build/Socrates.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/icon.iconset

export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/socrates-clang"
cp SocraticReviewApp.swift build/main.swift
if [ -d /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk ]; then export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk; fi
swiftc -O -whole-module-optimization -target "$(uname -m)-apple-macos13.0" -o "$APP/Contents/MacOS/Socrates" build/main.swift ../ios-app/Sources/Studio/*.swift
swift make-icon.swift build/icon-1024.png
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}.png >/dev/null
  d=$((s*2)); sips -z $d $d build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns build/icon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
cp Info.plist "$APP/Contents/Info.plist"
cp StudyRecorder.js "$APP/Contents/Resources/"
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

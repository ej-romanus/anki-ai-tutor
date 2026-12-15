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

swiftc -O -o "$APP/Contents/MacOS/Socrates" SocraticReviewApp.swift \
  -framework AppKit -framework WebKit 2>&1 | grep -v "^$" || true
[ -x "$APP/Contents/MacOS/Socrates" ] || { echo "Build failed"; exit 1; }

swift make-icon.swift build/icon-1024.png
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}.png >/dev/null
  d=$((s*2)); sips -z $d $d build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns build/icon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
cp Info.plist "$APP/Contents/Info.plist"
cp StudyRecorder.js "$APP/Contents/Resources/"
../ios-app/build-page.sh "$PWD/$APP/Contents/Resources/web"
mkdir -p "$APP/Contents/Resources/bridge"
cp ../anki-socratic/companion/dist/socratic-bridge.mjs "$APP/Contents/Resources/bridge/"
ln -s ../web "$APP/Contents/Resources/bridge/web"
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
echo "Built $APP"

if [ "${1:-}" = "--install" ]; then
  DEST=/Applications
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  rm -rf "$DEST/Socrates.app" "$DEST/Socratic Review.app"   # the app's old name
  cp -R "$APP" "$DEST/"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/Socrates.app" || true
  echo "Installed to $DEST/Socrates.app"
fi

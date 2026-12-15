#!/bin/bash
# Builds self-contained "Socrates.app" that opens directly into the HTML app with the
# native Swift Socratic Bridge built in (no Node.js required at runtime).
# Usage:
#   ./build.sh            build into ./build/Socrates.app
#   ./build.sh --install  build and install to /Applications (or ~/Applications)
set -euo pipefail
cd "$(dirname "$0")"
APP="build/Socrates.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/icon.iconset

# Entry point must be named main.swift when compiling multiple Swift files with top-level code.
cp SocraticReviewApp.swift build/main.swift
swiftc -O -target "$(uname -m)-apple-macos13.0" \
  -o "$APP/Contents/MacOS/Socrates" \
  build/main.swift Bridge.swift \
  -framework AppKit -framework WebKit -framework Network -framework Vision -framework UserNotifications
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
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
echo "Built $APP (built-in Socratic Bridge + HTML app, zero Node.js runtime dependency)"

if [ "${1:-}" = "--install" ]; then
  DEST=/Applications
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  rm -rf "$DEST/Socrates.app" "$DEST/Socratic Review.app"
  cp -R "$APP" "$DEST/"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/Socrates.app" || true
  echo "Installed to $DEST/Socrates.app"
fi

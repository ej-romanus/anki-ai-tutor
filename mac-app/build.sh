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
# One app for Apple silicon and Intel Macs.
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos13.0" \
    -o "build/Socrates-$arch" \
    build/main.swift Bridge.swift HeadlessAnki.swift Updater.swift LiveSpeech.swift \
    -framework AppKit -framework WebKit -framework Network -framework Vision -framework UserNotifications -lsqlite3
done
lipo -create build/Socrates-arm64 build/Socrates-x86_64 -output "$APP/Contents/MacOS/Socrates"
# One at a time: newer Xcodes refuse two in one go.
for arch in arm64 x86_64; do lipo "$APP/Contents/MacOS/Socrates" -verify_arch "$arch"; done
[ -x "$APP/Contents/MacOS/Socrates" ] || { echo "Build failed"; exit 1; }
# The bundle keeps the file name Socrates.app so the auto-updater of every
# installed copy still finds it; Finder, the Dock and Spotlight show this name.
mkdir -p "$APP/Contents/Resources/en.lproj"
printf '"CFBundleDisplayName" = "Neurogenesis";\n"CFBundleName" = "Neurogenesis";\n' > "$APP/Contents/Resources/en.lproj/InfoPlist.strings"

cp Brain.png build/icon-1024.png
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}.png >/dev/null
  d=$((s*2)); sips -z $d $d build/icon-1024.png --out build/icon.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns build/icon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
cp Info.plist "$APP/Contents/Info.plist"
BUILD_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo dev)"
BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
/usr/libexec/PlistBuddy -c "Delete :SocratesBuildCommit" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :SocratesBuildTime" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Delete :SocratesUpdateRepo" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :SocratesBuildCommit string $BUILD_COMMIT" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :SocratesBuildTime string $BUILD_TIME" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :SocratesUpdateRepo string ej-romanus/anki-ai-tutor" "$APP/Contents/Info.plist"
# One version for every device: OSR_VERSION from CI (VERSION file + run number), else VERSION-dev.
APP_VERSION="${OSR_VERSION:-$(tr -d '[:space:]' < ../VERSION)-dev}"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$APP/Contents/Info.plist"
if [[ "$APP_VERSION" =~ \.([0-9]+)$ ]]; then BUNDLE_BUILD="${BASH_REMATCH[1]}"; else BUNDLE_BUILD=0; fi
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUNDLE_BUILD" "$APP/Contents/Info.plist"
cp StudyRecorder.js "$APP/Contents/Resources/"
# AnkiWeb sync (HeadlessAnki.swift): Anki's own engine, run with the Python inside Anki.app.
mkdir -p "$APP/Contents/Resources/anki/anki_addon"
cp ../anki-socratic/companion/dist/anki-headless.py anki-launch.py "$APP/Contents/Resources/anki/"
printf '# Headless Anki sync helpers for Socratic Bridge\n' > "$APP/Contents/Resources/anki/anki_addon/__init__.py"
cp ../anki-socratic/addon/sync.py ../anki-socratic/addon/cards.py "$APP/Contents/Resources/anki/anki_addon/"
../ios-app/build-page.sh "$PWD/$APP/Contents/Resources/web"
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
echo "Built $APP ($APP_VERSION, commit $BUILD_COMMIT · $BUILD_TIME · built-in Socratic Bridge + auto-updater)"

if [ "${1:-}" = "--install" ]; then
  DEST=/Applications
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  rm -rf "$DEST/Socrates.app" "$DEST/Socratic Review.app"
  cp -R "$APP" "$DEST/"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$DEST/Socrates.app" || true
  echo "Installed to $DEST/Socrates.app"
fi

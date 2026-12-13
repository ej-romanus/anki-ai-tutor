#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/socrates-clang"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
core=${CLASSIC_CORE:-anki-socratic/claude-app/js/core.js}
if [ -f "$core" ]; then
    export CLASSIC_REFERENCE="$out/reference.json"
    node Tests/classic.cjs "$core" > "$CLASSIC_REFERENCE"
fi
export TOOL_FIXTURE="$out/tools.json"
node Tests/tools.cjs "$TOOL_FIXTURE"
bash ios-app/decoder.sh
clang -O2 -c ios-app/build/Decoder/zstddeclib.c -o "$out/decoder.o"
swiftc -import-objc-header ios-app/Decoder.h "$out/decoder.o" -O ios-app/Sources/Studio/NativeExport.swift ios-app/Sources/Studio/AnkiLink.swift ios-app/Sources/Studio/Optimizer.swift ios-app/Sources/Studio/NoteTypes.swift ios-app/Sources/Studio/Library.swift ios-app/Sources/Studio/Scheduler.swift ios-app/Sources/Studio/Tutor.swift ios-app/Sources/Studio/Teaching.swift ios-app/Sources/Studio/Package.swift Tests/LibraryCheck.swift -o "$out/check"
"$out/check" "$@"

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
if [ "${TEST_ANKI_FIXTURE:-0}" = 1 ]; then
    python3 Tests/AnkiFixture.py "$out/port" &
    fixture=$!
    trap 'kill "$fixture" 2>/dev/null || true; rm -rf "$out"' EXIT
    for attempt in {1..50}; do [ -s "$out/port" ] && break; sleep 0.1; done
    export TEST_ANKI_PORT="$(cat "$out/port")"
fi
"$out/check" "$@"

#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
export CLANG_MODULE_CACHE_PATH="${TMPDIR:-/tmp}/socrates-clang"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
swiftc -O ios-app/Sources/Studio/Library.swift ios-app/Sources/Studio/Tutor.swift Tests/LibraryCheck.swift -o "$out/check"
"$out/check" "$@"

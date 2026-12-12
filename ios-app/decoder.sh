#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
target="$PWD/build/Decoder"
if [ -s "$target/zstddeclib.c" ] && [ -s "$target/ZstdLicense.txt" ]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$target"
cd "$tmp"
if [ -n "${ZSTD_ARCHIVE:-}" ]; then
    cp "$ZSTD_ARCHIVE" source.tar.gz
else
    curl -fSL --retry 3 https://codeload.github.com/facebook/zstd/tar.gz/refs/tags/v1.5.7 -o source.tar.gz
fi
echo "37d7284556b20954e56e1ca85b80226768902e2edabd3b649e9e72c0c9012ee3  source.tar.gz" | shasum -a 256 -c -
tar -xzf source.tar.gz zstd-1.5.7/lib zstd-1.5.7/build/single_file_libs zstd-1.5.7/LICENSE
cp zstd-1.5.7/LICENSE "$target/ZstdLicense.txt"
cd zstd-1.5.7/build/single_file_libs
python3 combine.py -r ../../lib -x legacy/zstd_legacy.h -o "$target/zstddeclib.c" zstddeclib-in.c

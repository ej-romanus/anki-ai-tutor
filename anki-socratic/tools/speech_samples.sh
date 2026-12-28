#!/bin/bash
# Spoken answers to test speech recognition with:
#   bio-*    tests/fixtures/spoken_biology.txt in a Mac's own voices. Elsewhere
#            tests/natural_voice.browser.cjs says them (READ=, OUT=)
#   human-*  people reading aloud (LibriSpeech, CC BY 4.0, through openslr.org/31)
# Each .wav has a .txt with its words. bash tools/speech_samples.sh <folder>
set -euo pipefail
out="$1"; mkdir -p "$out"; tmp="$(mktemp -d)"; here="$(cd "$(dirname "$0")" && pwd)"
plain() { if command -v afconvert > /dev/null; then afconvert -f WAVE -d LEI16@16000 -c 1 "$1" "$2"; else sox "$1" -r 16000 -c 1 -b 16 "$2"; fi; }
if command -v say > /dev/null; then
n=10; voices=(Daniel Samantha Karen Moira)
while IFS= read -r line; do
  [ -n "$line" ] || continue
  say -v "${voices[$((n % 4))]}" -o "$tmp/a.aiff" "$line" || say -o "$tmp/a.aiff" "$line"
  plain "$tmp/a.aiff" "$out/bio-$n.wav"
  echo "$line" > "$out/bio-$n.txt"; n=$((n + 1))
done < "$here/../tests/fixtures/spoken_biology.txt"
fi
got=""
for site in www.openslr.org openslr.trmal.net openslr.elda.org; do
  curl -fsSL --retry 2 --retry-all-errors --max-time 240 -o "$tmp/people.tar.gz" "https://$site/resources/31/dev-clean-2.tar.gz" && tar xzf "$tmp/people.tar.gz" -C "$tmp" && got=1 && break
done
if [ -z "$got" ]; then echo "::warning::No recordings of people: LibriSpeech couldn't be downloaded"; rm -r "$tmp"; exit 0; fi
n=10
# the first middling sentence of twelve different speakers
for f in $(find "$tmp/LibriSpeech/dev-clean-2" -name '*.trans.txt' | sort); do
  who="$(basename "$f" | cut -d- -f1)"; case " ${seen:-} " in *" $who "*) continue;; esac
  row="$(awk 'NF > 12 && NF < 32 { print; exit }' "$f")"; [ -n "$row" ] || continue
  seen="${seen:-} $who"; id="${row%% *}"
  plain "$(dirname "$f")/$id.flac" "$out/human-$n.wav"
  echo "${row#* }" > "$out/human-$n.txt"; n=$((n + 1)); [ $n -lt 22 ] || break
done
rm -r "$tmp"
ls "$out" | wc -l

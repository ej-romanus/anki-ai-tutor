#!/bin/bash
# Spoken answers to test speech recognition with, on a Mac:
#   bio-*    biology answers in the Mac's own voices, full of the subject's words
#   human-*  people reading aloud (LibriSpeech, CC BY 4.0, through openslr.org/31)
# Each .wav has a .txt with its words. bash tools/speech_samples.sh <folder>
set -euo pipefail
out="$1"; mkdir -p "$out"; tmp="$(mktemp -d)"
n=10; voices=(Daniel Samantha Karen Moira)
while IFS= read -r line; do
  [ -n "$line" ] || continue
  say -v "${voices[$((n % 4))]}" -o "$tmp/a.aiff" "$line" || say -o "$tmp/a.aiff" "$line"
  afconvert -f WAVE -d LEI16@16000 -c 1 "$tmp/a.aiff" "$out/bio-$n.wav"
  echo "$line" > "$out/bio-$n.txt"; n=$((n + 1))
done <<'TEXT'
Osmosis is the net movement of water molecules from a high water potential to a low water potential through a partially permeable membrane.
Mitochondria are the site of aerobic respiration, and they release energy as ATP.
The enzyme's active site is complementary to the substrate, and it denatures at high temperatures.
Ribosomes on the rough endoplasmic reticulum make proteins, which the Golgi apparatus modifies and packages.
During anaphase the spindle fibres pull the sister chromatids to opposite poles of the cell.
Chlorophyll in the thylakoid membranes absorbs light, which splits water by photolysis.
Haemoglobin has a lower affinity for oxygen when the partial pressure of carbon dioxide rises.
Insulin makes the liver convert glucose into glycogen, so blood glucose concentration falls.
The myelin sheath insulates the axon, so the impulse jumps between the nodes of Ranvier.
Natural selection happens because some alleles give a better chance of surviving and reproducing.
Antibodies are complementary to antigens on the pathogen, so phagocytes can engulf them.
Because it has a large surface area to volume ratio, diffusion is fast.
TEXT
curl -fsSL --retry 3 https://www.openslr.org/resources/31/dev-clean-2.tar.gz | tar xz -C "$tmp"
n=10
# the first middling sentence of twelve different speakers
for f in $(find "$tmp/LibriSpeech/dev-clean-2" -name '*.trans.txt' | sort); do
  who="$(basename "$f" | cut -d- -f1)"; case " ${seen:-} " in *" $who "*) continue;; esac
  row="$(awk 'NF > 12 && NF < 32 { print; exit }' "$f")"; [ -n "$row" ] || continue
  seen="${seen:-} $who"; id="${row%% *}"
  afconvert -f WAVE -d LEI16@16000 -c 1 "$(dirname "$f")/$id.flac" "$out/human-$n.wav"
  echo "${row#* }" > "$out/human-$n.txt"; n=$((n + 1)); [ $n -lt 22 ] || break
done
rm -r "$tmp"
ls "$out" | wc -l

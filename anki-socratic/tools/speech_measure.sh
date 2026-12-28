#!/bin/bash
# Measures the real speech models, for .github/workflows/speech-to-text.yml. Each
# goes on to the next when one fails, since a Mac can take hours to come free.
#   bash tools/speech_measure.sh <page.html> <folder> what...
#   apple                    Apple's recognition (a Mac on version 26)
#   small medium large xl    listening live in Chromium. -webkit: in WebKit.
#                            -gpu: software stands in for a graphics processor
#   large-accuracy ...       whole recordings, on the processor (tools/speech_accuracy.mjs)
#   voice voice-webkit       the natural voice; what it said is kept in <folder>/voice
set -uo pipefail
cd "$(dirname "$0")/.."
html="$1" tmp="$2" bad=0; shift 2
export REAL=1 CHANNEL=chromium
one() {
  export WEBKIT=""; case "$1" in *-webkit) export WEBKIT=1 ;; esac
  case "$1" in
    apple)
      (cd ../mac-app && swiftc -O -parse-as-library LiveSpeech.swift SpeechHarness.swift -o "$tmp/harness") &&
      "$tmp/harness" en-GB "$tmp"/samples/*.wav > "$tmp/apple.jsonl" && python3 tools/speech_score.py "$tmp/samples" < "$tmp/apple.jsonl" ;;
    voice*)
      OUT="$tmp/voice" VOICES=Bryony,Hugh,Imogen,Maeve,Hadley,Miles node tests/natural_voice.browser.cjs "$html" &&
      SIZE=large OUT="$tmp/voice" node tests/natural_voice.browser.cjs "$html" ;;
    *-accuracy)
      # skip: the files for Nvidia cards, which come from another server and aren't used
      ONNXRUNTIME_NODE_INSTALL=skip npm install --no-audit --no-fund --prefix "$tmp/tf" @huggingface/transformers@4.3.2 && mkdir -p "$tmp/plain" && cp "$tmp"/samples/*.txt "$tmp/plain" &&
      for f in "$tmp"/samples/*.wav; do sox "$f" -r 16000 -c 1 -b 16 "$tmp/plain/$(basename "$f")" || return 1; done &&
      MODULES="$tmp/tf" node tools/speech_accuracy.mjs "${1%-accuracy}" "$tmp/plain" ;;
    *-gpu) GPU=1 ONLY="bio-1[0-2]" SIZE="${1%-gpu}" SPEECH="$tmp/samples" node tests/speech.browser.cjs "$html" ;;
    *) SIZE="${1%-webkit}" SPEECH="$tmp/samples" node tests/speech.browser.cjs "$html" ;;
  esac
}
# without a Mac's own voices, the tutor's says the biology answers
if ! command -v say > /dev/null && [ -d "$tmp/samples" ] && ! ls "$tmp"/samples/bio-* > /dev/null 2>&1; then
  READ=tests/fixtures/spoken_biology.txt OUT="$tmp/samples" VOICES=Bryony,Hugh,Hadley,Miles,Imogen,Spencer node tests/natural_voice.browser.cjs "$html" || exit 1
fi
for what in "$@"; do
  echo "== $what"
  one "$what" || { echo "::error::$what failed"; bad=1; }
done
exit $bad

#!/usr/bin/env bash
# Package the add-on as socratic_review.ankiaddon, bundling the repo's
# socratic-tutor skill. Install by double-clicking the file, or in Anki:
# Tools > Add-ons > Install from file.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/socratic_review.ankiaddon"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT

cp -R "$here/addon/." "$stage/"
mkdir -p "$stage/skills/socratic-tutor"
cp "$here/../socratic-tutor/SKILL.md" "$stage/skills/socratic-tutor/SKILL.md"
rm -rf "$stage/__pycache__" "$stage/user_files" "$stage/meta.json"

rm -f "$out"
(cd "$stage" && zip -qr "$out" . -x '*.pyc' -x '.DS_Store')
echo "Built $out"

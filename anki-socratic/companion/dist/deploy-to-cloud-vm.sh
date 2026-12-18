#!/usr/bin/env bash
# Run this on your Mac to deploy Neurogenesis + Neurogenesis Bridge to your Cloud VM in one command!
#
# First-time setup:
#   ./deploy-to-cloud-vm.sh ubuntu@<VM_PUBLIC_IP>
#   ./deploy-to-cloud-vm.sh -i ~/.ssh/oracle.key ubuntu@<VM_PUBLIC_IP>
#
# Quick update (after Socratic Review.html changes — no re-login needed):
#   ./deploy-to-cloud-vm.sh --update ubuntu@<VM_PUBLIC_IP>
#   ./deploy-to-cloud-vm.sh --update -i ~/.ssh/oracle.key ubuntu@<VM_PUBLIC_IP>

set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPDATE_ONLY=0
SSH_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --update)
      UPDATE_ONLY=1
      shift
      ;;
    -i|-p)
      SSH_ARGS+=("$1" "$2")
      shift 2
      ;;
    *)
      TARGET="$1"
      shift
      ;;
  esac
done

if [ -z "${TARGET:-}" ]; then
  echo "Usage:"
  echo "  First-time setup:  $0 [-i path/to/key.pem] user@vm-ip"
  echo "  Quick app update:  $0 --update [-i path/to/key.pem] user@vm-ip"
  exit 1
fi

SCP_ARGS=()
for ((i=0; i<${#SSH_ARGS[@]}; i++)); do
  if [ "${SSH_ARGS[$i]}" = "-p" ]; then
    SCP_ARGS+=("-P" "${SSH_ARGS[$((i+1))]}")
    i=$((i+1))
  else
    SCP_ARGS+=("${SSH_ARGS[$i]}")
  fi
done

echo "Creating ~/socratic-bridge on $TARGET..."
ssh ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "$TARGET" "mkdir -p ~/socratic-bridge/anki_addon"

echo "Uploading Neurogenesis, socratic-bridge.mjs, anki-headless.py, and setup-cloud-vm.sh..."
UPLOAD_FILES=(
  "$DIR/socratic-bridge.mjs"
  "$DIR/setup-cloud-vm.sh"
)
[ -f "$DIR/Socratic Review.html" ] && UPLOAD_FILES+=("$DIR/Socratic Review.html")
[ -f "$DIR/anki-headless.py" ] && UPLOAD_FILES+=("$DIR/anki-headless.py")
[ -f "$DIR/ankimcp-proxy.mjs" ] && UPLOAD_FILES+=("$DIR/ankimcp-proxy.mjs")
scp ${SCP_ARGS[@]+"${SCP_ARGS[@]}"} "${UPLOAD_FILES[@]}" "$TARGET:~/socratic-bridge/"

if [ -d "$DIR/anki_addon" ]; then
  scp -r ${SCP_ARGS[@]+"${SCP_ARGS[@]}"} "$DIR/anki_addon/." "$TARGET:~/socratic-bridge/anki_addon/"
elif [ -f "$DIR/../../addon/sync.py" ]; then
  TMP_ADDON="$(mktemp -d)"
  printf '# Headless Anki sync helpers for Neurogenesis Bridge\n' > "$TMP_ADDON/__init__.py"
  cp "$DIR/../../addon/sync.py" "$DIR/../../addon/cards.py" "$TMP_ADDON/"
  scp -r ${SCP_ARGS[@]+"${SCP_ARGS[@]}"} "$TMP_ADDON/." "$TARGET:~/socratic-bridge/anki_addon/"
  rm -rf "$TMP_ADDON"
fi

if [ -d "$DIR/web" ]; then
  scp -r ${SCP_ARGS[@]+"${SCP_ARGS[@]}"} "$DIR/web" "$TARGET:~/socratic-bridge/"
fi

ssh ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "$TARGET" "chmod +x ~/socratic-bridge/setup-cloud-vm.sh ~/socratic-bridge/anki-headless.py 2>/dev/null || true"

if [ "$UPDATE_ONLY" -eq 1 ]; then
  echo "Restarting socratic-bridge service..."
  ssh ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "$TARGET" "sudo systemctl restart socratic-bridge && sleep 2 && curl -s http://127.0.0.1:18765/api/ai/health && echo ''"
  echo "Updated cleanly!"
else
  echo "Launching interactive Cloud VM setup..."
  ssh -t ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "$TARGET" "bash ~/socratic-bridge/setup-cloud-vm.sh"
fi

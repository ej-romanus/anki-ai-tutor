#!/usr/bin/env bash
# Socratic Review — One-Command Always-On Cloud VM Setup (Ubuntu / Debian)
# Runs Claude, Gemini, and/or ChatGPT via your signed-in subscriptions (zero API fees)
# and serves Socratic Review privately to your iPhone over Tailscale HTTPS (no open ports!).

set -euo pipefail

APP_DIR="$HOME/socratic-bridge"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "======================================================================"
echo "  Socratic Review — Cloud VM Setup (Always-On iPhone AI, Zero API)"
echo "======================================================================"
echo ""

# 1. Install Node.js 22 LTS if missing or older than v20
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [ "${NODE_MAJOR:-0}" -ge 20 ]; then
    NEED_NODE=0
    echo "[1/6] Node.js $(node -v) already installed."
  fi
fi

if [ "$NEED_NODE" -eq 1 ]; then
  echo "[1/6] Installing Node.js 22 LTS..."
  sudo apt-get update -y
  sudo apt-get install -y curl ca-certificates gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
  echo "      Installed Node.js $(node -v)."
fi

# Configure user-local global npm prefix so no sudo is needed for AI CLIs
mkdir -p "$HOME/.npm-global/bin" "$HOME/.local/bin" "$APP_DIR"
npm config set prefix "$HOME/.npm-global"
export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"
if ! grep -q '\.npm-global/bin' "$HOME/.bashrc" 2>/dev/null; then
  echo 'export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"
fi

# 2. Copy bridge files into ~/socratic-bridge if run from another directory
if [ "$SCRIPT_DIR" != "$APP_DIR" ]; then
  [ -f "$SCRIPT_DIR/socratic-bridge.mjs" ] && cp "$SCRIPT_DIR/socratic-bridge.mjs" "$APP_DIR/socratic-bridge.mjs"
  [ -f "$SCRIPT_DIR/anki-headless.py" ] && cp "$SCRIPT_DIR/anki-headless.py" "$APP_DIR/anki-headless.py"
  if [ -d "$SCRIPT_DIR/anki_addon" ]; then
    mkdir -p "$APP_DIR/anki_addon"
    cp -R "$SCRIPT_DIR/anki_addon/." "$APP_DIR/anki_addon/"
  fi
  if [ -d "$SCRIPT_DIR/web" ]; then
    mkdir -p "$APP_DIR/web"
    cp -R "$SCRIPT_DIR/web/." "$APP_DIR/web/"
  fi
  [ -f "$SCRIPT_DIR/Socratic Review.html" ] && cp "$SCRIPT_DIR/Socratic Review.html" "$APP_DIR/Socratic Review.html"
fi
[ -f "$APP_DIR/anki-headless.py" ] && chmod +x "$APP_DIR/anki-headless.py"

if [ ! -f "$APP_DIR/socratic-bridge.mjs" ]; then
  echo "ERROR: socratic-bridge.mjs not found in $APP_DIR or $SCRIPT_DIR."
  echo "Run deploy-to-cloud-vm.sh from your Mac, or copy socratic-bridge.mjs and 'Socratic Review.html' into $APP_DIR."
  exit 1
fi

# 3. Install Tailscale (private encrypted mesh VPN — zero public firewall ports needed!)
echo ""
if ! command -v tailscale >/dev/null 2>&1; then
  echo "[2/6] Installing Tailscale..."
  curl -fsSL https://tailscale.com/install.sh | sh
else
  echo "[2/6] Tailscale already installed."
fi

if ! tailscale status >/dev/null 2>&1; then
  echo ""
  echo "  --> Sign into Tailscale (open the link it prints on your phone or Mac):"
  sudo tailscale up
fi

# 4. Install whichever AI CLIs the user wants (zero API keys — uses subscription OAuth login)
echo ""
echo "[3/6] Choose which AI providers to install on this VM:"
read -r -p "  Install Claude CLI (Claude Pro/Max subscription)? [Y/n]: " INST_CLAUDE
read -r -p "  Install Gemini CLI (Google account, free/AI Pro)? [Y/n]: " INST_GEMINI
read -r -p "  Install ChatGPT Codex CLI (ChatGPT Plus/Pro)?     [y/N]: " INST_CODEX

INST_CLAUDE="${INST_CLAUDE:-Y}"
INST_GEMINI="${INST_GEMINI:-Y}"
INST_CODEX="${INST_CODEX:-N}"

if [[ "$INST_CLAUDE" =~ ^[Yy]$ ]]; then
  echo "  -> Installing Claude Code CLI..."
  npm install -g @anthropic-ai/claude-code
fi

if [[ "$INST_GEMINI" =~ ^[Yy]$ ]]; then
  echo "  -> Installing Gemini CLI..."
  npm install -g @google/gemini-cli
fi

if [[ "$INST_CODEX" =~ ^[Yy]$ ]]; then
  echo "  -> Installing ChatGPT Codex CLI..."
  npm install -g @openai/codex
fi

# 5. Sign into each installed CLI (device / OAuth login — works cleanly over headless SSH!)
echo ""
echo "[4/6] Sign into your selected AI provider(s) (press Ctrl+C inside a CLI once signed in if it enters chat):"
if [[ "$INST_CLAUDE" =~ ^[Yy]$ ]] && command -v claude >/dev/null 2>&1; then
  read -r -p "  Sign into Claude now? [Y/n]: " DO_CLAUDE
  DO_CLAUDE="${DO_CLAUDE:-Y}"
  if [[ "$DO_CLAUDE" =~ ^[Yy]$ ]]; then
    claude auth login || claude login || true
  fi
fi

if [[ "$INST_GEMINI" =~ ^[Yy]$ ]] && command -v gemini >/dev/null 2>&1; then
  read -r -p "  Sign into Gemini now (choose 'Login with Google' and paste the auth code)? [Y/n]: " DO_GEMINI
  DO_GEMINI="${DO_GEMINI:-Y}"
  if [[ "$DO_GEMINI" =~ ^[Yy]$ ]]; then
    echo "  (Tip: After signing in and seeing the Gemini prompt, type /quit or press Ctrl+C twice.)"
    gemini || true
  fi
fi

if [[ "$INST_CODEX" =~ ^[Yy]$ ]] && command -v codex >/dev/null 2>&1; then
  read -r -p "  Sign into ChatGPT (Codex CLI device login) now? [Y/n]: " DO_CODEX
  DO_CODEX="${DO_CODEX:-Y}"
  if [[ "$DO_CODEX" =~ ^[Yy]$ ]]; then
    codex login --device-auth || codex login || true
  fi
fi

# 5b. Optional Headless AnkiWeb Sync (Anki's official Python engine — zero quota, no GUI, Mac can be off)
ANKI_VENV="$APP_DIR/anki-venv"
ANKI_PY=""
echo ""
echo "[4b/6] Headless AnkiWeb Sync (keeps a copy of your Anki collection on this VM and syncs with AnkiWeb using Anki's own code):"
read -r -p "  Set up Headless AnkiWeb Sync on this VM? [Y/n]: " INST_ANKI
INST_ANKI="${INST_ANKI:-Y}"
if [[ "$INST_ANKI" =~ ^[Yy]$ ]]; then
  if [ ! -x "$ANKI_VENV/bin/python" ]; then
    echo "  -> Installing Python venv & official Anki sync engine (pip install anki)..."
    sudo apt-get update -y
    sudo apt-get install -y python3 python3-venv python3-pip
    python3 -m venv "$ANKI_VENV"
  fi
  "$ANKI_VENV/bin/pip" install --upgrade pip >/dev/null 2>&1 || true
  "$ANKI_VENV/bin/pip" install --upgrade anki
  ANKI_PY="$ANKI_VENV/bin/python"
  if [ -f "$APP_DIR/anki-headless.py" ]; then
    echo ""
    read -r -p "  Sign into AnkiWeb once now? (Password is exchanged for Anki's sync key and never stored) [Y/n]: " DO_ANKI_LOGIN
    DO_ANKI_LOGIN="${DO_ANKI_LOGIN:-Y}"
    if [[ "$DO_ANKI_LOGIN" =~ ^[Yy]$ ]]; then
      "$ANKI_PY" "$APP_DIR/anki-headless.py" login || true
    fi
  fi
elif [ -x "$ANKI_VENV/bin/python" ]; then
  ANKI_PY="$ANKI_VENV/bin/python"
fi

# 6. Install always-on systemd service (starts on boot, auto-restarts, bound to localhost only!)
echo ""
echo "[5/6] Setting up always-on systemd service (socratic-bridge.service)..."
NODE_BIN="$(command -v node)"
SERVICE_FILE="/etc/systemd/system/socratic-bridge.service"
ANKI_ENV_LINE=""
if [ -n "$ANKI_PY" ]; then
  ANKI_ENV_LINE="Environment=OSR_ANKI_PYTHON=$ANKI_PY"
fi

sudo tee "$SERVICE_FILE" >/dev/null <<EOF
[Unit]
Description=Socratic Review Zero-API AI & Headless AnkiWeb Bridge
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$APP_DIR
Environment=OSR_HOST=127.0.0.1
Environment=OSR_PORT=18765
Environment=HOME=$HOME
Environment=PATH=$HOME/.npm-global/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
$ANKI_ENV_LINE
ExecStart=$NODE_BIN $APP_DIR/socratic-bridge.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now socratic-bridge.service
sleep 1

# 7. Expose privately to your Tailscale devices over real HTTPS (zero public ports!)
echo ""
echo "[6/6] Enabling private Tailscale HTTPS (tailscale serve)..."
TS_HTTPS=""
if sudo tailscale serve --bg 18765 >/dev/null 2>&1; then
  TS_DNS="$(tailscale status --json 2>/dev/null | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log((d.Self&&d.Self.DNSName||"").replace(/\.$/,""))' 2>/dev/null || true)"
  if [ -n "$TS_DNS" ]; then
    TS_HTTPS="https://${TS_DNS}/"
  fi
else
  echo "  Note: Tailscale Serve HTTPS isn't enabled on your tailnet yet."
  echo "  Enable HTTPS in https://login.tailscale.com/admin/dns (Enable MagicDNS + HTTPS Certificates),"
  echo "  then re-run: sudo tailscale serve --bg 18765"
  echo "  (Or fall back to plain Tailscale HTTP by setting OSR_HOST=0.0.0.0 in $SERVICE_FILE.)"
fi

TS_IP="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"

echo ""
echo "======================================================================"
echo "  ALL SET! Socratic Bridge is running 24/7 on this Cloud VM."
echo "======================================================================"
if [ -n "$TS_HTTPS" ]; then
  echo "  Open on your iPhone (with Tailscale app turned ON):"
  echo "    $TS_HTTPS"
  echo ""
  echo "  Tip: In iPhone Safari, tap Share -> Add to Home Screen!"
elif [ -n "$TS_IP" ]; then
  echo "  Tailscale IP: $TS_IP"
  echo "  Once HTTPS is enabled in Tailscale Admin -> DNS, run:"
  echo "    sudo tailscale serve --bg 18765"
fi
echo ""
echo "  Bridge health check:"
curl -s http://127.0.0.1:18765/api/ai/health || true
echo ""
echo "  Pair your iPhone: open the URL above and enter this one-time code"
echo "  (works once, for 10 minutes; restart the service for a new one):"
sleep 1
journalctl -u socratic-bridge -n 40 --no-pager 2>/dev/null | grep -o "Pairing code: .*" | tail -n 1 | sed 's/^/    /' || true
echo ""
echo "  Useful commands:"
echo "    Logs:    journalctl -u socratic-bridge -f"
echo "    Restart: sudo systemctl restart socratic-bridge"
echo "    New pairing code: sudo systemctl restart socratic-bridge && journalctl -u socratic-bridge -n 20 | grep Pairing"
echo "    Forget all paired devices: node $APP_DIR/socratic-bridge.mjs --unpair-all"
echo "======================================================================"

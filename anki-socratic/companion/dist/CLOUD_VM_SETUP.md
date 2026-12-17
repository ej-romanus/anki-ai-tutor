# Socratic Review on iPhone — Always-On Free Cloud VM Setup (No Home Computer, Zero API Fees)

Run `socratic-bridge.mjs` 24/7 on a free cloud VM and connect privately from your iPhone via **Tailscale HTTPS** (zero open ports, real HTTPS for Safari Add to Home Screen & voice dictation, Mac can be completely shut down).

---

## Step 1: Create a Free Cloud VM (3 min)

Pick either free-forever cloud option:

### Option A — Oracle Cloud Always Free (Best specs: 24 GB RAM / 4 ARM cores, \$0/mo forever)
1. Sign up at https://cloud.oracle.com/ (Always Free tier).
2. Go to **Compute → Instances → Create Instance**.
3. Image: **Canonical Ubuntu 24.04** (or 22.04).
4. Shape: **VM.Standard.A1.Flex** (Always Free ARM — 1 OCPU / 6 GB RAM is plenty) or **VM.Standard.E2.1.Micro**.
5. Under **Add SSH keys**, click **Save private key** (e.g. `~/Downloads/oracle.key`) and run `chmod 600 ~/Downloads/oracle.key` on your Mac.
6. Click **Create** and copy the **Public IP address** (username is `ubuntu`).

### Option B — Google Cloud Free Tier (`e2-micro`, \$0/mo in US regions)
1. Go to https://console.cloud.google.com/compute/instances.
2. Create an `e2-micro` instance in `us-west1`, `us-central1`, or `us-east1` with **Ubuntu 24.04 LTS** and a 30 GB Standard Persistent Disk.
3. Click **SSH** in the browser (or use `gcloud compute ssh`).

---

## Step 2: Deploy & Set Up in One Command (3 min)

On your Mac, open Terminal and run:

```bash
chmod +x ./deploy-to-cloud-vm.sh
./deploy-to-cloud-vm.sh -i ~/Downloads/oracle.key ubuntu@<YOUR_VM_IP>
```

*(If you don't need `-i`, just pass `ubuntu@<YOUR_VM_IP>`.)*

The script will automatically:
1. Upload `Socratic Review.html` and `socratic-bridge.mjs` to the VM.
2. Install Node.js 22 LTS and **Tailscale**.
3. Ask which AI CLIs you want (**Claude**, **Gemini**, **ChatGPT**) and walk you through signing into each with your normal account (zero API keys).
4. Optionally install **Anki's official headless Python sync engine** (`pip install anki`) and ask you to type your AnkiWeb login **once** on the VM (exchanged for Anki's sync key with `chmod 600` — your password is never saved). The VM keeps a headless copy of your collection and syncs with AnkiWeb using Anki's real code — zero quotas, works 24/7 with your Mac off.
5. Install an always-on `systemd` service (`socratic-bridge.service`) that starts on boot and auto-restarts.
6. Enable **Tailscale Serve HTTPS** (`https://<vm-name>.<your-tailnet>.ts.net/`) with zero public firewall ports.

*(If Tailscale asks you to enable HTTPS Certificates: open https://login.tailscale.com/admin/dns → enable **MagicDNS** and **HTTPS Certificates**, then run `sudo tailscale serve --bg 18765` on the VM.)*

---

## Step 3: Open on Your iPhone (1 min)

1. Install the free **Tailscale** app from the iOS App Store and sign into the same Tailscale account.
2. Turn the Tailscale toggle **ON**.
3. Open Safari on your iPhone and go to the HTTPS URL printed at the end of Step 2:
   ```
   https://<vm-name>.<your-tailnet>.ts.net/
   ```
4. The first time, Socratic Review asks for a **pairing code**. It was printed at the end of Step 2; for a fresh one, run `sudo systemctl restart socratic-bridge && journalctl -u socratic-bridge -n 20 | grep Pairing` on the VM. A code works once, for 10 minutes.
5. Tap **Share → Add to Home Screen** — Socratic Review now runs like a native iOS app anywhere on 5G/Wi-Fi with your Mac turned off!

---

## Updating Socratic Review Later (2 seconds)

Whenever `Socratic Review.html` gets updated on your Mac, push the new file to your VM without re-logging in:

```bash
./deploy-to-cloud-vm.sh --update -i ~/Downloads/oracle.key ubuntu@<YOUR_VM_IP>
```

---

## Troubleshooting

- **Check service status / logs on the VM:**
  ```bash
  sudo systemctl status socratic-bridge
  journalctl -u socratic-bridge -f
  ```
- **Re-sign into an AI CLI if an OAuth session expires:**
  - Claude: `claude auth login`
  - Gemini: `gemini` (choose Login with Google)
  - ChatGPT: `codex login --device-auth`
  Then restart the bridge: `sudo systemctl restart socratic-bridge`.
- **Sign in to AnkiWeb from the app:** Settings › Sync shows an AnkiWeb sign-in on your server's panel. The password goes to AnkiWeb once; the VM keeps only AnkiWeb's sync key. The first sync then downloads your collection. With the sync method on Automatic, AnkiWeb via the VM is tried before AnkiMCP and AnkiConnect, so AnkiMCP calls are spent only when the VM can't sync.
- **The Socrates iPad app with no server:** with "Use a server" on, it syncs through the VM like Safari. With it off there is nothing to run Anki's sync code, so it stays on AnkiMCP. AnkiWeb sync on the iPad alone would mean building Anki's Rust sync engine (rslib, AGPL-3) into the app and porting `addon/sync.py` (about 600 lines) to it: a few weeks of work, so the VM is the recommended route.
- **Headless AnkiWeb sync commands on the VM:**
  - Sign in once (or re-authenticate), if you'd rather use the terminal: `~/socratic-bridge/anki-venv/bin/python ~/socratic-bridge/anki-headless.py login`
  - Check status: `~/socratic-bridge/anki-venv/bin/python ~/socratic-bridge/anki-headless.py status`
  - Manual AnkiWeb sync (including media): `~/socratic-bridge/anki-venv/bin/python ~/socratic-bridge/anki-headless.py sync --media`
  - Sign out: `~/socratic-bridge/anki-venv/bin/python ~/socratic-bridge/anki-headless.py logout`

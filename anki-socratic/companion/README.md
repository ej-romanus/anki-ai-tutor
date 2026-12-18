# Companion build

This folder holds the pieces of Socratic Review that were built in
Antigravity on top of the `claude-app/` build: .colpkg import and export,
extra sync adapters (AnkiMCP, AnkiConnect, .colpkg file), the AI providers
that talk to the companion bridge, the continuous tutor, and the sync
settings UI. It also holds the companion bridge and the cloud VM scripts.

| Path | What it is |
|---|---|
| `build/src/` | Source added on top of the app (bundled into `js/colpkg.bundle.js` and the page bundles) |
| `build/build.mjs` | Patches the app zip, builds the bundles, writes `Socratic Review.zip` and a single-file `Socratic Review.html` |
| `build/test_colpkg.mjs` | Round-trips a real Anki `.colpkg` backup |
| `build/test_bridge.mjs` | Checks the bridge's pairing, origin and AnkiConnect rules |
| `build/src/bridge_auth.js` | Browser side of bridge pairing: stores the device token and sends it |
| `dist/socratic-bridge.mjs` | Companion bridge on port 18765: AI CLIs (claude, gemini, codex, agy) and an AnkiConnect proxy |
| `dist/*cloud-vm*`, `dist/CLOUD_VM_SETUP.md` | Run the bridge on a cloud VM over Tailscale |

## Build

```sh
# 1. Build the app from source into a zip
cd anki-socratic/companion/build && npm ci && cd ../..
NODE_PATH=companion/build/node_modules node tools/build_app.mjs claude-app /tmp/osr-app
(cd /tmp/osr-app && zip -qr "/tmp/Socratic Review.zip" .)

# 2. Add the companion pieces
OSR_SRC_ZIP="/tmp/Socratic Review.zip" node companion/build/build.mjs
```

The results land in `companion/dist/` (ignored by git).

- Open `Socratic Review.html` directly for a portable file with the .colpkg engines embedded.
- For static hosting, serve the entire `web/` directory over HTTPS or localhost. Its `index.html` is small (about 17 KB) and loads its scripts from `web/assets/`, whose names carry a hash of their bytes: serve `index.html` with `Cache-Control: no-cache` and `assets/*` with `Cache-Control: public, max-age=31536000, immutable` (Socratic Bridge and the Mac and Windows apps already do), so a new build only downloads the files that changed. `node tools/check_web.mjs web` checks a build. It loads the .colpkg engines on demand. After the first online visit the page can reopen offline. Offline .colpkg use needs one online import or export first. Close existing tabs to pick up an updated service worker.
- `Socratic Review.zip` contains the multi-file frame build.

Start-up loads only what the first screen needs: the SQLite and zstd
WebAssembly sit in `js/colpkg.wasm.js`, fetched the first time a .colpkg is
opened or saved, and each screen loads its own small script plus shared
`b/shared-*.js`, `b/ui_sync.js` files that the browser caches once for all
screens (`window.OSRBundles` lists them). `OSR_APP_DIR` and
`OSR_DIST_DIR` change where the build works and writes.

To test .colpkg support: `OSR_TEST_COLPKG=/path/to/backup.colpkg node build/test_colpkg.mjs`.

To test the bridge's security rules: `node --test build/test_bridge.mjs`.

## Bridge security

The bridge listens on 127.0.0.1 unless started with `--lan` (or `OSR_HOST=0.0.0.0`).
Every `/api/*` call needs a per-device token, sent as `X-OSR-Token`. A device gets
one by trading the one-time pairing code that the bridge prints at start
(`POST /api/pair`, or open `http://127.0.0.1:18765/#osr-pair=CODE`). A code lasts
10 minutes, works once, and is cancelled after 5 wrong tries. Tokens are stored
hashed in `~/.socratic-bridge/devices.json`; `--unpair-all` forgets them.
Requests from Origin `null` (file:// pages) or unknown sites are refused, as are
Host names that aren't this machine. `/api/ankiconnect` forwards only the actions
the sync uses, and refuses `multi`, imports, GUI actions and media by path or URL.

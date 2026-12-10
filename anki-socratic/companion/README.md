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

Start-up loads only what the first screen needs: the SQLite and zstd
WebAssembly sit in `js/colpkg.wasm.js`, fetched the first time a .colpkg is
opened or saved, and each screen loads its own small script plus shared
`b/shared-*.js`, `b/ui_sync.js` files that the browser caches once for all
screens (`window.OSRBundles` lists them). `OSR_APP_DIR` and
`OSR_DIST_DIR` change where the build works and writes.

To test .colpkg support: `OSR_TEST_COLPKG=/path/to/backup.colpkg node build/test_colpkg.mjs`.

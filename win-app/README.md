# Socrates for Windows

Native Windows 10/11 desktop app (`Socrates.exe`) powered by Microsoft Edge WebView2 with the Socratic Bridge built in (no Node.js required).

## Features
- Opens directly into the full bundled Socrates HTML app (`web/index.html`, Onigiri UI, games, PDF.js, SQLite/Zstd `.colpkg` import/export, and 8 languages).
- Built-in native C# Socratic Bridge on `http://127.0.0.1:18765` with automatic local pairing.
- Zero-API tutor using signed-in Windows CLIs (`claude`, `gemini`, `codex`, or `agy`), plus API-key fallback in Settings.
- Local AnkiConnect proxy (`127.0.0.1:8765`) and local Anki add-on scanning (`%APPDATA%\Anki2\addons21\`) for Ankimon (`1908235722`) and Onigiri Kitchen (`427107295`).
- Built-in GitHub Releases update check against `Socrates-Windows.zip`.
- AnkiWeb sync with no setup: Anki's own sync engine (an embedded Python with the `anki` package, in `anki-python\`) runs headless behind `/api/anki/*`, the same routes as the cloud VM bridge (`HeadlessAnki.cs`, `anki\anki-headless.py`). Your AnkiWeb sync key and local copy of the collection live in `%LOCALAPPDATA%` under the app's data folder, `ankiweb\`; your password is never stored.

## Running
1. Download `Socrates-Windows.zip` from GitHub Releases.
2. Extract the entire folder (keep `Socrates.exe`, `web/`, `anki/` and `anki-python/` together).
3. Double-click `Socrates.exe`.

## Building on Windows
```powershell
cd anki-socratic/companion/build
npm ci
cd ../..
node tools/build_app.mjs claude-app ../win-app/stage
# ...or run the GitHub Actions "Release" workflow (see RELEASING.md)
```

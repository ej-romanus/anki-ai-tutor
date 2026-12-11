# Socratic Review for Mac

A small native Mac app (Swift + WKWebView, no Xcode project needed) that gives
Socratic Review its own Dock icon and window.

What it does when you open it:

1. Checks whether the companion bridge answers on `http://127.0.0.1:18765/`.
2. If not, starts `socratic-bridge.mjs` with Node through a login shell (so the
   bridge sees the same `PATH` as Terminal and finds the claude / codex / gemini
   CLIs). Output goes to `~/Library/Logs/Socratic Review Bridge.log`. The bridge
   keeps running after the app quits, like `Start Socratic Review.command` did.
3. Shows the page the bridge serves in its own window.

Because the page comes from `Socratic Review.html` in the bridge folder, a new
build is picked up by dropping the new HTML into that folder and pressing
**Cmd-R** (or **Shift-Cmd-R** to skip the cache). The app itself only needs
rebuilding when this wrapper changes.

The wrapper handles the things a bare web view would drop: alert / confirm /
prompt (used by pairing), file pickers (Import file), downloads (backups and
exports, with a Save dialog), microphone permission for voice answers, Edit menu
shortcuts (copy / paste), zoom, and opening outside links in the default browser.

## Build and install

Needs the Xcode Command Line Tools (`xcode-select --install`).

```bash
./build.sh --install
```

This builds `build/Socratic Review.app`, ad-hoc signs it, and copies it to
`/Applications` (or `~/Applications` if that is not writable).

## Settings

The app looks for the bridge folder in this order:
`~/.gemini/antigravity/scratch/socratic-review-dist`, `~/Socratic Review`,
`~/socratic-bridge`, then a `bridge` folder inside the app bundle. Override with:

```bash
defaults write com.socraticreview.mac BridgeDirectory "/path/to/folder"
defaults write com.socraticreview.mac Port -int 18765
defaults write com.socraticreview.mac NodePath /path/to/node
```

## Note on saved data

The app keeps its own web storage, separate from Safari's. The first time,
sync with Anki or use **Restore a backup** with a backup exported from Safari.

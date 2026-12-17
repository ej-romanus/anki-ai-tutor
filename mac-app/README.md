# Socrates (Socratic Review for Mac)

A small native Mac app (Swift + WKWebView, no Xcode project needed) that gives
Socratic Review its own Dock icon and window, under the name Socrates.

The window opens from the bundled HTML while the companion bridge starts in
the background. The original loopback base address keeps your cards and pairing
token under the same WebKit origin. You can study while the bridge is offline.

**Cmd-R** reopens the bundle. **Shift-Cmd-R** requests the current page from the
bridge. An external bridge folder can supply its own page. Rebuild the Mac app
to change its bundled copy.

The wrapper handles the things a bare web view would drop: alert / confirm /
prompt (used by pairing), file pickers (Import file), downloads (backups and
exports, with a Save dialog), microphone permission for voice answers, Edit menu
shortcuts (copy / paste), zoom, and opening outside links in the default browser.

## Build and install

Needs Node.js, npm and the Xcode Command Line Tools (`xcode-select --install`).

```bash
./build.sh --install
```

This builds `build/Socrates.app`, ad-hoc signs it, and copies it to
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

## Study data saved to the Mac

`StudyRecorder.js` is injected into the page and, through the app, keeps a
lasting record in `~/Documents/Socrates Study Data` (App menu, Open Study Data
Folder; Cmd-S saves now). It only reads the page's data.

- `study-log.jsonl`: one line per card answered in the app: question, answer,
  rating, right or wrong, time on card, and the tutor's verdict and conversation.
- `tutor-log.jsonl`: every prompt sent to the AI tutor and its reply.
- `review-history.csv`: the app's full review log, rewritten on each save.
- `backup-latest.json` and `backups/DATE.json`: full backups in the app's own
  format, usable with Restore a backup.

Saves happen after each answer, every 2 minutes when something changed, when
the window is hidden, and on quit.

## Note on saved data

The app keeps its own web storage, separate from Safari's. The first time,
sync with Anki or use **Restore a backup** with a backup exported from Safari.

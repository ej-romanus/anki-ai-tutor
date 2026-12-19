# Releasing Socrates: one build, every device

Everything ships from **main**. Each push to main runs `.github/workflows/release.yml`, which:

1. Builds the page **once** with `anki-socratic/tools/build_release.sh`
   (single-file `Socratic Review.html`, the hosted `web/` folder, and the cloud VM `bridge/` folder).
2. Puts those exact bytes into every app (the workflow checks the copies are identical):
   - **Mac**: `mac-app/build.sh` -> `Socrates-Mac.zip`
   - **iPad / iPhone**: `ios-app/build-page.sh` + Xcode -> `Socrates.ipa`, `Socrates-unsigned.ipa`
   - **Windows**: `win-app/` (.NET 8 + WebView2) -> `Socrates-Windows.zip`
   - **Cloud VM (Tailscale)**: `Socratic-Bridge.zip` (Node bridge, AnkiMCP proxy, page)
3. Publishes GitHub release `v<version>` marked latest, and refreshes `ios-latest`.

Pushes to other branches build and check every target without publishing (files are on the
run page). To publish from another branch, run the workflow by hand with **publish** ticked.

## Version number

`VERSION` holds major.minor (e.g. `2.7`); CI adds the workflow run number, so builds are
`2.7.41`, `2.7.42`, … The same number is:
- shown in the app under Settings ("Build 2.7.42 · date commit"), as `window.OSR_VERSION`;
- the Mac app's and iPad app's version (CFBundleShortVersionString);
- the Windows app's version (assembly + `build-meta.json`);
- the release tag `v2.7.42`, which the Mac and Windows updaters use to tell they're current.

Local builds are `<VERSION>-dev`. Bump `VERSION` for a bigger release.

## Getting it onto each device

- **Mac**: the app checks for the latest release on launch and every 6 hours and offers to update.
- **Windows**: the app shows when a newer release is out (Settings) and opens its download.
- **iPad / iPhone**: download `Socrates.ipa` from the release and re-sign it (see `ios-app/README.md`).
- **Cloud VM**: download `Socratic-Bridge.zip`, unzip, and from inside the folder run
  `./deploy-to-cloud-vm.sh --update user@host`. The AnkiMCP shim is built into every page
  (`companion/build/src/ankimcp_bridge_shim.js`), so nothing needs injecting by hand any more.
  To keep the VM's current bridge and only change the page, copy just `Socratic Review.html`
  into `~/socratic-bridge/`. Copy `web/` only with a bridge from Dec 18 2026 or later: the hosted
  page loads its scripts from `web/assets/`, which older bridges don't serve.

## Building locally

```bash
anki-socratic/tools/build_release.sh /tmp/socrates-release
OSR_PREBUILT_WEB=/tmp/socrates-release/web mac-app/build.sh --install   # Mac, same page
```

## App name

The app is called **Neurogenesis** everywhere a person sees it: page title, Home Screen name, Mac menu bar/Finder/Dock (via `en.lproj/InfoPlist.strings`, written by `mac-app/build.sh`), iPad/iPhone home screen (`CFBundleDisplayName`), Windows window and taskbar (`AssemblyTitle`), release titles and the bridge's messages.

File and asset names keep the old names on purpose, because installed copies look for them when they update: `Socrates.app`, `Socrates.exe`, `Socrates-Mac.zip`, `Socrates-Windows.zip`, `Socrates.ipa`, `Socratic-Bridge.zip`, `Socratic Review.html`, the bundle id, and the data folders (`~/Documents/Socrates Study Data`, `%LOCALAPPDATA%\Socrates`). Renaming any of these needs a migration step first.

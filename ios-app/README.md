# Socrates for iPad and iPhone

A native iOS / iPadOS app (Swift + WKWebView) around the Socratic Review page, the
iPad counterpart of `mac-app/`.

- Opens the page your bridge serves, by default the Tailscale cloud VM
  `https://socratic-bridge.tail536ea7.ts.net/` (Tailscale must be connected on the
  iPad). Change it in **Settings > Socrates > Server address**, or on the
  "Can't reach" screen.
- **Offline:** after each good load it keeps a copy of the page. With no connection it
  opens that copy (same saved cards and settings), and reloads from the server the next
  time you come back to the app and the server answers.
- **Reminders:** a notification at your reminder time when cards are due, with how many
  reviews are left to your daily goal; a streak nudge in the evening if you haven't
  studied; the due count on the app icon. Settings > Socrates > Reminders.
- **Study data:** the Mac app's `StudyRecorder.js` writes `study-log.jsonl`,
  `tutor-log.jsonl`, `review-history.csv` and daily backups into the app's Documents
  folder: **Files > On My iPad > Socrates**.
- alert / confirm / prompt (pairing), file pickers (Import file), downloads (share
  sheet, Save to Files), microphone for voice answers, Cmd-R reload with a keyboard.

Note: the app has its own storage, separate from the Safari Home Screen web app. On
first launch it pulls your decks by syncing, like a new device. To carry over local-only
data instead, make a backup in the Safari version (Settings > Backup) and restore it here.

## Getting the .ipa

The **iOS app** GitHub Actions workflow (`.github/workflows/ios-app.yml`) builds
`Socrates.ipa` on every change to `ios-app/` (or run it by hand from the Actions tab).

- **Easiest download:** the repo's **ios-latest** release (Releases > "Socrates for iPad
  (latest build)" > `Socrates.ipa`), refreshed on every change merged to main.
- Each run also attaches it as the `Socrates-ipa` artifact. GitHub wraps artifacts in a
  .zip: unzip it and use the `.ipa` inside, never the .zip.

The .ipa carries only a placeholder (ad-hoc) signature, so iOS won't run it as is: sign
it for your device with one of the options below.

### Signulous (or another signing service)
Upload `Socrates.ipa` (not the .zip) in the Signulous app or web portal and install from
there. The bundle id is `com.socraticreview.ios`, minimum iPadOS/iOS 16, arm64.

### Option A: Sideloadly (Mac or Windows, simplest)
1. Install Sideloadly from sideloadly.io and connect the iPad by USB (trust the computer).
2. Drag `Socrates.ipa` into Sideloadly, enter your Apple ID, press Start.
3. On the iPad: Settings > General > VPN & Device Management > your Apple ID > Trust.
   On iPadOS 16+ also turn on Settings > Privacy & Security > Developer Mode.

### Option B: AltStore (refreshes itself over Wi-Fi)
Install AltServer on the Mac and AltStore on the iPad (altstore.io), then open the .ipa
in AltStore. AltStore re-signs it in the background while the Mac is on the same Wi-Fi.

### Option C: Xcode (build from source, no .ipa needed)
```bash
brew install xcodegen
cd ios-app && xcodegen && open Socrates.xcodeproj
```
Select the Socrates target > Signing & Capabilities > Team: your Personal Team (Apple
ID), choose the iPad as the run destination, press Run.

**With a free Apple ID the app stops opening after 7 days** and must be re-signed
(re-run Sideloadly / Xcode, or let AltStore refresh it). A paid Apple Developer account
($99/year) makes that 1 year, and allows TestFlight.

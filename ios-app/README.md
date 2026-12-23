# Socrates for iPad and iPhone

A native iOS / iPadOS app (Swift + WKWebView) around the Socratic Review page, the
iPad counterpart of `mac-app/`.

- **Runs on its own, no server or Tailscale needed.** The Socratic Review page is built
  into the app. Everything you study is saved on the device.
  - **AI tutor on your ChatGPT plan.** In Settings → AI & tutor, choose ChatGPT and tap **Continue with ChatGPT**.
    It needs ChatGPT Plus or Pro; there is no API key and no shortcut. OpenAI's page opens inside the app
    and answers a listener on `127.0.0.1` (`Sources/ChatGptAuth.swift`). The tokens stay in the Keychain.
    Questions count towards your plan's usage. **Sign out of ChatGPT** also ends the session at OpenAI.
    A test in the release workflow runs this code against a stand-in for OpenAI (`Tests/chatgpt.test.mjs`).
  - **AI tutor with Shortcuts.** In Settings → AI Tutor, choose a provider. Tap **Install shortcut**, choose
    Shortcuts and confirm **Add Shortcut**. If needed, save the file and open it from Files.
    Keep the original shortcut name and tap **Test & connect**. ChatGPT and Claude use
    their signed-in iOS apps. Gemini copies the question and opens Gemini. Paste it,
    copy the answer, switch to Shortcuts and paste the reply. The shortcut then returns
    the text to Neurogenesis. These shortcuts send your question and relevant card text
    to the selected provider. They never fall back to a paid API.
  - **AI tutor with API keys.** Choose **Use API keys** and paste your own API key for Claude, Gemini and/or ChatGPT in the app's
    Settings > AI > API keys & providers. Keys are kept in the iPad's Keychain and only
    ever sent to that provider; the app calls the provider's API directly. API use is
    billed by the provider (Gemini has a free tier). When a key is saved the app also
    fetches that provider's model list.
  - **AnkiWeb** runs on the device in built-in mode. Choose **Settings → Sync → AnkiWeb · directly on this device**, sign in using the native prompt, and tap **Sync now**. Sign-in alone does not send your collection. After the first sync the normal Sync button and automatic sync setting also work. The session key stays in Keychain. Sign out before handing over a device. Signing out leaves local cards intact.
  - Direct sync downloads a collection snapshot when changes are pending, exchanges changed rows in a normal sync transaction, and checks counts before committing. It never replaces your entire online collection. Downloads are limited to 128 MB. Use Anki on desktop for structural changes or to reconcile a full-sync request. Images and audio are retrieved as needed. Keep a backup before the first merge.
  - **AnkiMCP** Settings > Anki sync > AnkiMCP > **Connect AnkiMCP** signs in to ankimcp.ai on
    the device; sync then calls the AnkiMCP tunnel directly, with the same call budget as
    before (every call counts against your AnkiMCP plan). Anki must be open on your
    computer with the AnkiMCP add-on connected. A .colpkg file works with no network.
  - **First launch after updating:** the cards, settings, and images the app saved while it
    opened the page from the server are copied into the built-in page once (the server
    copy is left as it was).
- **Server mode (the old way):** turn on Settings > Socrates > **Use a server** to open the
  page your bridge serves instead, by default the Tailscale cloud VM
  `https://socratic-bridge.tail536ea7.ts.net/` (Tailscale must be connected). Change the
  address in Settings > Socrates > Server address. Each mode keeps its own saved cards.
- **Offline (server mode):** after each good load it keeps a copy of the page. With no
  connection it opens that copy (same saved cards and settings), and reloads from the
  server the next time you come back to the app and the server answers.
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

The **Release** GitHub Actions workflow (`.github/workflows/release.yml`, see
`RELEASING.md`) builds `Socrates.ipa` with the same page as the Mac, Windows and VM builds,
on every change to the apps or the page's source (or run it by hand from the Actions tab).

- **Easiest download:** the latest **Socrates 2.x.y** release (Releases > latest), or the
  **ios-latest** release, both refreshed on every change merged to main.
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
ios-app/build-page.sh          # builds the built-in page into Resources/web/ (needs Node)
cd ios-app && xcodegen && open Socrates.xcodeproj
```
Select the Socrates target > Signing & Capabilities > Team: your Personal Team (Apple
ID), choose the iPad as the run destination, press Run.

**With a free Apple ID the app stops opening after 7 days** and must be re-signed
(re-run Sideloadly / Xcode, or let AltStore refresh it). A paid Apple Developer account
($99/year) makes that 1 year, and allows TestFlight.

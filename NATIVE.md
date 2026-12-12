# Socrates native preview

Both apps start in SwiftUI. The first launch guide offers five optional example cards. Replay it from Settings. The Mac version requires macOS 13 or later, and the iPhone and iPad version requires iOS 16 or later. System glass effects use the version 26 SDK and runtime.

## Study without Anki

Create a card with + or use Settings → Preview Classic backup. You can also import a JSON backup or a UTF-8 tab-separated file. Use one line per card with question, answer and an optional deck. Omit the header. Native text cards and reviews live in Application Support/Socrates/Native/library.sqlite. The Mac and iOS libraries are independent.

Today prioritises due reviews, then new cards, up to 20 at a time. Again brings a card back after five minutes. Hard, Good and Easy start at one, two and four days, with longer intervals after successful reviews. Undo reverses the latest rating within the open session. Library practice can reschedule future cards. Progress counts ratings, including retries.

## Moving data

Export a native JSON backup from Settings to transfer cards and review events. Protect this file like your notes. It contains readable text. Import merges missing IDs, ignoring duplicate question and answer pairs in the same deck. It does not overwrite edits or schedules on existing cards. Use a fresh library for a full restore. There is no automatic device sync.

Classic imports copy the text of Front and Back or Answer fields and start fresh schedules. Additional fields, HTML styling, images, cloze templates, suspended cards, Classic statistics and tutor logs are not transferred. Keep your original backup. Open Classic for the original web experience including voice and Anki tools. The Mac bridge is only needed for Classic. The existing platform README files describe Classic.

## Tutor

Offline mode provides initial-letter hints, word overlap and reflection prompts. It cannot judge correctness. To get AI feedback, choose a provider in Settings and enter a compatible model ID and API key. Use a chat completions model for OpenAI, a Messages model for Claude or a generateContent model for Gemini. Sending a message shares the card and up to nine recent turns with that provider and may incur charges. Keys use Keychain. On iOS these keys are shared with Classic. The native tutor thread ends when you leave the card.

## Build and verify

Run `bash mac-app/build.sh` from the repository root to build for the current Mac architecture. The build is ad hoc signed. Run `bash Tests/run.sh` on a Mac for temporary-database and offline tutor tests. Optionally pass a Classic JSON backup path for a read-only migration test. The tests do not send data over the network.

The iOS workflow packages unsigned and placeholder-signed IPAs. Sign with your own provisioning profile before installation. Use the same signing identity and app identifier as your previous installation if you intend to update it. Back up before installing. Only main publishes a release.

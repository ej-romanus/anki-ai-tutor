# Socrates 2.1 native preview

The SwiftUI app opens on Decks. The Mac and wide iPad layout uses Classic’s sidebar. On a phone, use the bottom tabs and More. Replay the first-launch guide in Settings. The Mac version requires macOS 13 or later. The iPhone and iPad version requires iOS 16 or later. The compact navigation uses Liquid Glass on version 26 or later.

## Getting your decks back

Choose **Import file → Preview Classic backup** if the app finds a local backup. Alternatively, choose a JSON backup or a UTF-8 tab-separated file. Each TSV row needs a question, an answer and optionally a deck, without a header. Separate levels of a deck with double colons.

The native importer reads Front and Back or Answer text, deck names, tags, due dates, learning state and FSRS memory when available. It reads profile name, hidden decks and collapsed branches on the first import into an empty library. Additional note fields, templates, media, cloze cards, suspended cards, Classic review logs and tutor history stay in Classic. The profile picture can be selected separately. **Keep the original backup.** Existing native cards retain their schedules when importing again.

Use Add to create a card. Click a deck name and choose Study Now. The chevron expands sub-decks. Right-click or long-press a deck for actions. Browse supports text search, deck:Name, tag:Name, is:due and is:new. Select a column to sort. The Notes view shows the text fields on each native card. Custom study includes future cards and can change their schedules.

## Review

Space shows the answer. The number keys 1 to 4 grade the card. Undo reverses the last grade in the open session. The deck screen refreshes on return. Grades are committed to SQLite immediately. Today's goal counts completed ratings, including retries. A study day rolls over at 4 am.

The Swift scheduler uses Classic’s default FSRS-6 weights, seeded interval selection, load balancing and learning steps. Adjust desired retention in Settings. New cards start with one- and ten-minute learning steps. Lapses use ten-minute relearning. New cards without memory use the initial FSRS state on first rating. This preview applies a library-wide limit of 20 new cards and 200 daily review cards. Custom presets, sibling burying, learning ahead, filtered queues and per-deck limits remain in Classic. A session takes a snapshot of the current queue. Return to Decks for newly due cards.

## Tutor

Use the conversation button or T. Card returns to the question. See the card shows the answer. Offline mode provides initial-letter hints, word overlap and reflection prompts. It cannot judge correctness. To get AI feedback, choose a provider in Settings and enter a compatible model ID and API key. Use a chat completions model for OpenAI, a Messages model for Claude or a generateContent model for Gemini. Sending a message shares the card and up to nine recent turns with that provider and may incur charges. Keys use Keychain. On iOS these keys are shared with Classic. The native conversation ends when you leave the card.

## Data and compatibility

The native database is in Application Support/Socrates/Native/library.sqlite. Mac and iOS libraries are independent. Sync offers native backup transfer or Classic’s Anki sync. Export from Settings to move native cards and review events. Backups contain readable text. Import merges missing IDs, ignoring identical question and answer pairs in the same deck. It does not overwrite existing edits or schedules. Use a fresh library for a full restore. Empty decks, tasks, profile and display preferences are device settings outside the native archive.

Settings → Open Classic retains the original web experience for Anki sync, voice, advanced stats, package import, source tools and rich cards. The Mac bridge is only needed for Classic. Native changes do not write back to Classic. The original platform README files cover Classic functionality.

## Build and checks

In the full repository run `bash mac-app/build.sh` to build for the current architecture. The build is ad hoc signed. Run `bash Tests/run.sh` on Mac. Optionally supply a Classic JSON backup path for read-only migration testing. With Node and the repository's Classic core.js present the tests compare 288 choices with the JavaScript scheduler. For a partial checkout, set CLASSIC_CORE to that file's path. Tests use a temporary database and do not transmit data.

The iOS workflow packages unsigned and placeholder-signed IPAs. Sign with your own provisioning profile before installation. Use the same signing identity and app identifier as your previous installation if updating it. Back up before installing. Only main publishes a release.

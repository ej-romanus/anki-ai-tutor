# Socrates 2.5 native preview

The SwiftUI app opens on Decks. The Mac and wide iPad layout uses Classic’s sidebar. On a phone, use the bottom tabs and More. Replay the first-launch guide in Settings. The Mac version requires macOS 13 or later. The iPhone and iPad version requires iOS 16 or later. The compact navigation uses Liquid Glass on version 26 or later.

## New native workflows

- In **Add → Custom text template**, create a reusable note type, add named fields and define one or more question and answer layouts. Each layout makes its own scheduled card. Use `{{#Hint}}{{Hint}}{{/Hint}}` for optional text or `{{^Hint}}No hint{{/Hint}}` for an empty field. Presets are device-local copies. Changing one leaves existing notes intact until you select it on that note.
- In **Image Occlusion**, draw a rectangle, choose **Keep region and draw another**, then draw the next. Save adds the final rectangle too. Each card hides one region and uses the shared answer. Clozes support nesting and grouped numbers such as `{{c1,2::oxygen}}`.
- In **Browse**, filter the list and choose the stack icon to tag, move, suspend, favourite or bury all matching cards. Check the count before confirming. A concurrent edit cancels the whole operation.
- In **Settings → Themes**, preview colours, adjust corner radius and glass opacity, then apply. Rename a theme before saving a custom preset. Import and export use native theme JSON. Classic theme files have a different format.
- Open a deck and expand **Deck options** to override the retention target and limits, learn ahead or separate siblings on study days. Apply after loading a preset. Subdecks have independent options. Learning and relearning steps can still repeat on the same day.
- **Exam → Written paper** uses text cards, supports timed or untimed answers, and allows flagging before submission. Mark manually or request a suggestion from the configured AI provider for each remaining answer. Review all marks before closing. Exiting discards responses. No reviews are scheduled.
- **Stats → Review report** includes a deck and time filter plus JSON export. Scheduled recall counts successful review-phase ratings among recorded attempts. The seven-day forecast and interval metrics describe the current collection.

## All study tools

Open **All study tools** from the sidebar, More or Settings. Choose **Note types and templates** for the full editor, **Themes and appearance** for Classic customisation or **Decks and full reviewer** for Classic study. The app runs these pages in WebKit inside the SwiftUI window. They work on a snapshot of the native library. Use **Save and close** before leaving or quitting. This commits your changes to SQLite and asks for confirmation if cards or sources will be removed. Unsaved changes can be lost if the app closes. Discarding changes cannot undo an external sync.

Cards, review history and source text move between the two views. Rich cards open in the full reviewer. The first session copies native limits, retention, weights, exam dates and specs. After that the two interfaces have separate settings, themes and queue options. Use the full reviewer to apply Classic presets and themes. Automatic connection and card scripts default to off in this view. Live provider access and sync still depend on your platform, credentials and companion configuration.

**Open Classic** continues to open the older, independent library. For a full Classic JSON backup, start with an empty native library and choose **All study tools → Import and export**. Restoring a full backup replaces the current collection. Keep a separate copy of your media. A native backup includes saved tool data, but external media and browser storage are not bundled. Avoid importing the same collection twice or syncing a converted text import over an existing Anki collection. Test on a disposable profile first.

## Getting your decks back

Choose **Import file → Preview Classic backup** if the app finds a local backup. Alternatively, choose an Anki APKG deck, a COLPKG collection, a JSON backup or a UTF-8 tab-separated file. Each TSV row needs a question, an answer and optionally a deck, without a header. Separate levels of a deck with double colons.

**Keep your original backup.** For the most complete migration, export the collection with scheduling and media. Review the import preview. An export without a review log cannot reconstruct individual answers. Repeated imports add missing IDs and preserve existing native schedules and edits.

The importer understands legacy and Zstandard packages, basic text fields, simple clozes, common embedded images, tags, deck hierarchy, suspended state, intervals and FSRS memory where present. It imports scored review events for matching cards and omits administrative changes. Images are limited to 8 MB each and 64 MB total. Cards with unresolved images are suspended for inspection. Check complex notes against Classic before studying. Custom templates, audio, image occlusion and previous tutor conversations do not transfer faithfully. A Classic backup can also restore profile name, hidden decks and collapsed branches into an empty library.

Use Add to create a card. Click a deck name and choose Study Now. The chevron expands sub-decks. Right-click or long-press a deck for actions. Browse supports text search, deck:Name, tag:Name, is:due and is:new. Select a column to sort. The Notes view shows the text fields on each native card. Custom study includes future cards and can change their schedules.

## Review

Space shows the answer. The number keys 1 to 4 grade the card. Undo reverses the last grade in the open session. The deck screen refreshes on return. Grades are committed to SQLite immediately. Today's goal counts completed ratings, including retries. A study day rolls over at 4 am.

The Swift scheduler starts with Classic’s default FSRS-6 weights, seeded interval selection, load balancing and learning steps. Adjust desired retention in Settings. New cards start with one- and ten-minute learning steps. Lapses use ten-minute relearning. New cards without memory use the initial FSRS state on first rating. Settings controls the library-wide daily limits. Deck limits can further restrict the global queue. The full reviewer has its own presets and filtered queues. A session takes a snapshot of the current queue. Return to Decks for newly due cards.

## Note types and appearance

Choose a note type in Add. Basic, reversed, optional reverse, typed answer, Cloze, Image Occlusion and Socratic Card use SwiftUI controls. Use numbered deletions such as `{{c1::Paris::city}}`. Reversed cards and separate cloze numbers have independent schedules. Editing an authored note preserves sibling schedules. Removing a sibling by changing the template is blocked. Delete individual cards deliberately in Browse. For a new occlusion, select a diagram and drag a rectangle over each area to test. Custom text templates can substitute `{{Front}}`, `{{Back}}`, `{{Deck}}`, `{{Source}}` and extra field names.

Use Settings → Type and cards to change typeface, size, alignment, width, grade palette, intervals, pass/fail, reveal motion and deck wallpaper. The system Reduce Motion setting takes precedence. Search Browse with `note:Cloze`, `is:suspended` or `is:leech`.

## Planning and exam study

Use Stats → Exam preparation for a specific deck. Subdecks have separate dates. A 30-day ramp adds up to seven percentage points to target retention, capped at 97% unless the existing target is higher. Through the penultimate study day, new day intervals stop before the exam. On the final available day no positive interval can fit. Use Final pass for existing cards forecast below target. This starts an ordinary graded review. The percentage measures active cards meeting their FSRS forecast target. It cannot predict exam marks. The ramp and similarity thresholds are adjustable implementation choices in code, without validation as universal learning rules.

- Test out checks text answers locally for an exact match. Other attempts require a configured AI provider. Confirm a sure, correct answer to record the first Easy.
- Confidence is optional. The chart shows the proportion rated Hard or higher at each confidence level. Mistakes prioritises confident misses. Card doctor only changes text after approval.
- Final drill repeats Hard and Again as practice. Confusables uses local word overlap and recent feedback. A suggested pair can be a false positive.
- Import a line-based text specification or paste points. Coverage uses the Spec field and matching phrases. Paste supporting material before choosing Make cards for this point. Review all matches and quotes.
- Daily plan estimates a session length from past answer times. Spreading or shifting reviews changes dates only after confirmation. No new grade is recorded.
- Settings → FSRS-6 optimiser fits the bundled Classic optimiser on device. It needs at least 50 eligible intervals and histories with known initial learning steps. Older native journal entries without phase metadata may be excluded. Training loss is an in-sample measure. Monthly fitting is opt-in and runs on launch. Applying weights is manual and affects future reviews.

## Native coverage and limits

| Area | Available in SwiftUI | Classic features to check in All study tools |
| --- | --- | --- |
| Cards | Seven stock types, reusable layouts, nested and grouped clozes, rectangular regions and batch editing | Full HTML/CSS templates, nonrectangular shapes, audio and arbitrary imported template execution |
| Look | Native theme exchange, colour presets, glass, wallpaper and reviewer controls | Classic theme files and individual component blur controls |
| Scheduling | FSRS-6, fitting, load balancing, exam dates, manual shifts, deck presets, sibling separation and learning ahead | Custom step sequences, queue ordering and filtered decks |
| Tutor | Repository method, voice, mistakes, source-assisted repair, history and timed papers with optional AI marking | Continuous cross-card conversation and the full Classic exam question bank |
| Data | Local SQLite, native backup, common package imports, text transcripts and image OCR | Two-way Anki sync, all export formats, conflict handling, VM and phone services |
| Progress | Calendar, review counts, confidence, forecast, coverage and JSON report export | Remaining detailed charts and Classic report formats |

The last column lists features without a complete SwiftUI equivalent. Device services, media, external integrations and arbitrary templates require separate testing.

## Tutor

Use the conversation button or T. Card returns to the question. See the card shows the answer. Offline mode provides initial-letter hints, word overlap and reflection prompts. It cannot judge correctness. To get AI feedback, choose a provider in Settings and enter a compatible model ID and API key. Use a chat completions model for OpenAI, a Messages model for Claude or a generateContent model for Gemini. The selected provider receives the card, up to twelve turns, attempt information and up to three previous summaries. Provider charges may apply. Keys use Keychain. On iOS these keys are shared with Classic.

The AI tutor uses the METHOD section in the repository’s socratic_tutor.md. Swift tracks the initial assessment, limits scaffolding and requires a restatement after revealing the answer. Assisted attempts count as Again. Automatic grading is optional. Model decisions can still be wrong. History and Mistakes let you revisit feedback and repair cards. Dictation requires device support for on-device recognition and microphone and speech permissions.

## Reading and practice

Reading adapts the small, focused prompts, cloze deletion and source tracking in [SuperMemo’s Twenty Rules](https://www.supermemo.com/en/blog/twenty-rules-of-formulating-knowledge). Paste text with a title and source, choose a deck and priority, then work through one passage at a time. Postpone a passage for a day or enter a phrase to make a cloze. Generated cards use the repository’s generator and critic prompts and send reading material to your chosen provider. Review the supporting extract before saving. A matching quote alone does not prove the answer.

Exam offers self-marked practice without changing FSRS dates. Open All study tools for the Classic exam workflow and detailed analytics.

## Data and compatibility

The native database is in Application Support/Socrates/Native/library.sqlite. Mac and iOS libraries are independent. Sync offers native backup transfer or Classic’s Anki sync. Export from Settings to move native cards, readings, journal and review events. Backups contain readable text. Import merges missing IDs, deduplicating TSV rows by deck, question and answer. It does not overwrite existing edits or schedules. Use a fresh library for a full restore. Empty decks, tasks, profile and display preferences are device settings outside the native archive.

Settings → Open Classic retains the original web experience for Anki sync, advanced stats, source tools and rich cards. The Mac bridge supports online services in the embedded tools as well. Native changes do not write back to Classic. The original platform README files cover Classic functionality.

## Build and checks

In a complete checkout, install the locked companion dependencies with `npm ci` in `anki-socratic/companion/build`. From the root, run `bash anki-socratic/tools/study-preview.sh` to generate the web ZIP and companion HTML in StudyBuild. Run `bash mac-app/build.sh` to build for the current architecture. The first build fetches SHA-256 pinned Zstandard 1.5.7 source for the decoder. Set ZSTD_ARCHIVE to an absolute path to the corresponding source tarball to build offline. The build is ad hoc signed. The Mac build generates and embeds the companion page. A running bridge or a configured external bridge can still serve an older page. Run `bash Tests/run.sh` on Mac. Optionally supply APKG, COLPKG or Classic JSON paths for read-only migration testing. With Node and the repository's Classic core.js present the tests compare 288 choices with the JavaScript scheduler. For a partial checkout, set CLASSIC_CORE to that file's path. Tests use a temporary database and do not transmit data.

The iOS workflow packages unsigned and placeholder-signed IPAs. Sign with your own provisioning profile before installation. Use the same signing identity and app identifier as your previous installation if updating it. Back up before installing. Only main publishes a release.

## Review checklist for 2.5

The three shared review branches are stacked. Review [study controls](https://github.com/ej-romanus/anki-ai-tutor/pull/31), [confidence and contrast](https://github.com/ej-romanus/anki-ai-tutor/pull/32) and [spec and sources](https://github.com/ej-romanus/anki-ai-tutor/pull/33) in order. Retarget child PRs to the merged base as needed. Native changes live on [codex/native-socrates](https://github.com/ej-romanus/anki-ai-tutor/tree/codex/native-socrates).

1. Run `node anki-socratic/tests/study.test.mjs` and `bash Tests/run.sh`. The native suite requires macOS. For the browser test build the preview first, then run `node anki-socratic/tests/study.browser.cjs` from the root with Playwright and Chromium available. It uses temporary browser storage, sample data and mocked AI. It writes screenshots under StudyBuild.
2. Test source passages with a provider you trust before using personal notes. Verify supported and unsupported statements, review the proposed splits and decline at least one edit. Confirm the original stays intact.
3. Check a real phone and iPad with large text and Reduce Motion enabled. Test audio, OCR, file access, offline launch, tutor cancellation and backgrounding on each platform.
4. Test Anki sync with a separate disposable profile. Verify conflict handling and timestamps before sending any production collection. The automated sync checks use mocks. No live AnkiMCP requests are necessary.

The coverage table distinguishes the SwiftUI features from the embedded tools. The monthly fit does not automatically change desired retention. The transcript importer reads local caption files. It does not retrieve videos. The native practice time budget is an estimate and does not stop the session mid-card.

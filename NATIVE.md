# Socrates 2.6 native preview

The SwiftUI app opens on Decks. The Mac and wide iPad layout uses Classic’s sidebar. On a phone, use the bottom tabs and More. Replay the first-launch guide in Settings. The Mac version requires macOS 13 or later. The iPhone and iPad version requires iOS 16 or later. The compact navigation uses Liquid Glass on version 26 or later.

## New native workflows

- In **Add → Custom text template**, create a reusable note type, add named fields and define one or more question and answer layouts. Each layout makes its own scheduled card. Use `{{#Hint}}{{Hint}}{{/Hint}}` for optional text or `{{^Hint}}No hint{{/Hint}}` for an empty field. Presets are device-local copies. Changing one leaves existing notes intact until you select it on that note.
- In **Image Occlusion**, draw a rectangle, choose **Keep region and draw another**, then draw the next. Save adds the final rectangle too. Each card hides one region and uses the shared answer. Clozes support nesting and grouped numbers such as `{{c1,2::oxygen}}`.
- In **Browse**, filter the list and choose the stack icon to tag, move, suspend, favourite or bury all matching cards. Check the count before confirming. A concurrent edit cancels the whole operation.
- In **Settings → Themes**, preview colours, adjust corner radius and glass opacity, then apply. Rename a theme before saving a custom preset. Import and export use native theme JSON. Classic theme files have a different format.
- Open a deck and expand **Deck options** to override the retention target and limits, learn ahead or separate siblings on study days. Apply after loading a preset. Subdecks have independent options. Learning and relearning steps can still repeat on the same day.
- **Exam → Written paper** uses text cards, supports timed or untimed answers, and allows flagging before submission. Mark manually or request a suggestion from the configured AI provider for each remaining answer. Review all marks before closing. Save and exit keeps your paper in SQLite. Timers continue while away. You can review completed papers or retry missed questions. Generated papers support short answers, extended responses and multiple choice. No reviews are scheduled.
- **Stats → Review report** includes a deck and time filter plus JSON export. Scheduled recall counts successful review-phase ratings among recorded attempts. The seven-day forecast and interval metrics describe the current collection.

## All study tools

Open **All study tools** from the sidebar, More or Settings. These destinations open SwiftUI screens. Cards and reviews use SQLite directly. There is no Save and close step in the native screens. Use **Note types** to start a card, **Deck options** to move a deck or adjust study steps and **Filtered study** for a named selection. The practice toggle leaves review dates unchanged.

The Mac app creates its Classic browser only if you open it. **Settings → Open original Classic library** keeps the older independent library available. **Settings → Open 2.5 compatibility tools** retains the previous WebKit workspace for unsupported functions. Only this compatibility workspace requires **Save and close** to commit changes to the native database. Keep a backup before switching. A change sent to an external service cannot be undone by discarding local changes.

## AnkiConnect

Open **Sync with Anki**. Use a local AnkiConnect instance on the same Mac or a trusted HTTPS endpoint. On a phone, localhost refers to the phone. Use the companion address and pairing code in Tutor settings for a remote companion. No automatic scan runs at launch.

Preview reads matching cards, notes and review history. Confirm the counts before applying. The app recognises a link by its endpoint and card identifier. Conflicting edits and unlinked duplicates are skipped. New outbound cards require an explicit deck selection and must be Basic text cards. Linked Basic notes can send edits. The connector can also transfer tags, deck moves, suspension, review events and review intervals. It cannot reproduce exact Anki FSRS memory or learning steps. Review dates on pull are estimates. Deletions, media transfer, arbitrary model changes and remote preset changes are outside this native adapter. Back up both sides before syncing. If a request fails, earlier remote changes may already have been committed.

## Getting your decks back

Choose **Import file → Preview Classic backup** if the app finds a local backup. Alternatively, choose an Anki APKG deck, a COLPKG collection, a JSON backup or a UTF-8 tab-separated file. Each TSV row needs a question, an answer and optionally a deck, without a header. Separate levels of a deck with double colons.

**Keep your original backup.** For the most complete migration, export the collection with scheduling and media. Review the import preview. An export without a review log cannot reconstruct individual answers. Repeated imports add missing IDs and preserve existing native schedules and edits.

The importer understands legacy and Zstandard packages, rich text fields, nested clozes, common embedded images and local recordings, tags, deck hierarchy, suspended state, intervals and FSRS memory where present. It imports scored review events for matching cards and omits administrative changes. Images are limited to 8 MB each and 64 MB total. Cards with unresolved images are suspended for inspection. Check complex notes against Classic before studying. Complex templates, unresolved external media and previous Classic tutor conversations may not transfer faithfully. A Classic backup can also restore profile name, hidden decks and collapsed branches into an empty library.

Use Add to create a card. Click a deck name and choose Study Now. The chevron expands sub-decks. Right-click or long-press a deck for actions. Browse supports text search, deck:Name, tag:Name, is:due and is:new. Select a column to sort. The Notes view shows the text fields on each native card. Custom study includes future cards and can change their schedules.

## Review

Space shows the answer. The number keys 1 to 4 grade the card. Undo reverses the last grade in the open session. The deck screen refreshes on return. Grades are committed to SQLite immediately. Today's goal counts completed ratings, including retries. A study day rolls over at 4 am.

The Swift scheduler starts with Classic’s default FSRS-6 weights, seeded interval selection, load balancing and learning steps. Adjust desired retention in Settings. New cards start with one- and ten-minute learning steps. Lapses use ten-minute relearning. New cards without memory use the initial FSRS state on first rating. Settings controls the library-wide daily limits. Deck limits can further restrict the global queue. Custom learning and relearning steps use whole minutes. You can set a maximum interval, review ordering, automatic reveal, a timer and a leech threshold. A session takes a snapshot of the current queue. Return to Decks for newly due cards.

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
- Settings → FSRS-6 optimiser uses the Swift port of the FSRS-6 optimiser. It needs at least 50 eligible intervals and histories with known initial learning steps. Older native journal entries without phase metadata may be excluded. Training loss is an in-sample measure. Monthly fitting is opt-in and runs on launch. Applying weights is manual and affects future reviews.

## Native coverage and limits

| Area | Native coverage | Remaining differences |
| --- | --- | --- |
| Cards | Swift template expansion, text styles, audio, rectangular and elliptical drawing, imported normalised polygons, custom layouts, batch editing and duplicate search | Arbitrary JavaScript, browser CSS, remote assets, video and complex occlusion groups |
| Appearance | Native theme files, colour and glass controls, presets, wallpaper and review typography | Classic theme file format and individual component effects |
| Scheduling | Native FSRS-6 fitting, steps, leeches, deck presets, learning ahead, ordering, sibling separation and saved filtered study | Classic queue mixing, per-weekday weighting and automatic grading actions |
| Tutor and exams | Cross-card transcripts, repository teaching method, on-device speech, paired companion, saved question sets, timed generation, marking and retries | Native history keeps transcripts and sends the latest summaries for context. Classic sessions and external question banks are separate |
| Data | SQLite, JSON backup, CSV and TSV import, package import, TSV and APKG export, AnkiConnect preview and conflict checks | AnkiMCP OAuth, cloud inbox reconciliation, full-fidelity Anki package editing and VM-specific services |
| Progress | Calendar, scheduled recall, diagnosis and self-rating comparisons, forecasts, coverage, topic marks and JSON report export | Remaining Classic charts and report formats |

## Tutor

Use the conversation button or T. Card returns to the question. See the card shows the answer. Offline mode provides initial-letter hints, word overlap and reflection prompts. It cannot judge correctness. To get AI feedback, choose a provider in Settings and enter a compatible model ID and API key. Use a chat completions model for OpenAI, a Messages model for Claude or a generateContent model for Gemini. The selected provider receives the card, up to twelve turns, attempt information and up to three previous summaries. Provider charges may apply. Keys use Keychain. On iOS these keys are shared with Classic.

The AI tutor uses the METHOD section in the repository’s socratic_tutor.md. Swift tracks the initial assessment, limits scaffolding and requires a restatement after revealing the answer. Assisted attempts count as Again. Automatic grading is optional. Model decisions can still be wrong. History and Mistakes let you revisit feedback and repair cards. Dictation requires device support for on-device recognition and microphone and speech permissions.

## Reading and practice

Reading adapts the small, focused prompts, cloze deletion and source tracking in [SuperMemo’s Twenty Rules](https://www.supermemo.com/en/blog/twenty-rules-of-formulating-knowledge). Paste text with a title and source, choose a deck and priority, then work through one passage at a time. Postpone a passage for a day or enter a phrase to make a cloze. Generated cards use the repository’s generator and critic prompts and send reading material to your chosen provider. Review the supporting extract before saving. A matching quote alone does not prove the answer.

Exam offers self-marked practice without changing FSRS dates. Use Exam for saved papers, topic results and retries.

## Data and compatibility

The native database is in Application Support/Socrates/Native/library.sqlite. Mac and iOS libraries are independent. The native backup includes readable card and review data, sources, saved papers, tutor transcripts and selected study preferences. It excludes provider keys, pairing tokens and browser media storage. Settings restore only into an empty library. Keep exported files private.

Import CSV or TSV with question, answer, optional deck and optional tags. APKG export creates one Basic-style card per question with embedded local media and optional review dates. It flattens the layouts. Occlusion images are included on the answer side only. Use native JSON to keep the actual masks, templates, scheduling and note families.

## Build and checks

In a complete checkout, install the locked companion dependencies with `npm ci` in `anki-socratic/companion/build`. From the root, run `bash anki-socratic/tools/study-preview.sh` to generate the web ZIP and companion HTML in StudyBuild. Run `bash mac-app/build.sh` to build for the current architecture. The first build fetches SHA-256 pinned Zstandard 1.5.7 source for the decoder. Set ZSTD_ARCHIVE to an absolute path to the corresponding source tarball to build offline. The build is ad hoc signed. The Mac build generates and embeds the companion page. A running bridge or a configured external bridge can still serve an older page. Run `bash Tests/run.sh` on Mac. Optionally supply APKG, COLPKG or Classic JSON paths for read-only migration testing. With Node and the repository's Classic core.js present the tests compare 288 choices with the JavaScript scheduler. For a partial checkout, set CLASSIC_CORE to that file's path. Tests use a temporary database and do not transmit data.

The iOS workflow packages unsigned and placeholder-signed IPAs. Sign with your own provisioning profile before installation. Use the same signing identity and app identifier as your previous installation if updating it. Back up before installing. Only main publishes a release.

## Review checklist for 2.6

The three shared review branches are stacked. Review [study controls](https://github.com/ej-romanus/anki-ai-tutor/pull/31), [confidence and contrast](https://github.com/ej-romanus/anki-ai-tutor/pull/32) and [spec and sources](https://github.com/ej-romanus/anki-ai-tutor/pull/33) in order. Retarget child PRs to the merged base as needed. Native changes live on [codex/native-socrates](https://github.com/ej-romanus/anki-ai-tutor/tree/codex/native-socrates).

1. Run `node anki-socratic/tests/study.test.mjs` and `bash Tests/run.sh`. The native suite requires macOS. For the browser test build the preview first, then run `node anki-socratic/tests/study.browser.cjs` from the root with Playwright and Chromium available. It uses temporary browser storage, sample data and mocked AI. It writes screenshots under StudyBuild.
2. Test source passages with a provider you trust before using personal notes. Verify supported and unsupported statements, review the proposed splits and decline at least one edit. Confirm the original stays intact.
3. Check a real phone and iPad with large text and Reduce Motion enabled. Test audio, OCR, file access, offline launch, tutor cancellation and backgrounding on each platform.
4. Test Anki sync with a separate disposable profile. Verify conflict handling and timestamps before sending any production collection. The automated sync checks use mocks. No live AnkiMCP requests are necessary.

Run `TEST_ANKI_FIXTURE=1 bash Tests/run.sh` to exercise a temporary loopback AnkiConnect fixture. It does not use a production profile. The monthly fit does not automatically change desired retention. The transcript importer reads local caption files. It does not retrieve videos. The native practice time budget is an estimate and does not stop the session mid-card.

# Socratic Review for Anki

An Anki add-on that replaces flashcard flipping with Socratic questioning.
Click a deck and Claude questions you on that deck's due cards, following a
card-by-card tutoring method (`addon/methods/socratic_tutor.md`) on top of the
[socratic-tutor](../socratic-tutor/SKILL.md) skill from this repository. As
the conversation goes, it grades each card Again / Hard / Good / Easy from
what you actually said, and that grade is passed to Anki's own scheduler.
FSRS updates, the review is logged, and it syncs to AnkiWeb, exactly as if
you had pressed the button yourself.

![The session window](preview.png)

It works alongside deck-list themes such as Onigiri: you keep your deck
list, and only what happens when you click a deck changes. It also works
from your phone (see [On your phone](#on-your-phone)).

## How it works

1. You click a deck. The add-on takes the deck list's `open:<deck id>`
   command (or, if a theme opens decks another way, it catches the move to
   the overview screen) and opens the session window instead.
2. It asks Anki's scheduler for the deck's queued cards, so daily limits,
   learning steps and display order are respected, and gives the tutor a
   small working set (4 by default), front, back and any images included.
3. The tutor asks one question at a time and never shows you the back
   before you have tried. It may link related cards into one question.
4. When it has enough evidence about a card it calls a `grade_card` tool.
   The add-on answers the card through `col.sched.answer_card`, the same
   call the reviewer's buttons make, then tops the working set up from the
   queue. The window shows the rating and the next interval; click a grade
   to see the card's front and back.
5. The tutor keeps short notes on your misconceptions per deck and reads
   them at the start of your next session on that deck.
6. Card diagrams go to the tutor as images, with their size in pixels.
   When a question needs a diagram, the tutor shows it above the question
   (click to enlarge). It can also cover parts of a diagram, image
   occlusion style, as it sees fit: typically the labels on a labelled
   diagram, each covered box tagged A, B, C so it can ask "what is B?".
   Tap a box to reveal it. A card's back (answer) diagram is only shown
   before grading with its answers covered.
7. The **answer mode** switch in the session decides what the tutor may
   draw on. The flashcard is always the anchor: it is what is asked and
   what is graded.
   - **Card**: only the flashcard.
   - **Sources**: the flashcard plus the sources you have added to this
     deck (or a parent deck), and nothing else.
   - **Web**: the flashcard, your sources, the tutor's own knowledge and
     web searches; pages it used are listed under its message.

### The tutoring method

For each card the tutor asks first and lets you answer in your own words.
It then silently splits the card's answer into idea units and scores your
first answer on them. It diagnoses one of: complete, partial or fuzzy,
rote without depth, misconception, or blank. Help comes in steps: a pump
("what else?"), then a hint, then a prompt, then the answer itself, which
you restate in your own words. Misconceptions get a short refutation.
Grading is strict:
any hint means Again, since the card wasn't recalled unaided. Each grade
shows the idea units you hit, half-hit or missed, the diagnosis and the
hints used.

When a card itself seems to be the problem (ambiguous, overloaded, or you
keep confusing it with another), the tutor suggests a change under the
grade: a clearer replacement, a split, a misconception or contrast card,
your own example added to the card, or a flag for rework. Nothing changes
in your deck until you press **Apply**. Replacements suspend the original.

### Making flashcards

**Make flashcards…** (Tools menu, a deck's gear menu, the overview screen,
the session's "Sources & make cards…" link, or the phone's deck list)
opens a page where you:

1. Add sources to a deck: files (PDF, Word, PowerPoint, Excel, text,
   Markdown, HTML, CSV/JSON, images), lecture recordings (audio or video,
   transcribed on your computer, see below), a link to a web page or PDF, or
   pasted text. They are kept per deck in the add-on's `user_files`.
2. Say what the cards should cover (optional if you tick sources) and
   whether Claude may use the internet. With no sources and the internet
   ticked, cards are made from web research; with neither, from Claude's
   own knowledge of your request.
3. Pick level, time horizon, card mix and count, then **Make cards**.
   Claude follows a card-writing method (`addon/methods/flashcard_generator.md`):
   a concept map first, a spread across levels of thinking, one fact per
   card, short answers with an elaboration, and contrast cards for
   look-alikes. A second pass checks every card against the sources and
   rewrites or drops weak ones (you can turn it off).
4. Tick the cards you want and add them. They use a "Socratic Card" note
   type (Front, Answer, Elaboration, Visual, Mnemonic, Hook, Source, Spec,
   Command, Steps), with tags for level, card type, cluster and sibling
   group that the tutor reads. It questions you on one sibling per session.
   The card front reads like an exam question: the topic and spec point
   (`Biological membranes › (c)(i) …`), a coloured badge for the command
   word (Explain, Describe, State …, filled in from the question when left
   empty), the question, and a collapsible "▸ N steps" list of the marking
   points. Each part shows only when its field has something in it. The
   tutor gets the same parts, credits each marking point you make, and
   tells you how many of N you got. Older Socratic Cards gain the new
   fields; templates you haven't edited are updated.

### Speaking and recordings

Speech is turned into text on your computer itself: nothing is uploaded,
and it costs nothing.

- **Mac** (macOS 26 or later): Apple's on-device speech recognition.
- **Windows** (64-bit): [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
  (MIT), downloaded into the add-on's `user_files/whisper` the first time
  you use the mic or add a recording, after asking: about 150 MB with the
  default `base.en` model, or 490 MB with `small.en` (`whisper_model` in
  the config), which is more accurate but slower. Recordings other than
  WAV, MP3, FLAC and Ogg are decoded by Qt first; if one won't read, save
  it as MP3 or WAV.

- **Speak an answer:** the mic beside Send in the session window. Click,
  talk, click again (or press Esc); the words appear in the box for you to
  check before sending. On the phone, use the keyboard's own dictation.
- **Recordings as sources:** add audio (m4a, mp3, wav, aiff, aac, caf, flac)
  or video (mp4, mov, m4v) on the Make flashcards page. The transcript is
  kept, labelled Audio or Video, and used like any other source.

The recogniser doesn't know biology, so afterwards a word that isn't
English and sounds almost like a term on your cards is replaced by that
term ("sitopasm" → "cytoplasm"); whisper.cpp is also given those terms
as a hint. On a Mac, the small Swift helper that calls the recogniser
(`addon/transcribe/Transcribe.swift`) is compiled the first time it's
needed; that needs Apple's command line tools (`xcode-select --install`).

![Image occlusion: the tutor has covered a diagram's labels](preview-diagram.png)

If nothing is due, the session becomes free practice on cards you have seen
before, and the schedule is left alone.

## Install

```bash
./build.sh
```

That makes `socratic_review.ankiaddon` (on Windows, run it from Git Bash
or WSL, or copy the `addon` folder into Anki's `addons21` folder as
`socratic_review`). Double-click it, or in Anki use Tools > Add-ons >
Install from file. Restart Anki. It works on macOS and Windows.

### Two ways to reach Claude

**Claude Code (no API bill).** If the `claude` command is installed and
signed in with your Claude account, the add-on runs each tutor turn through
it (`claude -p`, with Claude Code's tools switched off apart from web
search and fetch in the Web answer mode). Turns count
against your Claude plan's usage limits instead of being billed per token.
To set it up:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

On Windows, in PowerShell:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Then run `claude` once in Terminal (PowerShell on Windows) and sign in
with your Claude account.
The add-on finds it automatically (see `claude_path` in the config if not).
Card diagrams are sent too; they use more of your plan's usage than text
(set `send_images` to false to stop sending them).

**Claude API.** If Claude Code isn't installed, you are asked for an API
key from console.anthropic.com, stored in the add-on's config on your
computer and billed per token.

`backend` in the config forces one or the other.

Requires Anki 23.10 or later. Turn FSRS on in a deck's options for the
grades to drive FSRS; otherwise they drive SM-2.

## On your phone

The add-on runs a small web server so you can use Socratic Review from an
iPhone (or any phone). Anki on your Mac stays the engine: the tutor runs
there through Claude Code (so still on your subscription), grades go into
the Mac's collection, and when you end a session on the phone, Anki syncs
it to AnkiWeb. Your phone needs to reach the Mac, so Anki must be open and
the Mac awake.

1. In Anki: Tools > Socratic Review > Use on your phone.
2. Scan the QR code with the phone's camera (same Wi-Fi as the Mac) and
   open it in Safari.
3. Share > Add to Home Screen. It then opens like an app: your deck list
   with today's counts, tap a deck, and you're in a session.

The first time, macOS asks whether Anki may accept incoming network
connections: allow it. On Windows (where everything above says Mac, read
PC), Windows Defender Firewall asks instead: allow Anki on private
networks, and set your Wi-Fi to a private network. To use it away from home, install
[Tailscale](https://tailscale.com) on both and open the link with the
Mac's Tailscale address. The link contains a secret token; "New link" in
the same dialog makes a fresh one and signs out any phone using the old
one. Set `phone_access` to false in the config to turn the server off.

A session is the same session wherever it is shown: start on the Mac and
continue on the phone (the deck list offers "Continue session"), or the
other way round.

![The phone app](preview-phone.png)

## On claude.ai, working offline and syncing to Anki

`claude-app/` is a full flashcard app published as a Claude app (an artifact
on claude.ai). It keeps its own copy of your collection in your Claude
account, so you can study for weeks without the Mac, then sync when Anki is
open again.

- **Home first**, in Onigiri's "Things" look: the deck list, sidebar, tasks,
  active-cards ring, weekly reviews and heatmap. Its files are Onigiri's own
  (MIT, Noah Lloyd Robson), run in the app as they run in Anki.
- **Scheduling is FSRS-6**, the same maths as Anki (checked against Anki's
  own memory-state code), with Anki's v3 queues: learning steps, relearning,
  daily limits, bury siblings, leeches, new-card order, day rollover.
- **Every stock note type**: Basic, Basic (and reversed), Basic (optional
  reversed), Basic (type in the answer), Cloze (nested clozes, hints,
  `c1,2`) and Image Occlusion in Anki's own format, plus your own types.
  Cards render as Anki renders them: `{{type:}}` answer comparison,
  `{{tts}}` and `[sound:]` audio, `\(…\)` and `\[…\]` maths (with `\ce`),
  `{{hint:}}`, conditionals and the special fields. Cards look as they do
  in Anki: the note type's own styling and background (Settings ▸ Card
  text; or Onigiri's card styling), Anki's `nightMode` classes in dark
  mode, Anki's base reviewer rules, and the note type's own scripts
  (Settings ▸ Studying; turn them off for a shared deck you don't trust).
  This was checked against Anki's own rendering of the same cards after a
  sync, at desktop and phone sizes.
- **Note types** (Browse ▸ … ▸ Note types, or Settings): add, clone, rename
  and delete types; add, rename, reorder and delete fields; choose the sort
  field; edit the front, back and styling of each card type with a live
  preview; add, reorder and remove card types. **Change note type** maps
  fields and cards as Anki's dialog does.
- **Editor**: bold, italic, underline, super/subscript, text colour,
  highlight, lists, clear formatting, cloze (`Ctrl+Shift+C`, same number with
  `Alt`), maths, images (choose, paste or drop), the HTML editor
  (`Ctrl+Shift+X`), pinned fields that stay for the next note, a duplicate
  warning, tag suggestions, and a box-and-ellipse **image occlusion editor**
  (group, ungroup, "hide all" or "hide one").
- **Browse**: Anki's search syntax (fields, `deck:`, `tag:`, `is:`, `flag:`,
  `prop:` including FSRS `s`/`d`/`r`, `rated:`, `added:`, `re:`, `nc:`,
  `dupe:` …), cards or notes mode, a column picker, a sidebar (saved
  searches, today, card state, seven flags, decks, note types, a tag tree
  with rename and delete), preview, find and replace, reposition, set due
  date, forget, change deck or note type, find duplicates, empty cards and
  check database.
- **Decks and scheduling**: filtered decks (two filters, nine orders,
  reschedule or preview), moving decks, and the whole deck options page:
  daily limits (including "new cards ignore review limit" and "limits start
  from top"), display order, burying, audio, answer timer, auto advance, easy
  days, load balancing and the deck description. **FSRS**: optimize the
  parameters on your own reviews, evaluate them, and reschedule. From the
  FSRS Helper add-on: postpone, advance and disperse siblings.
- **Reviewer**: show answer, grade 1–4 with interval previews, undo, edit
  in place, seven flags, mark, bury, suspend, set due date, card info,
  replay audio (`R`), auto advance (`Shift+A`), an optional pass/fail mode,
  Onigiri's **More** panel (flags, mark, auto advance, options, card info,
  bury and suspend card or note, set due date, reset, create copy, delete,
  audio −5s / replay / pause / +5s, record and replay your voice, each with
  its Anki shortcut),
  read-aloud for cards with no audio, custom study, and the **Socratic
  tutor** on `T` (or on every card, in Settings). The tutor opens as a
  screen of its own: only its questions and your answers, with no card,
  deck name or counts showing. When it finishes, a result screen gives the
  grade it suggests, the answer, and what to work on; you still choose the
  rating there, and the next question follows in the tutor. The tutor runs
  a session like a supervision: it asks one question at a time, often opens
  with a real-life scene, and makes you predict, explain, apply or spot the
  flaw rather than recite. It sees the cards you have done this session
  (with your ratings, their new intervals and any gaps) and the next few
  cards, so it can build on earlier answers and move between topics
  naturally.
- **Add** (by hand, or have Claude draft cards from your sources),
  **Stats** (today, habit (streak, best streak, days studied, study time),
  memory (cards you'd recall now, due tomorrow and this week), topics
  weakest first, the tutor's grades and recent gaps, forecast, reviews,
  cards added, answer buttons, card counts, true retention, intervals,
  stability, difficulty, retrievability, hour of day). The home screen
  shows today's goal (reviews a day, set in Settings), your streak and
  minutes studied. The streak counts any day you study, separately from
  the goal, so a short day keeps it. Stats also covers study sessions,
  study time a day, days of the week, retention by week, cards maturing,
  answer times, how new cards are going, the workload ahead, the cards you
  keep forgetting, time per topic and how often you take the tutor's
  suggested rating;
- **Profile**: your name and photo at the top of the sidebar, with a level
  that grows with your reviews, your study life in numbers, and milestones;
- **Appearance**: Onigiri-style colours for every part of the app (accent,
  backgrounds, sidebar, text, borders, deck counts, answer buttons, charts,
  the active-cards ring), separately for light and dark, with ready-made
  themes, a wallpaper behind your decks with see-through sidebar, deck list
  and widgets, the font, card width and card text size; copy a theme to
  share it. Changes show at once; **Import** (tab-separated or CSV text, and this app's
  backups), and **Export** and **Backup**, saved as files.
- **Export to Anki without the Mac**: Export ▸ "Anki deck package" builds a
  real `.apkg` in the app (note types, decks, presets, cards with their
  FSRS scheduling and review history, pictures). The viewer saves it as
  `NAME.apkg.zip`: rename it to `.apkg` in Files, open it in AnkiMobile (or
  Anki), and AnkiMobile syncs it to AnkiWeb. Anki adds notes it doesn't
  have and skips ones it has (matched by each note's guid), and it doesn't change
  the scheduling of cards it already has, so by default the package holds
  only notes that aren't in Anki yet.
- **iPhone and iPad**: on a phone the sidebar becomes a tab bar at the
  bottom, the answer buttons become large touch targets with a Show answer
  button, and every page fits the screen; on an iPad it keeps the sidebar.
- Note types you make, image occlusion notes and their pictures, preset
  options, deck descriptions, note type changes and deleted cards all go to
  Anki at the next sync. Filtered decks stay in the app.
- **Any language, and maths**: cards, the tutor and your answers work in
  any script. Arabic, Hebrew, Persian and Urdu read right to left (each
  paragraph and box takes its direction from its own words), and typing
  Chinese, Japanese or Korean through an input method doesn't send early on
  Enter. The tutor answers in the language you write in, and the card maker
  writes in the language of your material. Formulas written as `\( \)`,
  `\[ \]`, Anki's `[$] [$$] [latex]`, or (in the tutor) `$ $` and `$$ $$` are
  drawn as real maths: fractions, roots, sums, integrals, matrices,
  `align` and `cases`, accents, arrows, `\mathbb` and friends, `\boxed`,
  `\cancel`, units with `\SI`/`\si`, and chemistry with `\ce` (charges,
  states, isotopes, hydrates, labelled arrows). "$5 and $10" stays money.
- Recording your voice works only where the claude.ai viewer allows the
  microphone.
- **Model**: Settings lets you choose which Claude does the tutoring:
  automatic, a speed tier, or a named model with its effort.
- It starts with a small example deck. The first sync with Anki removes it.
- **If it doesn't open**: after 8 seconds on the loading screen it lists
  what happened during start-up and saves that list in your Claude account
  as a `diag-…` document, so a stuck start can be looked into from a Claude
  session. A slow account doesn't hold it up: it opens after 4 seconds and
  loads your collection when the account answers.

### Syncing with Anki

The app reaches Anki through a small local connector, `addon/mcp_bridge.py`,
which talks to this add-on's local server (the one the phone uses), so Anki
must be open with `phone_access` on. A sync sends your reviews (with their
real times), new and edited notes, suspensions and deck changes into Anki,
then brings back what changed in Anki. Anki then syncs with AnkiWeb as
usual.

Two things set it up, both on the Mac:

1. Add the connector to the Claude desktop app's config file
   (`~/Library/Application Support/Claude/claude_desktop_config.json` on a
   Mac, `%APPDATA%\Claude\claude_desktop_config.json` on Windows), then
   restart the Claude app:

   ```json
   {
     "mcpServers": {
       "anki": {
         "command": "/usr/bin/python3",
         "args": ["/Users/YOU/Library/Application Support/Anki2/addons21/socratic_review/mcp_bridge.py"]
       }
     }
   }
   ```

   On Windows use `python` (or `py`) and the add-on's folder under
   `%APPDATA%\Anki2\addons21`. The server must be named `anki`.

2. Let the app use the sync tools. A Claude session in the cloud can't turn
   on local tools, so in a Claude Code session on the Mac ask Claude to
   update the Socratic Review app's declaration so its `host:anki` tools are
   `list_decks`, `next_cards`, `answer_card`, `add_cards`, `sync`,
   `sync_status`, `pull_meta`, `pull_notes`, `pull_revlog`, `media`,
   `onigiri_theme` and `push`.

Until then the app works fully offline and Settings says what's missing. The
Claude app may ask you to confirm a sync, since it changes your collection.

**With only the app (no computer, no add-on)**: Settings ▸ Anki ▸ "No
computer? Use a file", or Import file, opens a collection file:

1. In AnkiMobile (or Anki), export **All decks** as a collection package
   (`.colpkg`, with media) and save it to Files.
2. Open it in the app. Your reviews, new and edited notes, deleted notes and
   deck changes made in the app go into the file, and everything from Anki
   comes into the app (cards, scheduling, review history, note types, decks,
   presets, pictures and sounds). A note changed on both sides keeps Anki's
   version and the app says which.
3. Tap **Save the file**. The viewer may save it as `NAME.colpkg.zip`:
   rename it to end in `.colpkg`, import it in AnkiMobile (it replaces the
   collection there), and sync, choosing **Upload to AnkiWeb** if asked.

A deck package (`.apkg`) opens too, one way: its cards come into the app.
Older collection files (from before Anki 2.1.50) open but can't be written
back. The work happens in the page: SQLite compiled to WebAssembly reads
and writes the collection, so nothing is sent anywhere.

**Without your computer, from a Claude cloud session**: a Claude cloud session can sync the app with
AnkiWeb directly, with Anki's own sync code and this add-on's bridge running
in the cloud. Your reviews and new notes go to AnkiWeb (so AnkiMobile and
Anki on your computer get them), and what changed in Anki comes back to the
app the next time it opens. It needs your AnkiWeb login as two variables in
the cloud environment's settings, which you enter there yourself. See
[cloud/README.md](cloud/README.md).

## Using it

- Click a deck: Socratic review. Shift+click: normal flashcards.
- Tools > Socratic Review: start on the current deck, set up your phone,
  turn deck-click replacement on or off, open the settings.
- A deck's gear menu and its overview screen also have a "Socratic" entry.
- In the session: Enter sends, Shift+Enter makes a new line, the mic
  speaks an answer, Esc ends (or stops the mic while it's listening).
  "just tell me" or "skip" gets an explanation (and an Again). "Switch to
  flashcards" leaves for the normal reviewer.

Settings (Tools > Add-ons > Socratic Review > Config) are described in
[addon/config.md](addon/config.md): model, effort, working set size, images,
answer mode, learner level, tutoring style, phone access, and an optional
different SKILL.md.

## Layout

| Path | What it is |
|---|---|
| `addon/main.py` | Hooks: deck click, menus, gear menu, overview button; the one session in progress; AnkiWeb sync after phone sessions |
| `addon/session.py` | The engine: queue, card text, Claude turns, tool calls, grading, occlusion boxes. No Qt |
| `addon/controller.py` | One session as a log of events that any view (window or phone) can replay and follow. No Qt |
| `addon/images.py` | Image sizes, and the size Claude sees an image at, so its boxes land on the right spot |
| `addon/prompt.py` | System prompt: the skill, the tutoring method, the Anki overlay, answer modes; tool definitions |
| `addon/methods/` | The tutoring and card-making methods (prompts) |
| `addon/sources.py` | Each deck's source library: files, links, pasted text, and how they're sent to Claude |
| `addon/generator.py` | Making cards: the method, then the checking pass, through either engine |
| `addon/cards.py` | The Socratic Card note type; adding cards; applying the tutor's suggested changes |
| `addon/maker.py`, `addon/make_window.py` | The "Make flashcards" page's API (shared with the phone) and its window |
| `addon/claude.py` | Small Messages API client on the standard library |
| `addon/claude_code.py` | Runs a turn through the local `claude` CLI and returns its JSON reply |
| `addon/window.py`, `addon/dictate.py` | The session window, and its microphone |
| `addon/transcribe.py`, `addon/transcribe/` | Speech to text: a Swift helper around Apple's SpeechAnalyzer on the Mac, whisper.cpp on Windows; and putting subject terms right |
| `addon/audioconv.py` | Windows: decodes m4a, video soundtracks and the like to WAV for whisper.cpp, with Qt |
| `addon/osinfo.py` | Which computer it's on, for messages and Windows process flags |
| `addon/bridge.py`, `addon/sync.py`, `addon/mcp_bridge.py` | The claude.ai app's link to Anki: the work on the collection, the two-way sync, and the local MCP connector the Claude desktop app runs |
| `claude-app/` | The Socratic Review app published on claude.ai (offline collection, FSRS, Anki sync; `oni/` holds Onigiri's files) |
| `claude-app/js/fileanki.js`, `claude-app/vendor/` | Syncing through a `.colpkg` file in the page: the same pull and push as `addon/sync.py`, over SQLite in WebAssembly ([sqlite-wasm](https://sqlite.org/wasm), public domain) and [fzstd](https://github.com/101arrowz/fzstd) (MIT) for zstd; licences in `vendor/README.txt` |
| `claude-app/js/cardx.js` | What Anki's card view adds: TeX and `\ce` to MathML, image occlusion, type-in answers, text to speech |
| `tools/build_app.mjs` | Builds the copy of `claude-app/` that is published: bundles and minifies the scripts and styles so the app opens faster (`node tools/build_app.mjs claude-app dist`, with esbuild installed where you run it) |
| `cloud/` | Syncing the app with AnkiWeb from a Claude cloud session, without your computer ([cloud/README.md](cloud/README.md)) |
| `addon/phone.py`, `addon/phone_dialog.py` | The phone web server, and the QR code dialog |
| `addon/web/` | HTML, CSS and JS for the window and the phone page; `qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) |
| `tests/` | Headless tests against a real Anki collection |

`claude.py` calls the API over HTTPS directly rather than through the
`anthropic` SDK, because add-ons run in Anki's bundled Python and the SDK's
compiled dependencies can't be installed there.

## Tests

```bash
pip install anki pytest
pytest anki-socratic/tests
```

The tests build a collection with FSRS on, script Claude's replies (and use
a fake `claude` command for the Claude Code mode), and check that grades
become real reviews (revlog entries, FSRS memory state),
that practice mode leaves the schedule alone, that the conversation
history stays valid, that occlusion boxes map onto the image, and that the
phone server serves decks, sessions, events and media only with its token.

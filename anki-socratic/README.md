# Socratic Review for Anki

An Anki add-on that replaces flashcard flipping with Socratic questioning.
Click a deck and Claude questions you on that deck's due cards, using the
[socratic-tutor](../socratic-tutor/SKILL.md) skill from this repository. As
the conversation goes, it grades each card Again / Hard / Good / Easy from
what you actually said, and that grade is passed to Anki's own scheduler.
FSRS updates, the review is logged, and it syncs to AnkiWeb, exactly as if
you had pressed the button yourself.

![The session window](preview.png)

It works alongside deck-list themes such as Onigiri: you keep your deck
list, and only what happens when you click a deck changes.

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

If nothing is due, the session becomes free practice on cards you have seen
before, and the schedule is left alone.

## Install

```bash
./build.sh
```

That makes `socratic_review.ankiaddon`. Double-click it, or in Anki use
Tools > Add-ons > Install from file. Restart Anki.

You need a Claude API key from console.anthropic.com. You are asked for it
the first time you open a session; it is stored in the add-on's config on
your computer. Requests go from Anki straight to the Claude API and are
billed to that key.

Requires Anki 23.10 or later. Turn FSRS on in a deck's options for the
grades to drive FSRS; otherwise they drive SM-2.

## Using it

- Click a deck: Socratic review. Shift+click: normal flashcards.
- Tools > Socratic Review: start on the current deck, turn deck-click
  replacement on or off, open the settings.
- A deck's gear menu and its overview screen also have a "Socratic" entry.
- In the session: Enter sends, Shift+Enter makes a new line, Esc ends.
  "just tell me" or "skip" gets an explanation (and an Again). "Switch to
  flashcards" leaves for the normal reviewer.

Settings (Tools > Add-ons > Socratic Review > Config) are described in
[addon/config.md](addon/config.md): model, effort, working set size, images,
and an optional different SKILL.md.

## Layout

| Path | What it is |
|---|---|
| `addon/main.py` | Hooks: deck click, menus, gear menu, overview button |
| `addon/session.py` | The engine: queue, card text, Claude turns, tool calls, grading. No Qt |
| `addon/prompt.py` | System prompt: the skill plus the Anki overlay and grading rubric; tool definitions |
| `addon/claude.py` | Small Messages API client on the standard library |
| `addon/window.py` | The session window |
| `addon/web/` | Its HTML, CSS and JS |
| `tests/test_engine.py` | Headless tests against a real Anki collection |

`claude.py` calls the API over HTTPS directly rather than through the
`anthropic` SDK, because add-ons run in Anki's bundled Python and the SDK's
compiled dependencies can't be installed there.

## Tests

```bash
pip install anki pytest
pytest anki-socratic/tests
```

The tests build a collection with FSRS on, script Claude's replies, and
check that grades become real reviews (revlog entries, FSRS memory state),
that practice mode leaves the schedule alone, and that the conversation
history stays valid.

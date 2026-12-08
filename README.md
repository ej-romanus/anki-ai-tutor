# Anki AI Tutor

An Anki add-on that replaces flashcard flipping with Socratic questioning by
Claude. Click a deck and the tutor questions you on its due cards, one card
at a time, then grades each card from what you actually said. The grade goes
to Anki's own scheduler, so FSRS, your review history and AnkiWeb sync work
as if you had pressed the button yourself.

It also:

- makes flashcards from your sources (PDFs, slides, documents, web pages,
  pasted notes), from the internet, or from a request in your own words,
  with a second pass that checks every card;
- lets you choose what the tutor may draw on: the flashcard only, the
  flashcard plus your sources, or those plus the internet. The flashcard is
  always what you're asked and graded on;
- shows diagrams and can cover their labels, image occlusion style;
- works from your phone through Anki on your Mac.

Everything is in [anki-socratic/](anki-socratic/README.md): install steps,
how it works and settings.

## What's here

| Path | What it is |
|---|---|
| `anki-socratic/` | The Anki add-on and its tests |
| `socratic-tutor/` | The Socratic tutoring skill the add-on builds on, from Jane Street's [agent_skills](https://github.com/janestreet/agent_skills) |

## Licence

MIT. See [LICENSE](LICENSE). The `socratic-tutor` skill and the repository
files it came with are Jane Street's, also MIT: see [LICENSE.md](LICENSE.md).

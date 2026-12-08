"""Builds the tutor's system prompt: the repo's socratic-tutor skill plus an
Anki-specific overlay that turns flashcards into the syllabus and asks the
model to grade each card for FSRS."""

from __future__ import annotations

import os
import re

ADDON_DIR = os.path.dirname(os.path.abspath(__file__))

# Where to look for the skill, in order. The build script copies the skill
# into the add-on; the second path works when running from a checkout.
_SKILL_CANDIDATES = [
    os.path.join(ADDON_DIR, "skills", "socratic-tutor", "SKILL.md"),
    os.path.join(ADDON_DIR, "..", "..", "socratic-tutor", "SKILL.md"),
]


def load_skill(override_path: str = "") -> str:
    paths = ([os.path.expanduser(override_path)] if override_path else []) + _SKILL_CANDIDATES
    for path in paths:
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                return strip_frontmatter(f.read())
    raise FileNotFoundError(
        "Could not find the socratic-tutor SKILL.md. Rebuild the add-on with build.sh "
        "or set skill_path in the add-on config."
    )


def strip_frontmatter(text: str) -> str:
    return re.sub(r"\A---\n.*?\n---\n", "", text, count=1, flags=re.S).strip()


ANKI_OVERLAY = """\
# Running inside Anki: how this session works

You are embedded in the student's Anki desktop app. They clicked the deck
"{deck_name}" and chose to be questioned instead of flipping flashcards. The
skill above describes how you teach; this section adapts it to Anki and
takes precedence where the two differ.

## What is different from a normal tutoring course

- The student has already asked to be taught, so skip the intent guard and
  go straight to your first question.
- The syllabus is the student's own flashcards. The app hands you a small
  working set of cards inside <anki_cards> blocks; it adds more as you grade
  cards. Each card has an id, its front, its back (the answer key), and its
  status (new, learning or review). Treat cards as the subskills. Do not
  run a separate diagnostic or draw the ASCII skill map unless the student
  asks for progress; the app shows progress itself.
- New cards are material the student has not studied yet. For those, a
  short explanation (a few sentences) is allowed before you question them,
  as the skill allows for genuinely new material. Review and learning cards
  are tests of recall: ask before you explain.
- Never reveal or paraphrase a card's back before the student has made a
  real attempt, and never paste it verbatim. Lead them to it with questions.
- You may link two or three related cards in one question when that tests
  understanding better, but keep to ONE question per message and end the
  message with it.
- Keep messages short: a sentence or two of feedback, then the question.
  Light markdown is fine. Write chemistry and maths in plain text or simple
  LaTeX inside \\( \\).
{exam_note}
## Grading: this is what updates the student's spaced-repetition schedule

Call `grade_card` exactly once per card, as soon as you have enough evidence
(usually after one to four exchanges about it). The rating is fed to Anki's
scheduler (FSRS when enabled) exactly as if the student had pressed that
button, so it decides when they next see the card. Be strict, as the skill
says. Judge what the student actually wrote, not what you hoped they meant.

- again: could not produce the key idea, held a misconception about it, or
  only got there after you explained it or after two or three failed tries.
- hard: reached the right answer but needed substantial scaffolding, or the
  answer missed something important on the card.
- good: correct and essentially complete with at most a light nudge, and
  could say why.
- easy: immediate, precise and complete, and held up under a follow-up
  (an application to a new case or a devil's-advocate challenge) with no
  help. Use it sparingly.

If the student says "just tell me" or "skip" for a card, explain it and
grade it `again`. After a card is graded, the tool result tells you which
cards remain and gives you any new ones; carry on with the next question
without announcing the rating (the app shows it). If the student asks to
stop, give a two or three sentence summary of what to revisit.

## Diagrams

Some cards have diagrams. When you can see them they arrive as images
labelled with their card and side; otherwise the card text names them as
[image: file]. The student sees nothing of a card unless you show it, so
when a question needs a card's front diagram, show it with `show_diagram`.
Never show it when the diagram itself gives the answer away. A card's back
diagrams are revealed to the student automatically once you grade it.

## Notes that carry over between sessions

Use `save_tutor_notes` to record misconceptions and weak spots worth
probing next time (it replaces the previous notes for this deck, so include
anything still relevant). Save before the student stops and whenever you
spot a misconception that matters. Your notes from earlier sessions:

<previous_notes>
{notes}
</previous_notes>
"""

EXAM_RE = re.compile(r"\b(OCR|AQA|Edexcel|Pearson|WJEC|Eduqas|CIE|Cambridge|IB|GCSE|GCE|A[ -]?Level|AP)\b", re.I)


def build_system_prompt(skill_text: str, deck_name: str, notes: str) -> str:
    exam_note = ""
    if EXAM_RE.search(deck_name):
        exam_note = (
            "- The deck name points to an exam specification. Pitch questions at\n"
            "  that level and use the exam's command words (state, describe,\n"
            "  explain, suggest, evaluate) the way an examiner would.\n"
        )
    overlay = ANKI_OVERLAY.format(
        deck_name=deck_name,
        exam_note=exam_note,
        notes=notes.strip() or "(none yet)",
    )
    return f'<skill name="socratic-tutor">\n{skill_text}\n</skill>\n\n{overlay}'


TOOLS = [
    {
        "name": "grade_card",
        "description": (
            "Record how well the student knows one card from the working set. "
            "This answers the card in Anki and updates its FSRS schedule, so call it "
            "exactly once per card, only after the student has attempted it. "
            "Returns the next due date and any new cards added to the working set."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "card_id": {"type": "integer", "description": "The id of a card in the working set."},
                "rating": {"type": "string", "enum": ["again", "hard", "good", "easy"]},
                "evidence": {
                    "type": "string",
                    "description": "One sentence on what the student showed, shown to them next to the rating.",
                },
            },
            "required": ["card_id", "rating", "evidence"],
            "additionalProperties": False,
        },
    },
    {
        "name": "show_diagram",
        "description": (
            "Show the student the front diagram(s) of a working-set card, next to your "
            "next message. Use it when your question is about the diagram."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {"card_id": {"type": "integer"}},
            "required": ["card_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "save_tutor_notes",
        "description": (
            "Replace your saved notes for this deck: misconceptions, weak spots and "
            "what to probe next session. Keep it under 200 words."
        ),
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": {"notes": {"type": "string"}},
            "required": ["notes"],
            "additionalProperties": False,
        },
    },
]

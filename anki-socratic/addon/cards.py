"""Writing to the student's deck: the app's note type, new cards from the
generator, and the tutor's suggested deck changes (the card method's
State 6 mutations), each applied only when the student taps it.

Needs only the `anki` package, so it is tested headless.
"""

from __future__ import annotations

import html
import re
from typing import Any

NOTETYPE = "Socratic Card"
FIELDS = ["Front", "Answer", "Elaboration", "Visual", "Mnemonic", "Hook", "Source"]

QFMT = """<div class="sc-front">{{Front}}</div>"""
AFMT = """{{FrontSide}}
<hr id=answer>
<div class="sc-answer">{{Answer}}</div>
{{#Elaboration}}<div class="sc-elab">{{Elaboration}}</div>{{/Elaboration}}
{{#Visual}}<pre class="sc-visual">{{Visual}}</pre>{{/Visual}}
{{#Mnemonic}}<div class="sc-extra"><b>Memory aid:</b> {{Mnemonic}}</div>{{/Mnemonic}}
{{#Hook}}<div class="sc-extra"><b>Your example:</b> {{Hook}}</div>{{/Hook}}
{{#Source}}<div class="sc-source">{{Source}}</div>{{/Source}}"""
CSS = """.card { font-family: -apple-system, system-ui, sans-serif; font-size: 20px; line-height: 1.45;
  text-align: left; max-width: 42em; margin: 0 auto; padding: 0 12px; }
.sc-answer { font-weight: 600; }
.sc-elab { margin-top: .6em; font-style: italic; opacity: .85; }
.sc-visual { font-size: 14px; background: rgba(127,127,127,.12); padding: 8px; border-radius: 6px; overflow-x: auto; }
.sc-extra { margin-top: .6em; font-size: 16px; }
.sc-source { margin-top: .8em; font-size: 13px; opacity: .6; }
"""


def ensure_notetype(col: Any) -> dict[str, Any]:
    """The app's note type, created the first time it is needed."""
    mm = col.models
    existing = mm.by_name(NOTETYPE)
    if existing:
        names = [f["name"] for f in existing["flds"]]
        missing = [f for f in FIELDS if f not in names]
        if missing:  # an older version, or edited by hand
            for name in missing:
                mm.add_field(existing, mm.new_field(name))
            mm.update_dict(existing)
            existing = mm.by_name(NOTETYPE)
        return existing
    m = mm.new(NOTETYPE)
    for name in FIELDS:
        mm.add_field(m, mm.new_field(name))
    t = mm.new_template("Recall")
    t["qfmt"], t["afmt"] = QFMT, AFMT
    mm.add_template(m, t)
    m["css"] = CSS
    mm.add_dict(m)
    return mm.by_name(NOTETYPE)


def _html(text: Any) -> str:
    return html.escape(str(text or "").strip()).replace("\n", "<br>")


def _tag(value: Any) -> str:
    v = re.sub(r"[\s\"]+", "_", str(value or "").strip())
    return v.strip("_:")[:60]


def tags_for(card: dict[str, Any], extra: list[str] | None = None) -> list[str]:
    """The generator's metadata as Anki tags (the export format the
    generator method describes), so the tutor and filtered decks can use it."""
    tags = ["socratic::generated"] + list(extra or [])
    for key, prefix in (("bloom_level", "bloom"), ("retrieval_mode", "mode"), ("card_type", "type"),
                        ("interleave_cluster", "cluster"), ("sibling_group_id", "sibling")):
        v = _tag(card.get(key))
        if v and v.lower() not in ("null", "none"):
            tags.append(f"{prefix}::{v}")
    try:
        d = int(card.get("difficulty_est") or 0)
        if 1 <= d <= 5:
            tags.append(f"difficulty::{d}")
    except (TypeError, ValueError):
        pass
    flag = str(card.get("confidence_flag") or "").upper()
    if flag in ("VERIFY", "EXTERNAL_ENRICHMENT"):
        tags.append(f"flag::{flag}")
    return tags


def add_cards(col: Any, deck_id: int, cards: list[dict[str, Any]], extra_tags: list[str] | None = None) -> list[int]:
    """Add generated cards to a deck as Socratic Card notes. Returns the new note ids."""
    m = ensure_notetype(col)
    ids: list[int] = []
    for c in cards:
        front, answer = str(c.get("front") or "").strip(), str(c.get("answer") or "").strip()
        if not front or not answer:
            continue
        note = col.new_note(m)
        note["Front"] = _html(front)
        note["Answer"] = _html(answer)
        note["Elaboration"] = _html(c.get("elaboration"))
        visual = str(c.get("visual_cue") or "").strip()
        note["Visual"] = html.escape(visual) if visual.lower() not in ("null", "none") else ""
        for field, key in (("Mnemonic", "mnemonic_mediator"), ("Hook", "learner_hook"), ("Source", "source_ref")):
            v = str(c.get(key) or "").strip()
            note[field] = _html(v) if v.lower() not in ("null", "none") else ""
        note.tags = tags_for(c, extra_tags)
        col.add_note(note, deck_id)
        ids.append(note.id)
    return ids


MUTATION_LABELS = {
    "REWRITE_AMBIGUOUS_T1": "Replace with a clearer card",
    "SPLIT_OVERLOADED": "Split into smaller cards",
    "ADD_MISCONCEPTION_CARD": "Add a card on this misconception",
    "ADD_CONTRAST_CARD": "Add a contrast card",
    "APPEND_LEARNER_HOOK": "Add your example to the card",
    "UPGRADE_TO_OVERT_MODE": "Mark as write-it-out",
    "FLAG_LEECH_FOR_REWORK": "Flag for rework",
}


def apply_mutation(col: Any, card_id: int, mutation: dict[str, Any]) -> str:
    """Apply one suggested change to the deck. Returns what was done."""
    action = mutation.get("action")
    card = col.get_card(card_id)
    note = card.note()
    deck_id = card.odid or card.did
    if action in ("REWRITE_AMBIGUOUS_T1", "SPLIT_OVERLOADED", "ADD_MISCONCEPTION_CARD", "ADD_CONTRAST_CARD"):
        new = [dict(c, card_type="contrast" if action == "ADD_CONTRAST_CARD" else "qa") for c in mutation.get("cards") or []]
        ids = add_cards(col, deck_id, new, extra_tags=["socratic::tutor"])
        if not ids:
            return "Nothing to add."
        done = f"Added {len(ids)} card{'s' if len(ids) != 1 else ''}"
        if action in ("REWRITE_AMBIGUOUS_T1", "SPLIT_OVERLOADED"):
            col.sched.suspend_cards([card_id])
            done += " and suspended the original"
        return done + "."
    if action == "APPEND_LEARNER_HOOK":
        hook = str(mutation.get("hook") or "").strip()
        if not hook:
            return "No example to add."
        if "Hook" in note.keys():
            note["Hook"] = (note["Hook"] + "<br>" if note["Hook"].strip() else "") + _html(hook)
        else:
            last = note.keys()[-1]
            note[last] = note[last] + f"<br><br><i>Your example: {_html(hook)}</i>"
        col.update_note(note)
        return "Added your example to the card."
    if action == "UPGRADE_TO_OVERT_MODE":
        note.tags = [t for t in note.tags if not t.lower().startswith("mode::")] + ["mode::overt"]
        col.update_note(note)
        return "Tagged the card mode::overt (write or say the answer in full)."
    if action == "FLAG_LEECH_FOR_REWORK":
        if "leech::needs_rework" not in note.tags:
            note.tags.append("leech::needs_rework")
            col.update_note(note)
        return "Tagged the card leech::needs_rework."
    return "Unknown change."

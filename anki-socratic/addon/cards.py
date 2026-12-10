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
FIELDS = ["Front", "Answer", "Elaboration", "Visual", "Mnemonic", "Hook", "Source", "Spec", "Command", "Steps"]

# The front shows the topic (the card's deck) and spec point, the command
# word as a badge, the question, and the marking points folded away as
# "▸ N steps"; the back opens them. The script numbers the steps and counts
# them in Anki; the Claude app does the same itself. Keep these in step with
# NOTETYPES.socratic in claude-app/js/core.js.
QFMT = r"""<div class="sc-head"><div class="sc-crumb"><b>{{Subdeck}}</b>{{#Spec}}<span class="sc-spec"> › {{Spec}}</span>{{/Spec}}</div>{{#Command}}<span class="sc-cmd" data-cmd="{{text:Command}}">{{Command}}</span>{{/Command}}</div>
<div class="sc-front">{{Front}}</div>
{{#Steps}}<details class="sc-steps"><summary>Steps</summary><section class="sc-steps-body">{{Steps}}</section></details>{{/Steps}}
<script>
(function () {
  document.querySelectorAll("details.sc-steps").forEach(function (d) {
    var b = d.querySelector(".sc-steps-body");
    if (!b || b.getAttribute("data-n")) return;
    var items = b.querySelectorAll("li");
    if (!items.length) {
      var parts = b.innerHTML.split(/<br\s*\/?>|<\/div>|<\/p>|\n/i).map(function (x) {
        return x.replace(/<\/?(div|p)[^>]*>/gi, "").replace(/^\s*(\d+[.)]|[-*\u2022])\s*/, "").trim();
      }).filter(function (x) { return x.replace(/<[^>]+>/g, "").trim(); });
      b.innerHTML = "<ol>" + parts.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ol>";
      items = b.querySelectorAll("li");
    }
    b.setAttribute("data-n", items.length);
    d.querySelector("summary").textContent = items.length + (items.length === 1 ? " step" : " steps");
    if (document.getElementById("answer")) d.open = true;
  });
})();
</script>"""
AFMT = """{{FrontSide}}
<hr id=answer>
<div class="sc-answer">{{Answer}}</div>
{{#Elaboration}}<div class="sc-elab">{{Elaboration}}</div>{{/Elaboration}}
{{#Visual}}<pre class="sc-visual">{{Visual}}</pre>{{/Visual}}
{{#Mnemonic}}<div class="sc-extra"><b>Memory aid:</b> {{Mnemonic}}</div>{{/Mnemonic}}
{{#Hook}}<div class="sc-extra"><b>Your example:</b> {{Hook}}</div>{{/Hook}}
{{#Source}}<div class="sc-source">{{Source}}</div>{{/Source}}
<script>document.querySelectorAll("details.sc-steps").forEach(function (d) { d.open = true; });</script>"""
CSS = """.card { font-family: -apple-system, system-ui, sans-serif; font-size: 20px; line-height: 1.45;
  text-align: left; max-width: 42em; margin: 0 auto; padding: 0 12px; }
.sc-head { margin-bottom: .8em; }
.sc-crumb { font-size: 15px; line-height: 1.4; margin-bottom: .75em; }
.sc-crumb b { font-weight: 700; opacity: .85; }
.sc-spec { opacity: .6; }
.sc-cmd { display: inline-block; padding: .3em .85em; border-radius: 999px; font-size: 15px; font-weight: 700;
  letter-spacing: .01em; color: #fff; background: #2b7f7c; }
.sc-cmd[data-cmd="State" i], .sc-cmd[data-cmd="Name" i], .sc-cmd[data-cmd="Define" i], .sc-cmd[data-cmd="Give" i],
.sc-cmd[data-cmd="List" i], .sc-cmd[data-cmd="Identify" i], .sc-cmd[data-cmd="Label" i] { background: #3768b8; }
.sc-cmd[data-cmd="Calculate" i], .sc-cmd[data-cmd="Suggest" i], .sc-cmd[data-cmd="Predict" i], .sc-cmd[data-cmd="Deduce" i],
.sc-cmd[data-cmd="Determine" i], .sc-cmd[data-cmd="Estimate" i], .sc-cmd[data-cmd="Use" i], .sc-cmd[data-cmd="Sketch" i],
.sc-cmd[data-cmd="Draw" i], .sc-cmd[data-cmd="Plot" i] { background: #a5620f; }
.sc-cmd[data-cmd="Evaluate" i], .sc-cmd[data-cmd="Discuss" i], .sc-cmd[data-cmd="Compare" i], .sc-cmd[data-cmd="Contrast" i],
.sc-cmd[data-cmd="Assess" i], .sc-cmd[data-cmd="Justify" i], .sc-cmd[data-cmd="Analyse" i], .sc-cmd[data-cmd="Analyze" i] { background: #7a4bb0; }
.sc-front { font-size: 1.3em; font-weight: 700; line-height: 1.3; }
.sc-steps { margin-top: .9em; }
.sc-steps summary { cursor: pointer; list-style: none; font-size: 17px; font-weight: 600; font-style: italic; opacity: .6; }
.sc-steps summary::-webkit-details-marker { display: none; }
.sc-steps summary::before { content: "\\25B8\\00a0"; font-style: normal; }
.sc-steps[open] summary::before { content: "\\25BE\\00a0"; }
.sc-steps ol { margin: .45em 0 0; padding-left: 1.4em; }
.sc-steps li { margin: .2em 0; }
.sc-answer { font-weight: 600; }
.sc-elab { margin-top: .6em; font-style: italic; opacity: .85; }
.sc-visual { font-size: 14px; background: rgba(127,127,127,.12); padding: 8px; border-radius: 6px; overflow-x: auto; }
.sc-extra { margin-top: .6em; font-size: 16px; }
.sc-source { margin-top: .8em; font-size: 13px; opacity: .6; }
"""
# Templates of earlier versions: replaced on upgrade unless edited by hand.
OLD_QFMT = ["""<div class="sc-front">{{Front}}</div>"""]
OLD_AFMT = ["""{{FrontSide}}
<hr id=answer>
<div class="sc-answer">{{Answer}}</div>
{{#Elaboration}}<div class="sc-elab">{{Elaboration}}</div>{{/Elaboration}}
{{#Visual}}<pre class="sc-visual">{{Visual}}</pre>{{/Visual}}
{{#Mnemonic}}<div class="sc-extra"><b>Memory aid:</b> {{Mnemonic}}</div>{{/Mnemonic}}
{{#Hook}}<div class="sc-extra"><b>Your example:</b> {{Hook}}</div>{{/Hook}}
{{#Source}}<div class="sc-source">{{Source}}</div>{{/Source}}"""]
OLD_CSS = [""".card { font-family: -apple-system, system-ui, sans-serif; font-size: 20px; line-height: 1.45;
  text-align: left; max-width: 42em; margin: 0 auto; padding: 0 12px; }
.sc-answer { font-weight: 600; }
.sc-elab { margin-top: .6em; font-style: italic; opacity: .85; }
.sc-visual { font-size: 14px; background: rgba(127,127,127,.12); padding: 8px; border-radius: 6px; overflow-x: auto; }
.sc-extra { margin-top: .6em; font-size: 16px; }
.sc-source { margin-top: .8em; font-size: 13px; opacity: .6; }
"""]

# Exam command words, and what a plain question word asks for.
COMMAND_WORDS = ["Explain", "Describe", "State", "Suggest", "Compare", "Contrast", "Calculate", "Evaluate", "Discuss",
                 "Define", "Outline", "Identify", "Name", "Give", "List", "Justify", "Analyse", "Analyze", "Interpret",
                 "Predict", "Deduce", "Sketch", "Draw", "Determine", "Estimate", "Show", "Assess", "Distinguish",
                 "Summarise", "Summarize", "Label", "Complete", "Plot", "Use", "Comment"]


def command_word(front: Any) -> str:
    """The command word a question asks with: its own first word when that
    is one, "Explain" for how/why questions, "Define" for "what is meant by",
    else nothing."""
    text = re.sub(r"<[^>]+>", " ", str(front or "")).strip()
    m = re.match(r"([A-Za-z]+)", text)
    if not m:
        return ""
    first = m.group(1).capitalize()
    if first in COMMAND_WORDS:
        return first
    low = text.lower()
    if low.startswith("what is meant by") or low.startswith("what is the meaning of"):
        return "Define"
    if first in ("How", "Why"):
        return "Explain"
    return ""


def steps_html(points: Any) -> str:
    """Marking points as the Steps field: one per line."""
    if isinstance(points, str):
        points = [p for p in re.split(r"\n+", points)]
    items = [str(p).strip() for p in (points or []) if str(p or "").strip() and str(p).strip().lower() not in ("null", "none")]
    return "<br>".join(html.escape(re.sub(r"^\s*(\d+[.)]|[-*\u2022])\s*", "", p)) for p in items[:12])


def ensure_notetype(col: Any) -> dict[str, Any]:
    """The app's note type, created the first time it is needed."""
    mm = col.models
    existing = mm.by_name(NOTETYPE)
    if existing:
        names = [f["name"] for f in existing["flds"]]
        missing = [f for f in FIELDS if f not in names]
        changed = False
        if missing:  # an older version, or edited by hand
            for name in missing:
                mm.add_field(existing, mm.new_field(name))
            changed = True
        # templates and styling of an earlier version (not edited by hand) move up
        t = existing["tmpls"][0] if existing["tmpls"] else None
        if t is not None and t["qfmt"] in OLD_QFMT and t["afmt"] in OLD_AFMT:
            t["qfmt"], t["afmt"] = QFMT, AFMT
            changed = True
        if existing.get("css") in OLD_CSS:
            existing["css"] = CSS
            changed = True
        if changed:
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
        spec = str(c.get("spec_point") or c.get("spec") or "").strip()
        note["Spec"] = _html(spec) if spec.lower() not in ("null", "none") else ""
        cmd = str(c.get("command_word") or c.get("command") or "").strip()
        note["Command"] = html.escape(cmd if cmd and cmd.lower() not in ("null", "none") else command_word(front))
        note["Steps"] = steps_html(c.get("mark_points") or c.get("steps"))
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

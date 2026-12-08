"""The tutoring session engine.

Qt-free on purpose: it needs only Anki's collection (`anki` package), so it
can be tested headless. The window drives it like this:

    session.start()                       # main thread
    body = session.build_request()        # main thread
    resp = client.create_message(body)    # background thread
    turn = session.apply_response(resp)   # main thread: runs tools, grades cards
    if turn.needs_followup: repeat from build_request()
    session.add_student_message(text)     # when the student replies

All collection access happens on the main thread.
"""

from __future__ import annotations

import base64
import html
import json
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Optional

from anki.cards import Card
from anki.collection import Collection
from anki.scheduler.v3 import CardAnswer, QueuedCards

from . import prompt
from .claude import supports_server_fallbacks
from .images import seen_size

RATINGS = {
    "again": CardAnswer.AGAIN,
    "hard": CardAnswer.HARD,
    "good": CardAnswer.GOOD,
    "easy": CardAnswer.EASY,
}
RATING_INDEX = {"again": 0, "hard": 1, "good": 2, "easy": 3}
QUEUE_NAMES = {QueuedCards.NEW: "new", QueuedCards.LEARNING: "learning", QueuedCards.REVIEW: "review"}

IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
MAX_IMAGE_BYTES = 3_000_000
MAX_TOOL_ROUNDS = 6  # model calls in a row without the student speaking
MAX_MASKS = 30
MASK_PAD = 4  # pixels added round each box the tutor draws, in its own image space


# ---------------------------------------------------------------------------
# Card text extraction


_SUB = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")
_SUP = str.maketrans("0123456789+-=()", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾")


def _script(m: re.Match, table: dict, marker: str) -> str:
    inner = re.sub(r"<[^>]+>", "", m.group(1))
    if re.fullmatch(r"[0-9+\-=()]+", inner):
        return inner.translate(table)
    return f"{marker}({inner})"


def html_to_text(src: str) -> str:
    """Card HTML to readable plain text, keeping line structure and
    turning chemical sub/superscripts into Unicode (H<sub>2</sub>O -> H₂O)."""
    s = re.sub(r"(?is)<(style|script)\b.*?</\1>", "", src)
    s = re.sub(r"(?is)<sub>(.*?)</sub>", lambda m: _script(m, _SUB, "_"), s)
    s = re.sub(r"(?is)<sup>(.*?)</sup>", lambda m: _script(m, _SUP, "^"), s)
    s = re.sub(r"(?is)<img\b[^>]*\bsrc=[\"']?([^\"' >]+)[^>]*>", r"[image: \1]", s)
    s = re.sub(r"(?i)<br\s*/?>", "\n", s)
    s = re.sub(r"(?i)<li\b[^>]*>", "\n- ", s)
    s = re.sub(r"(?i)</(div|p|li|tr|h[1-6]|ul|ol|table)>", "\n", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"\[sound:[^\]]*\]|\[anki:[^\]]*\].*?\[/anki:[^\]]*\]", "", s)
    s = html.unescape(s).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r" *\n *", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def image_names(src: str) -> list[str]:
    names = re.findall(r"(?is)<img\b[^>]*\bsrc=[\"']?([^\"' >]+)", src)
    return [n for n in dict.fromkeys(names) if "://" not in n and not n.startswith("data:")]


_ANSWER_SPLIT = re.compile(r"(?is)<hr[^>]*id=[\"']?answer[\"']?[^>]*>")


@dataclass
class CardSnapshot:
    cid: int
    status: str  # new / learning / review
    front: str
    back: str
    front_images: list[str]
    back_images: list[str]
    deck: str

    @property
    def images(self) -> list[str]:
        return self.front_images + self.back_images

    def as_text(self) -> str:
        return (
            f'<card id="{self.cid}" status="{self.status}" deck="{html.escape(self.deck)}">\n'
            f"<front>\n{self.front}\n</front>\n<back>\n{self.back}\n</back>\n</card>"
        )


def snapshot_card(col: Collection, card: Card, status: str) -> CardSnapshot:
    q_html = card.question()
    a_html = card.answer()
    parts = _ANSWER_SPLIT.split(a_html, maxsplit=1)
    back_html = parts[1] if len(parts) == 2 else a_html
    deck = col.decks.name(card.current_deck_id())
    front_images = image_names(q_html)
    return CardSnapshot(
        cid=card.id,
        status=status,
        front=html_to_text(q_html),
        back=html_to_text(back_html),
        front_images=front_images,
        back_images=[n for n in image_names(back_html) if n not in front_images],
        deck=deck,
    )


def _text_and_sources(content: list[dict[str, Any]]) -> tuple[str, list[dict[str, str]]]:
    """The reply's text, and the web pages it cites. With web search the
    text arrives split into several blocks around its citations."""
    parts: list[str] = []
    sources: dict[str, str] = {}
    cited = False
    for block in content:
        if block.get("type") != "text":
            continue
        parts.append(block.get("text", ""))
        for c in block.get("citations") or []:
            cited = True
            url = c.get("url")
            if url and url not in sources:
                sources[url] = c.get("title") or url
    text = ("" if cited else "\n\n").join(p if cited else p.strip() for p in parts).strip()
    return text, [{"url": u, "title": t} for u, t in sources.items()]


# ---------------------------------------------------------------------------
# Session state


@dataclass
class GradeEvent:
    cid: int
    rating: str
    evidence: str
    next_due: str
    front: str
    back: str
    applied: bool  # False in practice mode
    front_images: list[str] = field(default_factory=list)
    back_images: list[str] = field(default_factory=list)


@dataclass
class TurnResult:
    texts: list[str] = field(default_factory=list)
    grades: list[GradeEvent] = field(default_factory=list)
    needs_followup: bool = False
    notice: Optional[str] = None  # an app message, e.g. a refusal
    shows: list[dict[str, Any]] = field(default_factory=list)  # diagrams to show the student
    sources: list[dict[str, str]] = field(default_factory=list)  # web pages the reply drew on


@dataclass
class Settings:
    model: str = "claude-opus-5-5"
    effort: str = "medium"
    working_set_size: int = 4
    send_images: bool = True
    skill_path: str = ""
    max_tokens: int = 16000
    outside_sources: bool = True  # own knowledge beyond the cards, and web search


class NotesStore:
    """Tutor notes per deck, kept in the add-on's user_files folder (which
    Anki preserves across add-on updates)."""

    def __init__(self, path: str) -> None:
        self.path = path

    def _load(self) -> dict[str, str]:
        try:
            with open(self.path, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def get(self, deck_id: int) -> str:
        return self._load().get(str(deck_id), "")

    def set(self, deck_id: int, notes: str) -> None:
        data = self._load()
        data[str(deck_id)] = notes
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)


class TutorSession:
    def __init__(self, col: Collection, deck_id: int, settings: Settings, notes: NotesStore) -> None:
        self.col = col
        self.deck_id = deck_id
        self.settings = settings
        self.notes = notes
        self.deck_name = col.decks.name(deck_id)
        self.messages: list[dict[str, Any]] = []
        self.working: dict[int, CardSnapshot] = {}
        self.cards: dict[int, Card] = {}
        self.graded_at: dict[int, float] = {}
        self.tally = {"again": 0, "hard": 0, "good": 0, "easy": 0}
        self.history: list[GradeEvent] = []
        self.practice_mode = False
        self.rounds_without_student = 0
        self.snaps: dict[int, CardSnapshot] = {}  # every card seen this session
        self.image_dims: dict[str, tuple[int, int]] = {}  # size the tutor sees each image at
        self.shown: set[tuple[Any, ...]] = set()
        self.base_system = prompt.build_system_prompt(
            prompt.load_skill(settings.skill_path), self.deck_name, notes.get(deck_id)
        )

    @property
    def system(self) -> str:
        """Rebuilt each turn, since the student can switch outside sources on or off."""
        return self.base_system + "\n\n" + prompt.sources_section(self.settings.outside_sources)

    # -- cards ---------------------------------------------------------------

    @property
    def fsrs_enabled(self) -> bool:
        return bool(self.col.get_config("fsrs", False))

    def counts(self) -> dict[str, int]:
        q = self.col.sched.get_queued_cards(fetch_limit=0)
        return {"new": q.new_count, "learning": q.learning_count, "review": q.review_count}

    def _take(self, card: Card, status: str) -> CardSnapshot:
        card.start_timer()
        snap = snapshot_card(self.col, card, status)
        self.working[card.id] = snap
        self.snaps[card.id] = snap
        self.cards[card.id] = card
        return snap

    def _fill_working_set(self) -> list[CardSnapshot]:
        """Top up the working set from Anki's own queue, which respects the
        deck's daily limits, learning steps and display order."""
        added: list[CardSnapshot] = []
        need = self.settings.working_set_size - len(self.working)
        if need <= 0:
            return added
        if self.practice_mode:
            return self._fill_practice(need)
        self.col.decks.select(self.deck_id)
        queued = self.col.sched.get_queued_cards(fetch_limit=need + len(self.working) + 8)
        now = time.time()
        recent: list[tuple[Card, str]] = []
        for qc in queued.cards:
            cid = qc.card.id
            if cid in self.working:
                continue
            card = self.col.get_card(cid)
            status = QUEUE_NAMES.get(qc.queue, "review")
            # A card failed a minute ago is back in learning; ask other cards
            # first so it isn't re-asked straight away.
            if now - self.graded_at.get(cid, 0) < 180:
                recent.append((card, status))
                continue
            added.append(self._take(card, status))
            if len(added) >= need:
                return added
        if not self.working and not added:
            for card, status in recent[:need]:
                added.append(self._take(card, status))
        return added

    def _fill_practice(self, need: int) -> list[CardSnapshot]:
        dids = ",".join(str(d) for d in self.col.decks.deck_and_child_ids(self.deck_id))
        ids = [c for c in self.col.find_cards(f"did:{dids} -is:new -is:suspended") if c not in self.working and c not in self.graded_at]
        import random

        random.shuffle(ids)
        return [self._take(self.col.get_card(cid), "practice") for cid in ids[:need]]

    def _card_blocks(self, snaps: list[CardSnapshot]) -> list[dict[str, Any]]:
        text = {"type": "text", "text": "<anki_cards>\n" + "\n".join(s.as_text() for s in snaps) + "\n</anki_cards>"}
        return [text] + self._image_blocks(snaps)

    def _image_blocks(self, snaps: list[CardSnapshot]) -> list[dict[str, Any]]:
        """The cards' diagrams as image blocks, each labelled with its card and
        side so the tutor knows which ones the student may be shown."""
        blocks: list[dict[str, Any]] = []
        if not self.settings.send_images:
            return blocks
        for s in snaps:
            sides = [("front", n) for n in s.front_images] + [("back", n) for n in s.back_images]
            for side, name in sides[:4]:
                block = self._image_block(name)
                if block:
                    dims = self.image_dims.get(name)
                    size = f" ({dims[0]}×{dims[1]} px)" if dims else ""
                    blocks.append({"type": "text", "text": f"Image {name}{size} from the {side} of card {s.cid}:"})
                    blocks.append(block)
        return blocks

    def show_diagram(self, card_id: Any, image: Any = "", occlusions: Any = None) -> tuple[Optional[dict[str, Any]], str]:
        """A card's diagram for the window to display, optionally with parts
        covered (image occlusion). Returns (what to show or None on error,
        message for the model); an empty dict means it is already on screen."""
        try:
            cid = int(card_id)
        except (TypeError, ValueError):
            return None, "card_id must be an integer."
        snap = self.snaps.get(cid)
        if snap is None:
            return None, f"Card {cid} is not one of this session's cards. {self.working_set_summary()}"
        if not snap.images:
            return None, f"Card {cid} has no diagram."
        image = str(image or "").strip()
        if image and image not in snap.images:
            return None, f"Card {cid} has no image {image}. Its images: {', '.join(snap.images)}."
        names = [image] if image else (snap.front_images or snap.images[:1])
        boxes = occlusions if isinstance(occlusions, list) else []
        if boxes and len(names) != 1:
            return None, "To cover parts of a diagram, name one image."

        ungraded = cid in self.working
        back = [n for n in names if n in snap.back_images]
        if back and ungraded and not boxes:
            return None, (f"{back[0]} is on the back of card {cid}, so it shows the answer. "
                          "Cover the answer parts with occlusions, or show it after grading.")

        items: list[dict[str, Any]] = []
        for name in names:
            masks: list[dict[str, Any]] = []
            if boxes:
                masks, err = self._masks(name, boxes)
                if err:
                    return None, err
            items.append({"name": name, "masks": masks})

        key = (cid, tuple(json.dumps(i, sort_keys=True) for i in items))
        if key in self.shown:  # already on screen; don't repeat it
            return {}, f"That diagram of card {cid} is already on the student's screen."
        self.shown.add(key)
        what = "with " + str(len(items[0]["masks"])) + " parts covered" if boxes else "uncovered"
        return {"card_id": cid, "images": items}, f"Showing {', '.join(names)} of card {cid} {what}."

    def _masks(self, name: str, boxes: list[Any]) -> tuple[list[dict[str, Any]], str]:
        """The tutor's boxes (pixels of the image as it sees it) as fractions
        of the image, which is how the page positions them."""
        dims = self.image_dims.get(name) or self._seen(name)
        if not dims:
            return [], f"The size of {name} is unknown, so parts of it can't be covered. Show it uncovered."
        w, h = dims
        masks: list[dict[str, Any]] = []
        for b in boxes[:MAX_MASKS]:
            if not isinstance(b, dict):
                continue
            try:
                x, y = float(b.get("x", 0)), float(b.get("y", 0))
                bw, bh = float(b.get("width", 0)), float(b.get("height", 0))
            except (TypeError, ValueError):
                continue
            x0, y0 = max(0.0, x - MASK_PAD), max(0.0, y - MASK_PAD)
            x1, y1 = min(float(w), x + bw + MASK_PAD), min(float(h), y + bh + MASK_PAD)
            if x1 - x0 < 2 or y1 - y0 < 2:
                continue
            masks.append({
                "x": round(x0 / w, 5), "y": round(y0 / h, 5),
                "w": round((x1 - x0) / w, 5), "h": round((y1 - y0) / h, 5),
                "label": str(b.get("label") or "")[:12],
            })
        if not masks:
            return [], f"None of the boxes fall inside {name} ({w}×{h} px)."
        return masks, ""

    def _seen(self, name: str) -> Optional[tuple[int, int]]:
        dims = seen_size(os.path.join(self.col.media.dir(), os.path.basename(name)), self.settings.model)
        if dims:
            self.image_dims[name] = dims
        return dims

    def _image_block(self, name: str) -> Optional[dict[str, Any]]:
        ext = os.path.splitext(name)[1].lower()
        mime = IMAGE_TYPES.get(ext)
        if not mime:
            return None
        self._seen(name)
        path = os.path.join(self.col.media.dir(), os.path.basename(name))
        try:
            if os.path.getsize(path) > MAX_IMAGE_BYTES:
                return None
            with open(path, "rb") as f:
                data = base64.b64encode(f.read()).decode("ascii")
        except OSError:
            return None
        return {"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}}

    def working_set_summary(self) -> str:
        if not self.working:
            return "The working set is empty."
        return "Cards still to grade: " + ", ".join(str(c) for c in self.working)

    # -- conversation --------------------------------------------------------

    def _prepare_start(self) -> Optional[tuple[str, list[CardSnapshot]]]:
        """Fill the first working set and write the opening note. None if the
        deck has nothing to study at all."""
        added = self._fill_working_set()
        if not added:
            self.practice_mode = True
            added = self._fill_working_set()
            if not added:
                return None
        intro = (
            f'Session start. Deck: "{self.deck_name}". '
            f"Scheduler: {'FSRS' if self.fsrs_enabled else 'SM-2'}.\n"
        )
        if self.practice_mode:
            intro += (
                "Nothing is due in this deck today, so this is free practice on cards the "
                "student has seen before. Grades still record your judgement but will "
                "not change the schedule.\n"
            )
        intro += "Here is the working set. Ask your first question."
        return intro, added

    def start(self) -> bool:
        """Prepare the opening turn. Returns False if the deck has nothing
        to study at all."""
        prepared = self._prepare_start()
        if prepared is None:
            return False
        intro, added = prepared
        self._append_user([{"type": "text", "text": intro}] + self._card_blocks(added))
        return True

    def add_student_message(self, text: str) -> None:
        self.rounds_without_student = 0
        self._append_user([{"type": "text", "text": text}])

    def _append_user(self, blocks: list[dict[str, Any]]) -> None:
        # Merge into a trailing user turn (e.g. after a refused reply) so roles alternate.
        if self.messages and self.messages[-1]["role"] == "user":
            self.messages[-1]["content"].extend(blocks)
        else:
            self.messages.append({"role": "user", "content": blocks})

    def build_request(self) -> dict[str, Any]:
        s = self.settings
        body: dict[str, Any] = {
            "model": s.model,
            "max_tokens": s.max_tokens,
            "system": self.system,
            "tools": prompt.TOOLS + (prompt.WEB_TOOLS if s.outside_sources else []),
            "messages": self.messages,
            # Automatic prompt caching: the skill, tools and the conversation so
            # far are re-read from cache each turn.
            "cache_control": {"type": "ephemeral"},
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": s.effort},
        }
        if supports_server_fallbacks(s.model):
            body["fallbacks"] = "default"
        return body

    def apply_response(self, resp: dict[str, Any]) -> TurnResult:
        result = TurnResult()
        stop = resp.get("stop_reason")
        if stop == "refusal":
            category = (resp.get("stop_details") or {}).get("category")
            result.notice = (
                "Claude declined to answer that turn"
                + (f" ({category})" if category else "")
                + ". Try rephrasing, or type 'skip' to move to another card."
            )
            return result

        content = resp.get("content", [])
        # Keep the assistant turn exactly as returned (thinking blocks and
        # web search results included).
        self.messages.append({"role": "assistant", "content": content})
        text, result.sources = _text_and_sources(content)
        if text:
            result.texts.append(text)

        tool_uses = [b for b in content if b.get("type") == "tool_use"]
        if not tool_uses:
            if stop == "pause_turn":  # a long web search: let the server carry on
                self.rounds_without_student += 1
                result.needs_followup = self.rounds_without_student < MAX_TOOL_ROUNDS
            return result

        results: list[dict[str, Any]] = []
        for tu in tool_uses:
            out, is_error, extra = self._run_tool(tu, result)
            tr: dict[str, Any] = {"type": "tool_result", "tool_use_id": tu["id"], "content": [{"type": "text", "text": out}] + extra}
            if is_error:
                tr["is_error"] = True
            results.append(tr)
        self.messages.append({"role": "user", "content": results})

        self.rounds_without_student += 1
        result.needs_followup = self.rounds_without_student < MAX_TOOL_ROUNDS
        return result

    # -- tools ---------------------------------------------------------------

    def _run_tool(self, tu: dict[str, Any], result: TurnResult) -> tuple[str, bool, list[dict[str, Any]]]:
        name = tu.get("name")
        args = tu.get("input") or {}
        try:
            if name == "grade_card":
                return self._grade(args, result)
            if name == "show_diagram":
                shown, msg = self.show_diagram(args.get("card_id"), args.get("image"), args.get("occlusions"))
                if shown is None:
                    return msg, True, []
                if shown:
                    result.shows.append(shown)
                return msg, False, []
            if name == "save_tutor_notes":
                self.notes.set(self.deck_id, str(args.get("notes", "")))
                return "Notes saved.", False, []
            return f"Unknown tool {name}.", True, []
        except Exception as e:  # report to the model rather than crash the session
            return f"Tool failed: {e}", True, []

    def record_grade(self, card_id: Any, rating: Any, evidence: Any) -> tuple[Optional[GradeEvent], str, list[CardSnapshot]]:
        """Grade one working-set card, answer it in Anki and top the working
        set up. Returns (event or None on error, message for the model, new cards)."""
        try:
            cid = int(card_id)
        except (TypeError, ValueError):
            return None, "card_id must be an integer.", []
        rating = str(rating or "").lower()
        if rating not in RATINGS:
            return None, "rating must be again, hard, good or easy.", []
        if cid not in self.working:
            return None, f"Card {cid} is not in the working set. {self.working_set_summary()}", []

        snap = self.working.pop(cid)
        card = self.cards.pop(cid)
        next_due = ""
        applied = False
        if snap.status != "practice":
            next_due = self.answer_card(card, rating)
            applied = True

        self.graded_at[cid] = time.time()
        self.tally[rating] += 1
        event = GradeEvent(cid, rating, str(evidence or ""), next_due, snap.front, snap.back, applied,
                           snap.front_images, snap.back_images)
        self.history.append(event)

        added = self._fill_working_set()
        msg = f"Card {cid} recorded as {rating}"
        msg += f"; next due in {next_due}." if next_due else " (practice: schedule unchanged)."
        msg += " " + self.working_set_summary()
        if added:
            msg += " New cards added below."
        elif not self.working:
            msg += " No more cards are due in this deck today. Give a short wrap-up and save your notes."
        return event, msg, added

    def _grade(self, args: dict[str, Any], result: TurnResult) -> tuple[str, bool, list[dict[str, Any]]]:
        event, msg, added = self.record_grade(args.get("card_id"), args.get("rating"), args.get("evidence"))
        if event is None:
            return msg, True, []
        result.grades.append(event)
        return msg, False, self._card_blocks(added) if added else []

    def answer_card(self, card: Card, rating: str) -> str:
        """Answer the card through Anki's scheduler, exactly as the reviewer's
        buttons do, so FSRS (or SM-2) updates and the review is logged and synced."""
        sched = self.col.sched
        # Anki caches its study queue and only accepts an answer for the card
        # at the top of it, but the tutor grades cards in conversation order.
        # Re-saving the card unchanged (outside undo history) drops the cache.
        fresh = self.col.get_card(card.id)
        self.col.update_card(fresh, skip_undo_entry=True)
        fresh.timer_started = card.timer_started
        card = fresh
        states = self.col._backend.get_scheduling_states(card.id)
        labels = sched.describe_next_states(states)
        answer = sched.build_answer(card=card, states=states, rating=RATINGS[rating])
        # Time spent talking about a card is not recall time; cap it like the reviewer.
        answer.milliseconds_taken = card.time_taken(capped=True)
        sched.answer_card(answer)
        try:
            # Anki wraps parts of the label in Unicode direction isolates.
            return re.sub("[\u2066-\u2069]", "", labels[RATING_INDEX[rating]])
        except IndexError:
            return ""


# ---------------------------------------------------------------------------
# Claude Code mode: the local `claude` CLI (your Claude subscription) instead
# of the API. It has no custom tools here, so the model answers with JSON
# (see claude_code.REPLY_SCHEMA) and app messages travel as text.

CC_OVERLAY = """
## How your replies reach the app (this session has no tools)

You have no app tools here (any web tools you have are only for finding
information). Every reply is a JSON object with these fields:

- message: what the student sees: brief feedback and ONE question.
- grades: the cards to record now, each with card_id, rating and evidence.
  This is exactly what grade_card means above: same rubric, each card once,
  only after the student has attempted it. Use an empty list otherwise.
- notes: replacement tutor notes for this deck (what save_tutor_notes means
  above), or an empty string to leave them unchanged.
- show_diagram: a diagram to show with this message, exactly what the
  show_diagram tool means above: card_id, image ("" for the card's front
  diagram) and occlusions (boxes to cover, or an empty list). Use card_id 0
  to show nothing.
- sources: the web pages this message draws on, each with title and url.
  An empty list when you used none.

Grades are applied after you write your message, so keep your question on
cards still in the working set. Messages from the app (confirmations, new
cards, problems) arrive inside <anki_app> at the start of the next turn.
"""


class ClaudeCodeSession(TutorSession):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        import uuid

        self.base_system += "\n" + CC_OVERLAY
        self.cc_session_id = str(uuid.uuid4())
        self.cc_started = False
        self.pending_app: list[str] = []
        self.pending_images: list[dict[str, Any]] = []
        self.pending_student: Optional[str] = None

    def start(self) -> bool:
        prepared = self._prepare_start()
        if prepared is None:
            return False
        intro, added = prepared
        self.pending_app.append(intro + "\n" + self._cards_text(added))
        self.pending_images.extend(self._image_blocks(added))
        return True

    def _cards_text(self, snaps: list[CardSnapshot]) -> str:
        return "<anki_cards>\n" + "\n".join(s.as_text() for s in snaps) + "\n</anki_cards>"

    def add_student_message(self, text: str) -> None:
        self.rounds_without_student = 0
        self.pending_student = text if self.pending_student is None else self.pending_student + "\n" + text

    def build_turn(self) -> tuple[list[dict[str, Any]], str, bool]:
        """(content blocks, session id, resume?) for the next `claude -p` call."""
        parts = []
        if self.pending_app:
            parts.append("<anki_app>\n" + "\n\n".join(self.pending_app) + "\n</anki_app>")
        if self.pending_student is not None:
            parts.append("Student: " + self.pending_student)
        if not parts:
            parts.append("<anki_app>Continue.</anki_app>")
        blocks = [{"type": "text", "text": "\n\n".join(parts)}] + self.pending_images
        return blocks, self.cc_session_id, self.cc_started

    def turn_sent(self) -> None:
        """The CLI accepted the turn; it is now part of its saved session."""
        self.cc_started = True
        self.pending_app = []
        self.pending_images = []
        self.pending_student = None

    def turn_failed(self) -> None:
        """The turn did not complete. If the session never got going, use a
        fresh id so a half-created CLI session can't block the retry."""
        if not self.cc_started:
            import uuid

            self.cc_session_id = str(uuid.uuid4())

    def apply_structured(self, out: dict[str, Any]) -> TurnResult:
        result = TurnResult()
        message = str(out.get("message") or "").strip()
        if message:
            result.texts.append(message)

        notes = str(out.get("notes") or "").strip()
        if notes:
            self.notes.set(self.deck_id, notes)

        for src in out.get("sources") or []:
            if isinstance(src, dict) and str(src.get("url", "")).startswith(("http://", "https://")):
                result.sources.append({"url": str(src["url"]), "title": str(src.get("title") or src["url"])})

        # Shown before grades are applied, so the card's back diagram stays
        # covered if the same reply grades it.
        show = out.get("show_diagram")
        if isinstance(show, dict) and show.get("card_id"):
            shown, msg = self.show_diagram(show.get("card_id"), show.get("image"), show.get("occlusions"))
            if shown is None:
                self.pending_app.append(f"Could not show a diagram: {msg}")
            elif shown:
                result.shows.append(shown)

        grades = out.get("grades") or []
        if not isinstance(grades, list):
            grades = []
        in_play = set(self.working)
        graded: set[int] = set()
        confirmations: list[str] = []
        new_cards: list[CardSnapshot] = []
        for g in grades:
            if not isinstance(g, dict):
                continue
            event, msg, added = self.record_grade(g.get("card_id"), g.get("rating"), g.get("evidence"))
            confirmations.append(msg)
            if event is not None:
                result.grades.append(event)
                graded.add(event.cid)
                new_cards.extend(added)

        if confirmations:
            text = "\n".join(confirmations)
            if new_cards:
                text += "\n" + self._cards_text(new_cards)
                self.pending_images.extend(self._image_blocks(new_cards))
            self.pending_app.append(text)

        # If the model graded everything it had, its question has nothing left
        # to be about: let it see the new cards and ask again straight away.
        if result.grades and in_play and in_play <= graded and new_cards:
            self.rounds_without_student += 1
            result.needs_followup = self.rounds_without_student < MAX_TOOL_ROUNDS
        elif result.grades and not self.working:
            result.notice = "That was the last card due in this deck today."
        return result

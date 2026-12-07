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
    images: list[str]
    deck: str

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
    return CardSnapshot(
        cid=card.id,
        status=status,
        front=html_to_text(q_html),
        back=html_to_text(back_html),
        images=image_names(q_html + back_html),
        deck=deck,
    )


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


@dataclass
class TurnResult:
    texts: list[str] = field(default_factory=list)
    grades: list[GradeEvent] = field(default_factory=list)
    needs_followup: bool = False
    notice: Optional[str] = None  # an app message, e.g. a refusal


@dataclass
class Settings:
    model: str = "claude-opus-5-5"
    effort: str = "medium"
    working_set_size: int = 4
    send_images: bool = True
    skill_path: str = ""
    max_tokens: int = 16000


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
        self.system = prompt.build_system_prompt(
            prompt.load_skill(settings.skill_path), self.deck_name, notes.get(deck_id)
        )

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
        blocks: list[dict[str, Any]] = [{"type": "text", "text": "<anki_cards>\n" + "\n".join(s.as_text() for s in snaps) + "\n</anki_cards>"}]
        if self.settings.send_images:
            for s in snaps:
                for name in s.images[:3]:
                    block = self._image_block(name)
                    if block:
                        blocks.append({"type": "text", "text": f"Image {name} from card {s.cid}:"})
                        blocks.append(block)
        return blocks

    def _image_block(self, name: str) -> Optional[dict[str, Any]]:
        ext = os.path.splitext(name)[1].lower()
        mime = IMAGE_TYPES.get(ext)
        if not mime:
            return None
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

    def start(self) -> bool:
        """Prepare the opening turn. Returns False if the deck has nothing
        to study at all."""
        added = self._fill_working_set()
        if not added:
            self.practice_mode = True
            added = self._fill_working_set()
            if not added:
                return False
        intro = (
            f'Session start. Deck: "{self.deck_name}". '
            f"Scheduler: {'FSRS' if self.fsrs_enabled else 'SM-2'}.\n"
        )
        if self.practice_mode:
            intro += (
                "Nothing is due in this deck today, so this is free practice on cards the "
                "student has seen before. grade_card still records your judgement but will "
                "not change the schedule.\n"
            )
        intro += "Here is the working set. Ask your first question."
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
            "tools": prompt.TOOLS,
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
        # Keep the assistant turn exactly as returned (thinking blocks included).
        self.messages.append({"role": "assistant", "content": content})
        for block in content:
            if block.get("type") == "text" and block.get("text", "").strip():
                result.texts.append(block["text"].strip())

        tool_uses = [b for b in content if b.get("type") == "tool_use"]
        if not tool_uses:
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
            if name == "save_tutor_notes":
                self.notes.set(self.deck_id, str(args.get("notes", "")))
                return "Notes saved.", False, []
            return f"Unknown tool {name}.", True, []
        except Exception as e:  # report to the model rather than crash the session
            return f"Tool failed: {e}", True, []

    def _grade(self, args: dict[str, Any], result: TurnResult) -> tuple[str, bool, list[dict[str, Any]]]:
        try:
            cid = int(args.get("card_id"))
        except (TypeError, ValueError):
            return "card_id must be an integer.", True, []
        rating = str(args.get("rating", "")).lower()
        if rating not in RATINGS:
            return "rating must be again, hard, good or easy.", True, []
        if cid not in self.working:
            return f"Card {cid} is not in the working set. {self.working_set_summary()}", True, []

        snap = self.working.pop(cid)
        card = self.cards.pop(cid)
        next_due = ""
        applied = False
        if snap.status != "practice":
            next_due = self.answer_card(card, rating)
            applied = True

        self.graded_at[cid] = time.time()
        self.tally[rating] += 1
        event = GradeEvent(cid, rating, str(args.get("evidence", "")), next_due, snap.front, snap.back, applied)
        self.history.append(event)
        result.grades.append(event)

        added = self._fill_working_set()
        msg = f"Card {cid} recorded as {rating}"
        msg += f"; next due in {next_due}." if next_due else " (practice: schedule unchanged)."
        msg += " " + self.working_set_summary()
        extra: list[dict[str, Any]] = []
        if added:
            msg += " New cards added below."
            extra = self._card_blocks(added)
        elif not self.working:
            msg += " No more cards are due in this deck today. Give a short wrap-up and save your notes."
        return msg, False, extra

    def answer_card(self, card: Card, rating: str) -> str:
        """Answer the card through Anki's scheduler, exactly as the reviewer's
        buttons do, so FSRS (or SM-2) updates and the review is logged and synced."""
        sched = self.col.sched
        states = self.col._backend.get_scheduling_states(card.id)
        labels = sched.describe_next_states(states)
        answer = sched.build_answer(card=card, states=states, rating=RATINGS[rating])
        # Time spent talking about a card is not recall time; cap it like the reviewer.
        answer.milliseconds_taken = card.time_taken(capped=True)
        sched.answer_card(answer)
        try:
            return labels[RATING_INDEX[rating]]
        except IndexError:
            return ""

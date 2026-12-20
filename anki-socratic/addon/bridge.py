"""The link between the Socratic Review app on claude.ai and Anki.

The app runs in the Claude desktop app; it reaches Anki through a small
local connector (mcp_bridge.py), which calls the add-on's own local server
(phone.py, POST /api/bridge). Everything here runs on Anki's main thread
against the open collection, so grades go through Anki's scheduler (FSRS or
SM-2) exactly as the reviewer's buttons do, new cards are real notes, and
Anki's usual AnkiWeb sync carries both to the user's other devices.

Needs only the `anki` package, so it is tested headless.
"""

from __future__ import annotations

import re
from typing import Any, Callable

from anki.scheduler.v3 import CardAnswer

from . import cards as deck_cards
from .session import snapshot_card

RATINGS = {1: CardAnswer.AGAIN, 2: CardAnswer.HARD, 3: CardAnswer.GOOD, 4: CardAnswer.EASY}
MAX_CARDS = 20  # cards a single next_cards call returns
MAX_ADD = 100  # notes a single add_cards call may create
MAX_TIME_MS = 60_000  # a review's recorded time, capped as the reviewer does


class BridgeError(Exception):
    pass


def _deck_id(col: Any, value: Any) -> int:
    try:
        did = int(value)
    except (TypeError, ValueError):
        raise BridgeError("deck_id must be a number from list_decks.") from None
    if not col.decks.get(did, default=False):
        raise BridgeError("There's no deck with that id. Call list_decks for the current ones.")
    return did


def list_decks(col: Any) -> dict[str, Any]:
    """Every deck with today's counts, flattened, parents before children."""
    out: list[dict[str, Any]] = []

    def walk(node: Any) -> None:
        for n in node.children:
            out.append({"deck_id": n.deck_id, "name": col.decks.name(n.deck_id), "new": n.new_count,
                        "learn": n.learn_count, "review": n.review_count})
            walk(n)

    walk(col.sched.deck_due_tree())
    return {"decks": out}


def _labels(col: Any, card: Any) -> dict[str, str]:
    """When each grade would bring the card back, as Anki's buttons show it."""
    try:
        states = col._backend.get_scheduling_states(card.id)
        labels = col.sched.describe_next_states(states)
        return {str(i + 1): re.sub("[⁦-⁩]", "", t) for i, t in enumerate(labels[:4])}
    except Exception:
        return {}


def next_cards(col: Any, deck_id: Any, limit: Any = 1) -> dict[str, Any]:
    """The cards Anki would show next in a deck (and its subdecks)."""
    did = _deck_id(col, deck_id)
    try:
        n = max(1, min(MAX_CARDS, int(limit or 1)))
    except (TypeError, ValueError):
        n = 1
    col.decks.select(did)
    queued = col.sched.get_queued_cards(fetch_limit=n)
    status = {0: "new", 1: "learning", 2: "review"}
    cards = []
    for qc in queued.cards:
        card = col.get_card(qc.card.id)
        snap = snapshot_card(col, card, status.get(int(qc.queue), "review"))
        note = card.note()
        names = set(note.keys())
        answer, elab = snap.back, ""
        if {"Answer", "Elaboration"} <= names:  # this add-on's note type: send the parts apart
            from .session import html_to_text

            answer, elab = html_to_text(note["Answer"]), html_to_text(note["Elaboration"])
        cards.append({
            "card_id": card.id, "status": snap.status, "deck": snap.deck, "front": snap.front,
            "answer": answer, "elaboration": elab, "images": snap.images, "lapses": snap.lapses,
            "next": _labels(col, card),
        })
    return {"cards": cards, "counts": {"new": queued.new_count, "learn": queued.learning_count,
                                       "review": queued.review_count}}


def answer_card(col: Any, card_id: Any, grade: Any, seconds: Any = None) -> dict[str, Any]:
    """Grade a card (1 Again, 2 Hard, 3 Good, 4 Easy) through Anki's scheduler."""
    try:
        rating = RATINGS[int(grade)]
        cid = int(card_id)
    except (TypeError, ValueError, KeyError):
        raise BridgeError("grade must be 1, 2, 3 or 4, and card_id a number from next_cards.") from None
    try:
        card = col.get_card(cid)
    except Exception:
        raise BridgeError("That card no longer exists in Anki.") from None
    # Anki only accepts an answer for the card at the top of its cached queue;
    # re-saving the card unchanged (outside undo history) drops that cache.
    col.update_card(card, skip_undo_entry=True)
    card = col.get_card(cid)
    card.start_timer()
    states = col._backend.get_scheduling_states(card.id)
    labels = _labels(col, card)
    answer = col.sched.build_answer(card=card, states=states, rating=rating)
    try:
        ms = int(float(seconds) * 1000) if seconds is not None else 10_000
    except (TypeError, ValueError):
        ms = 10_000
    answer.milliseconds_taken = max(1000, min(MAX_TIME_MS, ms))
    col.sched.answer_card(answer)
    return {"ok": True, "card_id": cid, "next_review": labels.get(str(int(grade)), "")}


def add_cards(col: Any, deck_id: Any, cards: Any) -> dict[str, Any]:
    """Add cards as Socratic Card notes (Front, Answer, Elaboration, and optionally the spec point,
    command word and marking points) to a deck."""
    did = _deck_id(col, deck_id)
    if not isinstance(cards, list) or not cards:
        raise BridgeError("cards must be a list of {front, answer, elaboration}.")
    clean = []
    for c in cards[:MAX_ADD]:
        if isinstance(c, dict) and str(c.get("front") or "").strip() and str(c.get("answer") or "").strip():
            steps = c.get("steps") or c.get("mark_points") or []
            clean.append({"front": str(c["front"])[:2000], "answer": str(c["answer"])[:2000],
                          "elaboration": str(c.get("elaboration") or c.get("elab") or "")[:4000],
                          "spec_point": str(c.get("spec") or c.get("spec_point") or "")[:300],
                          "command_word": str(c.get("command") or c.get("command_word") or "")[:40],
                          "mark_points": [str(x)[:300] for x in steps][:12] if isinstance(steps, list) else str(steps)[:3000]})
    ids = deck_cards.add_cards(col, did, clean, ["socratic::claude-app"])
    return {"added": len(ids), "deck": col.decks.name(did), "skipped": len(cards) - len(ids)}


def handle(col: Any, name: str, args: dict[str, Any], sync: Callable[[], str],
           sync_note: Callable[[], str] = lambda: "",
           onigiri: Callable[[], Any] | None = None) -> dict[str, Any]:
    """One bridge call. Errors come back as {"error": ...}, never raised."""
    if col is None:
        return {"error": "Anki has no profile open."}
    try:
        if name == "list_decks":
            return list_decks(col)
        if name == "next_cards":
            return next_cards(col, args.get("deck_id"), args.get("limit", 1))
        if name == "answer_card":
            return answer_card(col, args.get("card_id"), args.get("grade"), args.get("seconds"))
        if name == "add_cards":
            return add_cards(col, args.get("deck_id"), args.get("cards"))
        if name == "sync":
            return {"status": sync()}
        if name == "sync_status":
            return {"status": sync_note()}
        if name in ("pull_meta", "pull_notes", "pull_revlog", "push", "media"):
            from . import sync as app_sync

            args = args if isinstance(args, dict) else {}
            try:
                if name == "pull_meta":
                    return app_sync.pull_meta(col, args, onigiri)
                if name == "pull_notes":
                    return app_sync.pull_notes(col, args)
                if name == "pull_revlog":
                    return app_sync.pull_revlog(col, args)
                if name == "media":
                    return app_sync.media(col, args)
                return app_sync.push(col, args)
            except app_sync.SyncError as e:
                return {"error": str(e)}
        if name == "onigiri_theme":
            return {"onigiri": onigiri() if onigiri else None}
        return {"error": f"Unknown bridge call {name}."}
    except BridgeError as e:
        return {"error": str(e)}
    except (AttributeError, KeyError, TypeError, ValueError) as e:
        # a malformed request (wrong shapes in args): an answer, not a crash of the server thread
        return {"error": f"Bad {name} request ({type(e).__name__}: {e})."}

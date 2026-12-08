"""One tutoring session, independent of where it is shown.

The desktop window and the phone page are both views: they send commands
(start, a student message, the outside-sources switch, end) and render the
session's event log. Every event is kept, so a view that joins late (the
phone picking up a session started on the Mac) replays it from the start.

Commands and the session itself run on Anki's main thread; model calls run
in the background through the `background` callback. Views on other
threads (the phone server) read events with wait_events().
"""

from __future__ import annotations

import secrets
import threading
from concurrent.futures import Future
from typing import Any, Callable, Optional

from .claude import ClaudeClient, ClaudeError
from .claude_code import ClaudeCodeRunner
from .session import ClaudeCodeSession, GradeEvent, NotesStore, Settings, TurnResult, TutorSession

Event = dict[str, Any]
# background(task, on_done): run task off the main thread, then call
# on_done(future) back on the main thread.
Background = Callable[[Callable[[], Any], Callable[[Future], None]], None]


class Controller:
    def __init__(self, col: Any, deck_id: int, engine: dict[str, Any], settings: Settings, notes: NotesStore,
                 background: Background, on_end: Optional[Callable[["Controller", str], None]] = None) -> None:
        self.id = secrets.token_hex(8)
        self.deck_id = deck_id
        self.settings = settings
        self.background = background
        self.on_end = on_end
        # engine: {"kind": "claude_code", "binary", "workdir"}, {"kind": "api", "api_key"},
        # or {"kind": "custom", "call": fn(session) -> task} in tests.
        self.kind = engine["kind"]
        self.engine = engine
        if self.kind == "claude_code":
            self.runner = ClaudeCodeRunner(engine["binary"], settings.model, engine["workdir"])
            self.session: TutorSession = ClaudeCodeSession(col, deck_id, settings, notes)
        else:
            if self.kind == "api":
                self.client = ClaudeClient(engine["api_key"])
            self.session = (ClaudeCodeSession if engine.get("structured") else TutorSession)(col, deck_id, settings, notes)
        self.events: list[Event] = []
        self.listeners: list[Callable[[Event], None]] = []
        self._cond = threading.Condition()
        self.started = False
        self.busy = False
        self.ended = False
        self.graded_any = False

    @property
    def deck_name(self) -> str:
        return self.session.deck_name

    # -- events --------------------------------------------------------------

    def emit(self, kind: str, **data: Any) -> None:
        with self._cond:
            event = {"seq": len(self.events) + 1, "kind": kind, **data}
            self.events.append(event)
            self._cond.notify_all()
        for listener in list(self.listeners):
            listener(event)

    def subscribe(self, listener: Callable[[Event], None]) -> None:
        """Send the session so far, then every new event (main thread)."""
        for event in list(self.events):
            listener(event)
        self.listeners.append(listener)

    def unsubscribe(self, listener: Callable[[Event], None]) -> None:
        if listener in self.listeners:
            self.listeners.remove(listener)

    def wait_events(self, after: int, timeout: float) -> list[Event]:
        """Events after sequence number `after`, waiting up to `timeout`
        seconds for one to arrive (any thread)."""
        with self._cond:
            self._cond.wait_for(lambda: len(self.events) > after or self.ended, timeout)
            return self.events[after:]

    # -- commands (main thread) ----------------------------------------------

    def start(self) -> Optional[str]:
        """Begin the session. Returns a message if it can't start."""
        if self.started:
            return None
        try:
            has_cards = self.session.start()
        except FileNotFoundError as e:
            return str(e)
        if not has_cards:
            return "This deck has no cards to study yet."
        self.started = True
        self.emit("init", deck=self.session.deck_name, fsrs=self.session.fsrs_enabled,
                  practice=self.session.practice_mode, model=self.model_label(),
                  counts=self.session.counts(), outside=self.settings.outside_sources)
        self._call_model()
        return None

    def model_label(self) -> str:
        return ("Claude Code · " if self.kind == "claude_code" else "API · ") + self.settings.model

    def student_said(self, text: str) -> Optional[str]:
        text = text.strip()
        if self.ended:
            return "This session has ended."
        if not text:
            return None
        if self.busy:
            return "The tutor is still answering."
        self.emit("message", role="student", text=text)
        self.session.add_student_message(text)
        self._call_model()
        return None

    def set_outside(self, on: bool) -> None:
        self.settings.outside_sources = bool(on)
        self.emit("outside", on=bool(on))

    def end(self, how: str = "end") -> None:
        """Finish the session. `how` says where it was ended from ("end",
        "phone", "flashcards", "replaced") for the on_end callback."""
        if self.ended:
            return
        with self._cond:
            self.ended = True
        self.emit("ended", graded=self.graded_any, how=how)
        self.listeners.clear()
        if self.on_end:
            self.on_end(self, how)

    # -- model calls -----------------------------------------------------------

    def _call_model(self) -> None:
        self.busy = True
        self.emit("busy", on=True)
        session = self.session
        # Everything the background thread needs is built here, on the main thread.
        if self.kind == "custom":
            task = self.engine["call"](session)
        elif isinstance(session, ClaudeCodeSession):
            content, sid, resume = session.build_turn()
            system, web = session.system, self.settings.outside_sources
            task = lambda: self.runner.run(system, content, sid, resume, web=web)
        else:
            body = session.build_request()
            task = lambda: self.client.create_message(body)
        self.background(task, self._on_response)

    def _on_response(self, fut: Future) -> None:
        if self.ended:
            return
        self.busy = False
        self.emit("busy", on=False)
        try:
            resp = fut.result()
        except Exception as e:
            if isinstance(self.session, ClaudeCodeSession):
                self.session.turn_failed()
            msg = str(e) if isinstance(e, ClaudeError) else f"Unexpected error: {e}"
            self.emit("notice", text=msg + " Send a message to retry.", error=True)
            return

        if isinstance(self.session, ClaudeCodeSession):
            self.session.turn_sent()
            turn: TurnResult = self.session.apply_structured(resp)
        else:
            turn = self.session.apply_response(resp)
        for shown in turn.shows:
            self.emit("images", card_id=shown["card_id"], images=shown["images"])
        for i, text in enumerate(turn.texts):
            last = i == len(turn.texts) - 1
            self.emit("message", role="tutor", text=text, sources=turn.sources if last else [])
        for g in turn.grades:
            self.emit("grade", **grade_dict(g))
        if turn.grades:
            self.graded_any = True
            self.emit("stats", tally=dict(self.session.tally), counts=self.session.counts())
        if turn.notice:
            self.emit("notice", text=turn.notice, error=True)
        if turn.needs_followup:
            self._call_model()


def grade_dict(g: GradeEvent) -> dict[str, Any]:
    return {
        "rating": g.rating, "evidence": g.evidence, "next_due": g.next_due,
        "front": g.front, "back": g.back, "applied": g.applied,
        "front_images": g.front_images, "back_images": g.back_images,
    }

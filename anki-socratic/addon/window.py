"""The session window: an Anki webview showing the chat, driving TutorSession."""

from __future__ import annotations

import json
import os
from concurrent.futures import Future
from typing import Any, Callable, Optional

from aqt import mw
from aqt.qt import QDialog, QVBoxLayout, Qt
from aqt.utils import restoreGeom, saveGeom, showWarning, tooltip
from aqt.webview import AnkiWebView

from .claude import ClaudeClient, ClaudeError
from .claude_code import ClaudeCodeRunner
from .session import ClaudeCodeSession, GradeEvent, NotesStore, Settings, TurnResult, TutorSession

ADDON_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ADDON_DIR, "web")
GEOM_KEY = "socraticReview"


def _read(name: str) -> str:
    with open(os.path.join(WEB_DIR, name), encoding="utf-8") as f:
        return f.read()


class TutorWindow(QDialog):
    def __init__(self, deck_id: int, engine: dict[str, str], settings: Settings, notes: NotesStore,
                 on_flashcards: Callable[[int], None]) -> None:
        super().__init__(mw, Qt.WindowType.Window)
        self.deck_id = deck_id
        self.on_flashcards = on_flashcards
        # engine: {"kind": "claude_code", "binary", "workdir"} or {"kind": "api", "api_key"}
        self.use_cli = engine["kind"] == "claude_code"
        if self.use_cli:
            self.runner = ClaudeCodeRunner(engine["binary"], settings.model, engine["workdir"])
            self.session: TutorSession = ClaudeCodeSession(mw.col, deck_id, settings, notes)
        else:
            self.client = ClaudeClient(engine["api_key"])
            self.session = TutorSession(mw.col, deck_id, settings, notes)
        self.closed = False
        self.started = False
        self.busy = False
        self.graded_any = False

        self.setWindowTitle(f"Socratic review: {self.session.deck_name}")
        self.setMinimumSize(820, 560)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.web = AnkiWebView(parent=self, title="socratic review")
        layout.addWidget(self.web)
        self.web.set_bridge_command(self._on_bridge, self)
        self.web.stdHtml(
            _read("tutor.html") + f"<script>{_read('tutor.js')}</script>",
            css=[],
            js=["js/mathjax.js", "js/vendor/mathjax/tex-chtml-full.js"],
            head=f"<style>{_read('tutor.css')}</style>",
            context=self,
        )
        restoreGeom(self, GEOM_KEY, default_size=(1100, 760))
        # Backup for the page's "ready" signal: this runs once the page has
        # loaded (Anki queues it until then).
        self.web.evalWithCallback("1", lambda _: self._start())

    # -- page -> python ------------------------------------------------------

    def _on_bridge(self, cmd: str) -> Any:
        if not cmd.startswith("tutor:"):
            return None
        name, _, arg = cmd[len("tutor:"):].partition(":")
        if name == "ready":
            self._start()
        elif name == "send":
            self._student_said(json.loads(arg))
        elif name == "end":
            self.close()
        elif name == "flashcards":
            self.close()
            self.on_flashcards(self.deck_id)
        return None

    # -- python -> page ------------------------------------------------------

    def _js(self, fn: str, *args: Any) -> None:
        if not self.closed:
            self.web.eval(f"tutor.{fn}({', '.join(json.dumps(a) for a in args)})")

    def _push_stats(self) -> None:
        self._js("setStats", {"tally": self.session.tally, "counts": self.session.counts()})

    # -- flow ----------------------------------------------------------------

    def _start(self) -> None:
        if self.started:
            return
        self.started = True
        try:
            has_cards = self.session.start()
        except FileNotFoundError as e:
            showWarning(str(e), parent=self)
            self.close()
            return
        if not has_cards:
            tooltip("This deck has no cards to study yet.", parent=mw)
            self.close()
            return
        self._js("init", {
            "deck": self.session.deck_name,
            "fsrs": self.session.fsrs_enabled,
            "practice": self.session.practice_mode,
            "model": ("Claude Code · " if self.use_cli else "API · ") + self.session.settings.model,
            "counts": self.session.counts(),
        })
        self._call_model()

    def _student_said(self, text: str) -> None:
        if self.busy:
            return
        if not self.started:  # the page's ready signal never arrived
            self._start()
            if self.closed:
                return
        self.session.add_student_message(text)
        self._call_model()

    def _call_model(self) -> None:
        self.busy = True
        self._js("setBusy", True)
        # Everything the background thread needs is built here, on the main thread.
        if self.use_cli:
            session = self.session
            assert isinstance(session, ClaudeCodeSession)
            content, sid, resume = session.build_turn()
            system = session.system
            task: Callable[[], Any] = lambda: self.runner.run(system, content, sid, resume)
        else:
            body = self.session.build_request()
            task = lambda: self.client.create_message(body)
        mw.taskman.run_in_background(task, self._on_response, uses_collection=False)

    def _on_response(self, fut: Future) -> None:
        if self.closed:
            return
        self.busy = False
        self._js("setBusy", False)
        try:
            resp = fut.result()
        except Exception as e:
            if isinstance(self.session, ClaudeCodeSession):
                self.session.turn_failed()
            msg = str(e) if isinstance(e, ClaudeError) else f"Unexpected error: {e}"
            self._js("notice", msg + " Send a message to retry.", True)
            return

        if isinstance(self.session, ClaudeCodeSession):
            self.session.turn_sent()
            turn: TurnResult = self.session.apply_structured(resp)
        else:
            turn = self.session.apply_response(resp)
        for shown in turn.shows:
            self._js("showImages", shown["images"])
        for text in turn.texts:
            self._js("addMessage", "tutor", text)
        for g in turn.grades:
            self._show_grade(g)
        if turn.grades:
            self.graded_any = True
            self._push_stats()
        if turn.notice:
            self._js("notice", turn.notice, True)
        if turn.needs_followup:
            self._call_model()

    def _show_grade(self, g: GradeEvent) -> None:
        self._js("addGrade", {
            "rating": g.rating, "evidence": g.evidence, "next_due": g.next_due,
            "front": g.front, "back": g.back, "applied": g.applied,
            "front_images": g.front_images, "back_images": g.back_images,
        })

    # -- closing -------------------------------------------------------------

    def closeEvent(self, evt: Any) -> None:
        if not self.closed:
            self.closed = True
            saveGeom(self, GEOM_KEY)
            self.web.cleanup()
            if self.graded_any and mw.state == "deckBrowser":
                mw.deckBrowser.refresh()
            elif self.graded_any and mw.state == "overview":
                mw.overview.refresh()
            _forget(self)
        super().closeEvent(evt)

    def reject(self) -> None:  # Esc
        self.close()


_open: Optional[TutorWindow] = None


def _forget(win: TutorWindow) -> None:
    global _open
    if _open is win:
        _open = None


def open_window(deck_id: int, engine: dict[str, str], settings: Settings, notes: NotesStore,
                on_flashcards: Callable[[int], None]) -> None:
    global _open
    if _open is not None:
        if _open.deck_id == deck_id:
            _open.raise_()
            _open.activateWindow()
            return
        _open.close()
    _open = TutorWindow(deck_id, engine, settings, notes, on_flashcards)
    _open.show()

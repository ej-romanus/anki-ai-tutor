"""The session window: an Anki webview showing a Controller's session."""

from __future__ import annotations

import json
import os
from typing import Any, Callable, Optional

from aqt import mw
from aqt.qt import QDialog, QVBoxLayout, Qt
from aqt.utils import restoreGeom, saveGeom
from aqt.webview import AnkiWebView

from .controller import Controller, Event
from .dictate import Dictation

ADDON_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ADDON_DIR, "web")
GEOM_KEY = "socraticReview"


def read_web(name: str) -> str:
    with open(os.path.join(WEB_DIR, name), encoding="utf-8") as f:
        return f.read()


def theme_css() -> str:
    """Onigiri's colours, when it is installed (see theme.py)."""
    from .theme import page_css

    try:
        return page_css(mw.addonManager.addonsFolder(), mw.pm.name)
    except Exception:
        return ""


class TutorWindow(QDialog):
    def __init__(self, ctrl: Controller, on_command: Callable[[Controller, str, Any], Optional[str]],
                 terms: Optional[Callable[[], list[str]]] = None) -> None:
        super().__init__(mw, Qt.WindowType.Window)
        self.ctrl = ctrl
        self.on_command = on_command
        self.dictation = Dictation(
            self,
            terms or ctrl.vocabulary,
            on_state=lambda state: self.web.eval(f"tutor.micState({json.dumps(state)})"),
            on_text=lambda text: self.web.eval(f"tutor.dictated({json.dumps(text)})"),
            on_error=lambda msg: self.web.eval(f"tutor.micState('idle'); tutor.notice({json.dumps(msg)}, true)"),
            on_notice=lambda msg: self.web.eval(f"tutor.notice({json.dumps(msg)}, false)"),
        )
        self.closed = False
        self.subscribed = False

        self.setWindowTitle(f"Socratic review: {ctrl.deck_name}")
        self.setMinimumSize(820, 560)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.web = AnkiWebView(parent=self, title="socratic review")
        layout.addWidget(self.web)
        self.web.set_bridge_command(self._on_bridge, self)
        self.web.stdHtml(
            read_web("tutor.html") + f"<script>{read_web('tutor.js')}</script>",
            css=[],
            js=["js/mathjax.js", "js/vendor/mathjax/tex-chtml-full.js"],
            head=f"<style>{read_web('tutor.css')}\n{theme_css()}</style>",
            context=self,
        )
        restoreGeom(self, GEOM_KEY, default_size=(1100, 760))
        # Runs once the page has loaded (Anki queues it until then): replay
        # the session so far, then follow it.
        self.web.evalWithCallback("1", lambda _: self._subscribe())

    def _subscribe(self) -> None:
        if not self.subscribed and not self.closed:
            self.subscribed = True
            if Dictation.available():
                self.web.eval("tutor.enableMic()")
                Dictation.prepare()
            self.ctrl.subscribe(self._on_event)

    # -- session -> page -----------------------------------------------------

    def _on_event(self, event: Event) -> None:
        if self.closed:
            return
        if event["kind"] == "ended":
            self.close()
            return
        self.web.eval(f"tutor.apply({json.dumps(event)})")

    # -- page -> session -----------------------------------------------------

    def _on_bridge(self, cmd: str) -> Any:
        if not cmd.startswith("tutor:"):
            return None
        name, _, arg = cmd[len("tutor:"):].partition(":")
        if name == "ready":
            self._subscribe()
            return None
        if name == "end":
            self.close()
            return None
        if name == "mic":
            self.dictation.toggle()
            return None
        error = self.on_command(self.ctrl, name, json.loads(arg) if arg else None)
        if error:
            self.web.eval(f"tutor.notice({json.dumps(error)}, true)")
        return None

    # -- closing -------------------------------------------------------------

    def closeEvent(self, evt: Any) -> None:
        if not self.closed:
            self.closed = True
            self.ctrl.unsubscribe(self._on_event)
            self.dictation.close()
            saveGeom(self, GEOM_KEY)
            self.web.cleanup()
            _forget(self)
            # Closing the window ends the session (and refreshes the deck list).
            self.ctrl.end("desktop")
        # Not QDialog.closeEvent: it calls reject() while the window is still
        # visible, reject() calls close() again, Qt drops that nested close and
        # then ignores this one, so the window stayed open with its page gone.
        evt.accept()

    def reject(self) -> None:  # Esc
        self.close()


_open: Optional[TutorWindow] = None


def _forget(win: TutorWindow) -> None:
    global _open
    if _open is win:
        _open = None


def show_window(ctrl: Controller, on_command: Callable[[Controller, str, Any], Optional[str]],
                terms: Optional[Callable[[], list[str]]] = None) -> None:
    """Show the session's window, reusing it if it is already open."""
    global _open
    if _open is not None and not _open.closed:
        if _open.ctrl is ctrl:
            _open.raise_()
            _open.activateWindow()
            return
        _open.close()
    _open = TutorWindow(ctrl, on_command, terms)
    _open.show()

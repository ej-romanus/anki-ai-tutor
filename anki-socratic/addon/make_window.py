"""The desktop "Make flashcards" window: web/make.html in an Anki webview,
talking to main.make_api() over the bridge."""

from __future__ import annotations

import json
from typing import Any, Callable, Optional

from aqt import mw
from aqt.qt import QDialog, QVBoxLayout, Qt
from aqt.utils import restoreGeom, saveGeom
from aqt.webview import AnkiWebView

from .window import read_web, theme_css

GEOM_KEY = "socraticMake"

Api = Callable[[str, dict[str, Any]], dict[str, Any]]


class MakeWindow(QDialog):
    def __init__(self, deck_id: Optional[int], api: Api) -> None:
        super().__init__(mw, Qt.WindowType.Window)
        self.api = api
        self.closed = False
        self.setWindowTitle("Make flashcards")
        self.setMinimumSize(560, 480)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.web = AnkiWebView(parent=self, title="socratic make")
        layout.addWidget(self.web)
        self.web.set_bridge_command(self._on_bridge, self)
        boot = """<script>
window.makeDesktop = true;
window.makeTransport = (name, args) => new Promise((resolve) => {
  const go = () => pycmd("make:" + JSON.stringify({name, args}), resolve);
  (function wait() { typeof pycmd === "function" ? go() : setTimeout(wait, 30); })();
});
</script>"""
        start = f"<script>window.maker.open({json.dumps(deck_id)});document.body.classList.add('make-page');</script>"
        self.web.stdHtml(
            boot + read_web("make.html") + f"<script>{read_web('make.js')}</script>" + start,
            css=[],
            js=[],
            head=f"<style>{read_web('tutor.css')}\n{read_web('make.css')}\n{theme_css()}</style>",
            context=self,
        )
        restoreGeom(self, GEOM_KEY, default_size=(860, 820))

    def _on_bridge(self, cmd: str) -> Any:
        if not cmd.startswith("make:"):
            return None
        try:
            req = json.loads(cmd[len("make:"):])
            return self.api(str(req.get("name") or ""), req.get("args") or {})
        except Exception as e:  # report to the page, never crash Anki
            return {"error": f"{type(e).__name__}: {e}"}

    def closeEvent(self, evt: Any) -> None:
        if not self.closed:
            self.closed = True
            saveGeom(self, GEOM_KEY)
            self.web.cleanup()
            _forget(self)
        evt.accept()  # not QDialog.closeEvent, which re-enters close() via reject() (see window.py)

    def reject(self) -> None:
        self.close()


_open: Optional[MakeWindow] = None


def _forget(win: MakeWindow) -> None:
    global _open
    if _open is win:
        _open = None


def show_make(deck_id: Optional[int], api: Api) -> None:
    global _open
    if _open is not None:
        _open.close()
    _open = MakeWindow(deck_id, api)
    _open.show()

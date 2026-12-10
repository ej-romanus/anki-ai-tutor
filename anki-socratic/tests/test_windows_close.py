"""Closing the session window (End, Esc or the title bar) must close it.
QDialog.closeEvent calls reject() while the window is visible; our reject()
calls close(), Qt drops that nested close and then ignores the first one,
which left the window open with its page already gone."""

from __future__ import annotations

import os
import sys

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import anki.collection  # noqa: E402,F401  (import order matters for anki)
from PyQt6.QtCore import Qt  # noqa: E402
from PyQt6.QtWidgets import QApplication, QDialog, QWidget  # noqa: E402


class _Stub:
    def __init__(self, log, name):
        self.log, self.name = log, name

    def __getattr__(self, attr):
        return lambda *a, **k: self.log.append(f"{self.name}.{attr}")


def test_windows_really_close(monkeypatch):
    from addon import make_window, window

    app = QApplication.instance() or QApplication([])
    parent = QWidget()
    for mod in (window, make_window):
        monkeypatch.setattr(mod, "saveGeom", lambda *a: None)
    for cls in (window.TutorWindow, make_window.MakeWindow):
        for how in ("close", "reject"):
            log: list = []

            class W(cls):  # the real class, without its web page
                def __init__(self) -> None:
                    QDialog.__init__(self, parent, Qt.WindowType.Window)

            w = W()
            w.closed, w.web = False, _Stub(log, "web")
            w.ctrl, w.dictation = _Stub(log, "ctrl"), _Stub(log, "dictation")
            w._on_event = None
            w.show()
            app.processEvents()
            getattr(w, how)()
            app.processEvents()
            assert not w.isVisible(), (cls.__name__, how)
            assert log.count("web.cleanup") == 1, (cls.__name__, how, log)

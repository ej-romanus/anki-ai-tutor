"""Socratic Review add-on entry point. The GUI wiring lives in main.py so the
engine (session.py) can be imported and tested outside Anki."""

try:
    from aqt import mw
except ImportError:  # imported outside Anki, e.g. by the tests
    mw = None

if mw is not None:
    from . import main  # noqa: F401

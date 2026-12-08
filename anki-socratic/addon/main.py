"""Socratic Review: click a deck and get questioned by Claude instead of
flipping flashcards. Each card is graded from your answers and the grade is
fed to Anki's scheduler, so FSRS updates as if you had pressed the button.

Entry points:
- clicking a deck in the deck list (when "Replace deck click" is on;
  hold Shift while clicking to get normal flashcards)
- the deck's gear menu: "Socratic review"
- the "Socratic" button on a deck's overview screen
- Tools > Socratic Review
"""

from __future__ import annotations

import os
import time
from typing import Any, Callable

from aqt import gui_hooks, mw
from aqt.deckbrowser import DeckBrowser
from aqt.qt import QAction, QApplication, QInputDialog, QLineEdit, QMenu, Qt
from aqt.utils import showWarning, tooltip

from .claude_code import find_claude
from .session import NotesStore, Settings

ADDON_DIR = os.path.dirname(os.path.abspath(__file__))
NOTES = NotesStore(os.path.join(ADDON_DIR, "user_files", "tutor_notes.json"))

_bypass_until = 0.0  # lets "Switch to flashcards" reach the normal screens


def config() -> dict[str, Any]:
    return mw.addonManager.getConfig(__package__) or {}


def write_config(cfg: dict[str, Any]) -> None:
    mw.addonManager.writeConfig(__package__, cfg)


def settings() -> Settings:
    c = config()
    return Settings(
        model=c.get("model") or "claude-opus-5-5",
        effort=c.get("effort") or "medium",
        working_set_size=max(1, int(c.get("working_set_size") or 4)),
        send_images=bool(c.get("send_images", True)),
        skill_path=c.get("skill_path") or "",
    )


def api_key() -> str:
    key = (config().get("api_key") or os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    if key:
        return key
    key, ok = QInputDialog.getText(
        mw,
        "Socratic Review",
        "Claude Code wasn't found, so the paid Claude API is needed.\n"
        "To use your Claude subscription instead, install Claude Code\n"
        "(curl -fsSL https://claude.ai/install.sh | bash), sign in by\n"
        "running `claude` once, and cancel this.\n\n"
        "Or paste a Claude API key (stored in this add-on's config):",
        QLineEdit.EchoMode.Password,
    )
    key = (key or "").strip()
    if ok and key:
        cfg = config()
        cfg["api_key"] = key
        write_config(cfg)
    return key if ok else ""


def engine() -> dict[str, str] | None:
    """Pick how to reach Claude: the local Claude Code CLI (your Claude
    subscription) when available, otherwise the API with a key."""
    cfg = config()
    backend = (cfg.get("backend") or "auto").lower()
    if backend in ("auto", "claude_code"):
        binary = find_claude(cfg.get("claude_path") or "")
        if binary:
            return {"kind": "claude_code", "binary": binary,
                    "workdir": os.path.join(ADDON_DIR, "user_files", "claude_code")}
        if backend == "claude_code":
            showWarning(
                "Socratic Review is set to use Claude Code, but the `claude` command wasn't found.\n\n"
                "Install it from Terminal:\n    curl -fsSL https://claude.ai/install.sh | bash\n"
                "then run `claude` once to sign in with your Claude account.\n\n"
                "If it is installed somewhere unusual, set claude_path in the add-on config."
            )
            return None
    key = api_key()
    if not key:
        tooltip("Socratic Review needs Claude Code or a Claude API key.")
        return None
    return {"kind": "api", "api_key": key}


def open_session(deck_id: int) -> None:
    chosen = engine()
    if chosen is None:
        return
    from .window import open_window

    open_window(int(deck_id), chosen, settings(), NOTES, open_flashcards)


def open_flashcards(deck_id: int) -> None:
    global _bypass_until
    _bypass_until = time.time() + 3
    mw.col.decks.select(deck_id)
    mw.moveToState("overview")


def _intercept_on() -> bool:
    if time.time() < _bypass_until:
        return False
    if QApplication.keyboardModifiers() & Qt.KeyboardModifier.ShiftModifier:
        return False
    return bool(config().get("replace_deck_click", True))


# -- deck click ---------------------------------------------------------------


def on_js_message(handled: tuple[bool, Any], message: str, context: Any) -> tuple[bool, Any]:
    """The deck list sends "open:<deck id>" when a deck is clicked; take it
    over before the deck browser moves to the overview screen."""
    if handled[0]:  # another add-on already acted on this message
        return handled
    if isinstance(context, DeckBrowser) and message.startswith("open:") and _intercept_on():
        try:
            did = int(message.split(":", 1)[1])
        except ValueError:
            return handled
        open_session(did)
        return (True, None)
    return handled


def on_state_change(new_state: str, old_state: str) -> None:
    """Fallback for deck-list themes that open decks some other way: if we
    land on the overview straight from the deck list, go back and open a
    session instead."""
    if new_state == "overview" and old_state == "deckBrowser" and _intercept_on():
        did = mw.col.decks.get_current_id()

        def redirect() -> None:
            mw.moveToState("deckBrowser")
            open_session(did)

        mw.progress.single_shot(0, redirect)


# -- other entry points ---------------------------------------------------------


def on_deck_options_menu(menu: QMenu, deck_id: int) -> None:
    action = menu.addAction("Socratic review")
    action.triggered.connect(lambda: open_session(deck_id))


def on_overview_bottom(link_handler: Callable[[str], bool], links: list[list[str]]) -> Callable[[str], bool]:
    links.append(["", "socratic", "Socratic"])

    def handler(url: str) -> bool:
        if url == "socratic":
            open_session(mw.col.decks.get_current_id())
            return False
        return link_handler(url)

    return handler


def setup_menu() -> None:
    menu = QMenu("Socratic Review", mw)
    open_action = QAction("Question me on the current deck", mw)
    open_action.triggered.connect(lambda: open_session(mw.col.decks.get_current_id()))
    menu.addAction(open_action)

    toggle = QAction("Clicking a deck starts Socratic review", mw)
    toggle.setCheckable(True)
    toggle.setChecked(bool(config().get("replace_deck_click", True)))

    def flip(checked: bool) -> None:
        cfg = config()
        cfg["replace_deck_click"] = checked
        write_config(cfg)
        tooltip("Deck clicks now open " + ("Socratic review (Shift+click for flashcards)." if checked else "flashcards."))

    toggle.toggled.connect(flip)
    menu.addAction(toggle)

    settings_action = QAction("Settings (API key, model)…", mw)
    settings_action.triggered.connect(_open_settings)
    menu.addAction(settings_action)
    mw.form.menuTools.addMenu(menu)


def _open_settings() -> None:
    tooltip("Select Socratic Review, then click Config.")
    mw.addonManager.onAddonsDialog()


def _run_first(hook: Any, fn: Callable[..., Any]) -> None:
    """Register ahead of other add-ons. Deck-list themes such as Onigiri
    also handle "open:<deck id>" (to skip the overview), and add-ons load in
    folder-name order, so a plain append would let them start flashcards
    before we see the click."""
    hooks = getattr(hook, "_hooks", None)
    if isinstance(hooks, list):
        hooks.insert(0, fn)
    else:
        hook.append(fn)


_run_first(gui_hooks.webview_did_receive_js_message, on_js_message)
gui_hooks.state_did_change.append(on_state_change)
gui_hooks.deck_browser_will_show_options_menu.append(on_deck_options_menu)
gui_hooks.overview_will_render_bottom.append(on_overview_bottom)
gui_hooks.main_window_did_init.append(setup_menu)

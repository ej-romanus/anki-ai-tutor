"""Socratic Review: click a deck and get questioned by Claude instead of
flipping flashcards. Each card is graded from your answers and the grade is
fed to Anki's scheduler, so FSRS updates as if you had pressed the button.

Entry points:
- clicking a deck in the deck list (when "Replace deck click" is on;
  hold Shift while clicking to get normal flashcards)
- the deck's gear menu: "Socratic review"
- the "Socratic" button on a deck's overview screen
- Tools > Socratic Review
- a phone, through the small web server in phone.py

"Make flashcards" (deck gear menu, overview screen, Tools menu, phone)
opens the deck's sources and the card generator (maker.py).
"""

from __future__ import annotations

import os
import secrets
import threading
import time
from typing import Any, Callable, Optional

from aqt import gui_hooks, mw
from aqt.deckbrowser import DeckBrowser
from aqt.qt import QAction, QApplication, QFileDialog, QInputDialog, QLineEdit, QMenu, Qt
from aqt.utils import askUser, showWarning, tooltip

from . import generator, prompt, transcribe
from .claude import ClaudeClient
from .claude_code import ClaudeCodeRunner, find_claude
from .controller import Controller
from .osinfo import CLAUDE_INSTALL, COMPUTER, TERMINAL
from .maker import MakeService
from .phone import PhoneServer, deck_tree
from .session import NotesStore, Settings
from .sources import ACCEPT, SourceStore, related_decks

ADDON_DIR = os.path.dirname(os.path.abspath(__file__))
NOTES = NotesStore(os.path.join(ADDON_DIR, "user_files", "tutor_notes.json"))
SOURCES = SourceStore(os.path.join(ADDON_DIR, "user_files", "sources"))
DEFAULT_PORT = 27701

_bypass_until = 0.0  # lets "Switch to flashcards" reach the normal screens
current: Optional[Controller] = None  # the one session in progress, wherever it is shown
_recent: dict[str, Controller] = {}  # so a phone can read the end of a session that just ended
_phone: Optional[PhoneServer] = None
_phone_error = ""
_sync_note = ""


def config() -> dict[str, Any]:
    return mw.addonManager.getConfig(__package__) or {}


def write_config(cfg: dict[str, Any]) -> None:
    mw.addonManager.writeConfig(__package__, cfg)


def answer_mode() -> str:
    c = config()
    # Before answer modes there was an on/off switch for outside sources;
    # it is dropped from the config the first time the mode is changed.
    if c.get("outside_sources") is False:
        return "card"
    return prompt.normalize_mode(c.get("answer_mode") or "web")


def _choice(value: Any, allowed: tuple[str, ...], default: str) -> str:
    v = str(value or "").upper()
    return v if v in allowed else default


def settings() -> Settings:
    c = config()
    return Settings(
        model=c.get("model") or "claude-opus-5-5",
        effort=c.get("effort") or "medium",
        working_set_size=max(1, int(c.get("working_set_size") or 4)),
        send_images=bool(c.get("send_images", True)),
        skill_path=c.get("skill_path") or "",
        answer_mode=answer_mode(),
        tutor=prompt.TutorConfig(
            tutor_style=_choice(c.get("tutor_style"), ("SOCRATIC_BALANCED", "RIGOROUS_EXAM", "FAST_REVIEW", "DEEP_CONCEPTUAL"), "SOCRATIC_BALANCED"),
            learner_level=_choice(c.get("learner_level"), ("NOVICE", "INTERMEDIATE", "ADVANCED"), "INTERMEDIATE"),
            ask_confidence=bool(c.get("ask_confidence", False)),
            probe_frequency=_choice(c.get("probe_frequency"), ("ADAPTIVE", "ALWAYS", "MINIMAL"), "ADAPTIVE"),
            deck_changes=bool(c.get("suggest_deck_changes", True)),
        ),
    )


def api_key(interactive: bool) -> str:
    key = (config().get("api_key") or os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    if key or not interactive:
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


NO_CLAUDE_CODE = (
    "Socratic Review is set to use Claude Code, but the `claude` command wasn't found.\n\n"
    f"Install it from {TERMINAL}:\n    {CLAUDE_INSTALL}\n"
    "then run `claude` once to sign in with your Claude account.\n\n"
    "If it is installed somewhere unusual, set claude_path in the add-on config."
)


def engine(interactive: bool = True) -> tuple[Optional[dict[str, str]], str]:
    """Pick how to reach Claude: the local Claude Code CLI (your Claude
    subscription) when available, otherwise the API with a key. Returns
    (engine, problem); `interactive` allows asking for a key."""
    cfg = config()
    backend = (cfg.get("backend") or "auto").lower()
    if backend in ("auto", "claude_code"):
        binary = find_claude(cfg.get("claude_path") or "")
        if binary:
            return {"kind": "claude_code", "binary": binary,
                    "workdir": os.path.join(ADDON_DIR, "user_files", "claude_code")}, ""
        if backend == "claude_code":
            return None, NO_CLAUDE_CODE
    key = api_key(interactive)
    if not key:
        return None, f"Socratic Review needs Claude Code or a Claude API key on your {COMPUTER}."
    return {"kind": "api", "api_key": key}, ""


# -- sessions -------------------------------------------------------------------


def _background(task: Callable[[], Any], on_done: Callable[[Any], None]) -> None:
    mw.taskman.run_in_background(task, on_done, uses_collection=False)


def get_session(deck_id: int, interactive: bool) -> tuple[Optional[Controller], str]:
    """The session for this deck: the one in progress, or a new one (which
    ends a session on another deck)."""
    global current
    if current is not None and not current.ended and current.deck_id == deck_id:
        return current, ""
    if mw.col is None:
        return None, "Anki has no profile open."
    chosen, problem = engine(interactive)
    if chosen is None:
        return None, problem
    if current is not None:
        current.end("replaced")
    ctrl = Controller(mw.col, deck_id, chosen, settings(), NOTES, _background, on_end=_session_ended, sources=SOURCES)
    problem = ctrl.start() or ""
    if problem:
        return None, problem
    current = ctrl
    _recent[ctrl.id] = ctrl
    while len(_recent) > 4:
        _recent.pop(next(iter(_recent)))
    return ctrl, ""


def open_session(deck_id: int) -> None:
    """Start (or return to) a session in the desktop window."""
    ctrl, problem = get_session(int(deck_id), interactive=True)
    if ctrl is None:
        if problem == NO_CLAUDE_CODE or "\n" in problem:
            showWarning(problem)
        elif problem:
            tooltip(problem, parent=mw)
        return
    from .window import show_window

    show_window(ctrl, command, terms=lambda: ctrl.vocabulary() + deck_terms(ctrl.deck_id))


def command(ctrl: Controller, name: str, arg: Any) -> Optional[str]:
    """A command from either view. Returns a problem to show, if any."""
    if ctrl.ended:
        return "This session has ended."
    if name == "send":
        return ctrl.student_said(str(arg or ""))
    if name == "mode":
        ctrl.set_mode(str(arg or ""))
        cfg = config()
        cfg["answer_mode"] = ctrl.mode
        cfg.pop("outside_sources", None)
        write_config(cfg)
        return None
    if name == "mutation":
        return ctrl.apply_mutation(str(arg or ""))
    if name == "undo_grade":
        return ctrl.undo_grade(str(arg or ""))
    if name == "make":  # the desktop window's link; the phone handles it itself
        open_make(ctrl.deck_id)
        return None
    if name == "flashcards":
        ctrl.end("flashcards")
        open_flashcards(ctrl.deck_id)
        return None
    if name == "end":
        ctrl.end("phone")
        return None
    return f"Unknown command {name}."


def _session_ended(ctrl: Controller, how: str) -> None:
    global current
    if current is ctrl:
        current = None
    if ctrl.graded_any and how != "closing":
        if mw.state == "deckBrowser":
            mw.deckBrowser.refresh()
        elif mw.state == "overview":
            mw.overview.refresh()
        if how == "phone" and config().get("sync_after_phone_session", True):
            sync_to_ankiweb()


def _onigiri_for_app() -> Any:
    """The Onigiri settings the app needs to look like the user's Anki."""
    from . import theme

    data = theme.onigiri_settings(mw.addonManager.addonsFolder(), mw.pm.name)
    if not isinstance(data, dict):
        return None
    keep = ("colors", "things_theme", "onigiriThemeMode", "onigiri_ui_theme", "userName")
    return {k: data[k] for k in keep if k in data}


def _bridge_sync() -> str:
    """The claude.ai app's Sync button: the same sync as after a phone session."""
    if _pending_sync[0]:
        return "Already sending to AnkiWeb…"
    sync_to_ankiweb()
    return _sync_note


def _refresh_main_window() -> None:
    if mw.state == "deckBrowser":
        mw.deckBrowser.refresh()
    elif mw.state == "overview":
        mw.overview.refresh()


def sync_to_ankiweb() -> None:
    """Sync the collection the way the Sync button does, so grades given on
    the phone reach AnkiWeb (and other devices) straight away."""
    global _sync_note
    if not mw.pm.sync_auth():
        _sync_note = f"Not sent to AnkiWeb: Anki on your {COMPUTER} isn't logged in to AnkiWeb."
        return
    _sync_note = "Sending to AnkiWeb…"
    _pending_sync[0] = True
    mw.on_sync_button_clicked()


_pending_sync = [False]


def _on_sync_finished() -> None:
    if not _pending_sync[0]:
        return
    _pending_sync[0] = False
    from aqt.sync import get_sync_status

    def checked(status: Any) -> None:
        global _sync_note
        if status.required == status.NO_CHANGES:
            _sync_note = "Sent to AnkiWeb at " + time.strftime("%H:%M") + "."
        else:
            _sync_note = f"The AnkiWeb sync didn't finish. Check Anki on your {COMPUTER}."

    get_sync_status(mw, checked)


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


# -- making flashcards -------------------------------------------------------------


def _structured_call() -> tuple[Optional[generator.Call], str]:
    """How the generator reaches Claude: the same engine as tutoring."""
    chosen, problem = engine(interactive=False)
    if chosen is None:
        return None, problem
    s = settings()
    if chosen["kind"] == "claude_code":
        return generator.claude_code_call(ClaudeCodeRunner(chosen["binary"], s.model, chosen["workdir"])), ""
    return generator.api_call(ClaudeClient(chosen["api_key"], timeout=600.0), s.model, s.effort), ""


def _sources_changed(deck_id: int) -> None:
    if current is not None and not current.ended and mw.col is not None:
        if deck_id in related_decks(mw.col, current.deck_id):
            current.sources_changed()


def _cards_added(deck_id: int, n: int) -> None:
    if mw.state == "deckBrowser":
        mw.deckBrowser.refresh()
    elif mw.state == "overview":
        mw.overview.refresh()


_terms_cache: dict[int, tuple[float, list[str]]] = {}


def deck_terms(deck_id: int) -> list[str]:
    """The longer words in a deck's notes (and its subdecks'), so transcripts
    spell the subject's terms the way the cards do. Main thread."""
    import html as htmlmod
    import re

    from anki.utils import ids2str

    hit = _terms_cache.get(deck_id)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    if mw.col is None:
        return []
    try:
        dids = mw.col.decks.deck_and_child_ids(deck_id)
        nids = mw.col.find_notes(f"did:{','.join(str(d) for d in dids)}")[:5000]
        fields = mw.col.db.list(f"select flds from notes where id in {ids2str(nids)}") if nids else []
    except Exception:
        return []
    texts = (htmlmod.unescape(re.sub(r"<[^>]+>|\x1f|\[sound:[^]]*\]", " ", f)) for f in fields)
    terms = transcribe.vocabulary(texts)
    _terms_cache[deck_id] = (time.time(), terms)
    return terms


def _pick_files(done: Callable[[list[str]], None]) -> None:
    def ask() -> None:
        from .make_window import _open as win

        patterns = " ".join("*" + e for e in ACCEPT)
        paths, _ = QFileDialog.getOpenFileNames(win or mw, "Add sources", "", f"Sources ({patterns});;All files (*)")
        done(list(paths))

    mw.progress.single_shot(0, ask)


def _confirm_download(question: str) -> bool:
    from .make_window import _open as win

    return askUser(question, parent=win or mw)


def _speech_model() -> None:
    """The whisper model (base.en, or the larger small.en) and the spoken language in the config."""
    model = str(config().get("whisper_model") or "base.en")
    if model in transcribe.WHISPER_MODELS:
        transcribe.shared().model = model
    transcribe.shared().language = transcribe.language_code(str(config().get("transcribe_language") or "en"))


_speech_model()

MAKER = MakeService(
    col=lambda: mw.col,
    store=SOURCES,
    background=lambda task, on_done: _background(task, on_done),
    caller=_structured_call,
    on_sources_changed=_sources_changed,
    on_cards_added=_cards_added,
    pick_files=_pick_files,
    web_default=lambda: answer_mode() == "web",
    transcriber=transcribe.shared(),
    deck_terms=deck_terms,
    confirm_download=_confirm_download,
)


def make_api(name: str, args: dict[str, Any]) -> dict[str, Any]:
    return MAKER.handle(name, args if isinstance(args, dict) else {})


def open_make(deck_id: Optional[int] = None) -> None:
    if mw.col is None:
        return
    from .make_window import show_make

    show_make(deck_id, make_api)


# -- phone ----------------------------------------------------------------------


class PhoneBackend:
    """What the phone server may do, each step run on Anki's main thread."""

    def __init__(self, token: str, media_dir: str) -> None:
        self.token = token
        self.media_dir = media_dir

    def _on_main(self, fn: Callable[[], Any], timeout: float = 20.0) -> Any:
        box: dict[str, Any] = {}
        done = threading.Event()

        def run() -> None:
            try:
                box["value"] = fn()
            except Exception as e:
                box["error"] = e
            finally:
                done.set()

        mw.taskman.run_on_main(run)
        if not done.wait(timeout):
            raise TimeoutError(f"Anki on your {COMPUTER} is busy. Try again in a moment.")
        if "error" in box:
            raise box["error"]
        return box["value"]

    def theme_css(self) -> str:
        from .window import theme_css

        return theme_css()

    def decks(self) -> dict[str, Any]:
        def read() -> dict[str, Any]:
            if mw.col is None:
                return {"error": f"Anki on your {COMPUTER} has no profile open."}
            session = None
            if current is not None and not current.ended:
                session = {"id": current.id, "deck_id": current.deck_id, "deck": current.deck_name}
            return {"decks": deck_tree(mw.col), "session": session, "sync": _sync_note}

        return self._on_main(read)

    def start(self, deck_id: int) -> tuple[Optional[Controller], Optional[str]]:
        return self._on_main(lambda: get_session(deck_id, interactive=False))

    def controller(self, session_id: str) -> Optional[Controller]:
        return _recent.get(session_id)

    def command(self, ctrl: Controller, name: str, arg: Any) -> Optional[str]:
        return self._on_main(lambda: command(ctrl, name, arg))

    def make(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        return self._on_main(lambda: make_api(name, args), timeout=60.0)

    def bridge(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        from . import bridge

        def run() -> dict[str, Any]:
            result = bridge.handle(mw.col, name, args, sync=_bridge_sync, sync_note=lambda: _sync_note,
                                   onigiri=_onigiri_for_app)
            if name in ("answer_card", "add_cards", "push") and "error" not in result:
                _refresh_main_window()
            return result

        return self._on_main(run)

    def media_path(self, name: str) -> Optional[str]:
        base = os.path.basename(name)
        if not base or base != name or base.startswith("."):
            return None
        path = os.path.join(self.media_dir, base)
        return path if os.path.isfile(path) else None


def phone_token(new: bool = False) -> str:
    cfg = config()
    token = cfg.get("phone_token") or ""
    if new or len(token) < 16:
        token = secrets.token_urlsafe(18)
        cfg["phone_token"] = token
        write_config(cfg)
    return token


def phone_port() -> int:
    try:
        return int(config().get("phone_port") or DEFAULT_PORT)
    except (TypeError, ValueError):
        return DEFAULT_PORT


def start_phone_server() -> None:
    global _phone, _phone_error
    stop_phone_server()
    if not config().get("phone_access", True) or mw.col is None:
        return
    try:
        # Only this computer can reach it until phones are let in (phone_lan).
        host = "0.0.0.0" if config().get("phone_lan", False) else "127.0.0.1"
        _phone = PhoneServer(PhoneBackend(phone_token(), mw.col.media.dir()), phone_port(), host=host)
        _phone.start()
        _phone_error = ""
    except OSError as e:
        _phone = None
        _phone_error = f"The phone server couldn't start on port {phone_port()}: {e.strerror or e}."


def stop_phone_server() -> None:
    global _phone
    if _phone is not None:
        _phone.stop()
        _phone = None


def show_phone_dialog() -> None:
    from .phone_dialog import PhoneDialog

    PhoneDialog(mw, _phone_state, _new_phone_link, _set_phone_lan).exec()


def _phone_state() -> dict[str, Any]:
    from .phone import links

    return {
        "enabled": bool(config().get("phone_access", True)),
        "running": _phone is not None,
        "lan": bool(config().get("phone_lan", False)),
        "error": _phone_error,
        "links": links(phone_port(), phone_token()) if _phone is not None else [],
    }


def _new_phone_link() -> None:
    phone_token(new=True)
    start_phone_server()


def _set_phone_lan(on: bool) -> None:
    cfg = config()
    cfg["phone_lan"] = bool(on)
    write_config(cfg)
    start_phone_server()


def on_profile_open() -> None:
    start_phone_server()


def on_profile_close() -> None:
    if current is not None:
        current.end("closing")
    stop_phone_server()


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
    make = menu.addAction("Make flashcards…")
    make.triggered.connect(lambda: open_make(deck_id))


def on_overview_bottom(link_handler: Callable[[str], bool], links: list[list[str]]) -> Callable[[str], bool]:
    links.append(["", "socratic", "Socratic"])
    links.append(["", "socratic_make", "Make cards"])

    def handler(url: str) -> bool:
        if url == "socratic":
            open_session(mw.col.decks.get_current_id())
            return False
        if url == "socratic_make":
            open_make(mw.col.decks.get_current_id())
            return False
        return link_handler(url)

    return handler


def setup_menu() -> None:
    menu = QMenu("Socratic Review", mw)
    open_action = QAction("Question me on the current deck", mw)
    open_action.triggered.connect(lambda: open_session(mw.col.decks.get_current_id()))
    menu.addAction(open_action)

    make_action = QAction("Make flashcards…", mw)
    make_action.triggered.connect(lambda: open_make(mw.col.decks.get_current_id() if mw.col else None))
    menu.addAction(make_action)

    phone_action = QAction("Use on your phone…", mw)
    phone_action.triggered.connect(show_phone_dialog)
    menu.addAction(phone_action)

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
gui_hooks.profile_did_open.append(on_profile_open)
gui_hooks.profile_will_close.append(on_profile_close)
gui_hooks.sync_did_finish.append(_on_sync_finished)

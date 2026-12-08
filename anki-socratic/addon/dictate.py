"""The tutor window's microphone: record a spoken answer, transcribe it on
this Mac, and hand the text to the answer box to check before sending.

Recording uses Anki's own recorders (the ones behind the editor's "Record
audio"), so it has the same microphone permission Anki already asks for.
"""

from __future__ import annotations

import os
import platform
import tempfile
from concurrent.futures import Future
from typing import Any, Callable, Optional

from aqt import mw
from aqt.qt import QTimer, QWidget

from . import transcribe

MAX_SECONDS = 300  # a long answer; the recording stops itself after this


def _recorder(path: str, parent: QWidget) -> Any:
    from aqt import sound

    helper = getattr(sound, "macos_helper", None)
    if helper and platform.machine() == "arm64":
        return sound.NativeMacRecorder(path)
    return sound.QtAudioInputRecorder(path, mw, parent)


class Dictation:
    def __init__(self, parent: QWidget, terms: Callable[[], list[str]],
                 on_state: Callable[[str], None], on_text: Callable[[str], None],
                 on_error: Callable[[str], None]) -> None:
        self.parent = parent
        self.terms = terms
        self.on_state = on_state  # "idle", "recording" or "working"
        self.on_text = on_text
        self.on_error = on_error
        self.state = "idle"
        self.recorder: Any = None
        self.path = ""
        self.closed = False
        self.limit: Optional[QTimer] = None

    @staticmethod
    def available() -> bool:
        return not transcribe.shared().problem()

    @staticmethod
    def prepare() -> None:
        """Build the speech helper in the background before it is first needed."""
        if Dictation.available():
            mw.taskman.run_in_background(transcribe.shared().prepare, lambda _f: None, uses_collection=False)

    def _set(self, state: str) -> None:
        self.state = state
        if not self.closed:
            self.on_state(state)

    def toggle(self) -> None:
        if self.state == "idle":
            self.start()
        elif self.state == "recording":
            self.stop()

    def start(self) -> None:
        problem = transcribe.shared().problem()
        if problem:
            self.on_error(problem)
            return
        fd, self.path = tempfile.mkstemp(prefix="socratic-answer-", suffix=".wav")
        os.close(fd)
        try:
            self.recorder = _recorder(self.path, self.parent)
            self.recorder.start(lambda: None)
        except Exception as e:
            self.recorder = None
            self._cleanup()
            self.on_error(f"Anki couldn't use the microphone: {e}")
            return
        self._set("recording")
        self.limit = QTimer(self.parent)
        self.limit.setSingleShot(True)
        self.limit.timeout.connect(self.stop)
        self.limit.start(MAX_SECONDS * 1000)

    def stop(self) -> None:
        if self.state != "recording" or self.recorder is None:
            return
        if self.limit:
            self.limit.stop()
        self._set("working")
        recorder, self.recorder = self.recorder, None
        try:
            recorder.stop(lambda path: self._recorded(path, recorder))
        except Exception as e:
            self._failed(f"The recording didn't work: {e}")

    def _recorded(self, path: str, recorder: Any) -> None:
        error = getattr(recorder, "_error", None)
        if error:
            self._failed("Anki couldn't use the microphone. Allow it in System Settings → "
                         f"Privacy & Security → Microphone. ({error})")
            return
        if self.closed:
            self._cleanup()
            return
        if not os.path.isfile(path) or os.path.getsize(path) < 2000:
            self._failed("Nothing was recorded. Hold the mic button a little longer, or check the microphone.")
            return
        terms = self.terms()

        def work() -> str:
            engine = transcribe.shared()
            return transcribe.correct(engine.transcribe(path, terms, label="your answer"), terms)

        mw.taskman.run_in_background(work, self._done, uses_collection=False)

    def _done(self, fut: Future) -> None:
        self._cleanup()
        try:
            text = fut.result()
        except transcribe.TranscribeError as e:
            msg = str(e)
            self._failed("I didn't catch that. Try again a little closer to the microphone."
                         if "No speech" in msg else msg)
            return
        except Exception as e:
            self._failed(f"Couldn't transcribe your answer: {e}")
            return
        self._set("idle")
        if text and not self.closed:
            self.on_text(text)

    def _failed(self, message: str) -> None:
        self._cleanup()
        self._set("idle")
        if not self.closed:
            self.on_error(message)

    def _cleanup(self) -> None:
        if self.path:
            try:
                os.remove(self.path)
            except OSError:
                pass
            self.path = ""

    def close(self) -> None:
        """The window is closing: stop listening and drop any result."""
        self.closed = True
        if self.limit:
            self.limit.stop()
        if self.recorder is not None:
            recorder, self.recorder = self.recorder, None
            try:
                recorder.stop(lambda _p: self._cleanup())
            except Exception:
                self._cleanup()

"""Decode any sound Qt can play (m4a, aac, a video's soundtrack…) to a
16 kHz mono WAV, for whisper.cpp, which reads only WAV, MP3, FLAC and Ogg.
Windows only in practice (the Mac's recogniser reads these itself).

Qt's decoder only works on the main thread, so a background job asks the
main thread to decode and waits. Decoding there is driven by signals, so
Anki stays responsive meanwhile.
"""

from __future__ import annotations

import array
import threading
import wave
from typing import Any, Callable, Optional

from .transcribe import TranscribeError

RATE = 16000
TIMEOUT = 30 * 60  # seconds
_running: set[Any] = set()  # decoders in progress, kept alive until they finish


def to_wav(src: str, dst: str, on_main: Optional[Callable[[Callable[[], None]], None]] = None) -> None:
    """Background thread: decode `src` into the WAV file `dst`."""
    if on_main is None:
        from aqt import mw

        on_main = mw.taskman.run_on_main
    done = threading.Event()
    box: dict[str, str] = {}

    def finish(error: str) -> None:
        box["error"] = error
        done.set()

    def begin() -> None:
        try:
            decode(src, dst, finish)
        except Exception as e:
            finish(str(e) or type(e).__name__)

    on_main(begin)
    if not done.wait(TIMEOUT):
        raise TranscribeError("Reading the sound took too long. Save it as MP3 or WAV and add that.")
    if box.get("error"):
        raise TranscribeError(f"Couldn't read the sound: {box['error']}. Save it as MP3 or WAV and add that.")


def decode(src: str, dst: str, finish: Callable[[str], None]) -> None:
    """Main thread: start decoding; `finish("")` when done, or with a reason."""
    from PyQt6.QtCore import QUrl
    from PyQt6.QtMultimedia import QAudioDecoder, QAudioFormat

    decoder = QAudioDecoder()
    want = QAudioFormat()
    want.setSampleRate(RATE)
    want.setChannelCount(1)
    want.setSampleFormat(QAudioFormat.SampleFormat.Int16)
    decoder.setAudioFormat(want)
    decoder.setSource(QUrl.fromLocalFile(src))
    out = wave.open(dst, "wb")
    state: dict[str, Any] = {"opened": False, "frames": 0, "over": False}

    def end(error: str) -> None:
        if state["over"]:
            return
        state["over"] = True
        decoder.stop()
        if not state["opened"]:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(RATE)
        out.close()
        _running.discard(decoder)
        if not error and not state["frames"]:
            error = "there's no sound track that could be read"
        finish(error)

    def ready() -> None:
        buf = decoder.read()
        if not buf.isValid() or state["over"]:
            return
        fmt = buf.format()
        raw = bytes(buf.constData().asstring(buf.byteCount()))
        if fmt.sampleFormat() == QAudioFormat.SampleFormat.Float:
            raw = array.array("h", (max(-32768, min(32767, int(x * 32767))) for x in array.array("f", raw))).tobytes()
        elif fmt.sampleFormat() != QAudioFormat.SampleFormat.Int16:
            end("an unusual sample format")
            return
        if not state["opened"]:
            out.setnchannels(fmt.channelCount())
            out.setsampwidth(2)
            out.setframerate(fmt.sampleRate())
            state["opened"] = True
        out.writeframes(raw)
        state["frames"] += buf.frameCount()

    decoder.bufferReady.connect(ready)
    decoder.finished.connect(lambda: end(""))
    decoder.error.connect(lambda *_a: end(decoder.errorString() or "it couldn't be decoded"))
    _running.add(decoder)
    decoder.start()

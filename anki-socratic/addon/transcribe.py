"""Speech to text, on this Mac.

Speaking an answer in the tutor window, and audio or video sources
(lectures, voice notes), both go through Apple's on-device speech
recognition (SpeechAnalyzer, macOS 26 or later): free, private, and fast.
Anki's Python can't call it directly, so a small Swift helper
(transcribe/Transcribe.swift) is compiled the first time it is needed and
kept in user_files/bin.

The recogniser doesn't take a word list, so subject terms are put right
afterwards: a word that isn't English and sounds almost like a term on the
card or in the deck ("sitopasm") becomes that term ("cytoplasm").

Qt-free and Anki-free, so it can be tested headless.
"""

from __future__ import annotations

import difflib
import functools
import hashlib
import os
import platform
import re
import subprocess
import tempfile
import threading
from collections import Counter
from typing import Callable, Iterable, Optional

HELPER = "socratic-transcribe"
AUDIO_EXTS = {".m4a", ".mp3", ".wav", ".aiff", ".aif", ".aac", ".caf", ".flac"}
VIDEO_EXTS = {".mp4", ".mov", ".m4v"}
MEDIA_EXTS = AUDIO_EXTS | VIDEO_EXTS
MAX_MEDIA_BYTES = 4_000_000_000
TIMEOUT = 3 * 60 * 60  # a long lecture still takes minutes, not hours

# Exit codes from the helper
NOT_AVAILABLE, NO_SPEECH = 2, 3
NEED_TOOLS = ("Speaking answers and transcribing recordings need Apple's command line tools, "
              "installed once. Open Terminal, run: xcode-select --install, then try again.")


class TranscribeError(Exception):
    """Transcription failed. The message is safe to show."""


def media_kind(name: str) -> Optional[str]:
    ext = os.path.splitext(name.lower())[1]
    return "audio" if ext in AUDIO_EXTS else "video" if ext in VIDEO_EXTS else None


@functools.lru_cache(maxsize=None)
def macos_major() -> int:
    if platform.system() != "Darwin":
        return 0
    try:
        major = int(platform.mac_ver()[0].split(".")[0])
    except (ValueError, IndexError):
        major = 0
    if major < 26:  # a Python built against an old SDK can report 10.16 or 16
        try:
            out = subprocess.run(["/usr/bin/sw_vers", "-productVersion"], capture_output=True, text=True, timeout=5)
            major = max(major, int(out.stdout.strip().split(".")[0]))
        except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
            pass
    return major


class Transcriber:
    def __init__(self, src_dir: str, bin_dir: str) -> None:
        self.src = os.path.join(src_dir, "Transcribe.swift")
        self.bin = os.path.join(bin_dir, HELPER)
        self._lock = threading.Lock()  # one build, and one recogniser, at a time

    def problem(self) -> str:
        """Why transcription can't work here, or ""."""
        major = macos_major()
        if major == 0:
            return "Transcription uses the Mac's own speech recognition, so it only works on a Mac."
        if major < 26:
            return "Transcription needs macOS 26 (Tahoe) or later."
        if not os.path.isfile(self.src):
            return "The add-on's transcription helper is missing. Reinstall the add-on."
        return ""

    # -- the helper ---------------------------------------------------------------

    def _stamp(self) -> str:
        with open(self.src, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()[:16]

    def built(self) -> bool:
        try:
            with open(self.bin + ".stamp", encoding="utf-8") as f:
                return os.access(self.bin, os.X_OK) and f.read().strip() == self._stamp()
        except OSError:
            return False

    def build(self, stage: Callable[[str], None] = lambda _s: None) -> None:
        """Compile the helper if needed (about a minute, once). Background thread."""
        if self.built():
            return
        stage("Setting up transcription (first time only, about a minute)…")
        os.makedirs(os.path.dirname(self.bin), exist_ok=True)
        tmp = self.bin + ".new"
        try:
            out = subprocess.run(["/usr/bin/xcrun", "swiftc", "-O", "-o", tmp, self.src],
                                 capture_output=True, text=True, timeout=600)
        except (OSError, subprocess.TimeoutExpired):
            raise TranscribeError(NEED_TOOLS) from None
        if out.returncode != 0 or not os.path.isfile(tmp):
            err = (out.stderr or out.stdout or "").strip()
            if "developer path" in err or "xcode-select" in err or "unable to find utility" in err:
                raise TranscribeError(NEED_TOOLS)
            raise TranscribeError("Couldn't set up transcription: " + (err.splitlines() or ["unknown error"])[-1][:300])
        os.replace(tmp, self.bin)
        with open(self.bin + ".stamp", "w", encoding="utf-8") as f:
            f.write(self._stamp())

    def prepare(self) -> None:
        """Compile the helper ahead of first use, so the first spoken answer
        doesn't wait for it. Background thread; failures show up later."""
        if self.problem() or self.built():
            return
        with self._lock:
            try:
                self.build()
            except TranscribeError:
                pass

    def transcribe(self, path: str, terms: Iterable[str] = (), stage: Callable[[str], None] = lambda _s: None,
                   label: str = "") -> str:
        """The words spoken in an audio or video file. Background thread."""
        problem = self.problem()
        if problem:
            raise TranscribeError(problem)
        label = label or os.path.basename(path)
        terms = [t for t in dict.fromkeys(t.strip() for t in terms) if t][:100]
        with self._lock:
            self.build(stage)
            stage(f"Transcribing {label}…")
            with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as tf:
                tf.write("\n".join(terms))
            try:
                return self._run(path, tf.name, stage, label)
            finally:
                os.unlink(tf.name)

    def _run(self, path: str, terms_file: str, stage: Callable[[str], None], label: str) -> str:
        proc = subprocess.Popen([self.bin, path, "--terms", terms_file], stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        errors: list[str] = []

        def follow() -> None:
            assert proc.stderr is not None
            for line in proc.stderr:
                line = line.strip()
                if line == "downloading":
                    stage("Downloading the speech model (first time only)…")
                elif line.startswith("progress "):
                    try:
                        stage(f"Transcribing {label}… {round(float(line.split()[1]) * 100)}%")
                    except ValueError:
                        pass
                elif line.startswith("error: "):
                    errors.append(line[7:])

        reader = threading.Thread(target=follow, daemon=True)
        reader.start()
        try:
            assert proc.stdout is not None
            text = proc.stdout.read()
            proc.wait(timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            proc.kill()
            raise TranscribeError(f"Transcribing {label} took too long.") from None
        reader.join(timeout=5)
        if proc.returncode == NO_SPEECH:
            raise TranscribeError(errors[-1] if errors else f"No speech was heard in {label}.")
        if proc.returncode != 0:
            raise TranscribeError(f"Couldn't transcribe {label}: " + (errors[-1] if errors else f"exit {proc.returncode}"))
        return text.strip()


_shared: Optional[Transcriber] = None


def shared() -> Transcriber:
    global _shared
    if _shared is None:
        here = os.path.dirname(os.path.abspath(__file__))
        _shared = Transcriber(os.path.join(here, "transcribe"), os.path.join(here, "user_files", "bin"))
    return _shared


# -- putting subject terms right -----------------------------------------------------

_WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*[A-Za-z]")
MIN_LEN = 6
CUTOFF = 0.84


def _sound(word: str) -> str:
    """A rough spelling-to-sound key, so "sitopasm" and "cytoplasm" compare closely."""
    w = word.lower().replace("’", "'").replace("'", "")
    w = w.replace("ph", "f").replace("ck", "k")
    w = re.sub(r"c(?=[eiy])", "s", w)
    w = w.replace("c", "k").replace("q", "k").replace("y", "i").replace("z", "s")
    return re.sub(r"(.)\1+", r"\1", w)


def vocabulary(texts: Iterable[str], limit: int = 3000) -> list[str]:
    """Terms worth spelling right: the longer words in these texts, commonest first."""
    counts: Counter[str] = Counter()
    form: dict[str, str] = {}
    for text in texts:
        for w in _WORD.findall(text or ""):
            if len(w) >= MIN_LEN:
                key = w.lower()
                counts[key] += 1
                # a word keeps its capital only if it always has one (Purkinje, Golgi)
                form[key] = key if w[0].islower() or form.get(key, w) == key else w
    return [form[k] for k, _ in counts.most_common(limit)]


_english: Optional[frozenset[str]] = None


def english_words() -> frozenset[str]:
    """The system word list (macOS has one), so real words are left alone."""
    global _english
    if _english is None:
        try:
            with open("/usr/share/dict/words", encoding="utf-8", errors="ignore") as f:
                _english = frozenset(w.strip().lower() for w in f if w.strip())
        except OSError:
            _english = frozenset()
    return _english


_ENDINGS = ("s", "es", "ed", "d", "ing", "ly", "er", "ers", "al", "ally")


def _is_word(low: str, known: dict[str, str], english: frozenset[str]) -> bool:
    """A real word or term, or one with an ending added (proteins, phosphorylated)."""
    if low in known or low in english or any(low + e in known for e in _ENDINGS):
        return True
    stems = [low[: -len(e)] for e in _ENDINGS if low.endswith(e) and len(low) - len(e) >= 3]
    if low.endswith("ies"):
        stems.append(low[:-3] + "y")
    if low.endswith("ing") or low.endswith("ed"):
        stems += [st + "e" for st in stems]
    return any(st in known or st in english for st in stems)


def correct(text: str, terms: Iterable[str], english: Optional[frozenset[str]] = None) -> str:
    """Replace words that sound nearly like a term, and aren't words already."""
    english = english_words() if english is None else english
    known = {t.lower(): t for t in terms if len(t) >= MIN_LEN}
    if not known:
        return text
    buckets: dict[str, list[tuple[str, str]]] = {}
    for low, term in known.items():
        s = _sound(term)
        buckets.setdefault(s[:1], []).append((s, term))
    cache: dict[str, Optional[str]] = {}

    def best(word: str) -> Optional[str]:
        low = word.lower()
        if low in cache:
            return cache[low]
        found = None
        if not _is_word(low, known, english):
            s = _sound(word)
            top = CUTOFF
            for cs, term in buckets.get(s[:1], []):
                if abs(len(cs) - len(s)) > 3:
                    continue
                r = difflib.SequenceMatcher(None, s, cs).ratio()
                if r >= top:
                    top, found = r, term
        cache[low] = found
        return found

    def swap(m: re.Match[str]) -> str:
        word = m.group(0)
        if len(word) < MIN_LEN:
            return word
        term = best(word)
        if term is None:
            return word
        return term[0].upper() + term[1:] if word[0].isupper() and term[0].islower() else term

    return _WORD.sub(swap, text)

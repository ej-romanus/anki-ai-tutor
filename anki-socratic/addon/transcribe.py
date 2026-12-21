"""Speech to text, on this computer.

Speaking an answer in the tutor window, and audio or video sources
(lectures, voice notes), both go through Apple's on-device speech
recognition (SpeechAnalyzer, macOS 26 or later): free, private, and fast.
Elsewhere (Windows x64 or ARM64, older Macs, Linux) whisper.cpp does it, with
a speech model downloaded once and checked against its SHA-256; the
"transcribe_language" setting picks a multilingual model for other languages.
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
import gzip
import functools
import hashlib
import os
import platform
import re
import shutil
import subprocess
import tempfile
import threading
from collections import Counter
from typing import Callable, Iterable, Optional

from .osinfo import IS_WINDOWS, quiet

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
    """Apple's recogniser on a Mac with macOS 26; whisper.cpp everywhere else: downloaded
    once on Windows (x64 or ARM64), or the whisper-cli already installed on an older Mac
    (Homebrew's whisper-cpp) or on Linux, with only the speech model downloaded."""

    def __init__(self, src_dir: str, bin_dir: str, whisper_dir: str = "", model: str = "base.en",
                 language: str = "en") -> None:
        self.src = os.path.join(src_dir, "Transcribe.swift")
        self.bin = os.path.join(bin_dir, HELPER)
        self.whisper_dir = whisper_dir or os.path.join(os.path.dirname(bin_dir), "whisper")
        self.model = model if model in WHISPER_MODELS else "base.en"
        self.language = language_code(language)
        self._lock = threading.RLock()  # one build or download, and one recogniser, at a time

    @property
    def engine(self) -> str:
        return "apple" if not IS_WINDOWS and macos_major() >= 26 else "whisper"

    def problem(self) -> str:
        """Why transcription can't work here, or ""."""
        if IS_WINDOWS:
            if windows_arch() not in WHISPER_ZIPS:
                return "Transcription needs 64-bit Windows."
            return ""
        if self.engine == "whisper":
            if self.cli:
                return ""
            if platform.system() == "Darwin":
                return ("Transcription on this Mac needs macOS 26 (Tahoe), or whisper.cpp: "
                        "install Homebrew, then run: brew install whisper-cpp, and try again.")
            return ("Transcription needs whisper.cpp's whisper-cli. Install it (your package manager's "
                    "whisper-cpp, or build it from github.com/ggml-org/whisper.cpp), then try again.")
        if not os.path.isfile(self.src):
            return "The add-on's transcription helper is missing. Reinstall the add-on."
        return ""

    # -- whisper.cpp -------------------------------------------------------------------

    @property
    def cli(self) -> str:
        """whisper-cli: the downloaded one on Windows, else one on the PATH (or Homebrew's), or ""."""
        if IS_WINDOWS:
            return os.path.join(self.whisper_dir, "bin", "whisper-cli.exe")
        for name in ("whisper-cli", "whisper-cpp"):
            found = shutil.which(name) or next((p for p in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}")
                                                if os.access(p, os.X_OK)), "")
            if found:
                return found
        return ""

    @property
    def model_name(self) -> str:
        """English-only models are better at English; any other language needs a multilingual one."""
        if self.language != "en" and self.model.endswith(".en"):
            return self.model[:-3]
        return self.model

    @property
    def model_path(self) -> str:
        return os.path.join(self.whisper_dir, f"ggml-{self.model_name}.bin")

    def needs_download(self) -> bool:
        """whisper.cpp (Windows) or its model isn't here yet (ask before fetching)."""
        if self.engine != "whisper":
            return False
        return not ((not IS_WINDOWS or os.path.isfile(self.cli)) and _is_model(self.model_path))

    def download_size_mb(self) -> int:
        return WHISPER_MODELS[self.model_name] + (3 if IS_WINDOWS else 0)

    def download(self, stage: Callable[[str], None] = lambda _s: None) -> None:
        """Fetch whisper.cpp and the model into user_files/whisper. Background thread."""
        with self._lock:  # the mic and a recording may both ask; the second finds it done
            self._download(stage)

    def _download(self, stage: Callable[[str], None]) -> None:
        os.makedirs(self.whisper_dir, exist_ok=True)
        if IS_WINDOWS and not os.path.isfile(self.cli):
            name, digest = WHISPER_ZIPS[windows_arch()]
            zip_path = os.path.join(self.whisper_dir, "whisper-bin.zip")
            _fetch(WHISPER_ZIP_URL.format(tag=WHISPER_RELEASE, name=name), zip_path, "speech recognition", stage, digest)
            try:
                _unpack_whisper(zip_path, os.path.dirname(self.cli))
            finally:
                _remove(zip_path)
        if not _is_model(self.model_path):
            model = self.model_name
            _fetch(WHISPER_MODEL_URL.format(model=model), self.model_path,
                   f"the speech model ({WHISPER_MODELS[model]} MB)", stage, WHISPER_MODEL_SHA256[model])
            if not _is_model(self.model_path):
                _remove(self.model_path)
                raise TranscribeError("The speech model didn't download properly. Try again.")

    # -- macOS: the Swift helper ------------------------------------------------------

    def _stamp(self) -> str:
        with open(self.src, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()[:16]

    def built(self) -> bool:
        if self.engine == "whisper":
            return not self.needs_download()
        try:
            with open(self.bin + ".stamp", encoding="utf-8") as f:
                return os.access(self.bin, os.X_OK) and f.read().strip() == self._stamp()
        except OSError:
            return False

    def build(self, stage: Callable[[str], None] = lambda _s: None) -> None:
        """Compile the helper if needed (about a minute, once). Background thread."""
        if self.engine == "whisper" or self.built():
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
        if self.engine == "whisper" or self.problem() or self.built():
            return
        with self._lock:
            try:
                self.build()
            except TranscribeError:
                pass

    # -- transcribing --------------------------------------------------------------

    def transcribe(self, path: str, terms: Iterable[str] = (), stage: Callable[[str], None] = lambda _s: None,
                   label: str = "", allow_download: bool = False) -> str:
        """The words spoken in an audio or video file. Background thread."""
        problem = self.problem()
        if problem:
            raise TranscribeError(problem)
        label = label or os.path.basename(path)
        terms = [t for t in dict.fromkeys(t.strip() for t in terms) if t][:100]
        with self._lock:
            if self.engine == "whisper":
                if self.needs_download():
                    if not allow_download:
                        raise TranscribeError(NEED_DOWNLOAD)
                    self.download(stage)
                return self._run_whisper(path, terms, stage, label)
            self.build(stage)
            stage(f"Transcribing {label}…")
            with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as tf:
                tf.write("\n".join(terms))
            try:
                return self._run(path, tf.name, stage, label)
            finally:
                os.unlink(tf.name)

    def _run_whisper(self, path: str, terms: list[str], stage: Callable[[str], None], label: str) -> str:
        stage(f"Transcribing {label}…")
        tmp = ""
        if os.path.splitext(path.lower())[1] not in WHISPER_READS:
            # whisper.cpp reads WAV, MP3, FLAC and Ogg; other sound (m4a, a
            # video's soundtrack) is decoded to WAV first, by Qt.
            stage(f"Reading the sound in {label}…")
            fd, tmp = tempfile.mkstemp(prefix="socratic-", suffix=".wav")
            os.close(fd)
            try:
                from .audioconv import to_wav

                to_wav(path, tmp)
            except TranscribeError:
                _remove(tmp)
                raise
            except Exception as e:
                _remove(tmp)
                raise TranscribeError(f"Couldn't read the sound in {label} ({e}). Save it as MP3 or WAV and add that.") from None
            path = tmp
        try:
            args = [self.cli, "-m", self.model_path, "-f", path, "-l", self.language,
                    "-t", str(max(1, min(8, os.cpu_count() or 4))), "-nt", "-pp"]
            if terms:  # whisper takes a prompt: the subject's words help it spell them
                args += ["--prompt", "Glossary: " + ", ".join(terms[:40]) + "."]
            return whisper_output(self._follow(args, label, stage, _whisper_progress), label)
        finally:
            if tmp:
                _remove(tmp)

    def _run(self, path: str, terms_file: str, stage: Callable[[str], None], label: str) -> str:
        args = [self.bin, path, "--terms", terms_file]
        if self.language != "auto":  # "auto": the Mac's own language
            args += ["--locale", self.language]
        return self._follow(args, label, stage, _apple_progress)

    def _follow(self, args: list[str], label: str, stage: Callable[[str], None],
                progress: Callable[[str], Optional[str]]) -> str:
        """Run a recogniser, passing its progress (stderr) to `stage`; its stdout."""
        try:
            proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                    encoding="utf-8", errors="replace", **quiet())
        except OSError as e:
            raise TranscribeError(f"Couldn't start speech recognition: {e}") from None
        errors: list[str] = []

        def follow() -> None:
            assert proc.stderr is not None
            for line in proc.stderr:
                line = line.strip()
                if line.startswith("error: "):
                    errors.append(line[7:])
                    continue
                note = progress(line)
                if note:
                    stage(note.format(label=label))
                elif note is None and line:
                    errors.append(line)
                    del errors[:-5]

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


def _apple_progress(line: str) -> Optional[str]:
    if line == "downloading":
        return "Downloading the speech model (first time only)…"
    if line.startswith("progress "):
        try:
            return "Transcribing {label}… " + f"{round(float(line.split()[1]) * 100)}%"
        except (ValueError, IndexError):
            return ""
    return None


_WHISPER_PCT = re.compile(r"progress\s*=\s*(\d+)\s*%")


def _whisper_progress(line: str) -> Optional[str]:
    m = _WHISPER_PCT.search(line)
    if m:
        return "Transcribing {label}… " + m.group(1) + "%"
    return "" if line.startswith(("whisper_", "system_info", "main:", "ggml_", "load_backend")) else None


_NOISE = re.compile(r"\[[^\]]*\]|\((?:music|applause|laughter|silence|inaudible|blank_audio)[^)]*\)", re.I)


def whisper_output(text: str, label: str) -> str:
    """whisper.cpp's text with its markers ([BLANK_AUDIO], (music)) taken out."""
    lines = [_NOISE.sub(" ", line).strip() for line in text.splitlines()]
    out = re.sub(r"[ \t]+", " ", " ".join(line for line in lines if line)).strip()
    if not out:
        raise TranscribeError(f"No speech was heard in {label}.")
    return out


# -- Windows downloads --------------------------------------------------------------

# A fixed release, checked against its SHA-256 (newer whisper.cpp releases don't always ship
# Windows builds, so "latest" can't be trusted to have one).
WHISPER_RELEASE = "b5907"
WHISPER_ZIP_URL = "https://github.com/ggml-org/whisper.cpp/releases/download/{tag}/{name}"
WHISPER_ZIPS = {
    "x64": ("whisper-bin-x64.zip", "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b"),
    "arm64": ("whisper-bin-win-cpu-arm64.zip", "4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd"),
}
WHISPER_MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{model}.bin"
# ".en" models are English only; the others recognise about 100 languages
WHISPER_MODELS = {"base.en": 148, "small.en": 488, "base": 148, "small": 488}  # MB
WHISPER_MODEL_SHA256 = {
    "base.en": "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
    "small.en": "c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d",
    "base": "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    "small": "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
}
WHISPER_READS = {".wav", ".mp3", ".flac", ".ogg"}
NEED_DOWNLOAD = ("Speech recognition isn't set up on this computer yet. Click the mic in a session on it, "
                 "or add a recording from it, and say yes to the download.")


def windows_arch() -> str:
    """x64 or arm64 (an ARM PC runs the native ARM64 build), or "" for 32-bit Windows."""
    m = platform.machine().lower()
    if m in ("arm64", "aarch64") or os.environ.get("PROCESSOR_ARCHITEW6432", "").lower() == "arm64":
        return "arm64"
    return "x64" if m in ("amd64", "x86_64") else ""


def language_code(value: str) -> str:
    """A language for the recogniser: "auto", or a code like "es" or "pt-BR" (whisper uses
    the part before the dash). Anything else means English."""
    v = (value or "en").strip()
    if v.lower() == "auto":
        return "auto"
    return v.split("-")[0].split("_")[0].lower() if re.fullmatch(r"[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?", v) else "en"


def _is_model(path: str) -> bool:
    """A whisper.cpp model starts with the ggml magic number."""
    try:
        with open(path, "rb") as f:
            return f.read(4) in (b"lmgg", b"ggml", b"GGUF") and os.path.getsize(path) > 10_000_000
    except OSError:
        return False


def _remove(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _fetch(url: str, dest: str, what: str, stage: Callable[[str], None], sha256: str = "") -> None:
    import urllib.request

    from .claude import _ssl_context

    part = dest + ".part"
    stage(f"Downloading {what}…")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "socratic-review-anki-addon"})
        with urllib.request.urlopen(req, timeout=60, context=_ssl_context()) as r, open(part, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            done = 0
            digest = hashlib.sha256()
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                if total:
                    stage(f"Downloading {what}… {done * 100 // total}%")
        if sha256 and digest.hexdigest() != sha256:
            _remove(part)
            raise TranscribeError(f"The download of {what} didn't match its checksum, so it wasn't used. Try again.")
        os.replace(part, dest)
    except OSError as e:
        _remove(part)
        raise TranscribeError(f"Couldn't download {what}: {e}. Check the internet connection and try again.") from None


def _unpack_whisper(zip_path: str, bin_dir: str) -> None:
    """whisper-cli.exe and the DLLs beside it, wherever they are in the zip."""
    import zipfile

    try:
        with zipfile.ZipFile(zip_path) as z:
            names = z.namelist()
            cli = next((n for n in names if n.lower().rsplit("/", 1)[-1] == "whisper-cli.exe"), None)
            if cli is None:
                raise TranscribeError("The speech recognition download didn't contain whisper-cli.exe.")
            folder = cli.rsplit("/", 1)[0] + "/" if "/" in cli else ""
            os.makedirs(bin_dir, exist_ok=True)
            for n in names:
                base = n.rsplit("/", 1)[-1]
                if n.startswith(folder) and "/" not in n[len(folder):] and base.lower().endswith((".exe", ".dll")):
                    with z.open(n) as src, open(os.path.join(bin_dir, base), "wb") as out:
                        out.write(src.read())
    except zipfile.BadZipFile:
        raise TranscribeError("The speech recognition download was damaged. Try again.") from None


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
    """Real English words, so correction leaves them alone: the bundled list
    (SCOWL, transcribe/english-words.txt.gz) plus the system's word list where
    there is one (macOS, Linux). Windows has none, which is why the list ships."""
    global _english
    if _english is None:
        words: set[str] = set()
        bundled = os.path.join(os.path.dirname(os.path.abspath(__file__)), "transcribe", "english-words.txt.gz")
        try:
            with gzip.open(bundled, "rt", encoding="utf-8") as f:
                words.update(w.strip() for w in f if w.strip())
        except OSError:
            pass
        try:
            with open("/usr/share/dict/words", encoding="utf-8", errors="ignore") as f:
                words.update(w.strip().lower() for w in f if w.strip())
        except OSError:
            pass
        _english = frozenset(words)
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
    # without a word list every ordinary word looks like a misheard term
    if not known or not english:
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

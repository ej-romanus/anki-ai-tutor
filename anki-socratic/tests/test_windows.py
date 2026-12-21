"""The Windows code paths, run here with the platform switched: whisper.cpp
transcription (with a stand-in whisper-cli), starting Claude Code from an npm
install, and the system prompt passed in a file."""

from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from addon import claude_code as CC  # noqa: E402
from addon import transcribe as T  # noqa: E402


def _script(path: str, body: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(f"#!{sys.executable}\n" + body)
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)


FAKE_WHISPER = r'''
import json, os, sys
a = sys.argv[1:]
open(os.environ["ARGS_OUT"], "w").write(json.dumps(a))
sys.stderr.write("whisper_init_from_file: loading model\n")
sys.stderr.write("main: processing\n")
for p in (10, 55, 100):
    sys.stderr.write(f"whisper_print_progress_callback: progress = {p:3d}%\n")
if "silent" in a[a.index("-f") + 1]:
    print("[BLANK_AUDIO]")
else:
    print(" Enzymes have an active site.\n [MUSIC]\n The substrate (music) binds there.")
'''


def test_whisper_transcription(monkeypatch):
    monkeypatch.setattr(T, "IS_WINDOWS", True)
    with tempfile.TemporaryDirectory() as tmp:
        t = T.Transcriber(os.path.join(tmp, "src"), os.path.join(tmp, "user_files", "bin"))
        assert t.engine == "whisper" and t.whisper_dir == os.path.join(tmp, "user_files", "whisper")
        assert t.problem() == "" and t.needs_download() and t.download_size_mb() == 151
        wav = os.path.join(tmp, "answer.wav")
        open(wav, "wb").write(b"RIFF")
        try:
            t.transcribe(wav, ["enzyme"], label="your answer")
            raise AssertionError("expected NEED_DOWNLOAD")
        except T.TranscribeError as e:
            assert str(e) == T.NEED_DOWNLOAD

        # in place of the download: a whisper-cli and a model file
        _script(t.cli, FAKE_WHISPER)
        with open(t.model_path, "wb") as f:
            f.write(b"lmgg")
            f.truncate(11_000_000)
        assert not t.needs_download()
        monkeypatch.setenv("ARGS_OUT", os.path.join(tmp, "args.json"))
        stages: list[str] = []
        text = t.transcribe(wav, ["active site", "substrate"], stages.append, label="your answer")
        assert text == "Enzymes have an active site. The substrate binds there."
        assert stages[0] == "Transcribing your answer…" and stages[-1] == "Transcribing your answer… 100%"
        args = json.load(open(os.path.join(tmp, "args.json")))
        assert args[args.index("-m") + 1] == t.model_path and args[args.index("-f") + 1] == wav
        assert args[args.index("--prompt") + 1] == "Glossary: active site, substrate."

        silent = os.path.join(tmp, "silent.mp3")
        open(silent, "wb").write(b"x")
        try:
            t.transcribe(silent, [], label="silent.mp3")
            raise AssertionError("expected no speech")
        except T.TranscribeError as e:
            assert str(e) == "No speech was heard in silent.mp3."


def test_whisper_helpers():
    assert T._whisper_progress("whisper_print_progress_callback: progress =  45%") == "Transcribing {label}… 45%"
    assert T._whisper_progress("whisper_model_load: n_vocab = 51864") == ""
    assert T._whisper_progress("failed to open 'x.wav'") is None
    assert T.whisper_output(" Hello there.\n(applause)\n [BLANK_AUDIO] world ", "x") == "Hello there. world"
    with tempfile.TemporaryDirectory() as tmp:
        z = os.path.join(tmp, "w.zip")
        with zipfile.ZipFile(z, "w") as f:
            f.writestr("Release/whisper-cli.exe", b"exe")
            f.writestr("Release/whisper.dll", b"dll")
            f.writestr("Release/ggml.dll", b"dll")
            f.writestr("Release/readme.txt", b"no")
            f.writestr("other/whisper-cli.exe", b"no")
        T._unpack_whisper(z, os.path.join(tmp, "bin"))
        assert sorted(os.listdir(os.path.join(tmp, "bin"))) == ["ggml.dll", "whisper-cli.exe", "whisper.dll"]
        assert open(os.path.join(tmp, "bin", "whisper-cli.exe"), "rb").read() == b"exe"
        bad = os.path.join(tmp, "bad.zip")
        with zipfile.ZipFile(bad, "w") as f:
            f.writestr("main.exe", b"x")
        try:
            T._unpack_whisper(bad, os.path.join(tmp, "bin2"))
            raise AssertionError("expected an error")
        except T.TranscribeError as e:
            assert "whisper-cli.exe" in str(e)
        assert not T._is_model(z)


def test_whisper_languages_arm64_and_checksums(monkeypatch):
    """Other languages use the multilingual model; ARM PCs get the ARM64 build; every
    download is checked against its SHA-256; older Macs and Linux use an installed whisper-cli."""
    import hashlib
    import io
    import urllib.request

    assert T.language_code("pt-BR") == "pt" and T.language_code("AUTO") == "auto"
    assert T.language_code("") == "en" and T.language_code("Spanish please") == "en"
    monkeypatch.setattr(T, "IS_WINDOWS", True)
    with tempfile.TemporaryDirectory() as tmp:
        t = T.Transcriber(os.path.join(tmp, "src"), os.path.join(tmp, "bin"), language="es")
        assert t.model_name == "base" and t.model_path.endswith("ggml-base.bin")
        t.language = "en"
        assert t.model_name == "base.en"

        monkeypatch.setattr(T.platform, "machine", lambda: "ARM64")
        assert T.windows_arch() == "arm64" and t.problem() == ""
        monkeypatch.setattr(T.platform, "machine", lambda: "x86")
        monkeypatch.delenv("PROCESSOR_ARCHITEW6432", raising=False)
        assert T.windows_arch() == "" and "64-bit" in t.problem()
        monkeypatch.setattr(T.platform, "machine", lambda: "AMD64")

        # the download the add-on asks for, and what it does with a file that doesn't match
        body = b"pretend model"
        seen: list[str] = []

        class Resp(io.BytesIO):
            headers = {"Content-Length": str(len(body))}
            def __enter__(self): return self
            def __exit__(self, *a): return False

        monkeypatch.setattr(urllib.request, "urlopen", lambda req, **k: seen.append(req.full_url) or Resp(body))
        dest = os.path.join(tmp, "m.bin")
        T._fetch("https://example.invalid/m", dest, "the model", lambda _s: None, hashlib.sha256(body).hexdigest())
        assert open(dest, "rb").read() == body
        try:
            T._fetch("https://example.invalid/m", dest + "2", "the model", lambda _s: None, "0" * 64)
            raise AssertionError("expected a checksum error")
        except T.TranscribeError as e:
            assert "checksum" in str(e)
        assert not os.path.exists(dest + "2") and not os.path.exists(dest + "2.part")

        # Windows on ARM fetches the pinned ARM64 build of whisper.cpp
        monkeypatch.setattr(T.platform, "machine", lambda: "ARM64")
        try:
            t.download()
        except T.TranscribeError:
            pass  # the fake body is no zip; only the URL matters here
        assert seen[-1] == T.WHISPER_ZIP_URL.format(tag=T.WHISPER_RELEASE, name="whisper-bin-win-cpu-arm64.zip")
    assert set(T.WHISPER_MODEL_SHA256) == set(T.WHISPER_MODELS)
    assert all(len(h) == 64 for h in T.WHISPER_MODEL_SHA256.values())

    # Linux, or a Mac before macOS 26: an installed whisper-cli, and only the model to download
    monkeypatch.setattr(T, "IS_WINDOWS", False)
    monkeypatch.setattr(T, "macos_major", lambda: 0)
    with tempfile.TemporaryDirectory() as tmp:
        t = T.Transcriber(os.path.join(tmp, "src"), os.path.join(tmp, "bin"))
        monkeypatch.setattr(T.shutil, "which", lambda name: None)
        monkeypatch.setattr(T.os, "access", lambda p, m: False)
        assert t.engine == "whisper" and "whisper-cli" in t.problem()
        monkeypatch.undo()
        monkeypatch.setattr(T, "IS_WINDOWS", False)
        monkeypatch.setattr(T, "macos_major", lambda: 0)
        cli = os.path.join(tmp, "path", "whisper-cli")
        _script(cli, FAKE_WHISPER)
        monkeypatch.setattr(T.shutil, "which", lambda name: cli if name == "whisper-cli" else None)
        assert t.cli == cli and t.problem() == "" and t.needs_download() and t.download_size_mb() == 148
        os.makedirs(t.whisper_dir)
        with open(t.model_path, "wb") as f:
            f.write(b"lmgg")
            f.truncate(11_000_000)
        assert not t.needs_download()
        t.language = "auto"
        t.model = "small.en"
        with open(t.model_path, "wb") as f:  # ggml-small.bin
            f.write(b"lmgg")
            f.truncate(11_000_000)
        monkeypatch.setenv("ARGS_OUT", os.path.join(tmp, "args.json"))
        wav = os.path.join(tmp, "a.wav")
        open(wav, "wb").write(b"RIFF")
        assert t.transcribe(wav, [], label="a").startswith("Enzymes")
        args = json.load(open(os.path.join(tmp, "args.json")))
        assert args[args.index("-l") + 1] == "auto" and args[args.index("-m") + 1].endswith("ggml-small.bin")


def test_claude_code_on_windows(monkeypatch):
    monkeypatch.setattr(CC, "IS_WINDOWS", True)
    with tempfile.TemporaryDirectory() as tmp:
        npm = os.path.join(tmp, "npm")
        cmd = os.path.join(npm, "claude.cmd")
        os.makedirs(npm)
        open(cmd, "w").write("@echo off")
        assert CC.command(os.path.join(tmp, "claude.exe")) == [os.path.join(tmp, "claude.exe")]
        try:
            CC.command(cmd)
            raise AssertionError("expected an error")
        except CC.ClaudeError as e:
            assert "install.ps1" in str(e)
        cli = os.path.join(npm, "node_modules", "@anthropic-ai", "claude-code", "cli.js")
        os.makedirs(os.path.dirname(cli))
        open(cli, "w").write("")
        open(os.path.join(npm, "node.exe"), "w").write("")
        assert CC.command(cmd) == [os.path.join(npm, "node.exe"), cli]

        # the system prompt goes in a file (Windows command lines stop at 32,767 characters)
        monkeypatch.setattr(CC, "_PROMPT_IN_FILE", True)
        fake = os.path.join(tmp, "claude.exe")
        _script(fake, r'''
import json, os, sys
a = sys.argv[1:]
f = a[a.index("--system-prompt-file") + 1]
sys.stdin.read()
out = {"prompt": open(f, encoding="utf-8").read(), "inline": "--system-prompt" in a, "file": f}
print(json.dumps({"type": "result", "result": json.dumps(out)}))
''')
        runner = CC.ClaudeCodeRunner(fake, "m", os.path.join(tmp, "work"))
        system = "Tutor — 🧬 " + "x" * 40_000
        reply = runner._invoke(system, [{"type": "text", "text": "hi"}], {"type": "object"}, False, [], 30)
        assert reply["prompt"] == system and reply["inline"] is False
        assert not os.path.exists(reply["file"])  # removed afterwards

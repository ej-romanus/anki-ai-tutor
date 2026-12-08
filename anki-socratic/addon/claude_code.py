"""Run the tutor through the local Claude Code CLI (`claude -p`), so turns
count against the user's Claude subscription instead of API billing."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from typing import Any

from . import prompt
from .claude import ClaudeError
from .osinfo import IS_WINDOWS, TERMINAL, quiet

REPLY_SCHEMA = {
    "type": "object",
    "properties": {
        "message": {"type": "string"},
        "grades": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": prompt.GRADE_PROPERTIES,
                "required": prompt.GRADE_REQUIRED,
            },
        },
        "notes": {"type": "string"},
        "show_diagram": {
            "type": "object",
            "properties": {
                "card_id": {"type": "integer"},
                "image": {"type": "string"},
                "occlusions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": {"type": "string"},
                            "x": {"type": "integer"},
                            "y": {"type": "integer"},
                            "width": {"type": "integer"},
                            "height": {"type": "integer"},
                        },
                        "required": ["label", "x", "y", "width", "height"],
                    },
                },
            },
            "required": ["card_id", "image", "occlusions"],
        },
        "sources": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"title": {"type": "string"}, "url": {"type": "string"}},
                "required": ["title", "url"],
            },
        },
    },
    "required": ["message", "grades", "notes", "show_diagram", "sources"],
}

# Claude Code's own web tools, allowed in the web answer mode and for
# making cards from the internet.
WEB_TOOLS = "WebSearch,WebFetch"

# Anki is a GUI app, so on macOS it does not see the shell's PATH.
_CANDIDATES = [
    "~/.local/bin/claude",
    "~/.claude/local/claude",
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    "~/.npm-global/bin/claude",
]
# Windows: the native installer, then an npm install.
_WINDOWS_CANDIDATES = [
    "~/.local/bin/claude.exe",
    "~/.claude/local/claude.exe",
    "%LOCALAPPDATA%/Programs/claude/claude.exe",
    "%APPDATA%/npm/claude.cmd",
]
# Windows limits a command line to 32,767 characters, and the tutoring
# prompt alone is longer, so there it goes through a file.
_PROMPT_IN_FILE = IS_WINDOWS

# Removed from the CLI's environment: if an API key is set, Claude Code
# would bill the API instead of using the subscription login.
_BILLING_ENV = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")

_NOT_LOGGED_IN = ("login", "log in", "not logged", "authenticat", "invalid api key", "oauth")


def _expand(path: str) -> str:
    return os.path.normpath(os.path.expandvars(os.path.expanduser(path)))


def find_claude(configured: str = "") -> str:
    if configured:
        path = _expand(configured)
        return path if os.path.isfile(path) and os.access(path, os.X_OK) else ""
    found = shutil.which("claude")
    if found:
        return found
    for cand in _WINDOWS_CANDIDATES if IS_WINDOWS else _CANDIDATES:
        path = _expand(cand)
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return ""


def command(binary: str) -> list[str]:
    """How to start Claude Code. An npm install on Windows is a .cmd script,
    which would pass every argument through cmd.exe (mangling quotes and
    newlines in the prompt), so run its JavaScript with node directly."""
    if not (IS_WINDOWS and binary.lower().endswith((".cmd", ".bat"))):
        return [binary]
    script = os.path.join(os.path.dirname(binary), "node_modules", "@anthropic-ai", "claude-code", "cli.js")
    node = os.path.join(os.path.dirname(binary), "node.exe")
    node = node if os.path.isfile(node) else shutil.which("node") or ""
    if os.path.isfile(script) and node:
        return [node, script]
    raise ClaudeError(f"Couldn't start Claude Code from {binary}. Reinstall it with the installer: "
                      "in PowerShell, run  irm https://claude.ai/install.ps1 | iex")


class ClaudeCodeRunner:
    def __init__(self, binary: str, model: str, workdir: str, timeout: float = 300.0) -> None:
        self.binary = binary
        self.model = model
        self.workdir = workdir
        self.timeout = timeout

    def run(self, system: str, content: list[dict[str, Any]], session_id: str, resume: bool,
            web: bool = False) -> dict[str, Any]:
        """One tutor turn. `content` is a user message's content blocks (text,
        images, PDFs). With `web`, the tutor may search and read web pages.
        Returns the reply object (see REPLY_SCHEMA)."""
        session = ["--resume", session_id] if resume else ["--session-id", session_id]
        reply = self._invoke(system, content, REPLY_SCHEMA, web, session, self.timeout)
        if reply is None:
            reply = {"message": "", "grades": [], "notes": "", "sources": []}
        return reply

    def run_once(self, system: str, content: list[dict[str, Any]], schema: dict[str, Any],
                 web: bool = False, timeout: float = 900.0) -> dict[str, Any]:
        """A single call with no conversation (making flashcards). Returns
        the object matching `schema`."""
        reply = self._invoke(system, content, schema, web, ["--no-session-persistence"], timeout)
        if reply is None:
            raise ClaudeError("Claude Code didn't return the cards in the expected form. Try again.")
        return reply

    def _invoke(self, system: str, content: list[dict[str, Any]], schema: dict[str, Any], web: bool,
                extra: list[str], timeout: float) -> dict[str, Any] | None:
        # Images and PDFs need the streaming input format, which in turn needs
        # streaming output; the final line of output is the result.
        prompt_file = ""
        if _PROMPT_IN_FILE:
            with tempfile.NamedTemporaryFile("w", suffix=".md", prefix="socratic-prompt-", delete=False,
                                             encoding="utf-8") as f:
                f.write(system)
            prompt_file = f.name
        args = command(self.binary) + [
            "-p",
            "--input-format", "stream-json",
            "--output-format", "stream-json",
            "--verbose",
            "--json-schema", json.dumps(schema),
            *(["--system-prompt-file", prompt_file] if prompt_file else ["--system-prompt", system]),
            "--tools", WEB_TOOLS if web else "",
            "--setting-sources", "",
            "--strict-mcp-config",
            "--model", self.model,
        ]
        if web:  # -p mode refuses tools that aren't pre-approved
            args += ["--allowedTools", WEB_TOOLS]
        args += extra

        env = {k: v for k, v in os.environ.items() if k not in _BILLING_ENV}
        env["PATH"] = os.path.dirname(self.binary) + os.pathsep + env.get("PATH", "/usr/bin:/bin")
        os.makedirs(self.workdir, exist_ok=True)
        try:
            proc = subprocess.run(
                args, input=json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n",
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                cwd=self.workdir, env=env, timeout=timeout, **quiet(),
            )
        except subprocess.TimeoutExpired:
            raise ClaudeError("Claude Code took too long to answer.") from None
        except OSError as e:
            raise ClaudeError(f"Could not start Claude Code ({self.binary}): {e}") from None
        finally:
            if prompt_file:
                try:
                    os.remove(prompt_file)
                except OSError:
                    pass

        out = _parse(proc.stdout)
        if out is None:
            detail = (proc.stderr or proc.stdout or "").strip()[-400:]
            raise ClaudeError(_explain(detail) or f"Claude Code failed: {detail or 'no output'}")
        if out.get("is_error"):
            detail = str(out.get("result") or out.get("subtype") or "unknown error")
            raise ClaudeError(_explain(detail) or f"Claude Code error: {detail}")

        reply = out.get("structured_output")
        if isinstance(reply, dict):
            return reply
        text = str(out.get("result") or "")
        try:
            reply = json.loads(text)
            return reply if isinstance(reply, dict) else None
        except (TypeError, ValueError):
            pass
        if schema is REPLY_SCHEMA and text.strip():
            return {"message": text, "grades": [], "notes": "", "sources": []}
        return None


def _parse(stdout: str) -> dict[str, Any] | None:
    """The `result` event from the stream; earlier events are ignored."""
    for line in reversed((stdout or "").strip().splitlines()):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get("type") == "result":
            return event
    return None


def _explain(detail: str) -> str:
    low = detail.lower()
    if any(k in low for k in _NOT_LOGGED_IN):
        return (f"Claude Code isn't signed in. Open {TERMINAL}, run `claude`, and sign in "
                "with your Claude account, then try again.")
    if "usage limit" in low or "rate limit" in low or "limit reached" in low:
        return "You've reached your Claude plan's usage limit for now. " + detail[:200]
    return ""

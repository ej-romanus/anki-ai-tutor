"""The few things that differ between macOS and Windows (Linux follows macOS)."""

from __future__ import annotations

import subprocess
import sys
from typing import Any

IS_WINDOWS = sys.platform == "win32"
IS_MAC = sys.platform == "darwin"

# What to call this computer, and its command line, in messages.
COMPUTER = "Mac" if IS_MAC else "PC" if IS_WINDOWS else "computer"
TERMINAL = "PowerShell" if IS_WINDOWS else "Terminal"
CLAUDE_INSTALL = ("irm https://claude.ai/install.ps1 | iex" if IS_WINDOWS
                  else "curl -fsSL https://claude.ai/install.sh | bash")


def quiet() -> dict[str, Any]:
    """subprocess arguments that keep a console window from flashing up on
    Windows each time Anki runs a command-line program."""
    if IS_WINDOWS:
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)}
    return {}

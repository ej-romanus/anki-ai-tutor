"""Colours from the Onigiri add-on, so these pages match the rest of Anki.

Onigiri keeps its palette in its user_files/settings_<profile>.json under
"colors" -> "light" / "dark". This reads the few values the pages use and
turns them into CSS variables that override tutor.css's defaults (which are
Onigiri's own defaults). Without Onigiri, nothing is overridden. No Qt."""

from __future__ import annotations

import json
import os
import re
from typing import Any, Optional

ONIGIRI_IDS = ("1011095603",)  # its AnkiWeb id; a folder whose meta.json names Onigiri also counts

# Onigiri palette key -> our CSS variable
KEYS = {
    "--accent-color": "--accent",
    "--bg": "--bg",
    "--canvas-inset": "--panel",
    "--highlight-bg": "--side",
    "--border": "--line",
    "--fg": "--text",
    "--fg-subtle": "--muted",
}
_COLOR = re.compile(r"^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s%]+\))$")


def onigiri_dir(addons_dir: str) -> Optional[str]:
    for aid in ONIGIRI_IDS:
        path = os.path.join(addons_dir, aid)
        if os.path.isdir(path):
            return path
    try:
        names = sorted(os.listdir(addons_dir))
    except OSError:
        return None
    for name in names:
        try:
            with open(os.path.join(addons_dir, name, "meta.json"), encoding="utf-8") as f:
                meta = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(meta, dict) and str(meta.get("name", "")).lower().startswith("onigiri (") and not meta.get("disabled"):
            return os.path.join(addons_dir, name)
    return None


def onigiri_settings(addons_dir: str, profile: str) -> Optional[dict[str, Any]]:
    base = onigiri_dir(addons_dir)
    if base is None:
        return None
    try:
        with open(os.path.join(base, "meta.json"), encoding="utf-8") as f:
            if json.load(f).get("disabled"):
                return None
    except (OSError, ValueError, AttributeError):
        pass
    try:
        with open(os.path.join(base, "user_files", f"settings_{profile}.json"), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _vars(palette: Any) -> str:
    if not isinstance(palette, dict):
        return ""
    out = []
    for key, var in KEYS.items():
        value = str(palette.get(key) or "").strip()
        if _COLOR.match(value):
            # Onigiri draws its hairlines at 64% (its theme.css --rf-line).
            out.append(f"{var}: color-mix(in srgb, {value} 64%, transparent);" if var == "--line" else f"{var}: {value};")
    return " ".join(out)


def css(settings: Optional[dict[str, Any]]) -> str:
    """CSS overriding the pages' palette with Onigiri's, or "" without it."""
    if not settings:
        return ""
    colors = settings.get("colors") if isinstance(settings.get("colors"), dict) else {}
    light, dark = _vars(colors.get("light")), _vars(colors.get("dark"))
    rules = []
    if light:
        rules.append(f":root {{ {light} }}")
    if dark:
        rules.append(f".night-mode {{ {dark} }}")
    return "\n".join(rules)


def page_css(addons_dir: str, profile: str) -> str:
    try:
        return css(onigiri_settings(addons_dir, profile))
    except Exception:  # a theme must never stop a session from opening
        return ""

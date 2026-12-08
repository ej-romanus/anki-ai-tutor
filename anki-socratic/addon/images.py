"""Image sizes without third-party libraries, and the size Claude sees an
image at, so the boxes it draws on a diagram can be mapped back onto it."""

from __future__ import annotations

import math
import re
import struct
from typing import Optional


def image_size(path: str) -> Optional[tuple[int, int]]:
    """(width, height) of a PNG, GIF, JPEG or WebP file, or None."""
    try:
        with open(path, "rb") as f:
            head = f.read(64)
            if head[:8] == b"\x89PNG\r\n\x1a\n" and head[12:16] == b"IHDR":
                return struct.unpack(">II", head[16:24])
            if head[:6] in (b"GIF87a", b"GIF89a"):
                return struct.unpack("<HH", head[6:10])
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                return _webp_size(head)
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                return _jpeg_size(f)
    except (OSError, struct.error):
        pass
    return None


def _webp_size(head: bytes) -> Optional[tuple[int, int]]:
    kind = head[12:16]
    if kind == b"VP8 ":
        w, h = struct.unpack("<HH", head[26:30])
        return w & 0x3FFF, h & 0x3FFF
    if kind == b"VP8L":
        b = head[21:25]
        w = 1 + (((b[1] & 0x3F) << 8) | b[0])
        h = 1 + (((b[3] & 0x0F) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6))
        return w, h
    if kind == b"VP8X":
        w = 1 + int.from_bytes(head[24:27], "little")
        h = 1 + int.from_bytes(head[27:30], "little")
        return w, h
    return None


def _jpeg_size(f) -> Optional[tuple[int, int]]:  # type: ignore[no-untyped-def]
    while True:
        byte = f.read(1)
        while byte and byte != b"\xff":
            byte = f.read(1)
        while byte == b"\xff":
            byte = f.read(1)
        if not byte:
            return None
        marker = byte[0]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            continue
        length = struct.unpack(">H", f.read(2))[0]
        # Start-of-frame markers (not DHT 0xC4, JPG 0xC8, DAC 0xCC) carry the size.
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            f.read(1)
            h, w = struct.unpack(">HH", f.read(4))
            return w, h
        f.seek(length - 2, 1)


# Claude downscales large images before it sees them; boxes it returns are
# in that resized image's pixels. Claude 4.7 and later models see up to
# 2576 px / 4784 visual tokens, earlier ones 1568 / 1568.
HIGH_RES = (2576, 4784)
STANDARD = (1568, 1568)


def vision_limits(model: str) -> tuple[int, int]:
    name = model.lower().removeprefix("claude-")
    if re.match(r"(opus|sonnet|haiku)-(4-[0-6]|4$|3)", name) or name.startswith("3"):
        return STANDARD
    return HIGH_RES  # current models, and aliases such as "opus"


def resized_size(width: int, height: int, max_edge: int, max_tokens: int) -> tuple[int, int]:
    """The size Claude resizes an image to (the API's own rule)."""

    def fits(w: int, h: int) -> bool:
        return (math.ceil(w / 28) * 28 <= max_edge and math.ceil(h / 28) * 28 <= max_edge
                and math.ceil(w / 28) * math.ceil(h / 28) <= max_tokens)

    if fits(width, height):
        return width, height
    if height > width:
        h, w = resized_size(height, width, max_edge, max_tokens)
        return w, h
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return lo, max(round(lo / aspect), 1)


def seen_size(path: str, model: str) -> Optional[tuple[int, int]]:
    size = image_size(path)
    if not size or size[0] <= 0 or size[1] <= 0:
        return None
    return resized_size(size[0], size[1], *vision_limits(model))

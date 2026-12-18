"""The student's own sources and data, kept per deck.

Sources feed two things: generating flashcards from them, and the tutor's
"flashcard + your sources" answer mode. They live in the add-on's
user_files folder (kept across add-on updates), one folder per deck:

    user_files/sources/<deck id>/index.json
    user_files/sources/<deck id>/<source id>.<ext>

PDFs and images are kept as they are and sent to Claude as document and
image blocks. Everything else is turned into plain text when added
(.docx and .pptx by unzipping their XML, web pages by stripping HTML).

Qt-free and Anki-free apart from the optional deck lookups, so it can be
tested headless.
"""

from __future__ import annotations

import base64
import html
import http.client
import ipaddress
import json
import os
import re
import secrets
import socket
import threading
import time
import urllib.request
import zipfile
from io import BytesIO
from typing import Any, Optional

from .transcribe import MEDIA_EXTS

TEXT_EXTS = {".txt", ".md", ".markdown", ".rst", ".tex", ".html", ".htm", ".xml", ".rtf",
             ".py", ".js", ".ts", ".java", ".c", ".cpp", ".r", ".sql", ".srt", ".vtt"}
DATA_EXTS = {".csv", ".tsv", ".json", ".jsonl", ".yaml", ".yml"}
IMAGE_EXTS = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
OFFICE_EXTS = {".docx", ".pptx", ".xlsx"}

MAX_FILE_BYTES = 30_000_000  # the API takes up to 32 MB per request
MAX_IMAGE_BYTES = 3_500_000
MAX_TEXT_CHARS = 400_000  # per source
# What one request may carry: Claude's context is large, but a tutoring
# turn re-reads it every time (from cache), so keep it reasonable.
BUDGET_TEXT_CHARS = 600_000
BUDGET_BINARY_BYTES = 24_000_000

PDF_MARK = "\0pdf"
# Audio and video (MEDIA_EXTS) are transcribed and kept as their transcript.
ACCEPT = sorted(TEXT_EXTS | DATA_EXTS | set(IMAGE_EXTS) | OFFICE_EXTS | MEDIA_EXTS | {".pdf"})


class SourceError(Exception):
    """A source could not be added. The message is safe to show."""


def kind_for(name: str) -> str:
    ext = os.path.splitext(name.lower())[1]
    if ext == ".pdf":
        return "pdf"
    if ext in IMAGE_EXTS:
        return "image"
    if ext in DATA_EXTS or ext == ".xlsx":
        return "data"
    if ext in TEXT_EXTS or ext in OFFICE_EXTS:
        return "text"
    if ext in MEDIA_EXTS:
        raise SourceError(f"{name} is a recording: it has to be transcribed first.")
    raise SourceError(f"{name}: this kind of file isn't supported. Use PDF, Word, PowerPoint, text, CSV/JSON, an image, audio or video.")


# ---------------------------------------------------------------------------
# Text extraction


def html_text(src: str) -> str:
    s = re.sub(r"(?is)<(script|style|noscript|svg|head|nav|footer)\b.*?</\1>", " ", src)
    s = re.sub(r"(?i)<br\s*/?>", "\n", s)
    s = re.sub(r"(?i)<li\b[^>]*>", "\n- ", s)
    s = re.sub(r"(?i)</(p|div|li|tr|h[1-6]|ul|ol|table|section|article)>", "\n", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r" *\n *", "\n", s)
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def _xml_text(xml: str, para_tag: str) -> str:
    xml = re.sub(rf"</{para_tag}>", "\n", xml)
    xml = re.sub(r"<w:tab/>|<a:tab/>", "\t", xml)
    xml = re.sub(r"<w:br[^>]*/>|<a:br[^>]*/>", "\n", xml)
    return html.unescape(re.sub(r"<[^>]+>", "", xml))


def office_text(name: str, data: bytes) -> str:
    """Plain text of a .docx, .pptx or .xlsx (no formatting, no images)."""
    ext = os.path.splitext(name.lower())[1]
    try:
        z = zipfile.ZipFile(BytesIO(data))
    except zipfile.BadZipFile:
        raise SourceError(f"{name} isn't a valid {ext[1:]} file.") from None
    with z:
        names = z.namelist()
        if ext == ".docx":
            parts = ["word/document.xml"] + sorted(n for n in names if re.match(r"word/(footnotes|endnotes)\.xml$", n))
            return "\n".join(_xml_text(z.read(p).decode("utf-8", "replace"), "w:p") for p in parts if p in names).strip()
        if ext == ".pptx":
            slides = sorted((n for n in names if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                            key=lambda n: int(re.findall(r"\d+", n)[-1]))
            out = []
            for i, n in enumerate(slides, 1):
                body = _xml_text(z.read(n).decode("utf-8", "replace"), "a:p").strip()
                notes = f"ppt/notesSlides/notesSlide{i}.xml"
                if notes in names:
                    extra = _xml_text(z.read(notes).decode("utf-8", "replace"), "a:p").strip()
                    if extra:
                        body += "\nSpeaker notes: " + extra
                out.append(f"--- Slide {i} ---\n{body}")
            return "\n\n".join(out).strip()
        if ext == ".xlsx":
            shared: list[str] = []
            if "xl/sharedStrings.xml" in names:
                xml = z.read("xl/sharedStrings.xml").decode("utf-8", "replace")
                shared = [html.unescape(re.sub(r"<[^>]+>", "", si)) for si in re.findall(r"<si>(.*?)</si>", xml, re.S)]
            out = []
            sheets = sorted(n for n in names if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
            for n in sheets:
                xml = z.read(n).decode("utf-8", "replace")
                rows = []
                for row in re.findall(r"<row\b[^>]*>(.*?)</row>", xml, re.S):
                    cells = []
                    for attrs, inner in re.findall(r"<c\b([^>]*)>(.*?)</c>", row, re.S):
                        v = re.search(r"<v>(.*?)</v>", inner, re.S) or re.search(r"<t[^>]*>(.*?)</t>", inner, re.S)
                        val = html.unescape(v.group(1)) if v else ""
                        if 't="s"' in attrs and val.isdigit() and int(val) < len(shared):
                            val = shared[int(val)]
                        cells.append(val)
                    rows.append(",".join(cells))
                out.append(f"--- {os.path.basename(n)} ---\n" + "\n".join(rows))
            return "\n\n".join(out).strip()
    raise SourceError(f"{name}: unsupported file.")


def decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


# --- fetching links safely -------------------------------------------------------
#
# A link added as a source is fetched by this computer, so it must not reach this
# computer itself, the home network, or cloud metadata addresses (SSRF): the phone
# page and the claude.ai connector can both add links. The check runs on the address
# each connection actually reaches (so DNS tricks and redirects are covered), and
# no proxy from the environment is used.


def blocked_address(ip: str) -> bool:
    """True for loopback, private, link-local, multicast, reserved and other
    non-public addresses (IPv4-mapped IPv6 included)."""
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return True
    if isinstance(a, ipaddress.IPv6Address) and a.ipv4_mapped is not None:
        a = a.ipv4_mapped
    return not a.is_global or a.is_multicast or a.is_reserved or a.is_link_local or a.is_loopback or a.is_private


def _check_peer(sock: socket.socket, host: str) -> None:
    peer = sock.getpeername()[0]
    if blocked_address(peer):
        sock.close()
        raise SourceError(f"{host} is on this computer or a private network, so it can't be added as a source.")


class _PublicHTTPConnection(http.client.HTTPConnection):
    def connect(self) -> None:
        super().connect()
        _check_peer(self.sock, self.host)


class _PublicHTTPSConnection(http.client.HTTPSConnection):
    def connect(self) -> None:
        # the TCP connection is checked before TLS starts
        self.sock = socket.create_connection((self.host, self.port), self.timeout, self.source_address)
        _check_peer(self.sock, self.host)
        if self._tunnel_host:
            self._tunnel()
        server_hostname = self._tunnel_host or self.host
        self.sock = self._context.wrap_socket(self.sock, server_hostname=server_hostname)


class _PublicHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req: Any) -> Any:
        return self.do_open(_PublicHTTPConnection, req)


class _PublicHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req: Any) -> Any:
        return self.do_open(_PublicHTTPSConnection, req, context=self._context)


class _HttpOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """Follow redirects to http(s) only: urllib would also follow ftp://, which
    never passes the address check."""

    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        if not re.match(r"https?://", newurl, re.I):
            raise SourceError("That link redirects somewhere that can't be added as a source.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _opener(ctx: Any) -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _PublicHTTPHandler(),
                                       _PublicHTTPSHandler(context=ctx), _HttpOnlyRedirects())


def fetch_url(url: str, timeout: float = 20.0) -> tuple[str, str]:
    """(title, text) of a web page. Runs on a background thread."""
    if not re.match(r"https?://", url, re.I):
        raise SourceError("Links must start with http:// or https://.")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Anki Socratic Review)"})
    try:
        from .claude import _ssl_context

        ctx = _ssl_context()
    except Exception:
        ctx = None
    if ctx is None:
        import ssl

        ctx = ssl.create_default_context()
    try:
        with _opener(ctx).open(req, timeout=timeout) as r:
            ctype = r.headers.get("Content-Type", "")
            raw = r.read(MAX_FILE_BYTES + 1)
    except SourceError:
        raise
    except Exception as e:
        reason = getattr(e, "reason", e)
        if isinstance(reason, SourceError):
            raise reason from None
        raise SourceError(f"Couldn't open {url}: {reason}") from None
    if len(raw) > MAX_FILE_BYTES:
        raise SourceError(f"{url} is too large.")
    if "pdf" in ctype or url.lower().endswith(".pdf"):
        return PDF_MARK, base64.b64encode(raw).decode("ascii")  # caller stores it as a PDF
    page = decode_text(raw)
    m = re.search(r"(?is)<title[^>]*>(.*?)</title>", page)
    title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip() if m else url
    text = html_text(page) if "<" in page[:2000] else page
    if len(text) < 40:
        raise SourceError(f"{url} has no readable text (it may need a browser or a login).")
    return title[:120] or url, text


# ---------------------------------------------------------------------------
# The store


class SourceStore:
    def __init__(self, root: str) -> None:
        self.root = root
        # url fetches and transcriptions finish on background threads
        self._lock = threading.RLock()

    def _dir(self, deck_id: int) -> str:
        return os.path.join(self.root, str(int(deck_id)))

    def _index_path(self, deck_id: int) -> str:
        return os.path.join(self._dir(deck_id), "index.json")

    def list(self, deck_id: int) -> list[dict[str, Any]]:
        try:
            with open(self._index_path(deck_id), encoding="utf-8") as f:
                items = json.load(f)
            return [dict(i, deck_id=int(deck_id)) for i in items if isinstance(i, dict)]
        except (OSError, ValueError):
            return []

    def _save(self, deck_id: int, items: list[dict[str, Any]]) -> None:
        os.makedirs(self._dir(deck_id), exist_ok=True)
        tmp = self._index_path(deck_id) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump([{k: v for k, v in i.items() if k != "deck_id"} for i in items], f, ensure_ascii=False, indent=1)
        os.replace(tmp, self._index_path(deck_id))

    def _add(self, deck_id: int, name: str, kind: str, payload: bytes, ext: str, **extra: Any) -> dict[str, Any]:
        sid = secrets.token_hex(6)
        os.makedirs(self._dir(deck_id), exist_ok=True)
        file = sid + ext
        with open(os.path.join(self._dir(deck_id), file), "wb") as f:
            f.write(payload)
        entry = {"id": sid, "name": name[:160], "kind": kind, "file": file, "size": len(payload),
                 "added": int(time.time()), **extra}
        with self._lock:
            self._save(deck_id, self.list(deck_id) + [entry])
        return dict(entry, deck_id=int(deck_id))

    def add_text(self, deck_id: int, title: str, text: str, kind: str = "text", **extra: Any) -> dict[str, Any]:
        text = (text or "").strip()
        if not text:
            raise SourceError("There's no text to add.")
        if len(text) > MAX_TEXT_CHARS:
            raise SourceError(f"{title or 'That text'} is too long ({len(text):,} characters; the limit is {MAX_TEXT_CHARS:,}).")
        title = (title or "").strip() or (text.splitlines()[0][:60] if text else "Pasted text")
        return self._add(deck_id, title, kind, text.encode("utf-8"), ".txt", chars=len(text), **extra)

    def add_file(self, deck_id: int, name: str, data: bytes) -> dict[str, Any]:
        name = os.path.basename(name or "file")
        if len(data) > MAX_FILE_BYTES:
            raise SourceError(f"{name} is too large (the limit is {MAX_FILE_BYTES // 1_000_000} MB).")
        if not data:
            raise SourceError(f"{name} is empty.")
        kind = kind_for(name)
        ext = os.path.splitext(name.lower())[1]
        if kind == "pdf":
            if not data.startswith(b"%PDF"):
                raise SourceError(f"{name} isn't a valid PDF.")
            return self._add(deck_id, name, "pdf", data, ".pdf")
        if kind == "image":
            if len(data) > MAX_IMAGE_BYTES:
                raise SourceError(f"{name} is too large for an image (the limit is 3.5 MB).")
            return self._add(deck_id, name, "image", data, ext)
        if ext in OFFICE_EXTS:
            text = office_text(name, data)
        else:
            text = decode_text(data)
            if ext in (".html", ".htm"):
                text = html_text(text)
        if not text.strip():
            raise SourceError(f"{name} has no readable text.")
        return self.add_text(deck_id, name, text, kind=kind)

    def add_url(self, deck_id: int, url: str) -> dict[str, Any]:
        """Fetch a page and keep its text (or the PDF it links to). Network:
        call off the main thread."""
        title, text = fetch_url(url.strip())
        if title == PDF_MARK:
            name = os.path.basename(url.split("?")[0]) or "page.pdf"
            return self._add(deck_id, name, "pdf", base64.b64decode(text), ".pdf", url=url)
        return self.add_text(deck_id, title, text, kind="text", url=url)

    def remove(self, deck_id: int, source_id: str) -> bool:
        with self._lock:
            items = self.list(deck_id)
            keep = [i for i in items if i.get("id") != source_id]
            if len(keep) == len(items):
                return False
            self._save(deck_id, keep)
        for i in items:
            if i.get("id") == source_id:
                try:
                    os.remove(os.path.join(self._dir(deck_id), os.path.basename(i["file"])))
                except OSError:
                    pass
        return True

    def get(self, deck_id: int, source_id: str) -> Optional[dict[str, Any]]:
        return next((i for i in self.list(deck_id) if i.get("id") == source_id), None)

    def read(self, entry: dict[str, Any]) -> bytes:
        with open(os.path.join(self._dir(entry["deck_id"]), os.path.basename(entry["file"])), "rb") as f:
            return f.read()

    def for_decks(self, deck_ids: list[int]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for did in deck_ids:
            out.extend(self.list(did))
        return out

    # -- to Claude --------------------------------------------------------

    def blocks(self, entries: list[dict[str, Any]], heading: str = "deck_sources") -> tuple[list[dict[str, Any]], list[str]]:
        """Content blocks carrying these sources, wrapped in <heading> tags,
        and the names of any left out because they didn't fit."""
        blocks: list[dict[str, Any]] = [{"type": "text", "text": f"<{heading}>"}]
        skipped: list[str] = []
        chars = binary = 0
        for e in entries:
            try:
                data = self.read(e)
            except OSError:
                skipped.append(e["name"] + " (missing)")
                continue
            label = f'Source "{e["name"]}"' + (f' ({e["url"]})' if e.get("url") else "")
            if e["kind"] in ("text", "data"):
                text = data.decode("utf-8", "replace")
                if chars + len(text) > BUDGET_TEXT_CHARS:
                    skipped.append(e["name"])
                    continue
                chars += len(text)
                kind = "data" if e["kind"] == "data" else "text"
                blocks.append({"type": "text", "text": f'<source name="{html.escape(e["name"])}" kind="{kind}">\n{text}\n</source>'})
            elif e["kind"] in ("pdf", "image"):
                if binary + len(data) > BUDGET_BINARY_BYTES:
                    skipped.append(e["name"])
                    continue
                binary += len(data)
                blocks.append({"type": "text", "text": label + ":"})
                b64 = base64.b64encode(data).decode("ascii")
                if e["kind"] == "pdf":
                    blocks.append({"type": "document", "title": e["name"][:200],
                                   "source": {"type": "base64", "media_type": "application/pdf", "data": b64}})
                else:
                    mime = IMAGE_EXTS.get(os.path.splitext(e["file"])[1].lower(), "image/png")
                    blocks.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}})
        blocks.append({"type": "text", "text": f"</{heading}>"})
        return (blocks if len(blocks) > 2 else []), skipped


def public(entry: dict[str, Any]) -> dict[str, Any]:
    """What a view needs to list a source."""
    return {k: entry.get(k) for k in ("id", "deck_id", "name", "kind", "size", "chars", "url", "added", "media")}


def related_decks(col: Any, deck_id: int) -> list[int]:
    """A deck, its parents and its subdecks: the sources a session on this
    deck can use."""
    ids = list(col.decks.deck_and_child_ids(deck_id))
    for parent in col.decks.parents(deck_id):
        ids.append(parent["id"])
    return list(dict.fromkeys(int(i) for i in ids))

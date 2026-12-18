"""A small web server so the session can be used from a phone.

Anki on the Mac stays the engine: the phone page lists decks, starts a
session and sends answers here; the tutor runs through Claude Code (or the
API) on the Mac, grades go into the Mac's collection, and Anki syncs them
to AnkiWeb. The phone just needs to reach the Mac (same Wi-Fi, or a VPN
such as Tailscale).

Every request except the page itself must carry the access token (the
`t` query parameter or an X-Token header), which is part of the link the
add-on shows. The server listens only on this computer (127.0.0.1) until
you let phones connect (phone_lan in the config, or the phone dialog's
button). POSTs must be JSON, from this server's own page or no page at all,
and a body over the limit is refused unread. This module has no Qt or aqt imports: the Anki side is a
`Backend` whose methods run their work on Anki's main thread.
"""

from __future__ import annotations

import json
import mimetypes
import os
import secrets
import socket
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Optional, Protocol
from urllib.parse import parse_qs, unquote, urlparse

from .controller import Controller

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
MAX_BODY = 64_000
MAX_UPLOAD = 45_000_000  # a source file, base64 encoded, sent to /api/make
LONG_POLL = 25.0  # seconds an events request may wait


class _TooLarge(Exception):
    pass


class Backend(Protocol):
    token: str

    def decks(self) -> dict[str, Any]: ...
    def start(self, deck_id: int) -> tuple[Optional[Controller], Optional[str]]: ...
    def controller(self, session_id: str) -> Optional[Controller]: ...
    def command(self, ctrl: Controller, name: str, arg: Any) -> Optional[str]: ...
    def media_path(self, name: str) -> Optional[str]: ...
    def make(self, name: str, args: dict[str, Any]) -> dict[str, Any]: ...
    def bridge(self, name: str, args: dict[str, Any]) -> dict[str, Any]: ...


def _read(name: str) -> bytes:
    with open(os.path.join(WEB_DIR, name), "rb") as f:
        return f.read()


def phone_page(theme: str = "") -> bytes:
    """The phone shell with the same session markup the Anki window uses,
    and the theme's colours (see theme.py)."""
    shell = _read("phone.html").decode("utf-8")
    shell = shell.replace("<!--THEME-->", f"<style>{theme}</style>" if theme and "</" not in theme else "")
    shell = shell.replace("<!--TUTOR-->", _read("tutor.html").decode("utf-8"))
    shell = shell.replace("<!--MAKE-->", _read("make.html").decode("utf-8"))
    # The page says "your Mac"; on Windows that's "your PC" (phone.js reads data-computer).
    from .osinfo import COMPUTER

    shell = shell.replace('<html lang="en">', f'<html lang="en" data-computer="{COMPUTER}">', 1)
    return shell.replace("your Mac", f"your {COMPUTER}").encode("utf-8")


STATIC = {
    "/tutor.js": "application/javascript",
    "/tutor.css": "text/css",
    "/phone.js": "application/javascript",
    "/phone.css": "text/css",
    "/make.js": "application/javascript",
    "/make.css": "text/css",
    "/icon.png": "image/png",
}


class Handler(BaseHTTPRequestHandler):
    server: "PhoneServer"
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:  # keep Anki's console quiet
        pass

    # -- helpers ---------------------------------------------------------------

    def _send(self, status: int, body: bytes, ctype: str, cache: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=300" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, data: Any, status: int = 200) -> None:
        self._send(status, json.dumps(data).encode("utf-8"), "application/json")

    def _authorised(self, query: dict[str, list[str]]) -> bool:
        given = self.headers.get("X-Token") or (query.get("t") or [""])[0]
        return bool(given) and secrets.compare_digest(given, self.server.backend.token)

    def _loopback(self) -> bool:
        host = str(self.client_address[0] or "")
        if host.startswith("::ffff:"):
            host = host[7:]
        return host == "::1" or host.startswith("127.")

    def _same_origin(self) -> bool:
        """A POST from another web page (CSRF) is refused: browsers send Origin on
        every cross-site POST, and it must name this server as the Host header does."""
        origin = self.headers.get("Origin")
        if origin is None or origin == "null":
            # not from a web page (mcp_bridge.py, curl), or from this page itself: it is
            # served with Referrer-Policy: no-referrer, so its own POSTs say "null"
            return True
        host = (self.headers.get("Host") or "").lower()
        o = urlparse(origin)
        return o.scheme in ("http", "https") and bool(host) and o.netloc.lower() == host

    def _json_request(self) -> bool:
        return (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() == "application/json"

    def _body(self, limit: int = MAX_BODY) -> dict[str, Any]:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0 or length > limit:
            # Refuse it without reading it (a huge body would sit in memory), and close
            # the connection, since the unread bytes are still on it.
            raise _TooLarge()
        if length == 0:
            return {}
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    # -- routes ----------------------------------------------------------------

    def do_GET(self) -> None:
        url = urlparse(self.path)
        query = parse_qs(url.query)
        path = url.path
        backend = self.server.backend
        try:
            if path == "/":
                theme = getattr(backend, "theme_css", None)
                self._send(200, phone_page(theme() if theme else ""), "text/html; charset=utf-8")
            elif path in STATIC:
                self._send(200, _read(path[1:]), STATIC[path], cache=True)
            elif path == "/manifest.webmanifest":
                self._json_manifest(query)
            elif not self._authorised(query):
                self._json({"error": "This link is out of date. Scan the code in Anki again."}, 403)
            elif path == "/api/decks":
                self._json(backend.decks())
            elif path == "/api/events":
                self._events(query)
            elif path.startswith("/media/"):
                self._media(unquote(path[len("/media/"):]))
            else:
                self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # keep the server up whatever one request does
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)

    def do_POST(self) -> None:
        url = urlparse(self.path)
        query = parse_qs(url.query)
        backend = self.server.backend
        try:
            if not self._same_origin():
                self.close_connection = True
                self._json({"error": "Requests from other sites are not allowed."}, 403)
                return
            if not self._json_request():
                self.close_connection = True
                self._json({"error": "Send JSON (Content-Type: application/json)."}, 415)
                return
            if not self._authorised(query):
                self.close_connection = True
                self._json({"error": "This link is out of date. Scan the code in Anki again."}, 403)
                return
            try:
                body = self._body(MAX_UPLOAD if url.path == "/api/make" else MAX_BODY)
            except _TooLarge:
                self.close_connection = True
                limit = "about 30 MB per file" if url.path == "/api/make" else "64 KB"
                self._json({"error": f"That was too large to send (the limit is {limit})."}, 413)
                return
            if url.path == "/api/make":
                if not body:
                    self._json({"error": "Nothing was sent."}, 400)
                    return
                args = body.get("args")
                self._json(backend.make(str(body.get("name") or ""), args if isinstance(args, dict) else {}))
            elif url.path == "/api/bridge":  # the claude.ai app, through mcp_bridge.py
                # The connector runs on this computer. The phone link's token
                # must not also open full read/write sync of the collection
                # (push can delete notes) to anything else on the Wi-Fi.
                if not self._loopback():
                    self._json({"error": "The link to Anki only answers this computer."}, 403)
                    return
                args = body.get("args")
                self._json(backend.bridge(str(body.get("name") or ""), args if isinstance(args, dict) else {}))
            elif url.path == "/api/start":
                try:
                    deck_id = int(body.get("deck_id"))
                except (TypeError, ValueError):
                    self._json({"error": "deck_id must be a number."}, 400)
                    return
                ctrl, error = backend.start(deck_id)
                if ctrl is None:
                    self._json({"error": error or "Could not start."}, 409)
                else:
                    self._json({"session": ctrl.id, "deck": ctrl.deck_name})
            elif url.path == "/api/cmd":
                ctrl = backend.controller(str(body.get("session") or ""))
                if ctrl is None:
                    self._json({"error": "That session has ended.", "gone": True}, 410)
                    return
                self._json({"error": backend.command(ctrl, str(body.get("name") or ""), body.get("arg"))})
            else:
                self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)

    def _events(self, query: dict[str, list[str]]) -> None:
        ctrl = self.server.backend.controller((query.get("session") or [""])[0])
        if ctrl is None:
            self._json({"events": [], "gone": True})
            return
        try:
            after = max(0, int((query.get("after") or ["0"])[0]))
        except ValueError:
            after = 0
        events = ctrl.wait_events(after, LONG_POLL)
        self._json({"events": events, "ended": ctrl.ended})

    def _media(self, name: str) -> None:
        path = self.server.backend.media_path(name)
        if not path:
            self._json({"error": "not found"}, 404)
            return
        with open(path, "rb") as f:
            data = f.read()
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if not ctype.startswith("image/"):
            self._json({"error": "not an image"}, 404)
            return
        self._send(200, data, ctype, cache=True)

    def _json_manifest(self, query: dict[str, list[str]]) -> None:
        token = (query.get("t") or [""])[0]
        start = "/?t=" + token if token else "/"
        manifest = {
            "name": "Socratic Review", "short_name": "Socratic",
            "start_url": start, "scope": "/", "display": "standalone",
            "background_color": "#1b1b1b", "theme_color": "#1b1b1b",
            "icons": [{"src": "/icon.png", "sizes": "512x512", "type": "image/png"}],
        }
        self._send(200, json.dumps(manifest).encode("utf-8"), "application/manifest+json")


class PhoneServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, backend: Backend, port: int, host: str = "127.0.0.1") -> None:
        self.backend = backend
        super().__init__((host, port), Handler)
        self.thread = threading.Thread(target=self.serve_forever, name="socratic-phone", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.shutdown()
        self.server_close()


# -- decks -----------------------------------------------------------------------


def deck_tree(col: Any) -> list[dict[str, Any]]:
    """The deck list with today's counts, as Anki's deck screen shows it."""

    def node(n: Any) -> dict[str, Any]:
        return {
            "id": n.deck_id, "name": n.name, "collapsed": bool(n.collapsed),
            "new": n.new_count, "learn": n.learn_count, "review": n.review_count,
            "children": [node(c) for c in n.children],
        }

    return [node(c) for c in col.sched.deck_due_tree().children]


# -- addresses ------------------------------------------------------------------


def lan_ip() -> str:
    """This computer's address on the local network (no packets are sent)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.254.254.254", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def local_hostname() -> str:
    """The Mac's Bonjour name (e.g. my-macbook.local), which stays the same
    when the Wi-Fi hands out a new address. Empty if unknown."""
    if sys.platform == "darwin":
        try:
            name = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True,
                                  text=True, timeout=3).stdout.strip()
            if name:
                return name + ".local"
        except (OSError, subprocess.SubprocessError):
            pass
    name = socket.gethostname()
    return name if name.endswith(".local") else ""


def links(port: int, token: str) -> list[str]:
    hosts = [h for h in (local_hostname(), lan_ip()) if h and h != "127.0.0.1"]
    return [f"http://{h}:{port}/?t={token}" for h in hosts] or [f"http://127.0.0.1:{port}/?t={token}"]

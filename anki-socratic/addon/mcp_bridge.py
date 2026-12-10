#!/usr/bin/env python3
"""Anki for the Claude desktop app: a local MCP connector.

The Claude desktop app starts this program (see the README's "Link the
claude.ai app to Anki"). It speaks MCP over stdin/stdout and passes each
tool call to the Socratic Review add-on's local server inside the running
Anki, which does the work on the open collection (bridge.py). So Anki must
be open, with Socratic Review's phone access on (it is by default).

Standard library only, Python 3.8 or later: it runs with the Mac's own
/usr/bin/python3, not Anki's Python.
"""

import json
import os
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PROTOCOL = "2025-06-18"
DEFAULT_PORT = 27701

TOOLS = [
    {"name": "list_decks", "description": "List the user's Anki decks with today's new, learning and review counts.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "next_cards", "description": "The cards Anki would show next in a deck: front, answer, elaboration, "
     "status and when each grade (1 Again, 2 Hard, 3 Good, 4 Easy) would bring the card back.",
     "inputSchema": {"type": "object", "required": ["deck_id"], "properties": {
         "deck_id": {"type": "integer"}, "limit": {"type": "integer", "minimum": 1, "maximum": 20}}}},
    {"name": "answer_card", "description": "Record a review of a card through Anki's scheduler (FSRS or SM-2), "
     "as Anki's own answer buttons do. grade: 1 Again, 2 Hard, 3 Good, 4 Easy.",
     "inputSchema": {"type": "object", "required": ["card_id", "grade"], "properties": {
         "card_id": {"type": "integer"}, "grade": {"type": "integer", "minimum": 1, "maximum": 4},
         "seconds": {"type": "number", "description": "Time spent recalling, capped at 60."}}}},
    {"name": "add_cards", "description": "Add flashcards to an Anki deck as Socratic Card notes.",
     "inputSchema": {"type": "object", "required": ["deck_id", "cards"], "properties": {
         "deck_id": {"type": "integer"},
         "cards": {"type": "array", "maxItems": 100, "items": {"type": "object", "required": ["front", "answer"],
                   "properties": {"front": {"type": "string"}, "answer": {"type": "string"},
                                  "elaboration": {"type": "string"},
                                  "spec": {"type": "string", "description": "Specification point the card tests"},
                                  "command": {"type": "string", "description": "Exam command word, e.g. Explain"},
                                  "steps": {"type": "array", "items": {"type": "string"}, "description": "Marking points"}}}}}}},
    {"name": "sync", "description": "Sync Anki with AnkiWeb now, as Anki's Sync button does.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "sync_status", "description": "How the last AnkiWeb sync went.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "pull_meta", "description": "For the app's offline copy: decks, deck presets, note types, Anki's day, "
     "review counts per day, the user's Onigiri theme, and the ids of the notes in the chosen decks.",
     "inputSchema": {"type": "object", "properties": {"decks": {"type": "array", "items": {"type": "integer"}}}}},
    {"name": "pull_notes", "description": "For the app's offline copy: notes with their cards' scheduling, a page at a time.",
     "inputSchema": {"type": "object", "properties": {
         "decks": {"type": "array", "items": {"type": "integer"}}, "since": {"type": "integer"},
         "offset": {"type": "integer"}, "limit": {"type": "integer"}}}},
    {"name": "pull_revlog", "description": "For the app's offline copy: recent review history, a page at a time.",
     "inputSchema": {"type": "object", "properties": {"days": {"type": "integer"}, "offset": {"type": "integer"}}}},
    {"name": "media", "description": "One image or sound file from Anki's media folder, for a card shown in the app.",
     "inputSchema": {"type": "object", "required": ["name"], "properties": {"name": {"type": "string"}}}},
    {"name": "onigiri_theme", "description": "The user's Onigiri colours and layout settings, so the app matches Anki.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "push", "description": "Write the app's offline work into Anki: reviews with their real times and the "
     "app's FSRS schedule, new and edited notes, card and deck changes, deletions.",
     "inputSchema": {"type": "object", "properties": {
         "lastPull": {"type": "integer"}, "decks": {"type": "array"}, "notesNew": {"type": "array"},
         "notesEdit": {"type": "array"}, "cards": {"type": "array"}, "notesDelete": {"type": "array"},
         "decksDelete": {"type": "array"}}}},
]
for _t in TOOLS:  # reads need no confirming in the Claude app; grades, new cards and syncs do
    _t["annotations"] = {"readOnlyHint": _t["name"] in ("list_decks", "next_cards", "sync_status", "pull_meta",
                                                    "pull_notes", "pull_revlog", "media", "onigiri_theme")}
NAMES = {t["name"] for t in TOOLS}


def settings():
    """The add-on's port and token: Anki keeps changed settings in meta.json."""
    cfg = {}
    for name, key in (("config.json", None), ("meta.json", "config")):
        try:
            with open(os.path.join(HERE, name), encoding="utf-8") as f:
                data = json.load(f)
            cfg.update(data.get(key, {}) if key else data)
        except (OSError, ValueError, AttributeError):
            pass
    try:
        port = int(cfg.get("phone_port") or DEFAULT_PORT)
    except (TypeError, ValueError):
        port = DEFAULT_PORT
    return port, str(cfg.get("phone_token") or ""), bool(cfg.get("phone_access", True))


def call_anki(name, args):
    port, token, enabled = settings()
    if not enabled:
        return {"error": "Socratic Review's phone access is off, and the link to Anki uses it. "
                         "Turn on phone_access in the add-on's config."}
    if not token:
        return {"error": "Open Anki once with Socratic Review installed, then try again."}
    req = urllib.request.Request(
        "http://127.0.0.1:%d/api/bridge" % port,
        data=json.dumps({"name": name, "args": args}).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Token": token}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8"))
        except ValueError:
            return {"error": "Anki answered with an error (%d)." % e.code}
    except (urllib.error.URLError, OSError):
        return {"error": "Anki isn't open, so the app can't reach your decks. Open Anki and try again."}
    except ValueError:
        return {"error": "Anki's answer couldn't be read."}


def reply(msg_id, result=None, error=None):
    out = {"jsonrpc": "2.0", "id": msg_id}
    if error is not None:
        out["error"] = error
    else:
        out["result"] = result
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()


def handle(msg):
    method, msg_id, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if msg_id is None:  # a notification (initialized, cancelled): nothing to answer
        return
    if method == "initialize":
        reply(msg_id, {"protocolVersion": params.get("protocolVersion") or PROTOCOL,
                       "capabilities": {"tools": {}},
                       "serverInfo": {"name": "anki", "title": "Anki (Socratic Review)", "version": "1.0"}})
    elif method == "ping":
        reply(msg_id, {})
    elif method == "tools/list":
        reply(msg_id, {"tools": TOOLS})
    elif method == "tools/call":
        name = params.get("name")
        if name not in NAMES:
            reply(msg_id, error={"code": -32602, "message": "Unknown tool %s" % name})
            return
        args = params.get("arguments") or {}
        result = call_anki(name, args if isinstance(args, dict) else {})
        failed = "error" in result
        reply(msg_id, {"content": [{"type": "text", "text": json.dumps(result)}],
                       "structuredContent": result, "isError": failed})
    else:
        reply(msg_id, error={"code": -32601, "message": "Method not found: %s" % method})


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            reply(None, error={"code": -32700, "message": "Parse error"})
            continue
        if isinstance(msg, dict):
            try:
                handle(msg)
            except Exception as e:  # one bad call never stops the connector
                reply(msg.get("id"), error={"code": -32603, "message": str(e)})


if __name__ == "__main__":
    main()

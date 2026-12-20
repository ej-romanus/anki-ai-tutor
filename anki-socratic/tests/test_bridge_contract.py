"""The add-on's host link against contracts/bridge.v1.json (x-osr-addon):
every tool runs on a real collection and its output must fit the contract's
schema; failures come back as {error}, never as exceptions."""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from test_engine import make_collection  # noqa: E402

from addon import bridge as B  # noqa: E402

with open(os.path.join(os.path.dirname(HERE), "contracts", "bridge.v1.json"), encoding="utf-8") as fh:
    SPEC = json.load(fh)["x-osr-addon"]

TYPES = {"object": dict, "array": list, "string": str, "boolean": bool, "null": type(None)}


def check(value, schema, at="$"):
    """The JSON Schema subset the contract uses (contracts/schema.mjs in Python)."""
    out = []
    t = schema.get("type")
    if t:
        ok = any(
            (isinstance(value, int) and not isinstance(value, bool)) if w == "integer"
            else (isinstance(value, (int, float)) and not isinstance(value, bool)) if w == "number"
            else isinstance(value, TYPES[w])
            for w in ([t] if isinstance(t, str) else t))
        if not ok:
            return [f"{at}: expected {t}, got {type(value).__name__}"]
    if "const" in schema and value != schema["const"]:
        out.append(f"{at}: expected {schema['const']!r}")
    if "enum" in schema and value not in schema["enum"]:
        out.append(f"{at}: {value!r} not in {schema['enum']}")
    if isinstance(value, str) and "pattern" in schema and not re.search(schema["pattern"], value):
        out.append(f"{at}: doesn't match {schema['pattern']}")
    if isinstance(value, dict):
        out += [f"{at}: missing {k!r}" for k in schema.get("required", []) if k not in value]
        for k, v in value.items():
            if k in schema.get("properties", {}):
                out += check(v, schema["properties"][k], f"{at}.{k}")
    if isinstance(value, list) and "items" in schema:
        for i, v in enumerate(value):
            out += check(v, schema["items"], f"{at}[{i}]")
    return out


def call(col, name, args):
    out = B.handle(col, name, args, sync=lambda: "synced", sync_note=lambda: "idle", onigiri=lambda: None)
    assert isinstance(out, dict), (name, out)
    return out


def test_every_addon_tool_fits_the_contract():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        cards = call(col, "next_cards", {"deck_id": did, "limit": 2})
        cid = cards["cards"][0]["card_id"]
        runs = {
            "list_decks": {},
            "next_cards": {"deck_id": did, "limit": 2},
            "answer_card": {"card_id": cid, "grade": 3},
            "add_cards": {"deck_id": did, "cards": [{"front": "Q?", "answer": "A."}]},
            "sync": {},
            "sync_status": {},
            "pull_meta": {},
            "pull_notes": {},
            "pull_revlog": {},
            "push": {},
            "media": {"names": []},
            "onigiri_theme": {},
        }
        assert set(runs) == set(SPEC["tools"]), "the test must cover every contract tool"
        for name, args in runs.items():
            out = call(col, name, args)
            schema = SPEC["error"] if "error" in out else SPEC["tools"][name]["response"]
            problems = check(out, schema)
            assert not problems, f"{name}: {problems} in {json.dumps(out)[:300]}"
            if name in ("list_decks", "next_cards", "answer_card", "pull_meta", "sync"):
                assert "error" not in out, f"{name} failed: {out}"


def test_mistakes_are_errors_not_exceptions():
    with tempfile.TemporaryDirectory() as tmp:
        col, _ = make_collection(tmp)
        for name, args in (("nope", {}), ("next_cards", {"deck_id": "x"}), ("answer_card", {"card_id": 1, "grade": 9}),
                           ("pull_notes", {"decks": "x"}), ("push", {"cards": "x"})):
            out = call(col, name, args)
            if "error" in out:
                assert not check(out, SPEC["error"]), (name, out)

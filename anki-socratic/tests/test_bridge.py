"""The claude.ai app's link to Anki: bridge.py on a real collection, and the
mcp_bridge.py connector talking MCP to the add-on's real local server."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from test_engine import make_collection  # noqa: E402

from addon import bridge as B  # noqa: E402
from addon.phone import PhoneServer  # noqa: E402

ADDON = os.path.join(os.path.dirname(HERE), "addon")


def test_bridge_reviews_and_adds_through_anki():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        decks = B.handle(col, "list_decks", {}, sync=lambda: "")["decks"]
        enzymes = next(d for d in decks if d["deck_id"] == did)
        assert enzymes["name"].endswith("::Enzymes") and enzymes["new"] == 6
        assert decks.index(enzymes) > 0  # the parent deck comes first

        out = B.handle(col, "next_cards", {"deck_id": did, "limit": 3}, sync=lambda: "")
        assert len(out["cards"]) == 3 and out["counts"]["new"] == 6
        first = out["cards"][0]
        assert first["status"] == "new" and first["front"] == "What is the role of the active site?"
        assert "substrate" in first["answer"] and "<b>" not in first["answer"]
        assert set(first["next"]) == {"1", "2", "3", "4"}

        # a grade goes through the scheduler and is logged like a review in Anki
        done = B.handle(col, "answer_card", {"card_id": first["card_id"], "grade": 3, "seconds": 400}, sync=lambda: "")
        assert done["ok"] and done["next_review"]
        assert col.db.scalar("select count() from revlog where cid=?", first["card_id"]) == 1
        assert col.db.scalar("select time from revlog where cid=?", first["card_id"]) == B.MAX_TIME_MS
        # out of queue order is fine too (the app may hold a card a while)
        third = out["cards"][2]
        assert B.handle(col, "answer_card", {"card_id": third["card_id"], "grade": 1}, sync=lambda: "")["ok"]

        added = B.handle(col, "add_cards", {"deck_id": did, "cards": [
            {"front": "Why do enzymes lower activation energy?", "answer": "They stabilise the transition state.",
             "elaboration": "Induced fit strains substrate bonds."}, {"front": "", "answer": "dropped"}]}, sync=lambda: "")
        assert added == {"added": 1, "deck": col.decks.name(did), "skipped": 1}
        new = col.find_notes("tag:socratic::claude-app")
        assert len(new) == 1 and col.get_note(new[0])["Elaboration"] == "Induced fit strains substrate bonds."
        made = next(c for c in B.handle(col, "next_cards", {"deck_id": did, "limit": 20}, sync=lambda: "")["cards"]
                    if c["front"].startswith("Why do enzymes"))
        assert made["answer"] == "They stabilise the transition state." and made["elaboration"]

        # mistakes come back as messages, never exceptions
        for name, args in (("next_cards", {"deck_id": 999}), ("next_cards", {"deck_id": "x"}),
                           ("answer_card", {"card_id": first["card_id"], "grade": 7}),
                           ("answer_card", {"card_id": 123, "grade": 3}), ("add_cards", {"deck_id": did, "cards": []}),
                           ("nope", {})):
            assert "error" in B.handle(col, name, args, sync=lambda: ""), name
        assert B.handle(col, "sync", {}, sync=lambda: "Sending to AnkiWeb…") == {"status": "Sending to AnkiWeb…"}
        assert B.handle(None, "list_decks", {}, sync=lambda: "")["error"] == "Anki has no profile open."
        col.close()


def test_connector_speaks_mcp_to_the_addon():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)

        class Backend:
            token = "bridge-token-123456"

            def bridge(self, name, args):
                return B.handle(col, name, args, sync=lambda: "Sent to AnkiWeb at 10:00.")

        server = PhoneServer(Backend(), 0, host="127.0.0.1")
        server.start()
        try:
            # the connector reads the port and token where Anki keeps the add-on's config
            folder = os.path.join(tmp, "socratic_review")
            os.makedirs(folder)
            shutil.copy(os.path.join(ADDON, "mcp_bridge.py"), folder)
            shutil.copy(os.path.join(ADDON, "config.json"), folder)
            with open(os.path.join(folder, "meta.json"), "w") as f:
                json.dump({"config": {"phone_token": Backend.token, "phone_port": server.server_address[1]}}, f)
            msgs = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
                {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "list_decks", "arguments": {}}},
                {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "next_cards", "arguments": {"deck_id": did}}},
                {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "sync", "arguments": {}}},
                {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "next_cards", "arguments": {"deck_id": 1}}},
                {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "rm", "arguments": {}}},
                {"jsonrpc": "2.0", "id": 8, "method": "bogus"},
            ]
            run = subprocess.run([sys.executable, "-I", os.path.join(folder, "mcp_bridge.py")], timeout=30,
                                 input="".join(json.dumps(m) + "\n" for m in msgs), capture_output=True, text=True)
            out = {r["id"]: r for r in map(json.loads, run.stdout.splitlines())}
            assert sorted(out) == [1, 2, 3, 4, 5, 6, 7, 8], run.stderr  # no answer to the notification
            assert out[1]["result"]["serverInfo"]["name"] == "anki"
            assert [t["name"] for t in out[2]["result"]["tools"]] == [
                "list_decks", "next_cards", "answer_card", "add_cards", "sync", "sync_status",
                "pull_meta", "pull_notes", "pull_revlog", "media", "onigiri_theme", "push"]
            assert any(d["deck_id"] == did for d in out[3]["result"]["structuredContent"]["decks"])
            card = out[4]["result"]["structuredContent"]["cards"][0]
            assert card["front"] == "What is the role of the active site?"
            assert json.loads(out[4]["result"]["content"][0]["text"]) == out[4]["result"]["structuredContent"]
            assert out[5]["result"]["structuredContent"] == {"status": "Sent to AnkiWeb at 10:00."}
            assert out[6]["result"]["isError"] is False  # deck 1 (Default) exists, just empty
            assert out[7]["error"]["code"] == -32602 and out[8]["error"]["code"] == -32601

            # Anki closed: a clear message rather than a crash
            server.stop()
            run = subprocess.run([sys.executable, "-I", os.path.join(folder, "mcp_bridge.py")], timeout=60,
                                 input=json.dumps(msgs[3]) + "\n", capture_output=True, text=True)
            res = json.loads(run.stdout)["result"]
            assert res["isError"] and "Anki isn't open" in res["structuredContent"]["error"]
        finally:
            server.stop()
            col.close()


def test_sync_link_only_answers_this_computer():
    """The phone link's token reaches the tutor from the Wi-Fi, but the
    claude.ai app's full sync (pull and push, which can delete notes) only
    answers mcp_bridge.py on the same computer."""
    from addon.phone import Handler

    def loopback(host):
        h = Handler.__new__(Handler)
        h.client_address = (host, 50000)
        return h._loopback()

    assert loopback("127.0.0.1") and loopback("::1") and loopback("::ffff:127.0.0.1")
    assert not loopback("192.168.1.20") and not loopback("100.64.0.7") and not loopback("::ffff:10.0.0.2")


def test_phone_server_refuses_cross_site_and_oversized_posts():
    """Only this computer by default; POSTs must be JSON and not from another site's
    page; a body over the limit is refused without being read."""
    import http.client

    import addon.phone as P

    class Backend:
        token = "phone-token-1234567890"

        def controller(self, session_id):
            return None

    server = PhoneServer(Backend(), 0)
    assert server.server_address[0] == "127.0.0.1"  # not the Wi-Fi until phones are let in
    server.start()
    port = server.server_address[1]

    def post(body, headers):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            c.request("POST", "/api/cmd", body=body, headers=dict({"X-Token": Backend.token}, **headers))
            r = c.getresponse()
            return r.status, json.loads(r.read() or b"{}")
        finally:
            c.close()

    try:
        js = {"Content-Type": "application/json"}
        assert post(b'{"session": "x"}', js)[0] == 410  # reaches the route
        assert post(b'{"session": "x"}', dict(js, Origin=f"http://127.0.0.1:{port}"))[0] == 410
        assert post(b'{"session": "x"}', dict(js, Origin="null"))[0] == 410  # the page itself (no-referrer)
        assert post(b'{"session": "x"}', dict(js, Origin="https://evil.example"))[0] == 403
        assert post(b"session=x", {"Content-Type": "application/x-www-form-urlencoded"})[0] == 415
        # declared too large: refused at once, nothing read
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.putrequest("POST", "/api/cmd")
        c.putheader("X-Token", Backend.token)
        c.putheader("Content-Type", "application/json")
        c.putheader("Content-Length", str(P.MAX_BODY + 1))
        c.endheaders()
        r = c.getresponse()
        assert r.status == 413
        c.close()
    finally:
        server.stop()


def test_source_links_never_reach_this_computer_or_the_home_network():
    import http.server
    import threading

    from addon import sources as S

    for ip in ("127.0.0.1", "10.1.2.3", "192.168.0.10", "172.16.4.4", "169.254.169.254", "100.64.0.7",
               "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1"):
        assert S.blocked_address(ip), ip
    for ip in ("8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"):
        assert not S.blocked_address(ip), ip

    srv = http.server.HTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        for url in (f"http://127.0.0.1:{srv.server_address[1]}/", f"http://localhost:{srv.server_address[1]}/"):
            try:
                S.fetch_url(url, timeout=5)
            except S.SourceError as e:
                assert "private network" in str(e)
            else:
                raise AssertionError("fetched " + url)
    finally:
        srv.shutdown()

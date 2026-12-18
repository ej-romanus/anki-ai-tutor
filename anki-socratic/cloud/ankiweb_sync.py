"""Sync the Socratic Review app with AnkiWeb from a cloud session, no Mac needed.

1. Downloads your collection from AnkiWeb with Anki's own sync code (a
   fresh copy each time a container starts; later runs sync it normally).
2. Runs the app headless on a snapshot of its collection (cloud/run_app.js),
   and lets the app's own sync talk to this add-on's bridge on that copy:
   your reviews, new and edited notes and deck changes go in, and what
   changed in Anki comes back.
3. Syncs the copy up to AnkiWeb.
4. Only then writes the changes for the app as inbox documents (OUT/x-*.json),
   which Claude puts in the app's storage; the app applies them when it opens.

AnkiWeb login comes from the ANKIWEB_USER and ANKIWEB_PASS environment
variables, set by you in the cloud environment's settings. Nothing here
prints, logs or stores them.

    python ankiweb_sync.py --snapshot SNAP.txt [--out DIR] [--push-only]
                           [--no-upload] [--allow-full-upload]

Exit codes: 0 done, 1 failed (nothing for the app), 2 bad setup,
3 the app hasn't applied the last inbox yet, 4 AnkiWeb wants a full upload.
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
sys.path.insert(0, REPO)

from anki.collection import Collection  # noqa: E402
from anki.sync_pb2 import SyncCollectionResponse  # noqa: E402

from addon import bridge as B  # noqa: E402

REQ = SyncCollectionResponse.ChangesRequired


def say(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def login(col: Collection, endpoint: str | None):
    user, pw = os.environ.get("ANKIWEB_USER", ""), os.environ.get("ANKIWEB_PASS", "")
    if not user or not pw:
        say("ANKIWEB_USER and ANKIWEB_PASS aren't set. Add them in the cloud environment's settings, then start a new session.")
        sys.exit(2)
    try:
        return col.sync_login(user, pw, endpoint)
    except Exception as e:  # the message never holds the password
        say(f"AnkiWeb login failed: {e}")
        sys.exit(1)


def sync(col: Collection, auth, what: str):
    try:
        out = col.sync_collection(auth, False)
    except Exception as e:
        say(f"AnkiWeb {what} failed: {e}")
        if "proxy" in str(e).lower() or "403" in str(e):
            say("The network may not allow the AnkiWeb host it was sent to. Its name is in the error; ask to allow that host.")
        sys.exit(1)
    if out.new_endpoint:
        auth.endpoint = out.new_endpoint
    if out.server_message:
        say(f"AnkiWeb says: {out.server_message}")
    return out


def download(col: Collection, auth, out) -> None:
    col.close_for_full_sync()
    col.full_upload_or_download(auth=auth, server_usn=out.server_media_usn, upload=False)
    col.reopen(after_full_sync=True)


MAX_BRIDGE_BODY = 64 * 1024 * 1024  # one push from the app, pasted images included


def serve_bridge(col: Collection, pushed_media: list[str], token: str):
    """The add-on's bridge on the local copy, for the headless app only. Every request
    must carry the run's one-time token (X-OSR-Token) and name 127.0.0.1 as its host,
    so no other program or web page on this machine can read or change the collection."""
    lock = threading.Lock()

    class H(BaseHTTPRequestHandler):
        def _cors(self):
            # the headless app runs on another local port
            origin = self.headers.get("Origin") or ""
            if origin.startswith("http://127.0.0.1:"):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")

        def _deny(self, code: int, msg: str):
            data = json.dumps({"error": msg}).encode()
            self.send_response(code)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.send_header("connection", "close")
            self._cors()
            self.end_headers()
            self.wfile.write(data)
            self.close_connection = True

        def _local_host(self) -> bool:
            return (self.headers.get("Host") or "") == f"127.0.0.1:{self.server.server_address[1]}"

        def do_OPTIONS(self):
            if not self._local_host():
                return self._deny(421, "Unknown host name.")
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Headers", "content-type, x-osr-token")
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.end_headers()

        def do_POST(self):
            if not self._local_host():
                return self._deny(421, "Unknown host name.")
            given = self.headers.get("X-OSR-Token") or ""
            if not token or not hmac.compare_digest(given.encode(), token.encode()):
                return self._deny(401, "Not allowed.")
            try:
                length = int(self.headers.get("content-length") or 0)
            except ValueError:
                length = -1
            if length < 0 or length > MAX_BRIDGE_BODY:
                return self._deny(413, "Request too large.")
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                return self._deny(400, "Invalid JSON.")
            if not isinstance(body, dict):
                return self._deny(400, "Invalid JSON.")
            with lock:
                out = B.handle(col, body.get("tool", ""), body.get("input") or {},
                               sync=lambda: "The cloud runner syncs with AnkiWeb after this.", onigiri=lambda: None)
            if body.get("tool") == "push" and isinstance(out, dict):
                pushed_media.extend((out.get("media") or {}).values())
            data = json.dumps(out).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self._cors()
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", required=True, help="db_list as_file output of the app's collection")
    ap.add_argument("--out", default=os.path.join(HERE, "out"), help="where the inbox documents go")
    ap.add_argument("--work", default=os.path.expanduser("~/.cache/socratic-cloud"), help="the local copy of the collection")
    ap.add_argument("--app", default=os.path.join(REPO, "claude-app"))
    ap.add_argument("--user", default="runner", help="the app's user id (only labels the snapshot)")
    ap.add_argument("--endpoint", default=os.environ.get("ANKIWEB_ENDPOINT") or None, help="a sync server other than AnkiWeb (tests)")
    ap.add_argument("--push-only", action="store_true", help="send the app's work to AnkiWeb; bring nothing back but the bookkeeping")
    ap.add_argument("--no-upload", action="store_true", help="dry run: change the local copy only, write no inbox")
    ap.add_argument("--inbox-limit", type=int, default=150000, help="above this many characters, write a backup to restore instead of an inbox")
    ap.add_argument("--allow-full-upload", action="store_true", help="if AnkiWeb asks for a full upload, do it (ask the person first)")
    a = ap.parse_args()

    os.makedirs(a.work, exist_ok=True)
    col = Collection(os.path.join(a.work, "collection.anki2"))
    try:
        auth = login(col, a.endpoint)
        out = sync(col, auth, "download")
        if out.required in (REQ.FULL_DOWNLOAD, REQ.FULL_SYNC):
            # the local copy is only a cache of AnkiWeb: AnkiWeb wins
            say("Downloading the collection from AnkiWeb…")
            download(col, auth, out)
        elif out.required == REQ.FULL_UPLOAD:
            say("AnkiWeb has no collection to download; nothing was changed.")
            return 1
        say(f"Collection: {col.note_count()} notes, {col.card_count()} cards.")

        pushed_media: list[str] = []
        bridge_token = secrets.token_urlsafe(32)
        srv = serve_bridge(col, pushed_media, bridge_token)
        stage = tempfile.mkdtemp(prefix="inbox-")
        cmd = ["node", os.path.join(HERE, "run_app.js"), "--app", a.app, "--snapshot", a.snapshot,
               "--bridge", f"http://127.0.0.1:{srv.server_address[1]}/", "--out", stage, "--user", a.user]
        cmd += ["--inbox-limit", str(a.inbox_limit)]
        if a.push_only:
            cmd.append("--push-only")
        # the token goes to the app run through its environment, never its command line
        run = subprocess.run(cmd, capture_output=True, text=True, env=dict(os.environ, OSR_CLOUD_BRIDGE_TOKEN=bridge_token))
        srv.shutdown()
        lines = [x for x in run.stdout.splitlines() if x.strip()]
        try:
            res = json.loads(lines[-1])
        except Exception:
            say("The app run failed:\n" + run.stderr[-2000:])
            return 1
        if run.returncode == 3:
            say("The app hasn't opened since the last sync, so its inbox is still waiting. Open the app once, then run this again.")
            print(json.dumps(res))
            return 3
        if not res.get("ok"):
            say("The app's sync failed; AnkiWeb was not changed.")
            print(json.dumps(res))
            return 1

        if a.no_upload:
            shutil.rmtree(stage, ignore_errors=True)
            res.pop("files", None)
            res.pop("backup", None)
            res["uploaded"] = False
            print(json.dumps(res))
            return 0

        up = sync(col, auth, "upload")
        if up.required in (REQ.FULL_SYNC, REQ.FULL_UPLOAD):
            if not a.allow_full_upload:
                shutil.rmtree(stage, ignore_errors=True)
                say("AnkiWeb asks for a full upload (a note type's fields or cards changed). Nothing was uploaded and the app keeps its changes. "
                    "Run again with --allow-full-upload once the person agrees: their other devices then download the collection from AnkiWeb.")
                return 4
            col.close_for_full_sync()
            col.full_upload_or_download(auth=auth, server_usn=up.server_media_usn, upload=True)
            col.reopen(after_full_sync=True)
        if pushed_media:
            say(f"Sending {len(pushed_media)} picture(s) to AnkiWeb (a first media sync also downloads your media)…")
            try:
                col.sync_media(auth)
            except Exception as e:
                say(f"Media sync failed: {e}. The pictures are in the next run's copy only.")
                res["mediaFailed"] = len(pushed_media)

        # AnkiWeb has it all: now the app may mark its work as synced
        os.makedirs(a.out, exist_ok=True)
        for f in os.listdir(a.out):
            if f.startswith("x-") and f.endswith(".json"):
                os.remove(os.path.join(a.out, f))
        files = []
        for f in res.get("files") or []:
            dst = os.path.join(a.out, os.path.basename(f))
            shutil.move(f, dst)
            files.append(dst)
        if res.get("backup"):
            dst = os.path.join(a.out, os.path.basename(res["backup"]))
            shutil.move(res["backup"], dst)
            res["backup"] = dst
        shutil.rmtree(stage, ignore_errors=True)
        res["files"] = files
        res["uploaded"] = True
        print(json.dumps(res))
        return 0
    finally:
        col.close()


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Headless AnkiWeb sync worker for Socratic Bridge (Cloud VM or local computer).

Runs Anki's official Python `anki` package with no GUI window:
  - Keeps a local copy of your collection in ~/.socratic-bridge/anki-col/collection.anki2
  - Stores only AnkiWeb's sync key (hkey + endpoint, chmod 0600) — never your password
  - Accepts lossless reviews, edits, notes, decks, presets, note types, deletions and media
    from Socratic Review (via addon/sync.py) and syncs with AnkiWeb using Anki's own code.

Usage:
  python3 anki-headless.py login [--endpoint URL] [--no-sync]
  python3 anki-headless.py status
  python3 anki-headless.py sync [--media] [--allow-full-upload] [--allow-full-download]
  python3 anki-headless.py logout [--clear-collection]
  python3 anki-headless.py worker          # stdio JSON-RPC daemon spawned by socratic-bridge.mjs
"""
from __future__ import annotations

import argparse
import getpass
import importlib
import json
import urllib.parse
import os
import shutil
import signal
import sys
import tempfile
import time
from typing import Any

HERE = os.path.dirname(os.path.abspath(__file__))

# Allow running with macOS Anki.app bundled app_packages if set via OSR_ANKI_PYTHONPATH
extra_py = os.environ.get("OSR_ANKI_PYTHONPATH", "")
if extra_py:
    for p in extra_py.split(os.pathsep):
        if p and p not in sys.path:
            sys.path.insert(0, p)

STATE_DIR = os.environ.get("OSR_STATE_DIR") or os.path.expanduser("~/.socratic-bridge")
COL_DIR = os.environ.get("OSR_ANKI_DIR") or os.path.join(STATE_DIR, "anki-col")
COL_PATH = os.path.join(COL_DIR, "collection.anki2")
AUTH_PATH = os.path.join(STATE_DIR, "ankiweb-auth.json")
META_PATH = os.path.join(STATE_DIR, "ankiweb-meta.json")


def _load_sync_module():
    """Load Socratic Review's lossless sync module (bundled anki_addon or repo addon)."""
    bundled = os.path.join(HERE, "anki_addon")
    if os.path.isfile(os.path.join(bundled, "sync.py")):
        if HERE not in sys.path:
            sys.path.insert(0, HERE)
        return importlib.import_module("anki_addon.sync")
    repo_root = os.path.abspath(os.path.join(HERE, "..", ".."))
    if os.path.isfile(os.path.join(repo_root, "addon", "sync.py")):
        if repo_root not in sys.path:
            sys.path.insert(0, repo_root)
        return importlib.import_module("addon.sync")
    raise RuntimeError(
        "Could not locate Socratic Review's sync.py (expected anki_addon/sync.py next to anki-headless.py)."
    )


def _import_anki():
    try:
        from anki.collection import Collection  # type: ignore
        from anki.sync_pb2 import SyncAuth, SyncCollectionResponse  # type: ignore
        import anki  # type: ignore
        ver = getattr(anki, "__version__", "") or getattr(anki, "version", "") or "installed"
        return Collection, SyncAuth, SyncCollectionResponse, str(ver)
    except Exception as e:
        raise RuntimeError(
            "Anki Python package is not installed. Run: pip install anki (" + str(e) + ")"
        ) from e


def _atomic_write_json(path: str, data: dict[str, Any], secret: bool = False) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-")
    try:
        if secret and os.name != "nt":
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
        os.replace(tmp, path)
        if secret and os.name != "nt":
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read_json(path: str) -> dict[str, Any]:
    try:
        with open(path, "r", encoding="utf-8") as f:
            v = json.load(f)
            return v if isinstance(v, dict) else {}
    except Exception:
        return {}


def _load_auth_record() -> dict[str, Any]:
    rec = _read_json(AUTH_PATH)
    if rec.get("hkey"):
        return rec
    return {}


def _save_auth_record(user: str, hkey: str, endpoint: str) -> None:
    _atomic_write_json(
        AUTH_PATH,
        {
            "user": user,
            "hkey": hkey,
            "endpoint": endpoint or "",
            "savedAt": int(time.time() * 1000),
        },
        secret=True,
    )


def _update_meta(**fields: Any) -> dict[str, Any]:
    meta = _read_json(META_PATH)
    meta.update(fields)
    _atomic_write_json(META_PATH, meta, secret=False)
    return meta


def _build_sync_auth(SyncAuth, rec: dict[str, Any]):
    ep = os.environ.get("ANKIWEB_ENDPOINT") or rec.get("endpoint") or ""
    # AnkiWeb's own sign-in returns no endpoint. An empty endpoint must be left unset:
    # Anki treats a set-but-empty one as a custom server and fails with
    # "Invalid sync server specified".
    auth = SyncAuth(hkey=str(rec["hkey"]))
    if ep:
        auth.endpoint = str(ep)
    return auth


def _login_endpoint(user: str, explicit: str = "") -> str | None:
    """The sync server to sign in to: one given now, ANKIWEB_ENDPOINT, or the one saved last
    time when it is a self-hosted server or the same account. AnkiWeb moves each account to
    its own server (new_endpoint) and that address belongs to that account, so another
    account signing in starts from AnkiWeb's default."""
    if explicit or os.environ.get("ANKIWEB_ENDPOINT"):
        return explicit or os.environ.get("ANKIWEB_ENDPOINT")
    rec = _load_auth_record()
    saved = str(rec.get("endpoint") or "")
    if not saved:
        return None
    same_user = str(rec.get("user") or "").strip().lower() == (user or "").strip().lower()
    host = (urllib.parse.urlparse(saved).hostname or "").lower()
    ankiweb = host == "ankiweb.net" or host.endswith(".ankiweb.net")
    return saved if (same_user or not ankiweb) else None


def _persist_endpoint_if_changed(rec: dict[str, Any], new_endpoint: str) -> None:
    if new_endpoint and new_endpoint != rec.get("endpoint"):
        rec["endpoint"] = new_endpoint
        _save_auth_record(str(rec.get("user") or ""), str(rec["hkey"]), new_endpoint)


class HeadlessAnkiEngine:
    def __init__(self) -> None:
        self.Collection, self.SyncAuth, self.SyncCollectionResponse, self.anki_version = _import_anki()
        self.app_sync = _load_sync_module()
        self.REQ = self.SyncCollectionResponse.ChangesRequired
        self.col = None
        # Images the app pushed that AnkiWeb hasn't had yet. Kept on disk, so a restart of the
        # worker (or the bridge) before the next sync doesn't forget to send them.
        self._pending_media = bool(_read_json(META_PATH).get("pendingMediaUpload"))
        self._media_synced_once = False

    @property
    def pending_media_upload(self) -> bool:
        return self._pending_media

    @pending_media_upload.setter
    def pending_media_upload(self, value: bool) -> None:
        value = bool(value)
        if value != self._pending_media:
            self._pending_media = value
            _update_meta(pendingMediaUpload=value)

    def ensure_open(self):
        if self.col is None:
            os.makedirs(COL_DIR, exist_ok=True)
            self.col = self.Collection(COL_PATH)
        return self.col

    def close(self) -> None:
        if self.col is not None:
            try:
                self.col.close()
            except Exception:
                pass
            self.col = None

    def status(self) -> dict[str, Any]:
        rec = _load_auth_record()
        meta = _read_json(META_PATH)
        notes = meta.get("notes")
        cards = meta.get("cards")
        if self.col is not None:
            try:
                notes = self.col.note_count()
                cards = self.col.card_count()
            except Exception:
                pass
        elif os.path.isfile(COL_PATH) and notes is None:
            try:
                col = self.ensure_open()
                notes = col.note_count()
                cards = col.card_count()
                _update_meta(notes=notes, cards=cards)
            except Exception:
                pass
        return {
            "ok": True,
            "available": True,
            "ankiVersion": self.anki_version,
            "loggedIn": bool(rec.get("hkey")),
            "user": rec.get("user") or "",
            "endpoint": os.environ.get("ANKIWEB_ENDPOINT") or rec.get("endpoint") or "https://sync.ankiweb.net/",
            "notes": notes if notes is not None else 0,
            "cards": cards if cards is not None else 0,
            "lastSyncAt": meta.get("lastSyncAt") or 0,
            "lastError": meta.get("lastError") or "",
        }

    def _require_auth(self):
        rec = _load_auth_record()
        if not rec.get("hkey"):
            raise RuntimeError(
                "AnkiWeb is not signed in on this bridge yet. "
                "Run on your VM: python3 ~/socratic-bridge/anki-headless.py login"
            )
        return rec, _build_sync_auth(self.SyncAuth, rec)

    def _run_ankiweb_sync(self, direction: str, allow_full_download: bool = False,
                          allow_full_upload: bool = False, sync_media: bool = False) -> dict[str, Any]:
        col = self.ensure_open()
        rec, auth = self._require_auth()
        try:
            out = col.sync_collection(auth, False)
        except Exception as e:
            msg = str(e)
            _update_meta(lastError=msg)
            raise RuntimeError("AnkiWeb sync failed: " + msg) from e

        if out.new_endpoint:
            auth.endpoint = out.new_endpoint
            _persist_endpoint_if_changed(rec, out.new_endpoint)

        req = out.required
        action_taken = "incremental"
        if req == self.REQ.NO_CHANGES:
            action_taken = "no_changes"
        elif req == self.REQ.NORMAL_SYNC:
            action_taken = "normal"
        elif req in (self.REQ.FULL_DOWNLOAD, self.REQ.FULL_SYNC) and direction == "down":
            # On sync_down, a fresh empty VM cache (or explicit allow_full_download) downloads from AnkiWeb.
            if req == self.REQ.FULL_DOWNLOAD or allow_full_download or col.note_count() == 0:
                col.close_for_full_sync()
                col.full_upload_or_download(auth=auth, server_usn=out.server_media_usn, upload=False)
                col.reopen(after_full_sync=True)
                action_taken = "full_download"
            else:
                return {
                    "ok": False,
                    "fullSyncRequired": "download",
                    "error": (
                        "AnkiWeb requires a full sync (a note type's fields or templates changed on another device). "
                        "Confirm full download from AnkiWeb to update the bridge's copy."
                    ),
                }
        elif req == self.REQ.FULL_UPLOAD and direction == "down":
            # AnkiWeb is empty (brand-new account): keep local collection so push/upload can populate it if confirmed.
            action_taken = "server_empty"
        elif req in (self.REQ.FULL_UPLOAD, self.REQ.FULL_SYNC) and direction == "up":
            if not allow_full_upload:
                return {
                    "ok": False,
                    "fullSyncRequired": "upload",
                    "error": (
                        "AnkiWeb asks for a full upload (a note type's fields or templates changed). "
                        "Nothing was uploaded yet — confirm full upload to send your collection to AnkiWeb."
                    ),
                }
            col.close_for_full_sync()
            col.full_upload_or_download(auth=auth, server_usn=out.server_media_usn, upload=True)
            col.reopen(after_full_sync=True)
            action_taken = "full_upload"
        elif req == self.REQ.FULL_DOWNLOAD and direction == "up":
            if not allow_full_download:
                return {
                    "ok": False,
                    "fullSyncRequired": "download",
                    "error": (
                        "AnkiWeb asks for a full download from the server. "
                        "Confirm full download to replace the bridge's local copy with AnkiWeb."
                    ),
                }
            col.close_for_full_sync()
            col.full_upload_or_download(auth=auth, server_usn=out.server_media_usn, upload=False)
            col.reopen(after_full_sync=True)
            action_taken = "full_download"

        media_synced = False
        media_error = ""
        want_media = bool(sync_media or (direction == "up" and self.pending_media_upload))
        if want_media:
            try:
                col.sync_media(auth)
                media_synced = True
                self.pending_media_upload = False
                self._media_synced_once = True
            except Exception as e:
                media_error = str(e)

        now_ms = int(time.time() * 1000)
        notes = col.note_count()
        cards = col.card_count()
        _update_meta(lastSyncAt=now_ms, lastError=media_error, notes=notes, cards=cards)

        status_msg = "Synced with AnkiWeb"
        if action_taken == "full_download":
            status_msg = "Downloaded collection from AnkiWeb"
        elif action_taken == "full_upload":
            status_msg = "Uploaded collection to AnkiWeb"
        elif action_taken == "server_empty":
            status_msg = "AnkiWeb has no collection yet"
        if media_synced:
            status_msg += " (media synced)"
        elif media_error:
            status_msg += " (media sync warning: " + media_error + ")"

        return {
            "ok": True,
            "status": status_msg,
            "action": action_taken,
            "serverMessage": out.server_message or "",
            "mediaSynced": media_synced,
            "mediaError": media_error,
            "notes": notes,
            "cards": cards,
            "lastSyncAt": now_ms,
        }

    def login(self, user: str, password: str) -> dict[str, Any]:
        """Sign in from the app (Settings > Sync). The password goes to AnkiWeb and is
        dropped; only AnkiWeb's sync key is saved, as with `anki-headless.py login`."""
        user = (user or "").strip()
        if not user or not password:
            return {"ok": False, "error": "Type your AnkiWeb email and password."}
        # a self-hosted sync server set up before (env or the last sign-in) keeps being used
        endpoint = _login_endpoint(user)
        col = self.ensure_open()
        try:
            auth = col.sync_login(user, password, endpoint)
        except Exception as e:  # Anki's message never holds the password
            return {"ok": False, "error": f"AnkiWeb didn't accept that sign-in: {e}"}
        finally:
            password = ""
        old_user = (_load_auth_record().get("user") or "").strip().lower()
        if old_user and old_user != user.lower():
            # another account: the copy here belongs to the old one, start again from AnkiWeb
            self.close()
            shutil.rmtree(COL_DIR, ignore_errors=True)
            _update_meta(notes=0, cards=0, lastSyncAt=0)
            self.pending_media_upload = False
        _save_auth_record(user, auth.hkey, auth.endpoint or endpoint or "")
        _update_meta(lastError="")
        return {"ok": True, "loggedIn": True, "user": user}

    def logout(self) -> dict[str, Any]:
        if os.path.exists(AUTH_PATH):
            os.unlink(AUTH_PATH)
        _update_meta(lastError="")
        return {"ok": True, "loggedIn": False}

    def handle_call(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        args = args if isinstance(args, dict) else {}
        if tool == "status":
            return self.status()
        if tool == "login":
            return self.login(str(args.get("user") or ""), str(args.get("pass") or ""))
        if tool == "logout":
            return self.logout()
        if tool == "sync_down":
            return self._run_ankiweb_sync(
                "down",
                allow_full_download=bool(args.get("allowFullDownload")),
                sync_media=bool(args.get("media")),
            )
        if tool == "sync":
            return self._run_ankiweb_sync(
                "up",
                allow_full_upload=bool(args.get("allowFullUpload")),
                allow_full_download=bool(args.get("allowFullDownload")),
                sync_media=bool(args.get("media")),
            )
        if tool == "sync_media":
            col = self.ensure_open()
            rec, auth = self._require_auth()
            col.sync_media(auth)
            self.pending_media_upload = False
            self._media_synced_once = True
            return {"ok": True, "status": "Synced media with AnkiWeb"}

        col = self.ensure_open()
        try:
            if tool == "pull_meta":
                return self.app_sync.pull_meta(col, args)
            if tool == "pull_notes":
                return self.app_sync.pull_notes(col, args)
            if tool == "pull_revlog":
                return self.app_sync.pull_revlog(col, args)
            if tool == "push":
                out = self.app_sync.push(col, args)
                if isinstance(out, dict) and out.get("media"):
                    self.pending_media_upload = True
                _update_meta(notes=col.note_count(), cards=col.card_count())
                return out
            if tool == "media":
                out = self.app_sync.media(col, args)
                # If a card image hasn't been downloaded to this VM yet, pull media once from AnkiWeb and retry.
                if (
                    isinstance(out, dict)
                    # addon/sync.py media() answers {"missing": True} for a file not on disk
                    and (out.get("missing") or out.get("error"))
                    and not self._media_synced_once
                    and _load_auth_record().get("hkey")
                    and args.get("fetchIfMissing", True)
                ):
                    try:
                        _, auth = self._require_auth()
                        col.sync_media(auth)
                        self._media_synced_once = True
                        out = self.app_sync.media(col, args)
                    except Exception:
                        pass
                return out
            return {"error": f"Unknown headless Anki tool: {tool}"}
        except self.app_sync.SyncError as e:
            return {"error": str(e)}


def cmd_login(args: argparse.Namespace) -> int:
    Collection, SyncAuth, SyncCollectionResponse, ver = _import_anki()
    user = args.user or os.environ.get("ANKIWEB_USER") or input("AnkiWeb email: ").strip()
    pw = os.environ.get("ANKIWEB_PASS") or getpass.getpass("AnkiWeb password (never saved to disk): ")
    if not user or not pw:
        print("AnkiWeb email and password are required.", file=sys.stderr)
        return 2
    endpoint = _login_endpoint(user, args.endpoint or "")
    os.makedirs(COL_DIR, exist_ok=True)
    col = Collection(COL_PATH)
    try:
        print("Signing into AnkiWeb using Anki's sync engine…", flush=True)
        auth = col.sync_login(user, pw, endpoint)
        _save_auth_record(user, auth.hkey, auth.endpoint or endpoint or "")
        print(f"Signed in as {user}. Sync key saved to {AUTH_PATH} (chmod 600; password not stored).", flush=True)
    except Exception as e:
        print(f"AnkiWeb login failed: {e}", file=sys.stderr)
        return 1
    finally:
        col.close()

    if not args.no_sync:
        eng = HeadlessAnkiEngine()
        try:
            print("Downloading your collection from AnkiWeb…", flush=True)
            res = eng.handle_call("sync_down", {"allowFullDownload": True, "media": bool(args.media)})
            if not res.get("ok"):
                print("Initial sync notice:", res.get("error") or res, file=sys.stderr)
                return 1
            print(
                f"Ready! {res.get('status')} — {res.get('notes', 0):,} notes, {res.get('cards', 0):,} cards.",
                flush=True,
            )
        finally:
            eng.close()
    return 0


def cmd_logout(args: argparse.Namespace) -> int:
    if os.path.exists(AUTH_PATH):
        os.unlink(AUTH_PATH)
        print(f"Removed {AUTH_PATH}.")
    else:
        print("Not signed into AnkiWeb.")
    if args.clear_collection and os.path.isdir(COL_DIR):
        shutil.rmtree(COL_DIR, ignore_errors=True)
        print(f"Removed local Anki cache {COL_DIR}.")
    _update_meta(lastError="")
    return 0


def cmd_status(_args: argparse.Namespace) -> int:
    try:
        eng = HeadlessAnkiEngine()
        try:
            print(json.dumps(eng.status()))
        finally:
            eng.close()
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "available": False, "loggedIn": False, "error": str(e)}))
        return 1


def cmd_sync(args: argparse.Namespace) -> int:
    eng = HeadlessAnkiEngine()
    try:
        res = eng.handle_call(
            "sync",
            {
                "media": bool(args.media),
                "allowFullUpload": bool(args.allow_full_upload),
                "allowFullDownload": bool(args.allow_full_download),
            },
        )
        print(json.dumps(res))
        return 0 if res.get("ok") else 1
    finally:
        eng.close()


def cmd_worker(_args: argparse.Namespace) -> int:
    eng = HeadlessAnkiEngine()

    def _shutdown(_signum, _frame):
        eng.close()
        sys.exit(0)

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    # Signal readiness to parent Node bridge
    sys.stdout.write(json.dumps({"ready": True, "ankiVersion": eng.anki_version}) + "\n")
    sys.stdout.flush()

    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req_id = None
            try:
                msg = json.loads(line)
                req_id = msg.get("id")
                tool = str(msg.get("tool") or "")
                payload = msg.get("input") or {}
                result = eng.handle_call(tool, payload)
                resp = {"id": req_id, "result": result}
            except Exception as e:
                resp = {"id": req_id, "error": str(e)}
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
    finally:
        eng.close()
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Headless AnkiWeb sync engine for Socratic Bridge")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_login = sub.add_parser("login", help="Sign into AnkiWeb once (stores sync key only, never password)")
    p_login.add_argument("--user", default="", help="AnkiWeb email (otherwise prompted)")
    p_login.add_argument("--endpoint", default="", help="Custom sync server URL (optional)")
    p_login.add_argument("--no-sync", action="store_true", help="Sign in without downloading the collection yet")
    p_login.add_argument("--media", action="store_true", help="Also download all media during initial sync")

    p_logout = sub.add_parser("logout", help="Forget saved AnkiWeb sync key")
    p_logout.add_argument("--clear-collection", action="store_true", help="Also delete local VM Anki cache")

    sub.add_parser("status", help="Print headless AnkiWeb status as JSON")

    p_sync = sub.add_parser("sync", help="Run one AnkiWeb sync now")
    p_sync.add_argument("--media", action="store_true", help="Also sync media with AnkiWeb")
    p_sync.add_argument("--allow-full-upload", action="store_true")
    p_sync.add_argument("--allow-full-download", action="store_true")

    sub.add_parser("worker", help="Run persistent stdio JSON-RPC worker for socratic-bridge.mjs")

    args = ap.parse_args()
    if args.cmd == "login":
        return cmd_login(args)
    if args.cmd == "logout":
        return cmd_logout(args)
    if args.cmd == "status":
        return cmd_status(args)
    if args.cmd == "sync":
        return cmd_sync(args)
    if args.cmd == "worker":
        return cmd_worker(args)
    return 2


if __name__ == "__main__":
    sys.exit(main())

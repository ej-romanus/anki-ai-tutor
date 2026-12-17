"""anki-headless.py must not send AnkiWeb an empty custom endpoint."""

from __future__ import annotations

import importlib.util
import os
import tempfile

from anki.collection import Collection
from anki.sync_pb2 import SyncAuth

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(os.path.dirname(HERE), "companion", "dist", "anki-headless.py")


def load():
    spec = importlib.util.spec_from_file_location("anki_headless", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_ankiweb_sign_in_without_endpoint_leaves_it_unset(monkeypatch):
    monkeypatch.delenv("ANKIWEB_ENDPOINT", raising=False)
    h = load()
    auth = h._build_sync_auth(SyncAuth, {"hkey": "k", "endpoint": ""})
    assert not auth.HasField("endpoint")
    # a set-but-empty endpoint is what broke real AnkiWeb syncs
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "c.anki2"))
        try:
            try:
                col.sync_collection(SyncAuth(hkey="k", endpoint=""), False)
            except Exception as e:
                assert "Invalid sync server" in str(e)
        finally:
            col.close()


def test_a_custom_or_moved_endpoint_is_kept(monkeypatch):
    monkeypatch.delenv("ANKIWEB_ENDPOINT", raising=False)
    h = load()
    auth = h._build_sync_auth(SyncAuth, {"hkey": "k", "endpoint": "https://sync3.ankiweb.net/"})
    assert auth.endpoint == "https://sync3.ankiweb.net/"

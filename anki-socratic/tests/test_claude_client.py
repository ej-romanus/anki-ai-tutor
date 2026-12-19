"""claude.py falls back once when the API rejects the version or the model."""
from __future__ import annotations

import io
import json
import os
import sys
import urllib.error

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from addon import claude as C  # noqa: E402


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _run(errors, monkeypatch):
    sent = []

    def fake(req, timeout=None, context=None):
        sent.append((dict(req.header_items()), json.loads(req.data)))
        if errors:
            status, msg = errors.pop(0)
            body = io.BytesIO(json.dumps({"error": {"message": msg}}).encode())
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, body)
        return _Resp(b'{"ok": true}')

    monkeypatch.setattr(C.urllib.request, "urlopen", fake)
    out = C.ClaudeClient("k").create_message({"model": "claude-old", "max_tokens": 5, "messages": []})
    return out, sent


def test_version_rejected_retries_with_stable(monkeypatch):
    out, sent = _run([(400, "anthropic-version: invalid version")], monkeypatch)
    assert out == {"ok": True}
    assert sent[0][0]["Anthropic-version"] == C.API_VERSION
    assert sent[1][0]["Anthropic-version"] == C.STABLE_API_VERSION


def test_unknown_model_retries_with_default(monkeypatch):
    out, sent = _run([(404, "model: claude-old")], monkeypatch)
    assert out == {"ok": True}
    assert sent[1][1]["model"] == C.DEFAULT_MODEL


def test_other_errors_still_raise(monkeypatch):
    import pytest

    with pytest.raises(C.ClaudeError):
        _run([(400, "max_tokens too large")], monkeypatch)

"""Minimal Claude Messages API client built on the standard library.

Anki add-ons run inside Anki's bundled Python and cannot pip-install
packages. The official `anthropic` SDK depends on compiled wheels
(pydantic-core, jiter) that would have to be vendored per platform and per
Python version, so this module speaks the Messages API over HTTPS directly.
"""

from __future__ import annotations

import json
import random
import ssl
import time
import urllib.error
import urllib.request
from typing import Any

API_URL = "https://api.anthropic.com/v1/messages"
API_VERSION = "2026-10-21"
# Used once if the API rejects API_VERSION (an older proxy or gateway).
STABLE_API_VERSION = "2023-06-01"
DEFAULT_MODEL = "claude-opus-5-5"
FALLBACK_BETA = "server-side-fallback-2026-07-01"

RETRY_STATUSES = {408, 409, 429, 500, 502, 503, 504, 529}


class ClaudeError(Exception):
    """An API call failed. `message` is safe to show to the user."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


def _ssl_context() -> ssl.SSLContext:
    # Anki's bundled Python on macOS may not see the system trust store;
    # certifi ships with Anki (it is a dependency of `requests`).
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def supports_server_fallbacks(model: str) -> bool:
    # Claude Haiku has no server-side fallback; the parameter only makes sense
    # for the Opus / Sonnet / Fable families.
    return not model.startswith("claude-haiku")


class ClaudeClient:
    def __init__(self, api_key: str, *, timeout: float = 180.0, max_retries: int = 2):
        self.api_key = api_key.strip()
        self.timeout = timeout
        self.max_retries = max_retries
        self._ctx = _ssl_context()

    def create_message(self, body: dict[str, Any]) -> dict[str, Any]:
        """POST /v1/messages and return the parsed JSON response."""
        headers = {
            "content-type": "application/json",
            "x-api-key": self.api_key,
            "anthropic-version": API_VERSION,
        }
        if "fallbacks" in body:
            headers["anthropic-beta"] = FALLBACK_BETA
        data = json.dumps(body).encode("utf-8")

        attempt = 0
        while True:
            req = urllib.request.Request(API_URL, data=data, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=self.timeout, context=self._ctx) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as e:
                status = e.code
                try:
                    payload = json.loads(e.read().decode("utf-8"))
                    detail = payload.get("error", {}).get("message") or str(payload)
                except Exception:
                    detail = e.reason or "unknown error"
                if status in RETRY_STATUSES and attempt < self.max_retries:
                    attempt += 1
                    time.sleep(_retry_delay(e.headers.get("retry-after"), attempt))
                    continue
                low = str(detail).lower()
                if status == 400 and "anthropic-version" in low and headers["anthropic-version"] != STABLE_API_VERSION:
                    headers["anthropic-version"] = STABLE_API_VERSION
                    continue
                if status == 404 and "model" in low and body.get("model") != DEFAULT_MODEL:
                    body = dict(body, model=DEFAULT_MODEL)
                    if not supports_server_fallbacks(DEFAULT_MODEL):
                        body.pop("fallbacks", None)
                    data = json.dumps(body).encode("utf-8")
                    continue
                if status == 401:
                    raise ClaudeError(
                        "The API key was rejected (401). Check it in Tools > Add-ons > Config.",
                        status,
                    ) from None
                raise ClaudeError(f"Claude API error {status}: {detail}", status) from None
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if attempt < self.max_retries:
                    attempt += 1
                    time.sleep(_retry_delay(None, attempt))
                    continue
                reason = getattr(e, "reason", e)
                raise ClaudeError(f"Could not reach the Claude API: {reason}") from None


def _retry_delay(retry_after: str | None, attempt: int) -> float:
    if retry_after:
        try:
            return min(float(retry_after), 30.0)
        except ValueError:
            pass
    return min(2.0**attempt, 20.0) + random.random()

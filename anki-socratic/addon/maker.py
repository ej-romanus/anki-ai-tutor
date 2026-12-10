"""The "Make flashcards" page's API, shared by the desktop window and the
phone: the deck's sources, generating cards, and adding the chosen ones.

Qt-free: Anki specifics come in as callables, so this is tested headless.
Every method runs on Anki's main thread; slow work (fetching a page,
calling Claude) runs through `background` and is polled as a job.
"""

from __future__ import annotations

import base64
import binascii
import os
import secrets
import tempfile
from concurrent.futures import Future
from typing import Any, Callable, Optional

from . import cards as deck_cards
from . import generator
from .claude import ClaudeError
from .sources import SourceError, SourceStore, public
from .transcribe import MAX_MEDIA_BYTES, NEED_DOWNLOAD, TranscribeError, Transcriber, correct, media_kind

Background = Callable[[Callable[[], Any], Callable[[Future], None]], None]
MAX_JOBS = 20


class MakeService:
    def __init__(self, col: Callable[[], Any], store: SourceStore, background: Background,
                 caller: Callable[[], tuple[Optional[generator.Call], str]],
                 on_sources_changed: Callable[[int], None] = lambda _d: None,
                 on_cards_added: Callable[[int, int], None] = lambda _d, _n: None,
                 pick_files: Optional[Callable[[Callable[[list[str]], None]], None]] = None,
                 web_default: Callable[[], bool] = lambda: False,
                 transcriber: Optional[Transcriber] = None,
                 deck_terms: Callable[[int], list[str]] = lambda _d: [],
                 confirm_download: Callable[[str], bool] = lambda _q: False) -> None:
        self.col = col
        self.store = store
        self.background = background
        self.caller = caller  # -> (structured call, problem)
        self.on_sources_changed = on_sources_changed
        self.on_cards_added = on_cards_added
        self.pick_files = pick_files
        self.web_default = web_default
        self.transcriber = transcriber
        self.deck_terms = deck_terms  # the deck's own words, to spell transcripts right
        self.confirm_download = confirm_download  # desktop: may whisper.cpp be downloaded (Windows)?
        self.jobs: dict[str, dict[str, Any]] = {}

    # -- dispatch --------------------------------------------------------------

    def handle(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        fn = getattr(self, "api_" + name, None)
        if fn is None:
            return {"error": f"Unknown request {name}."}
        if self.col() is None:
            return {"error": "Anki has no profile open."}
        try:
            return fn(args)
        except (SourceError, ClaudeError, TranscribeError) as e:
            return {"error": str(e)}
        except (KeyError, TypeError, ValueError) as e:
            return {"error": f"Bad request: {e}"}

    def _deck(self, args: dict[str, Any]) -> int:
        did = int(args["deck_id"])
        if self.col().decks.get(did, default=False) is None:
            raise ValueError("no such deck")
        return did

    def _sources(self, deck_id: int) -> list[dict[str, Any]]:
        return [public(e) for e in self.store.list(deck_id)]

    def _changed(self, deck_id: int) -> dict[str, Any]:
        self.on_sources_changed(deck_id)
        return {"sources": self._sources(deck_id)}

    # -- jobs --------------------------------------------------------------------

    def _job(self, kind: str, task: Callable[[Callable[[str], None]], Any],
             done: Optional[Callable[[Any], Any]] = None) -> str:
        jid = secrets.token_hex(6)
        job: dict[str, Any] = {"status": "running", "stage": "", "kind": kind}
        self.jobs[jid] = job
        while len(self.jobs) > MAX_JOBS:
            self.jobs.pop(next(iter(self.jobs)))

        def stage(text: str) -> None:
            job["stage"] = text

        def finished(fut: Future) -> None:
            try:
                value = fut.result()
                job["result"] = done(value) if done else value
                job["status"] = "done"
            except (SourceError, ClaudeError, TranscribeError) as e:
                job.update(status="error", error=str(e))
            except Exception as e:
                job.update(status="error", error=f"Unexpected error: {e}")

        self.background(lambda: task(stage), finished)
        return jid

    def api_job(self, args: dict[str, Any]) -> dict[str, Any]:
        job = self.jobs.get(str(args.get("id")))
        if job is None:
            return {"status": "error", "error": "That job has expired. Try again."}
        out = {k: job[k] for k in ("status", "stage", "error") if k in job}
        if job["status"] == "done":
            out["result"] = job["result"]
        return out

    # -- sources ------------------------------------------------------------------

    def api_init(self, args: dict[str, Any]) -> dict[str, Any]:
        col = self.col()
        decks = [d for d in col.decks.all_names_and_ids(skip_empty_default=True, include_filtered=False)]
        decks.sort(key=lambda d: d.name.lower())
        wanted = args.get("deck_id")
        try:
            did = int(wanted) if wanted else col.decks.get_current_id()
        except (TypeError, ValueError):
            did = col.decks.get_current_id()
        ids = {d.id for d in decks}
        if did not in ids and decks:
            did = decks[0].id
        return {
            "decks": [{"id": d.id, "name": d.name.split("::")[-1], "full": d.name, "depth": d.name.count("::")} for d in decks],
            "deck_id": did,
            "sources": self._sources(did),
            "web_default": self.web_default(),
        }

    def api_sources(self, args: dict[str, Any]) -> dict[str, Any]:
        return {"sources": self._sources(self._deck(args))}

    def api_add_text(self, args: dict[str, Any]) -> dict[str, Any]:
        did = self._deck(args)
        self.store.add_text(did, str(args.get("title") or ""), str(args.get("text") or ""))
        return self._changed(did)

    def api_add_file(self, args: dict[str, Any]) -> dict[str, Any]:
        did = self._deck(args)
        name = os.path.basename(str(args.get("name") or "file"))
        try:
            data = base64.b64decode(str(args.get("data") or ""), validate=True)
        except (binascii.Error, ValueError):
            raise SourceError("The file didn't upload properly. Try again.") from None
        if media_kind(name):
            self._can_transcribe()
            if self._needs_download():  # an upload can't ask; the desktop can
                raise TranscribeError(NEED_DOWNLOAD)
            terms = self.deck_terms(did)

            def task(stage: Callable[[str], None]) -> Any:
                with tempfile.TemporaryDirectory() as tmp:
                    path = os.path.join(tmp, "upload" + os.path.splitext(name)[1].lower())
                    with open(path, "wb") as f:
                        f.write(data)
                    return self._add_recording(did, path, name, terms, stage)

            return {"job": self._job("source", task, lambda _entry: self._changed(did))}
        self.store.add_file(did, name, data)
        return self._changed(did)

    # -- recordings ---------------------------------------------------------------

    def _can_transcribe(self) -> None:
        problem = self.transcriber.problem() if self.transcriber else "Transcription isn't available here."
        if problem:
            raise TranscribeError(problem)

    def _needs_download(self) -> bool:
        return bool(getattr(self.transcriber, "needs_download", lambda: False)())

    def _add_recording(self, did: int, path: str, name: str, terms: list[str],
                       stage: Callable[[str], None], allow_download: bool = False) -> dict[str, Any]:
        """Transcribe an audio or video file and keep the transcript. Background thread."""
        assert self.transcriber is not None
        if os.path.getsize(path) > MAX_MEDIA_BYTES:
            raise SourceError(f"{name} is too large (the limit is {MAX_MEDIA_BYTES // 1_000_000_000} GB).")
        text = correct(self.transcriber.transcribe(path, terms, stage, label=name, allow_download=allow_download), terms)
        return self.store.add_text(did, name, text, kind="text", media=media_kind(name))

    def api_add_url(self, args: dict[str, Any]) -> dict[str, Any]:
        did = self._deck(args)
        url = str(args.get("url") or "").strip()
        if not url:
            return {"error": "Paste a link first."}
        return {"job": self._job("source", lambda _stage: self.store.add_url(did, url),
                                 lambda _entry: self._changed(did))}

    def api_pick_files(self, args: dict[str, Any]) -> dict[str, Any]:
        """Desktop: choose files with the system dialog."""
        did = self._deck(args)
        if self.pick_files is None:
            return {"error": "Use the file picker on this device."}
        jid = secrets.token_hex(6)
        job: dict[str, Any] = {"status": "running", "stage": "Choose files…", "kind": "source"}
        self.jobs[jid] = job

        def chosen(paths: list[str]) -> None:
            errors: list[str] = []
            recordings = [p for p in paths if media_kind(p)]
            for path in paths:
                if path in recordings:
                    continue
                try:
                    with open(path, "rb") as f:
                        data = f.read(self._max_read())
                    self.store.add_file(did, path, data)
                except (OSError, SourceError) as e:
                    errors.append(str(e))
            allow_download = False
            if recordings:
                try:
                    self._can_transcribe()
                except TranscribeError as e:
                    errors.append(str(e))
                    recordings = []
            if recordings and self._needs_download():
                assert self.transcriber is not None
                allow_download = self.confirm_download(
                    "Transcribing recordings on Windows uses whisper.cpp, free speech recognition that runs "
                    f"on this PC. Download it now (about {self.transcriber.download_size_mb()} MB, once)?")
                if not allow_download:
                    errors.append("Recordings weren't added: speech recognition wasn't downloaded.")
                    recordings = []
            if not recordings:
                job["result"] = dict(self._changed(did), errors=errors)
                job["status"] = "done"
                return
            # Lectures take a while: transcribe them in the background, one by one.
            terms = self.deck_terms(did)

            def stage(text: str) -> None:
                job["stage"] = text

            def transcribe_all() -> None:
                for path in recordings:
                    try:
                        self._add_recording(did, path, os.path.basename(path), terms, stage, allow_download)
                    except (OSError, SourceError, TranscribeError) as e:
                        errors.append(str(e))

            def finished(fut: Future) -> None:
                try:
                    fut.result()
                except Exception as e:
                    errors.append(f"Unexpected error: {e}")
                job["result"] = dict(self._changed(did), errors=errors)
                job["status"] = "done"

            self.background(transcribe_all, finished)

        self.pick_files(chosen)
        return {"job": jid}

    @staticmethod
    def _max_read() -> int:
        from .sources import MAX_FILE_BYTES

        return MAX_FILE_BYTES + 1

    def api_remove_source(self, args: dict[str, Any]) -> dict[str, Any]:
        did = self._deck(args)
        self.store.remove(did, str(args.get("id") or ""))
        return self._changed(did)

    # -- cards ----------------------------------------------------------------------

    def api_generate(self, args: dict[str, Any]) -> dict[str, Any]:
        opts = generator.Options.from_dict(args)
        self._deck({"deck_id": opts.deck_id})
        call, problem = self.caller()
        if call is None:
            return {"error": problem or "Claude isn't available."}
        job = generator.build(self.col(), self.store, opts)
        jid = self._job("cards", lambda stage: generator.run(job, call, stage))
        self.jobs[jid]["deck_id"] = opts.deck_id
        return {"job": jid}

    def api_add_cards(self, args: dict[str, Any]) -> dict[str, Any]:
        job = self.jobs.get(str(args.get("job")))
        if job is None or job.get("kind") != "cards" or job.get("status") != "done":
            return {"error": "Those cards have expired. Make them again."}
        did = self._deck(args)
        cards = job["result"]["cards"]
        added_before = job.setdefault("added", set())
        indices = [int(i) for i in args.get("indices") or [] if 0 <= int(i) < len(cards) and int(i) not in added_before]
        if not indices:
            return {"error": "Pick at least one card."}
        ids = deck_cards.add_cards(self.col(), did, [cards[i] for i in indices])
        added_before.update(indices)
        self.on_cards_added(did, len(ids))
        name = self.col().decks.name(did).split("::")[-1]
        return {"added": len(ids), "note": f"Added {len(ids)} card{'s' if len(ids) != 1 else ''} to {name}. They're new cards, so they'll come up in your next session."}

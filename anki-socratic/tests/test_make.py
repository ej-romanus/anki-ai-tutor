"""Headless tests of the source library, the card generator, the "make
flashcards" service and the tutor's suggested deck changes. Claude is
replaced by scripted replies; run like test_engine.py."""

from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import zipfile
from io import BytesIO

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))

from test_engine import make_collection, run_now, scripted  # noqa: E402

from addon import cards as C  # noqa: E402
from addon import generator as G  # noqa: E402
from addon import session as S  # noqa: E402
from addon import sources as SRC  # noqa: E402
from addon.claude import ClaudeError  # noqa: E402

PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def office(files: dict[str, str]) -> bytes:
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


def card(front: str, answer: str, **extra) -> dict:
    c = {k: "" for k in G.CARD_FIELDS}
    c.update(id="C1", card_type="qa", bloom_level="Understand", front=front, answer=answer,
             elaboration="Because.", retrieval_mode="covert", direction="forward", visual_cue="null",
             mnemonic_mediator="", learner_hook="", sibling_group_id="sib-1", interleave_cluster="enzymes",
             difficulty_est=3, source_ref="Spec §2.1.4", confidence_flag="SOURCE_GROUNDED")
    c.update(extra)
    return c


def test_source_store():
    with tempfile.TemporaryDirectory() as tmp:
        store = SRC.SourceStore(os.path.join(tmp, "src"))
        t = store.add_text(1, "", "Enzymes lower activation energy.\nMore.")
        assert t["name"] == "Enzymes lower activation energy." and t["kind"] == "text"
        docx = office({"word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Lock &amp; key</w:t></w:r></w:p>"
                                            "<w:p><w:r><w:t>Induced fit</w:t></w:r></w:p></w:body></w:document>"})
        d = store.add_file(1, "/some/where/notes.docx", docx)
        assert store.read(d).decode() == "Lock & key\nInduced fit" and d["name"] == "notes.docx"
        pptx = office({"ppt/slides/slide2.xml": "<a:p><a:t>Second</a:t></a:p>",
                       "ppt/slides/slide1.xml": "<a:p><a:t>First</a:t></a:p>",
                       "ppt/notesSlides/notesSlide1.xml": "<a:p><a:t>Say this</a:t></a:p>"})
        p = store.add_file(1, "deck.pptx", pptx)
        assert store.read(p).decode() == "--- Slide 1 ---\nFirst\nSpeaker notes: Say this\n\n--- Slide 2 ---\nSecond"
        csv = store.add_file(1, "rates.csv", b"temp,rate\n20,1.0\n30,2.1\n")
        assert csv["kind"] == "data"
        pdf = store.add_file(1, "paper.pdf", PDF)
        html = store.add_file(1, "page.html", b"<html><script>x()</script><body><p>Hello <b>there</b></p></body></html>")
        assert "Hello there" in store.read(html).decode() and "x()" not in store.read(html).decode()

        for name, data, msg in (("bad.pdf", b"nope", "valid PDF"), ("empty.txt", b"", "empty"),
                                ("bad.docx", b"zip?", "valid docx"), ("blank.txt", b"   ", "no readable text")):
            try:
                store.add_file(1, name, data)
                raise AssertionError("expected an error for " + name)
            except SRC.SourceError as e:
                assert msg in str(e), e

        assert [e["name"] for e in store.list(1)] == [t["name"], "notes.docx", "deck.pptx", "rates.csv", "paper.pdf", "page.html"]
        blocks, skipped = store.blocks([t, csv, pdf])
        assert blocks[0]["text"] == "<deck_sources>" and blocks[-1]["text"] == "</deck_sources>" and not skipped
        assert 'kind="data"' in blocks[2]["text"]
        doc = next(b for b in blocks if b["type"] == "document")
        assert base64.b64decode(doc["source"]["data"]) == PDF and doc["title"] == "paper.pdf"

        # Over the budget: left out and named.
        old = SRC.BUDGET_TEXT_CHARS
        SRC.BUDGET_TEXT_CHARS = 40
        try:
            blocks, skipped = store.blocks([t, d])
            assert skipped == ["notes.docx"] and len(blocks) == 3
        finally:
            SRC.BUDGET_TEXT_CHARS = old
        assert store.blocks([]) == ([], [])

        assert store.remove(1, pdf["id"]) and not store.remove(1, pdf["id"])
        assert not os.path.exists(os.path.join(tmp, "src", "1", pdf["file"]))
        assert store.list(2) == [] and len(store.for_decks([1, 2])) == 5
        assert set(SRC.public(t)) == {"id", "deck_id", "name", "kind", "size", "chars", "url", "added", "media"}


def test_add_cards_and_mutations():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        ids = C.add_cards(col, did, [card("What does an enzyme do?", "Lowers activation energy", learner_hook="My kettle"),
                                     card("", "no front")])
        assert len(ids) == 1
        note = col.get_note(ids[0])
        assert note.note_type()["name"] == "Socratic Card" and note["Visual"] == "" and note["Hook"] == "My kettle"
        assert set(note.tags) >= {"socratic::generated", "bloom::Understand", "mode::covert", "type::qa",
                                  "cluster::enzymes", "sibling::sib-1", "difficulty::3"}
        assert not any(t.startswith("flag::") for t in note.tags)
        assert C.add_cards(col, did, [card("Q", "A", confidence_flag="VERIFY")]) and "flag::VERIFY" in col.get_note(col.find_notes("tag:flag::VERIFY")[0]).tags
        C.ensure_notetype(col)  # idempotent
        assert len([m for m in col.models.all_names_and_ids() if m.name == "Socratic Card"]) == 1

        cid = note.card_ids()[0]
        out = C.apply_mutation(col, cid, {"action": "REWRITE_AMBIGUOUS_T1", "cards": [card("Clearer Q?", "Clear A")]})
        assert out == "Added 1 card and suspended the original."
        assert col.get_card(cid).queue == -1 and col.find_notes("tag:socratic::tutor")

        basic = col.get_note(col.find_notes('"Formula of water"')[0])
        bcid = basic.card_ids()[0]
        assert C.apply_mutation(col, bcid, {"action": "APPEND_LEARNER_HOOK", "hook": "Ice floats"}) == "Added your example to the card."
        assert col.get_note(basic.id)["Back"].endswith("<i>Your example: Ice floats</i>")
        C.apply_mutation(col, cid, {"action": "APPEND_LEARNER_HOOK", "hook": "Second"})
        assert col.get_note(note.id)["Hook"] == "My kettle<br>Second"
        C.apply_mutation(col, bcid, {"action": "UPGRADE_TO_OVERT_MODE"})
        C.apply_mutation(col, bcid, {"action": "FLAG_LEECH_FOR_REWORK"})
        C.apply_mutation(col, bcid, {"action": "FLAG_LEECH_FOR_REWORK"})
        tags = col.get_note(basic.id).tags
        assert "mode::overt" in tags and tags.count("leech::needs_rework") == 1
        assert C.apply_mutation(col, bcid, {"action": "ADD_CONTRAST_CARD", "cards": []}) == "Nothing to add."
        col.close()


def test_generator():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        store = SRC.SourceStore(os.path.join(tmp, "src"))
        s1 = store.add_text(did, "Notes", "Enzymes are biological catalysts.")
        s2 = store.add_file(did, "rates.csv", b"temp,rate\n20,1\n")

        assert G.input_mode(False, False, False) == "INTERNET"
        assert G.input_mode(True, True, False) == "DATA" and G.input_mode(True, False, False) == "SOURCE"
        assert G.input_mode(True, False, True) == "HYBRID"
        o = G.Options.from_dict({"deck_id": did, "count": "500", "learner_level": "novice", "profile": "bogus"})
        assert o.count == G.MAX_CARDS and o.learner_level == "NOVICE" and o.profile == "BALANCED" and o.critic

        for bad in ({"deck_id": did}, {"deck_id": did, "web": True}):
            try:
                G.build(col, store, G.Options.from_dict(bad))
                raise AssertionError("expected an error")
            except ClaudeError:
                pass

        job = G.build(col, store, G.Options.from_dict({"deck_id": did, "source_ids": [s2["id"]]}))
        assert job.mode == "DATA" and "INPUT_MODE: DATA" in job.config_text
        job = G.build(col, store, G.Options.from_dict({"deck_id": did, "request": "Q10", "web": True}))
        assert job.mode == "INTERNET" and job.web and G.INTERNET_WITH_WEB in job.generator_system
        job = G.build(col, store, G.Options.from_dict({"deck_id": did, "request": "Q10"}))
        assert G.INTERNET_WITHOUT_WEB in job.generator_system

        job = G.build(col, store, G.Options.from_dict({"deck_id": did, "source_ids": [s1["id"], s2["id"]], "request": "Focus on rates"}))
        assert job.mode == "SOURCE" and "BEGIN METHOD" not in job.generator_system
        texts = [b.get("text", "") for b in job.material]
        assert texts[0] == "<generation_sources>" and "<request>\nFocus on rates\n</request>" in texts
        existing = next(t for t in texts if t.startswith("<existing_cards>"))
        assert "- What is the role of the active site?" in existing

        calls = []

        def call(system, content, schema, web):
            calls.append((system, content, schema, web))
            if schema is G.GENERATOR_SCHEMA:
                return {"schema_map": ["enzymes"], "confusable_pairs": [], "pretest": [{"question": "Guess?"}, {"x": 1}],
                        "cards": [card("Q1", "A1"), card("Q2", "A2", difficulty_est="hard"), {"front": "", "answer": "x"}],
                        "protocol": "Daily", "telemetry": "2 cards"}
            return {"cards": [card("Q1 better", "A1", visual_cue="None")], "critic_report": [{"id": "C2", "verdict": "dropped"}]}

        stages = []
        out = G.run(job, call, stages.append)
        assert stages == ["Writing cards…", "Checking 2 cards…"]
        assert out["drafted"] == 2 and [c["front"] for c in out["cards"]] == ["Q1 better"] and out["cards"][0]["visual_cue"] == ""
        assert out["pretest"] == [{"question": "Guess?"}] and out["critic_report"][0]["verdict"] == "dropped"
        assert "<candidate_json>" in calls[1][1][-1]["text"] and calls[0][1][-1]["text"] == job.config_text
        assert G.clean_cards([card("Q", "A", difficulty_est="hard")])[0]["difficulty_est"] == 3

        def critic_fails(system, content, schema, web):
            if schema is G.CRITIC_SCHEMA:
                raise ClaudeError("timed out")
            return call(system, content, schema, web)

        out = G.run(job, critic_fails)
        assert [c["front"] for c in out["cards"]] == ["Q1", "Q2"] and out["critic_error"] == "timed out"
        try:
            G.run(job, lambda *a: {"cards": []})
            raise AssertionError("expected an error")
        except ClaudeError:
            pass
        col.close()


def test_make_service():
    from addon.maker import MakeService

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        store = SRC.SourceStore(os.path.join(tmp, "src"))
        changed, added = [], []

        def call(system, content, schema, web):
            return {"cards": [card("Q1", "A1"), card("Q2", "A2")], "pretest": [], "schema_map": []}

        svc = MakeService(lambda: col, store, run_now, lambda: (call, ""), changed.append,
                          lambda d, n: added.append((d, n)))
        init = svc.handle("init", {"deck_id": did})
        assert init["deck_id"] == did and init["sources"] == [] and any(d["full"].endswith("::Enzymes") for d in init["decks"])
        assert "error" in svc.handle("nope", {}) and "error" in svc.handle("sources", {"deck_id": 12345})

        r = svc.handle("add_text", {"deck_id": did, "title": "Pasted", "text": "Q10 is about 2."})
        assert [s["name"] for s in r["sources"]] == ["Pasted"] and changed == [did]
        r = svc.handle("add_file", {"deck_id": did, "name": "p.pdf", "data": base64.b64encode(PDF).decode()})
        assert [s["kind"] for s in r["sources"]] == ["text", "pdf"]
        assert "didn't upload" in svc.handle("add_file", {"deck_id": did, "name": "x.txt", "data": "%%%"})["error"]
        assert svc.handle("add_url", {"deck_id": did, "url": " "})["error"]
        assert svc.handle("pick_files", {"deck_id": did})["error"]

        r = svc.handle("generate", {"deck_id": did, "source_ids": [r["sources"][0]["id"]], "critic": False})
        job = svc.handle("job", {"id": r["job"]})
        assert job["status"] == "done" and [c["front"] for c in job["result"]["cards"]] == ["Q1", "Q2"]
        json.dumps(job)  # the view gets it as JSON
        assert svc.handle("job", {"id": "gone"})["status"] == "error"

        before = col.card_count()
        assert svc.handle("add_cards", {"job": r["job"], "deck_id": did, "indices": [1]})["added"] == 1
        again = svc.handle("add_cards", {"job": r["job"], "deck_id": did, "indices": [0, 1, 7]})
        assert again["added"] == 1 and col.card_count() == before + 2 and added == [(did, 1), (did, 1)]
        assert "error" in svc.handle("add_cards", {"job": r["job"], "deck_id": did, "indices": [0]})

        failing = MakeService(lambda: col, store, run_now, lambda: (lambda *a: (_ for _ in ()).throw(ClaudeError("no key")), ""))
        jid = failing.handle("generate", {"deck_id": did, "request": "anything"})["job"]
        assert failing.handle("job", {"id": jid}) == {"status": "error", "stage": "Writing cards…", "error": "no key"}
        assert MakeService(lambda: col, store, run_now, lambda: (None, "Sign in first."))
        assert MakeService(lambda: col, store, run_now, lambda: (None, "Sign in first.")).handle(
            "generate", {"deck_id": did, "request": "x"}) == {"error": "Sign in first."}

        sid = store.list(did)[0]["id"]
        assert len(svc.handle("remove_source", {"deck_id": did, "id": sid})["sources"]) == 1
        assert MakeService(lambda: None, store, run_now, lambda: (call, "")).handle("init", {})["error"]
        col.close()


def test_grade_payload_and_mutations():
    from addon.controller import Controller

    raw = {"card_id": 1, "rating": "again", "diagnosis": "D4_MISCONCEPTION",
           "idea_units": [{"unit": "lowers Ea", "status": "hit"}, {"unit": "", "status": "HIT"}, {"unit": "x", "status": "?"}],
           "hints_used": "2", "understanding_verified": True, "confidence": "OVERCONFIDENT", "evidence": "e",
           "mutations": [{"action": "ADD_MISCONCEPTION_CARD", "reason": "r", "cards": [{"front": "Why not?", "answer": "Because", "retrieval_mode": "weird"}]},
                         {"action": "ADD_CONTRAST_CARD", "cards": []}, {"action": "APPEND_LEARNER_HOOK", "hook": ""},
                         {"action": "DROP_TABLE"}, {"action": "FLAG_LEECH_FOR_REWORK", "reason": "lapses"}]}
    d = S.clean_details(raw)
    assert d["idea_units"] == [{"unit": "lowers Ea", "status": "HIT"}, {"unit": "x", "status": "MISS"}]
    assert d["confidence"] == "OVERCONFIDENT" and d["hints_used"] == 2 and d["understanding_verified"] is True and d["diagnosis"] == "D4_MISCONCEPTION"
    assert [m["action"] for m in d["mutations"]] == ["ADD_MISCONCEPTION_CARD", "FLAG_LEECH_FOR_REWORK"]
    assert d["mutations"][0]["cards"][0]["retrieval_mode"] == "covert"

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        replies = [{"message": "What does an enzyme do?", "grades": [], "notes": "", "show_diagram": {"card_id": 0, "image": "", "occlusions": []}, "sources": []}]
        ctrl = Controller(col, did, scripted(replies), S.Settings(working_set_size=2), S.NotesStore(os.path.join(tmp, "n.json")), run_now)
        ctrl.start()
        cid = next(iter(ctrl.session.working))
        replies.append({"message": "Not quite. Next?", "grades": [dict(raw, card_id=cid)], "notes": "",
                        "show_diagram": {"card_id": 0, "image": "", "occlusions": []}, "sources": []})
        ctrl.student_said("it heats things up")
        grade = next(e for e in ctrl.events if e["kind"] == "grade")
        assert grade["diagnosis"] == "D4_MISCONCEPTION" and grade["rating"] == "again"
        mut = grade["mutations"][0]
        assert mut["label"] == "Add a card on this misconception" and mut["id"] in ctrl.mutations
        notes_before = col.note_count()
        assert ctrl.apply_mutation(mut["id"]) is None and col.note_count() == notes_before + 1
        assert ctrl.events[-1]["kind"] == "applied" and ctrl.events[-1]["id"] == mut["id"]
        assert ctrl.apply_mutation(mut["id"]) is None and col.note_count() == notes_before + 1  # once only
        assert ctrl.apply_mutation("nope") == "That suggestion is no longer available."
        col.close()


def test_phone_make_route():
    import urllib.request

    from addon.phone import PhoneServer

    seen = []

    class Backend:
        token = "secret-token-123456"

        def make(self, name, args):
            seen.append((name, args))
            return {"ok": name}

    server = PhoneServer(Backend(), 0, host="127.0.0.1")
    server.start()
    try:
        big = "A" * 3_000_000  # over the ordinary body limit, under the upload limit
        req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/api/make",
                                     data=json.dumps({"name": "add_file", "args": {"data": big}}).encode(),
                                     headers={"X-Token": Backend.token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            assert json.loads(r.read()) == {"ok": "add_file"}
        assert seen[0][0] == "add_file" and len(seen[0][1]["data"]) == len(big)
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_address[1]}/", timeout=10) as r:
            page = r.read()
        assert b"make.js" in page and b'id="makeView"' in page
    finally:
        server.stop()


if __name__ == "__main__":
    test_source_store()
    test_add_cards_and_mutations()
    test_generator()
    test_make_service()
    test_grade_payload_and_mutations()
    test_phone_make_route()
    print("all tests passed")


def test_recordings_are_transcribed():
    from addon import transcribe as T
    from addon.maker import MakeService

    class FakeTranscriber:
        def __init__(self, problem="", download=False):
            self._problem, self.calls, self.download = problem, [], download

        def problem(self):
            return self._problem

        def needs_download(self):
            return self.download

        def download_size_mb(self):
            return 148

        def transcribe(self, path, terms, stage, label="", allow_download=False):
            if self.download and not allow_download:
                raise T.TranscribeError(T.NEED_DOWNLOAD)
            self.calls.append((os.path.splitext(path)[1], open(path, "rb").read(), label, list(terms)))
            stage(f"Transcribing {label}… 50%")
            if label.startswith("silent"):
                raise T.TranscribeError(f"No speech was heard in {label}.")
            return "Enzymes have an active sight. The substrait binds there."

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        store = SRC.SourceStore(os.path.join(tmp, "src"))
        fake = FakeTranscriber()
        picked: list = []
        svc = MakeService(lambda: col, store, run_now, lambda: (None, ""), pick_files=lambda done: picked.append(done),
                          transcriber=fake, deck_terms=lambda d: ["substrate", "enzymes"])
        # an upload (the phone, or a dropped file) becomes a job
        r = svc.handle("add_file", {"deck_id": did, "name": "Lecture 3.m4a", "data": base64.b64encode(b"audio").decode()})
        job = svc.handle("job", {"id": r["job"]})
        assert job["status"] == "done", job
        [src] = job["result"]["sources"]
        assert src["name"] == "Lecture 3.m4a" and src["kind"] == "text" and src["media"] == "audio"
        # the deck's spelling is put back
        assert store.read(store.list(did)[0]).decode() == "Enzymes have an active sight. The substrate binds there."
        assert fake.calls[0][:3] == (".m4a", b"audio", "Lecture 3.m4a")

        # the desktop picker: plain files at once, recordings in the background
        with open(os.path.join(tmp, "notes.txt"), "w") as f:
            f.write("Q10 is about 2.")
        for name in ("class.mov", "silent.wav"):
            with open(os.path.join(tmp, name), "wb") as f:
                f.write(b"x")
        jid = svc.handle("pick_files", {"deck_id": did})["job"]
        picked[0]([os.path.join(tmp, n) for n in ("notes.txt", "class.mov", "silent.wav")])
        out = svc.handle("job", {"id": jid})
        assert out["status"] == "done"
        assert [s.get("media") for s in out["result"]["sources"]] == ["audio", None, "video"]
        assert out["result"]["errors"] == ["No speech was heard in silent.wav."]

        # where transcription can't run, say why and add nothing
        off = MakeService(lambda: col, store, run_now, lambda: (None, ""), transcriber=FakeTranscriber("Needs a Mac."))
        assert off.handle("add_file", {"deck_id": did, "name": "a.mp3", "data": "eA=="}) == {"error": "Needs a Mac."}
        assert "transcribed first" in str(_raises(lambda: store.add_file(did, "a.mp3", b"x")))

        # Windows: speech recognition is downloaded once, and only with the user's yes
        asked: list = []
        win = FakeTranscriber(download=True)
        def make(answer):
            picks: list = []
            svc = MakeService(lambda: col, store, run_now, lambda: (None, ""), pick_files=lambda done: picks.append(done),
                              transcriber=win, confirm_download=lambda q: asked.append(q) or answer)
            return svc, picks
        svc, picks = make(False)
        assert svc.handle("add_file", {"deck_id": did, "name": "a.mp3", "data": "eA=="}) == {"error": T.NEED_DOWNLOAD}
        jid = svc.handle("pick_files", {"deck_id": did})["job"]
        picks[0]([os.path.join(tmp, "notes.txt"), os.path.join(tmp, "class.mov")])
        out = svc.handle("job", {"id": jid})
        before = len(out["result"]["sources"])
        assert "148 MB" in asked[0] and out["result"]["sources"][-1]["name"] == "notes.txt"
        assert out["result"]["errors"] == ["Recordings weren't added: speech recognition wasn't downloaded."]
        svc, picks = make(True)
        jid = svc.handle("pick_files", {"deck_id": did})["job"]
        picks[0]([os.path.join(tmp, "class.mov")])
        after = svc.handle("job", {"id": jid})["result"]["sources"]
        assert len(after) == before + 1 and after[-1]["media"] == "video" and len(asked) == 2
        col.close()


def _raises(fn):
    try:
        fn()
    except Exception as e:
        return e
    raise AssertionError("expected an error")


def test_transcript_spelling():
    from addon import transcribe as T

    terms = T.vocabulary(["Protein synthesis happens on ribosomes in the cytoplasm.",
                          "Mitochondria: the Krebs cycle; glycolysis in the cytoplasm", "Purkinje fibres"])
    assert terms[0] == "cytoplasm" and "Purkinje" in terms and "synthesis" in terms
    english = frozenset({"happens", "carry", "aerobic", "respiration", "matrix", "fibres", "mitochondrion"})
    said = "Mittachondria carry out aerobic respiration, glycolisis in the sitopasm. Proteins and a ribosome. Perkinje fibres. The mitochondrion."
    assert T.correct(said, terms, english) == (
        "Mitochondria carry out aerobic respiration, glycolysis in the cytoplasm. Proteins and a ribosome. Purkinje fibres. The mitochondrion.")
    assert T.correct("anything", [], english) == "anything"
    assert T.media_kind("A.MP4") == "video" and T.media_kind("a.m4a") == "audio" and T.media_kind("a.pdf") is None


def test_socratic_card_exam_fields_and_upgrade():
    """Generated cards carry the spec point, the command word (inferred when
    missing) and the marking points; an older Socratic Card gains the fields
    and the new layout; the tutor sees the steps as marking points, not on
    the front."""
    import tempfile
    from anki.collection import Collection
    from addon import cards as K
    from addon import session as S
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(os.path.join(tmp, "c.anki2"))
        # an older version of the note type
        mm = col.models
        m = mm.new(K.NOTETYPE)
        for name in K.FIELDS[:7]:
            mm.add_field(m, mm.new_field(name))
        t = mm.new_template("Recall")
        t["qfmt"], t["afmt"] = K.OLD_QFMT[0], K.OLD_AFMT[0]
        mm.add_template(m, t)
        m["css"] = K.OLD_CSS[0]
        mm.add_dict(m)
        did = col.decks.id("Biology::Biological membranes")
        nids = K.add_cards(col, did, [
            {"front": "How do organic solvents affect membranes?", "answer": "They dissolve the bilayer.",
             "spec_point": "(c) (i) factors affecting membrane permeability",
             "mark_points": ["1. solvent dissolves lipids", "bilayer loses structure", "gaps form", "more permeable"]},
            {"front": "State the role of cholesterol.", "answer": "Regulates fluidity.", "command_word": "null"}])
        nt = mm.by_name(K.NOTETYPE)
        assert [f["name"] for f in nt["flds"]] == K.FIELDS
        assert nt["tmpls"][0]["qfmt"] == K.QFMT and nt["css"] == K.CSS
        a, b = col.get_note(nids[0]), col.get_note(nids[1])
        assert a["Command"] == "Explain" and b["Command"] == "State"
        assert a["Steps"] == "solvent dissolves lipids<br>bilayer loses structure<br>gaps form<br>more permeable"
        card = a.cards()[0]
        q = card.question()
        assert "Biological membranes" in q and "sc-cmd" in q and "(c) (i)" in q and "sc-steps" in q
        snap = S.snapshot_card(col, card, "new")
        assert snap.front == "How do organic solvents affect membranes?"
        assert "Marking points (4):" in snap.back and "4. more permeable" in snap.back and "Command word: Explain" in snap.back
        col.close()

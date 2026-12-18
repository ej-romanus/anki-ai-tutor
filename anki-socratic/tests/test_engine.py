"""Headless test of the session engine against a real Anki collection.

Run with a Python that has the `anki` package installed:
    pip install anki
    python -m pytest anki-socratic/tests      (or: python anki-socratic/tests/test_engine.py)

The Claude API is replaced by scripted responses, so no key or network is
needed. What is checked is the part that matters for FSRS: grade_card calls
answer real cards through Anki's scheduler.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import anki.collection  # noqa: E402  (import order matters for anki)
from anki.collection import Collection  # noqa: E402

from addon import session as S  # noqa: E402


def make_collection(tmp: str) -> tuple[Collection, int]:
    col = Collection(os.path.join(tmp, "test.anki2"))
    col.set_config("fsrs", True)
    did = col.decks.id("OCR A Level Biology A (H420)::Enzymes")
    model = col.models.by_name("Basic")
    facts = [
        ("What is the role of the active site?", "Region where the <b>substrate</b> binds; complementary shape"),
        ("Name the bond broken in hydrolysis of a peptide", "Peptide bond"),
        ("Formula of water", "H<sub>2</sub>O<br>bent molecule"),
        ("Effect of temperature above optimum", "Enzyme denatures: H-bonds break, active site changes shape"),
        ("What is a competitive inhibitor?", "Molecule similar in shape to substrate that binds the active site"),
        ("Define V<sub>max</sub>", "Maximum rate when all active sites are occupied"),
    ]
    for front, back in facts:
        note = col.new_note(model)
        note["Front"], note["Back"] = front, back
        col.add_note(note, did)
    return col, did


def tool_use(i: int, name: str, **inp) -> dict:
    return {"type": "tool_use", "id": f"toolu_{i}", "name": name, "input": inp}


def test_session_grades_cards_through_fsrs():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        notes = S.NotesStore(os.path.join(tmp, "user_files", "notes.json"))
        sess = S.TutorSession(col, did, S.Settings(working_set_size=3), notes)

        assert sess.start()
        assert len(sess.working) == 3
        first = sess.messages[0]["content"][0]["text"]
        assert "Scheduler: FSRS" in first
        cards_text = sess.messages[0]["content"][1]["text"]
        assert "H₂O" in cards_text, cards_text  # sub/superscripts converted
        assert "<b>" not in cards_text

        body = sess.build_request()
        assert body["model"] == "claude-opus-5-5"
        assert body["fallbacks"] == "default"
        assert "Socratic Tutor" in body["system"]  # the repo skill is loaded
        assert "OCR A Level Biology" in body["system"]
        assert {t["name"] for t in body["tools"]} == {"grade_card", "save_tutor_notes", "show_diagram", "web_search", "web_fetch"}

        # Model asks a question.
        turn = sess.apply_response({"stop_reason": "end_turn", "content": [{"type": "text", "text": "What happens at the active site?"}]})
        assert turn.texts == ["What happens at the active site?"] and not turn.needs_followup

        sess.add_student_message("the substrate binds because it's complementary")
        target = next(iter(sess.working))
        before = col.get_card(target)
        assert before.memory_state is None

        # Model grades two cards in one turn (parallel tool use) and saves notes.
        second = list(sess.working)[1]
        turn = sess.apply_response({
            "stop_reason": "tool_use",
            "content": [
                {"type": "thinking", "thinking": "", "signature": "sig"},
                tool_use(1, "grade_card", card_id=target, rating="good", evidence="Explained binding unprompted."),
                tool_use(2, "grade_card", card_id=second, rating="again", evidence="Could not recall."),
                tool_use(3, "save_tutor_notes", notes="Confuses hydrolysis and condensation."),
            ],
        })
        assert turn.needs_followup
        assert [g.rating for g in turn.grades] == ["good", "again"]
        assert all(g.applied and g.next_due for g in turn.grades)
        assert not any(ch in g.next_due for g in turn.grades for ch in "\u2068\u2069")

        after = col.get_card(target)
        assert after.memory_state is not None, "FSRS memory state should be set"
        assert after.reps == 1
        revlog = col.db.list("select ease from revlog where cid = ?", target)
        assert revlog == [3], revlog  # Good button
        assert col.db.list("select ease from revlog where cid = ?", second) == [1]

        # Tool results went back in one user message, with replacement cards.
        last = sess.messages[-1]
        assert last["role"] == "user"
        results = [b for b in last["content"] if b["type"] == "tool_result"]
        assert len(results) == 3 and not any(r.get("is_error") for r in results)
        assert len(sess.working) == 3, "working set topped up"
        assert notes.get(did).startswith("Confuses")

        # Grading a card that isn't in the working set is reported, not applied.
        turn = sess.apply_response({"stop_reason": "tool_use", "content": [tool_use(4, "grade_card", card_id=12345, rating="easy", evidence="x")]})
        assert sess.messages[-1]["content"][0]["is_error"] is True
        assert not turn.grades

        # A refusal leaves history ending on a user turn; the next student
        # message merges into it so roles still alternate.
        n = len(sess.messages)
        turn = sess.apply_response({"stop_reason": "refusal", "content": [], "stop_details": {"category": "bio"}})
        assert turn.notice and len(sess.messages) == n
        sess.add_student_message("skip")
        assert len(sess.messages) == n and sess.messages[-1]["content"][-1]["text"] == "skip"
        roles = [m["role"] for m in sess.messages]
        assert all(a != b for a, b in zip(roles, roles[1:])), roles

        # Notes carry into the next session's prompt.
        sess2 = S.TutorSession(col, did, S.Settings(), notes)
        assert "Confuses hydrolysis" in sess2.system
        col.close()


def test_grade_purity_undo_and_notes_guard():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        notes = S.NotesStore(os.path.join(tmp, "user_files", "notes.json"))
        sess = S.TutorSession(col, did, S.Settings(working_set_size=3), notes)
        assert sess.start()
        a, b = list(sess.working)[:2]

        # A hint makes it Again, whatever the model proposed.
        ev, msg, _ = sess.record_grade(a, "easy", "Got there with a hint.", {"hints_used": 1})
        assert ev.rating == "again" and ev.details["capped_from"] == "easy" and "hints" in msg
        assert col.db.list("select ease from revlog where cid = ?", a) == [1]
        # Understanding the tutor couldn't verify caps it at Hard.
        ev, msg, _ = sess.record_grade(b, "good", "Recited it.", {"understanding_verified": False})
        assert ev.rating == "hard" and ev.details["capped_from"] == "good"
        assert col.db.list("select ease from revlog where cid = ?", b) == [2]

        # Undo the last grade: Anki's schedule and revlog go back; the card returns.
        ok, msg = sess.undo_last_grade()
        assert ok, msg
        assert col.db.list("select ease from revlog where cid = ?", b) == []
        assert b in sess.working and sess.tally["hard"] == 0
        assert sess.undo_last_grade()[0] is False  # one step only

        # Notes: an empty or tiny replacement can't wipe what's saved.
        assert sess.save_notes("Confuses hydrolysis and condensation; mixes up Km and Vmax.") == "Notes saved."
        assert "not saved" in sess.save_notes("")
        assert "not saved" in sess.save_notes("ok")
        assert notes.get(did).startswith("Confuses")
        col.close()


def test_practice_mode_when_nothing_due():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        # Study everything once with Good so nothing is due today.
        sess = S.TutorSession(col, did, S.Settings(working_set_size=10), S.NotesStore(os.path.join(tmp, "n.json")))
        sess.start()
        for cid in list(sess.working):
            sess.answer_card(sess.cards.pop(cid), "easy")
            sess.working.pop(cid)
        assert sess.counts() == {"new": 0, "learning": 0, "review": 0}

        sess = S.TutorSession(col, did, S.Settings(working_set_size=2), S.NotesStore(os.path.join(tmp, "n.json")))
        assert sess.start()
        assert sess.practice_mode and len(sess.working) == 2
        cid = next(iter(sess.working))
        reps = col.get_card(cid).reps
        turn = sess.apply_response({"stop_reason": "tool_use", "content": [tool_use(1, "grade_card", card_id=cid, rating="hard", evidence="ok")]})
        assert turn.grades[0].applied is False
        assert col.get_card(cid).reps == reps, "practice must not change the schedule"
        col.close()


def test_html_to_text():
    assert S.html_to_text("CO<sub>2</sub> and x<sup>2</sup>") == "CO₂ and x²"
    assert S.html_to_text("<div>a</div><div>b&nbsp;&amp; c</div>") == "a\nb & c"
    assert S.html_to_text('<img src="cell.png"> label') == "[image: cell.png] label"
    assert S.image_names('<img src="a.png"><img src="https://x/y.png">') == ["a.png"]



def test_claude_code_session_flow():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        notes = S.NotesStore(os.path.join(tmp, "n.json"))
        sess = S.ClaudeCodeSession(col, did, S.Settings(working_set_size=2), notes)
        assert sess.start()
        assert "no app tools" in sess.system
        blocks, sid, resume = sess.build_turn()
        prompt = blocks[0]["text"]
        assert "<anki_cards>" in prompt and not resume
        sess.turn_sent()

        a, b = list(sess.working)
        turn = sess.apply_structured({"message": "What does an enzyme do?", "grades": [], "notes": ""})
        assert turn.texts == ["What does an enzyme do?"] and not turn.needs_followup

        sess.add_student_message("speeds up reactions")
        blocks, sid2, resume = sess.build_turn()
        assert resume and sid2 == sid and blocks == [{"type": "text", "text": "Student: speeds up reactions"}]
        sess.turn_sent()

        # Grading one of two cards: no follow-up, confirmation queued for next turn.
        turn = sess.apply_structured({"message": "Next: ...?", "grades": [{"card_id": a, "rating": "good", "evidence": "ok"}], "notes": "weak on Vmax"})
        assert [g.rating for g in turn.grades] == ["good"] and not turn.needs_followup
        assert col.db.list("select ease from revlog where cid = ?", a) == [3]
        assert notes.get(did) == "weak on Vmax"
        sess.add_student_message("x")
        prompt = sess.build_turn()[0][0]["text"]
        assert prompt.startswith("<anki_app>") and f"Card {a} recorded as good" in prompt and "Student: x" in prompt
        sess.turn_sent()

        # Grading everything it had triggers a follow-up turn with the new cards.
        in_play = list(sess.working)
        turn = sess.apply_structured({"message": "", "grades": [{"card_id": c, "rating": "hard", "evidence": "e"} for c in in_play], "notes": ""})
        assert turn.needs_followup
        prompt = sess.build_turn()[0][0]["text"]
        assert "<anki_cards>" in prompt and "Student:" not in prompt

        # Bad grades are reported back, not applied.
        turn = sess.apply_structured({"message": "m", "grades": [{"card_id": 999, "rating": "easy", "evidence": ""}], "notes": ""})
        assert not turn.grades
        col.close()


def test_claude_code_runner_arguments():
    from addon.claude_code import ClaudeCodeRunner
    from addon.claude import ClaudeError

    with tempfile.TemporaryDirectory() as tmp:
        fake = os.path.join(tmp, "claude")
        log = os.path.join(tmp, "args.json")
        with open(fake, "w") as f:
            f.write(f"""#!{sys.executable}
import json, os, sys
msg = json.loads(sys.stdin.readline())
content = msg["message"]["content"]
json.dump({{"argv": sys.argv[1:], "content": content, "key": os.environ.get("ANTHROPIC_API_KEY")}}, open({log!r}, "w"))
print(json.dumps({{"type": "system", "subtype": "init"}}))
if "LOGIN" in content[0]["text"]:
    print(json.dumps({{"type": "result", "is_error": True, "result": "Not logged in · Please run /login"}}))
else:
    print(json.dumps({{"type": "result", "is_error": False, "structured_output": {{"message": "hi", "grades": [], "notes": ""}}}}))
""")
        os.chmod(fake, 0o755)
        os.environ["ANTHROPIC_API_KEY"] = "sk-should-not-leak"
        try:
            runner = ClaudeCodeRunner(fake, "claude-opus-5-5", os.path.join(tmp, "wd"))
            text = lambda t: [{"type": "text", "text": t}]
            image = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}}
            assert runner.run("SYS", text("hello") + [image], "abc", False) == {"message": "hi", "grades": [], "notes": ""}
            seen = json.load(open(log))
            argv = seen["argv"]
            assert seen["content"] == text("hello") + [image] and seen["key"] is None
            assert argv[argv.index("--input-format") + 1] == "stream-json"
            assert argv[argv.index("--session-id") + 1] == "abc" and "--resume" not in argv
            assert argv[argv.index("--tools") + 1] == "" and argv[argv.index("--system-prompt") + 1] == "SYS"
            assert "--allowedTools" not in argv
            runner.run("SYS", text("again"), "abc", True, web=True)
            argv = json.load(open(log))["argv"]
            assert argv[argv.index("--resume") + 1] == "abc"
            assert argv[argv.index("--tools") + 1] == "WebSearch,WebFetch"
            assert argv[argv.index("--allowedTools") + 1] == "WebSearch,WebFetch"
            try:
                runner.run("SYS", text("LOGIN"), "abc", True)
                raise AssertionError("expected ClaudeError")
            except ClaudeError as e:
                assert "sign in" in str(e)
        finally:
            del os.environ["ANTHROPIC_API_KEY"]



def png(width: int, height: int) -> bytes:
    """A valid white PNG of the given size."""
    import struct
    import zlib

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    raw = b"".join(b"\x00" + b"\xff" * (3 * width) for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def add_heart(col: Collection, did: int) -> int:
    col.media.write_data("heart.png", png(400, 300))
    col.media.write_data("heart_labelled.png", png(3600, 2400))  # larger than Claude sees
    note = col.new_note(col.models.by_name("Basic"))
    note["Front"] = 'Name chamber X <img src="heart.png">'
    note["Back"] = 'Left ventricle <img src="heart_labelled.png">'
    col.add_note(note, did)
    return note.cards()[0].id


def test_diagrams():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        cid = add_heart(col, did)

        for cls in (S.TutorSession, S.ClaudeCodeSession):
            sess = cls(col, did, S.Settings(working_set_size=10), S.NotesStore(os.path.join(tmp, "n.json")))
            assert sess.start()
            snap = sess.working[cid]
            assert snap.front_images == ["heart.png"] and snap.back_images == ["heart_labelled.png"]
            labels = [b["text"] for b in sess._image_blocks([snap]) if b["type"] == "text"]
            # Sizes are as Claude sees them: the big one is downscaled.
            assert labels == [f"Image heart.png (400×300 px) from the front of card {cid}:",
                              f"Image heart_labelled.png (2352×1568 px) from the back of card {cid}:"], labels
            assert "show_diagram" in sess.system and "occlusion" in sess.system

        # Claude Code: images ride along with the first turn and can be shown.
        blocks = sess.build_turn()[0]
        assert [b["type"] for b in blocks].count("image") == 2
        other = next(c for c in sess.working if c != cid)
        none = {"card_id": 0, "image": "", "occlusions": []}
        reply = lambda show, grades=(): {"message": "m", "grades": list(grades), "notes": "", "show_diagram": show, "sources": []}
        turn = sess.apply_structured(reply({"card_id": cid, "image": "", "occlusions": []}))
        assert turn.shows == [{"card_id": cid, "images": [{"name": "heart.png", "masks": []}]}]
        turn = sess.apply_structured(reply({"card_id": cid, "image": "", "occlusions": []}))
        assert not turn.shows, "the same view is not repeated"
        turn = sess.apply_structured(reply({"card_id": other, "image": "", "occlusions": []}))
        assert not turn.shows and "no diagram" in sess.pending_app[-1]

        # The back (answer) diagram can't be shown uncovered before grading...
        turn = sess.apply_structured(reply({"card_id": cid, "image": "heart_labelled.png", "occlusions": []}))
        assert not turn.shows and "Cover the answer" in sess.pending_app[-1]
        # ...but can with its labels covered. Boxes are in the 2352×1568 space
        # Claude sees; the page gets fractions of the image.
        boxes = [{"label": "A", "x": 235, "y": 157, "width": 470, "height": 157},
                 {"label": "B", "x": 2300, "y": 1500, "width": 200, "height": 200},  # runs off the edge: clipped
                 {"label": "C", "x": 5000, "y": 5000, "width": 10, "height": 10}]   # outside: dropped
        turn = sess.apply_structured(reply({"card_id": cid, "image": "heart_labelled.png", "occlusions": boxes}))
        (shown,) = turn.shows
        masks = shown["images"][0]["masks"]
        assert [m["label"] for m in masks] == ["A", "B"]
        a = masks[0]
        assert abs(a["x"] - (235 - 4) / 2352) < 1e-4 and abs(a["w"] - (470 + 8) / 2352) < 1e-4
        assert abs(a["y"] - (157 - 4) / 1568) < 1e-4
        assert masks[1]["x"] + masks[1]["w"] <= 1.0 and masks[1]["y"] + masks[1]["h"] <= 1.0
        # A different set of boxes on the same image is a new view.
        turn = sess.apply_structured(reply({"card_id": cid, "image": "heart_labelled.png", "occlusions": boxes[:1]}))
        assert len(turn.shows) == 1
        turn = sess.apply_structured(reply({"card_id": cid, "image": "nope.png", "occlusions": []}))
        assert not turn.shows and "no image nope.png" in sess.pending_app[-1]

        turn = sess.apply_structured(reply(none, [{"card_id": cid, "rating": "good", "evidence": "e"}]))
        g = turn.grades[0]
        assert g.front_images == ["heart.png"] and g.back_images == ["heart_labelled.png"]
        # After grading, the labelled diagram may be shown whole.
        turn = sess.apply_structured(reply({"card_id": cid, "image": "heart_labelled.png", "occlusions": []}))
        assert turn.shows and turn.shows[0]["images"][0]["masks"] == []

        # API mode: the show_diagram tool.
        api = S.TutorSession(col, did, S.Settings(working_set_size=10), S.NotesStore(os.path.join(tmp, "n.json")))
        api.start()
        tools = {t["name"]: t for t in api.build_request()["tools"]}
        assert set(tools["show_diagram"]["input_schema"]["required"]) == {"card_id", "image", "occlusions"}
        turn = api.apply_response({"stop_reason": "tool_use", "content": [
            tool_use(1, "show_diagram", card_id=cid, image="heart.png", occlusions=[{"label": "X", "x": 10, "y": 10, "width": 50, "height": 20}])]})
        assert turn.shows and turn.shows[0]["images"][0]["masks"][0]["label"] == "X" and turn.needs_followup
        turn = api.apply_response({"stop_reason": "tool_use", "content": [
            tool_use(2, "show_diagram", card_id=cid, image="heart_labelled.png", occlusions=[])]})
        assert not turn.shows and api.messages[-1]["content"][0]["is_error"]
        col.close()


def test_occlusion_boxes_dont_overlap():
    # The layout from a real session: labels A and B stacked at the top left,
    # D on its own. A's and B's boxes ran into each other.
    boxes = [[62, 90, 248, 117, "A"], [82, 112, 186, 141, "B"], [73, 601, 208, 632, "D"]]
    out = S.separate_boxes(boxes)
    a, b, d = out
    assert a[3] + S.MASK_GAP <= b[1] + 1e-9, (a, b)          # A now ends above B
    assert a[:3] == [62, 90, 248] and b[0::2][:2] == [82, 186]  # only the shared edge moved
    assert d == boxes[2]                                     # untouched
    for i in range(len(out)):
        for j in range(i + 1, len(out)):
            p, q = out[i], out[j]
            assert min(p[2], q[2]) <= max(p[0], q[0]) or min(p[3], q[3]) <= max(p[1], q[1])

    # Side by side: split left/right. Far apart: left alone.
    l, r = S.separate_boxes([[0, 0, 60, 20], [50, 2, 120, 22]])
    assert l[2] < r[0] and l[1] == 0 and r[3] == 22
    assert S.separate_boxes([[0, 0, 10, 10], [50, 50, 60, 60]]) == [[0, 0, 10, 10], [50, 50, 60, 60]]


def test_onigiri_theme():
    from addon import theme

    with tempfile.TemporaryDirectory() as tmp:
        assert theme.page_css(tmp, "User 1") == ""  # no Onigiri: tutor.css's own defaults
        base = os.path.join(tmp, "1011095603", "user_files")
        os.makedirs(base)
        with open(os.path.join(tmp, "1011095603", "meta.json"), "w") as f:
            json.dump({"name": "Onigiri (by Peace)"}, f)
        with open(os.path.join(base, "settings_User 1.json"), "w") as f:
            json.dump({"colors": {"light": {"--accent-color": "#33AEBF", "--bg": "#ffffff", "--border": "#e3e4e7",
                                            "--fg": "red; } body { display: none"},
                                  "dark": {"--accent-color": "#33AEBF", "--canvas-inset": "#202020"}}}, f)
        out = theme.page_css(tmp, "User 1")
        assert ":root { --accent: #33AEBF; --bg: #ffffff; --line: color-mix(in srgb, #e3e4e7 64%, transparent); }" in out
        assert ".night-mode { --accent: #33AEBF; --panel: #202020; }" in out
        assert "display: none" not in out  # only plain colours get through
        assert theme.page_css(tmp, "Someone else") == ""


def test_image_sizes():
    from addon.images import image_size, resized_size, vision_limits

    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "a.png")
        with open(path, "wb") as f:
            f.write(png(1234, 567))
        assert image_size(path) == (1234, 567)
    assert resized_size(1920, 1080, 1568, 1568) == (1456, 819)  # the API's documented examples
    assert resized_size(1075, 1520, 1568, 1568) == (924, 1307)
    assert vision_limits("claude-opus-5-5") == (2576, 4784)
    assert vision_limits("opus") == (2576, 4784)
    assert vision_limits("claude-haiku-4-5") == (1568, 1568)
    assert vision_limits("claude-sonnet-4-6") == (1568, 1568)
    assert vision_limits("claude-opus-4-8") == (2576, 4784)


def test_answer_modes():
    from addon.sources import SourceStore

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        store = SourceStore(os.path.join(tmp, "sources"))
        settings = S.Settings(working_set_size=2)
        sess = S.TutorSession(col, did, settings, S.NotesStore(os.path.join(tmp, "n.json")), store)
        sess.start()
        body = sess.build_request()
        assert {"web_search", "web_fetch"} <= {t["name"] for t in body["tools"]}
        assert "Answer mode: flashcard + your sources + the internet" in body["system"]
        assert "the flashcard is always the anchor" in body["system"]

        settings.answer_mode = "card"
        body = sess.build_request()
        assert not {"web_search", "web_fetch"} & {t["name"] for t in body["tools"]}
        assert "Answer mode: flashcard only" in body["system"]
        assert body["system"].startswith(sess.base_system)

        settings.answer_mode = "sources"
        body = sess.build_request()
        assert not {"web_search", "web_fetch"} & {t["name"] for t in body["tools"]}
        assert "flashcard + your sources" in body["system"] and "not added any sources" in body["system"]

        # Sources on the parent deck reach a session on the subdeck, once.
        parent = col.decks.id("OCR A Level Biology A (H420)")
        store.add_text(parent, "Spec notes", "Enzymes are biological catalysts. Q10 is about 2.")
        sess.refresh_sources()
        assert "not added any sources" not in sess.system
        sess.add_student_message("hello")
        texts = [b.get("text", "") for b in sess.messages[-1]["content"]]
        assert any('<source name="Spec notes" kind="text">' in t for t in texts), texts
        sess.add_student_message("again")
        assert sum("<deck_sources>" in b.get("text", "") for m in sess.messages for b in m["content"] if isinstance(b, dict)) == 1

        # In card mode they are not sent.
        cc = S.ClaudeCodeSession(col, did, S.Settings(working_set_size=2, answer_mode="card"), S.NotesStore(os.path.join(tmp, "n.json")), store)
        cc.start()
        assert not cc.build_turn()[0][0]["text"].startswith("<deck_sources>")
        cc2 = S.ClaudeCodeSession(col, did, S.Settings(working_set_size=2, answer_mode="sources"), S.NotesStore(os.path.join(tmp, "n.json")), store)
        cc2.start()
        assert cc2.build_turn()[0][0]["text"] == "<deck_sources>"

        # Cited text arrives in pieces; it is joined and its pages listed once.
        cite = {"type": "web_search_result_location", "url": "https://ocr.org.uk/spec", "title": "OCR spec", "cited_text": "x"}
        turn = sess.apply_response({"stop_reason": "end_turn", "content": [
            {"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {"query": "q"}},
            {"type": "web_search_tool_result", "tool_use_id": "srvtoolu_1", "content": []},
            {"type": "text", "text": "The spec says "},
            {"type": "text", "text": "enzymes are proteins", "citations": [cite]},
            {"type": "text", "text": ". What is an active site?", "citations": None},
        ]})
        assert turn.texts == ["The spec says enzymes are proteins. What is an active site?"]
        assert turn.sources == [{"url": "https://ocr.org.uk/spec", "title": "OCR spec"}]
        assert not turn.needs_followup

        # A paused server-side search continues without the student.
        n = len(sess.messages)
        turn = sess.apply_response({"stop_reason": "pause_turn", "content": [
            {"type": "server_tool_use", "id": "srvtoolu_2", "name": "web_search", "input": {"query": "q"}}]})
        assert turn.needs_followup and len(sess.messages) == n + 1 and sess.messages[-1]["role"] == "assistant"

        # Claude Code: sources come in the reply.
        cc = S.ClaudeCodeSession(col, did, S.Settings(working_set_size=2), S.NotesStore(os.path.join(tmp, "n.json")))
        cc.start()
        turn = cc.apply_structured({"message": "m", "grades": [], "notes": "", "show_diagram": {"card_id": 0, "image": "", "occlusions": []},
                                    "sources": [{"title": "BBC Bitesize", "url": "https://www.bbc.co.uk/bitesize"}, {"title": "bad", "url": "javascript:x"}]})
        assert turn.sources == [{"url": "https://www.bbc.co.uk/bitesize", "title": "BBC Bitesize"}]
        col.close()


def scripted(replies):
    """A stand-in model for the controller: each call returns the next reply."""
    it = iter(replies)
    return {"kind": "custom", "structured": True, "call": lambda session: (lambda: next(it))}


def run_now(task, on_done):
    from concurrent.futures import Future

    fut = Future()
    try:
        fut.set_result(task())
    except Exception as e:
        fut.set_exception(e)
    on_done(fut)


def test_controller_events():
    from addon.controller import Controller

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        replies = [
            {"message": "What does an enzyme do?", "grades": [], "notes": "", "show_diagram": {"card_id": 0, "image": "", "occlusions": []}, "sources": []},
        ]
        ended = []
        ctrl = Controller(col, did, scripted(replies), S.Settings(working_set_size=2), S.NotesStore(os.path.join(tmp, "n.json")),
                          run_now, on_end=lambda c, how: ended.append(how))
        assert ctrl.start() is None
        kinds = [e["kind"] for e in ctrl.events]
        assert kinds == ["init", "busy", "busy", "message"], kinds
        assert ctrl.events[0]["mode"] == "web" and ctrl.events[0]["sources"] == 0

        # A late view replays everything, then follows.
        seen = []
        ctrl.subscribe(seen.append)
        assert [e["seq"] for e in seen] == [1, 2, 3, 4]
        cid = next(iter(ctrl.session.working))
        replies.append({"message": "Right. Next?", "grades": [{"card_id": cid, "rating": "good", "evidence": "ok"}], "notes": "",
                        "show_diagram": {"card_id": 0, "image": "", "occlusions": []}, "sources": []})
        assert ctrl.student_said("speeds up reactions") is None
        kinds = [e["kind"] for e in seen[4:]]
        assert kinds == ["message", "busy", "busy", "message", "grade", "stats"], kinds
        assert seen[4] == {"seq": 5, "kind": "message", "role": "student", "text": "speeds up reactions"}
        assert seen[-1]["tally"]["good"] == 1 and col.db.list("select ease from revlog where cid = ?", cid) == [3]

        assert ctrl.wait_events(len(ctrl.events), 0.01) == []
        ctrl.set_mode("card")
        assert ctrl.settings.answer_mode == "card" and seen[-1] == {"seq": len(ctrl.events), "kind": "mode", "mode": "card"}
        ctrl.set_mode("nonsense")
        assert ctrl.mode == "web"

        # Errors become notices; the session carries on.
        replies.append(RuntimeError("boom"))
        def failing(session):
            def task():
                raise RuntimeError("boom")
            return task
        ctrl.engine["call"] = failing
        ctrl.student_said("hello")
        assert seen[-1]["kind"] == "notice" and "boom" in seen[-1]["text"]

        ctrl.end("phone")
        assert ended == ["phone"] and ctrl.events[-1]["kind"] == "ended" and ctrl.events[-1]["graded"]
        assert ctrl.student_said("more") == "This session has ended."
        col.close()


def test_phone_server():
    import threading
    import urllib.request
    from urllib.error import HTTPError

    from addon.controller import Controller
    from addon.phone import PhoneServer, deck_tree

    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        add_heart(col, did)
        replies = [{"message": "Q1?", "grades": [], "notes": "", "show_diagram": {"card_id": 0, "image": "", "occlusions": []}, "sources": []}] * 5

        class Backend:
            token = "secret-token-123456"

            def __init__(self):
                self.ctrl = None

            def decks(self):
                return {"decks": deck_tree(col), "session": None, "sync": ""}

            def start(self, deck_id):
                self.ctrl = Controller(col, deck_id, scripted(list(replies)), S.Settings(working_set_size=2),
                                       S.NotesStore(os.path.join(tmp, "n.json")), run_now)
                return (self.ctrl, None) if self.ctrl.start() is None else (None, "nope")

            def controller(self, sid):
                return self.ctrl if self.ctrl and self.ctrl.id == sid else None

            def command(self, ctrl, name, arg):
                if name == "send":
                    return ctrl.student_said(arg)
                if name == "end":
                    ctrl.end("phone")

            def media_path(self, name):
                path = os.path.join(col.media.dir(), os.path.basename(name))
                return path if os.path.basename(name) == name and os.path.isfile(path) else None

        server = PhoneServer(Backend(), 0, host="127.0.0.1")
        server.start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        T = Backend.token

        def get(path, token=T):
            req = urllib.request.Request(base + path, headers={"X-Token": token} if token else {})
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, r.headers.get("Content-Type"), r.read()

        def post(path, body):
            req = urllib.request.Request(base + path, data=json.dumps(body).encode(), headers={"X-Token": T, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read())

        try:
            status, ctype, page = get("/", token=None)
            assert status == 200 and b'id="thread"' in page and b"phone.js" in page  # the shared session markup is in
            try:
                get("/api/decks", token="wrong")
                raise AssertionError("expected 403")
            except HTTPError as e:
                assert e.code == 403
            decks = json.loads(get("/api/decks")[2])["decks"]
            names = [d["name"] for d in decks]
            assert "OCR A Level Biology A (H420)" in names
            parent = decks[names.index("OCR A Level Biology A (H420)")]
            assert parent["children"][0]["name"] == "Enzymes" and parent["children"][0]["new"] == 7

            started = post("/api/start", {"deck_id": did})
            sid = started["session"]
            events = json.loads(get(f"/api/events?session={sid}&after=0")[2])["events"]
            assert [e["kind"] for e in events] == ["init", "busy", "busy", "message"]
            assert post("/api/cmd", {"session": sid, "name": "send", "arg": "an answer"})["error"] is None
            more = json.loads(get(f"/api/events?session={sid}&after=4")[2])["events"]
            assert more[0]["text"] == "an answer"

            # Long polling: a request waits until something happens.
            result = {}
            t = threading.Thread(target=lambda: result.update(json.loads(get(f"/api/events?session={sid}&after={more[-1]['seq']}")[2])))
            t.start()
            post("/api/cmd", {"session": sid, "name": "end"})
            t.join(10)
            assert result["ended"] and result["events"][-1]["kind"] == "ended"

            # Media: images only, by plain file name, with the token.
            status, ctype, data = get("/media/heart.png?t=" + T, token=None)
            assert status == 200 and ctype == "image/png" and data[:4] == b"\x89PNG"
            for bad in ("/media/..%2Fcollection.anki2", "/media/nothere.png"):
                try:
                    get(bad)
                    raise AssertionError("expected 404 for " + bad)
                except HTTPError as e:
                    assert e.code == 404
            assert json.loads(get("/manifest.webmanifest?t=abc", token=None)[2])["start_url"] == "/?t=abc"
        finally:
            server.stop()
        col.close()


if __name__ == "__main__":
    test_html_to_text()
    test_session_grades_cards_through_fsrs()
    test_practice_mode_when_nothing_due()
    test_claude_code_session_flow()
    test_claude_code_runner_arguments()
    test_diagrams()
    test_occlusion_boxes_dont_overlap()
    test_onigiri_theme()
    test_image_sizes()
    test_answer_modes()
    test_controller_events()
    test_phone_server()
    print("all tests passed")

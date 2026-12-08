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
        assert {t["name"] for t in body["tools"]} == {"grade_card", "save_tutor_notes", "show_diagram"}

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
        assert "no tools" in sess.system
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
            runner.run("SYS", text("again"), "abc", True)
            argv = json.load(open(log))["argv"]
            assert argv[argv.index("--resume") + 1] == "abc"
            try:
                runner.run("SYS", text("LOGIN"), "abc", True)
                raise AssertionError("expected ClaudeError")
            except ClaudeError as e:
                assert "sign in" in str(e)
        finally:
            del os.environ["ANTHROPIC_API_KEY"]



PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de"
    "0000000c4944415408d763f8cfc0000003010100c9fe92ef0000000049454e44ae426082"
)


def test_diagrams():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        col.media.write_data("heart.png", PNG_1PX)
        col.media.write_data("heart_labelled.png", PNG_1PX)
        note = col.new_note(col.models.by_name("Basic"))
        note["Front"] = 'Name chamber X <img src="heart.png">'
        note["Back"] = 'Left ventricle <img src="heart_labelled.png">'
        col.add_note(note, did)
        cid = note.cards()[0].id

        for cls in (S.TutorSession, S.ClaudeCodeSession):
            sess = cls(col, did, S.Settings(working_set_size=10), S.NotesStore(os.path.join(tmp, "n.json")))
            assert sess.start()
            snap = sess.working[cid]
            assert snap.front_images == ["heart.png"] and snap.back_images == ["heart_labelled.png"]
            labels = [b["text"] for b in sess._image_blocks([snap]) if b["type"] == "text"]
            assert labels == [f"Image heart.png from the front of card {cid}:", f"Image heart_labelled.png from the back of card {cid}:"]
            assert "show_diagram" in sess.system

        # Claude Code: images ride along with the first turn and can be shown.
        blocks = sess.build_turn()[0]
        assert [b["type"] for b in blocks].count("image") == 2
        other = next(c for c in sess.working if c != cid)
        turn = sess.apply_structured({"message": "What is X?", "grades": [], "notes": "", "show_diagram_card_id": cid})
        assert turn.shows == [{"card_id": cid, "images": ["heart.png"]}]
        turn = sess.apply_structured({"message": "again", "grades": [], "notes": "", "show_diagram_card_id": cid})
        assert not turn.shows, "a diagram is shown once"
        turn = sess.apply_structured({"message": "m", "grades": [], "notes": "", "show_diagram_card_id": other})
        assert not turn.shows and "no front diagram" in sess.pending_app[-1]
        turn = sess.apply_structured({"message": "m", "grades": [{"card_id": cid, "rating": "good", "evidence": "e"}], "notes": "", "show_diagram_card_id": 0})
        g = turn.grades[0]
        assert g.front_images == ["heart.png"] and g.back_images == ["heart_labelled.png"]

        # API mode: the show_diagram tool.
        api = S.TutorSession(col, did, S.Settings(working_set_size=10), S.NotesStore(os.path.join(tmp, "n.json")))
        api.start()
        with_img = next(c for c, s in api.working.items() if s.front_images) if any(s.front_images for s in api.working.values()) else None
        if with_img:
            turn = api.apply_response({"stop_reason": "tool_use", "content": [tool_use(1, "show_diagram", card_id=with_img)]})
            assert turn.shows and turn.needs_followup
        col.close()


if __name__ == "__main__":
    test_html_to_text()
    test_session_grades_cards_through_fsrs()
    test_practice_mode_when_nothing_due()
    test_claude_code_session_flow()
    test_claude_code_runner_arguments()
    test_diagrams()
    print("all tests passed")

"""Two-way sync for the offline app (addon/sync.py) on a real collection."""

from __future__ import annotations

import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

from test_engine import make_collection  # noqa: E402

from addon import bridge as B  # noqa: E402


def call(col, name, args=None, onigiri=None):
    out = B.handle(col, name, args or {}, sync=lambda: "", onigiri=onigiri)
    assert "error" not in out, out
    return out


def pull_all(col, decks=None, since=0):
    notes, after, first = [], None, True
    while first or after is not None:  # pages by note id, as the app does
        first = False
        page = call(col, "pull_notes", {"decks": decks or [], "since": since, "offset": 0, "after": after, "limit": 4})
        notes += page["notes"]
        after = page["after"]
    assert len({n["id"] for n in notes}) == len(notes)
    return notes


def test_pull_gives_decks_notes_and_history():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        col.set_config("fsrs", True)
        card = col.get_card(col.find_cards(f"did:{did}")[0])
        B.handle(col, "answer_card", {"card_id": card.id, "grade": 3}, sync=lambda: "")
        meta = call(col, "pull_meta", {}, onigiri=lambda: {"colors": {"light": {"--accent-color": "#33aebf"}}})
        assert meta["today"] == col.sched.today and meta["fsrs"] is True
        assert any(d["id"] == did for d in meta["decks"])
        conf = meta["configs"][0]
        assert conf["learnSteps"] == [1.0, 10.0] and conf["newPerDay"] == 20
        basic = next(m for m in meta["models"] if m["name"] == "Basic")
        assert basic["fields"] == ["Front", "Back"] and "{{Front}}" in basic["tmpls"][0]["q"]
        assert meta["daysAgo"] == {"0": 1}
        assert meta["onigiri"]["colors"]["light"]["--accent-color"] == "#33aebf"
        assert sorted(meta["noteIds"]) == sorted(col.db.list("select id from notes"))

        notes = pull_all(col, [did])
        assert len(notes) == 6  # paged 4 + 2
        reviewed = next(c for n in notes for c in n["cards"] if c["id"] == card.id)
        assert reviewed["type"] == 1 and "dueSecs" in reviewed and reviewed["lastReview"] > 0
        assert reviewed["s"] > 0 and 1 <= reviewed["d"] <= 10
        fresh = next(c for n in notes for c in n["cards"] if c["id"] != card.id)
        assert fresh["type"] == 0 and "pos" in fresh

        assert len(call(col, "pull_revlog", {"days": 30})["revlog"]) == 1
        # only what changed since a time
        assert pull_all(col, [did], since=int(time.time()) + 5) == []


def test_push_replays_offline_work_into_anki():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        col.set_config("fsrs", True)
        last_pull = int(time.time()) - 5
        cids = col.find_cards(f"did:{did}")
        a, b = col.get_card(cids[0]), col.get_card(cids[1])
        old_rev_ms = (int(time.time()) - 3 * 86400) * 1000

        # b was reviewed in Anki after the app's pull: Anki keeps its schedule
        B.handle(col, "answer_card", {"card_id": b.id, "grade": 3}, sync=lambda: "")
        b_due = col.get_card(b.id).due

        out = call(col, "push", {
            "lastPull": last_pull,
            "decks": [{"id": 555, "name": "Biology::Offline"}],
            "notesNew": [
                {"id": 9001, "kind": "basic", "did": 555, "f": ["Made offline", "Yes"], "tags": ["app"],
                 "cards": [{"id": 9101, "ord": 0, "did": 555}]},
                {"id": 9002, "kind": "cloze", "did": did, "f": ["{{c1::Mitochondria}} make {{c2::ATP}}", ""],
                 "cards": [{"id": 9201, "ord": 0}, {"id": 9202, "ord": 1}]},
                {"id": 9003, "kind": "socratic", "did": did, "f": ["Why?", "Because", "More"],
                 "cards": [{"id": 9301, "ord": 0}]},
            ],
            "notesEdit": [{"anki": a.nid, "f": ["Edited front", col.get_note(a.nid).fields[1]], "tags": ["edited"],
                           "mod": int(time.time())}],
            "cards": [
                {"id": a.id, "anki": a.id, "reviews": [
                    {"id": old_rev_ms, "ease": 3, "ivl": -600, "lastIvl": 0, "time": 8000, "type": 0},
                    {"id": old_rev_ms + 700_000, "ease": 3, "ivl": 3, "lastIvl": -600, "time": 6000, "type": 0}],
                 "state": {"type": 2, "queue": 2, "dueDays": 1, "ivl": 3, "reps": 2, "lapses": 0, "stepsLeft": 0,
                           "s": 3.1, "d": 5.2}},
                {"id": b.id, "anki": b.id, "reviews": [
                    {"id": old_rev_ms, "ease": 1, "ivl": -60, "lastIvl": 0, "time": 5000, "type": 0}],
                 "state": {"type": 1, "queue": 1, "dueSecs": int(time.time()) + 60, "reps": 1, "stepsLeft": 2}},
                {"id": 9101, "new": True, "reviews": [
                    {"id": old_rev_ms + 5, "ease": 4, "ivl": 4, "lastIvl": 0, "time": 3000, "type": 0}],
                 "state": {"type": 2, "queue": 2, "dueDays": 2, "ivl": 4, "reps": 1, "s": 8.3, "d": 3.0}},
                {"id": 9201, "new": True, "flags": 2, "did": 555},
            ],
        })
        assert out["notesAdded"] == 3 and out["notesEdited"] == 1
        assert out["reviews"] == 4
        assert out["conflicts"] == [{"card": b.id, "kept": "anki"}]

        # a: the app's schedule and memory, the reviews at their real times
        a = col.get_card(a.id)
        assert a.type == 2 and a.queue == 2 and a.ivl == 3 and a.due == col.sched.today + 1
        assert abs(a.memory_state.stability - 3.1) < 1e-3 and abs(a.memory_state.difficulty - 5.2) < 1e-3
        assert col.db.list("select id from revlog where cid=? order by id", a.id) == [old_rev_ms, old_rev_ms + 700_000]
        assert col.get_note(a.nid).fields[0] == "Edited front" and col.get_note(a.nid).tags == ["edited"]
        # b: Anki's own schedule kept, the offline review still recorded
        assert col.get_card(b.id).due == b_due
        assert col.db.scalar("select count() from revlog where cid=?", b.id) == 2

        new_deck = out["decks"]["555"]
        assert col.decks.name(new_deck) == "Biology::Offline"
        made = out["notes"]["9001"]
        c9101 = col.get_card(made["cards"]["9101"])
        assert c9101.did == new_deck and c9101.ivl == 4 and c9101.due == col.sched.today + 2
        cloze = out["notes"]["9002"]["cards"]
        assert len(cloze) == 2
        c9201 = col.get_card(cloze["9201"])
        assert c9201.flags == 2 and c9201.did == new_deck
        assert col.get_note(out["notes"]["9003"]["nid"]).note_type()["name"] == "Socratic Card"

        # pushing the same reviews again adds nothing
        again = call(col, "push", {"cards": [{"id": a.id, "anki": a.id, "reviews": [
            {"id": old_rev_ms, "ease": 3, "ivl": -600, "lastIvl": 0, "time": 8000, "type": 0}]}]})
        assert again["reviews"] == 0

        # deletions
        gone = call(col, "push", {"notesDelete": [out["notes"]["9003"]["nid"]], "decksDelete": []})
        assert gone["deleted"] == 1


def test_media_is_read_safely():
    with tempfile.TemporaryDirectory() as tmp:
        col, _ = make_collection(tmp)
        with open(os.path.join(col.media.dir(), "cell.png"), "wb") as f:
            f.write(b"\x89PNG fake")
        assert call(col, "media", {"name": "cell.png"})["data"]
        assert call(col, "media", {"name": "nope.png"})["missing"]
        assert "error" in B.handle(col, "media", {"name": "../secret"}, sync=lambda: "")


def test_push_presets_note_types_retype_and_media():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        conf_id = col.decks.get(did)["conf"]
        # a preset edited in the app, and a new one given to the deck
        out = call(col, "push", {"presets": [
            {"id": "a%d" % conf_id, "anki": conf_id, "name": "Edited", "newPerDay": 7, "learnSteps": [2, 15], "retention": 0.85,
             "newGather": 4, "reviewSort": 7, "easyDays": [1, 1, 1, 1, 1, 0.5, 0], "w": [0.3] * 21, "leechAction": "suspend"},
            {"id": 555, "anki": None, "name": "Made here", "revPerDay": 50}],
            "decks": [{"id": did, "anki": did, "name": col.decks.get(did)["name"], "conf": 555, "desc": "About this deck"}]})
        edited = col.decks.get_config(conf_id)
        assert edited["name"] == "Edited" and edited["new"]["perDay"] == 7 and edited["new"]["delays"] == [2.0, 15.0]
        assert edited["newGatherPriority"] == 4 and edited["reviewOrder"] == 7 and edited["easyDaysPercentages"][6] == 0
        assert len(edited["fsrsParams6"]) == 21 and edited["lapse"]["leechAction"] == 0
        made = out["presets"]["555"]
        assert col.decks.get(did)["conf"] == made and col.decks.get_config(made)["rev"]["perDay"] == 50
        assert col.decks.get(did)["desc"] == "About this deck"
        meta = call(col, "pull_meta", {})
        assert next(c for c in meta["configs"] if c["id"] == conf_id)["newGather"] == 4

        # a note type made in the app, used by a new note
        out = call(col, "push", {"models": [{"key": "m1", "anki": None, "name": "Vocab", "cloze": False, "css": ".card{}",
            "fields": [{"name": "Word", "ord": None}, {"name": "Meaning", "ord": None}],
            "tmpls": [{"name": "Forward", "q": "{{Word}}", "a": "{{Meaning}}", "ord": None},
                      {"name": "Back", "q": "{{Meaning}}", "a": "{{Word}}", "ord": None}]}]})
        vocab = out["models"]["m1"]
        out = call(col, "push", {"notesNew": [{"id": 9, "ankiMid": vocab, "did": did, "f": ["chat", "cat"], "tags": [],
                                               "cards": [{"id": 91, "ord": 0, "did": did}, {"id": 92, "ord": 1, "did": did}]}]})
        nid = out["notes"]["9"]["nid"]
        assert len(col.get_note(nid).cards()) == 2
        # fields reordered and one added, matched by position
        call(col, "push", {"models": [{"key": "a%d" % vocab, "anki": vocab, "name": "Vocab", "cloze": False, "css": "",
            "fields": [{"name": "Meaning", "ord": 1}, {"name": "Word", "ord": 0}, {"name": "Example", "ord": None}],
            "tmpls": [{"name": "Forward", "q": "{{Word}}", "a": "{{Meaning}}", "ord": 0}]}]})
        note = col.get_note(nid)
        assert note.fields == ["cat", "chat", ""] and len(col.models.get(vocab)["tmpls"]) == 1

        # a Basic note moved to Cloze
        basic = col.models.by_name("Basic")
        bn = col.new_note(basic)
        bn.fields = ["{{c1::x}} y", "z"]
        col.add_note(bn, did)
        out = call(col, "push", {"retype": [{"fromAnki": basic["id"], "to": "cloze", "toAnki": None, "toKind": "cloze",
                                             "fields": [0, 1], "tmpls": [], "notes": [bn.id]}]})
        assert out["retyped"] == 1 and col.get_note(bn.id).note_type()["name"] == "Cloze"

        # a stock type made by kind: Image Occlusion and type-in
        out = call(col, "push", {"notesNew": [
            {"id": 10, "kind": "io", "did": did, "f": ["{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2:oi=1}}", '<img src="pic.png">', "", "", ""], "tags": [],
             "cards": [{"id": 101, "ord": 0, "did": did}]},
            {"id": 11, "kind": "typein", "did": did, "f": ["Q", "A"], "tags": [], "cards": [{"id": 111, "ord": 0, "did": did}]}],
            "media": [{"name": "pic.png", "data": "iVBORw0KGgo="}, {"name": "../evil.png", "data": "AA=="}]})
        assert col.get_note(out["notes"]["10"]["nid"]).note_type()["name"] == "Image Occlusion"
        assert col.get_note(out["notes"]["11"]["nid"]).note_type()["name"] == "Basic (type in the answer)"
        assert out["media"] == {"pic.png": "pic.png"}
        assert os.path.isfile(os.path.join(col.media.dir(), "pic.png"))

        # empty cards and a deleted note type
        cid = out["notes"]["11"]["cards"]["111"]
        out = call(col, "push", {"cardsDelete": [cid], "modelsDelete": [vocab]})
        assert not col.db.scalar("select 1 from cards where id = ?", cid)
        assert out["modelsKept"] == [vocab]  # still has a note in Anki
        col.close()


def test_push_maps_new_cards_of_existing_notes():
    """A card the app made for a note Anki already has (a new template or a
    new cloze number) is created in Anki and its id sent back."""
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        cloze = col.models.by_name("Cloze")
        n = col.new_note(cloze)
        n.fields[0] = "{{c1::a}} b"
        col.add_note(n, did)
        assert len(n.cards()) == 1
        # the app added a second cloze and made card ord 1 locally
        out = call(col, "push", {
            "notesEdit": [{"anki": n.id, "f": ["{{c1::a}} {{c2::b}}", ""], "tags": [], "mod": 0}],
            "cards": [{"id": 777, "anki": None, "new": True, "nid": n.id, "ord": 1, "did": did, "flags": 0,
                       "state": {"type": 0, "queue": 0, "due": 5}},
                      {"id": 778, "anki": None, "new": True, "flags": 0}]})
        cid = out["cardIds"]["777"]
        assert col.get_card(cid).nid == n.id and col.get_card(cid).ord == 1
        assert "778" in out["missing"]


def test_push_new_note_with_guid_is_added_once():
    """A note the app sends with its guid (made for an .apkg the student
    already imported, or a push whose answer was lost) is mapped, not added
    twice, and its reviews are not written twice."""
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        before = col.note_count()
        batch = {"notesNew": [{"id": 9001, "guid": "osrTESTguid", "kind": "basic", "did": did, "f": ["q", "a"], "tags": [],
                               "cards": [{"id": 9101, "ord": 0, "did": did}]}],
                 "cards": [{"id": 9101, "new": True, "flags": 0, "did": did,
                            "reviews": [{"id": 1790000000000, "ease": 3, "ivl": 3, "lastIvl": 0, "time": 4000, "type": 0}],
                            "state": {"type": 2, "queue": 2, "ivl": 3, "dueDays": 3, "reps": 1, "lapses": 0}}]}
        first = call(col, "push", batch)
        second = call(col, "push", batch)
        assert col.note_count() == before + 1
        assert first["notes"]["9001"]["nid"] == second["notes"]["9001"]["nid"]
        assert second["notes"]["9001"]["cards"]["9101"] == first["notes"]["9001"]["cards"]["9101"]
        assert second.get("notesKnown") == 1
        nid = first["notes"]["9001"]["nid"]
        assert col.get_note(nid).guid == "osrTESTguid"
        assert col.db.scalar("select count() from revlog where id = 1790000000000") == 1
        pulled = call(col, "pull_notes", {})
        assert any(n["guid"] == "osrTESTguid" for n in pulled["notes"])


def test_push_conflicts_use_latest_review_and_keep_card_edits():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        col.set_config("fsrs", True)
        last_pull = int(time.time()) - 600
        cids = col.find_cards(f"did:{did}")
        a, b = col.get_card(cids[0]), col.get_card(cids[1])
        other = col.decks.id("Biology::Moved")
        now_ms = int(time.time() * 1000)

        # Both reviewed in Anki after the app's pull.
        B.handle(col, "answer_card", {"card_id": a.id, "grade": 3}, sync=lambda: "")
        B.handle(col, "answer_card", {"card_id": b.id, "grade": 3}, sync=lambda: "")
        b_due = col.get_card(b.id).due
        anki_a_rev = col.db.scalar("select max(id) from revlog where cid = ?", a.id)

        out = call(col, "push", {
            "lastPull": last_pull,
            "cards": [
                # a: the app reviewed it before AND after Anki did: its newest review is the
                # latest, so the app's schedule stands
                {"id": a.id, "anki": a.id, "reviews": [
                    {"id": anki_a_rev - 60_000, "ease": 3, "ivl": -600, "lastIvl": 0, "time": 4000, "type": 0},
                    {"id": now_ms + 5_000, "ease": 3, "ivl": 9, "lastIvl": -600, "time": 4000, "type": 1}],
                 "state": {"type": 2, "queue": 2, "dueDays": 9, "ivl": 9, "reps": 3, "lapses": 0, "stepsLeft": 0,
                           "s": 9.0, "d": 5.0}},
                # b: the app's only review is older than Anki's: Anki's schedule stays, but the
                # app's flag and deck move still come over
                {"id": b.id, "anki": b.id, "flags": 3, "did": other, "reviews": [
                    {"id": now_ms - 120_000, "ease": 1, "ivl": -60, "lastIvl": 0, "time": 4000, "type": 0}],
                 "state": {"type": 1, "queue": 1, "dueSecs": int(time.time()) + 60, "reps": 1, "stepsLeft": 2}},
            ],
        })
        assert out["conflicts"] == [{"card": b.id, "kept": "anki"}]
        a = col.get_card(a.id)
        assert a.ivl == 9 and a.due == col.sched.today + 9
        b = col.get_card(b.id)
        assert b.due == b_due and b.flags == 3 and b.did == other


def test_independent_field_and_tag_edits_survive_retry():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        nid = col.find_notes(f"did:{did}")[0]
        n = col.get_note(nid)
        base = {"fields": list(n.fields), "tags": ["old"]}
        n.fields[1] = "Changed on computer"
        n.tags = ["old", "computer"]
        col.update_note(n)
        payload = {"lastPull": 1, "notesEdit": [{
            "anki": nid, "base": base, "f": ["Changed offline", *base["fields"][1:]],
            "tags": ["phone"], "mod": 1,
        }]}
        for _ in range(2):
            assert call(col, "push", payload)["conflicts"] == []
            result = col.get_note(nid)
            assert result.fields[:2] == ["Changed offline", "Changed on computer"]
            assert set(result.tags) == {"phone", "computer"}
        col.close()


def test_review_id_collision_retry():
    with tempfile.TemporaryDirectory() as tmp:
        col, did = make_collection(tmp)
        ids = col.find_cards(f"did:{did}")[:2]
        now = int(time.time() * 1000)
        payload = {"cards": [{"id": cid, "anki": cid, "reviews": [{"id": now, "ease": 3}]} for cid in ids]}
        assert call(col, "push", payload)["reviews"] == 2
        assert call(col, "push", payload)["reviews"] == 0
        col.close()

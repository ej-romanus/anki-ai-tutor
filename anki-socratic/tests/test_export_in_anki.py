"""What the app exports, opened by the real Anki: every card arrives with its text,
deck, tags, schedule, FSRS memory, flags and history, and Check Database is clean."""
import json, os, shutil, subprocess
import pytest

anki = pytest.importorskip("anki.collection")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(scope="module")
def exported(tmp_path_factory):
    if not shutil.which("node"):
        pytest.skip("needs node")
    out = tmp_path_factory.mktemp("export")
    subprocess.run(["node", os.path.join(ROOT, "tools/anki_compat/export.mjs"), str(out)], check=True)
    return out, json.loads((out / "want.json").read_text("utf8"))


def check(col, want, schedule=True):
    got = {}
    for cid in col.find_cards(""):
        c = col.get_card(cid); n = col.get_note(c.nid)
        got[(n.fields[0], c.ord)] = (c, n)
    assert len(got) == len(want["cards"])
    today = col.sched.today
    for w in want["cards"]:
        c, n = got[(w["fields"][0], w["ord"])]
        assert n.fields[: len(w["fields"])] == w["fields"]
        assert sorted(n.tags) == sorted(w["tags"])
        assert col.decks.name(c.did) == w["deck"]
        assert (c.type, c.queue, c.reps, c.lapses) == (w["type"], w["queue"], w["reps"], w["lapses"]), w
        assert c.user_flag() == w["flags"]
        assert c.ivl == w["ivl"]
        if w["dueIn"] is not None:
            assert c.due - today == w["dueIn"], w
            assert c.factor == w["factor"]
        if w["s"]:
            assert c.memory_state.stability == pytest.approx(w["s"], rel=0.01)
            assert c.memory_state.difficulty == pytest.approx(w["d"], rel=0.01)
        assert col.db.scalar("select count() from revlog where cid=?", c.id) == w["revs"]
        assert c.question() and c.answer()
    problems, ok = col.fix_integrity()
    assert ok, problems


@pytest.mark.parametrize("name", ["deck.apkg", "legacy.apkg"])
def test_apkg(exported, tmp_path, name):
    out, want = exported
    col = anki.Collection(str(tmp_path / "c.anki2"))
    try:
        col.import_anki_package(anki.ImportAnkiPackageRequest(package_path=str(out / name), options=anki.ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True)))
        check(col, want)
        # opening it a second time adds nothing
        col.import_anki_package(anki.ImportAnkiPackageRequest(package_path=str(out / name), options=anki.ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True)))
        assert col.card_count() == len(want["cards"])
    finally:
        col.close()


def test_colpkg(exported, tmp_path):
    out, want = exported
    path = str(tmp_path / "c.anki2")
    col = anki.Collection(path)
    backend = col._backend
    col.close(downgrade=False)
    backend.import_collection_package(col_path=path, backup_path=str(out / "all.colpkg"), media_folder=str(tmp_path / "c.media"), media_db=str(tmp_path / "c.mdb"))
    col = anki.Collection(path)
    try:
        check(col, want)
    finally:
        col.close()

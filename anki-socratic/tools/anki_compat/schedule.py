"""Writes tests/fixtures/anki_schedule.json: what real Anki does to a card for
each of the four grades, from many card states and deck options.
tests/anki_schedule.test.mjs checks the app's scheduler against it.

    python -m venv /tmp/av && /tmp/av/bin/pip install anki==26.11
    /tmp/av/bin/python tools/anki_compat/schedule.py

Anki picks a day at random inside a small range, so each state is asked for
IDS different cards and the lowest and highest interval are kept.
"""
import json, os, tempfile, time
from anki.collection import Collection

IDS = 150
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "tests", "fixtures", "anki_schedule.json")
TRAINED = [0.4072, 1.1829, 3.1262, 15.4722, 7.2102, 0.5316, 1.0651, 0.0234, 1.616,
           0.1544, 1.0824, 1.9813, 0.0953, 0.2975, 2.2042, 0.2407, 2.9466, 0.5034,
           0.6567, 0.1205, 0.3001]
CONFS = {
    "default": {},
    "one step": {"learn": [10]},
    "long steps": {"learn": [1, 10, 1440, 4320], "relearn": [10, 1440]},
    "one long step": {"learn": [2000], "relearn": [30]},
    "no steps": {"learn": [], "relearn": []},
    "80%": {"retention": 0.8},
    "95% trained": {"retention": 0.95, "w": TRAINED},
    "max 60": {"max": 60},
}
# type, step index, stability, difficulty, interval, days since last review
STATES = [[0, 0, None, None, 0, 0]]
for step in range(4):
    for s, d, gap in [(0.3, 7, 0), (2.3, 5, 0), (2.3, 5, 1), (12, 2, 0), (12, 2, 3)]:
        STATES.append([1, step, s, d, 0, gap])
for step in range(2):
    for s, d, ivl, gap in [(0.8, 8, 1, 0), (4, 7, 3, 0), (15, 6, 9, 1)]:
        STATES.append([3, step, s, d, ivl, gap])
for s, d, ivl, gap in [(1, 9, 1, 1), (3, 5, 3, 3), (3, 9.5, 3, 3), (8, 5, 8, 2), (8, 5, 8, 0), (8, 5, 8, 20),
                       (30, 5, 30, 30), (30, 9, 30, 30), (30, 5, 200, 30), (30, 5, 5, 30), (100, 3, 100, 90),
                       (100, 9, 100, 400), (900, 2, 900, 900), (40000, 1, 30000, 200)]:
    STATES.append([2, 0, s, d, ivl, gap])
# last intervals just below, at and above the next one
STATES += [[2, 0, 8, 5, ivl, 2] for ivl in range(9, 24)] + [[2, 0, 30, 5, ivl, 20] for ivl in range(36, 80, 3)]


def unwrap(st):
    n = st.normal
    kind = n.WhichOneof("kind")
    x = getattr(n, kind)
    if kind == "relearning":
        x = x.learning
    if kind in ("learning", "relearning"):
        return kind, x.scheduled_secs, x.remaining_steps, x.memory_state
    return kind, x.scheduled_days, 0, x.memory_state


def main():
    col = Collection(os.path.join(tempfile.mkdtemp(), "c.anki2"))
    col.set_config("fsrs", True)
    m = col.models.by_name("Basic")
    cards = []
    for i in range(IDS):
        n = col.new_note(m)
        n["Front"] = str(i)
        col.add_note(n, 1)
        cards.append(n.cards()[0])
    cases = []
    for name, o in CONFS.items():
        cf = col.decks.config_dict_for_deck_id(1)
        cf["new"]["delays"] = o.get("learn", [1, 10])
        cf["lapse"]["delays"] = o.get("relearn", [10])
        cf["desiredRetention"] = o.get("retention", 0.9)
        cf["rev"]["maxIvl"] = o.get("max", 36500)
        cf["fsrsParams6"] = o.get("w", [])
        col.decks.update_config(cf)
        for t, step, s, d, ivl, gap in STATES:
            steps = o.get("learn", [1, 10]) if t == 1 else o.get("relearn", [10])
            if t in (1, 3) and step >= max(1, len(steps)):
                continue
            got = {}
            for c0 in cards:
                c = col.get_card(c0.id)
                c.type, c.queue, c.ivl = t, {0: 0, 1: 1, 2: 2, 3: 1}[t], ivl
                c.factor = 2500 if t in (2, 3) else 0
                c.left = max(1, len(steps) - step) if t in (1, 3) else 0
                c.reps = 0 if t == 0 else 3
                now = int(time.time())
                c.due = now if t in (1, 3) else col.sched.today + ivl - gap if t == 2 else 1
                if s is None:
                    c.memory_state = None
                    c.last_review_time = None
                else:
                    c.memory_state = type(col.get_card(c0.id).memory_state or MS())(stability=s, difficulty=d)
                    c.last_review_time = now - gap * 86400 - 1
                col.update_card(c, skip_undo_entry=True)
                st = col._backend.get_scheduling_states(c.id)
                for g, k in enumerate(["again", "hard", "good", "easy"], 1):
                    kind, n, left, mem = unwrap(getattr(st, k))
                    e = got.setdefault(g, [kind, n, n, left, round(mem.stability, 4), round(mem.difficulty, 4)])
                    assert e[0] == kind
                    e[1], e[2] = min(e[1], n), max(e[2], n)
            cases.append([name, [t, step, s, d, ivl, gap], [got[g] for g in (1, 2, 3, 4)]])
    with open(OUT, "w") as f:
        f.write('{"confs": ' + json.dumps(CONFS) + ',\n"cases": [\n' + ",\n".join(json.dumps(c) for c in cases) + "\n]}\n")
    print(len(cases), "states")


from anki.cards import FSRSMemoryState as MS  # noqa: E402

if __name__ == "__main__":
    main()

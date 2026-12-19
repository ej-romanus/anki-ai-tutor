"""Writes tests/fixtures/fsrs_golden.json: memory states and intervals from
the official FSRS implementation (fsrs-rs, via fsrs-rs-python), which
tests/fsrs_golden.test.mjs checks the app's FSRS-6 code against.

Run again only to add cases or follow a new FSRS version:
    python -m venv /tmp/fv && /tmp/fv/bin/pip install fsrs-rs-python==0.9.3
    /tmp/fv/bin/python tools/fsrs_golden/generate.py
"""
import json, os, random
import fsrs_rs_python as F

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "tests", "fixtures", "fsrs_golden.json")

DEFAULT = list(F.DEFAULT_PARAMETERS)
# FSRS-5 style (no short-term power term, decay 0.5) and a trained-looking set
FSRS5 = DEFAULT[:19] + [0.0, 0.5]
TRAINED = [0.4072, 1.1829, 3.1262, 15.4722, 7.2102, 0.5316, 1.0651, 0.0234, 1.616,
           0.1544, 1.0824, 1.9813, 0.0953, 0.2975, 2.2042, 0.2407, 2.9466, 0.5034,
           0.6567, 0.1205, 0.3001]
SETS = {"default": DEFAULT, "fsrs5": FSRS5, "trained": TRAINED}
GAPS = [0, 0, 0, 1, 1, 2, 3, 5, 8, 13, 21, 40, 90, 200, 400]
RETENTIONS = [0.9, 0.8, 0.95]


def r6(x):
    return round(float(x), 6)


def main():
    rnd = random.Random(20261219)
    cases = []
    for name, w in SETS.items():
        model = F.FSRS(w)
        for i in range(40):
            n = rnd.randint(1, 12)
            reviews = []
            for j in range(n):
                g = rnd.choices([1, 2, 3, 4], weights=[2, 1, 6, 1])[0]
                reviews.append([g, 0 if j == 0 else rnd.choice(GAPS)])
            item = F.FSRSItem([F.FSRSReview(g, t) for g, t in reviews])
            states = model.historical_memory_states(item, None)
            last = states[-1]
            elapsed = rnd.choice(GAPS)
            ret = RETENTIONS[i % len(RETENTIONS)]
            ns = model.next_states(last, ret, elapsed)
            nxt = {}
            for k, g in (("again", 1), ("hard", 2), ("good", 3), ("easy", 4)):
                st = getattr(ns, k)
                nxt[str(g)] = {"s": r6(st.memory.stability), "d": r6(st.memory.difficulty),
                               "ivl": r6(st.interval)}
            cases.append({
                "params": name, "reviews": reviews,
                "states": [{"s": r6(s.stability), "d": r6(s.difficulty)} for s in states],
                "elapsed": elapsed, "retention": ret, "next": nxt,
            })
    out = {"source": "fsrs-rs-python 0.9.3 (fsrs-rs)", "params": SETS, "cases": cases}
    with open(OUT, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
        fh.write("\n")
    print("wrote", len(cases), "cases to", os.path.relpath(OUT))


if __name__ == "__main__":
    main()

"""Scores mac-app/SpeechHarness.swift's lines the way tests/speech.browser.cjs
scores the browser's: python3 speech_score.py <folder of .txt> < lines.jsonl"""
import json, os, re, statistics, sys


def words(s):
    return re.sub(r"[^a-z0-9' ]", " ", s.lower()).split()


def wrong(want, got):
    row = list(range(len(got) + 1))
    for i, w in enumerate(want):
        new = [i + 1]
        for j, g in enumerate(got):
            new.append(min(row[j] + (w != g), row[j + 1] + 1, new[j] + 1))
        row = new
    return row[-1]


rows = {}
for line in sys.stdin:
    if not line.startswith("{"):
        continue
    r = json.loads(line)
    name = os.path.splitext(os.path.basename(r["file"]))[0]
    want = open(os.path.join(sys.argv[1], name + ".txt")).read().strip()
    bad = wrong(words(want), words(r["text"]))
    print(f"{name}  first words {r['first']} ms, last word {r['end']} ms after the end was noticed, {bad}/{len(words(want))} wrong")
    if bad:
        print("   want", want, "\n   got ", r["text"])
    rows.setdefault(name.split("-")[0], []).append((bad, len(words(want)), r["first"], r["end"]))
assert rows, "nothing was heard"
for name, l in rows.items():
    wer = sum(x[0] for x in l) / sum(x[1] for x in l)
    print(f"RESULT apple {name}: {len(l)} recordings, {wer * 100:.1f}% of words wrong, first words after {statistics.median(x[2] for x in l)} ms, last word {statistics.median(x[3] for x in l)} ms after the end was noticed")
    assert wer < 0.15, name + " got worse"

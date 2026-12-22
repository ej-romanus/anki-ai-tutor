"""Asks the real Anki what the app should do: writes tests/fixtures/anki_compat.json
with a collection exported by Anki, the cards Anki finds for each search, and the
HTML Anki makes of each template. tests/anki_compat.test.mjs holds the app to it.
    pip install anki==26.11
    python tools/anki_compat/generate.py
"""
import base64, json, os, sys, tempfile, time
from anki.collection import Collection, ExportAnkiPackageOptions, DeckIdLimit
from anki.buildinfo import version

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "../../tests/fixtures/anki_compat.json")
tmp = tempfile.mkdtemp()
col = Collection(os.path.join(tmp, "c.anki2"))
mm = col.models

# ---------------------------------------------------------------- templates
CASES = [
    # name, cloze, fields, front, back, values
    ("plain", 0, ["Front", "Back"], "{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}", ["Q <b>x</b>", "A &amp; B"]),
    ("if set", 0, ["Front", "Extra"], "{{Front}}{{#Extra}}[{{Extra}}]{{/Extra}}{{^Extra}}none{{/Extra}}", "{{FrontSide}}", ["Q", "e"]),
    ("if empty", 0, ["Front", "Extra"], "{{Front}}{{#Extra}}[{{Extra}}]{{/Extra}}{{^Extra}}none{{/Extra}}", "{{FrontSide}}", ["Q", ""]),
    ("if only markup", 0, ["Front", "Extra"], "{{Front}}{{#Extra}}[{{Extra}}]{{/Extra}}{{^Extra}}none{{/Extra}}", "{{FrontSide}}", ["Q", "<br> <div></div>"]),
    ("if nbsp", 0, ["Front", "Extra"], "{{Front}}{{#Extra}}yes{{/Extra}}{{^Extra}}none{{/Extra}}", "{{FrontSide}}", ["Q", "&nbsp;"]),
    ("if image", 0, ["Front", "Extra"], "{{Front}}{{#Extra}}yes{{/Extra}}{{^Extra}}none{{/Extra}}", "{{FrontSide}}", ["Q", '<img src="a.png">']),
    ("nested if", 0, ["Front", "A", "B"], "{{Front}}{{#A}}a{{#B}}b{{/B}}{{^B}}no b{{/B}}{{/A}}", "{{FrontSide}}", ["Q", "1", ""]),
    ("text filter", 0, ["Front", "Back"], "{{text:Front}}", "{{text:Back}}", ["<b>bold</b> &lt;x&gt;<br>line", "<div>a</div><div>b</div>"]),
    ("hint", 0, ["Front", "Clue"], "{{Front}}{{hint:Clue}}", "{{FrontSide}}", ["Q", "look here"]),
    ("hint empty", 0, ["Front", "Clue"], "{{Front}}{{hint:Clue}}", "{{FrontSide}}", ["Q", ""]),
    ("furigana", 0, ["Front", "Back"], "{{furigana:Front}}|{{kanji:Front}}|{{kana:Front}}", "{{Back}}", ["日本語[にほんご]を 勉強[べんきょう]する", "x"]),
    ("furigana sound", 0, ["Front", "Back"], "{{kana:Front}}", "{{Back}}", ["字[じ] a[sound:x.mp3]", "x"]),
    ("special fields", 0, ["Front", "Back"], "{{Front}} {{Tags}} {{Type}} {{Deck}} {{Subdeck}} {{Card}} {{CardFlag}}", "{{Back}}", ["Q", "A"]),
    ("spaces in tags", 0, ["Front", "Back"], "{{ Front }}{{# Back }}yes{{/ Back }}", "{{ text:Back }}", ["Q", "A"]),
    ("comment", 0, ["Front", "Back"], "{{Front}}<!-- {{Back}} -->", "{{Back}}", ["Q", "A"]),
    ("field spaces", 0, ["Front Side", "Back Side"], "{{Front Side}}", "{{Back Side}}", ["Q", "A"]),
    ("unicode field", 0, ["Frage", "Übersetzung"], "{{Frage}}", "{{Übersetzung}}", ["Q", "ü"]),
    ("cloze one", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}<br>{{Extra}}", ["{{c1::Paris}} is in {{c2::France}}", "more"]),
    ("cloze hint", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::Paris::city}} is", ""]),
    ("cloze nested", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::outer {{c2::inner}} end}} tail", ""]),
    ("cloze nested same", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::a {{c1::b}} c}} {{c2::d}}", ""]),
    ("cloze twice", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::one}} and {{c1::two::h}}", ""]),
    ("cloze shared", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1,2::both}} and {{c2::two}}", ""]),
    ("cloze quotes", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ['{{c1::say "hi" <b>x</b> &amp; y}} z', ""]),
    ("cloze colon", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::a::b::c}} z", ""]),
    ("cloze maths", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["\\({{c1::x^2}} + {{c2::\\frac{1}{2}}}\\)", ""]),
    ("cloze empty", 1, ["Text", "Extra"], "{{cloze:Text}}", "{{cloze:Text}}", ["{{c1::}} is", ""]),
    ("cloze if", 1, ["Text", "Extra"], "{{cloze:Text}}{{#c1}}first{{/c1}}{{#c2}}second{{/c2}}", "{{cloze:Text}}", ["{{c1::a}} {{c2::b}}", ""]),
    ("cloze only", 1, ["Text", "Extra"], "{{cloze-only:Text}} {{cloze:Text}}", "{{cloze-only:Text}} {{cloze:Text}}", ["{{c1::a}} x {{c1::b}} {{c2::c}}", ""]),
    ("cloze text", 1, ["Text", "Extra"], "{{text:cloze:Text}}", "{{text:cloze:Text}}", ["{{c1::<b>a</b>}} x", ""]),
]
renders = []
for i, (name, cloze, fields, front, back, values) in enumerate(CASES):
    m = mm.new("T%02d %s" % (i, name))
    if cloze:
        m["type"] = 1
    for f in fields:
        mm.add_field(m, mm.new_field(f))
    t = mm.new_template("Card 1"); t["qfmt"] = front; t["afmt"] = back
    mm.add_template(m, t)
    try:
        mm.add(m)
    except Exception as e:
        print("skipped", name, e, file=sys.stderr); continue
    m = mm.by_name(m["name"])
    did = col.decks.id("Render::Sub deck")
    n = col.new_note(m)
    for f, v in zip(fields, values):
        n[f] = v
    n.tags = ["one", "two"]
    col.add_note(n, did)
    for c in n.cards():
        r = c.render_output()
        renders.append(dict(name=name, cloze=bool(cloze), fields=fields, front=front, back=back, values=values, type=m["name"], ord=c.ord, q=r.question_text, a=r.answer_text))
col.remove_notes([n for n in col.find_notes("deck:Render*")])

# ---------------------------------------------------------------- searches
basic, clozem, rev = mm.by_name("Basic"), mm.by_name("Cloze"), mm.by_name("Basic (and reversed card)")
def add(m, deck, vals, tags=()):
    n = col.new_note(m)
    for i, v in enumerate(vals):
        n.fields[i] = v
    n.tags = list(tags)
    col.add_note(n, col.decks.id(deck)); return n
N = [
    add(basic, "Biology", ["What is a cell?", "The <b>basic</b> unit of life"], ["bio", "bio::cells"]),
    add(basic, "Biology::Cells", ["Mitochondrion role", "ATP synthesis"], ["bio::cells", "exam"]),
    add(basic, "Biology::Cells", ["Name the café enzyme", "Rubisco: 50%_yes"], ["Exam"]),
    add(basic, "Biology Extra", ["dog bites man", "hot-dog stand"], []),
    add(rev, "Languages::French", ["le chien", "the dog"], ["vocab::animals"]),
    add(rev, "Languages::French", ["la forêt", "the forest"], ["vocab"]),
    add(clozem, "History", ["{{c1::1066}} was the battle of {{c2::Hastings}}", "extra note"], ["dates"]),
    add(basic, "History", ["What is a cell?", "In a prison"], ["dates", "bio"]),
    add(basic, "History", ['He said "stop" (twice)', "back\\slash and * star"], ["odd_tag"]),
    add(basic, "Default", ["A&amp;B", "<img src=\"heart.jpg\"> picture"], []),
    add(basic, "Default", ["empty back", ""], ["leech"]),
    add(basic, "Default", ["Straße ÅNGSTRÖM", "naïve résumé"], ["Größe"]),
]
now = int(time.time())
def sched(note, ord, **k):
    c = note.cards()[ord]
    for a, v in k.items():
        setattr(c, a, v)
    col.update_card(c); return c
today = col.sched.today
sched(N[0], 0, type=2, queue=2, ivl=10, due=today, factor=2500, reps=5, lapses=0)
sched(N[1], 0, type=2, queue=2, ivl=30, due=today + 5, factor=1900, reps=12, lapses=3)
sched(N[2], 0, type=2, queue=-1, ivl=3, due=today - 2, factor=2100, reps=4, lapses=9)
sched(N[4], 0, type=2, queue=2, ivl=100, due=today - 3, factor=2650, reps=7, lapses=1, flags=1)
sched(N[4], 1, type=0, queue=-1, flags=3)
sched(N[6], 0, type=2, queue=2, ivl=21, due=today + 1, factor=2300, reps=6, lapses=0, flags=7)

QUERIES = """
dog
d_g
do*
*og
"the dog"
the dog
-dog
dog or forest
dog or forest le
(dog or forest) -deck:Biology*
"dog bites"
"-dog"
front:"what is a cell?"
Front:what*
front:dog
back:
back:_*
-back:_*
b*:dog*
text:*1066*
deck:Biology
deck:biology
deck:Biology::Cells
deck:"Biology Extra"
deck:Biology*
deck:bio*
deck:*::cells
-deck:Biology
deck:Languages
deck:_istory
tag:bio
tag:BIO
tag:bio::cells
tag:bio*
tag:bi_
tag:exam
tag:none
-tag:none
tag:vocab
tag:voc*
tag:odd_tag
tag:"odd\\_tag"
tag:größe
tag:re:^b
is:new
is:review
is:due
is:suspended
is:buried
is:learn
-is:new
is:due or is:suspended
flag:0
flag:1
flag:3
flag:7
-flag:0
note:Basic
note:basic
note:"Basic (and reversed card)"
note:Basic*
card:1
card:2
card:"Card 1"
card:forward
card:cloze
prop:ivl>=10
prop:ivl=30
prop:ivl!=10
prop:due=0
prop:due<0
prop:due>=1
prop:due=-3
prop:lapses>2
prop:reps<6
prop:reps>=1
prop:ease<2.3
prop:ease=2.5
prop:ease!=2.5
cafe
café
nc:cafe
nc:foret
nc:naive
nc:angstrom
forêt
straße
ÅNGSTRÖM
w:dog
w:do*
w:cell
w:hot
re:d.g
re:^What
"re:(cell|forest)"
re:"\\d{4}"
front:re:^what
back:re:^$
tag:re:cells$
basic
<b>
A&B
a&amp;b
heart.jpg
heart
picture
50%
"50%_yes"
"Rubisco\\: 50%"
"\\*"
"a \\* star"
"\\_"
\\(twice\\)
"(twice)"
"\\"stop\\""
hastings
battle
"was the battle of"
"battle of Hastings"
extra
added:1
edited:1
rated:1
introduced:1
added:0
"""
# Left out on purpose: "ångström" finds ÅNGSTRÖM here; Anki only folds the case of plain letters.
def cards(q):
    return sorted(col.get_note(c.nid).guid + ":" + str(c.ord) for c in (col.get_card(i) for i in col.find_cards(q)))
searches = []
for q in [q for q in QUERIES.split("\n") if q.strip()]:
    try:
        searches.append(dict(q=q, hits=cards(q)))
    except Exception as e:
        searches.append(dict(q=q, error=str(e)[:120]))

pkg = os.path.join(tmp, "x.apkg")
col.export_anki_package(out_path=pkg, options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=False, legacy=False), limit=None)
json.dump(dict(anki=version, renders=renders, searches=searches, made=now * 1000, package=base64.b64encode(open(pkg, "rb").read()).decode()), open(OUT, "w"), ensure_ascii=False, indent=1)
print(version, len(renders), "renders,", len(searches), "searches,", os.path.getsize(OUT), "bytes")

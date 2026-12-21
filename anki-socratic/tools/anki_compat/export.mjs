// Writes what the app exports, for tests/test_export_in_anki.py to open in the real Anki.
//   node tools/anki_compat/export.mjs <folder>
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), out = process.argv[2];
globalThis.window = globalThis;
for (const f of ["core.js", "colx.js", "apkg.js"]) vm.runInThisContext(fs.readFileSync(path.resolve(HERE, "../../claude-app/js/" + f), "utf8"));
const K = globalThis.OSRCore, col = new K.Col(), now = Date.now(), t = K.today();
const bio = col.deckId("Biology::Cells", true), fr = col.deckId("Français", true);
const N = [
  col.addNote("basic", ["What is <b>ATP</b>?", "Energy &amp; more"], bio, ["bio::cells", "größe"]),
  col.addNote("basic", ["due today", "x"], bio, []),
  col.addNote("cloze", ["{{c1::Paris}} is in {{c2::France::country}}", "é"], fr, []),
  col.addNote("basic", ["learning", "x"], fr, []),
  col.addNote("basic", ["suspended", "x"], fr, []),
  col.addNote("basic", ["quote \" ' \\ % 日本語 🧠", "x"], fr, []),
];
const card = (n, o = 0) => col.cardsOf[n.id].find(c => c.ord === o);
Object.assign(card(N[1]), { type: 2, queue: 2, ivl: 12, due: t, factor: 2300, reps: 4, lapses: 1, flags: 3, s: 12.5, d: 6.25 });
Object.assign(card(N[2], 1), { type: 2, queue: 2, ivl: 90, due: t + 40, factor: 2500, reps: 9, s: 91, d: 3 });
Object.assign(card(N[3]), { type: 1, queue: 1, due: Math.floor(now / 1000) + 600, left: 0, reps: 1 });
Object.assign(card(N[4]), { type: 2, queue: -1, ivl: 5, due: t + 2, factor: 2500, reps: 3 });
[[1, 3, 86400e3 * 13], [1, 3, 86400e3 * 12], [2, 4, 86400e3 * 50]].forEach(([n, ease, ago], i) => col.d.revlog.push({ id: now - ago + i, cid: card(N[n], n === 2 ? 1 : 0).id, ease, type: 1, ivl: 12, lastIvl: 6, factor: 2300, time: 4200 }));

const A = globalThis.OSRApkg;
for (const [name, opts] of [["deck.apkg", { did: null, sched: true }], ["legacy.apkg", { did: null, sched: true, legacy: true }], ["all.colpkg", { did: null, sched: true, colpkg: true }]])
  fs.writeFileSync(path.join(out, name), (await A.build(col, opts, null)).bytes);
fs.writeFileSync(path.join(out, "want.json"), JSON.stringify({
  today: t,
  cards: col.d.cards.map(c => { const n = col.note[c.nid]; return { fields: n.f, tags: n.tags, ord: c.ord, deck: col.deck[c.did].name, type: c.type, queue: c.queue, ivl: c.ivl || 0, dueIn: c.type === 2 ? c.due - t : null, factor: c.type === 2 ? c.factor : null, reps: c.reps || 0, lapses: c.lapses || 0, flags: c.flags || 0, s: c.s || null, d: c.d || null, revs: col.d.revlog.filter(r => r.cid === c.id).length }; }),
}));

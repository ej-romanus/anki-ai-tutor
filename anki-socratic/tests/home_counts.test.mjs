import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load(files) {
  const context = vm.createContext({ window: {}, console });
  for (const file of files)
    vm.runInContext(readFileSync(new URL("../claude-app/js/" + file + ".js", import.meta.url), "utf8"), context);
  return context.window;
}

// What countPending used to do: build every change, then count it.
function slowCount(sync) {
  const col = sync.app.col, c = sync.changes(), ex = {};
  col.d.notes.forEach(n => { if (n.example) ex[n.id] = 1; });
  const real = x => !ex[x.nid != null ? x.nid : x.id];
  return c.notesNew.filter(real).length + c.notesEdit.length + c.cards.filter(x => { const cd = col.card[x.id]; return !cd || !ex[cd.nid]; }).length +
    c.notesDelete.length + c.decksDelete.length + c.decks.filter(x => !(col.deck[x.id] || {}).example).length +
    c.presets.length + c.models.length + c.retype.length + c.media.length + c.cardsDelete.length + c.modelsDelete.length;
}

test("the quick pending count matches the changes a sync would send", () => {
  const W = load(["core", "sync"]), K = W.OSRCore, col = new K.Col();
  const ids = Array.from({ length: 30 }, (_, i) => col.deckId("Default::D" + i, true));
  for (let i = 0; i < 600; i++) col.addNote("basic", ["Q" + i, "A" + i], ids[i % ids.length]);
  const sync = new W.OSRSync({ col });
  assert.equal(sync.countPending(), slowCount(sync));
  col.d.notes.forEach((n, i) => { n.anki = 1e12 + i; });
  col.d.cards.forEach((c, i) => { c.anki = 2e12 + i; c.dirty = 0; });
  col.d.decks.forEach(d => { d.anki = d.id; d.dirty = 0; });
  assert.equal(sync.countPending(), 0);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 8; round++) {
    col.d.notes.forEach(n => { const r = rnd(); if (r < .03) n.fdirty = 1; else if (r < .05) delete n.anki; else if (r < .07) n.example = 1; });
    col.d.cards.forEach(c => { const r = rnd(); if (r < .05) c.dirty = 1; else if (r < .06) delete c.anki; });
    for (let j = 0; j < 20; j++) {
      const c = col.d.cards[Math.floor(rnd() * col.d.cards.length)];
      col.d.revlog.push({ id: 1e12 + round * 100 + j, cid: c.id, ease: 3, local: rnd() < .7 ? 1 : 0, ivl: 1, lastIvl: 0, time: 1000, type: 0 });
    }
    col.d.decks.forEach(d => { if (rnd() < .1) d.dirty = 1; if (rnd() < .05) d.example = 1; });
    col.d.sync.deletedNotes = (col.d.sync.deletedNotes || []).concat([round]);
    col.d.dconf[0].dirtyLocal = round % 2;
    if (round === 5) {
      col.d.models.mine = JSON.parse(JSON.stringify(col.d.models.basic));
      delete col.d.models.mine.anki;
      col.d.notes[3].mid = "mine"; delete col.d.notes[3].anki; delete col.d.notes[3].example;
    }
    assert.equal(sync.countPending(), slowCount(sync), "round " + round);
  }
});

test("the daily plan orders learning, then reviews, then new cards, by priority", () => {
  const W = load(["core", "planning"]), K = W.OSRCore, S = W.OSR.studyLab, col = new K.Col();
  const a = col.deckId("A", true), b = col.deckId("B", true);
  for (let i = 0; i < 40; i++) col.addNote("basic", ["Q" + i, "A"], i % 2 ? a : b);
  const t = K.today();
  col.d.cards.forEach((c, i) => {
    if (i % 5 === 0) { c.type = c.queue = 2; c.due = t - (i % 3); c.ivl = 3; }
    else if (i % 7 === 0) { c.type = c.queue = 1; c.due = K.nowS() - 60; }
  });
  S.setDeckPriority(col, a, 1);
  S.setCardPriority(col, col.d.cards[10], 5);
  // the order the plan used before, worked out the slow way
  const want = S.visibleDue(col).slice().sort((x, y) => {
    const lx = (x.queue === 1 || x.queue === 3) ? 0 : (x.queue === 2 ? 1 : 2), ly = (y.queue === 1 || y.queue === 3) ? 0 : (y.queue === 2 ? 1 : 2);
    if (lx !== ly) return lx - ly;
    const px = S.priorityScore(col, x), py = S.priorityScore(col, y);
    if (px !== py) return px - py;
    return (x.due || 0) - (y.due || 0) || x.id - y.id;
  });
  const plan = S.dailyPlan(col, 180), sum = S.planSummary(col, 180);
  assert.deepEqual(plan.cards.map(c => c.id), want.slice(0, plan.cards.length).map(c => c.id));
  assert.equal(sum.count, plan.cards.length);
  assert.equal(sum.totalAvailable, want.length);
  const overdue = S.overdueCards(col);
  assert.equal(S.overdueCount(col), overdue.length);
  for (let i = 1; i < overdue.length; i++) assert.ok(S.priorityScore(col, overdue[i - 1]) >= S.priorityScore(col, overdue[i]));
});

// Merge-safe review sync: two devices' review logs merge into one, and the
// FSRS memory state is recomputed from the merged log, the same whatever
// order the reviews arrive in or however often they're pulled.
// (Anki's side of the merge, flags/suspends/tags kept independently and
// compute_memory_state on both-sides reviews: tests/test_sync.py.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const gold = JSON.parse(read('tests/fixtures/fsrs_golden.json'));
const SEED = +(process.env.FUZZ_SEED || Date.now() % 1e9);
const RUNS = +(process.env.FUZZ_RUNS || 200);
console.log(`# oplog seed ${SEED} (FUZZ_SEED=${SEED} to repeat)`);

function fixture() {
  const context = vm.createContext({ window: {}, console });
  for (const f of ['core', 'colx', 'sync']) vm.runInContext(read('claude-app/js/' + f + '.js'), context);
  const K = context.window.OSRCore, col = new K.Col();
  return { K, col, sync: new context.window.OSRSync({ col }) };
}
function prng(seed) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), shuffle: (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; } };
}
const DAY = 86400000;
// revlog rows for [grade, days since previous] reviews, at midday local time
function rows(reviews, cid, start = Date.UTC(2026, 0, 5, 12)) {
  let t = start + new Date(start).getTimezoneOffset() * 60000, n = 0;
  return reviews.map(([g, dt], i) => {
    t += dt * DAY + (dt === 0 && i ? 60000 * (++n) : 0);
    return { id: t, cid, ease: g, ivl: 1, lastIvl: 0, time: 5000, type: i === 0 ? 0 : g === 1 ? 3 : 1 };
  });
}

test('replayMemory matches fsrs-rs on every golden history', () => {
  const { K } = fixture();
  for (const [i, c] of gold.cases.entries()) {
    const m = K.replayMemory(rows(c.reviews, 1), gold.params[c.params]);
    const want = c.states.at(-1);
    assert(Math.abs(m.s - want.s) <= 1e-3 * Math.max(1, want.s) + 1e-4, `case ${i} s ${m.s} vs ${want.s}`);
    assert(Math.abs(m.d - want.d) <= 1e-3 * Math.max(1, want.d) + 1e-4, `case ${i} d ${m.d} vs ${want.d}`);
  }
});

test('replayMemory: any order, duplicates and non-graded rows give the same state', () => {
  const { K } = fixture();
  const r = prng(SEED);
  for (const c of gold.cases.slice(0, 60)) {
    const base = rows(c.reviews, 1), w = gold.params[c.params];
    const want = K.replayMemory(base, w);
    const noisy = r.shuffle(base.concat(base.slice(0, 1 + r.int(base.length)), [{ id: base[0].id + 5, cid: 1, ease: 0, type: 4 }]));
    assert.deepEqual(K.replayMemory(noisy, w), want);
  }
  assert.equal(K.replayMemory([{ id: 1, ease: 3, type: 1 }], null), null, 'a log that starts mid-way gives no state');
});

// Device A (this app, reviews not yet sent) and device B (another device, via
// Anki) review the same card; the app pulls B's reviews.
function twoDevices(reviews, split, { localFirst = true, anki = 9000 } = {}) {
  const { K, col, sync } = fixture();
  const note = col.addNote('basic', ['Q', 'A'], 1);
  const card = col.cardsOf[note.id][0];
  card.anki = anki; card.type = 2; card.queue = 2; card.s = 1; card.d = 5;
  const all = rows(reviews, card.id);
  const mine = all.filter((_, i) => split[i]), theirs = all.filter((_, i) => !split[i]);
  mine.forEach((x) => col.d.revlog.push({ ...x, local: 1 }));
  col.reindex(); // as the app's own answer() keeps revByCard
  card.dirty = mine.length ? 1 : 0;
  const remote = theirs.map((x) => [x.id, anki, x.ease, x.ivl, x.lastIvl, x.time, x.type]);
  sync.call = async (_, args) => ({ revlog: args.offset ? [] : remote, next: null });
  return { K, col, sync, card, all };
}

test('two devices\' reviews merge and memory is recomputed from the merged log', async () => {
  const r = prng(SEED + 1);
  for (const c of gold.cases.slice(0, RUNS)) {
    if (c.params !== 'default' || c.reviews.length < 2) continue;
    // the first review is on this device; the rest land on either device
    const split = c.reviews.map((_, i) => i === 0 || r.next() < 0.5);
    if (split.every(Boolean)) split[split.length - 1] = false;
    const a = twoDevices(c.reviews, split);
    await a.sync.pullRevlog();
    const want = a.K.replayMemory(a.all, null);
    assert.equal(a.card.s, want.s, 'stability from the merged log');
    assert.equal(a.card.d, want.d, 'difficulty from the merged log');
    assert.equal(a.col.d.revlog.filter((x) => x.cid === a.card.id).length, c.reviews.length, 'every review once');
    // pulling again changes nothing (idempotent)
    await a.sync.pullRevlog();
    assert.equal(a.col.d.revlog.filter((x) => x.cid === a.card.id).length, c.reviews.length);
    assert.equal(a.card.s, want.s);
    // the same reviews with the devices' roles swapped end in the same state
    const swapped = split.map((x, i) => (i === 0 ? true : !x));
    if (swapped.every(Boolean)) continue;
    const b = twoDevices(c.reviews, swapped);
    await b.sync.pullRevlog();
    assert.equal(b.card.s, want.s, 'same state whichever device did which review');
    assert.equal(b.card.d, want.d);
  }
});

test('a card with no unsent reviews keeps the FSRS state Anki sent', async () => {
  const { sync, card } = twoDevices([[3, 0], [3, 3], [3, 7]], [true, false, false]);
  card.dirty = 0;
  sync.app.col.d.revlog.forEach((x) => delete x.local);
  card.s = 42; card.d = 4.2; // Anki's own replay, with Anki's parameters
  await sync.pullRevlog();
  assert.equal(card.s, 42);
  assert.equal(card.d, 4.2);
});

test('a card Anki keeps no FSRS state for gets one from its merged log', async () => {
  const { K, sync, card, all } = twoDevices([[3, 0], [3, 3], [2, 7]], [true, false, false]);
  card.dirty = 0; card.s = null; card.d = null;
  sync.app.col.d.revlog.forEach((x) => delete x.local);
  await sync.pullRevlog();
  const want = K.replayMemory(all, null);
  assert.equal(card.s, want.s);
  assert.equal(card.d, want.d);
});

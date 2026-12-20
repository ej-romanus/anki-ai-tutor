// The study queue after answering: the queue is patched in place (the card
// and the siblings it buried leave, a card back in learning rejoins by due
// time) rather than rebuilt from every card in the collection. The patched
// queue must stay a valid queue, and a full build must take over from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SEED = +(process.env.FUZZ_SEED || Date.now() % 100000);
console.log(`# study_queue seed ${SEED} (FUZZ_SEED=${SEED} to repeat)`);

function fixture(seed) {
  const context = vm.createContext({ window: {}, console });
  for (const f of ['core', 'colx']) vm.runInContext(read('claude-app/js/' + f + '.js'), context);
  const K = context.window.OSRCore, C = new K.Col();
  let x = seed >>> 0 || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const decks = [1, C.deckId('A', true), C.deckId('A::B', true), C.deckId('C', true)];
  for (let i = 0; i < 240; i++) C.addNote(i % 5 ? 'basic' : 'reversed', ['Q' + i, 'A' + i], decks[i % 4]);
  const t = K.today();
  C.d.cards.forEach((c) => {
    if (rnd() < 0.45) Object.assign(c, { type: 2, queue: 2, due: t - Math.floor(rnd() * 6), ivl: 4, s: 4, d: 5, lastReview: K.nowS() - 4 * 86400 });
  });
  const cf = C.confFor(1);
  Object.assign(cf, { newPerDay: 15, revPerDay: 40, newMix: ['mix', 'after', 'before'][seed % 3], buryNew: true, buryRev: true });
  C.reindex();
  return { K, C, rnd };
}
function fresh(C, root) { const keep = C._agenda; C._agenda = null; const q = C.buildQueue(root); C._agenda = keep; return q; }
function valid(K, C, q, label) {
  const t = K.today(), seen = new Set();
  for (const c of q.list) {
    assert.ok(!seen.has(c.id), label + ': a card is queued twice'); seen.add(c.id);
    assert.ok(c.queue >= 0 && !K.isBuried(c, t), label + ': a suspended or buried card is queued');
    if (c.queue === 2 || c.queue === 3) assert.ok(c.due <= t, label + ': a card not due yet is queued');
  }
  assert.equal(q.counts.new + q.counts.learn + q.counts.review, q.list.length, label + ': counts add up to the queue');
}

test('answering patches the queue: valid, fast, and the answered card leaves', () => {
  for (let run = 0; run < 12; run++) {
    const { K, C, rnd } = fixture(SEED + run);
    C.queue(1);
    for (let step = 0; step < 50; step++) {
      const next = C.nextCard(1); if (!next.card) break;
      const card = next.card, ease = 1 + Math.floor(rnd() * 4);
      C.answer(card, ease, 1000);
      assert.ok(C._agenda && C._agenda.patched, 'answering patches the queue');
      const q = C.queue(1);
      valid(K, C, q, `seed ${SEED + run} step ${step}`);
      if (card.queue !== 1) assert.ok(!q.list.includes(card), 'the answered card leaves unless it is back in learning');
      const full = fresh(C, 1), ids = new Set(full.list.map((c) => c.id));
      // the patched queue never holds a card a full build wouldn't
      for (const c of q.list) assert.ok(ids.has(c.id) || c.queue === 1, 'only cards a full build also queues');
    }
  }
});

test('a full build replaces the patched queue; undo and edits rebuild it', () => {
  const { C } = fixture(SEED);
  C.queue(1);
  const card = C.nextCard(1).card;
  C.answer(card, 3, 1000);
  assert.ok(C._agenda.patched);
  // a minute on, the queue is built afresh (learning cards entering the window)
  C._agenda.built -= 61; C._agenda.at -= 61;
  C.queue(1);
  assert.ok(!C._agenda.patched, 'rebuilt after a minute');
  C.answer(C.nextCard(1).card, 3, 1000);
  C.undoLast();
  assert.equal(C._agenda, null, 'undo drops the patched queue');
  assert.deepEqual(C.queue(1).list.map((c) => c.id), fresh(C, 1).list.map((c) => c.id));
  C.answer(C.nextCard(1).card, 3, 1000);
  C.touch(C.d.notes[0]);
  assert.equal(C._agenda, null, 'an edit drops the patched queue');
});

test('Again puts the card back in learning, in due order', () => {
  const { C } = fixture(SEED);
  C.queue(1);
  const card = C.nextCard(1).card;
  C.answer(card, 1, 1000);
  assert.equal(card.queue, 1);
  const q = C.queue(1);
  assert.ok(q.list.includes(card), 'a card due again within 20 minutes stays queued');
  const learn = q.list.filter((c) => c.queue === 1);
  for (let i = 1; i < learn.length; i++) assert.ok(learn[i - 1].due <= learn[i].due || learn[i].due <= Math.floor(Date.now() / 1000));
});

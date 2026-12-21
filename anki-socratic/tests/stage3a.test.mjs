// Blueprint Stage 3A: tutor and study wiring (pure logic, no browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../claude-app/js/core.js';
import '../claude-app/js/colx.js';

globalThis.OSR = {};
await import('../claude-app/js/study.js');
await import('../claude-app/js/calibration.js');
await import('../claude-app/js/planning.js');

const K = globalThis.OSRCore;
const S = globalThis.OSR.studyLab;
const DAY = 86400000;

test('model replies parse through fences, prose, smart quotes and trailing commas', () => {
  const P = K.parseReplyJSON;
  assert.deepEqual(P('Here you go:\n```json\n{"grade": 3, "done": true,}\n```'), { grade: 3, done: true });
  assert.deepEqual(P('{\u201Cmessage\u201D: \u201CWhy?\u201D}'), { message: 'Why?' });
  assert.deepEqual(P('note {"m": "a } inside", "n": [1, 2,]} trailing'), { m: 'a } inside', n: [1, 2] });
  assert.deepEqual(P('{"message": "cut off mid', ), { message: 'cut off mid' });
  assert.deepEqual(P('{"message": "Why \u201Cso\u201D?", "done": false,}'), { message: 'Why \u201Cso\u201D?', done: false }, 'curly quotes inside the text survive a repair');
  assert.equal(P('no json here'), null);
});

test('image requests never count as failed scaffolds; restate follows the setting', () => {
  const G = S.tutorGuard;
  const st = G.create({});
  G.onStudentTurn(st, 'a first attempt', false);
  for (let i = 0; i < 5; i++) {
    G.onVisualRequest(st);
    const out = G.applyReply(st, { done: false, message: 'Here is a diagram. What is 1?' }, 'answer');
    assert.equal(out.message, 'Here is a diagram. What is 1?');
  }
  assert.equal(st.steps, 0);
  assert.equal(st.closure, false);
  // a real reply without a verdict still counts half a step
  G.applyReply(st, { done: false, message: 'Hmm?' }, 'answer');
  assert.equal(st.steps, 0.5);

  const off = G.create({ restate: false });
  G.onReveal(off);
  const done = G.applyReply(off, { done: true, grade: 3, message: 'Done.' }, 'x');
  assert.equal(done.done, true);
  assert.equal(done.grade, 1, 'assisted still capped at Again');
});

test('one-fact checks: lists, numbers and cloze notes', () => {
  assert.deepEqual(S.lint('x', '1,000 or 2,500', []), []);
  assert.ok(S.lint('x', 'red, green, blue', []).includes('Split the list'));
  assert.deepEqual(S.lint('The {{c1::mitochondrion}} makes ATP', '', [], { cloze: true }), []);
  assert.ok(S.lint('{{c1::glycolysis, Krebs cycle, electron transport chain}}', '', [], { cloze: true }).length);
});

test('transcripts become paragraphs at pauses and long sentences', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello there.\n\n2\n00:00:02,100 --> 00:00:03,000\nThis is <i>one</i> paragraph.\n\n3\n00:00:06,000 --> 00:00:07,000\nAfter a pause.\n';
  assert.equal(S.parseTranscript(srt, 'a.srt'), 'Hello there. This is one paragraph.\n\nAfter a pause.');
});

test('Reading: a selection with different spacing still makes the cloze', () => {
  const col = new K.Col(); col.d.settings = {};
  const r = { title: 'Enzymes', text: 'Enzymes  lower the\tactivation energy of reactions.', cursor: 0, did: 1 };
  const n = S.makeClozeFromPassage(col, r, 'lower the activation');
  assert.match(n.f[0], /\{\{c1::lower the\tactivation\}\}/);
});

test('the daily plan offers no more new cards than the deck allows today', () => {
  const col = new K.Col(); col.d.settings = {};
  for (let i = 0; i < 40; i++) col.addNote('basic', ['Q' + i, 'A' + i], 1, []);
  const news = S.visibleDue(col).filter(c => c.queue === 0).length;
  assert.equal(news, col.confFor(1).newPerDay);
});

test('backlog spread can be undone', () => {
  const col = new K.Col(); col.d.settings = {};
  const n = col.addNote('basic', ['Q', 'A'], 1, []);
  const c = col.cardsOf[n.id][0];
  Object.assign(c, { type: 2, queue: 2, due: K.today() - 5, ivl: 10, s: 10, d: 5 });
  const prev = S.previewSpread(col, 1, 7);
  assert.equal(S.applySpread(col, prev), 1);
  assert.notEqual(c.due, K.today() - 5);
  assert.equal(S.undoSpread(col, prev), 1);
  assert.equal(c.due, K.today() - 5);
});

test('the monthly optimizer fits every preset, one suggestion at a time', async () => {
  const col = new K.Col(); col.d.settings = { monthlyOptimize: true };
  const second = JSON.parse(JSON.stringify(col.d.dconf[0])); second.id = 2; second.name = 'Second';
  col.d.dconf.push(second);
  const d2 = col.deckId('Other', true); col.deck[d2].conf = 2;
  const calls = [];
  const real = K.fsrsOptimize;
  K.fsrsOptimize = (seqs, w) => { calls.push(seqs.length); return Promise.resolve({ items: seqs.length, before: { loss: 0.5 }, after: { loss: 0.4 }, w: w.slice() }); };
  try {
    // 60 reviewed cards in each preset
    let t = Date.now() - 100 * DAY;
    for (const did of [1, d2]) {
      for (let i = 0; i < 60; i++) {
        const n = col.addNote('basic', ['Q' + did + i, 'A'], did, []);
        const c = col.cardsOf[n.id][0];
        col.d.revlog.push({ id: t++, cid: c.id, ease: 3, type: 0, ivl: 1 }, { id: t + 3 * DAY + i, cid: c.id, ease: 3, type: 1, ivl: 5 });
      }
    }
    const sg = await S.checkMonthlyOptimize(col, true);
    assert.equal(calls.length, 2, 'both presets were fitted');
    assert.ok(sg && sg.confId === 1);
    const next = S.resolveOptSuggestion(col, true);
    assert.equal(next.confId, 2);
    assert.equal(S.resolveOptSuggestion(col, false), null);
  } finally { K.fsrsOptimize = real; }
});

test('confusables also come from Again presses in ordinary reviews', () => {
  const col = new K.Col(); col.d.settings = {};
  const a = col.addNote('basic', ['Which cell division produces identical body cells?', 'Mitosis'], 1, []);
  const b = col.addNote('basic', ['Which cell division produces varied sex cells?', 'Meiosis'], 1, []);
  const ca = col.cardsOf[a.id][0], cb = col.cardsOf[b.id][0];
  col.d.revlog.push({ id: Date.now() - DAY, cid: ca.id, ease: 1, type: 1 });
  const pairs = S.pairs(col, [ca, cb]);
  assert.equal(pairs.length, 1);
});

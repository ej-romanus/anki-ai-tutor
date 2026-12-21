import assert from 'node:assert/strict';
import '../claude-app/js/core.js';
globalThis.OSR = {};
await import('../claude-app/js/study.js');
const K = globalThis.OSRCore, S = OSR.studyLab;
const col = new K.Col();
col.d.settings = {};
const n = col.addNote('basic',['Q','A'],1,[]);
const c = col.cardsOf[n.id][0];
const easy = col.nextStates(c)[4];
assert.equal(S.trouble({d:8,lapses:3}),false);
assert(S.trouble({d:8.01}) && S.trouble({lapses:4}));
assert(S.lint("List these","a, b, c",[]).length);
assert(S.lint("Why?","a",["why"]).length);
assert(!S.promote(col,c,false,true,1));
assert(!S.promote(col,c,true,false,1));
assert(!c.type && !col.d.revlog.length);
assert(S.promote(col,c,true,true,100));
assert.equal(c.type,2);
assert.equal(c.s,easy.s);
assert.equal(c.d,easy.d);
assert(!S.promote(col,c,true,true,100));
const date = delta => new Date((K.today()+delta)*86400000).toISOString().slice(0,10);
const baseline = col.nextStates(c);
col.d.settings.examDates = {1:date(3)};
const adjusted = col.nextStates(c);
assert(S.plan(col,c).target > col.cconf(c).retention);
for (const g of [2,3,4]) {
  assert(adjusted[g].ivl <= 2);
  assert.equal(adjusted[g].due,K.today()+adjusted[g].ivl);
  assert.equal(adjusted[g].s,baseline[g].s);
}
assert(S.prediction(col,c,1) > S.prediction(col,c,30));
col.d.settings.examDates[1] = date(-1);
assert.equal(S.plan(col,c),null);
assert.equal(col.nextStates(c)[4].ivl,baseline[4].ivl);
const before = JSON.stringify(col.d);
assert.deepEqual(S.drill(col,[c.id,c.id,0]),[c]);
assert.equal(JSON.stringify(col.d),before);
const snapshot = JSON.stringify(n.f);
const parts = [{front:'edited',answer:'one'},{front:'new',answer:'two'}];
S.apply(col,c,snapshot,parts);
assert(n.fdirty && n.f[0] === 'edited' && col.d.notes.length === 2);
assert.throws(() => S.apply(col,c,snapshot,parts));
console.log("Study, FSRS and note edits passed");
globalThis.window = globalThis;
OSR.K = K; OSR.col = col;
await import('../claude-app/js/calibration.js');
await import('../claude-app/js/mistakes.js');
await import('../claude-app/js/store.js');
const example = {cid:c.id,id:Date.now(),ease:1,type:0,confidence:"Sure"};
const store = globalThis.OSRStore;
assert.equal(store.unpackRev(store.packRev(example)).confidence,"Sure");
assert.equal(store.unpackRev(store.packRev(example).slice(0,9)).confidence,undefined);
col.d.revlog.push(example);
assert.equal(OSR.mistakes()[0].confident,true);
assert.deepEqual(S.calibration(col,new Set([c.id]))[0],{level:"Sure",n:1,correct:0});
col.d.revlog.pop();
assert.equal(S.calibration(col,new Set([c.id]))[0].n,0);
const pair = ['mitosis','meiosis'].map(term => col.cardsOf[col.addNote("basic",["Result of "+term+" division?","A"],1).id][0]);
assert.equal(S.pairs(col,pair).length,0);
col.d.tutorLog = [{cid:pair[0].id,g:1,m:"mixed up meiosis"}];
assert.deepEqual(S.pairs(col,pair).map(p=>[p.a,p.b]),[pair]);
console.log("Calibration, storage, mistakes and contrast checks passed");
await import('../claude-app/js/coverage.js');
const points = S.points("- mitosis\nmitosis\r\nRespiration");
assert.deepEqual(points,["mitosis","Respiration"]);
assert.deepEqual(S.coverage(col,pair,points).map(x=>[x.count,x.recall]),[[1,0],[0,null]]);
assert(!S.verified("source","invented"));
assert(!S.verified("source",""));
assert(S.verified("source","source"));
const source = S.source(col,1,"Test notes");
assert.equal(S.source(col,1,"Test notes").id,source.id);
n.evidence = {id:source.id,passage:"Test notes"};
assert(col.dirty.sources[source.id]);
console.log("Spec and evidence checks passed");

await import('../claude-app/js/planning.js');
await import('../claude-app/js/offline_tutor.js');
// Priorities & daily plan & backlog rescue
S.setDeckPriority(col, 1, 1);
assert.equal(S.deckPriority(col, 1), 1);
S.setCardPriority(col, c, 2);
assert.equal(S.cardPriority(col, c), 2);
assert.equal(S.priorityScore(col, c), 3);
const dp = S.dailyPlan(col, 15);
assert(dp.minutes === 15 && dp.secondsPerCard >= 10 && dp.cards.length >= 1);
// Make 4 overdue review cards and preview/apply backlog rescue
const overdueIds = [];
for (let k = 0; k < 4; k++) {
  const on = col.addNote('basic', ['Overdue ' + k, 'Ans ' + k], 1, ['topicA']);
  const oc = col.cardsOf[on.id][0];
  oc.type = 2; oc.queue = 2; oc.due = K.today() - 5 - k; oc.ivl = 10; oc.s = 10; oc.d = 5;
  overdueIds.push(oc.id);
}
const spreadPrev = S.previewSpread(col, 4, 7);
assert.equal(spreadPrev.count, 4);
const appliedSpread = S.applySpread(col, spreadPrev);
assert.equal(appliedSpread, 4);
assert(overdueIds.every(id => col.card[id].due > K.today()));

// Optimal retention (CMRR)
const cmrr = S.cmrr(col, 1, { trials: 40, horizon: 180 });
assert(cmrr.optimalPct >= 70 && cmrr.optimalPct <= 97 && cmrr.curve.length === 28);

// Concept review
const concepts = S.concepts(col, 1);
assert(concepts.some(g => g.kind === 'tag' && g.key === 'topica' && g.count === 4));
assert.equal(S.conceptCards(col, 1, 'tag', 'topica').length, 4);

// Incremental reading + cloze + transcript parser
const rd = S.addReading(col, { title: 'Enzymes', source: 'Ch 4', text: 'Enzymes lower activation energy.\n\nTemperature increases kinetic energy.', did: 1, priority: 1 });
assert.equal(S.passages(rd).length, 2);
assert.equal(S.currentPassage(rd), 'Enzymes lower activation energy.');
const clozeNote = S.makeClozeFromPassage(col, rd, 'activation energy');
assert(clozeNote.f[0].includes('{{c1::activation energy}}') && clozeNote.evidence && clozeNote.evidence.passage.includes('Enzymes'));
S.postponeReading(col, rd.id, 1);
assert.equal(rd.due, K.today() + 1);
S.advanceReading(col, rd.id);
assert.equal(S.currentPassage(rd), 'Temperature increases kinetic energy.');
const parsedVtt = S.parseTranscript('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<b>ATP</b> powers cells.\n\n2\n00:00:04.000 --> 00:00:06.000\nATP powers cells.', 'lecture.vtt');
assert.equal(parsedVtt, 'ATP powers cells.');

// Offline tutor & tutor rules
const hintReply = S.offlineTutor(col, c, 'Hint');
assert(hintReply.offline && hintReply.assisted && /^Hint 1 of 4/.test(hintReply.message));
const deeperReply = S.offlineTutor(col, c, 'Go deeper');
assert(deeperReply.offline && deeperReply.message.includes('counterexample'));
const guardState = S.tutorGuard.create();
S.tutorGuard.onStudentTurn(guardState, 'Hint', false);
const capped = S.tutorGuard.applyReply(guardState, { message: 'Good try.', done: true, grade: 3, summary: 'Got it' }, 'Answer');
assert.equal(capped.grade, 1);

// Tutor vs self-rating audit & Review report
col.d.tutorLog = [
  { t: Date.now(), cid: c.id, g: 2, self: 3, assisted: true, m: 'gap' },
  { t: Date.now(), cid: c.id, g: 3, self: 3, assisted: false, m: '' }
];
const audit = S.tutorAudit(col);
assert.equal(audit.total, 2);
assert.equal(audit.assisted, 1);
assert.equal(audit.higher, 1);
assert.equal(audit.same, 1);

col.d.revlog.push({ cid: c.id, id: Date.now(), ease: 3, type: 1, time: 12000 });
const rep = S.reviewReport(col, { did: 1, days: 30 });
assert(rep.totalReviews >= 1 && rep.periods.length >= 1);

// 5 starter cards
const starters = S.addStarterCards(col);
assert.equal(starters.added, 5);
assert.equal(S.addStarterCards(col).added, 0);
console.log("Planning, priorities, backlog rescue, CMRR, concept review, reading, offline tutor, audit, report and starters passed");

// Supervision guard: pressing a right answer is not a failed scaffold; wrong answers are.
const pressed = S.tutorGuard.create();
S.tutorGuard.onStudentTurn(pressed, 'Because collisions need enough energy', false);
for (let i = 0; i < 5; i++) {
  const r = S.tutorGuard.applyReply(pressed, { message: 'And if the temperature fell?', done: false, verdict: 'right' }, 'Answer');
  assert.equal(r.message, 'And if the temperature fell?');
}
assert(!pressed.assisted);
assert.equal(S.tutorGuard.applyReply(pressed, { message: 'Yes.', done: true, grade: 4, verdict: 'right' }, 'Answer').grade, 4);
const failing = S.tutorGuard.create();
S.tutorGuard.onStudentTurn(failing, 'No idea really, maybe heat', false);
for (let i = 0; i < 2; i++) S.tutorGuard.applyReply(failing, { message: 'Narrower?', done: false, verdict: 'wrong' }, 'Answer');
assert(!failing.closure);
assert(S.tutorGuard.applyReply(failing, { message: 'Narrower?', done: false, verdict: 'wrong' }, 'Answer').message.startsWith('The reference answer'));
assert(failing.assisted);
const uncapped = S.tutorGuard.create({ helpAsAgain: false });
S.tutorGuard.onStudentTurn(uncapped, 'Hint', false);
assert.equal(S.tutorGuard.applyReply(uncapped, { message: 'Ok.', done: true, grade: 3 }, 'Answer').grade, 3);

// Depth into scheduling: recall-only passes come back sooner; memory state and Again/Hard are untouched.
{
  const dc = new K.Col(); dc.d.settings = {};
  const dn = dc.addNote('basic', ['Why do enzymes denature?', 'Heat breaks the bonds that hold the active site shape'], 1, []);
  const card = dc.cardsOf[dn.id][0];
  card.type = 2; card.queue = 2; card.ivl = 40; card.due = K.today(); card.s = 40; card.d = 5; card.reps = 6; card.lastReview = Math.floor(Date.now() / 1000) - 40 * 86400;
  const plain = dc.nextStates(card), shallow = dc.nextStates(card, { ivlScale: 0.7 });
  assert(plain[3].ivl > 10);
  assert(shallow[3].ivl < plain[3].ivl && shallow[3].ivl >= Math.round(plain[3].ivl * 0.7) - 1);
  assert(shallow[4].ivl > shallow[3].ivl && shallow[4].ivl < plain[4].ivl);
  assert(shallow[3].ivl >= shallow[2].ivl);
  assert.equal(shallow[1].secs, plain[1].secs); assert.equal(shallow[2].ivl, plain[2].ivl);
  assert.equal(shallow[3].s, plain[3].s); assert.equal(shallow[3].d, plain[3].d);
  assert.equal(shallow[3].due, K.today() + shallow[3].ivl);
  dc.answer(card, 3, 5000, { ivlScale: 0.7 });
  assert.equal(card.ivl, shallow[3].ivl);
  assert.equal(card.s, plain[3].s);
}

// Audit: depth breakdown, lenient self-grading flag
col.d.tutorLog = [];
for (let i = 0; i < 10; i++) col.d.tutorLog.push({ t: Date.now(), cid: c.id, g: 2, self: i < 4 ? 4 : 2, dp: i < 3 ? 1 : 2 });
const da = S.tutorAudit(col);
assert.deepEqual([da.depth.recall, da.depth.explained, da.depth.applied], [3, 7, 0]);
assert.equal(da.roteKind, 3);
assert(da.lenient);
console.log("Supervision guard, depth scheduling and grade audit passed");

// Blueprint Stage 3C: offline tutor, Mistake Notebook and concept memory (pure logic, no browser).
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import '../claude-app/js/core.js';
import '../claude-app/js/colx.js';

globalThis.OSR = {};
await import('../claude-app/js/study.js');
await import('../claude-app/js/calibration.js');
await import('../claude-app/js/planning.js');
await import('../claude-app/js/offline_tutor.js');

const K = globalThis.OSRCore;
const S = globalThis.OSR.studyLab;
const DAY = 86400000;

function oneCard(front, back) {
  const col = new K.Col(); col.d.settings = {};
  const n = col.addNote('basic', [front, back], 1, []);
  return { col, card: col.cardsOf[n.id][0] };
}
function talk(col, card, lines) {
  const turns = [], out = [];
  S.offlineReset();
  for (const line of lines) {
    if (line) turns.push({ who: 's', text: line });
    const r = S.offlineTutor(col, card, line, turns);
    turns.push({ who: 't', text: r.message });
    out.push(r);
  }
  return out;
}

test('key terms leave out stopwords and fold word endings', () => {
  const t = S.keyTerms('The enzymes are lowering the activation energy of the reactions');
  assert.deepEqual(t.map(x => x.word), ['enzymes', 'lowering', 'activation', 'energy', 'reactions']);
  const chk = S.keywordCheck('Enzymes lower the activation energy', 'an enzyme lowers activation energies');
  assert.equal(chk.miss.length, 0);
  assert.equal(chk.ratio, 1);
});

test('offline tutor: a good answer asks for depth, then finishes with a grade', () => {
  const { col, card } = oneCard('What do enzymes do?', 'Enzymes lower the activation energy of reactions');
  const [intro, check, done] = talk(col, card, ['', 'they lower the activation energy for reactions, enzymes', '3']);
  assert.equal(intro.done, false);
  assert.match(intro.message, /Offline tutor/);
  assert.match(check.message, /How deep/);
  assert.equal(done.done, true);
  assert.equal(done.grade, 4);
  assert.equal(done.depth, 3);
  assert.equal(done.offline, true);
  assert.equal(done.assisted, false);
});

test('offline tutor: self-rated recall only passes as Hard', () => {
  const { col, card } = oneCard('What do enzymes do?', 'Enzymes lower the activation energy of reactions');
  const out = talk(col, card, ['enzymes lower activation energy of reactions', '1']);
  assert.equal(out[1].grade, 2);
  assert.equal(out[1].verdict, 'partly');
});

test('offline tutor: hints reveal step by step and cap the grade at Again', () => {
  const { col, card } = oneCard('What do enzymes do?', 'Enzymes lower the activation energy of reactions');
  const out = talk(col, card, ['hint', 'hint', 'hint', 'hint', 'enzymes lower activation energy', '2']);
  // 'enzymes' is in the question, so it isn't a key term of the answer
  assert.match(out[0].message, /Key terms in the answer: 4\./);
  assert.match(out[1].message, /Enzymes l···· the a········· e····· of r········/);
  assert.match(out[2].message, /Enzymes/);
  assert.match(out[3].message, /The answer/);
  assert.ok(out.slice(0, 4).every(r => r.assisted));
  const last = out[out.length - 1];
  assert.equal(last.done, true);
  assert.equal(last.grade, 1);
});

test('offline tutor: a second try adds to the first, three weak tries end at Again', () => {
  const { col, card } = oneCard('What do enzymes do?', 'Enzymes lower the activation energy of reactions');
  const out = talk(col, card, ['energy', 'activation', 'reactions']);
  assert.match(out[0].message, /1 of 4/);
  assert.match(out[1].message, /2 of 4/);
  assert.equal(out[2].phase, undefined);
  assert.match(out[2].message, /How deep/, 'three of four terms is enough to move on');
  const weak = talk(col, card, ['no idea really', 'something else', 'still wrong']);
  assert.equal(weak[2].done, true);
  assert.equal(weak[2].grade, 1);
});

test('offline tutor: the first message asks the question', () => {
  const { col, card } = oneCard('What do enzymes do?', 'Enzymes lower the activation energy of reactions');
  assert.match(talk(col, card, [''])[0].message, /^\*\*What do enzymes do\?\*\*/);
});

test('offline tutor: a good answer passes even when the card adds an explanation', () => {
  const q = "Why does a neuron's resting membrane potential sit close to the potassium equilibrium potential?";
  const { col, card } = oneCard(q, 'At rest the membrane is far more permeable to K⁺ than to Na⁺.');
  const said = talk(col, card, ['Leak K+ channels make the resting membrane far more permeable to potassium than sodium']);
  assert.match(said[0].message, /How deep/);
  assert.match(talk(col, card, ['because of chloride pumps'])[0].message, /Key terms covered: 0 of/);
});

test('offline tutor: short symbols still count after they are said', () => {
  const { col, card } = oneCard('What falls when acid is added?', 'pH');
  assert.match(talk(col, card, ['the pH'])[0].message, /Key terms covered: 1 of 1/);
});

test('key terms keep symbols and match their names', () => {
  assert.deepEqual(S.keyTerms('K⁺ leaves and Na⁺ enters').map(x => x.word), ['K', 'leaves', 'Na', 'enters']);
  assert.equal(S.keywordCheck('Na⁺ and K⁺', 'sodium and potassium').ratio, 1);
  assert.deepEqual(S.keyTerms('It is a gas in the air').map(x => x.word), ['gas', 'air']);
});

test('offline tutor: a cloze card is checked against its own deletion', () => {
  const col = new K.Col(); col.d.settings = {};
  const n = col.addNote('cloze', ['The {{c1::mitochondrion}} makes {{c2::ATP}}', ''], 1, []);
  const c1 = col.cardsOf[n.id].find(c => c.ord === 0);
  assert.equal(S.offlineAnswer(col, c1), 'mitochondrion');
});

test('the offline fallback only covers "no AI to reach" errors', () => {
  assert.ok(S.offlineFallback({ code: 'not_setup' }));
  assert.ok(S.offlineFallback({ message: 'Set up an AI provider in Settings to use the tutor.' }));
  assert.ok(!S.offlineFallback({ code: 'bridge_error', message: 'Claude declined to answer this one.' }));
});

test('Mistake Notebook: reflections persist, concepts span decks, overconfident drill', async () => {
  const col = new K.Col(); col.d.settings = {};
  const O = globalThis.OSR;
  O.col = col; O.K = K; O.toast = () => {}; let went = null; O.go = (p, a) => { went = [p, a]; };
  await import('../claude-app/js/mistakes.js');
  const bio = col.deckId('Biology', true), chem = col.deckId('Chemistry', true);
  const a = col.addNote('basic', ['What does catalase do?', 'Breaks down hydrogen peroxide'], bio, []);
  const b = col.addNote('basic', ['Which compound decomposes to water and oxygen?', 'Hydrogen peroxide'], chem, []);
  const c = col.addNote('basic', ['Unrelated', 'Thing'], chem, []);
  const ca = col.cardsOf[a.id][0], cb = col.cardsOf[b.id][0], cc = col.cardsOf[c.id][0];
  [ca, cb, cc].forEach(x => Object.assign(x, { type: 2, queue: 2, due: K.today() + 3, ivl: 5 }));
  const now = Date.now() - DAY;
  col.d.revlog.push({ id: now, cid: ca.id, ease: 1, type: 1, confidence: 'Sure' }, { id: now + 1, cid: cb.id, ease: 1, type: 1 }, { id: now + 2, cid: cc.id, ease: 1, type: 1 });
  col.rebuild && col.rebuild();

  O.mistakeNote(ca.id, '  I confused catalase with amylase ');
  assert.equal(O.mistakeNote(ca.id).text, 'I confused catalase with amylase');
  assert.ok(col.d.mistakeNotes[ca.id]);
  O.mistakeNote(ca.id, '');
  assert.equal(O.mistakeNote(ca.id), null);

  const list = O.mistakes({});
  assert.equal(list.length, 3);
  const concepts = O.mistakeConcepts(list);
  const hp = concepts.find(g => /hydrogen|peroxide/.test(g.label));
  assert.ok(hp, 'hydrogen peroxide links the two decks');
  assert.equal(hp.decks, 2);
  assert.deepEqual(hp.cids.sort(), [ca.id, cb.id].sort());

  assert.equal(O.mistakesSession(null, { confidentOnly: true }), true);
  assert.deepEqual(O.review.custom, [ca.id]);
  assert.match(went[1].name, /Overconfident/);
});

test('offline tutor: 40 cards answered well and badly are told apart', async () => {
  const { readFileSync } = await import('node:fs');
  const cards = JSON.parse(readFileSync(new URL('./fixtures/offline_answers.json', import.meta.url), 'utf8'));
  const refused = [], accepted = []; let good = 0, bad = 0;
  for (const [q, a, right, wrong] of cards) {
    const { col, card } = oneCard(q, a);
    const passes = said => /How deep/.test(talk(col, card, [said])[0].message);
    for (const said of right) { good++; if (!passes(said)) refused.push(a + ' | ' + said); }
    for (const said of wrong) { bad++; if (passes(said)) accepted.push(a + ' | ' + said); }
  }
  assert.ok(refused.length <= good * 0.03, 'good answers refused:\n' + refused.join('\n'));
  assert.deepEqual(accepted, [], 'wrong answers accepted');
  assert.ok(bad > 80);
});

test('offline tutor: an answer the wrong way round is named, and costs the top grades', () => {
  const { col, card } = oneCard('What does ADH do in the kidney?', 'It increases water reabsorption in the collecting duct');
  const out = talk(col, card, ['it decreases water reabsorption in the collecting duct', 'it increases water reabsorption in the collecting duct', '3']);
  assert.match(out[0].message, /Check the direction: you said “decreases”/);
  assert.equal(out[2].grade, 2);
});

test('offline tutor: a size said of something else is not the card the wrong way round', () => {
  const { col, card } = oneCard('Why do multicellular organisms need specialised exchange surfaces?', 'Their surface area to volume ratio is small, so diffusion alone is too slow to supply all cells');
  const say = said => talk(col, card, [said])[0].message;
  assert.doesNotMatch(say('because they are big'), /Check the direction/);
  assert.doesNotMatch(say('they are larger'), /Check the direction/);
  assert.match(say('their surface area to volume ratio is large'), /Check the direction: you said “large”/);
});

test('an AI tutor\'s first question that gives the answer away is asked for once more', async () => {
  const q = 'What was the main cause of the 1931 sterling crisis?', a = "Loss of confidence in the pound after the European banking crisis, which drained Britain's gold reserves.";
  assert.equal(S.givenAway('Why did investors sell pounds in 1931, and what started it?', a, q), '');
  assert.match(S.givenAway("What was draining Britain's gold reserves in 1931?", a, q), /gold/);
  assert.equal(S.givenAway('What does this enzyme inhibitor compete for?', 'Vmax is unchanged and Km increases.', 'What does competitive inhibition do to Vmax and Km?'), '');
  assert.match(S.givenAway('Is it oublier?', 'oublier', "What is the French for 'to forget'?"), /oublier/);
  const { col, card } = oneCard(q, a), sent = [];
  const app = { col, settings: () => ({}), cardFront: () => q, tutorPrompt: () => 'PROMPT',
    ask: async p => { sent.push(p); return { message: sent.length === 1 ? 'What drained the gold reserves?' : 'What made people sell sterling?' }; } };
  assert.equal((await S.askTutor(app, card, [])).message, 'What made people sell sterling?');
  assert.equal(sent.length, 2); assert.match(sent[1], /GAVE AWAY PART OF THE ANSWER \(drained, gold, reserves\)/);
  sent.length = 0;
  await S.askTutor(app, card, [{ who: 't', text: 'x' }, { who: 's', text: 'y' }]);
  assert.equal(sent.length, 1, 'only the first question is checked');
});

test('a first question may use small words the answer also has', () => {
  const neuron = "Why does a neuron's resting membrane potential sit close to the potassium equilibrium potential?", k = 'At rest the membrane is far more permeable to K+ than to Na+.';
  assert.equal(S.givenAway('Why does it end up near the potassium value rather than the sodium one (Na+)?', k, neuron), '');
  assert.match(S.givenAway('Which ion is the resting membrane most permeable to?', k, neuron), /permeable/);
  const km = 'What does competitive inhibition do to Vmax and Km?';
  assert.equal(S.givenAway('What happens to Vmax and Km as the substrate increases?', 'Vmax is unchanged and Km increases.', km), '');
  assert.match(S.givenAway('Why is Vmax unchanged?', 'Vmax is unchanged and Km increases.', km), /unchanged/);
});

test('a telling word from a short answer counts as giving it away', () => {
  const ph = 'What happens to stroma pH in the light?', up = 'It rises, because protons are pumped into the thylakoid lumen.';
  assert.match(S.givenAway('How does the pH of the stroma change, and what is happening to protons that causes this?', up, ph), /protons/);
  assert.equal(S.givenAway('A chloroplast goes from darkness into bright light. Which way does the acidity of the stroma move, and why?', up, ph), '');
  assert.match(S.givenAway('The concern is what happens to serum potassium after it is given. What changes in the muscle?', 'It can cause a dangerous rise in potassium, because extra acetylcholine receptors spread across the muscle.', 'Why is suxamethonium avoided after major burns?'), /potassium/);
});

test('with the model on, answers in other words count and wrong ones still don\'t', async () => {
  const load = f => JSON.parse(readFileSync(new URL('./fixtures/' + f + '.json', import.meta.url))), scores = load('meaning_scores');
  let answer, good = 0, all = 0; const slipped = [];
  S.meaning = { on: () => true, judge: async (card, said) => { const k = Object.keys(scores).find(k => k.startsWith(answer + '|') && said.endsWith(k.slice(answer.length + 1))), s = scores[k]; assert.ok(s, said); return { same: s[0], sameLow: s[1], clash: s[2] }; } };
  try {
    for (const [q, a, right, wrong] of load('offline_answers').concat(load('offline_answers_unseen'))) {
      const { col, card } = oneCard(q, a); answer = a;
      const ok = async said => { S.offlineReset(); return /How deep/.test((await S.offlineReply(col, card, said, [{ who: 's', text: said }])).message); };
      for (const said of right) { all++; if (await ok(said)) good++; }
      for (const said of wrong) if (await ok(said)) slipped.push(a + ' | ' + said);
    }
    assert.deepEqual(slipped, []);
    assert.ok(good / all >= 0.94, good + ' of ' + all);
    // the model never vouches for a wrong year, and no answer from it leaves the words to decide
    assert.equal(S.sameMeaning('9 November 1989', '9 November 1998', 'When did the Berlin Wall fall?', { same: 1, sameLow: 1, clash: 0 }), '');
    // a lost minus sign is wrong, whatever the model says
    assert.equal(S.contradictions('cos x', '-cos x').length, 1);
    assert.equal(S.contradictions('cos x', "it's cos x").length, 0);
    assert.equal(S.contradictions('-70 mV', '−70 mV').length, 0);
    S.meaning.judge = async () => null; S.offlineReset();
    const { col, card } = oneCard('What does insulin do?', 'It lowers blood glucose');
    assert.match((await S.offlineReply(col, card, 'lowers glucose in the blood', [{ who: 's', text: 'x' }])).message, /How deep/);
  } finally { delete S.meaning; S.offlineReset(); }
});

test('offline tutor: an answer it cannot match can be compared with the card', () => {
  const { col, card } = oneCard('What did the Magna Carta establish?', 'That the king was subject to the law');
  const out = talk(col, card, ["the king wasn't above the law", 'Compare with the card', 'maybe', 'Yes', 'Could apply it']);
  assert.deepEqual(out[0].choices, ['Compare with the card']);
  assert.match(out[1].message, /\*\*The card:\*\* That the king was subject to the law/);
  assert.match(out[1].message, /\*\*You:\*\* the king wasn't above the law/);
  assert.deepEqual(out[1].choices, ['Yes', 'Partly', 'No']);
  assert.match(out[2].message, /yes, partly or no/);
  assert.match(out[3].message, /How deep/);
  assert.equal(out[4].grade, 3, 'your own word for it never earns Easy');
  assert.equal(talk(col, card, ['he had to follow rules made by parliament', 'compare', 'no'])[2].grade, 1);
  assert.equal(talk(col, card, ['he had to follow rules made by parliament', 'compare', 'partly'])[2].grade, 2);
  assert.equal(talk(col, card, ['hint', 'he had to follow the rules too', 'compare', 'yes', '3'])[4].grade, 1, 'a hint still counts');
  assert.match(talk(col, card, ['compare'])[0].message, /Answer first/);
  // three real tries end in a comparison, not in Again
  assert.match(talk(col, card, ['rulers must obey parliament', 'monarchs have limits now', 'nobody stands over statutes'])[2].message, /judge it yourself/);
});

test('offline tutor: more for less, and a comparison turned round, are the wrong way', () => {
  const back = 'Less ATP is made, as the sea heats faster than the land';
  assert.equal(S.contradictions(back, 'more ATP is made').length, 1);
  assert.equal(S.contradictions(back, 'less ATP is made').length, 0);
  assert.equal(S.contradictions(back, 'the land heats faster than the sea').length, 1);
  assert.equal(S.contradictions(back, 'the land heats slower than the sea').length, 0);
  assert.equal(S.contradictions('It doubles', 'it halves').length, 1);
});

test('offline tutor: on cards it had never seen, no good answer ends as wrong', async () => {
  const { readFileSync } = await import('node:fs');
  const cards = JSON.parse(readFileSync(new URL('./fixtures/offline_answers_dec28.json', import.meta.url), 'utf8'));
  let refused = 0, bad = 0;
  for (const [q, a, right, wrong] of cards) {
    const { col, card } = oneCard(q, a);
    for (const said of right) {
      const r = talk(col, card, [said])[0];
      assert.ok(/How deep/.test(r.message) || r.choices && r.choices[0] === 'Compare with the card', a + ' | ' + said + '\n' + r.message);
    }
    for (const said of wrong) { bad++; if (!/How deep/.test(talk(col, card, [said])[0].message)) refused++; }
  }
  assert.ok(refused >= 18, refused + ' of ' + bad + ' wrong answers refused');
});

test('offline tutor: cards in the app\'s other seven languages', async () => {
  const { readFileSync } = await import('node:fs');
  const cards = JSON.parse(readFileSync(new URL('./fixtures/offline_answers_languages.json', import.meta.url), 'utf8'));
  let good = 0, passed = 0;
  for (const [q, a, right, wrong] of cards) {
    const { col, card } = oneCard(q, a);
    for (const said of right) { good++; if (/How deep/.test(talk(col, card, [said])[0].message)) passed++; }
    for (const said of wrong) assert.doesNotMatch(talk(col, card, [said])[0].message, /How deep/, a + ' | ' + said);
  }
  assert.ok(passed >= good * 0.9, passed + ' of ' + good + ' good answers accepted');
  assert.deepEqual(['El perro come', 'Le chat et la souris', 'Der Hund und die Katze', 'O cão é grande', '犬です', '狗', '개', 'The dog barks'].map(S.tongueOf),
    ['es', 'fr', 'de', 'pt', 'ja', 'zh', 'ko', 'en']);
});

test('offline tutor: speaks the app\'s language, and understands its own buttons', async () => {
  const { readFileSync } = await import('node:fs');
  for (const code of ['es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'ja-JP', 'zh-CN', 'ko-KR']) {
    const ui = JSON.parse(readFileSync(new URL('../claude-app/oni/assets/i18n/' + code + '.json', import.meta.url), 'utf8')).__ui;
    globalThis.onigiriPhrase = text => { assert.ok(ui[text], code + ' has no: ' + text); return ui[text]; };
    try {
      const { col, card } = oneCard('Why does ice float?', 'Because ice is less dense than liquid water');
      const out = talk(col, card, ['', 'its molecules sit further apart in a lattice', ui['Compare with the card'], ui.Yes, ui['Could explain why']]);
      assert.deepEqual(out[1].choices, [ui['Compare with the card']]);
      assert.deepEqual(out[2].choices, [ui.Yes, ui.Partly, ui.No]);
      assert.equal(out[4].done, true, code); assert.equal(out[4].depth, 2);
      const word = /[“«„「‘]\s?([^”»“」’]+?)\s?[”»“」’]/.exec(ui['Offline tutor (no AI connected). Answer in your own words and I\'ll check it against the key terms. Type “hint” for a clue (it counts as help).'])[1];
      assert.equal(talk(col, card, [word])[0].assisted, true, code + ' hint word ' + word);
    } finally { delete globalThis.onigiriPhrase; }
  }
});

test('the tutor without AI catches two things swapped round, and knows everyday wordings', () => {
  const cards = JSON.parse(readFileSync(new URL('./fixtures/offline_answers_round3.json', import.meta.url), 'utf8'));
  const slipped = []; let good = 0, passed = 0, bad = 0;
  for (const [q, a, right, wrong] of cards) {
    const { col, card } = oneCard(q, a), ok = said => /How deep/.test(talk(col, card, [said])[0].message);
    for (const said of right) { good++; if (ok(said)) passed++; }
    for (const said of wrong) { bad++; if (ok(said)) slipped.push(a + ' | ' + said); }
  }
  // Two in ten good answers still need "Compare with the card": words alone can't follow meaning.
  assert.ok(passed >= good * 0.76, passed + ' of ' + good + ' good answers accepted');
  assert.ok(slipped.length <= bad * 0.06, 'wrong answers accepted:\n' + slipped.join('\n'));
  const says = (q, a, said) => { const { col, card } = oneCard(q, a); return talk(col, card, [said])[0].message; };
  assert.doesNotMatch(says('Why are leaves green?', 'Chlorophyll reflects green light and absorbs red and blue', 'chlorophyll absorbs green light and reflects red and blue'), /How deep/);
  assert.doesNotMatch(says('How many items fit in short-term memory?', 'About seven items for thirty seconds', 'about 30 items for 7 seconds'), /How deep/);
  // an answer that begins with "helps" or "shows" is an answer, not a call for help
  assert.doesNotMatch(says('What does the hippocampus do?', 'Forms new long-term memories', 'helps make new memories that last a long time'), /Hint 1/);
  assert.match(says('What does the hippocampus do?', 'Forms new long-term memories', 'help'), /Hint 1/);
});

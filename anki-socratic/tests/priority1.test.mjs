import test from 'node:test';
import assert from 'node:assert/strict';
import '../claude-app/js/core.js';

globalThis.OSR = {};
await import('../claude-app/js/study.js');

const K = globalThis.OSRCore;
const S = globalThis.OSR.studyLab;

test('Priority 1.2: complete evidence preserves decisive late points, worked calculations, multi-field notes, and image flags', () => {
  const col = new K.Col();
  col.d.settings = {};

  // 1. Long answer (> 600 chars) with decisive point near the end
  const filler = 'Background context explaining standard equilibrium conditions and intermediate steps. '.repeat(8);
  const decisive = 'DECISIVE_POINT: Increasing temperature shifts the endothermic reaction right and raises Kc.';
  const longNote = col.addNote('basic', ['How does temperature affect Kc here?', filler + '\n\n' + decisive], 1, []);
  const longCard = col.cardsOf[longNote.id][0];
  const evLong = S.cardEvidence(col, longCard);
  assert(evLong.a.includes(decisive), 'long answer must retain decisive point near the end');
  const formattedLong = S.formatCardEvidence(evLong, { label: 'c1' });
  assert(formattedLong.includes(decisive), 'formatted prompt evidence must retain decisive point');
  assert(formattedLong.includes('[card:' + longCard.id + ']'), 'formatted evidence must link original card ID');

  // 2. Worked calculation preserving line breaks
  const calcAnswer = 'Step 1: n = m / Mr = 4.4 / 44 = 0.10 mol\nStep 2: V = n * 24 = 2.4 dm^3\nFinal answer: 2.4 dm^3';
  const calcNote = col.addNote('basic', ['Calculate gas volume of 4.4 g CO2 at RTP'], 1, []);
  calcNote.f[1] = calcAnswer.replace(/\n/g, '<br>');
  const calcCard = col.cardsOf[calcNote.id][0];
  const evCalc = S.cardEvidence(col, calcCard);
  assert(evCalc.a.includes('Step 1:') && evCalc.a.includes('Step 2:') && evCalc.a.includes('Final answer: 2.4 dm^3'));
  assert(evCalc.a.includes('\n'), 'worked calculation should preserve line breaks');

  // 3. Multi-field note (Socratic / custom fields)
  col.d.models.multi = {
    id: 'multi',
    name: 'MultiField',
    fields: ['Front', 'Answer', 'Elaboration', 'WorkedExample', 'Source'],
    tmpls: [{ name: 'Card 1', q: '{{Front}}', a: '{{FrontSide}}<hr>{{Answer}}' }]
  };
  const multiNote = col.addNote('multi', [
    'State Faraday law',
    'Induced EMF is proportional to rate of change of magnetic flux linkage',
    'Direction opposes the change (Lenz law)',
    'Example: N=200, dPhi/dt = 0.05 -> EMF = 10 V',
    'Physics Textbook Ch. 14'
  ], 1, []);
  const multiCard = col.cardsOf[multiNote.id][0];
  const evMulti = S.cardEvidence(col, multiCard);
  assert.equal(evMulti.extraFields.length, 2);
  const formattedMulti = S.formatCardEvidence(evMulti);
  assert(formattedMulti.includes('WorkedExample: Example: N=200'));
  assert(formattedMulti.includes('Source: Physics Textbook Ch. 14'));

  // 4. Image-based card and image-only card
  const imgNote = col.addNote('basic', ['Identify structure X <img src="heart.png" alt="Cardiac valve">', 'Mitral valve'], 1, []);
  const evImg = S.cardEvidence(col, col.cardsOf[imgNote.id][0]);
  assert.equal(evImg.imageCount, 1);
  assert.equal(evImg.hasMediaOnly, false);
  assert(evImg.uninspected.some(u => u.includes('1 image') && u.includes('Cardiac valve')));
  assert(S.formatCardEvidence(evImg).includes('[Uninspected evidence:'));

  const imgOnlyNote = col.addNote('basic', ['<img src="occlusion.png">', '<img src="occlusion_ans.png">'], 1, []);
  const evImgOnly = S.cardEvidence(col, col.cardsOf[imgOnlyNote.id][0]);
  assert.equal(evImgOnly.hasMediaOnly, true);
  assert.equal(evImgOnly.imageCount, 2);

  // 5. Batching reduces batch size instead of truncating long cards
  const huge = 'Paragraph content. '.repeat(250);
  const items = [1, 2, 3, 4].map(i => ({ t: { cid: i, q: 'Q' + i, a: huge, extraFields: [], uninspected: [] } }));
  const batches = S.batchEvidence(items, { maxBatchChars: 10000, maxCards: 10 });
  assert(batches.length >= 2, 'long cards should split into smaller batches rather than truncating');
  assert.equal(batches.reduce((sum, b) => sum + b.length, 0), 4);

  // 6. Meaningful boundary splitting when a single card exceeds safety limit
  const split = S.splitEvidence('First paragraph here.\n\nSecond paragraph here.\n\nThird very long paragraph here.', 48);
  assert.equal(split.truncated, true);
  assert.equal(split.text, 'First paragraph here.\n\nSecond paragraph here.');
});

test('Priority 1.3: unified deck selection, exclusions, child exam-date overrides, and nearest suitable parent', () => {
  const col = new K.Col();
  col.d.settings = {};
  const bio = col.deckId('Biology', true);
  const cell = col.deckId('Biology::Cell', true);
  const atp = col.deckId('Biology::Cell::ATP', true);
  const eco = col.deckId('Biology::Ecology', true);
  const hiddenDeck = col.deckId('Biology::HiddenSub', true);
  col.setDeckHidden(hiddenDeck, true);

  // Empty parent (Biology), populated deeply nested child (Biology::Cell::ATP)
  const n1 = col.addNote('basic', ['ATP Q1', 'A1'], atp, []);
  const n2 = col.addNote('basic', ['ATP Q2', 'A2'], atp, []);
  // Multi-card note (cloze with 2 cards) in Biology::Cell
  const nCloze = col.addNote('cloze', ['{{c1::Mitochondria}} make {{c2::ATP}}', ''], cell, []);
  assert.equal(col.cardsOf[nCloze.id].length, 2);
  // Suspended card in ATP
  const nSusp = col.addNote('basic', ['Susp Q', 'A'], atp, []);
  col.cardsOf[nSusp.id][0].queue = -1;
  // Card pulled into a filtered deck
  const nFilt = col.addNote('basic', ['Filt Q', 'A'], atp, []);
  const cFilt = col.cardsOf[nFilt.id][0];
  cFilt.odid = atp;
  cFilt.did = 9999;
  // Card in hidden subdeck
  col.addNote('basic', ['HiddenSub Q', 'A'], hiddenDeck, []);
  // Card in sibling subdeck Ecology
  const nEco = col.addNote('basic', ['Eco Q', 'A'], eco, []);

  // Direct parent only (includeSubdecks: false) -> 0 cards
  const directBio = S.selectCards(col, { did: bio, includeSubdecks: false });
  assert.equal(directBio.cards.length, 0);

  // Parent with subdecks (Exam prep: all cards, onePerNote: false) -> 2 ATP + 2 Cloze + 1 Eco = 5
  const subBioAll = S.selectCards(col, { did: bio, includeSubdecks: true, onePerNote: false });
  assert.equal(subBioAll.cards.length, 5);
  assert.equal(subBioAll.excluded.hidden, 1);
  assert.equal(subBioAll.excluded.filtered, 1);
  assert.equal(subBioAll.excluded.hiddenDeck, 1);
  assert.equal(subBioAll.excluded.siblingCards, 0);

  // Parent with subdecks (Practice paper: onePerNote: true) -> 4 cards (1 sibling card excluded)
  const subBioOne = S.selectCards(col, { did: bio, includeSubdecks: true, onePerNote: true });
  assert.equal(subBioOne.cards.length, 4);
  assert.equal(subBioOne.excluded.siblingCards, 1);
  assert(S.formatExclusions(subBioOne.excluded).includes('1 extra card from the same note'));

  // Nearest suitable parent for Ecology (only 1 card) -> Biology (4 eligible one-per-note cards)
  const parent = S.nearestSuitableParent(col, eco, 3, { onePerNote: true, includeFiltered: false });
  assert.equal(parent.did, bio);
  assert.equal(parent.count, 4);

  // Child exam-date override preserved while sibling inherits parent date
  const date = delta => new Date((K.today() + delta) * 86400000).toISOString().slice(0, 10);
  col.d.settings.examDates = { [bio]: date(20), [atp]: date(5) };

  const cAtp = col.cardsOf[n1.id][0];
  const cEco = col.cardsOf[nEco.id][0];
  const planAtp = S.plan(col, cAtp);
  const planEco = S.plan(col, cEco);
  assert.equal(planAtp.sourceDid, atp);
  assert.equal(planAtp.inherited, false);
  assert.equal(Math.round(planAtp.days), 5);
  assert.equal(planEco.sourceDid, bio);
  assert.equal(planEco.inherited, true);
  assert.equal(Math.round(planEco.days), 20);
  assert(planAtp.target > planEco.target, 'closer child exam date should produce higher target retention');
});

test('Priority 1.4: unified theme mode and palette clearing preserve typography and wallpaper customisations', async () => {
  const settings = {
    theme: 'system',
    look: {
      preset: 'ocean',
      font: 'serif',
      density: 'compact',
      radius: 16,
      glass: 40,
      light: { accent: '#1e78c8', bg: '#eaf1f7' },
      dark: { accent: '#4ea5ff', bg: '#0e1620' }
    },
    onigiriExt: { onigiriThemeMode: 'light', colors: { light: {}, dark: {} }, things_theme: {} }
  };
  let applyCount = 0;
  const col = new K.Col();
  col.d.settings = settings;
  globalThis.OSR.col = col;
  globalThis.OSR.settings = () => settings;
  globalThis.OSR.save = () => {};
  globalThis.OSR.applyLook = () => { applyCount++; };

  await import('../claude-app/oni/onigiri_core.js');
  const Oni = globalThis.OSROnigiri;
  const res = Oni.themes.applyTheme({
    name: 'Matcha Garden Extended Palette Name',
    light: { '--bg': '#f2f6ef', '--accent-color': '#4c8c4a' },
    dark: { '--bg': '#121a12', '--accent-color': '#7bc478' }
  }, 'Matcha Garden Extended Palette Name');
  assert.equal(res.ok, true);
  assert.equal(settings.onigiriExt.activeThemeName, 'Matcha Garden Extended Palette Name');
  assert.equal(settings.look.preset, undefined, 'stale preset must be cleared on official theme apply');
  assert.equal(settings.look.light.accent, undefined, 'stale palette accent override cleared');
  assert.equal(settings.look.font, 'serif', 'typography customisation preserved');
  assert.equal(settings.look.density, 'compact', 'density customisation preserved');
  assert.equal(settings.look.radius, 16, 'radius customisation preserved');
  assert.equal(settings.look.glass, 40, 'glass customisation preserved');
  assert(applyCount >= 1, 'applyLook must be triggered');
});

test('Multi-deck selection, structured AI spec discovery, and 1-5 Socratic mastery ratings', async () => {
  await import('../claude-app/js/coverage.js');
  const col = new K.Col();
  col.d.settings = {};
  const d1 = col.deckId('Bio::2.1.1', true);
  const d2 = col.deckId('Bio::3.1.1', true);
  col.addNote('basic', ['State role of mitochondria', 'ATP synthesis via aerobic respiration'], d1, []);
  col.addNote('basic', ['Explain gas exchange in alveoli', 'Large surface area and thin epithelium'], d2, []);

  // Multi-deck selection combines both decks without duplicates
  const multi = S.selectCardsMulti(col, { dids: [d1, d2], includeSubdecks: true });
  assert.equal(multi.cards.length, 2);

  // Structured spec saving & flattening
  const saved = S.saveStructuredSpec(col, d1, {
    title: 'OCR A-Level Biology A (H420)',
    topics: [
      { topic: 'Module 2: Foundations', points: [{ code: '2.1.1(a)', text: 'Use of microscopy' }, { code: '2.1.1(b)', text: 'Ultrastructure of eukaryotic cells' }] },
      { topic: 'Module 3: Exchange', points: [{ code: '3.1.1(a)', text: 'Need for specialised exchange surfaces' }] }
    ]
  });
  assert.equal(saved.topics.length, 2);
  assert.equal(saved.flat.length, 3);
  assert.equal(S.getStructuredSpec(col, d1).title, 'OCR A-Level Biology A (H420)');

  // 1-5 Socratic mastery ratings
  const rated = S.setSpecRating(col, d1, '2.1.1(a) Use of microscopy', 4, 'Strong explanation of resolution vs magnification');
  assert.equal(rated.rating, 4);
  assert.equal(rated.attempts, 1);
  const fetched = S.getSpecRating(col, d1, '2.1.1(a) Use of microscopy');
  assert.equal(fetched.rating, 4);
  assert.equal(S.setSpecRating(col, d1, '2.1.1(a) Use of microscopy', 9, 'Clamped').rating, 5);
  assert.equal(S.getSpecRating(col, d1, '2.1.1(a) Use of microscopy').attempts, 2);

  // AI spec discovery using mocked OSR.ask
  globalThis.OSR.ask = async (prompt) => {
    assert(prompt.includes('OCR A-Level Biology'));
    return {
      title: 'OCR A-Level Biology A (H420)',
      topics: [{ topic: '2.1.1 Cell structure', points: [{ code: '2.1.1(a)', text: 'Light and electron microscopy' }] }]
    };
  };
  const discovered = await S.discoverSpec(col, { query: 'OCR A-Level Biology', dids: [d1, d2] });
  assert.equal(discovered.title, 'OCR A-Level Biology A (H420)');
  assert.equal(discovered.topics[0].points.length, 1);
});

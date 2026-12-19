// Stage 3C: the Mistake Notebook view and the offline tutor, in the built single file.
// node tests/notebook.browser.cjs "companion/dist/Socratic Review.html"  (NODE_PATH must include Playwright)
const { chromium, webkit } = require('playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert');
const path = require('node:path');
const file = process.argv[2] || 'companion/dist/Socratic Review.html';
const shots = process.env.SHOTS || '';
(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, r => r.abort());
    await page.goto(pathToFileURL(path.resolve(file)).href);
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs, null, { timeout: 15000 });
    await page.evaluate(() => {
      const O = OSR, k = O.K, c = O.col = new k.Col(); c.d.settings = { tutorOffline: true, tutorAuto: false };
      const bio = c.deckId('Biology', true), chem = c.deckId('Chemistry', true), now = Date.now() - 86400000;
      const rows = [[bio, 'What does catalase do?', 'Breaks down hydrogen peroxide into water and oxygen'],
        [chem, 'Which compound decomposes to water and oxygen?', 'Hydrogen peroxide'],
        [bio, 'What do enzymes do?', 'Enzymes lower the activation energy of reactions'],
        [chem, 'What is an exothermic reaction?', 'A reaction that releases energy to the surroundings']];
      rows.forEach(([did, q, a], i) => {
        const n = c.addNote('basic', [q, a], did, []), card = c.cardsOf[n.id][0];
        Object.assign(card, { type: 2, queue: 2, due: k.today() + 4, ivl: 6, s: 6, d: 5 });
        c.d.revlog.push({ id: now + i, cid: card.id, ease: 1, type: 1, ivl: 6, confidence: i % 2 ? 'Unsure' : 'Sure' });
      });
      c.d.tutorLog = [{ t: now + 10, cid: c.d.cards[0].id, g: 1, m: 'Said it makes hydrogen peroxide' }];
      c.rebuild && c.rebuild();
      O.go('stats', { view: 'notebook' });
    });
    const wait = fn => page.waitForFunction(fn, null, { timeout: 6000 });
    await wait(() => OSR.win.document.querySelector('.osr-nb-card'));
    // Both the home and tab bundles need icons alongside the notebook.
    const shortcut = await page.evaluate(() => OSR.win.OSRIcon.keys('Mod+Shift+D'));
    assert.match(shortcut, /^(?:⌘⇧D|Ctrl\+Shift\+D)$/);
    const info = await page.evaluate(() => {
      const d = OSR.win.document;
      return { cards: d.querySelectorAll('.osr-nb-card').length, concepts: [...d.querySelectorAll('.osr-nb-clist b')].map(b => b.textContent), over: d.querySelector('[data-drill="confident"]').textContent };
    });
    console.log(info);
    assert.equal(info.cards, 4);
    assert.ok(info.concepts.some(x => /hydrogen|peroxide/.test(x)), 'cross-deck concept found');
    assert.match(info.over, /\(2\)/);
    if (shots) await page.screenshot({ path: shots + '/notebook-desktop.png', fullPage: true });

    // a reflection is saved and filters by it
    await page.evaluate(() => { const ta = OSR.win.document.querySelector('[data-note]'); ta.value = 'Mixed up the reactant and the product'; ta.dispatchEvent(new Event('blur')); });
    assert.ok(await page.evaluate(() => Object.keys(OSR.col.d.mistakeNotes || {}).length === 1));
    await page.evaluate(() => { const s = OSR.win.document.querySelector('[data-f="kind"]'); s.value = 'noted'; s.dispatchEvent(new Event('change')); });
    await wait(() => OSR.win.document.querySelectorAll('.osr-nb-card').length === 1);

    if (shots) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { const s = OSR.win.document.querySelector('[data-f="kind"]'); s.value = 'all'; s.dispatchEvent(new Event('change')); });
      await page.waitForTimeout(400);
      await page.screenshot({ path: shots + '/notebook-phone.png' });
      await page.setViewportSize({ width: 1280, height: 900 });
    }

    // drill overconfident misses: only the two cards marked Sure
    await page.evaluate(() => OSR.win.document.querySelector('[data-drill="confident"]').click());
    await wait(() => OSR.review && OSR.review.custom && OSR.review.card);
    assert.equal(await page.evaluate(() => OSR.review.custom.length), 2);

    // offline tutor on the enzymes card
    await page.evaluate(() => { const c = OSR.col.d.cards[2]; OSR.customSession(c.did, [c.id]); });
    await wait(() => OSR.review && OSR.review.card && OSR.review.card.id === OSR.col.d.cards[2].id);
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => {
      const S = OSR.studyLab, c = OSR.review.card, turns = [];
      S.offlineReset();
      const say = t => { if (t) turns.push({ who: 's', text: t }); const r = S.offlineTutor(OSR.col, c, t, turns); turns.push({ who: 't', text: r.message }); return r; };
      say(''); say('enzymes lower the activation energy of reactions'); return say('2');
    });
    assert.equal(r.done, true); assert.equal(r.grade, 3);
    assert.deepEqual(errors, []);
    console.log('notebook + offline tutor OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });

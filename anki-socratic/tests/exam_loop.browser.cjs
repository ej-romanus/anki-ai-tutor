// Stage 3C: the syllabus loop on the Exam page. Past papers give each syllabus point a score
// trend, a drill of the cards behind lost marks, and a way to make cards for it; Coverage
// offers cards for every uncovered point.
// node tests/exam_loop.browser.cjs "companion/dist/Socratic Review.html"  (NODE_PATH must include Playwright)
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
      const O = OSR, k = O.K, c = O.col = new k.Col(); c.d.settings = {};
      const did = c.deckId('Biology', true), ids = [];
      for (let i = 0; i < 4; i++) ids.push(c.cardsOf[c.addNote('basic', ['Q' + i, 'A' + i], did, []).id][0].id);
      const paper = (at, osm, enz) => ({ id: 'p' + at, at, did, deckName: 'Biology', subject: 'A Level Biology', got: osm + enz, max: 12, phase: 'done',
        qs: [{ topic: 'Osmosis', marks: 6, cards: [ids[0], ids[1]] }, { topic: 'Enzymes', marks: 6, cards: [ids[2]] }],
        res: [{ marks: osm }, { marks: enz }], topics: { Osmosis: [osm, 6], Enzymes: [enz, 6] } });
      c.d.exams = { history: [paper(Date.now() - 3 * 864e5, 1, 5), paper(Date.now() - 864e5, 4, 6)], run: null };
      O.go('exam');
    });
    await page.waitForFunction(() => OSR.win.document.querySelector('.osr-exam-trow'), null, { timeout: 8000 });
    const rows = await page.evaluate(() => [...OSR.win.document.querySelectorAll('.osr-exam-trow')].map(r => r.innerText.replace(/\s+/g, ' ')));
    console.log(rows);
    assert.match(rows[0], /^Osmosis 5\/12/);
    assert.match(rows[0], /▲ 50 pts/);
    assert.match(rows[0], /Drill 2 cards/);
    assert.match(rows[1], /Enzymes 11\/12/);
    assert.ok(!/Drill/.test(rows[1]) || /Drill 1 card/.test(rows[1]));
    if (shots) { await page.evaluate(() => OSR.win.document.querySelector('.osr-exam-trends').scrollIntoView()); await page.screenshot({ path: shots + '/exam-trends.png' }); }
    await page.evaluate(() => OSR.win.document.querySelector('[data-tdrill="0"]').click());
    await page.waitForFunction(() => OSR.review && OSR.review.custom, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => OSR.review.custom.length), 2);
    // Make cards goes to Add with the point filled in
    await page.evaluate(() => { OSR.endReview && OSR.endReview(); OSR.go('exam'); });
    await page.waitForFunction(() => OSR.win.document.querySelector('[data-tmake="0"]'), null, { timeout: 8000 });
    await page.evaluate(() => OSR.win.document.querySelector('[data-tmake="0"]').click());
    await page.waitForFunction(() => /Osmosis/.test((OSR.win.document.querySelector('[data-x="style"]') || {}).value || ''), null, { timeout: 8000 });
    assert.deepEqual(errors, []);
    console.log('exam loop OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });

const {chromium, webkit} = require('playwright');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');
(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route(/^https?:/, r => r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(pathToFileURL(process.argv[2]).href);
    const ready = () => page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs);
    await ready();
    async function open(screen, selector) {
      await page.evaluate(screen => OSR.go(screen,{}),screen);
      await page.waitForFunction(s => OSR.win?.document.querySelector(s),selector);
    }
    await open('appearance','[data-icon-preview]');
    await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector('[data-icon-bg]').value = '#ab3410';
      const ink = d.querySelector('[data-icon-brain]');
      ink.value = '#fffefe';
      ink.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => document.querySelector('link[rel=icon]').href.length > 9000);
    await page.reload(); await ready();
    assert.deepEqual(await page.evaluate(() => OSR.iconColours()), ['#ab3410','#fffefe']);
    await open('appearance','[data-icon-reset]');
    await page.evaluate(() => OSR.win.document.querySelector('[data-icon-reset]').click());
    assert.deepEqual(await page.evaluate(() => OSR.iconColours()), ['#192561','#95f5df']);
    console.log('Icon settings survive restart and reset');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});

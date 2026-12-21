// Stage 3C: local models on top of Settings > AI tutor (Find models, a faked Ollama server),
// the daily AI call cap with its usage line, and the offline fallback when the server is down.
// node tests/ai_local.browser.cjs "companion/dist/Socratic Review.html"  (NODE_PATH must include Playwright)
const { chromium, webkit } = require('playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    let up = true;
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.route(/^https?:/, r => r.abort());
    await page.route(/^http:\/\/127\.0\.0\.1:11434\//, async r => {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
      if (!up) return r.abort();
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (r.request().url().endsWith('/v1/models'))
        return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'qwen3:4b' }, { id: 'llama3.2:3b' }] }) });
      return r.fulfill({ status: 200, headers: cors, contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: '{"message": "What lowers activation energy?", "done": false}' } }] }) });
    });
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(pathToFileURL(path.resolve(process.argv[2])).href);
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs && window.OSRAI);

    // Find models fills the model box from the server, then Save picks the local route.
    await page.evaluate(() => OSR.go('settings', { onigiriPage: 'ai_tutor' }));
    await page.waitForFunction(() => OSR.win.document.querySelector('[data-find-local]'));
    await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector('[data-local-server]').value = 'ollama';
      d.querySelector('[data-find-local]').click();
    });
    await page.waitForFunction(() => /2 models found/.test(OSR.win.document.querySelector('[data-local-status]').textContent));
    const model = await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector('[data-save-local]').click();
      return [d.querySelector('[data-local-model]').value, d.querySelectorAll('#osr-local-models option').length,
        !!d.querySelector('[data-local-server] option[value=webgpu]')];
    });
    assert.deepEqual(model, ['qwen3:4b', 2, true]);
    console.log('Find models fills the local model list');

    // Usage is counted per call; the cap stops the second call with an offline-able error.
    const capped = await page.evaluate(async () => {
      const s = OSR.settings(); s.aiDailyCap = 1; delete s.aiUsage;
      const first = (await OSR.ask('Reply with JSON only', 'quick')).message;
      const line = OSRAI.usageLine(s);
      const second = await OSR.ask('again', 'quick').then(() => null, e => e);
      return [first, OSRAI.usageToday(s).calls, line, second && second.code,
        OSR.studyLab.offlineFallback(second)];
    });
    assert.equal(capped[0], 'What lowers activation energy?');
    assert.equal(capped[1], 1);
    assert.match(capped[2], /^Today: 1 of 1 AI call · about \d+ tokens sent/);
    assert.deepEqual(capped.slice(3), ['unavailable', true]);
    console.log('Daily cap and usage line work');

    // The settings field shows and changes the cap.
    await page.evaluate(() => OSR.go('settings', { onigiriPage: 'ai_tutor' }));
    await page.waitForFunction(() => /Today: 1 of 1/.test(OSR.win.document.querySelector('[data-ai-usage]')?.textContent || ''));
    await page.evaluate(() => { const i = OSR.win.document.querySelector('[data-x=aiDailyCap]'); i.value = '0'; i.dispatchEvent(new Event('change')); });
    assert.equal(await page.evaluate(() => OSR.settings().aiDailyCap), 0);

    // A local server that isn't running counts as "no AI", so the tutor can fall back to offline hints.
    up = false;
    const down = await page.evaluate(async () => {
      const e = await OSR.ask('x', 'quick').then(() => null, e => e);
      localStorage.removeItem('osr.localModel');
      return [e && e.code, OSR.studyLab.offlineFallback(e)];
    });
    assert.deepEqual(down, ['local_unreachable', true]);
    console.log('An unreachable local server falls back to the offline tutor');

    // First time the tutor needs an AI and no helper app answers: one press per way in.
    const ask = () => page.evaluate(() => { const s = OSR.settings(); s.aiSetupDone = false; s.aiEnabledProviders = []; delete s.aiPhoneHandoffOnly; delete s.tutorOffline; s.aiDailyCap = 0;
      window.setupDone = undefined; OSR.win.OSRTabs.aiSetupDialog({ fromTutor: true }).then(v => { window.setupDone = v; }); });
    await ask();
    await page.locator('[data-way="none"]').last().click();
    await page.waitForFunction(() => window.setupDone === true);
    assert.equal(await page.evaluate(() => OSR.settings().tutorOffline), true);
    await ask();
    await page.locator('[data-way="paste"]').last().click();
    await page.waitForFunction(() => window.setupDone === true);
    assert.equal(await page.evaluate(() => OSR.settings().aiPhoneHandoffOnly), true);
    await ask();
    await page.locator('[data-way="more"]').last().click();
    await page.locator('[data-x="dlBridge"]').last().waitFor();
    await page.locator('[data-x="cancel"]').last().click();
    await page.waitForFunction(() => window.setupDone === false);
    console.log('Setting up the tutor takes one press per choice');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });

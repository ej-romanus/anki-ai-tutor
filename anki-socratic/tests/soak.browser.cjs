// Count retained objects after collection, not transient allocations mid-navigation.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const {pathToFileURL} = require("node:url");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({reducedMotion:"reduce"});
    const cdp = await page.context().newCDPSession(page);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route(/^https?:/, r => r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(pathToFileURL(process.argv[2]).href);
    await page.waitForFunction(() => window.OSR?.mounts);
    const id = await page.evaluate(() => OSR.col.d.cards[0].id);
    async function visit(screen) {
      await page.evaluate(({screen,id}) => {
        const before = OSR.mounts;
        if (screen === "review") OSR.customSession(OSR.col.card[id].did,[id]);
        else OSR.go(screen,{});
        window.expectedMount = before + 1;
      },{screen,id});
      await page.waitForFunction(screen => OSR.page === screen && OSR.mounts >= expectedMount, screen);
    }
    async function snapshot() {
      await page.waitForTimeout(1800);
      await cdp.send("HeapProfiler.collectGarbage");
      const {nodes,jsEventListeners,documents} = await cdp.send("Memory.getDOMCounters");
      const {usedSize} = await cdp.send("Runtime.getHeapUsage");
      return {nodes,jsEventListeners,documents,usedSize};
    }
    const samples = [];
    for (let cycle=1;cycle<=55;cycle++) {
      for (const dest of ["review","browse","settings","home"]) await visit(dest);
      if (cycle%10===5) {
        const sample = await snapshot();
        console.log(cycle, JSON.stringify(sample));
        samples.push(sample);
      }
    }
    const first = samples[0], last = samples.at(-1);
    assert.deepEqual(errors,[]);
    assert.ok(last.documents <= first.documents+1, "retained documents");
    assert.ok(last.nodes <= first.nodes*1.1, "DOM growth");
    assert.ok(last.jsEventListeners <= first.jsEventListeners+5,"listener growth");
    assert.ok(last.usedSize <= first.usedSize*1.25,"retained heap growth");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });

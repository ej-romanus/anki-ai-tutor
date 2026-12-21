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
    await page.evaluate(()=>OSR.go("settings",{}));
    await page.waitForFunction(()=>location.hash==="#preferences" && OSR.page==="settings");
    await page.evaluate(()=>OSR.go("browse",{}));
    await page.waitForFunction(()=>location.hash==="#browse" && OSR.page==="browse");
    await page.goBack();
    await page.waitForFunction(()=>location.hash==="#preferences" && OSR.page==="settings");
    await page.goForward();
    await page.waitForFunction(()=>location.hash==="#browse" && OSR.page==="browse");
    assert(!await page.locator("#views iframe").count());
    console.log("Settings, Browse, Back and Forward use one page");
    await open('appearance','[data-icon-preview]');
    await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector('[data-icon-preview]').closest('details').open = true;
      d.querySelector('[data-icon-bg]').value = '#ab3410';
      const ink = d.querySelector('[data-icon-brain]');
      ink.value = '#fffefe';
      ink.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => OSR.win.document.querySelector('[data-icon-preview] svg')?.getBoundingClientRect().width >= 60);
    await page.waitForFunction(() => document.querySelector('link[rel=icon]').href.length > 9000);
    await page.reload(); await ready();
    assert.deepEqual(await page.evaluate(() => OSR.iconColours()), ['#ab3410','#fffefe']);
    await open('appearance','[data-icon-reset]');
    await page.evaluate(() => OSR.win.document.querySelector('[data-icon-reset]').click());
    assert.deepEqual(await page.evaluate(() => OSR.iconColours()), ['#192561','#95f5df']);
    console.log('Icon settings survive restart and reset');
    await page.evaluate(() => OSR.go("settings",{onigiriPage:"ai_tutor"}));
    await page.waitForFunction(() => OSR.win.document.querySelector('[data-local-server]'));
    await page.evaluate(() => {
      const d = OSR.win.document;
      d.querySelector('[data-local-server]').value = 'ollama';
      d.querySelector('[data-local-model]').value = 'test-model';
      d.querySelector('[data-save-local]').click();
    });
    // Mock the local model transport without contacting a server or a cloud provider.
    const local = await page.evaluate(async () => {
      const original = window.fetch;
      let request;
      window.fetch = async (url, opts) => {
        request = [url,opts.credentials,opts.redirect,JSON.parse(opts.body).model];
        return new Response(JSON.stringify({choices:[{message:{content:'{"message":"test"}'}}]}));
      };
      try { return [(await OSR.ask("fixture")).message, ...request]; }
      finally { window.fetch = original; localStorage.removeItem("osr.localModel"); }
    });
    assert.deepEqual(local,['test','http://127.0.0.1:11434/v1/chat/completions','omit','error','test-model']);
    console.log("Local model route and JSON parsing passed");
    await open('import','[data-x=paste]');
    const imported = await page.evaluate(() => {
      const c = OSR.col, n = c.addNote("basic",["Roadmap test","Before"],c.d.conf.curDeck,["saved"]);
      const card = c.cardsOf[n.id][0];
      card.reps = 14;
      const d = OSR.win.document;
      d.querySelector('[data-x=paste]').value = "Roadmap test\tAfter";
      d.querySelector('[data-x=parse]').click();
      d.querySelector('[data-x=dupe]').value = "merge";
      d.querySelector('[data-x=map] [data-x=go]').click();
      return [n.f[1], n.tags[0], c.cardsOf[n.id][0].reps, n.id];
    });
    assert.deepEqual(imported.slice(0,3), ['After','saved',14]);
    console.log('TSV update preserves tags and reviews');
    await page.waitForFunction(() => OSR.page === 'home' && OSR.win.document.querySelector('#decktree'));
    await page.evaluate(id => {
      OSR.settings().tutorOffline = true;
      OSR.settings().tutorAuto = false;
      const card = OSR.col.cardsOf[id][0];
      OSR.customSession(card.did,[card.id]);
    },imported[3]);
    await page.waitForFunction(() => OSR.win.document.querySelector('#osr-divider'));
    await page.evaluate(() => OSR.win.document.querySelector('.osr-tutor-btn').click());
    await page.waitForFunction(() => OSR.win.document.body.classList.contains('osr-tutoring'));
    await page.waitForTimeout(400);
    // Full screen by default, as before the split pane; the layout button puts it beside the card.
    const fullW = await page.evaluate(() => Math.round(OSR.win.document.querySelector('#osr-tutor').getBoundingClientRect().width));
    assert.equal(fullW, 1280, 'tutor opens full screen by default');
    await page.evaluate(() => OSR.win.document.querySelector('[data-x="layout"]').click());
    assert.equal(await page.evaluate(() => OSR.settings().tutorLayout), 'split');
    const hidden = await page.evaluate(() => [...OSR.win.document.querySelectorAll('.ba-rv-answer, .ba-rv-ease')].every(e => !e.getClientRects().length));
    assert.ok(hidden, 'side by side, the card hides its answer and grades');
    const widths = () => page.evaluate(() => {
      const d = OSR.win.document;
      return ['#qa','#osr-tutor','#osr-divider'].map(s => Math.round(d.querySelector(s).getBoundingClientRect().width));
    });
    console.log('Desktop widths',await widths());
    assert.deepEqual(await widths(),[640,640,16]);
    await page.evaluate(() => OSR.win.document.querySelector('#osr-divider').focus());
    await page.keyboard.press('ArrowLeft');
    assert.ok((await widths())[1] > 640);
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(350);
    assert.deepEqual((await widths()).slice(1), [390,0]);
    console.log('Resizable tutor and phone layout passed');
    assert.equal(await page.evaluate(()=>!!OSR.settings().cardScripts),false);
    await page.evaluate(()=>{
      OSR.settings().cardScripts=true;
      const r=OSR.review;
      window.addEventListener("message",function observe(event) {
        if(event.data!=="card-ready") return;
        window.removeEventListener("message",observe);
        window.cardOrigin=event.origin;
      });
      OSR.col.tmplFor(r.card).a += '<script>document.body.dataset.fixture="ran";parent.postMessage("card-ready","*")</script>';
      OSR.showAnswer();
    });
    const frame=page.locator("#qa iframe");
    await page.waitForFunction(()=>window.cardOrigin!==undefined);
    assert.equal(await page.evaluate(()=>window.cardOrigin),"null");
    assert.equal(await frame.getAttribute("sandbox"),"allow-scripts");
    assert(await page.evaluate(()=>!document.body.dataset.fixture));
    console.log("Opt-in card script runs in an isolated document");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});

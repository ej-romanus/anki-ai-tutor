// Run with Playwright against a built companion HTML file.
const {chromium,webkit,devices} = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const mobile = process.env.DEVICE;
  const browser = process.env.WEBKIT ? await webkit.launch() : await chromium.launch({args:["--allow-file-access-from-files"]});
  try {
    const page = await browser.newPage({...devices[mobile], deviceScaleFactor:1, reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e); });
    await page.route(/^https?:/, route => route.abort());
    const file = process.argv[2] || "StudyBuild/Socratic Review.html";
    await page.route("https://socrates.test/", route => route.fulfill({path:file,contentType:"text/html"}));
    await page.goto("https://socrates.test/");
    await page.waitForFunction(() => window.OSR?.col && OSR.win?.OSRTabs);
    const png = await page.evaluate(() => {
      const c = OSR.col = new OSR.K.Col();
      c.d.settings = {tutorMode:"open"};
      const canvas = document.createElement("canvas");
      canvas.width = 600; canvas.height = 240;
      const data = canvas.toDataURL();
      OSR.mediaUrl = async () => data;
      const note = c.addNote("io", ["{{c1::image-occlusion:rect:left=0.1:top=0.2:width=0.3:height=0.4:label=ATP}}",'<img src="cell.png">',"Cell","",""],1,[]);
      window.prompts = [];
      OSR.ask = async prompt => {
        prompts.push(prompt);
        const visual = [null, {draw:[["box",20,30,180,60],["hide",110,60,"Energy"]]}, {search:"mitochondrion"}][prompts.length-1];
        return {message:"What is covered?",visual,done:false};
      };
      OSR.customSession(1,[c.cardsOf[note.id][0].id],true);
      return data;
    });
    if (!process.env.LIVE_COMMONS) {
      await page.route("https://commons.wikimedia.org/**", route => route.fulfill({json:{query:{pages:[
        {index:1,title:"File:Cell.png",imageinfo:[{mime:"image/png",thumburl:"https://thumb.wikimedia.org/wikipedia/commons/thumb/Cell.png"}]}
      ]}}}));
      await page.route("https://thumb.wikimedia.org/**", route => route.fulfill({contentType:"image/png",body:Buffer.from(png.split(",")[1],"base64")}));
    } else {
      await page.route(/^https:\/\/(commons|upload|thumb)\.wikimedia\.org\//, route => route.continue());
      page.on("requestfailed", r => console.log(r.url(),r.failure()));
    }
    await page.waitForFunction(() => OSR.review?.card && OSR.win.OSRTabs?.toggleTutor);
    await page.evaluate(() => OSR.win.OSRTabs.toggleTutor(true));
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-tutor-picture svg rect"));
    const review = await Promise.all(page.frames().map(async f => await f.locator("#osr-tutor").count() ? f : null));
    const tutor = review.find(Boolean).locator("#osr-tutor");
    const press = locator => mobile ? locator.tap() : locator.click();
    const click = name => press(tutor.getByRole("button",{name, exact:true}).first());
    if (mobile) {
      const buttons = await tutor.locator(".osr-tt-hints button").evaluateAll(list =>
        list.map(b => b.getBoundingClientRect().toJSON()));
      assert.ok(buttons.every(b => b.height >= 44 && b.top === buttons[0].top && b.right <= page.viewportSize().width));
      await tutor.locator("textarea").tap();
      // Simulate the host viewport shrinking while the iframe stays full size.
      const bottom = await page.evaluate(() => {
        const vv = visualViewport;
        Object.defineProperty(vv,"height",{configurable:true,value:innerHeight-260});
        vv.dispatchEvent(new Event("resize"));
        const field = OSR.win.document.querySelector("#osr-tutor textarea");
        const delta = field.getBoundingClientRect().bottom - vv.height;
        delete vv.height;
        vv.dispatchEvent(new Event("resize"));
        field.blur();
        return delta;
      });
      assert.ok(bottom <= 1, "Keyboard covers the answer field by " + bottom);
    }
    if (process.env.SNAP) await page.screenshot({path:"/private/tmp/soc-mobile.png"});
    await click("Reveal");
    assert.equal(await page.evaluate(() => OSR.win.document.querySelector(".osr-io-label text").textContent),"ATP");
    await click("Hide again");
    assert.equal(await page.evaluate(() => OSR.win.document.querySelector(".osr-io-label")),null);
    assert.match(await page.evaluate(() => prompts[0]), /"visual": null or one visual object/);
    await click("Occlude");
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-tutor-picture canvas"));
    assert.match(await page.evaluate(() => prompts[1]), /student revealed masks/);
    await click("Web image");
    await page.waitForFunction(() => OSR.win.document.querySelector(".osr-tutor-picture a")?.closest("figcaption").hidden === false, null, {timeout:18000});
    const image = review.find(Boolean).locator(".osr-tutor-picture").last();
    await press(image.getByText("Add mask"));
    const bounds = await image.locator("img").boundingBox();
    if (mobile && !process.env.WEBKIT) {
      const client = await page.context().newCDPSession(page);
      for (let i=0;i<=5;i++) {
        const t = (1+i)/10;
        await client.send("Input.dispatchTouchEvent", {
          type: i===0 ? "touchStart" : i===5 ? "touchEnd" : "touchMove",
          touchPoints: i===5 ? [] : [{x:bounds.x+bounds.width*t, y:bounds.y+bounds.height*t}]
        });
      }
    } else {
      await page.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + bounds.height * 0.1);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5, {steps:4});
      await page.mouse.up();
    }
    await page.setViewportSize(mobile ? {width:844,height:390} : {width:390,height:800});
    const masked = await image.locator(".osr-tutor-mask").boundingBox();
    const resized = await image.locator("img").boundingBox();
    assert.ok(Math.abs(masked.width - resized.width * 0.4) < 4);
    assert.ok(Math.abs(masked.height - resized.height * 0.4) < 4);
    await press(image.getByText("Reveal"));
    assert.equal(await image.locator(".osr-tutor-mask").count(),0);
    assert.equal(await page.evaluate(() => {
      OSR.settings().tutorMode = "card";
      const card = OSR.review.card;
      return OSR.tutorImages.reply(card,[{who:"t"}],{visual:{search:"cell"}},null);
    }),null);
    assert.deepEqual(errors,[]);
    console.log("Tutor images passed");
  } finally { await browser.close(); }
})();

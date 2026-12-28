// The tutor without AI: an answer it can't match by its words is compared with the
// card and judged by the student, and every choice can be pressed as well as typed.
// Set WEBKIT=1 to run in WebKit; SHOTS=<folder> keeps pictures.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict"), path = require("node:path");
const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch(), errors = [];
  try {
    for (const [width, height, colorScheme] of [[390, 844, "light"], [1180, 820, "dark"]]) {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme });
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
      await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
      await page.goto("https://socrates.test/");
      await page.waitForFunction(() => window.OSR?.mounts && OSR.win?.OSRTabs && window.OSRAI);
      await page.evaluate(() => {
        const col = new OSR.K.Col();
        col.d.settings = { autoSync: false, tutorAuto: false, tutorAutoRate: false, tutorOffline: true };
        const deck = col.deckId("History", true);
        for (let i = 0; i < 2; i++) col.addNote("basic", ["What did the Magna Carta establish? " + i, "That the king was subject to the law"], deck, []);
        OSR.restore(col.d); OSR.study(OSR.col.deckId("History"));
      });
      await page.waitForFunction(() => OSR.studyLab?.offlineReply && OSR.review?.card);
      await page.keyboard.press("t");
      const press = name => page.locator(".osr-tt-choices").getByRole("button", { name, exact: true }).click();
      await page.locator(".osr-msg.t").getByText("Offline tutor").waitFor();
      await page.locator("#osr-tutor textarea").fill("the king wasn't above the law");
      await page.keyboard.press("Enter");
      await press("Compare with the card");
      await page.locator(".osr-msg.t").getByText("Does yours make the same point?").waitFor();
      assert.equal(await page.locator(".osr-tt-choices").count(), 1, "old choices are gone");
      await page.waitForFunction(() => { // scrolled to, above the box to type in
        const r = document.querySelector(".osr-tt-choices").getBoundingClientRect(), log = document.querySelector(".osr-tt-cont-log").getBoundingClientRect();
        return r.bottom <= log.bottom + 1 && r.top > log.top;
      });
      if (process.env.SHOTS) await page.waitForTimeout(700);
      const box = await page.locator(".osr-tt-choices button").first().boundingBox();
      if (width < 500) assert.ok(box.height >= 44, "big enough for a thumb: " + box.height);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tutor-offline-${width}.png` });
      await press("Yes"); await press("Could explain why");
      await page.waitForFunction(() => OSR.review.state === "answer" && OSR.review.suggest === 3);
      assert.equal(await page.locator(".osr-tt-choices").count(), 0);
      await page.close();
    }
    // In the app's language, on a card in that language
    for (const [lang, code, card, said, compare] of [
      ["Español (España)", "es", ["¿Qué hacen los riñones?", "Filtran la sangre y eliminan los desechos en la orina."], "son dos órganos en la espalda", "Comparar con la tarjeta"],
      ["日本語", "ja", ["酵素は温度が高すぎるとどうなるか？", "変性して働きを失う。"], "熱で形が変わって使えなくなる", "カードと比べる"]]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", r => r.request().url() === "https://socrates.test/" ? r.fulfill({ path: file, contentType: "text/html" }) : r.abort());
      await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
      await page.goto("https://socrates.test/");
      await page.waitForFunction(() => window.OSR?.mounts && OSR.win?.OSRTabs && window.OSRAI);
      await page.evaluate(([lang, card]) => {
        const col = new OSR.K.Col();
        col.d.settings = { autoSync: false, tutorAuto: false, tutorAutoRate: false, tutorOffline: true };
        col.addNote("basic", card, col.deckId("Test", true), []);
        OSR.restore(col.d);
        const O = window.OSROnigiri; O.getConfig().language = lang; O.save();
        OSR.study(OSR.col.deckId("Test"));
      }, [lang, card]);
      await page.waitForFunction(() => OSR.studyLab?.offlineReply && OSR.review?.card && onigiriPhrase("How deep is it?") !== "How deep is it?");
      await page.keyboard.press("t");
      await page.locator("#osr-tutor textarea").fill(said);
      await page.keyboard.press("Enter");
      await page.locator(".osr-tt-choices").getByRole("button", { name: compare, exact: true }).waitFor();
      const words = await page.locator(".osr-tt-cont-log").innerText();
      assert.ok(!/Offline tutor|key terms|Try again/i.test(words), code + ": English left in\n" + words);
      // the screen around it too, and never the card itself
      const chrome = await page.evaluate(() => [...document.querySelectorAll("#osr-tutor button, #osr-tutor textarea")].filter(e => e.getClientRects().length)
        .map(e => [e.innerText, e.placeholder, e.getAttribute("aria-label")].filter(Boolean).join(" / ")).join("\n"));
      assert.ok(!/\b(Card|Hide|Hint|Deeper|Occlude|Sure|Guess|Send|Your answer)\b/.test(chrome), code + ": English left in\n" + chrome);
      assert.equal(await page.evaluate(() => OSR.review.card && OSR.col.note[OSR.review.card.nid].f[0]), card[0]);
      if (process.env.SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${process.env.SHOTS}/tutor-offline-${code}.png` }); }
      await page.locator(".osr-tt-choices").getByRole("button", { name: compare, exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll(".osr-tt-choices button").length === 3);
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log("Passed the tutor without AI: compare with the card, on a phone and a wide screen");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });

// Accessibility and layout gate (blueprint 1C). Opens every screen and every
// Settings page at desktop, tablet and phone sizes, light and dark, OS high
// contrast and over a harsh wallpaper, and fails on:
//   - any axe-core WCAG 2 A/AA violation (contrast, names, roles, labels...)
//   - a page that scrolls sideways
//   - a broken image
//   - text pushed off the side of the screen (text inside a scroller is fine)
//   - text drawn over other text in the same layer
//   - a script error
//   node tests/a11y.browser.cjs "companion/dist/Socratic Review.html"
//   VIEWS=1280-light,390-dark ONLY=home,browse node tests/a11y.browser.cjs ...
// Needs axe-core next to playwright (NODE_PATH). WEBKIT=1 runs in WebKit.
const { webkit, chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const target = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
// hc = OS high contrast (forced colours + more contrast); wall = a harsh
// black-and-white wallpaper behind Home, under the scrim.
const DEFAULT_VIEWS = process.env.WEBKIT ? "1280-light,390-dark" : "1280-light,1280-dark,834-light,390-light,390-dark,1280-hc,1280-wall";
const VIEWS = (process.env.VIEWS || DEFAULT_VIEWS).split(",").map(v => { const [w, t] = v.split("-"); return [+w, t]; });

const CELL = "Object.keys(OSR.col.deck).find(k => /Cell/.test(OSR.col.deck[k].name)) || 1";
const SCREENS = [
  ["home", "OSR.go('home', {})"],
  ["review-front", "OSR.study(" + CELL + ")"],
  ["review-back", "OSR.study(" + CELL + ")", "OSR.win.pycmd('ans')"],
  ["review-tutor", "OSR.study(" + CELL + ")", "OSR.win.OSRTabs.toggleTutor(true)"],
  ["add", "OSR.go('add', {})"], ["browse", "OSR.go('browse', {})"], ["stats", "OSR.go('stats', {})"],
  ["notebook", "OSR.go('stats', {view: 'notebook'})"],
  ["import", "OSR.go('import', {})"], ["notetypes", "OSR.go('notetypes', {})"], ["exam", "OSR.go('exam', {})"],
  ["reading", "OSR.go('reading', {})"], ["options", "OSR.go('options', {did: " + CELL + "})"],
  ["settings", "OSR.go('settings', {})"], ["profile", "OSR.go('profile', {})"], ["appearance", "OSR.go('appearance', {})"],
];
for (const s of ["general", "appearance", "themes", "profile", "modes", "gamification", "reviewer", "ai_tutor", "studying_fsrs", "sync", "data_backup", "app_updates"])
  SCREENS.push(["settings-" + s, "OSROnigiri.openSettingsPage('" + s + "')"]);

// Runs in the page: layout problems axe doesn't look for.
const LAYOUT = () => {
  const W = OSR.win || window, d = W.document, vw = W.innerWidth, out = [];
  if (d.documentElement.scrollWidth > vw + 1) out.push("page scrolls sideways (" + d.documentElement.scrollWidth + " > " + vw + ")");
  const shown = e => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const cs = W.getComputedStyle(e); return cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05; };
  const name = e => e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/)[0] : "") + " «" + (e.textContent || "").trim().slice(0, 30) + "»";
  for (const e of d.querySelectorAll("body *")) {
    if (e.tagName === "IMG" && e.complete && e.naturalWidth === 0 && shown(e)) out.push("broken image " + (e.getAttribute("src") || "").slice(0, 60));
    if (e.children.length || !shown(e) || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1)) continue;
    const r = e.getBoundingClientRect();
    if (r.right <= vw + 2 && r.left >= -2) continue;
    let p = e.parentElement, inScroller = false, offCanvas = false;
    for (; p && p !== d.body; p = p.parentElement) {
      const cs = W.getComputedStyle(p);
      if (/auto|scroll/.test(cs.overflowX)) { inScroller = true; break; }
      const pr = p.getBoundingClientRect();
      if ((cs.position === "fixed" || cs.position === "absolute") && (pr.right <= 0 || pr.left >= vw)) { offCanvas = true; break; }
    }
    if (!inScroller && !offCanvas) out.push("off screen: " + name(e) + " x=" + Math.round(r.left) + ".." + Math.round(r.right));
  }
  // Text drawn over other text in the same layer (a modal over the page is a
  // different layer): the split-tutor header once slid its counts over the deck name.
  const layer = e => { for (let p = e.parentElement; p && p !== d.body; p = p.parentElement) { const cs = W.getComputedStyle(p); if (/fixed|absolute|sticky/.test(cs.position) || p.tagName === "DIALOG") return p; } return d.body; };
  const leaves = [...d.querySelectorAll("body *")].filter(e => !e.children.length && shown(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1))
    .filter(e => !e.checkVisibility || e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }))
    .map(e => {
      // one box per line (a wrapped inline is two boxes, not one wide one),
      // clipped by any ancestor that hides its overflow (ellipsis cells, scrollers)
      const rg = d.createRange(); rg.selectNodeContents(e);
      const clips = [];
      for (let p = e; p && p !== d.body; p = p.parentElement) { const cs = W.getComputedStyle(p); if (cs.overflowX !== "visible" || cs.overflowY !== "visible") clips.push(p.getBoundingClientRect()); }
      const rs = [...rg.getClientRects()].map(q => {
        let r = { left: q.left, right: q.right, top: q.top, bottom: q.bottom };
        for (const c of clips) r = { left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) };
        return r;
      }).filter(r => r.right - r.left > 2 && r.bottom - r.top > 2 && r.bottom > 0 && r.top < W.innerHeight && r.right > 0 && r.left < vw);
      return { e, rs, l: layer(e) };
    })
    .filter(x => x.rs.length);
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const a = leaves[i], b = leaves[j];
    if (a.l !== b.l) continue;
    if (a.rs.some(p => b.rs.some(q => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 4 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 4)))
      out.push("text overlaps: " + name(a.e) + " / " + name(b.e));
  }
  return [...new Set(out)].slice(0, 10);
};

(async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const failures = [];
  let checked = 0;
  try {
    for (const [width, theme] of VIEWS) {
      const ctx = await browser.newContext({
        viewport: { width, height: width > 900 ? 800 : width > 500 ? 1194 : 844 },
        colorScheme: theme === "dark" ? "dark" : "light", reducedMotion: "reduce", hasTouch: width < 900,
        forcedColors: theme === "hc" ? "active" : "none", contrast: theme === "hc" ? "more" : "no-preference",
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message.slice(0, 160)));
      page.setDefaultTimeout(10000);
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== "https://socrates.test") return route.abort();
        return url.pathname === "/" ? route.fulfill({ path: target, contentType: "text/html" }) : route.abort();
      });
      await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
      await page.goto("https://socrates.test/");
      await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.col);
      await page.waitForTimeout(1500);
      if (theme === "wall") {
        await page.evaluate(() => {
          const cv = document.createElement("canvas"); cv.width = 400; cv.height = 250; const cx = cv.getContext("2d");
          for (let x = 0; x < 400; x += 25) for (let y = 0; y < 250; y += 25) { cx.fillStyle = (x / 25 + y / 25) % 2 ? "#fff" : "#000"; cx.fillRect(x, y, 25, 25); }
          OSR.setImage("wallpaper", cv.toDataURL("image/jpeg", 0.9)); OSR.go("appearance", {});
        });
        await page.waitForFunction(() => { try { return JSON.parse(OSR.image("wallpaper-tone")).n === OSR.image("wallpaper").length; } catch (e) { return false; } });
      }
      for (const [screen, go, then] of SCREENS) {
        if (only && !only.includes(screen)) continue;
        const where = screen + " @ " + width + " " + theme;
        try {
          await page.evaluate(go);
          await page.waitForTimeout(900);
          if (then) { await page.evaluate(then); await page.waitForTimeout(500); }
          const problems = await page.evaluate(LAYOUT);
          const axe = await page.evaluate(async src => {
            const W = OSR.win || window;
            if (!W.axe) { const s = W.document.createElement("script"); s.textContent = src; W.document.head.appendChild(s); }
            const res = await W.axe.run(W.document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, resultTypes: ["violations"] });
            return res.violations.map(v => v.id + " x" + v.nodes.length + ": " + v.nodes.slice(0, 2).map(n => n.target.join(" ")).join(", "));
          }, AXE);
          for (const p of problems.concat(axe)) failures.push(where + ": " + p);
          checked++;
        } catch (e) {
          failures.push(where + ": could not check (" + e.message.split("\n")[0].slice(0, 120) + ")");
        }
      }
      for (const e of errors) failures.push(width + " " + theme + ": script error " + e);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  if (failures.length) {
    console.error(failures.length + " accessibility/layout problem(s):\n  " + failures.join("\n  "));
    process.exit(1);
  }
  console.log("a11y: " + checked + " screen views pass axe WCAG 2 A/AA and layout checks");
})().catch(e => { console.error(e); process.exit(1); });

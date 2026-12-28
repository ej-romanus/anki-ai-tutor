// node tests/natural_voice.browser.cjs "companion/dist/Socratic Review.html"
// The tutor's natural voice (js/natural_voice.js): installed from Settings and
// never by itself, playing while the rest is still being made, stopping at once,
// speaking faster at the same pitch, the choice of voice, and the device's own
// voice when it can't start. A stand-in model hums.
// REAL=1 downloads the pinned code, the model and the voices, measures how soon
// and how fast it speaks, and saves what it said in OUT (a folder).
// READ=<file> instead says each of its lines, in several voices, for
// tests/speech.browser.cjs to listen to.
// WEBKIT=1 runs in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });

// 200 Hz, one 80 ms frame at a time, 5 frames a word
const FAKE = `
  export default async function () {}
  export class Model {
    static async load() { return new Model(); }
    sample_rate() { return 24000; }
    add_voice(b) { return b.length; }
    start_generation(v, text) { this.left = text.split(" ").length * 5; this.n = 0; this.more = true; return 1; }
    next_chunk() { if (!this.more) return undefined; this.more = false; return 1; }
    async generation_step() {
      if (this.left-- <= 0) return undefined;
      await new Promise(r => setTimeout(r, 12));
      return Float32Array.from({ length: 1920 }, () => Math.sin(2 * Math.PI * 200 * this.n++ / 24000) * 0.3);
    }
    stop_generation() { this.left = 0; }
  }`;
const TEXTS = [
  "Good. So what does the mitochondrion actually do for the cell?",
  "Not quite. Osmosis is the net movement of water molecules from a region of higher water potential to a region of lower water potential, through a partially permeable membrane.",
  "Enzymes such as amylase have an optimum pH of about 7.0, and they denature above 60 °C. Why does the active site no longer fit the substrate?"
];

server.listen(0, "127.0.0.1", async () => {
  const real = !!process.env.REAL;
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch(process.env.WEBKIT ? {} : { channel: process.env.CHANNEL, args: ["--autoplay-policy=no-user-gesture-required"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(real ? 300000 : 20000);
    page.on("pageerror", e => { if (/access control checks/.test(e.message)) return; console.error("page error:", e.message); process.exitCode = 1; });
    const asked = [];
    if (!real) await page.route(/^https:/, r => {
      const u = r.request().url(); asked.push(u);
      return /gradium/.test(u) ? r.fulfill({ body: Buffer.alloc(2000, 1), headers: { "access-control-allow-origin": "*" } }) : r.abort();
    });
    await page.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
      // everything played: when, how long, and the sound itself
      window.__played = []; window.__device = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (t) { window.__played.push({ now: performance.now(), t: t, s: this.buffer.duration, pcm: Array.from(this.buffer.getChannelData(0)) }); return start.apply(this, arguments); };
      const stop = AudioBufferSourceNode.prototype.stop;
      window.__stopped = 0; AudioBufferSourceNode.prototype.stop = function () { window.__stopped++; return stop.apply(this, arguments); };
      const synth = { speak(u) { window.__device.push(u.text); setTimeout(() => u.onend && u.onend(), 10); }, cancel() {}, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
      Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    });
    await page.goto("http://127.0.0.1:" + server.address().port + "/");
    await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.voice && OSR.voice.natural);
    await page.evaluate(() => { OSR.settings().voiceLang = "en-GB"; });
    await page.mouse.click(5, 5);
    const say = (text, opts = {}) => page.evaluate(async ([text, opts]) => {
      window.__played = []; window.__stopped = 0; window.__device = [];
      const t0 = performance.now();
      const done = OSR.voice.say(text);
      if (opts.hushAt) setTimeout(() => OSR.voice.hush(), opts.hushAt);
      const ok = await Promise.race([done, new Promise(r => setTimeout(() => r("late"), opts.wait || 60000))]);
      const p = window.__played;
      return { ok, ms: performance.now() - t0, first: p.length ? p[0].now - t0 : null, last: p.length ? p.at(-1).now - t0 : null, seconds: p.reduce((a, x) => a + x.s, 0),
        gaps: p.filter((x, i) => i && x.t - (p[i - 1].t + p[i - 1].s) > 0.002).length, stopped: window.__stopped, device: window.__device, pcm: opts.pcm ? p.flatMap(x => x.pcm) : null };
    }, [text, opts]);

    if (real) {
      const size = process.env.SIZE || "small", out = process.env.OUT;
      let t0 = Date.now();
      await page.evaluate(id => OSR.voice.natural.install(id, () => {}), size);
      console.log(size + " installed in " + ((Date.now() - t0) / 1000).toFixed(1) + " s");
      if (out) fs.mkdirSync(out, { recursive: true });
      const names = (process.env.VOICES || "").split(",").filter(Boolean);
      if (process.env.READ) {
        for (const [i, text] of fs.readFileSync(process.env.READ, "utf8").trim().split("\n").entries()) {
          await page.evaluate(n => { OSR.settings().tutorVoice = "phonon:" + n; }, names[i % names.length]);
          const r = await say(text, { pcm: true });
          assert.deepEqual([r.ok, r.device], [true, []], text);
          wav(path.join(out, "bio-" + (10 + i) + ".wav"), r.pcm); fs.writeFileSync(path.join(out, "bio-" + (10 + i) + ".txt"), text + "\n");
        }
        return;
      }
      const rows = [];
      for (const [i, text] of [TEXTS[0], ...TEXTS].entries()) {  // the first is the warm-up
        const r = await say(text, { pcm: true });
        assert.equal(r.ok, true); assert.deepEqual(r.device, [], "the natural voice said it");
        const made = +(await page.evaluate(() => localStorage.getItem("osr.voiceSpeed")));
        console.log((i ? "" : "warm-up ") + "first sound after " + Math.round(r.first) + " ms, " + made + "x real time, " + r.seconds.toFixed(1) + " s of speech, " + r.gaps + " gaps");
        if (i) rows.push({ first: r.first, made, gaps: r.gaps });
        if (i && out) wav(path.join(out, size + "-" + i + ".wav"), r.pcm);
      }
      for (const n of names) {
        await page.evaluate(n => { OSR.settings().tutorVoice = "phonon:" + n; }, n);
        const r = await say(TEXTS[2], { pcm: true });
        assert.deepEqual(r.device, [], n);
        if (out) wav(path.join(out, n + ".wav"), r.pcm);
      }
      const mid = f => rows.map(f).sort((a, b) => a - b)[rows.length >> 1];
      console.log("RESULT voice " + size + ": first sound after " + Math.round(mid(r => r.first)) + " ms, made " + mid(r => r.made) + " times faster than it plays, " + rows.reduce((a, r) => a + r.gaps, 0) + " gaps");
      return;
    }

    // nothing installed: the device's own voice, and no download
    let r = await say("Hello there. What is osmosis?");
    assert.deepEqual([r.ok, r.device], [true, ["Hello there.", "What is osmosis?"]]);
    assert.deepEqual(asked, [], "nothing downloads by itself");
    await page.evaluate(FAKE => { const b = s => new TextEncoder().encode(s).buffer; OSR.studyLab.onDevice = { files: async () => [], pinned: async f => b(/\.js$/.test(f[0]) ? FAKE : "") }; }, FAKE);

    // Settings: install, then choose a voice
    const settings = async () => { await page.evaluate(() => OSR.go("settings", {})); await page.locator("[data-osw-page=ai_tutor]").first().click(); };
    await settings();
    const list = page.locator("[data-models=natural]"), row = id => list.locator(".osr-speech-row:has(input[value='" + id + "'])");
    assert.equal(await row("small").locator("button").textContent(), "Install 70 MB");
    assert.equal(await page.locator("[data-x=tutorVoice] option[value^=phonon]").count(), 0);
    await row("small").locator("button").click();
    await list.getByText("Installed.").waitFor();
    assert.ok(await row("small").locator("input").isChecked());
    assert.ok(await page.locator("[data-x=tutorVoice] option[value^=phonon]").count() > 10, "its voices can be chosen");
    if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true });
      for (const w of [1100, 390]) { await page.setViewportSize({ width: w, height: 860 }); await page.locator("[data-models=fast]").scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, "models-" + w + ".png") }); }
      await page.setViewportSize({ width: 1280, height: 720 }); }

    // plays while the rest is being made, without gaps, and says when it's over
    r = await say("one two three four five six seven eight");
    assert.equal(r.ok, true, JSON.stringify({ ...r, pcm: 0 }));
    assert.deepEqual(r.device, []);
    assert.ok(Math.abs(r.seconds - 3.2) < 0.01, "all of it: " + r.seconds);
    assert.ok(r.first < 400, "starts at once: " + r.first);
    assert.ok(r.last > r.first + 200, "before the rest is made");
    assert.equal(r.gaps, 0);
    assert.ok(r.ms > 3100, "finished when it has been heard: " + r.ms);

    // hushed: silent straight away, and the next words come from a clean start
    r = await say("one two three four five six seven eight", { hushAt: 700, wait: 1200 });
    assert.ok(r.stopped > 0, "what was playing stops");
    r = await say("one two");
    assert.ok(r.ok === true && Math.abs(r.seconds - 0.8) < 0.01, "only the new words: " + r.seconds);

    // faster, at the same pitch
    const pitch = pcm => { let n = 0; for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 && pcm[i] >= 0) n++; return n / (pcm.length / 24000); };
    for (const rate of [1.5, 0.8]) {
      await page.evaluate(x => { OSR.settings().tutorRate = x; }, rate);
      r = await say("one two three four five", { pcm: true });
      assert.ok(Math.abs(r.seconds - 2 / rate) < 0.08, rate + " times as fast: " + r.seconds);
      assert.ok(Math.abs(pitch(r.pcm) - 200) < 6, "same pitch at " + rate + ": " + pitch(r.pcm));
    }
    await page.evaluate(() => { delete OSR.settings().tutorRate; });

    // a voice of the device's own, when that is what was chosen; then a named natural one
    await page.evaluate(() => { OSR.settings().tutorVoice = "com.apple.voice.Daniel"; });
    assert.deepEqual((await say("Hello.")).device, ["Hello."]);
    await page.evaluate(() => { OSR.settings().tutorVoice = "phonon:Hugh"; });
    r = await say("Hello.");
    assert.deepEqual([r.ok, r.device], [true, []]);
    assert.ok(asked.some(u => u.includes("YyKcxPG7iIgS3jsK")), "Hugh's voice is fetched when chosen");
    await page.evaluate(() => { delete OSR.settings().tutorVoice; OSR.settings().voiceLang = "fr-FR"; });
    assert.deepEqual((await say("Bonjour.")).device, ["Bonjour."], "it speaks English only");
    await page.evaluate(() => { OSR.settings().voiceLang = "en-GB"; });

    // it breaks: the device's own voice says the same words
    await page.evaluate(() => { OSR.voice.natural.choose("small"); OSR.studyLab.onDevice.pinned = async () => { throw new Error("no"); }; OSR.voice.natural.choose("small"); });
    r = await say("What next?");
    assert.deepEqual([r.ok, r.device], [true, ["What next?"]]);

    // cleared away by the browser: it isn't fetched again unasked
    await page.evaluate(async () => { const c = await caches.open("osr-voice-model"); for (const k of await c.keys()) if (/gguf/.test(k.url)) await c.delete(k); });
    asked.length = 0;
    await page.evaluate(() => OSR.voice.natural.check());
    assert.deepEqual([await page.evaluate(() => OSR.voice.natural.models()[0].have), asked], [false, []]);
    await page.evaluate(FAKE => { const b = s => new TextEncoder().encode(s).buffer; OSR.studyLab.onDevice.pinned = async f => b(/\.js$/.test(f[0]) ? FAKE : ""); return OSR.voice.natural.install("small", () => {}); }, FAKE);

    // removed: the space is free again
    await page.evaluate(() => OSR.go("home", {})); await settings();
    await row("small").locator("button").click();
    await list.getByText("Removed.").waitFor();
    assert.deepEqual(await page.evaluate(async () => [OSR.voice.natural.ready(), await caches.has("osr-voice-model")]), [false, false]);
    console.log("natural voice: installing, starting at once, hushing, speed, voices, other languages and falling back");
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});

/** @param {string} to @param {number[]} pcm */
function wav(to, pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((x, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2));
  fs.writeFileSync(to, b);
}

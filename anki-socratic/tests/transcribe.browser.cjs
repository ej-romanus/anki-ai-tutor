// node tests/transcribe.browser.cjs "companion/dist/Socratic Review.html"
// Recordings to text (js/transcribe.js): cutting at pauses, paragraphs, a
// changed download is refused, Stop works, and no network gives a clear message.
// REAL=1 also downloads the pinned runner and the speech model and writes out a
// real recording (.github/workflows/speech-to-text.yml). SPEECH is that file.
// Set WEBKIT=1 to run in WebKit.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });

// a 1 second tone as a WAV file
function tone() {
  const n = 16000, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 8)), 44 + i * 2);
  return b;
}

server.listen(0, "127.0.0.1", async () => {
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(20000);
    const origin = "http://127.0.0.1:" + server.address().port + "/";
    let cdn = "abort";
    if (!process.env.REAL) await page.route(/^https:/, r => cdn === "changed" && /jsdelivr/.test(r.request().url())
      ? r.fulfill({ body: "alert(1)", headers: { "access-control-allow-origin": "*" } }) : cdn === "hang" ? undefined : r.abort());
    await page.addInitScript(() => { window.OSR_NO_AUTOSYNC = true; });
    await page.goto(origin);
    await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.studyLab && OSR.studyLab.transcribe);

    // 70 s of sound with a pause at 25 s, then 20 s of silence
    const cuts = await page.evaluate(() => {
      const R = 16000, pcm = new Float32Array(R * 90);
      for (let i = 0; i < R * 70; i++) pcm[i] = i > R * 25 && i < R * 25.6 ? 0 : 0.2 * Math.sin(i / 9);
      return OSR.studyLab.speechPieces(pcm).map(p => [p.from / R, p.to / R]);
    });
    assert.ok(cuts[0][1] >= 25 && cuts[0][1] <= 25.6, "cuts in the pause, not in a word: " + cuts[0]);
    for (const [a, b] of cuts) assert.ok(b - a <= 29.01, "each piece fits Whisper");
    assert.ok(cuts.at(-1)[0] < 70, "silence is left out");
    const paras = await page.evaluate(() => OSR.studyLab.speechText(Array(30).fill("The cell membrane controls what enters and leaves. [BLANK_AUDIO]")));
    assert.ok(paras.split("\n\n").length >= 2 && !/BLANK/.test(paras) && /leaves\.\n\nThe/.test(paras), "paragraphs end with a sentence");

    // the Reading screen takes a recording
    await page.evaluate(() => OSR.go("reading", {}));
    if (!await page.locator('[data-r="file"]').count()) await page.evaluate(() => { const b = [...OSR.win.document.querySelectorAll("button")].find(x => /Add source/.test(x.textContent)); b.click(); });
    await page.waitForSelector('[data-r="file"]', { state: "attached" });
    const stat = () => page.evaluate(() => document.querySelector('[data-r="fstat"]').textContent);
    const choose = f => page.setInputFiles('[data-r="file"]', f);
    if (!process.env.REAL) {
      const wav = { name: "lecture.wav", mimeType: "audio/wav", buffer: tone() };
      await choose(wav);
      await page.waitForFunction(() => /needs the internet/.test(document.querySelector('[data-r="fstat"]').textContent));
      cdn = "changed";
      await choose(wav);
      await page.waitForFunction(() => /didn't match the expected file/.test(document.querySelector('[data-r="fstat"]').textContent));
      cdn = "hang";
      await choose(wav);
      await page.waitForFunction(() => /Getting the speech model/.test(document.querySelector('[data-r="fstat"]').textContent));
      await page.click('[data-r="fstat"] button');
      await page.waitForFunction(() => /^Stopped/.test(document.querySelector('[data-r="fstat"]').textContent));
      await choose({ name: "notes.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not audio") });
      await page.waitForFunction(() => /can't open that recording/.test(document.querySelector('[data-r="fstat"]').textContent));
      console.log("transcribe: cuts at pauses, refuses a changed download, stops, and explains itself offline");
    } else {
      const t = Date.now();
      await choose(process.env.SPEECH);
      let last = "";
      for (;;) {
        const s = await stat();
        if (s !== last) { last = s; console.log(((Date.now() - t) / 1000).toFixed(0) + "s " + s); }
        if (/^Imported/.test(s)) break;
        assert.ok(!/couldn't|failed|didn't|can't|No speech/i.test(s), s);
        assert.ok(Date.now() - t < (+process.env.MAX_MINUTES || 7) * 60000, "took too long");
        await page.waitForTimeout(500);
      }
      const text = await page.inputValue('[data-r="text"]');
      console.log(text.slice(0, 1500));
      const heard = (text.match(/ask not what your country/gi) || []).length;
      console.log("took " + ((Date.now() - t) / 60000).toFixed(1) + " minutes, heard the line " + heard + " times");
      if (process.env.TIMES) assert.ok(heard >= 0.95 * +process.env.TIMES, "parts of the recording are missing");
      assert.match(text.toLowerCase().replace(/[^a-z ]/g, ""), /ask not what your country can do for you ask what you can do for your country/);
    }
  } catch (e) { console.error(e); process.exitCode = 1; }
  await browser.close(); server.close();
});

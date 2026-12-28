// node tests/speech.browser.cjs "companion/dist/Socratic Review.html"
// Spoken answers written down on this device (js/speech.js): words while the
// student talks, the end of an answer from the silence, Stop, long answers,
// installing, choosing and removing models in Settings, a model too big for the
// device, and the apps' own recognition. A stand-in model counts the sounds it hears.
// REAL=1 downloads the pinned runner and the model and writes out the recordings
// in SPEECH (a folder of .wav files, each with a .txt beside it), played into the
// microphone at their own speed (.github/workflows/speech-to-text.yml).
// WEBKIT=1 runs in WebKit. GPU=1 stands software in for a graphics processor, to
// check the words and not the speed; ONLY=<pattern> takes fewer recordings.
const { chromium, webkit } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const file = path.resolve(process.argv[2] || "companion/dist/Socratic Review.html");
const server = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html"); fs.createReadStream(file).pipe(r); });

// "one two three": one word for each separate sound
const FAKE = `
  export const env = { backends: { onnx: { wasm: {} } } };
  export async function pipeline(task, model, opts) {
    for (const n of [1, 2]) { opts.progress_callback({ status: "progress", file: "m", loaded: n * 5e6, total: 1e7 }); await new Promise(r => setTimeout(r, 60)); }
    await env.customCache.put("https://huggingface.co/" + model + "/resolve/" + opts.revision + "/onnx/m.onnx", new Response("x"));
    return async function (x) {
      let n = 0, on = false, quiet = 0, peak = 0;
      for (let i = 0; i < x.length; i++) {
        const loud = Math.abs(x[i]) > 0.03; peak = Math.max(peak, Math.abs(x[i]));
        if (loud) { if (!on) n++; on = true; quiet = 0; } else if (on && ++quiet > 1600) on = false;
      }
      return { text: Array.from({ length: n }, (_, i) => "word" + (i + 1)).join(" ") };
    };
  }`;

// The runner alone, for Parakeet: a frame for every 80 ms with how loud the tone is,
// and the piece for "word" at each new sound, which says to go on two frames.
const RUNNER = `
  export const env = { wasm: {} };
  export class Tensor { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } }
  const F = (d, dims) => new Tensor("float32", d, dims);
  export const InferenceSession = { create: async (bytes, how) => ({ run: async x => {
    const part = new TextDecoder().decode(bytes);
    if (part === "encoder") {
      // the bands around the test's 220 Hz, louder than usual
      const wide = x.audio_signal.dims[2], n = Math.floor(Number(x.length.data[0]) / 8), d = new Float32Array(n);
      for (let t = 0; t < n; t++) for (let i = 0; i < 8; i++) for (let b = 6; b < 12; b++) d[t] += Math.max(-1, x.audio_signal.data[b * wide + t * 8 + i]) / 48;
      return { outputs: F(d, [1, 1, n]), encoded_lengths: { data: [BigInt(n)] } };
    }
    const on = x.encoder_outputs.data[0] > 0, was = x.input_states_1.data[0], l = new Float32Array(4 + 5);
    l[on && !was ? 1 : 3] = 1; l[4 + (on && !was ? 2 : on ? 1 : 0)] = 1;
    // a blank leaves the state alone, so the end of a sound is a piece of its own
    if (!on && was) { l.fill(0); l[2] = 1; l[4] = 1; }
    const s = new Float32Array(1280); s[0] = on ? 1 : 0;
    return { outputs: F(l, [1, 1, 1, 9]), output_states_1: F(s, [2, 1, 640]), output_states_2: F(s, [2, 1, 640]) };
  } }) };`;
const PARTS = { "vocab.txt": "<unk> 0\n\u2581word 1\n. 2\n<blk> 3\n", "int8/decoder_joint-model.int8.onnx": "decoder", "w4a8/encoder-model.w4a8.onnx": "encoder" };

const words = s => s.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);
/** Words wrong: changed, missing or added. */
function wrong(want, got) {
  let row = got.map((_, i) => i + 1); row.unshift(0);
  want.forEach((w, i) => { const next = [i + 1]; got.forEach((g, j) => next.push(Math.min(row[j] + (w === g ? 0 : 1), row[j + 1] + 1, next[j] + 1))); row = next; });
  return row[got.length];
}

server.listen(0, "127.0.0.1", async () => {
  const real = !!process.env.REAL;
  const browser = await (process.env.WEBKIT ? webkit : chromium).launch(process.env.WEBKIT ? {} : { channel: process.env.CHANNEL, args: ["--autoplay-policy=no-user-gesture-required", ...(process.env.GPU ? ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"] : [])] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(real ? 300000 : 20000);
    page.on("pageerror", e => { if (/access control checks/.test(e.message)) return; console.error("page error:", e.message); process.exitCode = 1; });
    page.on("console", m => { if (real && m.type() === "warning") console.log("page: " + m.text().slice(0, 300)); });
    if (process.env.GPU) await page.addInitScript(() => Object.defineProperty(GPUAdapterInfo.prototype, "isFallbackAdapter", { get: () => false }));
    if (!real) await page.route(/^https:/, r => r.abort());
    let parts = 0;
    if (!real) await page.route(/^https:\/\/huggingface\.co\/Olicorne\//, r => {
      const name = Object.keys(PARTS).find(n => r.request().url().endsWith("/" + n)); parts++;
      return name ? r.fulfill({ body: PARTS[name], headers: { "access-control-allow-origin": "*" } }) : r.abort();
    });
    await page.addInitScript(() => {
      window.OSR_NO_AUTOSYNC = true;
      // a microphone that plays what the test gives it
      // the tracks themselves say whether the microphone is still on
      const media = { tracks: [], get open() { return this.tracks.filter(t => t.readyState === "live").length; } };
      window.__mic = media;
      // held on to, because WebKit can drop and remake navigator.mediaDevices, and the change with it
      const md = media.devices = navigator.mediaDevices || {};
      Object.defineProperty(navigator, "mediaDevices", { value: md, configurable: true });
      md.getUserMedia = async () => {
        if (media.refuse) throw new DOMException("no", "NotAllowedError");
        const c = media.ctx || (media.ctx = new AudioContext()); await c.resume();
        const out = c.createMediaStreamDestination(); media.out = out; media.tracks.push(...out.stream.getTracks());
        if (media.onOpen) media.onOpen(c, out);
        return out.stream;
      };
      // sounds [from, to] in seconds
      window.__sounds = list => { media.onOpen = (c, out) => { const t0 = c.currentTime + 0.05; for (const [a, b] of list) { const o = c.createOscillator(), g = c.createGain(); g.gain.value = 0.3; o.frequency.value = 220; o.connect(g); g.connect(out); o.start(t0 + a); o.stop(t0 + b); } }; };
    });
    await page.goto("http://127.0.0.1:" + server.address().port + "/");
    await page.waitForFunction(() => window.OSR && OSR.mounts && OSR.voice && OSR.voice.fast);
    await page.evaluate(() => { OSR.settings().voiceLang = "en-GB"; });

    // one turn: everything the answer box is told, with times
    const turn = (opts = {}) => page.evaluate(opts => new Promise(res => {
      const V = OSR.voice, log = [], t0 = performance.now();
      let final = "", most = "";
      if (opts.pause) OSR.settings().voicePause = opts.pause; else delete OSR.settings().voicePause;
      V.listen((kind, v) => {
        log.push([Math.round(performance.now() - t0), kind, v]);
        if (kind === "final") final += (final ? " " : "") + v;
        if (kind === "partial") most = v;
        if (kind === "state" && v !== "listening") res({ log, final, most, open: __mic.open });
      });
      if (opts.stopAt) setTimeout(() => V.stop(), opts.stopAt);
      if (opts.cancelAt) setTimeout(() => V.stop(true), opts.cancelAt);
    }), opts);

    if (!real) {
      // nothing installed: nothing downloads by itself, and the choice is offered
      const asked = [];
      page.on("request", q => { if (/huggingface|jsdelivr/.test(q.url())) asked.push(q.url()); });
      await page.evaluate(([FAKE, RUNNER]) => {
        const b = s => new TextEncoder().encode(s).buffer;
        window.__loads = 0;
        Object.assign(OSR.studyLab.onDevice, { files: async (gpu, tool, signal, bare) => { window.__loads++; return [b(bare ? RUNNER : FAKE), b(""), b("")]; } });
      }, [FAKE, RUNNER]);
      assert.deepEqual(await page.evaluate(() => [OSR.voice.fast.state(), OSR.voice.fast.pick(false)]), ["none", null]);
      await page.evaluate(() => OSR.go("settings", {}));
      await page.locator("[data-osw-page=ai_tutor]").first().click();
      const list = page.locator("[data-models=fast]"), row = id => list.locator(".osr-speech-row:has(input[value='" + id + "'])");
      assert.ok(await row("").locator("input").isChecked(), "what's built in, until a model is chosen");
      assert.ok(await row("small").locator("input").isDisabled(), "a model can't be chosen before it is installed");
      assert.equal(await row("small").locator("button").textContent(), "Install 63 MB");
      await page.waitForTimeout(300);
      assert.deepEqual(asked, [], "nothing downloads by itself");
      await row("small").locator("button").click();
      await list.getByText("Installed.").waitFor();
      assert.ok(await row("small").locator("input").isChecked(), "an installed model is used");
      assert.equal(await page.evaluate(() => OSR.voice.fast.state()), "ready");
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => __loads), 1, "a model that was just installed isn't loaded a second time");
      await page.evaluate(() => OSR.go("home", {}));
      await page.waitForFunction(() => OSR.mounts && !document.querySelector("[data-models]"));

      await page.evaluate(() => __sounds([[0.2, 0.6], [0.9, 1.3], [1.6, 2.0]]));
      let r = await turn({ pause: 1 });
      const at = k => (r.log.find(x => x[1] === k) || [Infinity])[0];
      assert.equal(r.final, "word1 word2 word3", JSON.stringify(r.log));
      assert.ok(at("partial") < 1600, "words appear while talking: " + JSON.stringify(r.log));
      const ended = r.log.at(-1)[0];
      assert.ok(ended > 2800 && ended < 4200, "ends a second after the last sound: " + ended);
      assert.equal(r.open, 0, "the microphone is closed");

      // A real room is never silent: a fan's rumble, and a voice in the next room that
      // comes and goes. No new words come, so the answer is over all the same.
      for (const [name, hz, loud, beat] of [["rumble", 45, 0.028, 1.3], ["murmur", 400, 0.024, 2.3]]) {
        await page.evaluate(([hz, loud, beat]) => {
          __sounds([[0.2, 0.6], [0.9, 1.3], [1.6, 2.0]]);
          const words = __mic.onOpen;
          __mic.onOpen = (c, out) => {
            words(c, out);
            const o = c.createOscillator(), g = c.createGain(), m = c.createOscillator(), depth = c.createGain();
            o.frequency.value = hz; m.frequency.value = beat; g.gain.value = loud / 2; depth.gain.value = loud / 2;
            m.connect(depth); depth.connect(g.gain); o.connect(g); g.connect(out); o.start(); m.start(); o.stop(c.currentTime + 12);
          };
        }, [hz, loud, beat]);
        r = await turn({ pause: 1 });
        assert.equal(r.final, "word1 word2 word3", name + ": " + JSON.stringify(r.log));
        assert.ok(r.log.at(-1)[0] < 5500, name + " doesn't keep an answer open: " + r.log.at(-1)[0]);
      }

      // Stop ends it at once, with the last word
      await page.evaluate(() => __sounds([[0.2, 0.6], [0.9, 1.4]]));
      r = await turn({ stopAt: 1500 });
      assert.equal(r.final, "word1 word2", JSON.stringify(r.log));
      assert.ok(r.log.at(-1)[0] < 2300, "no wait after Stop: " + JSON.stringify(r.log));

      // a new card: silence, and no more words
      await page.evaluate(() => __sounds([[0.2, 3]]));
      r = await turn({ cancelAt: 1200 });
      assert.equal(r.log.at(-1)[2], "cancel");
      await page.waitForTimeout(400);
      assert.equal(await page.evaluate(() => __mic.open), 0);

      // a long answer comes in finished pieces, and no sound is lost or repeated
      const many = Array.from({ length: 14 }, (_, i) => [0.2 + i * 0.9, 0.6 + i * 0.9]);
      many.push([13.6, 14]);
      await page.evaluate(l => __sounds(l), many);
      r = await turn({ pause: 1.4 });
      const pieces = r.log.filter(x => x[1] === "final").map(x => x[2].split(" ").length);
      assert.ok(pieces.length >= 2, "written in pieces: " + pieces);
      assert.equal(pieces.reduce((a, b) => a + b), 15, "every sound once: " + pieces);

      // the answer box: words replaced as they firm up, and sending stops the rest
      await page.evaluate(() => {
        const box = document.createElement("div"); box.id = "t"; box.innerHTML = "<textarea></textarea>"; document.body.append(box);
        const ta = box.firstChild; ta.value = "Because"; box.append(OSR.voice.micFor(ta, { toast: m => { window.__toast = m; } }));
        __sounds([[0.2, 0.6], [0.9, 1.3], [1.6, 4]]);
      });
      await page.evaluate(() => document.querySelector("#t button").click());
      await page.waitForFunction(() => document.querySelector("#t textarea").value === "Because word1 word2");
      await page.evaluate(() => { document.querySelector("#t textarea").value = ""; });
      await page.waitForTimeout(1500);
      assert.deepEqual(await page.evaluate(() => [document.querySelector("#t textarea").value, OSR.voice.listening(), __mic.open]), ["", false, 0], "a sent answer isn't typed again");

      // a refused microphone is explained
      await page.evaluate(() => { __mic.refuse = true; document.querySelector("#t button").click(); });
      await page.waitForFunction(() => /microphone isn't allowed/.test(window.__toast || ""));
      await page.evaluate(() => { __mic.refuse = false; });

      // Settings: back to what's built in, other languages, and removing
      await page.evaluate(() => OSR.go("settings", {}));
      await page.locator("[data-osw-page=ai_tutor]").first().click();
      await list.waitFor();
      await row("").locator("label").click();
      assert.deepEqual(await page.evaluate(() => [OSR.voice.fast.chosen(), OSR.voice.fast.state()]), ["", "none"]);
      await row("small").locator("label").click();
      assert.equal(await page.evaluate(() => OSR.voice.fast.chosen()), "small");
      await page.evaluate(() => { OSR.settings().voiceLang = "fr-FR"; });
      assert.equal(await page.evaluate(() => OSR.voice.fast.state()), "none", "an English model isn't used for French");
      await page.evaluate(() => { OSR.settings().voiceLang = "en-GB"; });
      // Parakeet, which the app runs itself: in French too, kept on the device, and for recordings
      await page.evaluate(() => { OSR.settings().voiceLang = "fr-FR"; });
      await row("medium").locator("button").click();
      await page.waitForFunction(() => OSR.voice.fast.chosen() === "medium");
      assert.equal(parts, 3, "each file is fetched once");
      assert.deepEqual(await page.evaluate(() => [OSR.voice.fast.best("fr", false), OSR.voice.fast.best("ja", false)].map(m => m && m.bare)), [true, null]);
      await page.evaluate(() => __sounds([[0.2, 0.6], [0.9, 1.3], [1.6, 2.0]]));
      r = await turn({ pause: 1 });
      assert.match(r.final, /^word\. word\. word\.?$/, JSON.stringify(r.log));  // the last sound can end just as it is cut
      await page.evaluate(() => { OSR.settings().voiceLang = "en-GB"; });
      await page.evaluate(() => OSR.voice.fast.remove("medium"));
      await page.evaluate(() => { OSR.voice.fast.choose("small"); });
      await row("small").locator("button").click();
      await list.getByText("Removed.").waitFor();
      assert.deepEqual(await page.evaluate(async () => [OSR.voice.fast.chosen(), (await (await caches.open("transformers-cache")).keys()).length]), ["", 0], "removing frees the space");
      // the device closed the page while a big model was loading
      await page.evaluate(() => { window.addEventListener("pagehide", () => { localStorage.setItem("osr.speechTrying", "large"); localStorage.setItem("osr.speechModel", "large"); }); });
      await page.reload();
      await page.getByText("needs more memory than this device has").waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem("osr.speechModel")), null, "it isn't tried again by itself");

      // the Mac, iPad and iPhone apps: Apple's recognition, through the app
      const app = await browser.newPage();
      await app.route(/^https:/, r => r.abort());
      await app.addInitScript(() => {
        window.OSR_NO_AUTOSYNC = true; window.__asked = [];
        const w = window.webkit || (window.webkit = {}), h = w.messageHandlers || {};
        Object.defineProperty(w, "messageHandlers", { configurable: true, value: Object.assign({}, h, { osrSpeech: { postMessage: async m => {
          window.__asked.push(m.op);
          if (m.op === "status") return { state: "ready" };
          if (m.op === "start" && window.__refuse) return { error: "no", code: "mic" };
          if (m.op === "start") { window.__id = m.id; setTimeout(() => { OSRSpeech(m.id, "partial", "osmosis"); OSRSpeech(m.id, "partial", "osmosis is"); }, 20); }
          if (m.op === "stop" && !window.__hang) setTimeout(() => { OSRSpeech(m.id, "final", "Osmosis is diffusion."); OSRSpeech(m.id, "state", "idle"); }, 20);
          return {};
        } } }) });
      });
      await app.goto("http://127.0.0.1:" + server.address().port + "/");
      await app.waitForFunction(() => window.OSR && OSR.mounts && OSR.voice && OSR.voice.fast && OSR.voice.fast.state() === "ready");
      assert.equal(await app.evaluate(() => OSR.voice.fast.name()), "apple");
      const said = await app.evaluate(() => new Promise(res => { const log = []; OSR.voice.listen((k, v) => { log.push(k + ":" + v); if (v === "idle") res(log); }); setTimeout(() => OSR.voice.stop(), 120); }));
      assert.deepEqual(said, ["state:listening", "partial:osmosis", "partial:osmosis is", "final:Osmosis is diffusion.", "state:idle"]);
      // An engine that never says it has finished: the button goes off at once, a second
      // press or a short wait ends it with the words so far, and so does a missed silence.
      await app.evaluate(() => {
        window.__hang = true; OSR.settings().voicePause = 1;
        const box = document.createElement("div"); box.id = "t"; box.innerHTML = "<textarea></textarea>"; document.body.append(box);
        box.append(OSR.voice.micFor(box.firstChild, {}));
      });
      const state = () => app.evaluate(() => [document.querySelector("#t button").getAttribute("aria-pressed"), OSR.voice.listening(), document.querySelector("#t textarea").value]);
      const press = () => app.evaluate(() => document.querySelector("#t button").click());
      const words = () => app.waitForFunction(() => /osmosis is$/.test(document.querySelector("#t textarea").value));
      const closes = () => app.waitForFunction(() => !OSR.voice.listening(), null, { timeout: 8000 });
      await press(); await words(); assert.equal((await state())[0], "true");
      await press(); assert.deepEqual((await state()).slice(0, 2), ["false", true], "off at once, while the last words are written");
      await press(); assert.deepEqual(await state(), ["false", false, "osmosis is "]);
      await app.evaluate(() => { document.querySelector("#t textarea").value = ""; });
      await press(); await words(); await press(); await closes(); assert.deepEqual(await state(), ["false", false, "osmosis is "]);
      await app.evaluate(() => { document.querySelector("#t textarea").value = ""; });
      await press(); await words(); await closes(); assert.deepEqual(await state(), ["false", false, "osmosis is "]);
      await app.evaluate(() => { window.__hang = false; delete OSR.settings().voicePause; });
      const refused = await app.evaluate(() => new Promise(res => { window.__refuse = true; const log = []; OSR.voice.listen((k, v) => { log.push(k); if (v === "idle") res(log); }); }));
      assert.deepEqual(refused, ["state", "error", "state"]);

      // An installed model takes a while to load. Apple's listens until it is there.
      await app.evaluate(FAKE => {
        window.__refuse = false; window.__loads = 0;
        const b = s => new TextEncoder().encode(s).buffer;
        Object.assign(OSR.studyLab.onDevice, { files: () => new Promise(res => { window.__loads++; window.__arrive = () => res([b(FAKE), b(""), b("")]); }) });
        localStorage.setItem("osr.speech", "small"); localStorage.setItem("osr.speechModel", "small");
      }, FAKE);
      const picks = () => app.evaluate(() => OSR.voice.fast.pick(false).name);
      assert.deepEqual([await app.evaluate(() => OSR.voice.fast.chosen()), await picks()], ["small", "apple"]);
      assert.equal(await app.evaluate(() => __loads), 1, "it is being loaded meanwhile");
      await app.evaluate(() => __arrive());
      await app.waitForFunction(() => OSR.voice.fast.pick(false).name === "own");
      assert.equal(await app.evaluate(() => __loads), 1);
      console.log("speech: words while talking, ends by itself, Stop, long answers, sent answers, refusals, installing and removing, and the apps' own recognition");
      return;
    }

    // the real model
    const t0 = Date.now(), size = process.env.SIZE || "small";
    await page.evaluate(() => OSR.voice.fast.check());
    console.log(JSON.stringify(await page.evaluate(id => OSR.voice.fast.models().find(m => m.id === id), size)));
    await page.evaluate(size => OSR.voice.fast.install(size, () => {}), size);
    console.log(size + " ready in " + ((Date.now() - t0) / 1000).toFixed(1) + " s");
    const dir = process.env.SPEECH, out = [];
    for (const name of fs.readdirSync(dir).filter(f => f.endsWith(".wav") && new RegExp("^" + (process.env.ONLY || "")).test(f)).sort()) {
      const b64 = fs.readFileSync(path.join(dir, name)).toString("base64"), want = fs.readFileSync(path.join(dir, name.replace(/wav$/, "txt")), "utf8").trim();
      const seconds = await page.evaluate(async b64 => {
        const c = __mic.ctx || (__mic.ctx = new AudioContext()), buf = await c.decodeAudioData(Uint8Array.from(atob(b64), x => x.charCodeAt(0)).buffer);
        __mic.onOpen = (c, out) => { const s = c.createBufferSource(); s.buffer = buf; s.connect(out); s.start(); };
        return buf.duration;
      }, b64);
      const r = await turn({ pause: 1 });
      const first = (r.log.find(x => x[1] === "partial" || x[1] === "final") || [NaN])[0];
      const row = { set: name.split("-")[0], name, seconds, first, end: r.log.at(-1)[0] - seconds * 1000, bad: wrong(words(want), words(r.final)), of: words(want).length, got: r.final, want };
      out.push(row);
      console.log(name + "  first words " + first + " ms, over " + Math.round(row.end) + " ms after the end, " + row.bad + "/" + row.of + " wrong" + (row.bad ? "\n   want " + want + "\n   got  " + r.final : ""));
    }
    for (const set of new Set(out.map(r => r.set))) {
      const rows = out.filter(r => r.set === set), sum = f => rows.reduce((a, r) => a + f(r), 0), mid = f => rows.map(f).sort((a, b) => a - b)[rows.length >> 1];
      const wer = sum(r => r.bad) / sum(r => r.of);
      console.log("RESULT " + size + " " + set + ": " + rows.length + " recordings, " + (wer * 100).toFixed(1) + "% of words wrong, first words after " + mid(r => r.first) + " ms, over " + Math.round(mid(r => r.end)) + " ms after the recording ended, slowest first words " + Math.max(...rows.map(r => r.first)) + " ms");
      assert.ok(wer < 0.15, set + " got worse");
    }
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); server.close(); }
});

/* The tutor's natural voice: Phonon (Gradium, open source, Apache 2.0) runs in
   a worker on this device, so nothing is sent anywhere and it works offline.
   English only. Installed from Settings, never by itself; js/voice.js uses the
   device's own voice until then and whenever this one can't speak.
   Speech is played while it is still being made, so it starts at once.
   The code that runs is pinned by SHA-256 (js/on_device.js). The model and the
   voices are data, pinned to one version.
     OSR.voice.natural.ready() -> whether it speaks now
     .say(text, rate) -> { done: Promise<boolean>, stop() }   rejects if it couldn't start
     .models() .install(id, onStatus) .remove(id) .choose(id) .voices()   for Settings */
(function (G) {
  "use strict";
  var O = G.OSR, V = O && O.voice; if (!V || V.natural) return;
  var CHOICE = "osr.voiceModel", HAVE = "osr.voiceModels", SPEED = "osr.voiceSpeed", BOX = "osr-voice-model", IDLE = 5 * 60000;
  var RATE = 24000, TOOL = { name: "voice", offline: "Couldn't download the voice. The first time needs the internet." };
  var CDN = "https://cdn.jsdelivr.net/npm/phonon-tts@0.10.2/wasm/phonon_tts";
  var GLUE = [CDN + ".js", "eb82e51be84ef9771ccd64faf9eaf8f9546dfaab0cb21fceb2b4b85e3da2879f"];
  var QUICK = [CDN + "_bg.wasm", "dc707e6d8cb749a4361dbc5c793735c4e0d59aa5285bb779744dc0c22e241b48"];
  var PLAIN = [CDN + "_simd_bg.wasm", "aa9643e4980e3fa1315966caa3defaee90b02c1e1f2c235c10f44a393f1efd90"];  // Safari
  var HUB = "https://huggingface.co/gradium/", REPO = HUB + "phonon-31m-en/resolve/a924866d9e6e2ad91fc3c797d3ef28587f021026/", VOICES = HUB + "phonon-voices/resolve/6eb682034a8b7ddf8b0cc14664975b93f1bcb403/voices/";
  var MODELS = [
    { id: "small", title: "Natural voice", note: "Phonon. Starts quickest. English.", mb: 70, file: "model.q8.gguf", quant: "q8" },
    { id: "large", title: "Natural voice, full quality", note: "The same voices without compression. For a recent device.", mb: 109, file: "model.safetensors", quant: "f32" }
  ];
  /** Name, file, and how it sounds. The first of each accent is used until one is chosen.
   * @type {[string, string, string][]} */
  var UK = [["Bryony", "gfP44RlHwr2kEwk7", "warm, relaxed"], ["Hugh", "YyKcxPG7iIgS3jsK", "soft, sincere"], ["Imogen", "gDT1nz7Ie36ZhL-C", "bright, friendly"], ["Maeve", "6PWnV0Nq4wu7RVBT", "lively, brisk"],
    ["Pippa", "uem82D50GRv2Dwma", "confident"], ["Spencer", "JOW0vchyswkQUMDS", "light, slow"], ["Edwin", "zUCxzrOrugTSis03", "firm, brisk"], ["Toby", "dME3IWyZBvmh1n1q", "lively"]];
  /** @type {[string, string, string][]} */
  var US = [["Hadley", "bXwrkHhURL1VFJdG", "kind, even"], ["Harper", "4SZHfMpw-p46Ywgs", "confident, friendly"], ["Juniper", "NIWIOv5vTi5eRMj8", "cheerful"], ["Everly", "vjFyp2BcCyTlUmYb", "soft, relaxed"],
    ["Delia", "nGzMHMPAWGaJFHOo", "low, direct"], ["Miles", "d9XCyhjo4JhkHF1d", "resonant"], ["Preston", "qIxlZ7Ei8KvWlyQH", "focused, low"]];

  /** @param {string} k */
  function kept(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  /** @param {string} k @param {string|null} v */
  function keep(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) {} }
  function noop() {}
  /** @returns {string[]} */
  function have() { return (kept(HAVE) || "").split(",").filter(Boolean); }
  /** @param {string} id @param {boolean} on */
  function mark(id, on) { var l = have().filter(function (x) { return x !== id; }); if (on) l.push(id); keep(HAVE, l.join(",") || null); }
  /** @param {string|null} id */
  function model(id) { return MODELS.filter(function (m) { return m.id === id; })[0]; }
  function chosen() { var m = model(kept(CHOICE)); return m && have().indexOf(m.id) >= 0 ? m : undefined; }
  function english() { return /^en\b/i.test(V.lang()); }
  function able() { return !!(G.AudioContext && G.WebAssembly && G.crypto && G.crypto.subtle && O.studyLab); }
  /** @param {string} name @returns {[string, string, string]} */
  function voice(name) {
    return UK.concat(US).filter(function (v) { return v[0] === name; })[0] || (/^en[-_](?:us|ca)\b/i.test(V.lang()) ? US : UK)[0];
  }
  /** The voice picked in Settings: "phonon:Hugh". */
  function picked() { var w = String((O.settings() || {}).tutorVoice || ""); return voice(w.indexOf("phonon:") ? "" : w.slice(7)); }

  // ------------------------------------------------------------ files
  /** @param {string} url @param {(part:number, all:number)=>void} on @returns {Promise<ArrayBuffer>} */
  async function file(url, on) {
    var box = G.caches ? await G.caches.open(BOX).catch(function () { return null; }) : null;
    var old = box && await box.match(url).catch(function () { return undefined; });
    if (old) return old.arrayBuffer();
    var r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" }).catch(function () { throw new Error(TOOL.offline); });
    if (!r.ok || !r.body) throw new Error(TOOL.offline);
    var all = +(r.headers.get("content-length") || 0), at = 0, parts = [], from = r.body.getReader();
    for (;;) {
      var p = await from.read().catch(function () { throw new Error(TOOL.offline); });
      if (p.done) break;
      parts.push(p.value); at += p.value.length; on(at, all);
    }
    if (all && !r.headers.get("content-encoding") && at !== all) throw new Error(TOOL.offline);
    var blob = new Blob(parts); parts = [];
    if (box) await box.put(url, new Response(blob)).catch(noop);
    return blob.arrayBuffer();
  }

  // ------------------------------------------------------------ making speech, in a worker
  // Runs in the worker, as text. One request at a time, in 80 ms pieces.
  function workerMain() {
    /** @type {any} */ var W = self;
    /** @type {any} */ var tts = null;
    /** @type {Record<string, number>} */ var known = {};
    /** @type {any[]} */ var line = [];
    var busy = false, off = 0;
    var gate = new MessageChannel();
    /** Lets a stop request in, without a timer's wait. */
    function breathe() { return new Promise(function (r) { gate.port1.onmessage = r; gate.port2.postMessage(0); }); }

    /** Faster or slower without changing the pitch: overlapping pieces, each
     * laid where it best continues the last. @param {number} rate */
    function tempo(rate) {
      var N = 960, H = 480, S = 240, buf = new Float32Array(48000), n = 0, want = 0, last = -1, tail = new Float32Array(H);
      /** @param {Float32Array|null} x @returns {Float32Array} */
      return function (x) {
        if (x) { if (n + x.length > buf.length) { var b = new Float32Array(Math.max(buf.length * 2, n + x.length)); b.set(buf); buf = b; } buf.set(x, n); n += x.length; }
        /** @type {Float32Array[]} */ var out = []; var limit = x ? n - S - N : n - H;
        for (; want <= limit; want += H * rate) {
          var at = Math.round(want), best = at;
          if (last >= 0) {
            var top = -Infinity;
            for (var c = Math.max(0, at - S); c <= Math.min(at + S, n - N); c += 2) {
              var s = 0, e = 1e-6;
              for (var i = 0; i < H; i += 4) { var y = buf[c + i]; s += y * buf[last + H + i]; e += y * y; }
              s /= Math.sqrt(e); if (s > top) { top = s; best = c; }
            }
          }
          var piece = new Float32Array(H);
          for (var j = 0; j < H; j++) { var w = 0.5 - 0.5 * Math.cos(Math.PI * j / H); piece[j] = (last < 0 ? buf[best + j] : tail[j] * (1 - w) + (buf[best + j] || 0) * w); }
          for (j = 0; j < H; j++) tail[j] = buf[best + H + j] || 0;
          last = best; out.push(piece);
        }
        if (!x && last >= 0) out.push(tail);
        var all = new Float32Array(out.length * H); out.forEach(function (p, k) { all.set(p, k * H); });
        return all;
      };
    }
    /** @param {any} m */
    async function speak(m) {
      if (!(m.voice in known)) known[m.voice] = tts.add_voice(new Uint8Array(m.sound));
      var t0 = performance.now(), made = 0, change = m.rate === 1 ? null : tempo(m.rate);
      tts.start_generation(known[m.voice], m.text, 0.3, BigInt("4242424242424242"));
      try {
        while (m.say > off && tts.next_chunk() !== undefined) {
          for (;;) {
            var pcm = await tts.generation_step();
            if (pcm === undefined || m.say <= off) break;
            made += pcm.length;
            var x = change ? change(pcm) : pcm;
            if (x.length) W.postMessage({ say: m.say, pcm: x, made: made / m.hz, took: (performance.now() - t0) / 1000 }, [x.buffer]);
            await breathe();
          }
        }
      } finally { tts.stop_generation(); }
      var end = change && m.say > off ? change(null) : null;
      if (end && end.length) W.postMessage({ say: m.say, pcm: end, made: made / m.hz, took: (performance.now() - t0) / 1000 });
    }
    async function work() {
      if (busy || !tts) return;
      busy = true;
      while (line.length) {
        var m = line.shift();
        try { if (m.say > off) await speak(m); W.postMessage({ say: m.say, end: 1 }); }
        catch (e) { W.postMessage({ say: m.say, failed: String(e && /** @type {any} */ (e).message || e) }); }
      }
      busy = false;
    }
    W.onmessage = async function (/** @type {any} */ e) {
      var m = e.data;
      if (m.glue) {
        try {
          var lib = await import(URL.createObjectURL(new Blob([m.glue], { type: "text/javascript" })));
          await lib.default({ module_or_path: m.wasm });
          tts = await lib.Model.load(new Uint8Array(m.weights), new Uint8Array(m.words), new Uint8Array(m.config), m.quant, "en", "default", [], "cpu");
          W.postMessage({ ready: 1, hz: tts.sample_rate() });
          work();
        } catch (err) { W.postMessage({ broken: String(err && /** @type {any} */ (err).message || err) }); }
        return;
      }
      if (m.stop) { off = Math.max(off, m.stop); return; }
      line.push(m); work();
    };
  }

  /** @type {Worker|null} */ var worker = null;
  /** @type {Promise<Worker>|null} */ var loading = null;
  /** The model in the worker. */ var inside = "";
  var idle = 0, turns = 0, broken = false;
  /** @type {{id:number, on:(d:any)=>void}|null} */ var now = null;
  function shut() { clearTimeout(idle); if (worker) worker.terminate(); worker = null; loading = null; inside = ""; if (now) now.on({ failed: "Stopped." }); }
  function rest() { clearTimeout(idle); idle = G.setTimeout(function () { if (!now) shut(); }, IDLE); }
  /** @param {{id:string, file:string, quant:string, mb:number}} m @param {(t:string)=>void} say @returns {Promise<Worker>} */
  function load(m, say) {
    rest();
    if (loading && inside === m.id) return loading;
    shut(); inside = m.id;
    /** @type {Record<string, number>} */ var got = {};
    /** @param {string} url */
    function part(url) { return file(url, function (n) { got[url] = n; var all = 0; for (var k in got) all += got[k]; say(Math.min(99, Math.round(all / m.mb / 1e4)) + "%"); }); }
    var stop = new AbortController().signal, run = O.studyLab.onDevice;
    var mine = Promise.all([run.pinned(GLUE, TOOL, stop), run.pinned(relaxed() ? QUICK : PLAIN, TOOL, stop), part(REPO + m.file), part(REPO + "tokenizer.json"), part(REPO + "config.json"), sound(picked())]).then(function (b) {
      return new Promise(function (/** @type {(w:Worker)=>void} */ res, rej) {
        if (loading !== mine) { rej(new Error("Stopped.")); return; }
        var w = worker = new Worker(URL.createObjectURL(new Blob(["(" + workerMain + ")()"], { type: "text/javascript" })), { type: "module" });
        w.onerror = function () { rej(new Error("The voice couldn't start in this browser.")); };
        w.onmessage = function (e) {
          var d = e.data;
          if (d.ready) { RATE = d.hz; mark(m.id, true); rest(); res(w); }
          else if (d.broken) rej(new Error("The voice failed: " + d.broken.slice(0, 160)));
          else if (now && d.say === now.id) now.on(d);
        };
        w.postMessage({ glue: b[0], wasm: b[1], weights: b[2], words: b[3], config: b[4], quant: m.quant }, [b[0], b[1], b[2], b[3], b[4]]);
      });
    });
    loading = mine;
    mine.catch(function () { if (loading === mine) shut(); });
    return mine;
  }
  /** One voice, about 0.3 MB. @param {[string, string, string]} v */
  function sound(v) { return file(VOICES + v[1] + ".safetensors", noop); }
  /** Whether the quicker build runs here: it uses instructions Safari doesn't have. */
  function relaxed() {
    var test = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0], c = [253, 12].concat(Array(16).fill(0));
    try { return WebAssembly.validate(new Uint8Array(test.concat(c, c, c, [253, 133, 2, 11]))); } catch (_) { return false; }
  }

  // ------------------------------------------------------------ playing it
  /** @type {AudioContext|null} */ var ctx = null;
  function sounds() { ctx = ctx || new AudioContext({ sampleRate: RATE }); ctx.resume().catch(noop); return ctx; }
  /** iPhone and iPad: plays with the ring switch off, as the device's own voice does. */
  function aloud() { try { /** @type {any} */ (navigator).audioSession.type = "playback"; } catch (_) {} }
  /** @param {string} text @param {number} rate @returns {{done: Promise<boolean>, stop: () => void}} */
  function say(text, rate) {
    var id = ++turns, m = chosen(), v = picked(), over = false, begun = false, t = 0, held = 0;
    /** @type {Float32Array[]} */ var wait = [];
    /** @type {AudioBufferSourceNode[]} */ var playing = [];
    /** @type {(ok:boolean)=>void} */ var res = noop;
    /** @type {(e:any)=>void} */ var rej = noop;
    /** @type {Promise<boolean>} */ var done = new Promise(function (a, b) { res = a; rej = b; });
    if (now) now.on({ failed: "Stopped." });
    aloud();
    var c = sounds();
    /** @param {boolean} ok @param {string} [why] */
    function finish(ok, why) {
      if (over) return; over = true;
      if (now && now.id === id) now = null;
      rest();
      if (why && !begun) rej(new Error(why)); else res(ok);
    }
    function flush() {
      wait.forEach(function (pcm) {
        var b = c.createBuffer(1, pcm.length, RATE), s = c.createBufferSource();
        b.getChannelData(0).set(pcm); s.buffer = b; s.connect(c.destination);
        t = Math.max(t, c.currentTime + (begun ? 0 : 0.03)); begun = true;
        s.start(t); t += b.duration; playing.push(s);
        s.onended = function () { playing.splice(playing.indexOf(s), 1); };
      });
      wait = [];
    }
    /** Waits for what is scheduled to be heard. */
    function heard() {
      if (over) return;
      var left = t - c.currentTime;
      if (left > 0.02 && c.state === "running") setTimeout(heard, left * 1000); else finish(true);
    }
    now = { id: id, on: function (d) {
      if (over) return;
      if (d.failed) { if (d.failed !== "Stopped.") broken = true; finish(false, d.failed); return; }
      if (d.pcm) {
        wait.push(d.pcm); held += d.pcm.length / RATE;
        var speed = d.made / Math.max(0.01, d.took);
        if (d.made > 1) keep(SPEED, speed.toFixed(2));
        // a device that makes speech slower than it plays needs a head start
        if (begun || held >= (+(kept(SPEED) || 2) >= 1.4 ? 0.16 : 2.4)) flush();
      }
      if (d.end) { flush(); if (begun) heard(); else finish(true); }
    } };
    (m ? Promise.all([load(m, noop), sound(v)]) : Promise.reject(new Error(TOOL.offline))).then(function (x) {
      if (over) return;
      // a sound system that never started (no tap yet): the device's own voice instead
      if (c.state !== "running") { setTimeout(function () { if (!over && c.state !== "running") { x[0].postMessage({ stop: id }); finish(false, "No sound."); } }, 700); }
      x[0].postMessage({ say: id, text: text, voice: v[1], sound: x[1], rate: rate, hz: RATE });
    }, function (e) { broken = true; finish(false, e.message || "failed"); });
    return { done: done, stop: function () {
      if (over) return;
      if (worker) worker.postMessage({ stop: id });
      playing.slice().forEach(function (s) { try { s.stop(); } catch (_) {} });
      begun = true; finish(false);
    } };
  }

  V.natural = {
    ready: function () { return !broken && able() && english() && !!chosen() && !/^(?!phonon:)./.test((O.settings() || {}).tutorVoice || ""); },
    say: say,
    /** From a tap: iOS plays sound only after one. */
    unlock: function () { if (V.natural.ready()) { aloud(); sounds(); } },
    warm: function () { var m = chosen(); if (m && V.natural.ready()) load(m, noop).catch(function () { broken = true; }); },
    can: able,
    /** Drops a model the browser has cleared away, so it isn't fetched again unasked. @returns {Promise<void>} */
    check: function () {
      if (!have().length) return Promise.resolve();
      return (G.caches ? G.caches.open(BOX) : Promise.reject(new Error("none"))).then(function (c) {
        return Promise.all(MODELS.map(function (m) { return c.match(REPO + m.file).then(function (x) { if (!x) mark(m.id, false); }); }));
      }).then(noop, function () { if (!inside) keep(HAVE, null); });
    },
    models: function () {
      return MODELS.map(function (m) { return { id: m.id, title: m.title, note: m.note, mb: m.mb, have: have().indexOf(m.id) >= 0, why: english() ? "" : "Speaks English only, and your language isn’t English." }; });
    },
    chosen: function () { var m = chosen(); return m ? m.id : ""; },
    choose: function (/** @type {string} */ id) { broken = false; keep(CHOICE, id || null); shut(); if (id) V.natural.warm(); },
    voices: function () {
      /** @param {string} accent @returns {(v:[string, string, string])=>{id:string, name:string}} */
      function named(accent) { return function (v) { return { id: "phonon:" + v[0], name: v[0] + " (" + accent + ", " + v[2] + ")" }; }; }
      return chosen() && english() ? UK.map(named("British")).concat(US.map(named("American"))) : [];
    },
    /** @param {string} id @param {(t:string)=>void} on @returns {Promise<void>} */
    install: function (id, on) {
      var m = model(id); if (!m || !able()) return Promise.reject(new Error("The voice couldn't start in this browser."));
      try { navigator.storage.persist().catch(noop); } catch (_) {}
      broken = false;
      return load(m, on).then(function () { keep(CHOICE, id); });
    },
    /** @param {string} id @returns {Promise<void>} */
    remove: function (id) {
      var m = model(id); mark(id, false);
      if (kept(CHOICE) === id) keep(CHOICE, null);
      if (inside === id) shut();
      return G.caches && m ? G.caches.open(BOX).then(function (c) { return have().length ? c.delete(REPO + (m ? m.file : "")) : G.caches.delete(BOX); }).then(noop, noop) : Promise.resolve();
    }
  };
  V.natural.check();
})(window);

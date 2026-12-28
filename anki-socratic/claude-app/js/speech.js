/* Speech to text on this device, for spoken answers (js/voice.js). Words are
   written while you talk, and the end of an answer is worked out from the sound
   itself, so nothing is left to do when you stop. No sound leaves the device.
   - Built in: Apple's SpeechAnalyzer, in the Mac, iPad and iPhone apps on
     version 26 or later (mac-app/LiveSpeech.swift). The app listens and sends
     the words. Elsewhere js/voice.js uses the browser's own recognition.
   - Open source models, in a worker, in any browser and the Windows app. Each
     is installed from Settings, never by itself, and the browser keeps it.
     OSR.voice.fast.state() -> "none" | "get" | "ready"   what listens now
     .models() .install(id, onStatus) .remove(id) .choose(id)   for Settings
     .pick(another) -> engine | null    null: use the browser's this time
     .best(lang, gpu) -> the installed model to write out a recording with
     .warm()    loads it before it is needed */
(function (G) {
  "use strict";
  var O = G.OSR, V = O && O.voice; if (!V || V.fast) return;
  var HAVE = "osr.speech", CHOICE = "osr.speechModel", TRYING = "osr.speechTrying", IDLE = 5 * 60000;
  // Smallest first. mb: without and with half-precision numbers on the graphics
  // processor. gpu: needs one. any: writes any language; langs: these. bare: run by
  // parakeet() in js/on_device.js, on the graphics processor where there is one.
  // tools/speech_accuracy.mjs measured them, on twelve spoken biology answers and
  // twelve people reading aloud, in words wrong: small 7.4% and 4.9%, medium 0.6%
  // and 4.1%, large 2.3% and 4.9%, xl 0% and 8.1%.
  /** @typedef {{id:string, title:string, note:string, repo:string, revision:string, mb:number[], gpu:boolean, any?:boolean, langs?:string, bare?:boolean, dtype?:any[]}} Model */
  /** @type {Model[]} */ var MODELS = [
    { id: "small", title: "Small", note: "Moonshine. Quickest, on any device. English.", repo: "onnx-community/moonshine-base-ONNX", revision: "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad", mb: [63, 63], gpu: false, dtype: ["q8", "q8"] },
    { id: "medium", title: "Medium", note: "Parakeet. Recommended: very accurate and quick. English and 24 other European languages.", repo: "Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx", revision: "1024c48eabd5238be40858ec784ddd2c67ab0a5a", mb: [402, 402], gpu: false, bare: true,
      langs: "bg cs da de el en es et fi fr hr hu it lt lv mt nl pl pt ro ru sk sl sv uk" },
    { id: "large", title: "Large", note: "Whisper Turbo. Any language. Slower than Medium: words can come several seconds late.", repo: "onnx-community/whisper-large-v3-turbo", revision: "20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0", mb: [759, 564], gpu: true, any: true,
      dtype: ["q4", "q4f16"].map(function (d) { return { encoder_model: d, decoder_model_merged: d }; }) },
    { id: "xl", title: "Extra large", note: "Whisper Large v3. Very accurate in any language, and the slowest: best for recordings on a computer.", repo: "onnx-community/whisper-large-v3-ONNX", revision: "3b6257ad5e67aa523c7c07f4fea04d445eecc4a6", mb: [1222, 980], gpu: true, any: true,
      dtype: ["q4", "q4f16"].map(function (d) { return { encoder_model: d, decoder_model_merged: d }; }) }
  ];
  var TOOL = { name: "speech model", offline: "Couldn't download the speech model. The first time needs the internet." };
  var BLOCKED = "The microphone isn't allowed here. Allow it in Settings, or use the keyboard's microphone key.";
  /** @typedef {(kind: string, value: string) => void} Report */
  /** @typedef {{stop: () => void, cancel: () => void}} Turn */
  var turns = 0;

  /** @param {string} k */
  function kept(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  /** @param {string} k @param {string|null} v */
  function keep(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) {} }
  function noop() {}
  /** @returns {string[]} */
  function have() { return (kept(HAVE) || "").split(",").filter(Boolean); }
  /** @param {string} id @param {boolean} on */
  function mark(id, on) { var l = have().filter(function (x) { return x !== id; }); if (on) l.push(id); keep(HAVE, l.join(",") || null); }
  /** Whether the graphics processor can run the bigger models, and how: -1 no, 1 with half-precision numbers. */
  var graphics = -1;
  /** @type {any} */ var gpuApi = /** @type {any} */ (navigator).gpu;
  /** @type {Promise<void>} */ var looked = gpuApi ? gpuApi.requestAdapter().then(function (/** @type {any} */ a) { if (a && !(a.info && a.info.isFallbackAdapter)) graphics = a.features.has("shader-f16") ? 1 : 0; }).catch(noop) : Promise.resolve();
  /** @param {string|null} id @returns {Model|undefined} */
  function model(id) { return MODELS.filter(function (m) { return m.id === id; })[0]; }
  /** @param {Model} m */
  function speaks(m) { return knows(m, V.lang().slice(0, 2).toLowerCase()); }
  /** @param {Model} m @param {string} lang */
  function knows(m, lang) { return !!m.any || (m.langs || "en").split(" ").indexOf(lang) >= 0; }
  /** Whether it runs on the graphics processor here. @param {Model} m */
  function onGpu(m) { return m.gpu || !!m.bare && graphics >= 0; }

  // ------------------------------------------------------------ Apple's, through the app
  /** @type {any} */ var host = /** @type {any} */ (G).webkit;
  /** @type {{postMessage:(m:any)=>Promise<any>}|null} */ var link = host && host.messageHandlers && host.messageHandlers.osrSpeech || null;
  /** @type {Record<number, Report>} */ var live = {};
  var apple = {
    name: "apple", off: false, bad: 0, checked: "", is: "none",
    /** Asks the app once for each language. @returns {Promise<void>} */
    check: function () {
      var l = V.lang();
      if (!link || apple.checked === l) return Promise.resolve();
      apple.checked = l;
      return link.postMessage({ op: "status", lang: l }).then(function (r) { apple.is = r && r.state || "none"; }, function () { apple.is = "none"; });
    },
    state: function () { return !link || apple.off ? "none" : apple.is; },
    /** @param {(t:string)=>void} say @returns {Promise<void>} */
    get: function (say) {
      if (!link) return Promise.reject(new Error(TOOL.offline));
      say("Getting Apple's speech model (first time only)…");
      return link.postMessage({ op: "prepare", lang: V.lang() }).then(function (r) {
        if (!r || r.error) throw new Error(r && r.error || TOOL.offline);
        apple.is = "ready";
      });
    },
    warm: function () { if (link) link.postMessage({ op: "prepare", lang: V.lang() }).catch(noop); },
    /** @param {Report} report @param {number} pause @returns {Turn} */
    start: function (report, pause) {
      var id = ++turns;
      /** @param {string} op */
      function send(op) { if (link) link.postMessage({ op: op, id: id }).catch(noop); }
      live[id] = report;
      if (link) link.postMessage({ op: "start", id: id, lang: V.lang(), pause: pause }).then(function (r) {
        if (!r || !r.error || !live[id]) return;
        if (r.code !== "mic" && ++apple.bad > 2) apple.off = true;  // the next press uses the other engine
        delete live[id];
        report("error", r.code === "mic" ? BLOCKED : r.error); report("state", "idle");
      }, function () { apple.off = true; delete live[id]; report("state", "idle"); });
      return { stop: function () { send("stop"); }, cancel: function () { delete live[id]; send("cancel"); } };
    }
  };
  // The app calls this with each new piece of text.
  /** @type {any} */ (G).OSRSpeech = function (/** @type {number} */ id, /** @type {string} */ kind, /** @type {string} */ value) {
    var report = live[id]; if (!report) return;
    if (kind === "state") delete live[id];
    report(kind, value);
  };

  // ------------------------------------------------------------ the open source models, in a worker
  // Runs in the worker, as text: it finds where the talking is, writes it out
  // while it goes on, and says when the answer is over.
  function workerMain() {
    /** @type {any} */ var W = self;
    /** @type {any} */ var asr = null;
    /** @type {any} */ var how = {};
    var R = 16000, FRAME = 320, SILENT = 0.004;
    /** @typedef {{id:number, pause:number, pcm:Float32Array, n:number, at:number, first:number, last:number, spoke:boolean, stop:boolean, upto:number, text:string, floor:number[], loud:number, part:number, low:number[], key:string, since:number, seen:number}} Hearing */
    /** @type {Hearing|null} */ var t = null;
    var busy = false, took = 0;
    /** @param {BlobPart} b @param {string} type */
    function url(b, type) { return URL.createObjectURL(new Blob([b], { type: type })); }

    // The microphone's rate to the model's, with a windowed sinc.
    var rate = 0, step = 1, half = 0, pos = 0, tail = new Float32Array(0), kernel = new Float32Array(0);
    /** @param {Float32Array} x @param {number} from */
    function resample(x, from) {
      if (from === R) return x;
      if (from !== rate) {
        rate = from; step = from / R; half = Math.ceil(10 * Math.max(1, step)); pos = half; tail = new Float32Array(half);
        var cut = 0.92 / Math.max(1, step);
        kernel = new Float32Array(half * 64 + 1);
        for (var i = 0; i < kernel.length; i++) { var d = i / 64, a = Math.PI * d * cut; kernel[i] = cut * (d ? Math.sin(a) / a : 1) * (0.5 + 0.5 * Math.cos(Math.PI * d / half)); }
      }
      var all = new Float32Array(tail.length + x.length); all.set(tail); all.set(x, tail.length);
      var out = new Float32Array(Math.max(0, Math.ceil((all.length - half - pos) / step))), k = 0;
      for (; pos + half < all.length && k < out.length; pos += step, k++) {
        var s = 0;
        for (var j = Math.ceil(pos - half); j <= pos + half; j++) if (j >= 0) s += all[j] * kernel[Math.min(kernel.length - 1, Math.round(Math.abs(j - pos) * 64))];
        out[k] = s;
      }
      var used = Math.max(0, Math.floor(pos) - half);
      tail = all.slice(used); pos -= used;
      return out.subarray(0, k);
    }

    // Loudness is judged without the lowest sounds: a fan or traffic rumbles under
    // 150 Hz, and rises and falls enough to pass for talking.
    var HP = (function () { var w = 2 * Math.PI * 180 / R, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, d = 1 + a; return [(1 + c) / 2 / d, -(1 + c) / d, -2 * c / d, (1 - a) / d]; })();
    /** Adds sound and marks where the voice is: louder than the room, whose level
     * is the quietest moment of the last three seconds. @param {Hearing} h @param {Float32Array} x */
    function hear(h, x) {
      if (h.n + x.length > h.pcm.length) { var more = new Float32Array(Math.max(h.pcm.length * 2, h.n + x.length)); more.set(h.pcm.subarray(0, h.n)); h.pcm = more; }
      h.pcm.set(x, h.n); h.n += x.length;
      while (h.part + FRAME <= h.at + h.n) {
        var from = h.part - h.at, s = 0;
        for (var i = from; i < from + FRAME; i++) {
          var v = h.pcm[i], l = h.low, y = HP[0] * (v + l[1]) + HP[1] * l[0] - HP[2] * l[2] - HP[3] * l[3];
          h.low = [v, l[0], y, l[2]]; s += y * y;
        }
        var level = Math.sqrt(s / FRAME);
        h.part += FRAME; h.floor.push(level); h.floor.shift();
        var room = Math.min.apply(null, h.floor), talking = h.part - h.last < R * 0.3;
        h.loud = level > Math.max(SILENT, room * (talking ? 2.2 : 3.5)) ? h.loud + 1 : 0;
        if (h.loud >= (talking ? 1 : 3)) { if (h.first < 0) h.first = h.part - 3 * FRAME; h.last = h.part; h.spoke = true; }
      }
      // before anyone speaks, half a second is enough to catch the first sound
      if (h.first < 0 && h.n > R) drop(h, h.n - R / 2);
    }
    /** @param {Hearing} h @param {number} k */
    function drop(h, k) { h.pcm.copyWithin(0, k, h.n); h.n -= k; h.at += k; h.upto = -1; h.text = ""; }

    /** @param {Float32Array} pcm @returns {Promise<string>} */
    async function write(pcm) {
      var x = pcm;
      if (x.length < R) { x = new Float32Array(R); x.set(pcm); }
      var t0 = performance.now(), r = await asr(x, how.any ? { language: how.lang, task: "transcribe" } : { max_new_tokens: Math.ceil(x.length / R * 7) + 4 });
      took = performance.now() - t0;
      return String(r.text || "").replace(/\[[A-Z_ ]+\]|\([a-z ]+ (?:music|noise)\)/g, " ").replace(/\s+/g, " ").trim();
    }
    /** No new words for longer than the pause, though the room isn't quiet: the answer is
     * over all the same. Counted in sound, so a slow device isn't cut off. @param {Hearing} h */
    function still(h) { return h.since >= 0 ? h.seen - h.since >= h.pause + R * 0.8 : h.seen >= R * 30; }
    /** @param {Hearing} h @param {number} to */
    async function finish(h, to) {
      var text = h.upto >= h.last + R * 0.12 || still(h) && !h.stop ? h.text : await write(h.pcm.slice(0, to - h.at));
      if (h === t && text) W.postMessage({ turn: h.id, kind: "final", text: text });
    }
    /** One piece of work, if there is any. @param {Hearing} h @returns {Promise<boolean>} */
    async function next(h) {
      var now = h.at + h.n, quiet = now - h.last, over = h.stop || still(h) || (h.spoke ? quiet >= h.pause : now >= R * 10);
      if (h.first < 0) { if (over) end(h); return false; }
      var till = Math.min(now, h.last + R * 0.25);
      if (over) { await finish(h, till); end(h); return false; }
      // a long answer is written in pieces, cut where the student paused
      if (quiet >= R * 0.6 && h.n >= R * 8) { await finish(h, till); drop(h, till - h.at); h.first = -1; return true; }
      if (h.n >= R * 22) {
        var low = Infinity, cut = h.n;
        for (var x = h.n - R * 6; x + R / 5 <= h.n; x += R / 10) { var s = 0; for (var i = x; i < x + R / 5; i++) s += h.pcm[i] * h.pcm[i]; if (s < low) { low = s; cut = x + R / 10; } }
        var text = await write(h.pcm.slice(0, cut));
        if (h === t && text) W.postMessage({ turn: h.id, kind: "final", text: text });
        drop(h, cut); h.first = h.at; return true;
      }
      // words as they come; slower devices get them less often
      var waited = now - Math.max(h.upto, h.first);
      if (h.upto < h.last + R * 0.12 && (quiet >= R * 0.2 || waited >= Math.max(R * 0.3, took * 1.5 * R / 1000))) {
        var sofar = await write(h.pcm.slice(0, h.n));
        h.upto = now; h.text = sofar; h.seen = now;
        var key = sofar.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        if (key && key !== h.key) { h.key = key; h.since = now; }
        if (h === t && sofar) W.postMessage({ turn: h.id, kind: "partial", text: sofar });
        return true;
      }
      return false;
    }
    /** @param {Hearing} h */
    function end(h) { if (h === t) { t = null; W.postMessage({ turn: h.id, kind: "state", text: "idle" }); } }
    async function work() {
      if (busy) return;
      busy = true;
      try {
        while (t && await next(t)) await new Promise(function (r) { setTimeout(r, 0); });  // let new sound in
      } catch (err) { if (t) W.postMessage({ turn: t.id, kind: "error", text: String(err && /** @type {any} */ (err).message || err) }); t = null; }
      busy = false;
    }
    W.onmessage = async function (/** @type {any} */ e) {
      var m = e.data;
      if (m.lib) {
        try {
          how = { any: m.any, lang: m.lang };
          if (m.bare) asr = await /** @type {any} */ (self).parakeet(m, function (/** @type {number} */ p) { W.postMessage({ load: p }); });
          else {
          var tf = await import(url(m.lib, "text/javascript")), wasm = tf.env.backends.onnx.wasm;
          tf.env.useWasmCache = false; tf.env.allowLocalModels = false; /** @type {any} */ (self).keepModels(tf);
          wasm.wasmPaths = { mjs: url(m.mjs, "text/javascript"), wasm: url(m.wasm, "application/wasm") };
          if (!W.crossOriginIsolated) wasm.numThreads = 1;
          /** @type {Record<string, number[]>} */ var got = {};
          asr = await tf.pipeline("automatic-speech-recognition", m.model, {
            revision: m.revision, device: m.gpu ? "webgpu" : "wasm", dtype: m.dtype,
            progress_callback: function (/** @type {any} */ p) {
              if (p.status !== "progress" || !p.total) return;
              got[p.file] = [p.loaded, p.total];
              var a = 0, b = 0; for (var k in got) { a += got[k][0]; b += got[k][1]; }
              if (b > 5e6) W.postMessage({ load: a / b });
            }
          });
          }
          await write(new Float32Array(R));  // the first run is the slow one
          W.postMessage({ ready: 1 });
        } catch (err) { W.postMessage({ failed: String(err && /** @type {any} */ (err).message || err) }); }
        return;
      }
      if (m.op === "start") {
        rate = 0; how.lang = m.lang;
        t = { id: m.turn, pause: m.pause * R, pcm: new Float32Array(R * 30), n: 0, at: 0, first: -1, last: -R, spoke: false, stop: false, upto: -1, text: "", floor: Array(150).fill(0.001), loud: 0, part: 0, low: [0, 0, 0, 0], key: "", since: -1, seen: 0 };
        return;
      }
      if (!t || m.turn !== t.id) return;
      if (m.op === "cancel") { t = null; return; }
      if (m.op === "stop") t.stop = true; else hear(t, resample(m.pcm, m.rate));
      work();
    };
  }

  // The microphone, in its own audio thread so a busy page loses no sound.
  var GRAB = "registerProcessor('osr-mic',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}" +
    "process(i){var c=i[0]&&i[0][0];if(c){this.b.set(c,this.n);this.n+=c.length;if(this.n>=2048){this.port.postMessage(this.b,[this.b.buffer]);this.b=new Float32Array(2048);this.n=0}}return true}})";
  /** @type {AudioContext|null} */ var ctx = null;
  /** @type {Promise<void>|null} */ var grab = null;
  function sounds() { ctx = ctx || new AudioContext({ latencyHint: "interactive" }); ctx.resume().catch(noop); return ctx; }
  /** Opens the microphone. Called from the tap, because Safari starts sound only then.
   * @param {(pcm:Float32Array, rate:number)=>void} on @returns {Promise<()=>void>} closes it */
  function mic(on) {
    var c = sounds();
    grab = grab || c.audioWorklet.addModule(URL.createObjectURL(new Blob([GRAB], { type: "text/javascript" })));
    var ready = grab;
    // iPhone and iPad: the natural voice sets this to playing only
    try { /** @type {any} */ (navigator).audioSession.type = "play-and-record"; } catch (_) {}
    return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      function off() { stream.getTracks().forEach(function (x) { x.stop(); }); }
      return ready.then(function () {
        var from = c.createMediaStreamSource(stream), node = new AudioWorkletNode(c, "osr-mic", { channelCount: 1, channelCountMode: "explicit" });
        node.port.onmessage = function (e) { on(e.data, c.sampleRate); };
        from.connect(node); node.connect(c.destination);  // silent, but keeps it running
        return function () { node.port.onmessage = null; from.disconnect(); node.disconnect(); off(); c.suspend().catch(noop); };
      }).catch(function (e) { off(); throw e; });
    });
  }

  /** @type {Worker|null} */ var worker = null;
  /** @type {Promise<Worker>|null} */ var loading = null;
  /** The model in the worker. */ var inside = "";
  /** Whether it can listen yet. */ var hot = false;
  /** @type {{id:number, report:Report, close:()=>void}|null} */ var now = null;
  var idle = 0;
  /** @type {(t:string)=>void} */ var told = noop;
  function shut() { clearTimeout(idle); if (worker) worker.terminate(); worker = null; loading = null; inside = ""; hot = false; }
  function rest() { clearTimeout(idle); idle = G.setTimeout(function () { if (!now) shut(); }, IDLE); }  // it holds memory a phone would like back
  /** @param {string} m */
  function plainly(m) { return /fetch|network|load failed/i.test(m) ? TOOL.offline : /memory|alloc|device.*lost/i.test(m) ? "This device ran out of memory for that speech model. A smaller one will work." : "The speech model failed: " + m.slice(0, 160); }
  /** @param {Model} m @returns {Promise<Worker>} */
  function load(m) {
    rest();
    if (loading && inside === m.id) return loading;
    shut(); inside = m.id;
    // A model too big for a phone closes the page without a word. The note left
    // here says so when the page comes back.
    if (m.mb[0] > 200) keep(TRYING, m.id);
    var mine = looked.then(function () {
      if (m.gpu && graphics < 0) throw new Error("This device's graphics can't run that model.");
      return O.studyLab.onDevice.files(onGpu(m), TOOL, new AbortController().signal, !!m.bare);
    }).then(function (/** @type {ArrayBuffer[]} */ b) {
      return new Promise(function (/** @type {(w:Worker)=>void} */ res, rej) {
        if (loading !== mine) { rej(new Error("Stopped.")); return; }
        var w = worker = O.studyLab.onDevice.worker(workerMain);
        w.onerror = function () { rej(new Error("The speech model couldn't start in this browser.")); };
        w.onmessage = function (/** @type {any} */ e) {
          var d = e.data;
          if (d.load != null) told(Math.round(d.load * 100) + "%");
          else if (d.ready) { mark(m.id, true); hot = true; rest(); res(w); }
          else if (d.failed) rej(new Error(plainly(d.failed)));
          else if (now && d.turn === now.id) {
            var n = now;
            if (d.kind === "error") { own.off = true; n.close(); n.report("error", plainly(d.text)); n.report("state", "idle"); }
            else { if (d.kind === "state") n.close(); n.report(d.kind, d.text); }
          }
        };
        w.postMessage({ lib: b[0], mjs: b[1], wasm: b[2], model: m.repo, revision: m.revision, gpu: onGpu(m), any: m.any, bare: m.bare, bytes: m.mb[0] * 1e6, dtype: m.dtype && m.dtype[graphics > 0 ? 1 : 0], lang: V.lang().slice(0, 2).toLowerCase() }, b);
      });
    });
    loading = mine;
    mine.then(noop, function () { if (loading === mine) shut(); }).then(function () { if (kept(TRYING) === m.id) keep(TRYING, null); });
    return mine;
  }
  var able = function () { var md = navigator.mediaDevices; return !!(md && "AudioWorkletNode" in G && G.crypto && G.crypto.subtle && O.studyLab); };
  /** The model chosen in Settings, if it is here and knows the language. */
  function chosen() { var m = model(kept(CHOICE)); return m && have().indexOf(m.id) >= 0 && speaks(m) && able() ? m : undefined; }
  var own = {
    name: "own", off: false,
    state: function () { return !own.off && chosen() ? "ready" : "none"; },
    /** @returns {Promise<void>} */
    get: function () { return Promise.resolve(); },
    warm: function () { var m = chosen(); if (m) load(m).catch(noop); },
    /** @param {Report} report @param {number} pause @param {boolean} [auto] @returns {Turn} */
    start: function (report, pause, auto) {
      var id = ++turns, over = false, heard = false, done = false;
      /** @type {{pcm:Float32Array, rate:number}[]} */ var early = [];
      /** @type {Worker|null} */ var w = null;
      /** @type {(()=>void)|null} */ var off = null;
      if (now) now.close();
      now = { id: id, report: report, close: close };
      var deaf = setTimeout(function () { if (!heard) fail(auto ? "" : "No sound is coming from the microphone."); }, 6000);
      function close() { if (over) return; over = true; clearTimeout(deaf); if (off) off(); off = null; if (now && now.id === id) now = null; rest(); }
      /** @param {string} m */
      function fail(m) { if (over) return; close(); if (w) w.postMessage({ op: "cancel", turn: id }); if (m) report("error", m); report("state", "idle"); }
      mic(function (pcm, rate) {
        heard = true;
        if (over || done) return;
        if (w) w.postMessage({ turn: id, pcm: pcm, rate: rate }, [pcm.buffer]); else early.push({ pcm: pcm, rate: rate });
      }).then(function (f) { if (over || done) f(); else off = f; }, function (e) {
        var name = e && e.name || "";
        fail(auto ? "" : name === "NotFoundError" ? "No microphone was found." : /NotAllowed|Security/.test(name) ? BLOCKED : "The microphone couldn't start: " + (name + " " + (e && e.message || "")).trim().slice(0, 160));
      });
      // Talking can start straight away: what is said before the model is ready is kept.
      var m = chosen();
      (m ? load(m) : Promise.reject(new Error(TOOL.offline))).then(function (x) {
        if (over) return;
        w = x; x.postMessage({ op: "start", turn: id, pause: pause, lang: V.lang().slice(0, 2).toLowerCase() });
        early.forEach(function (s) { x.postMessage({ turn: id, pcm: s.pcm, rate: s.rate }, [s.pcm.buffer]); }); early = [];
        if (done) x.postMessage({ op: "stop", turn: id });
      }, function (e) { fail(e.message); });
      return {
        stop: function () { if (over || done) return; done = true; heard = true; if (off) off(); off = null; if (w) w.postMessage({ op: "stop", turn: id }); },
        cancel: function () { close(); if (w) w.postMessage({ op: "cancel", turn: id }); }
      };
    }
  };

  // ------------------------------------------------------------ which one
  var getting = false;
  function best() { return own.state() === "ready" ? own : apple.state() !== "none" ? apple : null; }
  /** Drops a model from the list when the browser has cleared it away. @returns {Promise<void>} */
  function still() {
    if (!have().length || !G.caches) return Promise.resolve();
    return G.caches.open(BOX).then(function (c) { return c.keys(); }).then(function (l) {
      have().forEach(function (id) { var m = model(id); if (!m || !l.some(function (r) { return m && r.url.indexOf(m.repo + "/") > 0; })) mark(id, false); });
    }).catch(noop);
  }
  var BOX = "transformers-cache";
  /** Apple's own model comes from the system, so it is fetched as soon as a tutor opens. @param {any} e */
  function fetchIt(e) { if (getting) return; getting = true; e.get(noop).catch(noop).finally(function () { getting = false; }); }
  V.fast = {
    state: function () { var e = best(); return e ? e.state() : "none"; },
    name: function () { var e = best(); return e ? e.name : ""; },
    check: function () { return Promise.all([apple.check(), looked, still()]).then(noop); },
    /** From a tap, so that listening can start by itself later on. */
    unlock: function () { if (best() === own) sounds(); },
    warm: function () { V.fast.check().then(function () { var e = best(); if (e) { if (e.state() === "ready") e.warm(); else fetchIt(e); } }); },
    /** another: the browser can listen meanwhile, so Apple's own download doesn't hold up this answer.
     * @param {boolean} another */
    pick: function (another) {
      var e = best();
      // a big model takes a while to load, and Apple's can listen until it is there
      if (e === own && !hot && apple.state() === "ready") { own.warm(); return apple; }
      if (!e || e.state() === "ready" || !another) return e;
      fetchIt(e);
      return null;
    },
    // For Settings, and the same in js/natural_voice.js.
    apple: function () { return apple.state() !== "none"; },
    /** Whether this is the Mac app. */
    desk: function () { return !!link && !navigator.maxTouchPoints; },
    /** Whether models can be installed here at all. */
    can: able,
    models: function () {
      return MODELS.map(function (m) {
        return { id: m.id, title: m.title, note: m.bare && graphics < 0 ? "Parakeet. Very accurate, but on this device the words come a few seconds late. English and 24 other European languages." : m.note, mb: m.mb[graphics > 0 ? 1 : 0], have: have().indexOf(m.id) >= 0,
          why: m.gpu && graphics < 0 ? "Needs a newer browser or graphics processor." : speaks(m) ? "" : m.langs ? "Doesn’t write your language." : "Writes English only, and your language isn’t English." };
      });
    },
    /** The model in use, or "" for what's built in. */
    chosen: function () { var m = chosen(); return m ? m.id : ""; },
    /** The choice belongs to the device. @param {string} id */
    choose: function (id) {
      // one that was just installed is loaded already
      var keeps = inside === id && !own.off;
      own.off = false; keep(CHOICE, id || null);
      if (!now) { if (!keeps) shut(); V.fast.warm(); }
    },
    /** @param {string} id @param {(t:string)=>void} say @returns {Promise<void>} */
    install: function (id, say) {
      var m = model(id); if (!m || !able()) return Promise.reject(new Error("This browser can't run speech models."));
      told = say;
      try { navigator.storage.persist().catch(noop); } catch (_) {}
      return load(m).then(function () { V.fast.choose(id); }).finally(function () { told = noop; });
    },
    /** @param {string} id @returns {Promise<void>} */
    remove: function (id) {
      var m = model(id); mark(id, false);
      if (kept(CHOICE) === id) keep(CHOICE, null);
      if (inside === id) shut();
      return G.caches && m ? G.caches.open(BOX).then(function (c) {
        return c.keys().then(function (l) { return Promise.all(l.filter(function (r) { return m && r.url.indexOf(m.repo + "/") > 0; }).map(function (r) { return c.delete(r); })); });
      }).then(noop, noop) : Promise.resolve();
    },
    /** The installed model to write out a recording with. Medium is as accurate as the biggest and
     * far quicker. @param {string} lang @param {boolean} gpu
     * @returns {{repo:string, revision:string, dtype:any, any:boolean, bare:boolean, bytes:number}|null} */
    best: function (lang, gpu) {
      var l = MODELS.filter(function (m) { return (m.bare || m.gpu && gpu && graphics >= 0) && have().indexOf(m.id) >= 0 && knows(m, lang); });
      var m = l.filter(function (m) { return m.bare; })[0] || l.pop();
      return m ? { repo: m.repo, revision: m.revision, dtype: m.dtype && m.dtype[graphics > 0 ? 1 : 0], any: !!m.any, bare: !!m.bare, bytes: m.mb[0] * 1e6 } : null;
    }
  };
  // The page was closed by the device while a big model was loading.
  var died = kept(TRYING);
  if (died) { keep(TRYING, null); if (kept(CHOICE) === died) keep(CHOICE, null); sorry(); }
  function sorry() {
    if (O.win && O.win.OSRTabs) O.toast("That speech model needs more memory than this device has. Choose a smaller one in Settings."); else setTimeout(sorry, 500);
  }
  G.addEventListener("pagehide", function () { keep(TRYING, null); });
  apple.check();
})(window);

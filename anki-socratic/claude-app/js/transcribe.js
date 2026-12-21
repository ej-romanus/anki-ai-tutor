/* Recordings to text (lectures, voice memos), on this device: Whisper runs in
   a worker, so nothing is uploaded and no AI account is needed. The runner and
   the speech model download the first time (about 95 MB, or 230 MB with a
   graphics processor); the browser keeps them.
   The runner is code, so its files are pinned by version and SHA-256. The
   model is data, never run as code.
     OSR.studyLab.transcribe(file, onStatus) -> { done: Promise<string>, stop() } */
(function (G) {
  "use strict";
  var O = G.OSR, S = O.studyLab;
  var RATE = 16000, WINDOW = 29, MAX_MIN = 180;
  var CDN = "https://cdn.jsdelivr.net/npm/", ORT = CDN + "onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded";
  var LIB = [CDN + "@huggingface/transformers@4.3.2/dist/transformers.min.js", "8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb"];
  var CPU = { mjs: [ORT + ".mjs", "c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f"],
    wasm: [ORT + ".wasm", "06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3"] };
  var GPU = { mjs: [ORT + ".asyncify.mjs", "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611"],
    wasm: [ORT + ".asyncify.wasm", "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082"] };
  var MODEL = "onnx-community/whisper-base";
  var NO_NET = "Couldn't download the speech model. The first recording needs the internet.";

  S.isRecording = function (/** @type {any} */ file) {
    return /^(audio|video)\//.test(file.type || "") || /\.(mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac|webm|mp4|mov)$/i.test(file.name || "");
  };

  /** A file of the runner, refused unless it is exactly the pinned one.
   * @param {string[]} f @param {AbortSignal} signal @returns {Promise<ArrayBuffer>} */
  function pinned(f, signal) {
    return fetch(f[0], { signal: signal, credentials: "omit", referrerPolicy: "no-referrer" }).then(function (r) {
      if (!r.ok) throw new Error(NO_NET);
      return r.arrayBuffer();
    }, function (e) { throw e && e.name === "AbortError" ? e : new Error(NO_NET); }).then(function (buf) {
      return crypto.subtle.digest("SHA-256", buf).then(function (h) {
        var hex = Array.from(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
        if (hex !== f[1]) throw new Error("The speech tool's download didn't match the expected file, so it wasn't run.");
        return buf;
      });
    });
  }

  /** Any audio or video file as mono samples at Whisper's rate. @param {any} file @returns {Promise<Float32Array>} */
  function samples(file) {
    return file.arrayBuffer().then(function (/** @type {ArrayBuffer} */ buf) {
      return new OfflineAudioContext(1, 1, RATE).decodeAudioData(buf);
    }).then(function (/** @type {AudioBuffer} */ a) {
      if (a.duration > MAX_MIN * 60) throw new Error("That recording is over 3 hours. Split it and add the parts.");
      var out = a.getChannelData(0), n = a.numberOfChannels;
      if (n > 1) {
        out = new Float32Array(a.length);
        for (var c = 0; c < n; c++) { var d = a.getChannelData(c); for (var i = 0; i < d.length; i++) out[i] += d[i] / n; }
      }
      return out;
    }, function (/** @type {any} */ e) { throw new Error(e && /over 3 hours/.test(e.message) ? e.message : "This device can't open that recording. Try MP3, M4A or WAV."); });
  }

  /** Cuts a recording into pieces Whisper can take, each ending in the quietest
   * fifth of a second near its limit. Silent pieces are left out: Whisper makes
   * words up for them.
   * @param {Float32Array} pcm @returns {{from:number, to:number}[]} */
  S.speechPieces = function (pcm) {
    /** @type {{from:number, to:number}[]} */ var out = []; var step = RATE / 5, at = 0;
    function loud(/** @type {number} */ a, /** @type {number} */ b) { var s = 0; for (var i = a; i < b; i++) s += pcm[i] * pcm[i]; return Math.sqrt(s / Math.max(1, b - a)); }
    while (at < pcm.length) {
      var end = Math.min(pcm.length, at + WINDOW * RATE), peak = 0, x;
      if (end < pcm.length) {
        var cut = end, low = Infinity;
        for (x = end - 8 * RATE; x + step <= end; x += step) { var l = loud(x, x + step); if (l < low) { low = l; cut = x + step / 2; } }
        end = cut;
      }
      for (x = at; x < end; x += step) peak = Math.max(peak, loud(x, Math.min(end, x + step)));
      if (peak > 0.004 && end - at > RATE / 4) out.push({ from: at, to: end });
      at = end;
    }
    return out;
  };

  /** Joins the pieces into paragraphs: Reading shows one at a time. @param {string[]} texts */
  S.speechText = function (texts) {
    var cur = ""; /** @type {string[]} */ var paras = [];
    texts.join(" ").replace(/\[[A-Z_ ]+\]|\([a-z ]+ (?:music|noise)\)/g, " ").replace(/\s+/g, " ").trim().split(/(?<=[.!?。？！]["')\]]?)\s+/).forEach(function (s) {
      cur = cur ? cur + " " + s : s;
      if (cur.length >= 500) { paras.push(cur); cur = ""; }
    });
    if (cur) paras.push(cur);
    return paras.join("\n\n");
  };

  // Runs in the worker, as text. It gets the checked files, then one piece at a time.
  function workerMain() {
    /** @type {any} */
    var W = self;
    /** @type {any} */
    var asr = null;
    var lang = "en";
    /** @param {BlobPart} b @param {string} t */
    function url(b, t) { return URL.createObjectURL(new Blob([b], { type: t })); }
    W.onmessage = async function (/** @type {any} */ e) {
      var m = e.data;
      try {
        if (m.lib) {
          lang = m.lang;
          var tf = await import(url(m.lib, "text/javascript")), wasm = tf.env.backends.onnx.wasm;
          tf.env.useWasmCache = false; tf.env.allowLocalModels = false;
          wasm.wasmPaths = { mjs: url(m.mjs, "text/javascript"), wasm: url(m.wasm, "application/wasm") };
          if (!W.crossOriginIsolated) wasm.numThreads = 1;
          /** @type {Record<string, number[]>} */ var got = {};
          asr = await tf.pipeline("automatic-speech-recognition", m.model, {
            device: m.gpu ? "webgpu" : "wasm",
            dtype: m.gpu ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
            progress_callback: function (/** @type {any} */ p) {
              if (p.status !== "progress" || !p.total) return;
              got[p.file] = [p.loaded, p.total];
              var a = 0, b = 0; for (var k in got) { a += got[k][0]; b += got[k][1]; }
              if (b > 5e6) W.postMessage({ load: a / b });
            }
          });
          W.postMessage({ ready: 1 });
        } else {
          var r = await asr(m.pcm, { language: lang, task: "transcribe" });
          W.postMessage({ text: String(r.text || "").trim() });
        }
      } catch (err) { W.postMessage({ error: String(err && /** @type {any} */ (err).message || err) }); }
    };
  }

  S.speechLanguage = function () {
    var s = O.settings ? O.settings() : {};
    return String(s.voiceLang || s.readLang || navigator.language || "en").slice(0, 2).toLowerCase();
  };

  S.transcribe = function (/** @type {any} */ file, /** @type {(text:string)=>void} */ onStatus) {
    var stop = new AbortController(), say = onStatus || function () {};
    /** @type {Worker|null} */ var worker = null;
    function stopped() { return Object.assign(new Error("Stopped."), { name: "AbortError" }); }
    /** One worker, ready to take pieces. @param {boolean} gpu @returns {Promise<(pcm:Float32Array)=>Promise<string>>} */
    function start(gpu) {
      var rt = gpu ? GPU : CPU;
      say("Getting the speech model (first time only)…");
      return Promise.all([LIB, rt.mjs, rt.wasm].map(function (f) { return pinned(f, stop.signal); })).then(function (b) {
        var w = worker = new Worker(URL.createObjectURL(new Blob(["(" + workerMain + ")()"], { type: "text/javascript" })), { type: "module" });
        /** @param {any} msg @param {Transferable[]} move @param {string} key @returns {Promise<any>} */
        function ask(msg, move, key) {
          return new Promise(function (res, rej) {
            stop.signal.addEventListener("abort", function () { rej(stopped()); }, { once: true });
            w.onerror = function () { rej(new Error("The speech tool couldn't start in this browser.")); };
            w.onmessage = function (e) {
              if (e.data.error) rej(new Error(/fetch|network|load failed/i.test(e.data.error) ? NO_NET : "The speech tool failed: " + e.data.error.slice(0, 160)));
              else if (e.data.load != null) say("Getting the speech model (first time only)… " + Math.round(e.data.load * 100) + "%");
              else if (key in e.data) res(e.data[key]);
            };
            w.postMessage(msg, move);
          });
        }
        return ask({ lib: b[0], mjs: b[1], wasm: b[2], gpu: gpu, model: MODEL, lang: S.speechLanguage() }, b, "ready").then(function () {
          return function (/** @type {Float32Array} */ pcm) { return ask({ pcm: pcm }, [pcm.buffer], "text"); };
        });
      });
    }
    function close() { if (worker) worker.terminate(); worker = null; }
    async function run() {
      say("Opening " + file.name + "…");
      var pcm = await samples(file), parts = S.speechPieces(pcm);
      if (!parts.length) throw new Error("No speech found in that recording.");
      if (stop.signal.aborted) throw stopped();
      /** @type {any} */ var nav = navigator;
      var gpu = !!(nav.gpu && await nav.gpu.requestAdapter().catch(function () { return null; }));
      /** @type {string[]} */ var texts = [];
      var hear = await start(gpu).catch(function (e) { if (!gpu || e.name === "AbortError") throw e; close(); gpu = false; return start(false); });
      for (var i = 0; i < parts.length; i++) {
        say("Writing out the recording… " + Math.round(i / parts.length * 100) + "%");
        try { texts.push(await hear(pcm.slice(parts[i].from, parts[i].to))); }
        catch (e) {
          // a graphics processor can run out of memory: carry on without it
          if (!gpu || /** @type {any} */ (e).name === "AbortError") throw e;
          close(); gpu = false; hear = await start(false); i--;
        }
      }
      var text = S.speechText(texts);
      if (!text) throw new Error("No speech found in that recording.");
      return text;
    }
    return { done: run().catch(function (e) { throw stop.signal.aborted ? stopped() : e; }).finally(close), stop: function () { stop.abort(); close(); } };
  };

  /** Shows progress and a Stop button in box while a recording is written out. @param {any} file @param {any} box */
  S.transcribeInto = function (file, box) {
    var D = box ? box.ownerDocument : document, line = D.createElement("span"), btn = D.createElement("button");
    var job = S.transcribe(file, function (/** @type {string} */ t) { line.textContent = t + " "; });
    line.setAttribute("role", "status");
    btn.type = "button"; btn.className = "osr-link"; btn.textContent = "Stop"; btn.onclick = job.stop;
    if (box) box.replaceChildren(line, btn);
    return job.done;
  };
})(window);

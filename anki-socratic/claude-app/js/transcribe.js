/* Recordings to text (lectures, voice memos), on this device: Whisper runs in
   a worker, so nothing is uploaded and no AI account is needed. The runner and
   the speech model download the first time (about 95 MB, or 230 MB with a
   graphics processor); the browser keeps them. A bigger model installed in
   Settings (js/speech.js) is used instead.
   The runner's files are checked in js/on_device.js. The model is data, never
   run as code.
     OSR.studyLab.transcribe(file, onStatus) -> { done: Promise<string>, stop() } */
(function (G) {
  "use strict";
  var O = G.OSR, S = O.studyLab;
  var RATE = 16000, WINDOW = 29, MAX_MIN = 180;
  var MODEL = "onnx-community/whisper-base";
  var NO_NET = "Couldn't download the speech model. The first recording needs the internet.", TOOL = { name: "speech tool", offline: NO_NET };

  S.isRecording = function (/** @type {any} */ file) {
    return /^(audio|video)\//.test(file.type || "") || /\.(mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac|webm|mp4|mov)$/i.test(file.name || "");
  };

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
    var lang = "en", english = false;
    /** @param {BlobPart} b @param {string} t */
    function url(b, t) { return URL.createObjectURL(new Blob([b], { type: t })); }
    W.onmessage = async function (/** @type {any} */ e) {
      var m = e.data;
      try {
        if (m.lib) {
          lang = m.lang; english = m.english;
          if (m.bare) {
            asr = await /** @type {any} */ (self).parakeet(m, function (/** @type {number} */ p) { W.postMessage({ load: p }); });
            W.postMessage({ ready: 1 });
            return;
          }
          var tf = await import(url(m.lib, "text/javascript")), wasm = tf.env.backends.onnx.wasm;
          tf.env.useWasmCache = false; tf.env.allowLocalModels = false; /** @type {any} */ (self).keepModels(tf);
          wasm.wasmPaths = { mjs: url(m.mjs, "text/javascript"), wasm: url(m.wasm, "application/wasm") };
          if (!W.crossOriginIsolated) wasm.numThreads = 1;
          /** @type {Record<string, number[]>} */ var got = {};
          asr = await tf.pipeline("automatic-speech-recognition", m.model, {
            revision: m.revision || "main", device: m.gpu ? "webgpu" : "wasm",
            dtype: m.dtype || (m.gpu ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8"),
            progress_callback: function (/** @type {any} */ p) {
              if (p.status !== "progress" || !p.total) return;
              got[p.file] = [p.loaded, p.total];
              var a = 0, b = 0; for (var k in got) { a += got[k][0]; b += got[k][1]; }
              if (b > 5e6) W.postMessage({ load: a / b });
            }
          });
          W.postMessage({ ready: 1 });
        } else {
          var r = await asr(m.pcm, english ? {} : { language: lang, task: "transcribe" });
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
      say("Getting the speech model (first time only)…");
      var code = S.speechLanguage(), fast = O.voice && O.voice.fast, big = fast ? fast.best(code, gpu) : null;
      return S.onDevice.files(gpu, TOOL, stop.signal, !!big && big.bare).then(function (/** @type {ArrayBuffer[]} */ b) {
        var w = worker = S.onDevice.worker(workerMain);
        /** @param {any} msg @param {Transferable[]} move @param {string} key @returns {Promise<any>} */
        function ask(msg, move, key) {
          return new Promise(function (res, rej) {
            stop.signal.addEventListener("abort", function () { rej(stopped()); }, { once: true });
            w.onerror = function () { rej(new Error("The speech tool couldn't start in this browser.")); };
            w.onmessage = function (/** @type {any} */ e) {
              if (e.data.error) rej(new Error(/fetch|network|load failed/i.test(e.data.error) ? NO_NET : "The speech tool failed: " + e.data.error.slice(0, 160)));
              else if (e.data.load != null) say("Getting the speech model (first time only)… " + Math.round(e.data.load * 100) + "%");
              else if (key in e.data) res(e.data[key]);
            };
            w.postMessage(msg, move);
          });
        }
        return ask({ lib: b[0], mjs: b[1], wasm: b[2], gpu: gpu, model: big ? big.repo : MODEL, revision: big && big.revision, dtype: big && big.dtype, bare: !!big && big.bare, bytes: big && big.bytes, english: !!big && !big.any, lang: code }, b, "ready").then(function () {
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

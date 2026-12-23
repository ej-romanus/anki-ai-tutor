/* Whether an answer means what the card says, judged on this device by a small
   language model in a worker. The tutor without AI uses it beside its word check
   (js/offline_tutor.js). It is off until the student turns it on, because it
   downloads about 110 MB the first time; the choice belongs to the device.
     OSR.studyLab.meaning.on() / turn(on)
     .prepare(onStatus) -> Promise   downloads it and gets it ready
     .judge(card, said) -> Promise<{same, sameLow, clash} | null>   null: can't tell in time */
(function (G) {
  "use strict";
  var S = G.OSR.studyLab, KEY = "osr.tutorMeaning", IDLE = 5 * 60000, WAIT = 20000;
  var MODEL = "Xenova/nli-deberta-v3-xsmall", REVISION = "2a4f614a701367a02d51389039afc998faeda637";
  var TOOL = { name: "answer checker", offline: "Couldn't download the answer checker. The first time needs the internet." };
  /** @type {Worker|null} */ var worker = null;
  /** @type {Promise<void>|null} */ var ready = null;
  /** @type {Record<number, {res:(v:any)=>void, rej:(e:Error)=>void}>} */ var asked = {};
  var next = 1, idle = 0;
  /** @type {(text:string)=>void} */ var say = function () {};

  // Runs in the worker, as text.
  function workerMain() {
    /** @type {any} */ var W = self;
    /** @type {any} */ var tok = null;
    /** @type {any} */ var net = null;
    /** @type {string[]} */ var names = [];
    /** @param {BlobPart} b @param {string} t */
    function url(b, t) { return URL.createObjectURL(new Blob([b], { type: t })); }
    /** How far b follows from a, and how far it clashes with it. @param {string} a @param {string} b */
    async function follows(a, b) {
      var out = await net(tok(a, { text_pair: b, truncation: true })), x = Array.from(out.logits.data, Number), top = Math.max.apply(null, x), sum = 0;
      /** @type {Record<string, number>} */ var p = {};
      x.forEach(function (v) { sum += Math.exp(v - top); });
      x.forEach(function (v, i) { p[names[i]] = Math.exp(v - top) / sum; });
      return p;
    }
    W.onmessage = async function (/** @type {any} */ e) {
      var m = e.data;
      try {
        if (m.lib) {
          var tf = await import(url(m.lib, "text/javascript")), wasm = tf.env.backends.onnx.wasm;
          tf.env.useWasmCache = false; tf.env.allowLocalModels = false;
          wasm.wasmPaths = { mjs: url(m.mjs, "text/javascript"), wasm: url(m.wasm, "application/wasm") };
          if (!W.crossOriginIsolated) wasm.numThreads = 1;
          var opt = { revision: m.revision, device: "wasm", dtype: "q8", progress_callback: function (/** @type {any} */ p) {
            if (p.status === "progress" && p.total > 5e6) W.postMessage({ load: p.loaded / p.total });
          } };
          tok = await tf.AutoTokenizer.from_pretrained(m.model, { revision: m.revision });
          net = await tf.AutoModelForSequenceClassification.from_pretrained(m.model, opt);
          for (var i in net.config.id2label) names[+i] = String(net.config.id2label[i]).toLowerCase();
          W.postMessage({ id: m.id, ok: 1 });
        } else {
          var a = await follows(m.card, m.said), b = await follows(m.said, m.card);
          W.postMessage({ id: m.id, ok: { same: Math.max(a.entailment, b.entailment), sameLow: Math.min(a.entailment, b.entailment), clash: Math.max(a.contradiction, b.contradiction) } });
        }
      } catch (err) { W.postMessage({ id: m.id, error: String(err && /** @type {any} */ (err).message || err) }); }
    };
  }

  function close() {
    clearTimeout(idle);
    if (worker) worker.terminate();
    worker = null; ready = null;
    var open = asked; asked = {};
    Object.keys(open).forEach(function (k) { open[+k].rej(new Error("Stopped.")); });
  }
  /** @param {any} msg @param {Transferable[]} [move] @returns {Promise<any>} */
  function ask(msg, move) {
    return new Promise(function (res, rej) {
      if (!worker) return rej(new Error("Stopped."));
      msg.id = next++; asked[msg.id] = { res: res, rej: rej };
      worker.postMessage(msg, move || []);
    });
  }
  function start() {
    say("Getting the answer checker (first time only)…");
    return S.onDevice.files(false, TOOL, new AbortController().signal).then(function (/** @type {ArrayBuffer[]} */ b) {
      var w = worker = new Worker(URL.createObjectURL(new Blob(["(" + workerMain + ")()"], { type: "text/javascript" })), { type: "module" });
      w.onerror = function () { var open = asked; close(); Object.keys(open).forEach(function (k) { open[+k].rej(new Error("The answer checker couldn't start in this browser.")); }); };
      w.onmessage = function (e) {
        var d = e.data, a = asked[d.id];
        if (d.load != null) return say("Getting the answer checker (first time only)… " + Math.round(d.load * 100) + "%");
        if (!a) return;
        delete asked[d.id];
        if (d.error) a.rej(new Error(/fetch|network|load failed/i.test(d.error) ? TOOL.offline : "The answer checker failed: " + d.error.slice(0, 160))); else a.res(d.ok);
      };
      return ask({ lib: b[0], mjs: b[1], wasm: b[2], model: MODEL, revision: REVISION }, b);
    });
  }
  /** @type {any} */
  var M = S.meaning = {
    on: function () { try { return localStorage.getItem(KEY) === "1"; } catch (_) { return false; } },
    turn: function (/** @type {boolean} */ on) {
      try { if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch (_) { return false; }
      if (!on) close();
      return true;
    },
    prepare: function (/** @type {((text:string)=>void)|undefined} */ onStatus) {
      if (onStatus) say = onStatus;
      return ready || (ready = start().catch(function (/** @type {Error} */ e) { close(); throw e; }));
    },
    judge: function (/** @type {string} */ card, /** @type {string} */ said) {
      clearTimeout(idle); idle = setTimeout(close, IDLE);  // it holds memory a phone would like back
      var late = new Promise(function (res) { setTimeout(res, WAIT, null); });
      return Promise.race([M.prepare().then(function () { return ask({ card: card, said: said }); }), late]).catch(function () { return null; });
    },
    close: close
  };
})(window);

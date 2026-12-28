/* The runner that small AI models use on this device (js/transcribe.js, js/meaning.js, js/speech.js).
   It is code, so its files are pinned by version and SHA-256 and checked every
   time. They are kept, so a model works offline after its first use.
     OSR.studyLab.onDevice.files(gpu, tool, signal, bare) -> Promise<[lib, mjs, wasm]>
                               bare: only the runner, without transformers.js, for parakeet
     .pinned([url, sha256], tool, signal) -> Promise<ArrayBuffer>   any other file, the same way
     .worker(main) -> Worker   runs main in a worker, where keepModels(tf) makes what
                               transformers.js downloads stay on the device, and
                               parakeet(m, report) opens that speech model */
(function (G) {
  "use strict";
  var S = G.OSR.studyLab;
  var CDN = "https://cdn.jsdelivr.net/npm/", ORT = CDN + "onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded";
  var LIB = [CDN + "@huggingface/transformers@4.3.2/dist/transformers.min.js", "8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb"];
  var CPU = [LIB, [ORT + ".mjs", "c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f"],
    [ORT + ".wasm", "06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3"]];
  var GPU = [LIB, [ORT + ".asyncify.mjs", "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611"],
    [ORT + ".asyncify.wasm", "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082"]];

  var BARE = CDN + "onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort.";
  var BARE_CPU = [BARE + "wasm.min.mjs", "1617c813ada08592706d29a9963ab6258864dce4299bd402d2196bd648b63bfe"], BARE_GPU = [BARE + "webgpu.min.mjs", "5dd65363be87d182ce0617665489cab4b78359cea9f04d813b2a423c9be651a1"];

  /** @param {ArrayBuffer} buf @returns {Promise<string>} */
  function sha(buf) {
    return crypto.subtle.digest("SHA-256", buf).then(function (h) {
      return Array.from(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    });
  }
  /** The kept copies, where the browser has a place for them. @returns {Promise<Cache|null>} */
  function kept() { return G.caches ? G.caches.open("osr-model-runner").catch(function () { return null; }) : Promise.resolve(null); }
  /** One file, refused unless it is exactly the pinned one.
   * @param {string[]} f @param {{name:string, offline:string}} tool @param {AbortSignal} signal @returns {Promise<ArrayBuffer>} */
  async function pinned(f, tool, signal) {
    var box = await kept(), old = box && await box.match(f[0]).catch(function () { return undefined; });
    if (old) { var have = await old.arrayBuffer(); if (await sha(have) === f[1]) return have; }
    var r = await fetch(f[0], { signal: signal, credentials: "omit", referrerPolicy: "no-referrer" }).catch(function (e) { throw e && e.name === "AbortError" ? e : new Error(tool.offline); });
    if (!r.ok) throw new Error(tool.offline);
    var buf = await r.arrayBuffer();
    if (await sha(buf) !== f[1]) throw new Error("The " + tool.name + "'s download didn't match the expected file, so it wasn't run.");
    if (box) await box.put(f[0], new Response(buf.slice(0))).catch(function () {});
    return buf;
  }
  // In the worker, as text. Safari forgets what a worker keeps for itself once
  // the worker ends, and a model would download again every time, so the page
  // keeps the files instead.
  function keeper() {
    return {
      match: function (/** @type {string} */ url) { return self.caches ? caches.open("transformers-cache").then(function (c) { return c.match(url); }).catch(function () { return undefined; }) : Promise.resolve(undefined); },
      put: async function (/** @type {string} */ url, /** @type {Response} */ response) {
        var headers = Array.from(response.headers), body = await response.blob(), line = new MessageChannel();
        await new Promise(function (done) { line.port1.onmessage = done; self.postMessage({ keep: url, body: body, headers: headers }, { transfer: [line.port2] }); });
      }
    };
  }
  function keepModels(/** @type {any} */ tf) { tf.env.useCustomCache = true; tf.env.customCache = keeper(); }
  /** What Parakeet hears: 16 kHz sound as the loudness of 128 bands of pitch, 100 times
   * a second, each band evened out over the recording. As NVIDIA's NeMo does it.
   * @param {Float32Array} pcm @returns {{data:Float32Array, bands:number, count:number}} */
  function loudness(pcm) {
    var N = 512, HOP = 160, WIN = 400, BANDS = 128, BINS = N / 2 + 1, count = Math.floor(pcm.length / HOP), out = new Float32Array(BANDS * count);
    /** @param {number} f */ function mel(f) { return f < 1000 ? f * 3 / 200 : 15 + Math.log(f / 1000) * 27 / Math.log(6.4); }
    /** @param {number} m */ function hz(m) { return m < 15 ? m * 200 / 3 : 1000 * Math.exp((m - 15) * Math.log(6.4) / 27); }
    /** @type {Float64Array[]} */ var filters = [];
    for (var b = 0; b < BANDS; b++) {
      var low = hz(mel(8000) * b / (BANDS + 1)), mid = hz(mel(8000) * (b + 1) / (BANDS + 1)), high = hz(mel(8000) * (b + 2) / (BANDS + 1)), row = new Float64Array(BINS);
      for (var k = 0; k < BINS; k++) { var f = k * 16000 / N; row[k] = Math.max(0, Math.min((f - low) / (mid - low), (high - f) / (high - mid))) * 2 / (high - low); }
      filters.push(row);
    }
    var re = new Float64Array(N), im = new Float64Array(N), power = new Float64Array(BINS);
    for (var t = 0; t < count; t++) {
      // one frame, with the high sounds lifted, in the order the transform wants
      for (var i = 0, j = 0; i < N; i++) {
        var w = i - (N - WIN) / 2, at = t * HOP - N / 2 + i;
        re[j] = w < 0 || w >= WIN || at < 0 || at >= pcm.length ? 0 : (pcm[at] - (at ? 0.97 * pcm[at - 1] : 0)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * w / (WIN - 1)));
        im[j] = 0;
        for (var bit = N >> 1; j & bit; bit >>= 1) j ^= bit;
        j |= bit;
      }
      for (var half = 1; half < N; half *= 2) for (var g = 0; g < half; g++) {
        var c = Math.cos(Math.PI * g / half), s = -Math.sin(Math.PI * g / half);
        for (var a = g; a < N; a += half * 2) {
          var z = a + half, x = re[z] * c - im[z] * s, y = re[z] * s + im[z] * c;
          re[z] = re[a] - x; im[z] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
      for (k = 0; k < BINS; k++) power[k] = re[k] * re[k] + im[k] * im[k];
      for (b = 0; b < BANDS; b++) { var sum = 0, r = filters[b]; for (k = 0; k < BINS; k++) sum += r[k] * power[k]; out[b * count + t] = Math.log(sum + Math.pow(2, -24)); }
    }
    for (b = 0; b < BANDS; b++) {
      var line = out.subarray(b * count, (b + 1) * count), mean = 0, spread = 0;
      for (t = 0; t < count; t++) mean += line[t] / count;
      for (t = 0; t < count; t++) spread += (line[t] - mean) * (line[t] - mean);
      spread = Math.sqrt(spread / Math.max(1, count - 1)) + 1e-5;
      for (t = 0; t < count; t++) line[t] = (line[t] - mean) / spread;
    }
    return { data: out, bands: BANDS, count: count };
  }
  // Parakeet TDT, in the worker, as text. transformers.js can't run it, so this
  // does: loudness, from that a frame for every 80 ms, and then word
  // pieces, where each step also says how many frames to go on by.
  /** @param {{lib:ArrayBuffer, mjs:ArrayBuffer, wasm:ArrayBuffer, model:string, revision:string, gpu:boolean, bytes:number}} m @param {(part:number)=>void} report
   * @returns {Promise<(pcm:Float32Array)=>Promise<{text:string}>>} */
  async function parakeet(m, report) {
    /** @param {BlobPart} b @param {string} type */
    function url(b, type) { return URL.createObjectURL(new Blob([b], { type: type })); }
    /** @type {any} */ var ort = await import(url(m.lib, "text/javascript"));
    var box = keeper(), at = "https://huggingface.co/" + m.model + "/resolve/" + m.revision + "/", got = 0;
    ort.env.wasm.wasmPaths = { mjs: url(m.mjs, "text/javascript"), wasm: url(m.wasm, "application/wasm") };
    if (!self.crossOriginIsolated) ort.env.wasm.numThreads = 1;
    /** @param {string} name @returns {Promise<Uint8Array>} */
    async function file(name) {
      var old = await box.match(at + name);
      if (old) return new Uint8Array(await old.arrayBuffer());
      var r = await fetch(at + name, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok || !r.body) throw new Error("fetch failed: " + r.status);
      /** @type {BlobPart[]} */ var parts = []; var from = r.body.getReader();
      for (var x = await from.read(); !x.done; x = await from.read()) { parts.push(x.value); got += x.value.length; report(Math.min(1, got / m.bytes)); }
      var all = new Blob(parts); parts = [];
      await box.put(at + name, new Response(all));
      return new Uint8Array(await all.arrayBuffer());
    }
    /** @param {string} name @param {boolean} [gpu] */
    async function open(name, gpu) {
      var bytes = await file(name);
      return ort.InferenceSession.create(bytes, { executionProviders: [gpu ? "webgpu" : "wasm"] }).catch(function (/** @type {any} */ e) { throw new Error(name.split("/").pop() + ": " + (e && e.message || e)); });
    }
    /** @type {string[]} */ var words = [];
    new TextDecoder().decode(await file("vocab.txt")).split("\n").forEach(function (l) { var k = l.lastIndexOf(" "); if (k > 0) words[+l.slice(k + 1)] = l.slice(0, k); });
    var next = await open("int8/decoder_joint-model.int8.onnx"), blank = words.length - 1, big = "w4a8/encoder-model.w4a8.onnx";
    var listen = await open(big, m.gpu).catch(function (e) {
      if (!m.gpu) throw e;
      console.warn("Parakeet runs without the graphics processor: " + e);
      return open(big);
    });
    /** @param {string} type @param {any} data @param {number[]} dims */
    function T(type, data, dims) { return new ort.Tensor(type, data, dims); }
    /** @param {Float32Array} l @param {number} a @param {number} b */
    function top(l, a, b) { for (var i = a + 1; i < b; i++) if (l[i] > l[a]) a = i; return a; }
    return async function (pcm) {
      var f = loudness(pcm);
      var e = await listen.run({ audio_signal: T("float32", f.data, [1, f.bands, f.count]), length: T("int64", BigInt64Array.of(BigInt(f.count)), [1]) });
      var size = e.outputs.dims[1], wide = e.outputs.dims[2], frames = Number(e.encoded_lengths.data[0]), sound = e.outputs.data;
      var one = T("int32", Int32Array.of(1), [1]), a = T("float32", new Float32Array(1280), [2, 1, 640]), b = a, last = blank, same = 0, text = "";
      for (var t = 0; t < frames;) {
        var frame = new Float32Array(size);
        for (var i = 0; i < size; i++) frame[i] = sound[i * wide + t];
        var r = await next.run({ encoder_outputs: T("float32", frame, [1, size, 1]), targets: T("int32", Int32Array.of(last), [1, 1]), target_length: one, input_states_1: a, input_states_2: b });
        var l = r.outputs.data, w = top(l, 0, words.length), go = top(l, words.length, l.length) - words.length;
        if (w !== blank) { if (words[w][0] !== "<") text += words[w]; last = w; a = r.output_states_1; b = r.output_states_2; same++; }
        if (!go && (w === blank || same > 9)) go = 1;
        if (go) same = 0;
        t += go;
      }
      return { text: text.replace(/\u2581/g, " ").trim() };
    };
  }
  /** @param {() => void} main @returns {Worker} */
  function worker(main) {
    var w = new Worker(URL.createObjectURL(new Blob([keeper + "\n" + loudness + "\nself.keepModels = " + keepModels + ";\nself.parakeet = " + parakeet + ";\n(" + main + ")()"], { type: "text/javascript" })), { type: "module" });
    w.addEventListener("message", async function (e) {
      if (!e.data || !e.data.keep) return;
      try { await (await G.caches.open("transformers-cache")).put(e.data.keep, new Response(e.data.body, { headers: e.data.headers })); } catch (_) {}  // no room: it is fetched again next time
      e.ports[0].postMessage(1);
    });
    return w;
  }
  S.onDevice = {
    worker: worker,
    pinned: pinned,
    files: function (/** @type {boolean} */ gpu, /** @type {{name:string, offline:string}} */ tool, /** @type {AbortSignal} */ signal, /** @type {boolean} */ bare) {
      return Promise.all((bare ? [gpu ? BARE_GPU : BARE_CPU] : [LIB]).concat((gpu ? GPU : CPU).slice(1)).map(function (f) { return pinned(f, tool, signal); }));
    }
  };
})(window);

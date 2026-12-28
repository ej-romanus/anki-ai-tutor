/* The runner that small AI models use on this device (js/transcribe.js, js/meaning.js, js/speech.js).
   It is code, so its files are pinned by version and SHA-256 and checked every
   time. They are kept, so a model works offline after its first use.
     OSR.studyLab.onDevice.files(gpu, tool, signal) -> Promise<[lib, mjs, wasm]>
     .pinned([url, sha256], tool, signal) -> Promise<ArrayBuffer>   any other file, the same way
     .worker(main) -> Worker   runs main in a worker, where keepModels(tf) makes what
                               transformers.js downloads stay on the device */
(function (G) {
  "use strict";
  var S = G.OSR.studyLab;
  var CDN = "https://cdn.jsdelivr.net/npm/", ORT = CDN + "onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded";
  var LIB = [CDN + "@huggingface/transformers@4.3.2/dist/transformers.min.js", "8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb"];
  var CPU = [LIB, [ORT + ".mjs", "c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f"],
    [ORT + ".wasm", "06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3"]];
  var GPU = [LIB, [ORT + ".asyncify.mjs", "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611"],
    [ORT + ".asyncify.wasm", "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082"]];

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
  function keepModels(/** @type {any} */ tf) {
    tf.env.useCustomCache = true;
    tf.env.customCache = {
      match: function (/** @type {string} */ url) { return self.caches ? caches.open("transformers-cache").then(function (c) { return c.match(url); }).catch(function () { return undefined; }) : Promise.resolve(undefined); },
      put: async function (/** @type {string} */ url, /** @type {Response} */ response) {
        var headers = Array.from(response.headers), body = await response.blob(), line = new MessageChannel();
        await new Promise(function (done) { line.port1.onmessage = done; self.postMessage({ keep: url, body: body, headers: headers }, { transfer: [line.port2] }); });
      }
    };
  }
  /** @param {() => void} main @returns {Worker} */
  function worker(main) {
    var w = new Worker(URL.createObjectURL(new Blob(["self.keepModels = " + keepModels + ";\n(" + main + ")()"], { type: "text/javascript" })), { type: "module" });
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
    files: function (/** @type {boolean} */ gpu, /** @type {{name:string, offline:string}} */ tool, /** @type {AbortSignal} */ signal) {
      return Promise.all((gpu ? GPU : CPU).map(function (f) { return pinned(f, tool, signal); }));
    }
  };
})(window);

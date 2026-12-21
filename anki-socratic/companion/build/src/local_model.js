// @ts-check
// Never use the authenticated bridge transport for local model requests.
/** @typedef {{server:"ollama"|"studio"|"webgpu",model:string,timeout:number}} LocalModel */

const PORTS = { ollama: 11434, studio: 1234 };

// Models WebLLM runs inside the browser on WebGPU: downloaded once, then offline.
export const WEBGPU_MODELS = [
  { id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", label: "Qwen 2.5 1.5B · about 1 GB" },
  { id: "Llama-3.2-3B-Instruct-q4f16_1-MLC", label: "Llama 3.2 3B · about 2 GB, stronger" },
];
// Pinned by version and SHA-256: this is code from another site.
const WEBLLM_URL = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js";
const WEBLLM_SHA256 = "2655840c7eb90cd8b310a3e3394a91fae30d20012fd8274e9291d688e88325b5";
async function loadWebLLM() {
  const response = await fetch(WEBLLM_URL, { credentials:"omit", referrerPolicy:"no-referrer" });
  if (!response.ok) throw Error("HTTP " + response.status);
  const code = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", code))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== WEBLLM_SHA256) throw Error("The download doesn't match the expected file");
  const url = URL.createObjectURL(new Blob([code], { type:"text/javascript" }));
  try { return await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
}

/** @returns {LocalModel|null} */
export function localModel() {
  try {
    const choice = JSON.parse(localStorage.getItem("osr.localModel") || "null");
    if (choice && ["ollama","studio","webgpu"].includes(choice.server) &&
        typeof choice.model === "string" && choice.model.trim() &&
        [15,30,60,120].includes(choice.timeout)) return choice;
  } catch {}
  return null;
}

export function hasWebGPU() {
  return typeof navigator !== "undefined" && !!(/** @type {any} */ (navigator).gpu);
}

/** An error the tutor treats as "no AI here", so it falls back to offline hints.
 * @param {string} message */
function unreachable(message) {
  return Object.assign(new Error(message), { code: "local_unreachable" });
}

/** The models a local server has installed, for Settings' "Find models".
 * @param {"ollama"|"studio"|"webgpu"} server @returns {Promise<string[]>} */
export async function listLocalModels(server) {
  if (server === "webgpu") return hasWebGPU() ? WEBGPU_MODELS.map((m) => m.id) : [];
  const response = await fetch("http://127.0.0.1:" + PORTS[server] + "/v1/models", {
    redirect:"error", credentials:"omit", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(3000)
  }).catch(() => { throw unreachable("Cannot reach the local server. Check that it is running and allows this page."); });
  if (!response.ok) throw Error("Local server returned HTTP " + response.status);
  const data = await response.json();
  return (data.data || data.models || []).map((/** @type {any} */ m) => m.id || m.name).filter(Boolean);
}

/** @type {any} */ let engine = null;
/** @type {string|null} */ let engineModel = null;

/** @param {string} model @param {(text:string)=>void} [onProgress] */
async function webgpuEngine(model, onProgress) {
  if (engine && engineModel === model) return engine;
  if (!hasWebGPU()) throw unreachable("This browser has no WebGPU, so in-browser models can't run here.");
  /** @type {any} */ let webllm;
  try { webllm = await loadWebLLM(); }
  catch { throw unreachable("Couldn't download the in-browser model runner. The first load needs the internet."); }
  if (engine && engine.unload) await engine.unload().catch(() => {});
  engine = null;
  engine = await webllm.CreateMLCEngine(model, {
    initProgressCallback: (/** @type {any} */ p) => onProgress && p && p.text && onProgress(p.text)
  });
  engineModel = model;
  return engine;
}

/** @param {LocalModel} config @param {string} prompt @param {AbortSignal} [signal] @param {(text:string)=>void} [onProgress] */
export async function askLocal(config, prompt, signal, onProgress) {
  if (config.server === "webgpu") {
    // Loading can take minutes the first time; the time limit covers the answer only.
    const eng = await webgpuEngine(config.model, onProgress);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const ask = eng.chat.completions.create({ messages:[{ role:"user", content:prompt }], temperature:0.4,
      response_format:{ type:"json_object" } });
    /** @type {any} */ let timer;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => { eng.interruptGenerate && eng.interruptGenerate();
      reject(Error("Local model timed out. Increase the time limit in AI Tutor settings.")); }, config.timeout * 1000); });
    try {
      const res = await Promise.race([ask, limit]);
      const text = res.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) throw Error("The local model returned an empty reply.");
      return text;
    } finally { clearTimeout(timer); }
  }
  const abort = new AbortController();
  const stop = () => abort.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, {once:true});
  const timeout = setTimeout(stop, config.timeout * 1000);
  const port = PORTS[config.server];
  try {
    const response = await fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
      method:"POST", redirect:"error", credentials:"omit", referrerPolicy:"no-referrer",
      signal:abort.signal, headers:{"Content-Type":"application/json"},
      body:JSON.stringify({model:config.model,stream:false,response_format:{type:"json_object"},
        messages:[{role:"user",content:prompt}]})
    });
    if (!response.ok) throw Error("Local model returned HTTP " + response.status);
    const text = (await response.json()).choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw Error("The local model returned an empty reply.");
    return text;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (abort.signal.aborted) throw Error("Local model timed out. Increase the time limit in AI Tutor settings.");
    if (error instanceof TypeError) throw unreachable("Cannot reach the local model. Check the server and its allowed origins.");
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", stop);
  }
}

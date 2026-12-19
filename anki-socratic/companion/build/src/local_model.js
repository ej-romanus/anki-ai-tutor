// @ts-check
// Never use the authenticated bridge transport for local model requests.
/** @typedef {{server:"ollama"|"studio",model:string,timeout:number}} LocalModel */

/** @returns {LocalModel|null} */
export function localModel() {
  try {
    const choice = JSON.parse(localStorage.getItem("osr.localModel") || "null");
    if (choice && ["ollama","studio"].includes(choice.server) &&
        typeof choice.model === "string" && choice.model.trim() &&
        [15,30,60,120].includes(choice.timeout)) return choice;
  } catch {}
  return null;
}

/** @param {LocalModel} config @param {string} prompt @param {AbortSignal} [signal] */
export async function askLocal(config, prompt, signal) {
  const abort = new AbortController();
  const stop = () => abort.abort();
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, {once:true});
  const timeout = setTimeout(stop, config.timeout * 1000);
  const port = config.server === "ollama" ? 11434 : 1234;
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
    if (error instanceof TypeError) throw Error("Cannot reach the local model. Check the server and its allowed origins.");
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", stop);
  }
}

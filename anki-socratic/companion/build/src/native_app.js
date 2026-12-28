// The Socrates iPad / iPhone app, with no server: the page ships inside the app
// (socrates://app/) and the app's Swift side stands in for the Socratic Bridge.
//
// Swift handles three requests from the page, through
// window.webkit.messageHandlers.socratesNative (each answers a Promise):
//   http    fetch() without CORS, only to an AI provider's own host, with
//           key: "claude" | "gemini" | "chatgpt": the app adds that provider's API key
//           from the iPad's Keychain, so the key never reaches the page.
//   keys    save / clear an API key, and which providers have one
//   chatgpt "Continue with ChatGPT" status / connect / disconnect. An http request with key
//           "chatgpt-plan" then runs on the person's ChatGPT Plus or Pro plan (ChatGptAuth.swift).
//   ankimcp AnkiMCP status / connect / disconnect / rpc: the sign-in sheet, the tokens
//           and the Authorization header stay in Swift; the page never sees a token.
//
// This file then gives the page:
//   - the tutor (OSRAI) calling Claude, Gemini or ChatGPT directly with your own key
//   - AnkiMCP sync: signing in to ankimcp.ai on the device and calling the AnkiMCP
//     tunnel itself, as the cloud VM's bridge did (same quota rules: every call counts)
// In a browser, or in the app pointed at a server, none of this switches on.

export function isNativeApp() {
  try {
    return (
      typeof window !== "undefined" &&
      // socrates://app/ in the app; never a page served over http(s)
      !/^https?:$/i.test(window.location.protocol) &&
      !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.socratesNative)
    );
  } catch {
    return false;
  }
}

function native(op, args) {
  const h = window.webkit.messageHandlers.socratesNative;
  return Promise.resolve(h.postMessage(Object.assign({ op }, args || {}))).then((r) => {
    if (r && r.error) throw new Error(r.error);
    return r;
  });
}

// fetch() through the app. Returns { status, headers (lower-case names), text, json() }.
export async function nativeHttp(url, init, opts) {
  init = init || {};
  const r = await native("http", {
    url,
    method: init.method || "GET",
    headers: init.headers || {},
    body: init.body == null ? null : String(init.body),
    key: (opts && opts.key) || null,
    timeout: (opts && opts.timeout) || 120,
  });
  const text = r.body || "";
  return {
    status: r.status || 0,
    ok: r.status >= 200 && r.status < 300,
    headers: r.headers || {},
    text,
    json() {
      try {
        return JSON.parse(text);
      } catch {
        return {};
      }
    },
  };
}

// An AbortSignal can't stop the request in Swift, but the caller stops waiting.
function withAbort(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(Object.assign(new Error("Stopped."), { name: "AbortError" }));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error("Stopped."), { name: "AbortError" }));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); }
    );
  });
}

// ---------------------------------------------------------------- AI providers

export const KEY_LINKS = {
  claude: { label: "Claude", url: "https://console.anthropic.com/settings/keys", site: "console.anthropic.com" },
  gemini: { label: "Gemini", url: "https://aistudio.google.com/apikey", site: "aistudio.google.com", note: "has a free tier" },
  chatgpt: { label: "ChatGPT", url: "https://platform.openai.com/api-keys", site: "platform.openai.com" },
};

// Model lists for direct API calls (API model ids). Each provider's own list of
// models is fetched when a key is saved and added after these.
export const DIRECT_MODELS = {
  claude: [
    { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", sub: "Balanced, fast & strong", efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6", sub: "Deepest reasoning", efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", sub: "Fastest, cheapest", efforts: ["low", "medium", "high", "xhigh", "max"] },
  ],
  gemini: [
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", sub: "Fast & capable", efforts: ["low", "medium", "high"] },
    { id: "gemini-4-argon", label: "Gemini 4 Argon", sub: "Google's flagship", efforts: ["low", "medium", "high"] },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", sub: "Lightest, cheapest", efforts: ["low", "medium", "high"] },
  ],
  chatgpt: [
    { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", sub: "OpenAI's flagship", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gpt-6-luna", label: "GPT-6 Luna", sub: "Fast & efficient", efforts: ["low", "medium", "high"] },
  ],
};

export function directModels(provider, settings) {
  const route = settings?.aiIOSRoutes?.[provider];
  if (route === "shortcut" || route === "paste") {
    return [{id:"ios-" + route, label:KEY_LINKS[provider].label, sub:route === "paste" ? "Copy & paste" : "Model chosen in Shortcuts", efforts:["medium"]}];
  }
  if (route === "plan") {
    // Only what OpenAI lists for this plan (planModels), or a model typed in by hand.
    const custom = (settings.customModels || []).filter((m) => m.provider === provider);
    const listed = (settings.aiPlanModels || []).map((m) => ({ id: m.id, label: m.label || m.id, sub: "Your ChatGPT plan", efforts: ["low", "medium", "high"] }));
    return (listed.length ? listed : DIRECT_MODELS[provider]).concat(custom);
  }
  const base = DIRECT_MODELS[provider] || [];
  const seen = {};
  base.forEach((m) => { seen[m.id] = 1; });
  const fetched = (((settings && settings.aiDirectModels) || {})[provider] || [])
    .filter((m) => m && m.id && !seen[m.id] && (seen[m.id] = 1))
    .map((m) => ({ id: m.id, label: m.label || m.id, sub: "From your account", efforts: provider === "chatgpt" ? ["low", "medium", "high"] : (DIRECT_MODELS[provider][0] || {}).efforts }));
  const custom = ((settings && settings.customModels) || []).filter((m) => m.provider === provider && !seen[m.id]);
  return base.concat(fetched, custom);
}

export function keyStatus() {
  return native("keys", { action: "status" }).then((r) => (r && r.providers) || {});
}

export function saveKey(provider, key) {
  return native("keys", { action: "set", provider, key: String(key || "").trim() });
}

export function clearKey(provider) {
  return native("keys", { action: "clear", provider });
}

// Same shape as the bridge's /api/ai/health, so the Settings screens need few changes.
export function directHealth() {
  return keyStatus().then((providers) => ({ native: true, providers }));
}

function apiError(provider, res) {
  const j = res.json();
  const e = j && (j.error || j);
  const msg = (e && (e.message || (typeof e === "string" ? e : ""))) || res.text.slice(0, 200) || "HTTP " + res.status;
  const label = KEY_LINKS[provider].label;
  // a key limited to some uses can't list models but still answers
  if ((res.status === 401 && !/scope|permission/i.test(msg)) || (res.status === 400 && /api key/i.test(msg)))
    return { code: "bridge_error", badKey: true, message: label + " didn't accept the API key (" + msg + "). Check it in Settings › AI." };
  if (res.status === 401 || res.status === 403) return { code: "bridge_error", message: label + " didn't accept the API key (" + msg + "). Check it in Settings › AI." };
  if (res.status === 429) return { code: "bridge_error", message: label + " says you're over your limit or out of credit: " + msg };
  return { code: "bridge_error", message: label + " error (HTTP " + res.status + "): " + msg };
}

// A reply arrives in one piece only when it is finished, and the request's timeout counts
// idle time, so it has to cover the whole answer (long at high effort: exam marking).
const AI_TIMEOUT = 600;

// Models that take server-side fallbacks: a safety-classifier refusal (biology content can
// trip one) is answered by a fallback model instead of failing.
const CLAUDE_FALLBACKS = /^claude-(opus-5|sonnet-5-[56]|fable-5)/;

async function askClaude(model, effort, prompt) {
  const body = {
    model,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort },
    messages: [{ role: "user", content: prompt }],
  };
  const send = (withFallbacks) => {
    const headers = { "content-type": "application/json", "anthropic-version": "2026-10-21" };
    if (withFallbacks) headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    return nativeHttp("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers,
      body: JSON.stringify(withFallbacks ? Object.assign({ fallbacks: "default" }, body) : body),
    }, { key: "claude", timeout: AI_TIMEOUT });
  };
  const fb = CLAUDE_FALLBACKS.test(model);
  let res = await send(fb);
  if (fb && res.status === 400 && /fallback/i.test(res.text)) res = await send(false);
  if (!res.ok) throw apiError("claude", res);
  const j = res.json();
  if (j.stop_reason === "refusal") throw { code: "bridge_error", message: "Claude declined to answer this one." };
  const text = (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  return { text, modelApplied: j.model || model };
}

async function askGemini(model, effort, prompt) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
  const level = effort === "low" ? "low" : effort === "medium" ? "medium" : "high";
  const send = (withThinking) =>
    nativeHttp(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.assign(
        { contents: [{ role: "user", parts: [{ text: prompt }] }] },
        withThinking ? { generationConfig: { thinkingConfig: { thinkingLevel: level } } } : {}
      )),
    }, { key: "gemini", timeout: AI_TIMEOUT });
  let res = await send(true);
  // Older models don't take a thinking level: ask again without it.
  if (res.status === 400 && /thinking/i.test(res.text)) res = await send(false);
  if (!res.ok) throw apiError("gemini", res);
  const j = res.json();
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
  if (!text && j.promptFeedback && j.promptFeedback.blockReason) throw { code: "bridge_error", message: "Gemini blocked this request (" + j.promptFeedback.blockReason + ")." };
  return { text, modelApplied: j.modelVersion || model };
}

// ---- ChatGPT on the person's own plan (no API key)

export const PLAN_USAGE_URL = "https://chatgpt.com/settings/usage";
export const planStatus = () => native("chatgpt", { action: "status" });
export const planConnect = () => native("chatgpt", { action: "connect" });
export const planDisconnect = () => native("chatgpt", { action: "disconnect" });

function planError(status, e) {
  const code = (e && e.code) || "";
  const detail = (e && e.message) || "";
  let message;
  if (code === "subscription_sharing_usage_limit_exceeded" || status === 429)
    message = "Usage limit reached for your ChatGPT plan. Check it in ChatGPT under Settings › Usage, or pick another AI in Settings › AI.";
  else if (code === "subscription_sharing_user_not_eligible")
    message = "This ChatGPT account can't use its plan here. It needs ChatGPT Plus or Pro.";
  else if (status === 503 || code === "subscription_sharing_usage_unavailable" || code === "subscription_sharing_user_unavailable")
    message = "ChatGPT is busy right now. Try again in a minute.";
  else message = "ChatGPT error" + (status && status !== 200 ? " (HTTP " + status + ")" : "") + (detail || code ? ": " + (detail || code) : ".");
  return { code: "bridge_error", message, planCode: code };
}

// The plan only answers as a stream of events; it counts as an answer only once completed.
export function readPlanStream(body) {
  let text = "";
  for (const block of String(body || "").split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
    if (!data || data === "[DONE]") continue;
    let ev;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev.type === "response.output_text.delta") text += ev.delta || "";
    else if (ev.type === "response.completed") return { text, model: ev.response && ev.response.model };
    else if (ev.type === "response.failed") throw planError(200, ev.response && ev.response.error);
    else if (ev.type === "error") throw planError(200, ev.error || ev);
    else if (ev.type === "response.incomplete") throw planError(200, { message: "the answer was cut short. Try again." });
  }
  throw planError(200, { message: "the connection closed before the answer finished. Try again." });
}

async function askPlan(model, effort, prompt) {
  const send = (withReasoning) =>
    nativeHttp("https://api.openai.com/v1/responses", {
      method: "POST",
      body: JSON.stringify(Object.assign(
        { model, input: [{ role: "user", content: prompt }], store: false, stream: true },
        withReasoning ? { reasoning: { effort } } : {}
      )),
    }, { key: "chatgpt-plan", timeout: AI_TIMEOUT });
  let res = await send(true);
  if (res.status === 400 && /reasoning/i.test(res.text)) res = await send(false);
  if (!res.ok) {
    const j = res.json();
    throw planError(res.status, j.error && typeof j.error === "object" ? j.error : { message: j.detail || j.error });
  }
  const out = readPlanStream(res.text);
  return { text: out.text, modelApplied: out.model || model };
}

export async function planModels() {
  const res = await nativeHttp("https://api.openai.com/v1/models", {}, { key: "chatgpt-plan", timeout: 20 });
  const j = res.json();
  if (!res.ok) throw planError(res.status, j.error && typeof j.error === "object" ? j.error : { message: j.detail });
  return (j.models || []).filter((m) => m && m.slug && m.visibility === "list").map((m) => ({ id: m.slug, label: m.display_name || m.slug }));
}

async function askOpenAI(model, effort, prompt) {
  const send = (withReasoning) =>
    nativeHttp("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.assign({ model, input: prompt }, withReasoning ? { reasoning: { effort } } : {})),
    }, { key: "chatgpt", timeout: AI_TIMEOUT });
  let res = await send(true);
  if (res.status === 400 && /reasoning/i.test(res.text)) res = await send(false);
  if (!res.ok) throw apiError("chatgpt", res);
  const j = res.json();
  let text = typeof j.output_text === "string" ? j.output_text : "";
  if (!text) {
    (j.output || []).forEach((item) => {
      (item.content || []).forEach((c) => {
        if (c.type === "output_text" && c.text) text += c.text;
      });
    });
  }
  return { text, modelApplied: j.model || model };
}

export async function runShortcut(provider, prompt, signal) {
  const id = Date.now() + "-" + Math.random();
  const cancel = () => native("shortcut", {id, cancel:true}).catch(() => {});
  if (signal?.aborted) throw new DOMException("Stopped.", "AbortError");
  signal?.addEventListener("abort", cancel, {once:true});
  try {
    const result = await withAbort(native("shortcut", {provider, prompt, id}), signal);
    if (result?.cancelled) throw new DOMException("Shortcut cancelled.", "AbortError");
    if (!result?.text?.trim()) throw new Error("The shortcut returned no text.");
    return {text:result.text, modelApplied:KEY_LINKS[provider].label + " · Shortcuts"};
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export function askDirect(sel, prompt, opts) {
  if (sel.model.id === "ios-shortcut") return runShortcut(sel.provider, prompt, opts?.signal);
  if (sel.model.id === "ios-paste") return Promise.reject(new Error("Use the copy and paste dialog."));
  const model = sel.model.id;
  if (opts?.plan) return withAbort(askPlan(model, sel.effort, prompt), opts.signal);
  const fn = sel.provider === "gemini" ? askGemini : sel.provider === "chatgpt" ? askOpenAI : askClaude;
  return withAbort(fn(model, sel.effort, prompt), opts && opts.signal);
}

// Each provider's list of models for this key, kept in settings.aiDirectModels.
export async function fetchModels(provider) {
  if (provider === "claude") {
    const res = await nativeHttp("https://api.anthropic.com/v1/models?limit=100", { headers: { "anthropic-version": "2026-10-21" } }, { key: "claude", timeout: 20 });
    if (!res.ok) throw apiError("claude", res);
    return (res.json().data || []).map((m) => ({ id: m.id, label: m.display_name || m.id }));
  }
  if (provider === "gemini") {
    const res = await nativeHttp("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {}, { key: "gemini", timeout: 20 });
    if (!res.ok) throw apiError("gemini", res);
    return (res.json().models || [])
      .filter((m) => (m.supportedGenerationMethods || []).indexOf("generateContent") >= 0)
      .map((m) => ({ id: String(m.name || "").replace(/^models\//, ""), label: m.displayName || m.name }))
      .filter((m) => /^gemini-/.test(m.id) && !/tts|image|embed|live|transcribe|banana|omni|audio|robotics/i.test(m.id));
  }
  const res = await nativeHttp("https://api.openai.com/v1/models", {}, { key: "chatgpt", timeout: 20 });
  if (!res.ok) throw apiError("chatgpt", res);
  return (res.json().data || [])
    .map((m) => ({ id: m.id, label: m.id }))
    .filter((m) => /^(gpt-|o\d)/.test(m.id) && !/image|audio|realtime|tts|transcribe|embed|search|healthcare|cyber|live|moderation|instruct/i.test(m.id))
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

// ---------------------------------------------------------------- AnkiMCP
//
// Sign-in, tokens and the Authorization header live in Swift (AnkiMcpAuth.swift): this page
// asks for the status, a sign-in, a sign-out, or one JSON-RPC call to the tunnel, and never
// sees a token, so no script in the page (a card's own JavaScript, say) can read one.

let mcpSession = null;
let rpcId = 1;

function needsLogin(msg) {
  return Object.assign(new Error(msg), { needsLogin: true });
}

function mcpNative(args) {
  const h = window.webkit.messageHandlers.socratesNative;
  return Promise.resolve(h.postMessage(Object.assign({ op: "ankimcp" }, args))).then((r) => {
    if (r && r.error) throw r.needsLogin ? needsLogin(r.error) : new Error(r.error);
    return r || {};
  });
}

// Signs in to ankimcp.ai in the system sheet. Resolves true when signed in.
export async function connectAnkiMcp(inApp) {
  const r = await mcpNative({ action: "connect", inApp: !!inApp });
  mcpSession = null;
  if (r.connected) return true;
  // ankimcp.ai shows its own error page when it won't send you back to an app address, and
  // closing that page looks like a cancel: offer the in-app sign-in instead.
  if (!inApp && r.redirect !== "loopback") {
    let again = false;
    try {
      again = window.confirm("Sign-in closed. If the ankimcp.ai page showed an error (such as an invalid redirect), tap OK to sign in inside the app instead.");
    } catch {}
    if (again) return connectAnkiMcp(true);
  }
  return false;
}

export async function disconnectAnkiMcp() {
  mcpSession = null;
  await mcpNative({ action: "disconnect" });
}

export async function ankiMcpStatus() {
  const r = await mcpNative({ action: "status" });
  return { connected: !!r.connected };
}

// Reads a Streamable HTTP reply (plain JSON or an SSE stream) and returns the JSON-RPC message for `id`.
export function readRpc(contentType, text, id) {
  if (String(contentType || "").indexOf("text/event-stream") >= 0) {
    let found = null;
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      try {
        const msg = JSON.parse(data);
        if (msg && msg.id === id) found = msg;
      } catch {}
    }
    return found;
  }
  if (!text) return null;
  const msg = JSON.parse(text);
  return Array.isArray(msg) ? msg.find((m) => m && m.id === id) || null : msg;
}

async function rpc(method, params, opts) {
  const notify = !!(opts && opts.notify);
  const retried = !!(opts && opts.retried);
  const id = notify ? undefined : rpcId++;
  const r = await mcpNative({
    action: "rpc",
    body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params }),
    session: mcpSession,
    timeout: 60,
  });
  const status = r.status || 0;
  const headers = r.headers || {};
  const text = r.body || "";
  if (status === 401) throw needsLogin("AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.");
  if (status === 404 && mcpSession && method !== "initialize" && !retried) {
    mcpSession = null;
    await initSession();
    return rpc(method, params, { notify, retried: true });
  }
  if (headers["mcp-session-id"]) mcpSession = headers["mcp-session-id"];
  if (notify) return null;
  if (status < 200 || status >= 300) {
    let msg = text;
    try {
      const j = JSON.parse(text);
      msg = (j.error && (j.error.message || j.error)) || j.message || text;
    } catch {}
    throw new Error("AnkiMCP tunnel error (HTTP " + status + "): " + String(msg).slice(0, 300));
  }
  const reply = readRpc(headers["content-type"], text, id);
  if (!reply) throw new Error("AnkiMCP tunnel sent no reply.");
  if (reply.error) throw new Error("AnkiMCP: " + (reply.error.message || JSON.stringify(reply.error)));
  return reply.result;
}

let initPromise = null;
function initSession() {
  if (mcpSession) return Promise.resolve();
  if (!initPromise) {
    initPromise = (async () => {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "socrates-ios", version: "1.0" } });
      await rpc("notifications/initialized", {}, { notify: true });
    })().finally(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

// The app sends a few alias names (deck/deck_name, model/model_name, note_id/noteId) so it
// works with several AnkiMCP versions. AnkiMCP v0.42 wants exactly deck_name, model_name and id.
export function normalizeArgs(tool, a) {
  a = a || {};
  const pick = (...keys) => keys.map((k) => a[k]).find((v) => v !== undefined && v !== null && v !== "");
  if (tool === "add_note") {
    const out = { deck_name: pick("deck_name", "deck"), model_name: pick("model_name", "model"), fields: a.fields || {} };
    if (Array.isArray(a.tags)) out.tags = a.tags;
    if (a.allow_duplicate !== undefined) out.allow_duplicate = !!a.allow_duplicate;
    return out;
  }
  if (tool === "update_note_fields") {
    const out = { id: Number(pick("id", "note_id", "noteId")) };
    for (const k of ["fields", "field_name", "old_str", "new_str"]) if (a[k] !== undefined) out[k] = a[k];
    return out;
  }
  return a;
}

// Stands in for Claude's AnkiMCP connector: claudeUse("mcp").callTool(server, tool, args).
const ankiMcp = {
  callTool(server, tool, args) {
    // "host:anki" is the Anki link inside Claude, not AnkiMCP: answer at once, so the
    // app moves on without spending an AnkiMCP call.
    if (server === "host:anki") return Promise.reject({ code: "server_not_connected" });
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(String(tool || ""))) return Promise.reject(new Error("Invalid tool name."));
    return initSession().then(() => rpc("tools/call", { name: tool, arguments: normalizeArgs(tool, args) }));
  },
};

// ---------------------------------------------------------------- install

let lastAct = 0;
let askedAt = 0;
function userAsked() {
  return Date.now() - lastAct < 5000;
}

function offerLogin(msg) {
  try {
    if (!window.confirm((msg ? msg + "\n\n" : "") + "Connect AnkiMCP now? You'll sign in with your ankimcp.ai account.")) return Promise.resolve(false);
  } catch {
    return Promise.resolve(false);
  }
  return connectAnkiMcp().catch((e) => {
    try { window.alert((e && e.message) || "AnkiMCP sign-in didn't finish."); } catch {}
    return false;
  });
}

export function installNativeApp() {
  if (!isNativeApp() || window.OSRNative) return;
  ["click", "change", "keydown", "touchend"].forEach((t) => window.addEventListener(t, () => { lastAct = Date.now(); }, true));

  // claudeUse("mcp") answers with AnkiMCP once signed in. Before that it answers null (so the
  // app uses another sync route), and offers sign-in when you pressed Sync yourself.
  const orig = window.claudeUse;
  window.claudeUse = function (name) {
    if (name !== "mcp") return typeof orig === "function" ? orig.apply(this, arguments) : Promise.resolve(null);
    return ankiMcpStatus().then((s) => {
      if (s.connected) return ankiMcp;
      if (!userAsked() || Date.now() - askedAt < 8000) return null;
      askedAt = Date.now();
      return offerLogin("AnkiMCP isn't connected on this iPad yet.").then((ok) => (ok ? ankiMcp : null));
    }, () => null);
  };

  window.OSRNative = {
    ankiWeb: args => native("ankiweb",args),
    active: true,
    KEY_LINKS,
    runShortcut,
    installShortcut: (provider, save) => native("installShortcut", {provider, save}),
    openShortcuts: () => native("openShortcuts"),
    openGemini: prompt => native("openGemini", {prompt}),
    PLAN_USAGE_URL,
    planStatus,
    planConnect,
    planDisconnect,
    planModels,
    keyStatus,
    saveKey,
    clearKey,
    fetchModels,
    askDirect,
    directHealth,
    connectAnkiMcp,
    disconnectAnkiMcp,
    ankiMcpStatus,
  };
}

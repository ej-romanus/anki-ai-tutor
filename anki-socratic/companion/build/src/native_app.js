// The Socrates iPad / iPhone app, with no server: the page ships inside the app
// (socrates://app/) and the app's Swift side stands in for the Socratic Bridge.
//
// Swift handles four requests from the page, through
// window.webkit.messageHandlers.socratesNative (each answers a Promise):
//   http    fetch() without CORS, only to the AI providers' and AnkiMCP's own hosts.
//           With key: "claude" | "gemini" | "chatgpt" the app adds that provider's API
//           key from the iPad's Keychain, so the key never reaches the page.
//   keys    save / clear an API key, and which providers have one
//   secret  keep the AnkiMCP sign-in (tokens) in the Keychain
//   oauth   show the system sign-in sheet and hand back the authorization code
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
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", sub: "Balanced, fast & strong", efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", sub: "Deepest reasoning", efforts: ["low", "medium", "high", "xhigh", "max"] },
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
  if (res.status === 401 || res.status === 403) return { code: "bridge_error", message: label + " didn't accept the API key (" + msg + "). Check it in Settings › AI." };
  if (res.status === 429) return { code: "bridge_error", message: label + " says you're over your limit or out of credit: " + msg };
  return { code: "bridge_error", message: label + " error (HTTP " + res.status + "): " + msg };
}

// A reply arrives in one piece only when it is finished, and the request's timeout counts
// idle time, so it has to cover the whole answer (long at high effort: exam marking).
const AI_TIMEOUT = 600;

// Models that take server-side fallbacks: a safety-classifier refusal (biology content can
// trip one) is answered by a fallback model instead of failing.
const CLAUDE_FALLBACKS = /^claude-(opus-5-5|sonnet-5-5|opus-5|fable-5)/;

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

export function askDirect(sel, prompt, opts) {
  const model = sel.model.id;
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

const MCP_URL = "https://tunnel.ankimcp.ai/mcp";
const ISSUER = "https://auth.ankimcp.ai/realms/ankimcp";
const SCOPE = "openid profile email tunnel-mcp";
const CLIENT_NAME = "Socrates iPad app";
// The system sign-in sheet returns to the app through this address. If ankimcp.ai
// refuses an app address, sign-in falls back to a sheet inside the app that stops at
// the loopback address instead (nothing listens there; the app reads the code from it).
const APP_REDIRECT = "com.socraticreview.ios:/ankimcp/callback";
const LOOPBACK_REDIRECT = "http://127.0.0.1:53682/ankimcp/callback";

let store = null; // { client_id, redirect_uri, access_token, refresh_token, expires_at }
let oidc = null;
let mcpSession = null;
let rpcId = 1;

async function loadStore() {
  if (store) return store;
  try {
    const r = await native("secret", { action: "get", name: "ankimcp" });
    store = (r && r.value && JSON.parse(r.value)) || {};
  } catch {
    store = {};
  }
  return store;
}

function saveStore() {
  return native("secret", { action: "set", name: "ankimcp", value: JSON.stringify(store || {}) }).catch(() => {});
}

async function getOidc() {
  if (oidc) return oidc;
  const r = await nativeHttp(ISSUER + "/.well-known/openid-configuration", {}, { timeout: 15 });
  if (!r.ok) throw new Error("AnkiMCP sign-in service unreachable (HTTP " + r.status + ")");
  oidc = r.json();
  return oidc;
}

async function register(redirectUri) {
  const cfg = await getOidc();
  if (!cfg.registration_endpoint) throw new Error("AnkiMCP sign-in service doesn't allow app registration.");
  const r = await nativeHttp(cfg.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    }),
  }, { timeout: 15 });
  const j = r.json();
  if (!r.ok || !j.client_id) throw new Error("Couldn't register with AnkiMCP: " + (j.error_description || j.error || "HTTP " + r.status));
  return j.client_id;
}

async function ensureClient() {
  await loadStore();
  if (store.client_id && store.redirect_uri) return;
  let redirect = APP_REDIRECT;
  let id;
  try {
    id = await register(redirect);
  } catch (e) {
    redirect = LOOPBACK_REDIRECT;
    id = await register(redirect);
  }
  store = { client_id: id, redirect_uri: redirect };
  await saveStore();
}

async function tokenRequest(params) {
  const cfg = await getOidc();
  const r = await nativeHttp(cfg.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  }, { timeout: 15 });
  const j = r.json();
  if (!r.ok || !j.access_token) {
    const e = new Error("AnkiMCP sign-in failed: " + (j.error_description || j.error || "HTTP " + r.status));
    e.oauthError = j.error;
    throw e;
  }
  store.access_token = j.access_token;
  if (j.refresh_token) store.refresh_token = j.refresh_token;
  store.expires_at = Date.now() + (Number(j.expires_in) || 300) * 1000;
  await saveStore();
}

function needsLogin(msg) {
  return Object.assign(new Error(msg), { needsLogin: true });
}

async function accessToken(forceRefresh) {
  await loadStore();
  if (!store.access_token && !store.refresh_token) throw needsLogin("AnkiMCP isn't connected yet. Tap Connect AnkiMCP in Settings to sign in.");
  if (!forceRefresh && store.access_token && Date.now() < (store.expires_at || 0) - 30000) return store.access_token;
  if (!store.refresh_token) throw needsLogin("AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.");
  try {
    await tokenRequest({ grant_type: "refresh_token", refresh_token: store.refresh_token, client_id: store.client_id });
  } catch (err) {
    if (err.oauthError === "invalid_grant") {
      delete store.access_token;
      delete store.refresh_token;
      await saveStore();
      throw needsLogin("AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.");
    }
    throw err;
  }
  return store.access_token;
}

// Signs in to ankimcp.ai in the system sheet. Resolves true when signed in.
export async function connectAnkiMcp() {
  await ensureClient();
  const cfg = await getOidc();
  let r;
  try {
    r = await native("oauth", {
      authorizeUrl: cfg.authorization_endpoint,
      clientId: store.client_id,
      redirectUri: store.redirect_uri,
      scope: SCOPE,
      resource: MCP_URL,
    });
  } catch (e) {
    // The app address was registered but the sign-in page then refused it: register
    // the loopback address once and try again in the in-app sheet.
    if (store.redirect_uri === APP_REDIRECT && /redirect/i.test((e && e.message) || "")) {
      store = { client_id: await register(LOOPBACK_REDIRECT), redirect_uri: LOOPBACK_REDIRECT };
      await saveStore();
      return connectAnkiMcp();
    }
    throw e;
  }
  if (!r || r.cancelled) {
    // ankimcp.ai shows its own error page when it won't send you back to an app address,
    // and closing that page looks like a cancel: offer the in-app sign-in instead.
    if (store.redirect_uri === APP_REDIRECT && !connectAnkiMcp.retried) {
      let again = false;
      try {
        again = window.confirm("Sign-in closed. If the ankimcp.ai page showed an error (such as an invalid redirect), tap OK to sign in inside the app instead.");
      } catch {}
      if (again) {
        store = { client_id: await register(LOOPBACK_REDIRECT), redirect_uri: LOOPBACK_REDIRECT };
        await saveStore();
        connectAnkiMcp.retried = true;
        try { return await connectAnkiMcp(); } finally { connectAnkiMcp.retried = false; }
      }
    }
    return false;
  }
  await tokenRequest({
    grant_type: "authorization_code",
    code: r.code,
    redirect_uri: store.redirect_uri,
    client_id: store.client_id,
    code_verifier: r.verifier,
  });
  mcpSession = null;
  return true;
}

export async function disconnectAnkiMcp() {
  await loadStore();
  delete store.access_token;
  delete store.refresh_token;
  delete store.expires_at;
  mcpSession = null;
  await saveStore();
}

export async function ankiMcpStatus() {
  await loadStore();
  return { connected: !!(store.access_token || store.refresh_token) };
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
  const token = await accessToken(false);
  const id = notify ? undefined : rpcId++;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: "Bearer " + token,
    "mcp-protocol-version": "2025-06-18",
  };
  if (mcpSession) headers["mcp-session-id"] = mcpSession;
  const res = await nativeHttp(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params }),
  }, { timeout: 60 });
  if (res.status === 401 && !retried) {
    await accessToken(true);
    return rpc(method, params, { notify, retried: true });
  }
  if (res.status === 404 && mcpSession && method !== "initialize" && !retried) {
    mcpSession = null;
    await initSession();
    return rpc(method, params, { notify, retried: true });
  }
  if (res.headers["mcp-session-id"]) mcpSession = res.headers["mcp-session-id"];
  if (notify) return null;
  if (!res.ok) {
    let msg = res.text;
    try {
      const j = JSON.parse(res.text);
      msg = (j.error && (j.error.message || j.error)) || j.message || res.text;
    } catch {}
    throw new Error("AnkiMCP tunnel error (HTTP " + res.status + "): " + String(msg).slice(0, 300));
  }
  const reply = readRpc(res.headers["content-type"], res.text, id);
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
    active: true,
    KEY_LINKS,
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

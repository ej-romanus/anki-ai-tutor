// AnkiMCP proxy for Socratic Bridge.
// Lets the app sync through the AnkiMCP tunnel (https://tunnel.ankimcp.ai/mcp) when it is
// opened in a plain browser (Safari over Tailscale) instead of inside Claude.
//
// Routes (all handled by handleAnkiMcp):
//   GET  /api/mcp/status          -> { connected, configured }
//   GET  /api/mcp/oauth/start     -> redirects to the ankimcp.ai sign-in page
//   POST /api/mcp/oauth/begin     -> { url } of that sign-in page (for paired devices, see below)
//   GET  /api/mcp/oauth/callback  -> finishes sign-in, saves tokens, returns to the app
//   POST /api/mcp/oauth/logout    -> forgets the saved tokens
//   POST /api/mcp/call            -> { server, tool, args } -> MCP tools/call result
//
// Tokens are kept in ankimcp-auth.json next to this file (mode 600).
//
// socratic-bridge.mjs routes /api/mcp/oauth/callback here before its pairing check (the sign-in
// page redirects the browser there; the one-time state guards it) and every other route after it,
// so a paired device starts sign-in with POST /begin. The page side is
// companion/build/src/ankimcp_bridge_shim.js, built into every page.

import fs from "fs";
import path from "path";
import crypto from "crypto";

const MCP_URL = process.env.ANKIMCP_URL || "https://tunnel.ankimcp.ai/mcp";
const ISSUER = process.env.ANKIMCP_ISSUER || "https://auth.ankimcp.ai/realms/ankimcp";
const SCOPE = "openid profile email tunnel-mcp";
const CLIENT_NAME = "Socratic Review bridge";

let STORE_FILE = null;
let store = {};
let oidc = null;
const pending = new Map(); // state -> { verifier, redirectUri, created }
let mcpSession = null; // Mcp-Session-Id
let rpcId = 1;

export function initAnkiMcp(dir) {
  STORE_FILE = path.join(dir, "ankimcp-auth.json");
  try {
    store = JSON.parse(fs.readFileSync(STORE_FILE, "utf8")) || {};
  } catch {
    store = {};
  }
}

function save() {
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
  try { fs.chmodSync(STORE_FILE, 0o600); } catch {}
}

async function getOidc() {
  if (oidc) return oidc;
  const r = await fetch(ISSUER + "/.well-known/openid-configuration", { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("AnkiMCP sign-in service unreachable (HTTP " + r.status + ")");
  oidc = await r.json();
  return oidc;
}

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The address the sign-in page sends the browser back to. X-Forwarded-Host/-Proto are only
// believed from a proxy on this machine (tailscale serve) or when OSR_TRUST_PROXY=1, and the
// host, wherever it comes from, must name this machine (loopback, Tailscale, LAN, a bare
// MagicDNS or LAN name, a private IPv6 address), so a
// forged header can't point the sign-in at someone else's site.
const PUBLIC_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net|[a-z0-9-]+\.local|[a-z0-9-]+|\[(::1|f[cd][0-9a-f]{0,2}:[0-9a-f:.]*|fe80:[0-9a-f:.%]*)\])(:\d{1,5})?$/i;

function fromLoopback(req) {
  const a = String((req.socket && req.socket.remoteAddress) || "");
  return a === "::1" || /^(::ffff:)?127\./.test(a);
}

export function publicBase(req) {
  if (process.env.OSR_PUBLIC_URL) return process.env.OSR_PUBLIC_URL.replace(/\/+$/, "");
  const trustProxy = process.env.OSR_TRUST_PROXY === "1" || (process.env.OSR_TRUST_PROXY !== "0" && fromLoopback(req));
  const first = (v) => String(v || "").split(",")[0].trim();
  const host = (trustProxy && first(req.headers["x-forwarded-host"])) || first(req.headers.host) || "127.0.0.1";
  if (!PUBLIC_HOST_RE.test(host)) {
    const e = new Error("Unknown host name.");
    e.statusCode = 421;
    throw e;
  }
  let proto = trustProxy ? first(req.headers["x-forwarded-proto"]).toLowerCase() : "";
  if (proto !== "http" && proto !== "https") proto = /\.ts\.net(:\d+)?$/i.test(host) ? "https" : "http";
  return proto + "://" + host;
}

async function ensureClient(redirectUri) {
  if (store.client_id && store.redirect_uri === redirectUri) return store.client_id;
  const cfg = await getOidc();
  if (!cfg.registration_endpoint) throw new Error("AnkiMCP sign-in service doesn't allow app registration.");
  const r = await fetch(cfg.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.client_id) {
    throw new Error("Couldn't register with AnkiMCP: " + (j.error_description || j.error || "HTTP " + r.status));
  }
  store = { client_id: j.client_id, redirect_uri: redirectUri };
  save();
  return j.client_id;
}

async function tokenRequest(params) {
  const cfg = await getOidc();
  const r = await fetch(cfg.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const e = new Error("AnkiMCP sign-in failed: " + (j.error_description || j.error || "HTTP " + r.status));
    e.oauthError = j.error;
    throw e;
  }
  store.access_token = j.access_token;
  if (j.refresh_token) store.refresh_token = j.refresh_token;
  store.expires_at = Date.now() + (Number(j.expires_in) || 300) * 1000;
  save();
}

async function accessToken(forceRefresh) {
  if (!store.access_token && !store.refresh_token) {
    const e = new Error("AnkiMCP isn't connected yet. Tap Connect AnkiMCP in Settings to sign in.");
    e.statusCode = 401;
    e.needsLogin = true;
    throw e;
  }
  if (!forceRefresh && store.access_token && Date.now() < (store.expires_at || 0) - 30000) {
    return store.access_token;
  }
  if (!store.refresh_token) {
    const e = new Error("AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.");
    e.statusCode = 401;
    e.needsLogin = true;
    throw e;
  }
  try {
    await tokenRequest({ grant_type: "refresh_token", refresh_token: store.refresh_token, client_id: store.client_id });
  } catch (err) {
    if (err.oauthError === "invalid_grant") {
      delete store.access_token;
      delete store.refresh_token;
      save();
      err.statusCode = 401;
      err.needsLogin = true;
      err.message = "AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.";
    }
    throw err;
  }
  return store.access_token;
}

// Reads a Streamable HTTP response (plain JSON or an SSE stream) and returns the JSON-RPC reply for `id`.
async function readRpc(res, id) {
  const ct = String(res.headers.get("content-type") || "");
  const text = await res.text();
  if (ct.includes("text/event-stream")) {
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

async function rpc(method, params, { notify = false, retried = false } = {}) {
  const token = await accessToken(false);
  const id = notify ? undefined : rpcId++;
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: "Bearer " + token,
    "MCP-Protocol-Version": "2025-06-18",
  };
  if (mcpSession) headers["Mcp-Session-Id"] = mcpSession;
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(60000),
  });
  if (res.status === 401 && !retried) {
    await accessToken(true);
    return rpc(method, params, { notify, retried: true });
  }
  if (res.status === 404 && mcpSession && method !== "initialize" && !retried) {
    mcpSession = null;
    await initSession();
    return rpc(method, params, { notify, retried: true });
  }
  const sid = res.headers.get("mcp-session-id");
  if (sid) mcpSession = sid;
  if (notify) {
    await res.text().catch(() => "");
    return null;
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let msg = body;
    try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error)) || j.message || body; } catch {}
    const e = new Error("AnkiMCP tunnel error (HTTP " + res.status + "): " + String(msg).slice(0, 300));
    e.statusCode = 502;
    throw e;
  }
  const reply = await readRpc(res, id);
  if (!reply) throw Object.assign(new Error("AnkiMCP tunnel sent no reply."), { statusCode: 502 });
  if (reply.error) {
    throw Object.assign(new Error("AnkiMCP: " + (reply.error.message || JSON.stringify(reply.error))), { statusCode: 502 });
  }
  return reply.result;
}

let initPromise = null;
function initSession() {
  if (mcpSession) return Promise.resolve();
  if (!initPromise) {
    initPromise = (async () => {
      await rpc("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "socratic-bridge", version: "1.0" },
      });
      await rpc("notifications/initialized", {}, { notify: true });
    })().finally(() => { initPromise = null; });
  }
  return initPromise;
}

// The app sends a few alias names (deck/deck_name, model/model_name, note_id/noteId) so it
// works with several AnkiMCP versions. AnkiMCP v0.42 wants exactly deck_name, model_name and id.
function normalizeArgs(tool, a) {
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

async function callTool(tool, args) {
  await initSession();
  return rpc("tools/call", { name: tool, arguments: normalizeArgs(tool, args) });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) { reject(new Error("Request too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function page(res, code, title, body) {
  res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>body{font:17px -apple-system,system-ui,sans-serif;background:#1b1b1b;color:#eee;padding:40px 24px;max-width:520px;margin:auto}a{color:#6ea8fe}</style></head>
<body><h2>${title}</h2>${body}</body></html>`);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Returns true when the request was handled.
export async function handleAnkiMcp(req, res, url, parsedUrl) {
  if (!url.startsWith("/api/mcp/")) return false;
  try {
    if (url === "/api/mcp/status") {
      json(res, 200, { connected: !!(store.access_token || store.refresh_token), configured: !!store.client_id, url: MCP_URL });
      return true;
    }

    if (url === "/api/mcp/oauth/start" || (url === "/api/mcp/oauth/begin" && req.method === "POST")) {
      const redirectUri = publicBase(req) + "/api/mcp/oauth/callback";
      const clientId = await ensureClient(redirectUri);
      const cfg = await getOidc();
      const verifier = b64url(crypto.randomBytes(32));
      const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
      const state = b64url(crypto.randomBytes(16));
      for (const [k, v] of pending) if (Date.now() - v.created > 15 * 60000) pending.delete(k);
      pending.set(state, { verifier, redirectUri, created: Date.now() });
      const q = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: SCOPE,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: MCP_URL,
      });
      const signIn = cfg.authorization_endpoint + "?" + q.toString();
      if (url === "/api/mcp/oauth/begin") {
        json(res, 200, { url: signIn });
        return true;
      }
      res.writeHead(302, { Location: signIn, "Cache-Control": "no-store" });
      res.end();
      return true;
    }

    if (url === "/api/mcp/oauth/callback") {
      const state = parsedUrl.searchParams.get("state") || "";
      const code = parsedUrl.searchParams.get("code") || "";
      const err = parsedUrl.searchParams.get("error");
      const p = pending.get(state);
      if (err) {
        page(res, 400, "AnkiMCP sign-in cancelled", `<p>${esc(parsedUrl.searchParams.get("error_description") || err)}</p><p><a href="/">Back to Socratic Review</a></p>`);
        return true;
      }
      if (!p || !code) {
        page(res, 400, "Sign-in link expired", `<p>Please try Connect AnkiMCP again.</p><p><a href="/">Back to Socratic Review</a></p>`);
        return true;
      }
      pending.delete(state);
      await tokenRequest({
        grant_type: "authorization_code",
        code,
        redirect_uri: p.redirectUri,
        client_id: store.client_id,
        code_verifier: p.verifier,
      });
      mcpSession = null;
      page(res, 200, "AnkiMCP connected", `<p>Socratic Review can now sync through AnkiMCP. Keep Anki open on your Mac with the AnkiMCP tunnel connected when you sync.</p><p><a href="/">Back to Socratic Review</a></p><script>setTimeout(function(){location.replace("/")},1500)</script>`);
      return true;
    }

    if (url === "/api/mcp/oauth/logout" && req.method === "POST") {
      delete store.access_token;
      delete store.refresh_token;
      delete store.expires_at;
      save();
      mcpSession = null;
      json(res, 200, { ok: true });
      return true;
    }

    if (url === "/api/mcp/call" && req.method === "POST") {
      const body = await readJson(req);
      const tool = String(body.tool || "");
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(tool)) {
        json(res, 400, { error: "Invalid tool name." });
        return true;
      }
      const result = await callTool(tool, body.args && typeof body.args === "object" ? body.args : {});
      json(res, 200, { result });
      return true;
    }

    json(res, 404, { error: "Not found" });
    return true;
  } catch (err) {
    json(res, (err && err.statusCode) || 500, {
      error: (err && err.message) || String(err),
      needsLogin: !!(err && err.needsLogin),
    });
    return true;
  }
}

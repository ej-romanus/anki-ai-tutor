// Pairing with the Socratic Bridge.
// The bridge answers 401 {pairing: "required"} until this device trades the one-time code
// the bridge prints at start for a device token. The token is kept per bridge origin in
// localStorage and sent as X-OSR-Token, only to the origin that issued it.

const KEY_PREFIX = "osr.bridgeToken:";
let pending = null; // one pairing prompt at a time
let declined = false; // the user cancelled a prompt in this page; don't nag on background checks

function originOf(url) {
  try {
    return new URL(url, typeof location !== "undefined" ? location.href : undefined).origin;
  } catch {
    return "";
  }
}

function store() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function getBridgeToken(baseUrl) {
  const s = store();
  const o = originOf(baseUrl);
  return (s && o && s.getItem(KEY_PREFIX + o)) || "";
}

function setBridgeToken(baseUrl, token) {
  const s = store();
  const o = originOf(baseUrl);
  if (!s || !o) return;
  if (token) s.setItem(KEY_PREFIX + o, token);
  else s.removeItem(KEY_PREFIX + o);
}

export function forgetBridge(baseUrl) {
  setBridgeToken(baseUrl, "");
}

export async function pairBridge(baseUrl, code) {
  // Callers may pass an endpoint URL (bridgeFetch's 401 prompt passes e.g. .../api/ai/health);
  // pairing always lives at the bridge's origin.
  const base = originOf(baseUrl) || String(baseUrl || "").replace(/\/+$/, "");
  const label = ((typeof navigator !== "undefined" && navigator.platform) || "device") + " browser";
  const resp = await fetch(base + "/api/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: String(code || "").trim(), label }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.token) throw new Error(data.error || "Pairing failed (HTTP " + resp.status + ")");
  setBridgeToken(base, data.token);
  declined = false;
  return true;
}

function promptForCode(baseUrl) {
  if (pending) return pending;
  pending = (async () => {
    if (typeof window === "undefined" || typeof window.prompt !== "function") return false;
    let note = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = window.prompt(
        note +
          "Pair this device with the Neurogenesis Bridge.\n\n" +
          "Enter the pairing code shown in the bridge's window (like ABCD-EFGH). It works once, for 10 minutes."
      );
      if (!code) {
        declined = true;
        return false;
      }
      try {
        return await pairBridge(baseUrl, code);
      } catch (e) {
        note = (e && e.message ? e.message : "Pairing failed.") + "\n\n";
      }
    }
    return false;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

function withToken(baseUrl, init) {
  const out = Object.assign({}, init || {});
  const headers = new Headers(out.headers || {});
  const t = getBridgeToken(baseUrl);
  if (t) headers.set("X-OSR-Token", t);
  out.headers = headers;
  return out;
}

// fetch() for bridge API calls. On a 401 that asks for pairing, prompts for the code once and retries.
// interactive: false skips the prompt once the user has cancelled one in this page.
export async function bridgeFetch(url, init, opts) {
  const interactive = !(opts && opts.interactive === false && declined);
  const sent = getBridgeToken(url);
  const resp = await fetch(url, withToken(url, init));
  if (resp.status !== 401) return resp;
  const body = await resp.clone().json().catch(() => ({}));
  if (!body || body.pairing !== "required") return resp;
  // Paired while this request was on its way (start-up checks race #osr-pair=): keep the new
  // token and retry with it, rather than deleting it.
  const now = getBridgeToken(url);
  if (now && now !== sent) return fetch(url, withToken(url, init));
  forgetBridge(url);
  if (!interactive || !(await promptForCode(url))) {
    const err = new Error("This device isn't paired with the Neurogenesis Bridge yet. Enter the pairing code shown in the bridge's window.");
    err.code = "pairing_required";
    throw err;
  }
  return fetch(url, withToken(url, init));
}

// Lets http://<bridge>/#osr-pair=ABCD-EFGH pair without typing.
export function pairFromLocationHash() {
  if (typeof location === "undefined" || !/^https?:$/i.test(location.protocol)) return;
  const m = /[#&]osr-pair=([A-Za-z0-9-]+)/.exec(location.hash || "");
  if (!m) return;
  try {
    history.replaceState(null, "", location.pathname + location.search);
  } catch {}
  pairBridge(location.origin, m[1]).catch((e) => {
    try {
      window.alert(e.message);
    } catch {}
  });
}

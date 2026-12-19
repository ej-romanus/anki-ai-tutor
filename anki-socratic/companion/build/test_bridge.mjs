// Run: node --test anki-socratic/companion/build/test_bridge.mjs
// Starts the bridge against a fake AnkiConnect and checks the security rules.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BRIDGE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "socratic-bridge.mjs");

function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

const ankiSeen = [];
let anki, bridge, port, code, stateDir, out = "";

test.before(async () => {
  anki = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      ankiSeen.push(JSON.parse(b));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result: 6, error: null }));
    });
  });
  const ankiPort = await freePort();
  await new Promise((r) => anki.listen(ankiPort, "127.0.0.1", r));
  port = await freePort();
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-bridge-test-"));
  bridge = spawn(process.execPath, [BRIDGE], {
    env: { ...process.env, OSR_PORT: String(port), OSR_STATE_DIR: stateDir, ANKICONNECT_URL: `http://127.0.0.1:${ankiPort}`, OSR_HOST: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("bridge did not start:\n" + out)), 8000);
    bridge.stdout.on("data", (d) => {
      out += d;
      const m = /Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(out);
      if (m) { code = m[1]; clearTimeout(t); resolve(); }
    });
    bridge.stderr.on("data", (d) => (out += d));
  });
});

test.after(() => {
  bridge.kill();
  anki.close();
  fs.rmSync(stateDir, { recursive: true, force: true });
});

function req(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    const h = { ...headers };
    if (data !== null && !("Content-Type" in h)) h["Content-Type"] = "application/json";
    const r = http.request({ host: "127.0.0.1", port, path: p, method, headers: h }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(b); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, json, text: b });
      });
    });
    r.on("error", reject);
    if (data !== null) r.write(data);
    r.end();
  });
}

let token;

test("listens on localhost only by default", () => {
  assert.match(out, /Localhost only/);
  assert.doesNotMatch(out, /Wi-Fi LAN:/);
});

test("health says pairing is required and leaks nothing else", async () => {
  const r = await req("GET", "/api/ai/health");
  assert.equal(r.status, 401);
  assert.equal(r.json.pairing, "required");
  assert.equal(Object.keys(r.json).sort().join(), "error,pairing");
});

test("API calls without a token are refused", async () => {
  const a = await req("POST", "/api/ai/ask", { body: { prompt: "hi" } });
  assert.equal(a.status, 401);
  const b = await req("POST", "/api/ankiconnect", { body: { action: "version", version: 6 } });
  assert.equal(b.status, 401);
  assert.equal(ankiSeen.length, 0);
  const c = await req("POST", "/api/pair/new", { body: {} });
  assert.equal(c.status, 401);
});

test("Origin null and foreign sites are refused, even for pairing", async () => {
  for (const origin of ["null", "https://evil.example", "http://localhost.evil.example"]) {
    const r = await req("POST", "/api/pair", { body: { code }, headers: { Origin: origin } });
    assert.equal(r.status, 403, origin);
  }
});

test("another page on the LAN can't use up the pairing code's tries", async () => {
  for (let i = 0; i < 6; i++) {
    const r = await req("POST", "/api/pair", { body: { code: "AAAA-AAAA" }, headers: { Origin: "http://192.168.1.9:8080" } });
    assert.equal(r.status, 403);
  }
  // the real code still works afterwards (later tests pair with it)
});

test("DNS-rebinding Host names are refused", async () => {
  const r = await req("GET", "/api/ai/health", { headers: { Host: "attacker.example:" + port } });
  assert.equal(r.status, 421);
});

test("form-encoded POSTs are refused", async () => {
  const r = await req("POST", "/api/pair", { body: "code=" + code, headers: { "Content-Type": "text/plain" } });
  assert.equal(r.status, 415);
});

test("a wrong code fails, the right one pairs once", async () => {
  const bad = await req("POST", "/api/pair", { body: { code: "AAAA-AAAA" }, headers: { Origin: `http://127.0.0.1:${port}` } });
  assert.equal(bad.status, 403);
  const good = await req("POST", "/api/pair", { body: { code: code.toLowerCase(), label: "Test Mac" }, headers: { Origin: `http://127.0.0.1:${port}` } });
  assert.equal(good.status, 200);
  assert.ok(good.json.token && good.json.token.length >= 40);
  token = good.json.token;
  const again = await req("POST", "/api/pair", { body: { code } });
  assert.equal(again.status, 410);
  const saved = fs.readFileSync(path.join(stateDir, "devices.json"), "utf8");
  assert.ok(!saved.includes(token), "token must be stored hashed");
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(stateDir, "devices.json")).mode & 0o777, 0o600);
});

test("paired device sees full health", async () => {
  const r = await req("GET", "/api/ai/health", { headers: { "X-OSR-Token": token } });
  assert.equal(r.json.paired, true);
  assert.ok("providers" in r.json);
  const bearer = await req("GET", "/api/ai/health", { headers: { Authorization: "Bearer " + token } });
  assert.equal(bearer.json.paired, true);
  const wrong = await req("GET", "/api/ai/health", { headers: { "X-OSR-Token": token.slice(0, -2) + "xx" } });
  assert.equal(wrong.status, 401);
});

test("allowed AnkiConnect actions pass through, rebuilt", async () => {
  ankiSeen.length = 0;
  const r = await req("POST", "/api/ankiconnect", { body: { action: "deckNames", version: 6, extra: "x" }, headers: { "X-OSR-Token": token } });
  assert.equal(r.status, 200);
  assert.deepEqual(ankiSeen[0], { action: "deckNames", version: 6, params: {} });
  const m = await req("POST", "/api/ankiconnect", { body: { action: "storeMediaFile", params: { filename: "a.png", data: "AAAA" } }, headers: { "X-OSR-Token": token } });
  assert.equal(m.status, 200);
  // the card sync's actions
  const cardSync = [
    { action: "insertReviews", params: { reviews: [[1700000000000, 1, -1, 3, 4, -60, 0, 5000, 0]] } },
    { action: "getReviewsOfCards", params: { cards: [1] } },
    { action: "setDueDate", params: { cards: [1], days: "12" } },
    { action: "setSpecificValueOfCard", params: { card: 1, keys: ["ivl", "reps", "lapses"], newValues: [3, 4, 0], warning_check: true } },
    { action: "setSpecificValueOfCard", params: { card: 1, keys: ["flags"], newValues: [2] } },
    { action: "forgetCards", params: { cards: [1] } },
    { action: "changeDeck", params: { cards: [1], deck: "A::B" } },
    { action: "deleteDecks", params: { decks: ["Old"], cardsToo: true } },
    { action: "setDeckConfigId", params: { decks: ["A"], configId: 1 } },
    { action: "notesInfo", params: { notes: [1] } },
  ];
  for (const b of cardSync) {
    const r2 = await req("POST", "/api/ankiconnect", { body: b, headers: { "X-OSR-Token": token } });
    assert.equal(r2.status, 200, JSON.stringify(b));
  }
});

test("dangerous AnkiConnect actions and params are refused", async () => {
  ankiSeen.length = 0;
  const bad = [
    { action: "multi", params: { actions: [{ action: "deckNames" }] } },
    { action: "importPackage", params: { path: "/tmp/x.apkg" } },
    { action: "retrieveMediaFile", params: { filename: "a.png" } },
    { action: "guiBrowse", params: { query: "" } },
    { action: "requestPermission" },
    { action: "__proto__" },
    { action: "toString" },
    { action: "storeMediaFile", params: { filename: "a.png", path: "/etc/passwd" } },
    { action: "storeMediaFile", params: { filename: "a.png", url: "http://169.254.169.254/" } },
    { action: "storeMediaFile", params: { filename: "../../evil.py", data: "AA" } },
    { action: "addNote", params: { note: { deckName: "D", modelName: "Basic", fields: {}, picture: [{ path: "/etc/passwd", filename: "x", fields: ["Front"] }] } } },
    { action: "deckNames", params: [] },
    { action: "setSpecificValueOfCard", params: { card: 1, keys: ["custom_data"], newValues: ["{}"] } },
    { action: "setSpecificValueOfCard", params: { card: 1, keys: ["due"], newValues: [5] } },
    { action: "setDueDate", params: { cards: [1], days: "3-7; drop" } },
    { action: "insertReviews", params: { reviews: "x" } },
  ];
  for (const b of bad) {
    const r = await req("POST", "/api/ankiconnect", { body: b, headers: { "X-OSR-Token": token } });
    assert.equal(r.status, 403, JSON.stringify(b));
  }
  assert.equal(ankiSeen.length, 0);
});

test("model names that could inject into a shell are refused", async () => {
  const r = await req("POST", "/api/ai/ask", { body: { provider: "claude", model: "x & calc", prompt: "hi" }, headers: { "X-OSR-Token": token } });
  assert.equal(r.status, 400);
});

test("a model name can never read as a command-line flag", async () => {
  for (const model of ["--dangerously-skip-permissions", "-p", ".hidden", "/etc"]) {
    const r = await req("POST", "/api/ai/ask", { body: { provider: "claude", model, prompt: "hi" }, headers: { "X-OSR-Token": token } });
    assert.equal(r.status, 400, model);
  }
});

test("a code typed into the app pairs even when the prompt came from an endpoint URL", async () => {
  // bridgeFetch's 401 prompt hands pairBridge the URL that failed (e.g. .../api/ai/health);
  // pairing must still go to the bridge's own /api/pair.
  const minted = await req("POST", "/api/pair/new", { body: {}, headers: { "X-OSR-Token": token } });
  assert.equal(minted.status, 200);
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    const { pairBridge, getBridgeToken } = await import("./src/bridge_auth.js");
    const endpoint = `http://127.0.0.1:${port}/api/ai/health`;
    assert.equal(await pairBridge(endpoint, minted.json.code), true);
    const typed = getBridgeToken(endpoint);
    assert.ok(typed && typed !== token);
    const health = await req("GET", "/api/ai/health", { headers: { "X-OSR-Token": typed } });
    assert.equal(health.status, 200);
  } finally {
    delete globalThis.localStorage;
  }
});

test("a paired device can mint a code for a phone; 5 wrong guesses kill it", async () => {
  const r = await req("POST", "/api/pair/new", { body: {}, headers: { "X-OSR-Token": token } });
  assert.equal(r.status, 200);
  for (let i = 0; i < 5; i++) await req("POST", "/api/pair", { body: { code: "ZZZZ-ZZZ" + i } });
  const late = await req("POST", "/api/pair", { body: { code: r.json.code } });
  assert.equal(late.status, 410);
});

test("the app page itself is still served without a token", async () => {
  const r = await req("GET", "/");
  assert.ok(r.status === 200 || r.status === 404); // 404 when Socratic Review.html isn't next to the bridge
  assert.equal(r.headers["x-content-type-options"], "nosniff");
});

test("hashed page files are cached for good, compressed, and confined to web/assets", async (t) => {
  const web = path.join(path.dirname(BRIDGE), "web");
  const page = path.join(web, "index.html");
  if (!fs.existsSync(page) || !fs.existsSync(path.join(web, "assets"))) return t.skip("build the hosted page first (companion/build/build.mjs)");
  const refs = [...fs.readFileSync(page, "utf8").matchAll(/<script src="(assets\/[\w.-]+\.js)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4, "index.html loads its scripts from assets/: " + refs);
  for (const rel of refs) {
    const r = await req("GET", "/" + rel, { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(r.status, 200, rel);
    assert.match(r.headers["cache-control"], /immutable/);
    assert.equal(r.headers["content-encoding"], "gzip");
    assert.match(r.headers["content-type"], /javascript/);
  }
  const plain = await req("GET", "/" + refs[0]);
  assert.equal(plain.text, fs.readFileSync(path.join(web, refs[0]), "utf8"));
  for (const bad of ["/assets/../index.html", "/assets/%2e%2e%2fsw.js", "/assets/nope.js", "/assets/.hidden"]) {
    assert.notEqual((await req("GET", bad)).headers["cache-control"], "public, max-age=31536000, immutable", bad);
  }
  const top = await req("GET", "/");
  assert.match(top.headers["cache-control"], /no-cache/);
});

// End-to-end test: HTML app (OSRSync + OSRBridgeAnki) <-> socratic-bridge.mjs <-> anki-headless.py <-> real anki.syncserver
// Run: OSR_ANKI_PY=/Applications/Anki.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3 \
//      OSR_ANKI_PYTHONPATH=/Applications/Anki.app/Contents/Resources/app_packages \
//      node --test anki-socratic/companion/build/test_headless_ankiweb.mjs
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const BUILD_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(BUILD_DIR, "..", "dist");
const CLAUDE_APP = path.resolve(BUILD_DIR, "..", "..", "claude-app");
const BRIDGE = path.join(DIST_DIR, "socratic-bridge.mjs");
const HEADLESS = path.join(DIST_DIR, "anki-headless.py");

const ANKI_PY =
  process.env.OSR_ANKI_PY ||
  "/Applications/Anki.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3";
const ANKI_PYPATH =
  process.env.OSR_ANKI_PYTHONPATH ??
  (fs.existsSync("/Applications/Anki.app/Contents/Resources/app_packages")
    ? "/Applications/Anki.app/Contents/Resources/app_packages"
    : "");

function freePort() {
  return new Promise((resolve) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function pyEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  if (ANKI_PYPATH) {
    env.OSR_ANKI_PYTHONPATH = ANKI_PYPATH;
    env.PYTHONPATH = ANKI_PYPATH + (env.PYTHONPATH ? path.delimiter + env.PYTHONPATH : "");
  }
  return env;
}

function runPy(code, extraEnv = {}) {
  return execFileSync(ANKI_PY, ["-c", code], {
    env: pyEnv(extraEnv),
    encoding: "utf8",
    timeout: 30000,
  }).trim();
}

function req(port, method, p, { body, headers = {} } = {}) {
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

let tmpDir, syncDir, macDir, vmStateDir, syncPort, bridgePort, syncSrv, bridgeProc, pairCode, token;
let bridgeOut = "";

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-headless-anki-"));
  syncDir = path.join(tmpDir, "syncserver");
  macDir = path.join(tmpDir, "mac-anki");
  vmStateDir = path.join(tmpDir, "vm-state");
  fs.mkdirSync(syncDir, { recursive: true });
  fs.mkdirSync(macDir, { recursive: true });
  fs.mkdirSync(vmStateDir, { recursive: true });

  syncPort = await freePort();
  syncSrv = spawn(ANKI_PY, ["-m", "anki.syncserver"], {
    env: pyEnv({
      SYNC_HOST: "127.0.0.1",
      SYNC_PORT: String(syncPort),
      SYNC_BASE: syncDir,
      SYNC_USER1: "tester:secret123",
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Wait until syncserver listens
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(`http://127.0.0.1:${syncPort}/`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  // Seed "Mac Anki" collection and upload to syncserver
  const endpoint = `http://127.0.0.1:${syncPort}/`;
  runPy(`
import os
from anki.collection import Collection
col = Collection(${JSON.stringify(path.join(macDir, "collection.anki2"))})
try:
    did = col.decks.id("Biology::Cells")
    m = col.models.by_name("Basic")
    for front, back in [("Powerhouse of cell?", "Mitochondria"), ("Site of protein synthesis?", "Ribosome")]:
        n = col.new_note(m)
        n["Front"] = front
        n["Back"] = back
        col.add_note(n, did)
    auth = col.sync_login("tester", "secret123", ${JSON.stringify(endpoint)})
    out = col.sync_collection(auth, False)
    col.close_for_full_sync()
    col.full_upload_or_download(auth=auth, server_usn=out.server_media_usn, upload=True)
    col.reopen(after_full_sync=True)
finally:
    col.close()
`);

  // One-time login on the VM using anki-headless.py
  const loginOut = execFileSync(ANKI_PY, [HEADLESS, "login", "--endpoint", endpoint], {
    env: pyEnv({
      OSR_STATE_DIR: vmStateDir,
      ANKIWEB_USER: "tester",
      ANKIWEB_PASS: "secret123",
    }),
    encoding: "utf8",
    timeout: 30000,
  });
  assert.match(loginOut, /Signed in as tester/);
  assert.match(loginOut, /2 notes, 2 cards/);

  // Password must NEVER be written to disk, and auth file must be 0600
  const authPath = path.join(vmStateDir, "ankiweb-auth.json");
  const authText = fs.readFileSync(authPath, "utf8");
  assert.ok(!authText.includes("secret123"), "AnkiWeb password must never be stored on disk");
  assert.ok(JSON.parse(authText).hkey, "AnkiWeb hkey sync token must be stored");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(authPath).mode & 0o777, 0o600);
  }

  // Start socratic-bridge.mjs pointing at vmStateDir
  bridgePort = await freePort();
  bridgeProc = spawn(process.execPath, [BRIDGE], {
    env: pyEnv({
      OSR_PORT: String(bridgePort),
      OSR_STATE_DIR: vmStateDir,
      OSR_ANKI_PYTHON: ANKI_PY,
      OSR_HOST: "",
      ANKIWEB_ENDPOINT: endpoint, // the stand-in AnkiWeb, also for signing in from the app
    }),
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("bridge did not start:\n" + bridgeOut)), 10000);
    bridgeProc.stdout.on("data", (d) => {
      bridgeOut += d;
      const m = /Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(bridgeOut);
      if (m) { pairCode = m[1]; clearTimeout(t); resolve(); }
    });
    bridgeProc.stderr.on("data", (d) => (bridgeOut += d));
  });

  const pairRes = await req(bridgePort, "POST", "/api/pair", {
    body: { code: pairCode, label: "Headless Test" },
    headers: { Origin: `http://127.0.0.1:${bridgePort}` },
  });
  assert.equal(pairRes.status, 200);
  token = pairRes.json.token;
});

test.after(() => {
  try { bridgeProc && bridgeProc.kill("SIGTERM"); } catch {}
  try { syncSrv && syncSrv.kill("SIGTERM"); } catch {}
  try { tmpDir && fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test("bridge enforces pairing & tool allowlist on /api/anki/*", async () => {
  const unauthStatus = await req(bridgePort, "GET", "/api/anki/status");
  assert.equal(unauthStatus.status, 401);
  const unauthCall = await req(bridgePort, "POST", "/api/anki/call", { body: { tool: "status" } });
  assert.equal(unauthCall.status, 401);

  const badTool = await req(bridgePort, "POST", "/api/anki/call", {
    body: { tool: "exec", input: {} },
    headers: { "X-OSR-Token": token },
  });
  assert.equal(badTool.status, 403);

  const health = await req(bridgePort, "GET", "/api/ai/health", { headers: { "X-OSR-Token": token } });
  assert.equal(health.status, 200);
  assert.equal(health.json.ankiHeadless.available, true);
  assert.equal(health.json.ankiHeadless.loggedIn, true);
  assert.equal(health.json.ankiHeadless.user, "tester");
});

// The HTML app's sync, wired to the bridge. `desktop`: as the page inside the Mac app.
async function openApp({ desktop = false } = {}) {
  // Bundle sync_adapters.js with esbuild just like the HTML app does
  const adapterCode = (
    await esbuild.build({
      entryPoints: [path.join(BUILD_DIR, "src", "sync_adapters.js")],
      bundle: true,
      format: "iife",
      platform: "browser",
      write: false,
    })
  ).outputFiles[0].text;

  const baseUrl = `http://127.0.0.1:${bridgePort}`;
  const storage = new Map();
  storage.set("osr.bridgeToken:" + baseUrl, token);

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    URL,
    Headers,
    AbortController,
    fetch: globalThis.fetch,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    location: { protocol: "http:", hostname: "127.0.0.1", origin: baseUrl, href: baseUrl + "/" },
    claudeUse: () => Promise.resolve(null),
    OSRStore: { saveAll: () => {} },
  };
  if (desktop) sandbox.webkit = { messageHandlers: { socrates: {} } };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  vm.runInContext(fs.readFileSync(path.join(CLAUDE_APP, "js", "core.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(CLAUDE_APP, "js", "sync.js"), "utf8"), sandbox);
  vm.runInContext(adapterCode, sandbox);
  sandbox.OSRInstallSyncAdapters();

  const col = new sandbox.OSRCore.Col();
  col.d.settings = { syncMethod: "auto", aiBridgeUrl: baseUrl };
  const app = {
    col,
    changed: () => {},
    mediaData: () => Promise.resolve(null),
  };
  const sync = new sandbox.OSRSync(app);
  return { sandbox, col, sync };
}

test("HTML OSRSync + OSRBridgeAnki runs full two-way lossless sync with AnkiWeb", async () => {
  const { col, sync } = await openApp();

  // 1. Auto-detect picks bridge-anki
  const connected = await sync.connect();
  assert.equal(connected, true);
  assert.equal(sync.backend, "bridge-anki");

  // 2. Initial pull brings the 2 AnkiWeb notes into the HTML app
  const r1 = await sync.run({ ankiweb: true });
  assert.match(r1.ankiweb, /Synced with AnkiWeb/);
  const pulled = col.d.notes.filter((n) => !n.example);
  assert.equal(pulled.length, 2);

  // 3. In the HTML app: review card 1, edit card 2, and add a new note
  const n1 = pulled.find((n) => n.f[0].includes("Powerhouse"));
  const n2 = pulled.find((n) => n.f[0].includes("protein"));
  assert.ok(n1 && n2);
  const c1 = col.cardsOf[n1.id][0];
  col.answer(c1, 3, 4200);
  n2.f[1] = "Ribosome (edited in Socrates)";
  n2.fdirty = 1;
  n2.dirty = 1;
  n2.mod = Math.floor(Date.now() / 1000);
  const bioDeck = col.d.decks.find((d) => d.name === "Biology::Cells");
  assert.ok(bioDeck);
  col.addNote(n1.mid, ["What is ATP?", "Energy currency of the cell"], bioDeck.id, ["biochem"]);

  // 4. Sync HTML app -> VM bridge -> AnkiWeb
  const r2 = await sync.run({ ankiweb: true });
  assert.equal(r2.push.reviews, 1);
  assert.match(r2.ankiweb, /Synced with AnkiWeb/);
  assert.equal(sync.pendingCount(), 0);

  // 5. Sync "Mac Anki" down from AnkiWeb and verify EVERY change arrived!
  const endpoint = `http://127.0.0.1:${syncPort}/`;
  // Some Anki versions also write timing diagnostics to stdout.
  const output = runPy(`
import json
from anki.collection import Collection
col = Collection(${JSON.stringify(path.join(macDir, "collection.anki2"))})
try:
    auth = col.sync_login("tester", "secret123", ${JSON.stringify(endpoint)})
    col.sync_collection(auth, False)
    notes = []
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        notes.append({"f": list(n.fields), "tags": list(n.tags), "reps": [c.reps for c in n.cards()]})
    rev_count = col.db.scalar("select count() from revlog")
    # Also add a new note on Mac Anki and sync UP to AnkiWeb
    did = col.decks.id("Biology::Cells")
    m = col.models.by_name("Basic")
    n = col.new_note(m)
    n["Front"] = "From Mac Anki"
    n["Back"] = "Synced via AnkiWeb"
    col.add_note(n, did)
    col.sync_collection(auth, False)
    print("MAC_STATE=" + json.dumps({"notes": notes, "revCount": rev_count}))
finally:
    col.close()
`);
  const stateLine = output.split(/\r?\n/).find(line => line.startsWith("MAC_STATE="));
  assert.ok(stateLine, "Anki returned no collection state");
  const macState = JSON.parse(stateLine.slice("MAC_STATE=".length));

  assert.equal(macState.notes.length, 3);
  assert.equal(macState.revCount, 1);
  assert.ok(macState.notes.some((n) => n.f[0] === "What is ATP?" && n.tags.includes("biochem")));
  assert.ok(macState.notes.some((n) => n.f[1] === "Ribosome (edited in Socrates)"));
  assert.ok(macState.notes.some((n) => n.f[0] === "Powerhouse of cell?" && n.reps[0] === 1));

  // 6. Sync HTML app again — verify "From Mac Anki" flows AnkiWeb -> VM -> HTML app!
  const r3 = await sync.run({ ankiweb: true });
  assert.match(r3.ankiweb, /Synced with AnkiWeb/);
  assert.equal(col.d.notes.filter((n) => !n.example).length, 4);
  assert.ok(col.d.notes.some((n) => n.f[0] === "From Mac Anki" && n.f[1] === "Synced via AnkiWeb"));
});

test("Mac app: moving to AnkiWeb from another sync method loses no cards", async () => {
  const { col, sync } = await openApp({ desktop: true });
  // As an earlier AnkiConnect or AnkiMCP sync leaves things: a card Anki has but AnkiWeb doesn't
  // yet, and a last-sync mark newer than everything on AnkiWeb.
  col.d.settings.syncMethod = "ankimcp";
  col.d.sync.last = Math.floor(Date.now() / 1000) + 60;
  const deck = { id: 1700000000001, anki: 1700000000001, name: "Only in Anki", conf: "a1" };
  col.d.decks.push(deck);
  col.reindex();
  const note = col.addNote("basic", ["Not on AnkiWeb yet", "Still here"], deck.id, []);
  note.anki = 1700000000002;
  delete note.dirty; delete note.fdirty;
  col.d.cards.filter((c) => c.nid === note.id).forEach((c) => { c.anki = 1700000000003; delete c.dirty; });
  col.reindex();

  await sync.run({});
  assert.equal(sync.backend, "bridge-anki");
  const fronts = () => col.d.notes.filter((n) => !n.example).map((n) => n.f[0]);
  assert.ok(fronts().includes("Powerhouse of cell?"), "AnkiWeb's older cards arrive: " + fronts());
  assert.ok(fronts().includes("Not on AnkiWeb yet"), "the card AnkiWeb doesn't have stays");

  // and stays through the next syncs, in its own deck
  await sync.run({});
  assert.ok(fronts().includes("Not on AnkiWeb yet"));
  const kept = col.d.notes.find((n) => n.f[0] === "Not on AnkiWeb yet");
  assert.equal(col.deck[col.cardsOf[kept.id][0].did].name, "Only in Anki");

  // A card deleted in Anki after that is still deleted here
  const gone = col.d.notes.find((n) => n.f[0] === "From Mac Anki");
  assert.ok(gone);
  runPy(`
from anki.collection import Collection
col = Collection(${JSON.stringify(path.join(macDir, "collection.anki2"))})
try:
    auth = col.sync_login("tester", "secret123", ${JSON.stringify(`http://127.0.0.1:${syncPort}/`)})
    col.sync_collection(auth, False)
    col.remove_notes(col.find_notes('"From Mac Anki"'))
    col.sync_collection(auth, False)
finally:
    col.close()
`);
  await sync.run({});
  assert.ok(!fronts().includes("From Mac Anki"));
  assert.ok(fronts().includes("Not on AnkiWeb yet"));
});

test("signing in to AnkiWeb from the app: own routes, never through /api/anki/call, password never echoed or kept", async () => {
  const auth = { "X-OSR-Token": token };
  const viaCall = await req(bridgePort, "POST", "/api/anki/call", { body: { tool: "login", input: { user: "tester", pass: "secret123" } }, headers: auth });
  assert.equal(viaCall.status, 403);
  const unpaired = await req(bridgePort, "POST", "/api/anki/login", { body: { user: "tester", pass: "secret123" } });
  assert.equal(unpaired.status, 401);

  const out = await req(bridgePort, "POST", "/api/anki/logout", { body: {}, headers: auth });
  assert.equal(out.status, 200);
  let st = await req(bridgePort, "GET", "/api/anki/status", { headers: auth });
  assert.equal(st.json.loggedIn, false);

  const bad = await req(bridgePort, "POST", "/api/anki/login", { body: { user: "tester", pass: "wrong-pass-xyz" }, headers: auth });
  assert.equal(bad.status, 400);
  assert.ok(!bad.text.includes("wrong-pass-xyz"), "the password must not come back");
  st = await req(bridgePort, "GET", "/api/anki/status", { headers: auth });
  assert.equal(st.json.loggedIn, false);

  const good = await req(bridgePort, "POST", "/api/anki/login", { body: { user: "tester", pass: "secret123" }, headers: auth });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.json.loggedIn, true);
  st = await req(bridgePort, "GET", "/api/anki/status", { headers: auth });
  assert.equal(st.json.loggedIn, true);
  assert.equal(st.json.user, "tester");
  const authText = fs.readFileSync(path.join(tmpDir, fs.readdirSync(tmpDir).find((d) => fs.existsSync(path.join(tmpDir, d, "ankiweb-auth.json"))), "ankiweb-auth.json"), "utf8");
  assert.ok(!authText.includes("secret123"));
  const down = await req(bridgePort, "POST", "/api/anki/call", { body: { tool: "sync_down", input: {} }, headers: auth });
  assert.equal(down.status, 200, down.text);
  assert.equal(down.json.ok, true);
  assert.ok(!bridgeOut.includes("secret123") && !bridgeOut.includes("wrong-pass-xyz"), "the bridge must not log passwords");
});

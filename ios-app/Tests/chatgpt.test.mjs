// Runs the app's real ChatGPT sign-in code (built as a Mac command line tool) against a small
// stand-in for OpenAI on this computer. No OpenAI account or network is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";

const PLAN = "chatgpt.tokens.use.direct";
const mode = { scope: PLAN, nonce: null, error: null, clientId: "oaiapp_1", reject401: false, refreshError: null, delay: 0 };
const log = [];
let pending = null, refresh = null, access = null, n = 0, base;

const server = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const url = new URL(req.url, base), form = new URLSearchParams(body);
  const json = (status, o) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  log.push({ path: url.pathname, form: Object.fromEntries(form), query: Object.fromEntries(url.searchParams), auth: req.headers.authorization, body });
  if (url.pathname === "/api/accounts/authorize") {
    const q = Object.fromEntries(url.searchParams);
    pending = { ...q, code: "code-" + ++n };
    const back = new URL(q.redirect_uri);
    const fields = mode.error ? { state: q.state, error: mode.error } : { state: q.state, code: pending.code, client_id: mode.clientId };
    back.search = new URLSearchParams(fields);
    res.writeHead(302, { location: back.href });
    return res.end();
  }
  if (url.pathname === "/api/accounts/oauth/token") {
    const issue = extra => {
      access = "access-" + ++n; refresh = "refresh-" + n;
      json(200, { access_token: access, refresh_token: refresh, expires_in: 3600, token_type: "Bearer", scope: "openid " + mode.scope, ...extra });
    };
    if (form.get("grant_type") === "authorization_code") {
      const challenge = createHash("sha256").update(form.get("code_verifier")).digest("base64url");
      if (form.get("code") !== pending.code || challenge !== pending.code_challenge || form.get("redirect_uri") !== pending.redirect_uri) return json(400, { error: "invalid_grant" });
      const claims = { iss: base, aud: form.get("client_id"), sub: "user", email: "é+test@example.invalid", nonce: mode.nonce ?? pending.nonce, exp: Date.now() / 1000 + 600 };
      return issue({ id_token: ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".") });
    }
    await new Promise(r => setTimeout(r, mode.delay));
    if (mode.refreshError) return json(400, { error: mode.refreshError });
    if (form.get("refresh_token") !== refresh) return json(400, { error: "refresh_token_reused" });
    return issue({});
  }
  if (url.pathname === "/api/accounts/oauth/revoke") { res.writeHead(200); return res.end(); }
  if (mode.reject401) { mode.reject401 = false; return json(401, {}); }
  if (req.headers.authorization !== "Bearer " + access) return json(401, {});
  json(200, { models: [] });
}).listen(0, "127.0.0.1");
await new Promise(r => server.once("listening", r));
base = "http://127.0.0.1:" + server.address().port;

const tool = spawn(process.env.CHATGPT_HARNESS, [base], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: tool.stdout })[Symbol.asyncIterator]();
const run = async (what, more = {}) => {
  tool.stdin.write(JSON.stringify({ do: what, ...more }) + "\n");
  const line = await lines.next();
  if (line.done) throw Error("The sign-in tool stopped during " + what);
  return JSON.parse(line.value);
};
const kill = setTimeout(() => { console.error("Timed out"); process.exit(1); }, 90_000);
const count = path => log.filter(x => x.path === path).length;
const get = { method: "GET", url: base + "/v1/models" };

try {
  // Closing the sheet, saying no, and a declined plan leave you signed out.
  assert.equal((await run("close")).ok, false);
  mode.error = "access_denied";
  assert.equal((await run("connect")).ok, false);
  mode.error = null; mode.scope = "profile";
  assert.match((await run("connect")).error, /didn't allow/);
  assert.equal((await run("status")).connected, false);
  mode.scope = PLAN; mode.nonce = "someone-else";
  assert.match((await run("connect")).error, /didn't check out/);
  mode.nonce = null;
  assert.match((await run("request", get)).error, /Sign in with ChatGPT/);

  const signIns = log.filter(x => x.path === "/api/accounts/authorize").map(x => x.query);
  assert.equal(signIns[0].client_id, "dynamic_agent_client");
  assert.equal(signIns[0].agent_name_hint, "Neurogenesis");
  assert.match(signIns[0].redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert(signIns[0].scope.split(" ").includes(PLAN));
  const last = signIns.at(-1);
  assert.equal(last.client_id, "oaiapp_1", "the registered client is used again");
  assert.equal(last.agent_name_hint, undefined);
  assert.equal(last.ext_agent_host_id, signIns[0].ext_agent_host_id);
  assert.notEqual(last.state, signIns[0].state);

  mode.clientId = "oaiapp_other";
  assert.match((await run("connect")).error, /didn't return what this app needs/);
  mode.clientId = "oaiapp_1";
  assert.equal((await run("connect")).ok, true);
  assert.deepEqual(await run("status"), { connected: true, email: "é+test@example.invalid" });

  // Requests: allowed addresses only, one retry after a 401, one refresh at a time.
  assert.equal((await run("request", get)).status, 200);
  for (const bad of [{ method: "GET", url: base + "/v1/files" }, { method: "POST", url: "https://example.invalid/v1/responses" }, { method: "DELETE", url: base + "/v1/models" }])
    assert.match((await run("request", bad)).error, /doesn't send that request/);
  mode.reject401 = true;
  assert.equal((await run("request", get)).status, 200);
  await run("expire");
  mode.delay = 200;
  const before = count("/api/accounts/oauth/token");
  assert.deepEqual(await run("two"), { a: 200, b: 200 });
  assert.equal(count("/api/accounts/oauth/token"), before + 1);
  mode.refreshError = "server_error";
  await run("expire");
  assert.match((await run("request", get)).error, /failed/);
  assert.equal((await run("status")).connected, true, "a passing fault keeps the sign-in");
  mode.refreshError = "refresh_token_expired";
  assert.match((await run("request", get)).error, /expired/);
  assert.equal((await run("status")).connected, false);
  mode.refreshError = null;

  assert.equal((await run("connect")).ok, true);
  assert.equal((await run("disconnect")).revoked, true);
  assert.equal(log.at(-1).form.token_type_hint, "refresh_token");
  const kept = JSON.parse((await run("saved")).saved);
  assert.deepEqual(Object.keys(kept).sort(), ["client_id", "host_id"]);
  console.log("ChatGPT sign-in, refresh, limits on addresses and sign-out passed");
} finally {
  clearTimeout(kill);
  tool.kill();
  server.close();
}

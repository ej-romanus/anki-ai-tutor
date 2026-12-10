#!/usr/bin/env node
// Socratic Review — Cross-Platform (macOS + Windows) Companion Bridge for Desktop & iOS
// Runs Claude, Gemini, and ChatGPT in the background via your existing signed-in CLIs
// (zero API keys / zero API billing) with per-provider effort levels, serves Socratic Review.html
// over localhost + Wi-Fi LAN (+ Tailscale for iOS anywhere), and proxies AnkiConnect.

import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import zlib from "zlib";
import crypto from "crypto";
import { spawn, execFileSync, execFile } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_WIN = process.platform === "win32";
const PORT = Number(process.env.OSR_PORT || 18765);
const HOST = process.env.OSR_HOST || "0.0.0.0";
const STANDALONE_HTML = path.join(__dirname, "Socratic Review.html");
const APP_DIR = path.resolve(__dirname, "../socratic-review-app");
const ANKICONNECT_URL = process.env.ANKICONNECT_URL || "http://127.0.0.1:8765";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

// Always strip API billing env vars so CLIs use OAuth / subscription login, never API billing
const BILLING_ENV_VARS = new Set([
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
]);

function cleanEnv(extraPathDir) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!BILLING_ENV_VARS.has(k)) env[k] = v;
  }
  const extra = IS_WIN
    ? [
        extraPathDir,
        path.join(os.homedir(), ".local", "bin"),
        process.env.APPDATA && path.join(process.env.APPDATA, "npm"),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"),
      ].filter(Boolean)
    : [
        extraPathDir,
        path.join(os.homedir(), ".local/bin"),
        path.join(os.homedir(), ".npm-global/bin"),
        path.join(os.homedir(), ".local/node/bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
      ].filter(Boolean);
  const pathKey = IS_WIN ? (Object.keys(env).find((k) => k.toLowerCase() === "path") || "Path") : "PATH";
  env[pathKey] = [...new Set(extra.concat((env[pathKey] || "").split(path.delimiter)))].join(path.delimiter);
  env.GEMINI_CLI_TRUST_WORKSPACE = "true";
  return env;
}

function findBin(name, unixCandidates, winCandidates) {
  const list = IS_WIN ? winCandidates : unixCandidates;
  for (const c of list) {
    if (!c) continue;
    const expanded = c.startsWith("~/") ? path.join(os.homedir(), c.slice(2)) : c;
    if (fs.existsSync(expanded)) return expanded;
  }
  // Fallback to PATH lookup
  try {
    const out = execFileSync(IS_WIN ? "where.exe" : "which", [name], {
      env: cleanEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out) return out.split(/\r?\n/)[0].trim();
  } catch {}
  return null;
}

let cachedClis = null;
let cachedClisAt = 0;
const CLI_CACHE_TTL_MS = 45000;

function detectCLIs(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedClis && now - cachedClisAt < CLI_CACHE_TTL_MS) {
    return cachedClis;
  }
  const appData = process.env.APPDATA || "";
  const localApp = process.env.LOCALAPPDATA || "";
  cachedClis = {
    agy: findBin(
      "agy",
      ["~/.local/bin/agy", "/opt/homebrew/bin/agy", "/usr/local/bin/agy"],
      [path.join(os.homedir(), ".local", "bin", "agy.exe"), path.join(localApp, "Programs", "Antigravity", "agy.exe")]
    ),
    claude: findBin(
      "claude",
      ["~/.local/bin/claude", "~/.npm-global/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
      [path.join(os.homedir(), ".local", "bin", "claude.exe"), path.join(appData, "npm", "claude.cmd")]
    ),
    codex: findBin(
      "codex",
      [
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "~/.local/bin/codex",
        "~/.npm-global/bin/codex",
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
      ],
      [path.join(appData, "npm", "codex.cmd"), path.join(localApp, "Programs", "codex", "codex.exe")]
    ),
    gemini: findBin(
      "gemini",
      ["~/.local/bin/gemini", "~/.npm-global/bin/gemini", "/opt/homebrew/bin/gemini", "/usr/local/bin/gemini"],
      [path.join(appData, "npm", "gemini.cmd"), path.join(localApp, "Programs", "gemini", "gemini.exe")]
    ),
  };
  cachedClisAt = now;
  return cachedClis;
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal && !net.address.startsWith("100.")) return net.address;
    }
  }
  return "127.0.0.1";
}

function getTailscaleIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal && net.address.startsWith("100.")) return net.address;
    }
  }
  return null;
}

let cachedTsDns = null;
let cachedTsDnsAt = 0;
let tsDnsProbing = false;

function refreshTailscaleHttpsUrl() {
  if (tsDnsProbing) return;
  tsDnsProbing = true;
  execFile("tailscale", ["status", "--json"], { env: cleanEnv(), timeout: 2000 }, (err, stdout) => {
    tsDnsProbing = false;
    cachedTsDnsAt = Date.now();
    if (err || !stdout) return;
    try {
      const st = JSON.parse(stdout);
      const dns = st && st.Self && st.Self.DNSName ? String(st.Self.DNSName).replace(/\.$/, "") : "";
      if (dns) cachedTsDns = `https://${dns}`;
    } catch {}
  });
}

function getTailscaleHttpsUrl() {
  if (cachedTsDns) return cachedTsDns;
  if (Date.now() - cachedTsDnsAt > 60000) refreshTailscaleHttpsUrl();
  return cachedTsDns;
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (IS_WIN) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
      const t = setTimeout(() => {
        try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
      }, 3000);
      if (t.unref) t.unref();
    }
  } catch {}
}

const MAX_PROC_OUTPUT = 2 * 1024 * 1024;

function runProc(bin, args, stdinText, timeoutMs = 120000, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new Error("Request cancelled."));
      return;
    }
    const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "osr-ai-"));
    const child = spawn(bin, args, {
      cwd: workdir,
      env: cleanEnv(path.dirname(bin)),
      shell: IS_WIN && /\.(cmd|bat)$/i.test(bin),
      detached: !IS_WIN,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let done = false;
    const cleanupDir = () => {
      try { fs.rmSync(workdir, { recursive: true, force: true }); } catch {}
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killProcessTree(child);
      reject(new Error("Request cancelled."));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        if (signal) signal.removeEventListener("abort", onAbort);
        killProcessTree(child);
        reject(new Error("The AI took too long to answer (" + Math.round(timeoutMs / 1000) + "s)."));
      }
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      if (stdout.length < MAX_PROC_OUTPUT) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < MAX_PROC_OUTPUT) stderr += d.toString("utf8");
    });
    child.stdin.on("error", () => {});
    child.on("error", (err) => {
      if (err && err.code === "ENOENT") cachedClis = null;
      cleanupDir();
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(new Error("Could not start " + path.basename(bin) + ": " + err.message));
    });
    child.on("close", (code) => {
      cleanupDir();
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, cleanup: () => {} });
    });
    if (stdinText != null) child.stdin.write(stdinText);
    child.stdin.end();
  });
}

function parseJsonLineOrBlob(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  try {
    const o = JSON.parse(s);
    if (o && typeof o === "object") return o;
  } catch {}
  for (const line of s.split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (t.startsWith("{") && t.endsWith("}")) {
      try {
        const o = JSON.parse(t);
        if (o && typeof o === "object") return o;
      } catch {}
    }
  }
  return null;
}

function extractText(obj, rawStdout) {
  if (obj && typeof obj === "object") {
    if (typeof obj.result === "string") return obj.result;
    if (typeof obj.response === "string") return obj.response;
    if (typeof obj.text === "string") return obj.text;
    if (typeof obj.output === "string") return obj.output;
    if (obj.structured_output && typeof obj.structured_output === "object") return JSON.stringify(obj.structured_output);
    if (obj.message && typeof obj.message === "string") return JSON.stringify(obj);
  }
  return String(rawStdout || "").trim();
}

function normEffort(effort, allowed) {
  const e = String(effort || "medium").toLowerCase();
  if (allowed.includes(e)) return e;
  if (e === "max") {
    if (allowed.includes("xhigh")) return "xhigh";
    if (allowed.includes("high")) return "high";
  }
  if (e === "xhigh" && allowed.includes("high")) return "high";
  return "medium";
}

async function runAgy(bin, baseModel, effort, prompt, signal) {
  const eff = normEffort(effort, ["low", "medium", "high", "xhigh"]);
  // agy model names include the effort suffix for Claude 5.5 and Gemini 4 models
  let agyModel = baseModel;
  if (/^(claude-(opus|sonnet|haiku)-5-5|gemini-4-(neon|carbon|hydrogen))$/.test(baseModel)) {
    const suffix = baseModel === "gemini-4-neon" ? eff : (eff === "xhigh" ? "high" : eff);
    agyModel = baseModel + "-" + suffix;
  }
  const args = ["-p", prompt, "--output-format", "json", "--disable-slash-commands", "--model", agyModel, "--effort", eff];
  const res = await runProc(bin, args, null, 120000, signal);
  const obj = parseJsonLineOrBlob(res.stdout);
  if (obj && (obj.is_error || obj.error)) {
    throw new Error(String(obj.result || (obj.error && obj.error.message) || obj.error || "Antigravity CLI error"));
  }
  if (res.code !== 0 && !(obj && (obj.result || obj.response || obj.text))) {
    throw new Error((res.stderr || res.stdout || "Antigravity CLI failed").trim().slice(-300));
  }
  return { text: extractText(obj, res.stdout), modelApplied: agyModel };
}

async function runClaudeCli(bin, model, effort, prompt, signal) {
  const eff = normEffort(effort, ["low", "medium", "high", "xhigh", "max"]);
  const args = ["-p", "--output-format", "json", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--effort", eff];
  if (model && model !== "auto") args.push("--model", model);
  const res = await runProc(bin, args, prompt, 120000, signal);
  const obj = parseJsonLineOrBlob(res.stdout);
  if (obj && (obj.is_error || obj.error)) {
    throw new Error(String(obj.result || (obj.error && obj.error.message) || obj.error || "Claude CLI error"));
  }
  if (res.code !== 0 && !(obj && (obj.result || obj.response || obj.text))) {
    throw new Error((res.stderr || res.stdout || "Claude CLI failed").trim().slice(-300));
  }
  return { text: extractText(obj, res.stdout), modelApplied: (obj && obj.model) || model || "claude" };
}

async function runGeminiCli(bin, model, prompt, signal) {
  const args = ["--skip-trust", "-p", "", "--output-format", "json"];
  if (model && model !== "auto") args.push("--model", model);
  const res = await runProc(bin, args, prompt, 120000, signal);
  const obj = parseJsonLineOrBlob(res.stdout);
  if (obj && (obj.is_error || obj.error)) {
    throw new Error(String((obj.error && obj.error.message) || obj.error || obj.result || "Gemini CLI error"));
  }
  if (res.code !== 0 && !(obj && (obj.result || obj.response || obj.text))) {
    throw new Error((res.stderr || res.stdout || "Gemini CLI failed").trim().slice(-300));
  }
  return { text: extractText(obj, res.stdout), modelApplied: model || "gemini" };
}

async function runCodexCli(bin, model, effort, prompt, signal) {
  const eff = normEffort(effort, ["low", "medium", "high", "xhigh"]);
  const outFile = path.join(os.tmpdir(), "osr-codex-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".txt");
  const args = [
    "exec",
    "--skip-git-repo-check",
    "--ephemeral",
    "-s", "read-only",
    "-c", `model_reasoning_effort="${eff}"`,
    "-o", outFile,
  ];
  if (model && model !== "auto") args.push("-m", model);
  args.push("-");
  try {
    const res = await runProc(bin, args, prompt, 120000, signal);
    let text = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8").trim() : "";
    if (!text) text = String(res.stdout || "").trim();
    if (res.code !== 0 && !text) {
      throw new Error((res.stderr || res.stdout || "ChatGPT CLI failed").trim().slice(-300));
    }
    return { text, modelApplied: (model && model !== "auto" ? model : "chatgpt") + " (" + eff + ")" };
  } finally {
    try { fs.unlinkSync(outFile); } catch {}
  }
}

// Cooldown tracker so if `claude` CLI hits a credit/rate/auth/model limit we don't stall every turn waiting for it
let claudeCooldownUntil = 0;
const CLAUDE_SKIP_RE = /credit|quota|limit|exceeded|usage|exhaust|429|capacity|hit your limit|not logged in|unauthorized|authentication|model.*not found|invalid model/i;

async function askProvider({ provider, model, effort, prompt }, signal) {
  const clis = detectCLIs();
  const p = String(provider || "claude").toLowerCase();
  const m = String(model || "auto").trim();
  const eff = String(effort || "medium").toLowerCase();
  const textPrompt = String(prompt || "");
  if (!textPrompt.trim()) {
    const err = new Error("Empty prompt.");
    err.statusCode = 400;
    throw err;
  }

  // ---- CLAUDE: always try `claude` CLI first; fall back to `agy` if out of credits or unavailable ----
  if (p === "claude") {
    const fallbackAgyModel = /opus/i.test(m) ? "claude-opus-5-5" : "claude-sonnet-5-5";
    const inCooldown = Date.now() < claudeCooldownUntil;

    if (clis.claude && !inCooldown) {
      try {
        const out = await runClaudeCli(clis.claude, m, eff, textPrompt, signal);
        return { ...out, provider: "claude" };
      } catch (e) {
        if (signal && signal.aborted) throw e;
        const msg = String((e && e.message) || e || "");
        if (clis.agy) {
          if (CLAUDE_SKIP_RE.test(msg)) {
            claudeCooldownUntil = Date.now() + 10 * 60 * 1000;
          }
          const out = await runAgy(clis.agy, fallbackAgyModel, eff, textPrompt, signal);
          return { ...out, modelApplied: out.modelApplied + " (fallback)", provider: "claude" };
        }
        throw e;
      }
    }
    if (clis.agy) {
      const out = await runAgy(clis.agy, fallbackAgyModel, eff, textPrompt, signal);
      return { ...out, modelApplied: out.modelApplied + (inCooldown ? " (fallback)" : ""), provider: "claude" };
    }
    throw new Error("Neither Claude CLI nor Antigravity CLI is installed on this computer.");
  }

  // ---- GEMINI: Gemini 4 via agy (with full effort control), or graceful fallback to gemini CLI on Cloud VMs ----
  if (p === "gemini") {
    if (/^gemini-4-/.test(m) || (m === "auto" && clis.agy)) {
      if (clis.agy) {
        const target = m === "auto" ? "gemini-4-neon" : m;
        const out = await runAgy(clis.agy, target, eff, textPrompt, signal);
        return { ...out, provider: "gemini" };
      }
      if (clis.gemini) {
        const mapped = (m === "gemini-4-neon" || m === "gemini-4-carbon") ? "gemini-2.5-pro" : "gemini-2.5-flash";
        const out = await runGeminiCli(clis.gemini, mapped, textPrompt, signal);
        return { ...out, modelApplied: mapped + " (gemini CLI)", provider: "gemini" };
      }
      throw new Error("Gemini CLI is not installed on this server.");
    }
    if (clis.gemini) {
      const out = await runGeminiCli(clis.gemini, m, textPrompt, signal);
      return { ...out, provider: "gemini" };
    }
    if (clis.agy) {
      const out = await runAgy(clis.agy, "gemini-4-neon", eff, textPrompt, signal);
      return { ...out, provider: "gemini" };
    }
    throw new Error("Gemini CLI (gemini) is not installed on this computer.");
  }

  // ---- CHATGPT: via Codex CLI (ChatGPT subscription login, zero API key) with reasoning effort ----
  if (p === "chatgpt" || p === "openai") {
    if (!clis.codex) throw new Error("ChatGPT Codex CLI not found (install ChatGPT desktop app or `npm i -g @openai/codex`).");
    const out = await runCodexCli(clis.codex, m, eff, textPrompt, signal);
    return { ...out, provider: "chatgpt" };
  }

  const err = new Error("Unknown provider: " + p);
  err.statusCode = 400;
  throw err;
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (c) => {
      if (settled) return;
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error("Request too large");
        err.statusCode = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

// Allow localhost, private LAN, Tailscale IPs, *.ts.net, and file:// ("null") origins
const ALLOWED_ORIGIN_RE = /^(null|https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[a-z0-9.-]+\.ts\.net)(:\d+)?)$/i;

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin, Accept-Encoding");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

// Cached + pre-compressed static HTML (huge speedup for iPhone over 5G/Tailscale + 304 Not Modified)
let htmlCache = null;
function getCachedHtml() {
  if (!fs.existsSync(STANDALONE_HTML)) return null;
  const st = fs.statSync(STANDALONE_HTML);
  if (htmlCache && htmlCache.mtimeMs === st.mtimeMs && htmlCache.size === st.size) {
    return htmlCache;
  }
  const raw = fs.readFileSync(STANDALONE_HTML);
  const etag = '"' + crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16) + '"';
  const gzip = zlib.gzipSync(raw, { level: 6 });
  let br = null;
  try {
    br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
  } catch {}
  htmlCache = { mtimeMs: st.mtimeMs, size: st.size, etag, raw, gzip, br };
  return htmlCache;
}

let inFlightAsk = 0;
const MAX_CONCURRENT_ASK = 4;

const server = http.createServer(async (req, res) => {
  setCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
  const url = parsedUrl.pathname;

  if (url === "/api/ai/health") {
    const refresh = parsedUrl.searchParams.get("refresh") === "1";
    const clis = detectCLIs(refresh);
    const lanIp = getLanIp();
    const tsIp = getTailscaleIp();
    const tsHttps = getTailscaleHttpsUrl();
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({
      ok: true,
      platform: process.platform,
      lanUrl: `http://${lanIp}:${PORT}`,
      tailscaleUrl: tsHttps || (tsIp ? `http://${tsIp}:${PORT}` : null),
      tailscaleIpUrl: tsIp ? `http://${tsIp}:${PORT}` : null,
      providers: {
        claude: !!(clis.claude || clis.agy),
        gemini: !!(clis.gemini || clis.agy),
        chatgpt: !!clis.codex,
      },
    }));
    return;
  }

  if (url === "/api/ai/ask" && req.method === "POST") {
    if (inFlightAsk >= MAX_CONCURRENT_ASK) {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Too many concurrent AI requests. Please try again in a moment." }));
      return;
    }
    const ac = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) ac.abort();
    });
    inFlightAsk++;
    try {
      const rawBody = await readBody(req);
      let body;
      try {
        body = JSON.parse(rawBody || "{}");
      } catch {
        const err = new Error("Invalid JSON request body.");
        err.statusCode = 400;
        throw err;
      }
      const out = await askProvider(body, ac.signal);
      if (!res.writableEnded) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out));
      }
    } catch (err) {
      if (!res.writableEnded) {
        const code = (err && err.statusCode) || 500;
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: (err && err.message) || String(err) }));
      }
    } finally {
      inFlightAsk = Math.max(0, inFlightAsk - 1);
    }
    return;
  }

  if (url === "/api/ankiconnect" && req.method === "POST") {
    try {
      const raw = await readBody(req);
      const acRes = await fetch(ANKICONNECT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
        signal: AbortSignal.timeout(20000),
      });
      const text = await acRes.text();
      res.writeHead(acRes.status, { "Content-Type": "application/json" });
      res.end(text);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result: null, error: "AnkiConnect unreachable: " + ((err && err.message) || err) }));
    }
    return;
  }

  if (url === "/" || url === "/standalone.html" || url === "/index.html") {
    const cached = getCachedHtml();
    if (cached) {
      if (req.headers["if-none-match"] === cached.etag) {
        res.writeHead(304, { ETag: cached.etag, "Cache-Control": "no-cache" });
        res.end();
        return;
      }
      const ae = String(req.headers["accept-encoding"] || "");
      const headers = {
        "Content-Type": "text/html; charset=utf-8",
        ETag: cached.etag,
        "Cache-Control": "no-cache",
        Vary: "Accept-Encoding",
      };
      if (cached.br && /\bbr\b/i.test(ae)) {
        headers["Content-Encoding"] = "br";
        res.writeHead(200, headers);
        res.end(cached.br);
      } else if (/\bgzip\b/i.test(ae)) {
        headers["Content-Encoding"] = "gzip";
        res.writeHead(200, headers);
        res.end(cached.gzip);
      } else {
        res.writeHead(200, headers);
        res.end(cached.raw);
      }
      return;
    }
  }

  if (url.startsWith("/app/")) {
    let rel;
    try {
      rel = decodeURIComponent(url.slice(5) || "index.html");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad request");
      return;
    }
    const resolvedAppDir = path.resolve(APP_DIR);
    const full = path.resolve(resolvedAppDir, rel.replace(/^\/+/, ""));
    if (full !== resolvedAppDir && !full.startsWith(resolvedAppDir + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
      res.end(fs.readFileSync(full));
      return;
    }
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

refreshTailscaleHttpsUrl();

server.listen(PORT, HOST, () => {
  const lanIp = getLanIp();
  const tsIp = getTailscaleIp();
  const tsHttps = getTailscaleHttpsUrl();
  const clis = detectCLIs();
  const ready = [
    (clis.claude || clis.agy) && "Claude",
    (clis.gemini || clis.agy) && "Gemini",
    clis.codex && "ChatGPT",
  ].filter(Boolean);
  console.log(`Socratic Review Companion ready (${process.platform})!`);
  console.log(`  Local: http://127.0.0.1:${PORT}/`);
  if (HOST !== "127.0.0.1") console.log(`  Wi-Fi LAN: http://${lanIp}:${PORT}/`);
  if (tsHttps) console.log(`  iPhone (Tailscale HTTPS anywhere): ${tsHttps}/`);
  else if (tsIp) console.log(`  iPhone (Tailscale anywhere): http://${tsIp}:${PORT}/`);
  console.log(`  Ready providers (zero API): ${ready.join(", ") || "none"}`);
});

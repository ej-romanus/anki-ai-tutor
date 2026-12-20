#!/usr/bin/env node
// Socratic Review — Cross-Platform (macOS + Windows) Companion Bridge for Desktop & iOS
// Runs Claude, Gemini, and ChatGPT in the background via your existing signed-in CLIs
// (zero API keys / zero API billing) with per-provider effort levels, serves Socratic Review.html
// over localhost (+ Wi-Fi LAN / Tailscale when started with --lan), and proxies AnkiConnect.
//
// Security model:
//  - Listens on 127.0.0.1 unless started with --lan (or OSR_HOST=0.0.0.0).
//  - Every /api/* call except the pairing exchange needs a device token (X-OSR-Token header).
//    A device gets its token once, by trading a one-time pairing code printed in this terminal.
//    Codes expire after 10 minutes, work once, and die after 5 wrong guesses.
//  - Requests from file:// pages (Origin "null") or unknown sites are refused.
//  - Only the AnkiConnect actions Socratic Review needs are forwarded.
//
// Flags: --lan          listen on all interfaces (phone on Wi-Fi / Tailscale)
//        --unpair-all   forget every paired device
// A new pairing code is printed at every start; a paired device can also ask for one
// (POST /api/pair/new) to pair a phone.

import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import zlib from "zlib";
import crypto from "crypto";
import { spawn, execFileSync, execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Optional AnkiMCP proxy (cloud VM): lets a browser page sync through the AnkiMCP tunnel.
let ankiMcp = null;
try {
  ankiMcp = await import("./ankimcp-proxy.mjs");
  ankiMcp.initAnkiMcp(__dirname);
} catch (err) {
  if (err && err.code !== "ERR_MODULE_NOT_FOUND") console.warn("AnkiMCP proxy unavailable:", err.message || err);
  ankiMcp = null;
}
const IS_WIN = process.platform === "win32";
const ARGV = new Set(process.argv.slice(2));
const PORT = Number(process.env.OSR_PORT || 18765);
// Localhost only unless you opt in to Wi-Fi / Tailscale access with --lan or OSR_HOST=0.0.0.0.
const HOST = process.env.OSR_HOST || (ARGV.has("--lan") ? "0.0.0.0" : "127.0.0.1");
const STATE_DIR = process.env.OSR_STATE_DIR || path.join(os.homedir(), ".socratic-bridge");
const STATE_FILE = path.join(STATE_DIR, "devices.json");
const ANKICONNECT_KEY = process.env.ANKICONNECT_KEY || "";
const WEB = path.join(__dirname, "web");
const HOSTED = path.join(WEB, "index.html");
const PORTABLE = path.join(__dirname, "Socratic Review.html");
function standaloneHtml() {
  // A portable-only installation still works without a web directory.
  if (fs.existsSync(HOSTED) && fs.existsSync(path.join(WEB, "js/colpkg.wasm.js")) &&
      fs.existsSync(path.join(WEB, "sw.js"))) return HOSTED;
  return PORTABLE;
}
const APP_DIR = path.resolve(__dirname, "../socratic-review-app");
const ANKICONNECT_URL = process.env.ANKICONNECT_URL || "http://127.0.0.1:8765";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".json": "application/json; charset=utf-8",
  ".wav": "audio/wav",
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

// ---- API keys: no CLI needed ----
// ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY (or GOOGLE_API_KEY) in the bridge's
// environment are used when that provider's CLI isn't installed. Keys never reach the page.
// Local models (Ollama, LM Studio, WebGPU) are called by the page itself, never through here.
const API_KEYS = { claude: process.env.ANTHROPIC_API_KEY || "", chatgpt: process.env.OPENAI_API_KEY || "", gemini: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "" };
const API_DEFAULT_MODEL = { claude: "claude-opus-5-5", chatgpt: "gpt-6-luna", gemini: "gemini-3.8-flash" };
async function askApi(provider, model, effort, prompt, signal) {
  const key = API_KEYS[provider];
  const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : AbortSignal.timeout(600000);
  const send = async (m) => {
    if (provider === "claude") {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: sig,
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21" },
        body: JSON.stringify({ model: m, max_tokens: 16000, thinking: { type: "adaptive" }, output_config: { effort: normEffort(effort, ["low", "medium", "high", "xhigh", "max"]) }, messages: [{ role: "user", content: prompt }] }),
      });
      const j = await r.json().catch(() => ({}));
      return { r, j, text: (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join(""), model: j.model };
    }
    if (provider === "gemini") {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent", {
        method: "POST", signal: sig,
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] }),
      });
      const j = await r.json().catch(() => ({}));
      const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
      return { r, j, text: parts.filter((x) => x.text && !x.thought).map((x) => x.text).join(""), model: j.modelVersion };
    }
    const r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", signal: sig,
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({ model: m, input: prompt }),
    });
    const j = await r.json().catch(() => ({}));
    let text = typeof j.output_text === "string" ? j.output_text : "";
    if (!text) (j.output || []).forEach((it) => (it.content || []).forEach((c) => { if (c.type === "output_text" && c.text) text += c.text; }));
    return { r, j, text, model: j.model };
  };
  const wanted = model && model !== "auto" ? model : API_DEFAULT_MODEL[provider];
  let out = await send(wanted);
  // a CLI-only model name (agy's, "auto"): ask again with the API's default model
  if ((out.r.status === 400 || out.r.status === 404) && wanted !== API_DEFAULT_MODEL[provider] && /model/i.test(JSON.stringify(out.j))) out = await send(API_DEFAULT_MODEL[provider]);
  if (!out.r.ok) {
    const e = out.j && (out.j.error || out.j);
    throw new Error(provider + " API error (HTTP " + out.r.status + "): " + String((e && e.message) || "").slice(0, 200));
  }
  return { text: out.text, modelApplied: (out.model || wanted) + " (API)", provider };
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
  // Model names reach the CLI's argv, and through cmd.exe on Windows for .cmd shims. The first
  // character must be a letter or digit, so a model name can never read as a flag ("--...").
  if (!/^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,79}$/.test(m)) {
    const err = new Error("Invalid model name.");
    err.statusCode = 400;
    throw err;
  }
  if (!textPrompt.trim()) {
    const err = new Error("Empty prompt.");
    err.statusCode = 400;
    throw err;
  }

  // No CLI for this provider, but an API key in the bridge's environment: use the API.
  if (API_KEYS[p === "openai" ? "chatgpt" : p]) {
    const pk = p === "openai" ? "chatgpt" : p;
    const hasCli = pk === "claude" ? (clis.claude || clis.agy) : pk === "gemini" ? (clis.gemini || clis.agy) : clis.codex;
    if (!hasCli) return askApi(pk, m, eff, textPrompt, signal);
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

const MAX_BODY_BYTES = 20 * 1024 * 1024;
const MEDIA_MAX_BYTES = 25 * 1024 * 1024; // one file /api/media will read and send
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

// ---------------------------------------------------------------------------
// Origins and hosts
// ---------------------------------------------------------------------------

// Localhost, private LAN, Tailscale IPs and *.ts.net. Not "null": file:// pages, sandboxed
// iframes and some redirects all send Origin "null", so it says nothing about who is calling.
const HOST_PART = "(localhost|127\\.0\\.0\\.1|\\[::1\\]|10\\.\\d+\\.\\d+\\.\\d+|192\\.168\\.\\d+\\.\\d+|172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.\\d+\\.\\d+|[a-z0-9-]+(\\.[a-z0-9-]+)*\\.ts\\.net|[a-z0-9-]+\\.local)";
const ALLOWED_ORIGIN_RE = new RegExp("^https?:\\/\\/" + HOST_PART + "(:\\d+)?$", "i");
// The Host header must name this machine the same way, which stops DNS-rebinding pages.
const ALLOWED_HOST_RE = new RegExp("^" + HOST_PART + "(:\\d+)?$", "i");

function originAllowed(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true; // non-browser clients (curl) and same-origin GETs
  return ALLOWED_ORIGIN_RE.test(String(origin));
}

// Pairing answers only the bridge's own page (or a non-browser client): any page on the LAN
// passes originAllowed, and wrong codes from one would use up the code's tries.
// Behind tailscale serve (a proxy on this machine) the page's host may arrive as
// X-Forwarded-Host, and the page is on the tailnet's *.ts.net name.
export function pairOriginOk(origin, host, fwdHost, fromLoopback) {
  if (origin === undefined || origin === null) return true;
  let o;
  try { o = new URL(String(origin)); } catch { return false; }
  const h = String(host || "").toLowerCase();
  const oh = o.host.toLowerCase();
  if (oh === h) return true;
  if (fromLoopback && (oh === String(fwdHost || "").split(",")[0].trim().toLowerCase() || /\.ts\.net$/.test(o.hostname))) return true;
  const loop = (x) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(x);
  const port = (x) => (x.match(/:(\d+)$/) || [])[1] || "";
  return loop(o.host) && loop(h) && port(o.host) === port(h);
}

function hostAllowed(req) {
  return ALLOWED_HOST_RE.test(String(req.headers.host || ""));
}

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Vary", "Origin, Accept-Encoding");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-OSR-Token");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function sendJson(res, code, obj, extra) {
  res.writeHead(code, Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, extra || {}));
  res.end(JSON.stringify(obj));
}

// ---------------------------------------------------------------------------
// Pairing: one-time codes traded for per-device tokens
// ---------------------------------------------------------------------------

const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
const PAIR_MAX_FAILURES = 5;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

function loadDevices() {
  try {
    const st = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (st && Array.isArray(st.devices)) return st.devices.filter((d) => d && typeof d.hash === "string");
  } catch {}
  return [];
}

function saveDevices(devices) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ devices }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
  try { fs.chmodSync(STATE_FILE, 0o600); } catch {}
}

let devices = loadDevices();
let pairing = null; // { hash, expires, failures }

function newPairingCode() {
  let code = "";
  const bytes = crypto.randomBytes(8);
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  pairing = { hash: sha256(code), expires: Date.now() + PAIR_CODE_TTL_MS, failures: 0 };
  return code.slice(0, 4) + "-" + code.slice(4);
}

function normCode(c) {
  return String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), "hex");
  const y = Buffer.from(String(b), "hex");
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Returns a new device token, or throws with statusCode set.
function redeemPairingCode(code, label) {
  const fail = (msg, status) => {
    const err = new Error(msg);
    err.statusCode = status;
    throw err;
  };
  if (!pairing || Date.now() > pairing.expires) {
    pairing = null;
    fail("No pairing code is active. Restart the bridge for a new one.", 410);
  }
  if (!safeEqualHex(sha256(normCode(code)), pairing.hash)) {
    pairing.failures++;
    if (pairing.failures >= PAIR_MAX_FAILURES) {
      pairing = null;
      console.log("  Pairing code cancelled after " + PAIR_MAX_FAILURES + " wrong tries. Restart the bridge for a new one.");
    }
    fail("That pairing code is wrong.", 403);
  }
  pairing = null; // one use only
  const token = crypto.randomBytes(32).toString("base64url");
  const cleanLabel = String(label || "device").replace(/[^\w .()'-]/g, "").slice(0, 60) || "device";
  devices.push({ hash: sha256(token), label: cleanLabel, created: new Date().toISOString() });
  saveDevices(devices);
  console.log(`  Paired: ${cleanLabel}`);
  return token;
}

function tokenFrom(req) {
  const h = req.headers["x-osr-token"];
  if (typeof h === "string" && h) return h;
  const auth = String(req.headers.authorization || "");
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  return m ? m[1] : "";
}

function isAuthorized(req) {
  const t = tokenFrom(req);
  if (!t || t.length < 20) return false;
  const h = sha256(t);
  let ok = false;
  for (const d of devices) if (safeEqualHex(h, d.hash)) ok = true;
  return ok;
}

// ---------------------------------------------------------------------------
// AnkiConnect allowlist: only what Socratic Review's sync uses
// ---------------------------------------------------------------------------

const MEDIA_NAME_RE = /^[^\\/:*?"<>|\x00-\x1f]{1,120}$/;
const isPlainObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const noFetchFields = (note) =>
  !["picture", "audio", "video"].some((k) => note[k] !== undefined);

const ANKI_ACTIONS = {
  version: () => true,
  deckNames: () => true,
  deckNamesAndIds: () => true,
  modelNames: () => true,
  modelNamesAndIds: () => true,
  modelFieldNames: () => true,
  modelTemplates: () => true,
  modelStyling: () => true,
  findCards: () => true,
  cardsInfo: () => true,
  notesInfo: () => true,
  createDeck: () => true,
  createModel: () => true,
  addNote: (p) => isPlainObj(p.note) && noFetchFields(p.note),
  updateNoteFields: (p) => isPlainObj(p.note) && noFetchFields(p.note),
  updateNoteTags: () => true,
  addTags: () => true,
  suspend: () => true,
  unsuspend: () => true,
  deleteNotes: () => true,
  // card sync: reviews, schedules, flags, deck moves (sync_adapters.js pushCardsAnkiConnect)
  getReviewsOfCards: () => true,
  insertReviews: (p) => Array.isArray(p.reviews),
  forgetCards: () => true,
  setDueDate: (p) => Array.isArray(p.cards) && typeof p.days === "string" && /^\d{1,5}!?$/.test(p.days),
  // card schedule fields and flags only: no custom_data, no due positions
  setSpecificValueOfCard: (p) =>
    Array.isArray(p.keys) && p.keys.length > 0 && p.keys.every((k) => ["flags", "ivl", "reps", "lapses"].includes(k)),
  changeDeck: (p) => Array.isArray(p.cards) && typeof p.deck === "string",
  deleteDecks: (p) => Array.isArray(p.decks) && p.decks.every((d) => typeof d === "string"),
  setDeckConfigId: (p) => Array.isArray(p.decks) && Number.isInteger(p.configId),
  // Data only: AnkiConnect's "path" would copy any local file into Anki, and "url" makes Anki fetch for you.
  storeMediaFile: (p) =>
    typeof p.filename === "string" &&
    MEDIA_NAME_RE.test(p.filename) &&
    !/^\.+$/.test(p.filename) &&
    typeof p.data === "string" &&
    p.path === undefined &&
    p.url === undefined,
  sync: () => true,
};

// Returns the request body to forward, or throws with statusCode set.
function vetAnkiRequest(raw) {
  const fail = (msg) => {
    const err = new Error(msg);
    err.statusCode = 403;
    throw err;
  };
  let body;
  try {
    body = JSON.parse(raw || "");
  } catch {
    fail("Invalid JSON.");
  }
  if (!isPlainObj(body) || typeof body.action !== "string") fail("Missing action.");
  const check = Object.prototype.hasOwnProperty.call(ANKI_ACTIONS, body.action) ? ANKI_ACTIONS[body.action] : null;
  if (!check) fail(`AnkiConnect action "${body.action}" is not allowed through the bridge.`);
  const params = body.params === undefined ? {} : body.params;
  if (!isPlainObj(params)) fail("params must be an object.");
  if (!check(params)) fail(`Those ${body.action} parameters are not allowed through the bridge.`);
  const out = { action: body.action, version: 6, params };
  if (ANKICONNECT_KEY) out.key = ANKICONNECT_KEY;
  return JSON.stringify(out);
}

// ---------------------------------------------------------------------------
// Headless AnkiWeb sync worker (runs Anki's official Python `anki` package)
// ---------------------------------------------------------------------------

const HEADLESS_ANKI_SCRIPT = path.join(__dirname, "anki-headless.py");
const HEADLESS_ANKI_AUTH = path.join(STATE_DIR, "ankiweb-auth.json");
const HEADLESS_ANKI_META = path.join(STATE_DIR, "ankiweb-meta.json");
const HEADLESS_ANKI_TOOLS = new Set([
  "status",
  "sync_down",
  "pull_meta",
  "pull_notes",
  "pull_revlog",
  "push",
  "media",
  "sync",
  "sync_media",
]);

let cachedAnkiPy = undefined;
let cachedAnkiPyAt = 0;

const execFileAsync = promisify(execFile);

// Finding Anki's Python runs a short check in each candidate; it runs off the event loop so a
// slow Python never stalls other requests.
async function detectAnkiPython(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedAnkiPy !== undefined && now - cachedAnkiPyAt < 60000) {
    return cachedAnkiPy;
  }
  cachedAnkiPyAt = now;
  if (!fs.existsSync(HEADLESS_ANKI_SCRIPT)) {
    cachedAnkiPy = null;
    return null;
  }
  const candidates = [];
  if (process.env.OSR_ANKI_PYTHON) {
    candidates.push({ bin: process.env.OSR_ANKI_PYTHON, pyPath: process.env.OSR_ANKI_PYTHONPATH || "" });
  }
  const venvRel = IS_WIN ? path.join("anki-venv", "Scripts", "python.exe") : path.join("anki-venv", "bin", "python");
  candidates.push({ bin: path.join(__dirname, venvRel), pyPath: "" });
  candidates.push({ bin: path.join(STATE_DIR, venvRel), pyPath: "" });
  if (process.platform === "darwin") {
    candidates.push({
      bin: "/Applications/Anki.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3",
      pyPath: "/Applications/Anki.app/Contents/Resources/app_packages",
    });
  }
  const sysPy = findBin(IS_WIN ? "python" : "python3", ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"], []);
  if (sysPy) candidates.push({ bin: sysPy, pyPath: process.env.OSR_ANKI_PYTHONPATH || "" });

  for (const c of candidates) {
    if (!c.bin || !fs.existsSync(c.bin)) continue;
    try {
      const env = { ...process.env };
      if (c.pyPath) env.OSR_ANKI_PYTHONPATH = c.pyPath;
      const checkCode = c.pyPath
        ? "import os,sys; sys.path[:0]=[p for p in os.environ.get('OSR_ANKI_PYTHONPATH','').split(os.pathsep) if p]; import anki.collection; print('ok')"
        : "import anki.collection; print('ok')";
      const { stdout } = await execFileAsync(c.bin, ["-c", checkCode], {
        env,
        encoding: "utf8",
        timeout: 5000,
        windowsHide: true,
      });
      const out = String(stdout || "").trim();
      if (out === "ok") {
        cachedAnkiPy = c;
        return c;
      }
    } catch {}
  }
  cachedAnkiPy = null;
  return null;
}

function readJsonQuiet(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

async function getFastHeadlessAnkiStatus(forceRefresh = false) {
  const py = await detectAnkiPython(forceRefresh);
  const auth = readJsonQuiet(HEADLESS_ANKI_AUTH);
  const meta = readJsonQuiet(HEADLESS_ANKI_META);
  return {
    ok: true,
    available: !!py,
    loggedIn: !!(py && auth.hkey),
    user: auth.user || "",
    endpoint: process.env.ANKIWEB_ENDPOINT || auth.endpoint || "https://sync.ankiweb.net/",
    notes: Number(meta.notes || 0),
    cards: Number(meta.cards || 0),
    lastSyncAt: Number(meta.lastSyncAt || 0),
    lastError: String(meta.lastError || ""),
  };
}

let ankiWorker = null;
let ankiWorkerReady = null;
let ankiWorkerSeq = 0;
let ankiWorkerQueue = Promise.resolve();
let ankiWorkerIdleTimer = null;
const ankiWorkerPending = new Map();

function stopAnkiWorker() {
  if (ankiWorkerIdleTimer) {
    clearTimeout(ankiWorkerIdleTimer);
    ankiWorkerIdleTimer = null;
  }
  const w = ankiWorker;
  ankiWorker = null;
  ankiWorkerReady = null;
  if (w) {
    try { w.stdin.end(); } catch {}
    setTimeout(() => {
      try { if (!w.killed) w.kill("SIGTERM"); } catch {}
    }, 1500).unref?.();
  }
}

function bumpAnkiWorkerIdle() {
  if (ankiWorkerIdleTimer) clearTimeout(ankiWorkerIdleTimer);
  ankiWorkerIdleTimer = setTimeout(() => {
    if (ankiWorkerPending.size === 0) stopAnkiWorker();
  }, 5 * 60 * 1000);
  if (ankiWorkerIdleTimer.unref) ankiWorkerIdleTimer.unref();
}

// Requests that arrive together share one start, so only one worker ever opens the collection.
let ankiWorkerStarting = null;
function ensureAnkiWorker() {
  if (ankiWorker && ankiWorkerReady) return ankiWorkerReady;
  if (!ankiWorkerStarting) {
    ankiWorkerStarting = startAnkiWorker().finally(() => { ankiWorkerStarting = null; });
  }
  return ankiWorkerStarting;
}

async function startAnkiWorker() {
  const py = await detectAnkiPython(true);
  if (!py) {
    const err = new Error(
      "Headless Anki is not installed on this bridge. Install Python's `anki` package (or run setup-cloud-vm.sh)."
    );
    err.statusCode = 503;
    return Promise.reject(err);
  }
  const env = { ...process.env, OSR_STATE_DIR: STATE_DIR, PYTHONUNBUFFERED: "1" };
  if (py.pyPath) env.OSR_ANKI_PYTHONPATH = py.pyPath;
  const child = spawn(py.bin, [HEADLESS_ANKI_SCRIPT, "worker"], {
    cwd: __dirname,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  ankiWorker = child;
  let buf = "";
  let stderrTail = "";

  const rejectAll = (msg) => {
    for (const [, p] of ankiWorkerPending) {
      clearTimeout(p.timer);
      p.reject(new Error(msg));
    }
    ankiWorkerPending.clear();
  };

  ankiWorkerReady = new Promise((resolve, reject) => {
    let settledReady = false;
    const readyTimer = setTimeout(() => {
      if (!settledReady) {
        settledReady = true;
        stopAnkiWorker();
        reject(new Error("Headless Anki worker timed out on startup: " + stderrTail.slice(-300)));
      }
    }, 15000);

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (!settledReady && msg.ready) {
          settledReady = true;
          clearTimeout(readyTimer);
          resolve(child);
          continue;
        }
        const entry = ankiWorkerPending.get(msg.id);
        if (entry) {
          ankiWorkerPending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(new Error(String(msg.error)));
          else entry.resolve(msg.result);
        }
      }
    });
    child.stderr.on("data", (d) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });
    child.on("error", (err) => {
      if (ankiWorker === child) { ankiWorker = null; ankiWorkerReady = null; }
      clearTimeout(readyTimer);
      if (!settledReady) { settledReady = true; reject(err); }
      rejectAll("Headless Anki worker failed: " + err.message);
    });
    child.on("close", (code) => {
      if (ankiWorker === child) { ankiWorker = null; ankiWorkerReady = null; }
      clearTimeout(readyTimer);
      const why = "Headless Anki worker exited (" + code + ")" + (stderrTail ? ": " + stderrTail.trim().slice(-300) : "");
      if (!settledReady) { settledReady = true; reject(new Error(why)); }
      rejectAll(why);
    });
  });
  return ankiWorkerReady;
}

// Sign-in and sign-out have their own routes (/api/anki/login, /api/anki/logout), never /api/anki/call.
const HEADLESS_ANKI_ACCOUNT = new Set(["login", "logout"]);

function callHeadlessAnki(tool, input = {}) {
  if (!HEADLESS_ANKI_TOOLS.has(tool) && !HEADLESS_ANKI_ACCOUNT.has(tool)) {
    const err = new Error(`Headless Anki tool "${tool}" is not allowed through the bridge.`);
    err.statusCode = 403;
    return Promise.reject(err);
  }
  const run = async () => {
    const child = await ensureAnkiWorker();
    bumpAnkiWorkerIdle();
    const id = ++ankiWorkerSeq;
    const timeoutMs = /^(sync|sync_down|sync_media)$/.test(tool) ? 900000 : 45000; // a first full download of a big collection takes minutes
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ankiWorkerPending.delete(id);
        stopAnkiWorker();
        reject(new Error(`Headless Anki "${tool}" timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);
      ankiWorkerPending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(JSON.stringify({ id, tool, input }) + "\n");
      } catch (err) {
        ankiWorkerPending.delete(id);
        clearTimeout(timer);
        stopAnkiWorker();
        reject(err);
      }
    });
  };
  const next = ankiWorkerQueue.then(run, run);
  ankiWorkerQueue = next.catch(() => {});
  return next;
}

// Let the Anki worker close the collection (and its SQLite lock) before we go:
// its own 1.5 s kill timer can't fire once this process has exited.
function exitAfterWorker() {
  const w = ankiWorker;
  stopAnkiWorker();
  if (!w || w.exitCode !== null) process.exit(0);
  const done = () => process.exit(0);
  w.once("exit", done);
  setTimeout(() => { try { w.kill("SIGKILL"); } catch {} done(); }, 1500);
}
process.on("SIGTERM", exitAfterWorker);
process.on("SIGINT", exitAfterWorker);

// ---------------------------------------------------------------------------
// Local Anki add-ons inspection & safe import (Ankimon 1908235722 / Kitchen 427107295)
// ---------------------------------------------------------------------------

const SUPPORTED_LOCAL_ADDONS = {
  "1908235722": { id: "1908235722", name: "Ankimon", altDirs: ["1908235722", "Ankimon"] },
  "427107295": { id: "427107295", name: "Onigiri Kitchen", altDirs: ["427107295"] },
};

function ankiAddonsDirs() {
  if (process.env.OSR_ANKI_ADDONS_DIR) return [process.env.OSR_ANKI_ADDONS_DIR];
  if (process.platform === "darwin") return [path.join(os.homedir(), "Library/Application Support/Anki2/addons21")];
  if (IS_WIN) return [process.env.APPDATA ? path.join(process.env.APPDATA, "Anki2/addons21") : ""].filter(Boolean);
  return [
    path.join(os.homedir(), ".local/share/Anki2/addons21"),
    path.join(os.homedir(), ".var/app/net.ankiweb.Anki/data/Anki2/addons21"),
  ];
}

function findLocalAddon(id) {
  const spec = SUPPORTED_LOCAL_ADDONS[String(id || "")];
  if (!spec) return null;
  for (const root of ankiAddonsDirs()) {
    for (const dir of spec.altDirs) {
      const full = path.join(root, dir);
      if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
        const man = readJsonQuiet(path.join(full, "manifest.json"));
        return { id: spec.id, name: man.name || spec.name, version: String(man.version || "installed"), dir: full };
      }
    }
  }
  return null;
}

async function readLocalAnkimon(dir) {
  const dbPath = path.join(dir, "user_files", "ankimon.db");
  if (!fs.existsSync(dbPath)) {
    return { ok: true, id: "1908235722", name: "Ankimon", collection: [], teamIds: [] };
  }
  const py = findBin(IS_WIN ? "python" : "python3", ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"], []);
  if (!py) throw new Error("python3 is needed to read Ankimon's SQLite database.");
  const script = `
import json, os, sqlite3, sys
db_path = sys.argv[1]
con = sqlite3.connect("file:" + db_path + "?mode=ro", uri=True)
con.row_factory = sqlite3.Row
col = []
for r in con.execute("SELECT individual_id, is_main, data FROM captured_pokemon"):
    try:
        d = json.loads(r["data"] or "{}")
    except Exception:
        continue
    if isinstance(d, dict):
        d["individual_id"] = str(d.get("individual_id") or r["individual_id"] or "")
        d["is_main"] = bool(r["is_main"])
        col.append(d)
team = []
try:
    team = [str(r[0]) for r in con.execute("SELECT individual_id FROM team ORDER BY slot_position ASC") if r and r[0]]
except Exception:
    pass
con.close()
print(json.dumps({"collection": col, "teamIds": team}))
`;
  const { stdout: raw } = await execFileAsync(py, ["-c", script, dbPath], { encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const parsed = JSON.parse(raw);
  return { ok: true, id: "1908235722", name: "Ankimon", collection: parsed.collection || [], teamIds: parsed.teamIds || [] };
}

function readLocalKitchen(dir) {
  const uf = path.join(dir, "user_files");
  let kitchenState = null;
  if (fs.existsSync(uf)) {
    const jsonName = fs.readdirSync(uf).find((n) => /^kitchen_.*\.json$/i.test(n) && n !== "kitchen.json");
    if (jsonName) kitchenState = readJsonQuiet(path.join(uf, jsonName));
  }
  return { ok: true, id: "427107295", name: "Onigiri Kitchen", kitchenState };
}

// Cached + pre-compressed static HTML (huge speedup for iPhone over 5G/Tailscale + 304 Not Modified)
let htmlCache = null;
function getCachedHtml() {
  const STANDALONE_HTML = standaloneHtml();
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

// web/assets/<name>.<hash>.<ext>: read and compressed once, then kept (the bytes never change under a name).
const assetCache = new Map();
function readAsset(url) {
  const name = url.slice("/assets/".length);
  if (!/^[\w.-]+$/.test(name) || name.startsWith(".")) return null;
  const file = path.join(WEB, "assets", name);
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  const hit = assetCache.get(name);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;
  const raw = fs.readFileSync(file);
  const type = MIME[path.extname(name).toLowerCase()] || "application/octet-stream";
  const text = /^(text\/|application\/(javascript|json))/.test(type);
  let br = null;
  try { if (text) br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }); } catch {}
  const entry = { mtimeMs: st.mtimeMs, size: st.size, type, raw, gzip: text ? zlib.gzipSync(raw, { level: 6 }) : null, br };
  assetCache.set(name, entry);
  return entry;
}

// Major version of contracts/bridge.v1.json this bridge serves (in /api/ai/health).
const BRIDGE_CONTRACT = 1;

let inFlightAsk = 0;
const MAX_CONCURRENT_ASK = 4;

const server = http.createServer(async (req, res) => {
  setCors(req, res);
  if (!hostAllowed(req)) {
    sendJson(res, 421, { error: "Unknown host name." });
    return;
  }
  if (!originAllowed(req)) {
    sendJson(res, 403, { error: "Requests from this page are not allowed. Open Neurogenesis from the bridge's own address." });
    return;
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
  const url = parsedUrl.pathname;

  // The AnkiMCP sign-in page sends the browser back here; the one-time state it carries guards it.
  if (ankiMcp && url === "/api/mcp/oauth/callback" && await ankiMcp.handleAnkiMcp(req, res, url, parsedUrl)) return;

  if (url.startsWith("/api/")) {
    if (req.method === "POST" && !/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) {
      sendJson(res, 415, { error: "Send JSON (Content-Type: application/json)." });
      return;
    }

    if (url === "/api/pair" && req.method === "POST") {
      const ra = String((req.socket && req.socket.remoteAddress) || "");
      if (!pairOriginOk(req.headers.origin, req.headers.host, req.headers["x-forwarded-host"], ra === "::1" || /^(::ffff:)?127\./.test(ra))) {
        sendJson(res, 403, { error: "Pair from this bridge's own page." });
        return;
      }
      try {
        const body = JSON.parse((await readBody(req)) || "{}");
        const token = redeemPairingCode(body && body.code, body && body.label);
        sendJson(res, 200, { ok: true, token });
      } catch (err) {
        sendJson(res, (err && err.statusCode) || 400, { error: (err && err.statusCode && err.message) || "Invalid request." });
      }
      return;
    }

    // Unpaired callers learn only that a bridge is here and wants pairing (the app's cue to ask for the code).
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: "This device isn't paired with the Neurogenesis Bridge. Enter the pairing code shown in the bridge's window.", pairing: "required" });
      return;
    }

    if (url === "/api/pair/new" && req.method === "POST") {
      // A paired device (e.g. the desktop) can mint a code to pair a phone.
      sendJson(res, 200, { ok: true, code: newPairingCode(), expiresInSec: PAIR_CODE_TTL_MS / 1000 });
      return;
    }
  }

  if (ankiMcp && url.startsWith("/api/mcp/") && await ankiMcp.handleAnkiMcp(req, res, url, parsedUrl)) return;

  if (url === "/api/ai/health") {
    const refresh = parsedUrl.searchParams.get("refresh") === "1";
    const clis = detectCLIs(refresh);
    const lanIp = getLanIp();
    const tsIp = getTailscaleIp();
    const tsHttps = getTailscaleHttpsUrl();
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({
      ok: true,
      paired: true,
      contract: BRIDGE_CONTRACT,
      platform: process.platform,
      lanUrl: `http://${lanIp}:${PORT}`,
      tailscaleUrl: tsHttps || (tsIp ? `http://${tsIp}:${PORT}` : null),
      tailscaleIpUrl: tsIp ? `http://${tsIp}:${PORT}` : null,
      providers: {
        claude: !!(clis.claude || clis.agy || API_KEYS.claude),
        gemini: !!(clis.gemini || clis.agy || API_KEYS.gemini),
        chatgpt: !!(clis.codex || API_KEYS.chatgpt),
      },
      ankiHeadless: await getFastHeadlessAnkiStatus(refresh),
    }));
    return;
  }

  if (url === "/api/anki/status" && req.method === "GET") {
    const refresh = parsedUrl.searchParams.get("refresh") === "1";
    const fast = await getFastHeadlessAnkiStatus(refresh);
    if (ankiWorker && fast.available) {
      try {
        const live = await callHeadlessAnki("status", {});
        sendJson(res, 200, live);
        return;
      } catch {}
    }
    sendJson(res, 200, fast);
    return;
  }

  if ((url === "/api/anki/login" || url === "/api/anki/logout") && req.method === "POST") {
    // The AnkiWeb password passes through to Anki's sync code once and is never logged or kept.
    let body;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch {
      sendJson(res, 400, { error: "Invalid JSON request body." });
      return;
    }
    const login = url === "/api/anki/login";
    const input = login ? { user: String((body && body.user) || "").slice(0, 320), pass: String((body && body.pass) || "").slice(0, 1024) } : {};
    try {
      const out = await callHeadlessAnki(login ? "login" : "logout", input);
      await getFastHeadlessAnkiStatus(true);
      sendJson(res, out && out.ok === false ? 400 : 200, out);
    } catch (err) {
      sendJson(res, (err && err.statusCode) || 500, { error: (err && err.message) || String(err) });
    }
    return;
  }

  if (url === "/api/anki/call" && req.method === "POST") {
    let body;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch {
      sendJson(res, 400, { error: "Invalid JSON request body." });
      return;
    }
    const tool = body && typeof body.tool === "string" ? body.tool : "";
    const input = body && body.input !== undefined ? body.input : {};
    if (!HEADLESS_ANKI_TOOLS.has(tool)) {
      sendJson(res, 403, { error: `Headless Anki tool "${tool}" is not allowed through the bridge.` });
      return;
    }
    if (!isPlainObj(input)) {
      sendJson(res, 400, { error: "input must be a JSON object." });
      return;
    }
    try {
      const out = await callHeadlessAnki(tool, input);
      sendJson(res, 200, out);
    } catch (err) {
      sendJson(res, (err && err.statusCode) || 500, { error: (err && err.message) || String(err) });
    }
    return;
  }

  if (url === "/api/media" && req.method === "GET") {
    const rawName = (parsedUrl.searchParams.get("name") || "").trim();
    if (!rawName || rawName.length > 255 || /[\/\\:\0]/.test(rawName) || rawName.includes("..")) {
      sendJson(res, 400, { ok: false, error: "Invalid media filename." });
      return;
    }
    const home = os.homedir();
    const bases = process.platform === "darwin"
      ? [path.join(home, "Library/Application Support/Anki2")]
      : process.platform === "win32"
        ? [path.join(process.env.APPDATA || path.join(home, "AppData/Roaming"), "Anki2")]
        : [path.join(home, ".local/share/Anki2")];
    const mimeMap = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4" };
    for (const base of bases) {
      if (!fs.existsSync(base)) continue;
      const dirs = [path.join(base, "User 1", "collection.media")];
      try {
        for (const e of fs.readdirSync(base, { withFileTypes: true })) {
          if (e.isDirectory()) {
            const cm = path.join(base, e.name, "collection.media");
            if (!dirs.includes(cm)) dirs.push(cm);
          }
        }
      } catch {}
      for (const dir of dirs) {
        const full = path.join(dir, rawName);
        let real, realDir, st;
        try {
          real = fs.realpathSync(full);
          realDir = fs.realpathSync(dir);
          st = fs.statSync(real);
        } catch {
          continue;
        }
        // The file itself, not a link out of collection.media, and not one too big to send.
        if (!real.startsWith(realDir + path.sep) || !st.isFile() || st.size > MEDIA_MAX_BYTES) continue;
        {
          const buf = fs.readFileSync(real);
          if (buf.length > 0) {
            const ext = path.extname(full).toLowerCase();
            sendJson(res, 200, { ok: true, name: rawName, type: mimeMap[ext] || "application/octet-stream", data: buf.toString("base64") });
            return;
          }
        }
      }
    }
    sendJson(res, 404, { ok: false, error: "Media file not found in local Anki collection.media." });
    return;
  }

  if (url === "/api/addons/local" && req.method === "GET") {
    const addons = Object.keys(SUPPORTED_LOCAL_ADDONS)
      .map((id) => findLocalAddon(id))
      .filter(Boolean)
      .map((a) => ({ id: a.id, name: a.name, version: a.version }));
    sendJson(res, 200, { ok: true, addons });
    return;
  }

  if (url === "/api/addons/import" && req.method === "POST") {
    let body;
    try {
      body = JSON.parse((await readBody(req)) || "{}");
    } catch {
      sendJson(res, 400, { error: "Invalid JSON request body." });
      return;
    }
    const id = body && typeof body.id === "string" ? body.id.trim() : "";
    if (!Object.prototype.hasOwnProperty.call(SUPPORTED_LOCAL_ADDONS, id)) {
      sendJson(res, 403, { error: "That add-on id is not supported for import." });
      return;
    }
    const found = findLocalAddon(id);
    if (!found) {
      sendJson(res, 404, { error: `Add-on ${id} was not found in your local Anki addons21 folder.` });
      return;
    }
    try {
      const out = id === "1908235722" ? await readLocalAnkimon(found.dir) : readLocalKitchen(found.dir);
      out.version = found.version;
      sendJson(res, 200, out);
    } catch (err) {
      sendJson(res, 500, { error: (err && err.message) || String(err) });
    }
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
    let vetted;
    try {
      vetted = vetAnkiRequest(await readBody(req));
    } catch (err) {
      sendJson(res, (err && err.statusCode) || 400, { result: null, error: (err && err.message) || "Bad request" });
      return;
    }
    try {
      const acRes = await fetch(ANKICONNECT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: vetted,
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

  // Any other /api/ route: a JSON 404 (contracts/bridge.v1.json, rule "unknown").
  if (url.startsWith("/api/")) {
    sendJson(res, 404, { error: "Unknown API endpoint." });
    return;
  }

  if (url === "/sw.js" || url === "/js/colpkg.wasm.js") {
    const file = path.join(WEB, url.slice(1));
    if (fs.existsSync(file)) {
      res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "no-cache" });
      fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
      return;
    }
  }

  // Content-hashed page files (web/assets/app.<hash>.js, ...): a new build gives
  // them new names, so browsers keep them for a year without asking again.
  if (url.startsWith("/assets/") && (req.method === "GET" || req.method === "HEAD")) {
    const asset = readAsset(url);
    if (asset) {
      const ae = String(req.headers["accept-encoding"] || "");
      const headers = {
        "Content-Type": asset.type,
        "Cache-Control": "public, max-age=31536000, immutable",
        Vary: "Accept-Encoding",
      };
      let body = asset.raw;
      if (asset.br && /\bbr\b/i.test(ae)) { headers["Content-Encoding"] = "br"; body = asset.br; }
      else if (asset.gzip && /\bgzip\b/i.test(ae)) { headers["Content-Encoding"] = "gzip"; body = asset.gzip; }
      headers["Content-Length"] = body.length;
      res.writeHead(200, headers);
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
  }

  if (url.startsWith("/oni/")) {
    let rel;
    try {
      rel = decodeURIComponent(url.slice(1));
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad request");
      return;
    }
    const resolvedWeb = path.resolve(WEB);
    const full = path.resolve(resolvedWeb, rel);
    if (full.startsWith(path.join(resolvedWeb, "oni") + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "public, max-age=3600",
      });
      fs.createReadStream(full).on("error", () => res.destroy()).pipe(res);
      return;
    }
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

if (ARGV.has("--unpair-all")) {
  devices = [];
  saveDevices(devices);
  console.log("Forgot every paired device. Start the bridge again to pair.");
  process.exit(0);
}

refreshTailscaleHttpsUrl();

server.listen(PORT, HOST, async () => {
  const lanIp = getLanIp();
  const tsIp = getTailscaleIp();
  const tsHttps = getTailscaleHttpsUrl();
  const clis = detectCLIs();
  const ready = [
    (clis.claude || clis.agy) && "Claude",
    (clis.gemini || clis.agy) && "Gemini",
    clis.codex && "ChatGPT",
  ].filter(Boolean);
  console.log(`Neurogenesis Bridge ready (${process.platform})!`);
  console.log(`  Local: http://127.0.0.1:${PORT}/`);
  if (HOST !== "127.0.0.1") console.log(`  Wi-Fi LAN: http://${lanIp}:${PORT}/`);
  if (tsHttps) console.log(`  iPhone (Tailscale HTTPS anywhere): ${tsHttps}/`);
  else if (tsIp) console.log(`  iPhone (Tailscale anywhere): http://${tsIp}:${PORT}/`);
  const ankiSt = await getFastHeadlessAnkiStatus();
  console.log(`  Ready providers (zero API): ${ready.join(", ") || "none"}`);
  console.log(`  Headless AnkiWeb sync: ${ankiSt.loggedIn ? `ready (${ankiSt.user})` : ankiSt.available ? "installed (run anki-headless.py login)" : "not installed"}`);
  if (HOST === "127.0.0.1") console.log("  (Localhost only. Start with --lan to use it from your phone.)");
  const code = newPairingCode();
  console.log("");
  console.log(`  Pairing code: ${code}   (works once, for 10 minutes)`);
  console.log(`  Paste it into Neurogenesis when asked, or open:`);
  console.log(`    http://127.0.0.1:${PORT}/#osr-pair=${code}`);
  console.log(`  Paired devices: ${devices.length}. Run with --unpair-all to forget them.`);
});

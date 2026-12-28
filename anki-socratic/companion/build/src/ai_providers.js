// Clean 3-provider Zero-API AI client for Socratic Review: Claude, Gemini, ChatGPT
// Tracks which providers the user has set up (greying out the rest), prompts for setup
// on first use in Settings or in the flashcard Tutor, and embeds Socratic Bridge downloads.

import { localModel, askLocal, listLocalModels, hasWebGPU, WEBGPU_MODELS } from "./local_model.js";
import { overDailyCap, recordUsage, usageLine, usageToday } from "./ai_usage.js";
import { bridgeFetch, pairBridge, forgetBridge, getBridgeToken } from "./bridge_auth.js";
import { isNativeApp, directModels, directHealth, askDirect } from "./native_app.js";

export const PROVIDERS = [
  { id: "claude", label: "Claude", effortLabel: "Thinking effort", cliHint: "Uses Claude Code on your computer. Needs a paid Claude plan" },
  { id: "gemini", label: "Gemini", effortLabel: "Thinking effort", cliHint: "Uses Google Antigravity or Gemini CLI on your computer" },
  { id: "chatgpt", label: "ChatGPT", effortLabel: "Reasoning effort", cliHint: "Uses Codex or the ChatGPT app on your computer" },
];

export const MODELS_BY_PROVIDER = {
  claude: [
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", sub: "Balanced, fast & strong", efforts: ["low", "medium", "high"] },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", sub: "Deepest reasoning", efforts: ["low", "medium", "high", "max"] },
    { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", sub: "Needs an up-to-date Claude Code", efforts: ["low", "medium", "high"] },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6", sub: "Needs an up-to-date Claude Code", efforts: ["low", "medium", "high", "max"] },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", sub: "Fastest replies", efforts: ["low", "medium", "high"] },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", sub: "Claude Code default", efforts: ["low", "medium", "high"] },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6", sub: "Complex material", efforts: ["low", "medium", "high", "max"] },
  ],
  gemini: [
    { id: "gemini-4-neon", label: "Gemini 4 Neon", sub: "Balanced & capable", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", sub: "Fastest Gemini 4", efforts: ["low", "medium", "high"] },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon", sub: "Strong reasoning", efforts: ["low", "medium", "high"] },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", sub: "Google CLI flagship", efforts: ["low", "medium", "high"] },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", sub: "Quick replies", efforts: ["low", "medium", "high"] },
  ],
  chatgpt: [
    { id: "auto", label: "ChatGPT (Default)", sub: "Your ChatGPT login default", efforts: ["low", "medium", "high"] },
    { id: "gpt-5.4", label: "GPT-5.4", sub: "Flagship OpenAI model", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", sub: "Analytical & structured", efforts: ["low", "medium", "high"] },
    { id: "o3", label: "o3", sub: "Deep step-by-step reasoning", efforts: ["low", "medium", "high"] },
  ],
};

export const EFFORT_LABELS = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max", ultra: "Ultra", persistent: "Persistent",
};

export function defaultBridgeUrl() {
  if (typeof window !== "undefined" && window.location && /^https?:$/i.test(window.location.protocol)) {
    return window.location.origin;
  }
  return "http://127.0.0.1:18765";
}

export function isInClaudeHost() {
  return typeof window !== "undefined" && !!(window.claude && window.claude.use);
}

export function getEnabledProviders(settings) {
  const s = settings || {};
  if (Array.isArray(s.aiEnabledProviders)) {
    return s.aiEnabledProviders.filter((p) => !!MODELS_BY_PROVIDER[p]);
  }
  return [];
}

export function isAISetup(settings) {
  if (isInClaudeHost() || (!isNativeApp() && localModel())) return true;
  const s = settings || {};
  return !!(s.aiSetupDone && (getEnabledProviders(s).length > 0 || s.aiPhoneHandoffOnly));
}

export function desktopSetup(settings) {
  if (typeof window === "undefined") return null;
  const handler = window.osrWindowsSetup || window.webkit?.messageHandlers?.providerSetup;
  if (!handler) return null;
  const address = (settings?.aiBridgeUrl || defaultBridgeUrl()).replace(/\/+$/, "");
  return address === window.location.origin ? handler : null;
}

const desktopChoices = {};
const effortOrder = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
function applyCatalog(provider, rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(row.id)) continue;
    if (provider === "gemini") {
      if (!row.id.startsWith("gemini-")) continue;
      const match = row.id.match(/-(low|medium|high|xhigh|max)$/);
      const id = match ? row.id.slice(0, -match[0].length) : row.id;
      if (!grouped.has(id)) grouped.set(id, {
        id, label: row.label.replace(/\s*\((low|medium|high|xhigh|max)\)$/i, ""),
        sub: "Antigravity", variants: {}
      });
      if (match) grouped.get(id).variants[match[1]] = row.id;
    } else if (provider === "chatgpt" && row.id !== "auto") {
      const efforts = effortOrder.filter(e => row.levels.split(",").includes(e));
      grouped.set(row.id, { id: row.id, label: row.label, sub: "Codex", efforts: efforts.length ? efforts : undefined });
    }
  }
  if (!grouped.size) return false;
  const list = Array.from(grouped.values());
  if (provider === "gemini") {
    for (const model of list) {
      const levels = effortOrder.filter(e => model.variants[e]);
      if (levels.length) model.efforts = levels;
    }
    list.sort((a,b) => Number(b.id === "gemini-helium") - Number(a.id === "gemini-helium"));
  } else list.unshift(MODELS_BY_PROVIDER.chatgpt[0]);
  desktopChoices[provider] = list;
  return true;
}

const catalogKey = id => "osr.macModels.v1." + id;
for (const id of ["gemini", "chatgpt"]) {
  try { applyCatalog(id, JSON.parse(localStorage.getItem(catalogKey(id)) || "[]")); } catch {}
}
export async function refreshCatalog(id, settings) {
  const handler = desktopSetup(settings);
  if (!handler || id === "claude") return;
  const rows = await handler.postMessage({ action: "models", provider: id });
  if (!applyCatalog(id, rows)) throw new Error("No model list available.");
  try { localStorage.setItem(catalogKey(id), JSON.stringify(rows)); } catch {}
}

function desktopModels(id) {
  if (desktopChoices[id]) return desktopChoices[id];
  const base = MODELS_BY_PROVIDER[id];
  if (id === "claude") return ["sonnet", "opus", "haiku"].map(name => ({
    id: name, label: "Claude " + name[0].toUpperCase() + name.slice(1),
    sub: "Latest via Claude Code", efforts: name === "opus" ? ["low","medium","high","max"] : undefined
  })).concat(base);
  if (id === "gemini") return [
    { id:"gemini-helium", label:"Gemini Helium", sub:"Antigravity", efforts:["low","medium","high","xhigh"] },
    ...base.filter(m => m.id.startsWith("gemini-4-"))
  ];
  return base;
}

export function getProviderModels(provider, settings) {
  // The iPad app calls each provider's API directly, so it lists API models.
  if (isNativeApp()) return directModels(MODELS_BY_PROVIDER[provider] ? provider : "claude", settings);
  const base = (desktopSetup(settings) && desktopModels(provider)) || MODELS_BY_PROVIDER[provider] || MODELS_BY_PROVIDER.claude;
  const custom = ((settings && settings.customModels) || []).filter((m) => m.provider === provider);
  return base.concat(custom);
}

export function getSelection(settings) {
  const s = settings || {};
  const enabled = getEnabledProviders(s);
  let provider = s.aiProvider || enabled[0] || "claude";
  if (!MODELS_BY_PROVIDER[provider]) provider = enabled[0] || "claude";
  if (enabled.length && enabled.indexOf(provider) < 0) provider = enabled[0];

  let modelId = s.aiModelId;
  if (!modelId && s.aiModel && s.aiModel.indexOf(":") > 0) {
    const parts = s.aiModel.split(":");
    if (parts[0] === "agy") {
      modelId = parts[1].replace(/-(low|medium|high|xhigh|max)$/, "");
    } else if (MODELS_BY_PROVIDER[parts[0]]) {
      modelId = parts[1];
    }
  }
  const activeModels = getProviderModels(provider, s);
  const modelObj = activeModels.find((m) => m.id === modelId) || activeModels[0];
  const efforts = modelObj.efforts || ["low", "medium", "high"];
  let effort = s.effort || "medium";
  if (efforts.indexOf(effort) < 0) effort = efforts.indexOf("medium") >= 0 ? "medium" : efforts[0];
  return { provider, model: modelObj, effort, efforts, enabled };
}

function scanJsonObjects(str) {
  const results = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== "{") continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < str.length; j++) {
      const ch = str[j];
      if (inStr) {
        if (esc) { esc = false; }
        else if (ch === "\\") { esc = true; }
        else if (ch === '"') { inStr = false; }
      } else {
        if (ch === '"') inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              const parsed = JSON.parse(str.slice(i, j + 1));
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                results.push(parsed);
              }
            } catch {}
            i = j;
            break;
          }
        }
      }
    }
  }
  return results;
}

export function extractJsonReply(rawText) {
  const s = String(rawText || "").trim();
  if (!s) throw { message: "The AI returned an empty reply. Try again." };

  // 1. Try direct JSON.parse first (prevents breaking when "message" itself contains ```code``` fences!)
  try {
    const direct = JSON.parse(s);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) return direct;
  } catch {}

  // 2. Unwrap an outer markdown fence if present and parse that
  const fence = /^```(?:json)?\s*([\s\S]*?)```\s*$/i.exec(s) || /```json\s*([\s\S]*?)```/i.exec(s);
  if (fence && fence[1]) {
    try {
      const inner = JSON.parse(fence[1].trim());
      if (inner && typeof inner === "object" && !Array.isArray(inner)) return inner;
    } catch {}
  }

  // 3. Balanced-brace scan (handles preamble/trailing text even with extra braces)
  const objs = scanJsonObjects(s);
  if (objs.length) {
    for (let k = objs.length - 1; k >= 0; k--) {
      if ("message" in objs[k] || "done" in objs[k]) return objs[k];
    }
    return objs[objs.length - 1];
  }

  // 4. Plain-text fallback for non-JSON replies
  if (!s.startsWith("{")) {
    return { message: s, done: false, grade: null, missed: null, summary: null };
  }
  throw { message: "Couldn't read JSON from the AI's reply. Try again." };
}

function fetchWithTimeout(url, init, timeoutMs, externalSignal, authOpts) {
  const ac = new AbortController();
  const onExt = () => ac.abort();
  if (externalSignal) {
    if (externalSignal.aborted) ac.abort();
    else externalSignal.addEventListener("abort", onExt, { once: true });
  }
  let timedOut = false;
  const timer = timeoutMs ? setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs) : null;
  return bridgeFetch(url, Object.assign({}, init || {}, { signal: ac.signal }), authOpts).catch((err) => {
    // Our own timeout is not the caller cancelling: report it as an error of
    // its own, not an AbortError, which callers take as "the user stopped it".
    if (timedOut && !(externalSignal && externalSignal.aborted)) {
      throw { code: "timeout", message: "No answer within " + Math.round(timeoutMs / 1000) + " seconds. Try again." };
    }
    throw err;
  }).finally(() => {
    if (timer) clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExt);
  });
}

export async function checkBridgeHealth(bridgeUrl, opts) {
  // The iPad app has no bridge: "ready" means an API key is saved for that provider.
  if (isNativeApp()) return directHealth();
  if (typeof location !== "undefined" && location.protocol === "file:" && !(opts && opts.refresh)) {
    return { ok: false, offlineFile: true, providers: {} };
  }
  const base = (bridgeUrl || defaultBridgeUrl()).replace(/\/+$/, "");
  const suffix = opts && opts.refresh ? "?refresh=1" : "";
  // Background checks don't re-prompt for a pairing code once the user has cancelled one.
  const resp = await fetchWithTimeout(base + "/api/ai/health" + suffix, { method: "GET" }, desktopSetup({aiBridgeUrl:base}) ? 18000 : 4500, null, { interactive: false });
  if (!resp.ok) throw new Error("Bridge HTTP " + resp.status);
  return await resp.json();
}

export async function askViaBridge(bridgeUrl, sel, prompt, opts) {
  const base = (bridgeUrl || defaultBridgeUrl()).replace(/\/+$/, "");
  const resp = await fetchWithTimeout(
    base + "/api/ai/ask",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: sel.provider,
        model: sel.model.variants?.[sel.effort] || sel.model.id,
        effort: sel.effort,
        prompt,
      }),
    },
    130000,
    opts && opts.signal
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    throw { code: "bridge_error", message: data.error || ("AI companion error (HTTP " + resp.status + ")") };
  }
  return data;
}

export function installAIProviders() {
  const app = globalThis.OSR;
  if (!app || app.__aiProvidersInstalled) return;
  app.__aiProvidersInstalled = true;

  const origAsk = app.ask;
  if (!isNativeApp()) app.localModel = localModel;
  const origBoot = app.boot;
  const origTutorPrompt = app.tutorPrompt;

  // Enhance tutorPrompt so the tutor returns structured 4-part feedback for the corner notification
  if (origTutorPrompt && !app.__tutorPromptEnhanced) {
    app.__tutorPromptEnhanced = true;
    app.tutorPrompt = function (card, turns) {
      let base = origTutorPrompt.call(app, card, turns);
      const newJsonLine =
        'When done is true, in "message" briefly and plainly tell the student how they did in 1-3 short sentences, as a supervisor would (no flattery), and put the detailed breakdown into the JSON fields below.\n' +
        'Reply with JSON only: {"message": "...", "visual": null or one visual object as described above, "done": true|false, "grade": 1|2|3|4|null, "verdict": "right"|"partly"|"wrong"|null, "depth": 1|2|3|null, ' +
        '"gotRight": ["short bullet of what the student got right (empty array [] if none or not done)"], ' +
        '"partial": ["short bullet of what they partially got right (empty array [] if none or not done)"], ' +
        '"wrong": ["short bullet of what they got wrong or missed (empty array [] if none or not done)"], ' +
        '"improve": ["short actionable tip on what to improve next time (empty array [] if none or not done)"], ' +
        '"missed": "the main gap in one short sentence, or null", ' +
        '"summary": "when done: one short sentence on how they did; otherwise null"}';
      if (/Reply with JSON only:[\s\S]*$/i.test(base)) {
        base = base.replace(/Reply with JSON only:[\s\S]*$/i, newJsonLine);
      } else {
        base += "\n\n" + newJsonLine;
      }
      return base;
    };
  }

  app.boot = function () {
    const r = origBoot.apply(this, arguments);
    setTimeout(() => {
      try {
        if (
          app.col &&
          app.col.d &&
          app.col.d.settings &&
          typeof window !== "undefined" &&
          /^https?:$/i.test(window.location.protocol) &&
          !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname) &&
          !app.col.d.settings.ankiConnectUrl
        ) {
          app.col.d.settings.ankiConnectUrl = window.location.origin + "/api/ankiconnect";
        }
      } catch {}
    }, 500);
    return r;
  };

  // Latency and cost controls: every call's time and rough size go to Settings > AI tutor,
  // and the daily cap stops calls for the day (the tutor then gives offline hints).
  app.ask = function (prompt, tier, opts) {
    opts = opts || {};
    const s = (app.col && app.col.d && app.col.d.settings) || {};
    if (opts._retried) return askAny(prompt, tier, opts);
    if (overDailyCap(s)) {
      return Promise.reject({ code: "unavailable", message: "You've used today's " + s.aiDailyCap + " AI calls (Settings > AI tutor). The tutor gives offline hints until tomorrow." });
    }
    const t0 = Date.now(), inChars = String(prompt || "").length;
    return askAny(prompt, tier, opts).then((res) => {
      recordUsage(s, { ms: Date.now() - t0, inChars, outChars: JSON.stringify(res || "").length, model: app.lastModel });
      return res;
    }, (err) => {
      if (!(err && err.name === "AbortError")) recordUsage(s, { ms: Date.now() - t0, inChars, outChars: 0, ok: false });
      throw err;
    });
  };

  function askAny(prompt, tier, opts) {
    const s = (app.col && app.col.d && app.col.d.settings) || {};

    const local = app.localModel && app.localModel();
    if (local) {
      const start = Date.now();
      const progress = (text) => { if (app.toast) app.toast("In-browser model: " + text, "progress"); };
      return askLocal(local, prompt, opts.signal, progress).then(text => {
        const result = extractJsonReply(text);
        app.lastModel = local.model + " · local · " + ((Date.now()-start)/1000).toFixed(1) + "s";
        return result;
      });
    }
    // If AI hasn't been set up yet outside claude.ai, prompt to set it up right here or jump to Settings!
    if (!isAISetup(s)) {
      const notSetUp = { code: "not_setup", message: "Set up an AI provider in Settings to use the tutor." };
      // "Cancel" holds for the rest of this visit: the tutor carries on without AI.
      if (opts.tutor && app.aiNotNow) return Promise.reject(notSetUp);
      if (!opts._retried && app.win && app.win.OSRTabs && app.win.OSRTabs.aiSetupDialog) {
        return app.win.OSRTabs.aiSetupDialog({ fromTutor: true }).then((didSetup) => {
          if (!didSetup) { if (opts.tutor) app.aiNotNow = true; throw notSetUp; }
          return app.ask(prompt, tier, Object.assign({}, opts, { _retried: true }));
        });
      }
      return Promise.reject(notSetUp);
    }

    // Phone copy & paste only mode
    if (s.aiPhoneHandoffOnly && !getEnabledProviders(s).length) {
      if (app.win && app.win.OSRTabs && app.win.OSRTabs.aiHandoffDialog) {
        return app.win.OSRTabs.aiHandoffDialog(prompt, null).then((text) => {
          app.lastModel = "Copied reply";
          return extractJsonReply(text);
        });
      }
      return Promise.reject({ message: "Copy & Paste phone mode isn't available on this screen." });
    }

    const sel = getSelection(s);
    if (isInClaudeHost() && sel.provider === "claude") {
      return origAsk.call(app, prompt, tier, Object.assign({ model: sel.model.variants?.[sel.effort] || sel.model.id, effort: sel.effort }, opts));
    }

    if (isNativeApp()) {
      if (sel.model.id === "ios-paste") {
        return app.win.OSRTabs.aiHandoffDialog(prompt, "Copy the prompt, paste it into Gemini, then return with the answer.", true).then(text => {
          app.lastModel = "Gemini · copied reply";
          return extractJsonReply(text);
        });
      }
      return askDirect(sel, prompt, { signal: opts.signal, plan: s.aiIOSRoutes?.[sel.provider] === "plan" }).then((res) => {
        app.lastModel = (res && res.modelApplied) || sel.model.label;
        return extractJsonReply(res && res.text);
      });
    }

    const bridgeUrl = s.aiBridgeUrl || defaultBridgeUrl();
    return askViaBridge(bridgeUrl, sel, prompt, { signal: opts.signal }).then(
      (res) => {
        app.lastModel = (res && res.modelApplied) || sel.model.label;
        return extractJsonReply(res && res.text);
      },
      (err) => {
        if (err && err.name === "AbortError") throw err;
        // the bridge was reached but the AI took too long: an error, not "unreachable"
        if (err && err.code === "timeout") throw err;
        const isNetworkErr = !err || !err.code || err.code !== "bridge_error";
        if (isNetworkErr && !(opts.signal && opts.signal.aborted) && app.win && app.win.OSRTabs && app.win.OSRTabs.aiHandoffDialog) {
          return app.win.OSRTabs.aiHandoffDialog(
            prompt,
            "Neurogenesis Bridge isn't reachable (" + bridgeUrl + "). Start it on your computer, or copy this prompt into Claude, Gemini, or ChatGPT and paste the reply below."
          ).then((text) => {
            app.lastModel = sel.model.label + " (handoff)";
            return extractJsonReply(text);
          });
        }
        throw err;
      }
    );
  }
}

globalThis.OSRAI = {
  PROVIDERS,
  MODELS_BY_PROVIDER,
  EFFORT_LABELS,
  defaultBridgeUrl,
  isInClaudeHost,
  getEnabledProviders,
  isAISetup, browserModel: WEBGPU_MODELS[0].id,
  desktopSetup, refreshCatalog,
  getProviderModels,
  getSelection,
  extractJsonReply,
  checkBridgeHealth,
  askViaBridge,
  pairBridge,
  forgetBridge,
  isNativeApp,
  isBridgePaired: (url) => !!getBridgeToken(url || defaultBridgeUrl()),
  listLocalModels,
  hasWebGPU,
  WEBGPU_MODELS,
  usageLine,
  usageToday,
  install: installAIProviders,
};

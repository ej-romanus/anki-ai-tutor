// Whole-collection .colpkg two-way sync for Socratic Review.
// Supports both modern Anki v18 (.anki21b zstd + protobuf) and legacy v11 (.anki21/.anki2 JSON).

import * as fflate from "fflate";
import * as fzstd from "fzstd";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { initialize as zstdInitialize } from "../node_modules/@bokuweb/zstd-wasm/dist/web/module.js";
import { compress as zstdCompress } from "../node_modules/@bokuweb/zstd-wasm/dist/web/simple/compress.js";
import {
  decodeDeckCommon,
  encodeDeckCommon,
  decodeDeckKind,
  encodeDeckNormalKind,
  decodeDeckConfig,
  encodeDeckConfig,
  decodeNotetypeConfig,
  encodeNotetypeConfig,
  decodeFieldConfig,
  encodeFieldConfig,
  decodeTemplateConfig,
  encodeTemplateConfig,
  decodeMediaEntries,
  encodeMediaEntries,
} from "./proto.js";

const TE = new TextEncoder();
const TD = new TextDecoder();
const US = "\x1f";

// ---- Pure-JS SHA-1 (returns full 20-byte Uint8Array; works on file:// and sandboxed iframes) ----
export function sha1Bytes(input) {
  const data = input instanceof Uint8Array ? input : TE.encode(String(input || ""));
  const len = data.length;
  const bitLen = len * 8;
  const totalWords = (((len + 8) >> 6) + 1) * 16;
  const words = new Int32Array(totalWords);
  for (let i = 0; i < len; i++) {
    words[i >> 2] |= data[i] << (24 - (i % 4) * 8);
  }
  words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  words[totalWords - 2] = Math.floor(bitLen / 0x100000000);
  words[totalWords - 1] = bitLen >>> 0;

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Int32Array(80);

  for (let i = 0; i < totalWords; i += 16) {
    for (let j = 0; j < 80; j++) {
      if (j < 16) w[j] = words[i + j];
      else {
        const t = w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16];
        w[j] = (t << 1) | (t >>> 31);
      }
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let j = 0; j < 80; j++) {
      let f, k;
      if (j < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (j < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (j < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[j]) | 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = temp;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, h0 >>> 0, false);
  dv.setUint32(4, h1 >>> 0, false);
  dv.setUint32(8, h2 >>> 0, false);
  dv.setUint32(12, h3 >>> 0, false);
  dv.setUint32(16, h4 >>> 0, false);
  return out;
}

export function fieldChecksum(str) {
  const clean = stripForSort(str);
  const digest = sha1Bytes(clean);
  const dv = new DataView(digest.buffer);
  return dv.getUint32(0, false);
}

export function stripForSort(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<img[^>]*src=["']?([^"' >]+)[^>]*>/gi, " $1 ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

const GUID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~";
function makeGuid(id) {
  let x = BigInt(Math.max(1, Math.floor(id)));
  let s = "";
  do {
    s = GUID_CHARS[Number(x % 91n)] + s;
    x /= 91n;
  } while (x > 0n);
  return "osr" + s;
}

function idToMs(id) {
  const n = Number(id || 0);
  return n > 1e14 ? Math.floor(n / 1e3) : Math.floor(n);
}

function b64ToBytes(b64) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

function bytesToB64(u8) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString("base64");
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function mimeFor(name) {
  const ext = (String(name || "").split(".").pop() || "").toLowerCase();
  return {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    webp: "image/webp", svg: "image/svg+xml", mp3: "audio/mpeg", ogg: "audio/ogg",
    wav: "audio/wav", m4a: "audio/mp4",
  }[ext] || "application/octet-stream";
}

// ---- Lazy WASM runtime loader (accepts inlined WASM bytes via globalThis.__OSR_WASM__) ----
let _sqlitePromise = null;
let _zstdPromise = null;

// The published build keeps the WebAssembly (about 1.5 MB of base64) out of
// js/colpkg.bundle.js, so the app starts without it: js/colpkg.wasm.js sets
// window.__OSR_WASM__ and is fetched the first time the engine is needed.
// The single-file build carries it in <script type="text/plain"> tags instead.
const WASM_SCRIPT_URL = (() => {
  try {
    const cur = typeof document !== "undefined" && document.currentScript;
    return new URL("colpkg.wasm.js", (cur && cur.src) || new URL("js/", location.href)).href;
  } catch (e) {
    return "js/colpkg.wasm.js";
  }
})();
let _wasmFilePromise = null;

function wasmAvailable(key, scriptId) {
  if (globalThis.__OSR_WASM__ && globalThis.__OSR_WASM__[key]) return true;
  if (typeof document === "undefined") return true; // nothing to fetch it with
  const el = document.getElementById(scriptId);
  return !!(el && el.textContent);
}

function loadWasmFile(key, scriptId) {
  if (wasmAvailable(key, scriptId)) return Promise.resolve();
  if (!_wasmFilePromise) {
    _wasmFilePromise = new Promise((resolve, reject) => {
      const native = window.webkit?.messageHandlers?.socrates;
      if (native && window.__socratesBundledEngine && /^https?:$/.test(location.protocol)) {
        window.addEventListener("osr-engine", () => {
          if (wasmAvailable(key, scriptId)) resolve();
          else { _wasmFilePromise = null; reject(new Error("Missing bundled .colpkg engine.")); }
        }, { once: true });
        native.postMessage({ op: "engine" });
        return;
      }
      const s = document.createElement("script");
      s.src = WASM_SCRIPT_URL;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        _wasmFilePromise = null;
        s.remove();
        reject(new Error("Could not load the .colpkg engine (js/colpkg.wasm.js)."));
      };
      (document.head || document.documentElement).appendChild(s);
    });
  }
  return _wasmFilePromise;
}

const _wasmCache = {};
function takeEmbeddedWasm(key, scriptId) {
  if (_wasmCache[key]) return _wasmCache[key];
  if (globalThis.__OSR_WASM__ && globalThis.__OSR_WASM__[key]) {
    const bytes = b64ToBytes(globalThis.__OSR_WASM__[key]);
    _wasmCache[key] = bytes;
    return bytes;
  }
  if (typeof document !== "undefined") {
    const el = document.getElementById(scriptId);
    if (el && el.textContent) {
      const raw = b64ToBytes(el.textContent.trim());
      const bytes = el.dataset?.packed === "gzip" ? fflate.gunzipSync(raw) : raw;
      _wasmCache[key] = bytes;
      return bytes;
    }
  }
  return null;
}

async function getSqlite(customWasmBytes) {
  if (!_sqlitePromise) {
    _sqlitePromise = (async () => {
      if (!customWasmBytes) await loadWasmFile("sqlite", "osr-wasm-sqlite");
      let wasmBinary = customWasmBytes || takeEmbeddedWasm("sqlite", "osr-wasm-sqlite");
      const opts = { locateFile: (f) => f };
      if (wasmBinary) {
        opts.wasmBinary = wasmBinary;
        let instReject = null;
        const instFail = new Promise((_, rej) => { instReject = rej; });
        opts.instantiateWasm = (imports, successCallback) => {
          WebAssembly.instantiate(wasmBinary, imports).then((res) => {
            successCallback(res.instance, res.module);
          }, (err) => {
            if (instReject) instReject(err);
          });
          return {};
        };
        return await Promise.race([sqlite3InitModule(opts), instFail]);
      }
      return await sqlite3InitModule(opts);
    })().catch((err) => {
      _sqlitePromise = null;
      throw err;
    });
  }
  return _sqlitePromise;
}

async function getZstd(customWasmBytes) {
  if (!_zstdPromise) {
    _zstdPromise = (async () => {
      if (!customWasmBytes) await loadWasmFile("zstd", "osr-wasm-zstd");
      let wasmBinary = customWasmBytes || takeEmbeddedWasm("zstd", "osr-wasm-zstd");
      if (!wasmBinary) throw new Error("zstd WASM binary not available");
      const ab = wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength);
      await zstdInitialize(() => Promise.resolve(ab));
      return { compress: zstdCompress };
    })().catch((err) => {
      _zstdPromise = null;
      throw err;
    });
  }
  return _zstdPromise;
}

function isZstd(u8) {
  return u8 && u8.length >= 4 && u8[0] === 0x28 && u8[1] === 0xb5 && u8[2] === 0x2f && u8[3] === 0xfd;
}

function zstdDecompress(u8) {
  if (!u8 || !u8.length) return new Uint8Array(0);
  if (!isZstd(u8)) return u8;
  return fzstd.decompress(u8);
}

// ---- Open .colpkg / .apkg into SQLite WASM with Anki's unicase collation ----
export async function openColpkg(bytes, opts = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // In importOnly mode, first unzip only the database + media index + meta so huge media decks don't exhaust RAM.
  const coreNames = new Set(["collection.anki21b", "collection.anki21", "collection.anki2", "media", "meta"]);
  const baseName = (name) => String(name || "").split("/").pop();
  const filters = opts.importOnly ? { filter: f => coreNames.has(baseName(f.name)) } : {};
  const zipEntries = opts.rawSync ? {"collection.anki2":u8} : typeof Worker === "undefined" ? fflate.unzipSync(u8, filters) :
    await new Promise((resolve, reject) => fflate.unzip(u8, filters, (err, entries) => err ? reject(err) : resolve(entries)));

  const findEntry = (target) => {
    if (zipEntries[target] && zipEntries[target].length) return target;
    for (const k of Object.keys(zipEntries)) {
      if (baseName(k) === target && zipEntries[k] && zipEntries[k].length) return k;
    }
    return null;
  };
  const findEntryAny = (target) => {
    if (zipEntries[target]) return target;
    for (const k of Object.keys(zipEntries)) {
      if (baseName(k) === target) return k;
    }
    return null;
  };

  let format = null;
  let dbEntryName = null;
  const e21b = findEntry("collection.anki21b");
  const e21 = findEntry("collection.anki21");
  const e2 = findEntry("collection.anki2");
  if (e21b) {
    format = "v18";
    dbEntryName = e21b;
  } else if (e21) {
    format = "v11";
    dbEntryName = e21;
  } else if (e2) {
    format = "v11";
    dbEntryName = e2;
  } else {
    throw new Error("That file doesn't look like an Anki package (.apkg or .colpkg).");
  }
  const dirPrefix = dbEntryName.indexOf("/") >= 0 ? dbEntryName.slice(0, dbEntryName.lastIndexOf("/") + 1) : "";

  let dbBytes = zipEntries[dbEntryName];
  if (format === "v18" || isZstd(dbBytes)) {
    dbBytes = zstdDecompress(dbBytes);
  }
  dbBytes = new Uint8Array(dbBytes);
  // Clear WAL header bytes (2 -> 1) so sqlite3_deserialize can open in-memory DB cleanly
  if (dbBytes.length >= 20) {
    if (dbBytes[18] === 2) dbBytes[18] = 1;
    if (dbBytes[19] === 2) dbBytes[19] = 1;
  }

  const sqlite3 = await getSqlite(opts.sqliteWasm);
  const db = new sqlite3.oo1.DB();
  const capi = sqlite3.capi;
  const wasm = sqlite3.wasm;

  const cmpFn = wasm.installFunction("i(pipip)", (_pArg, lenA, ptrA, lenB, ptrB) => {
    const h = wasm.heap8u();
    const a = TD.decode(h.subarray(ptrA, ptrA + lenA)).toLowerCase();
    const b = TD.decode(h.subarray(ptrB, ptrB + lenB)).toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  });
  capi.sqlite3_create_collation_v2(db.pointer, "unicase", capi.SQLITE_UTF8, 0, cmpFn, 0);

  const p = wasm.allocFromTypedArray(dbBytes);
  const rc = capi.sqlite3_deserialize(
    db.pointer,
    "main",
    p,
    dbBytes.length,
    dbBytes.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE
  );
  if (rc !== 0) {
    try { wasm.dealloc(p); } catch {}
    try { db.close(); } catch {}
    try { wasm.uninstallFunction(cmpFn); } catch {}
    throw new Error("Couldn't open the Anki SQLite database (code " + rc + ").");
  }
  // Free the compressed DB bytes from zipEntries immediately to reduce peak RAM (especially on iOS)
  delete zipEntries[dbEntryName];

  try {
    // Confirm schema version from col table (Anki schema 16+ uses normalized decks/notetypes/deck_config tables)
    const colRow = db.selectObject("SELECT id, crt, mod, scm, ver, dty, usn, ls FROM col LIMIT 1");
    const hasNormalized = !!db.selectObject("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='notetypes'");
    const isV18Schema = !!(hasNormalized || (colRow && Number(colRow.ver) >= 16));

    // Parse media index defensively so a quirky/empty media member never blocks importing cards
    let mediaEntries = []; // [{ index: "0", name, size, sha1 }]
    let mediaByName = Object.create(null);
    const mediaKey = findEntryAny("media");
    const rawMedia = mediaKey ? zipEntries[mediaKey] : null;
    if (rawMedia && rawMedia.length) {
      try {
        if (format === "v18" || isZstd(rawMedia)) {
          const dec = zstdDecompress(rawMedia);
          if (dec && dec.length) {
            // Could be protobuf MediaEntries OR legacy JSON if someone mixed formats
            if (dec[0] === 0x7b) {
              const obj = JSON.parse(TD.decode(dec));
              for (const k of Object.keys(obj)) {
                const e = { index: k, name: obj[k], size: 0, sha1: new Uint8Array(0) };
                mediaEntries.push(e);
                mediaByName[e.name] = e;
              }
            } else {
              const list = decodeMediaEntries(dec);
              list.forEach((m, idx) => {
                const e = { index: String(idx), name: m.name, size: m.size, sha1: m.sha1 };
                mediaEntries.push(e);
                mediaByName[e.name] = e;
              });
            }
          }
        } else {
          const text = TD.decode(rawMedia).trim();
          if (text) {
            const obj = JSON.parse(text);
            for (const k of Object.keys(obj)) {
              const e = { index: k, name: obj[k], size: 0, sha1: new Uint8Array(0) };
              mediaEntries.push(e);
              mediaByName[e.name] = e;
            }
          }
        }
      } catch {}
    }

    return {
      format,
      isV18Schema,
      // the collection's modified / schema stamps as the file came
      colMeta: colRow ? { mod: Number(colRow.mod || 0), scm: Number(colRow.scm || 0) } : null,
      dbEntryName,
      sqlite3,
      db,
      cmpFn,
      zipEntries,
      mediaEntries,
      mediaByName,
      mediaDirty: false,
      opts,
      extractMedia(name) {
        const e = mediaByName[name];
        if (!e) return null;
        let raw = zipEntries[e.index] || (dirPrefix ? zipEntries[dirPrefix + e.index] : null);
        if (!raw && opts.importOnly) {
          try {
            const want1 = e.index;
            const want2 = dirPrefix + e.index;
            const picked = fflate.unzipSync(u8, { filter: (f) => f.name === want1 || f.name === want2 });
            raw = picked[want1] || picked[want2] || null;
          } catch {}
        }
        if (!raw) return null;
        try {
          return (format === "v18" || isZstd(raw)) ? zstdDecompress(raw) : raw;
        } catch {
          return raw;
        }
      },
      extractMediaBatch(names, maxBytes = 8 * 1024 * 1024) {
        const wantedIdx = new Map();
        for (const name of names) {
          const e = mediaByName[name];
          if (!e) continue;
          wantedIdx.set(e.index, name);
          if (dirPrefix) wantedIdx.set(dirPrefix + e.index, name);
        }
        if (!wantedIdx.size) return {};
        const out = {};
        if (opts.importOnly) {
          try {
            const picked = fflate.unzipSync(u8, {
              filter: (f) => wantedIdx.has(f.name) && (f.originalSize == null || f.originalSize <= maxBytes),
            });
            for (const [k, raw] of Object.entries(picked)) {
              const name = wantedIdx.get(k);
              if (!name || !raw || !raw.length) continue;
              try {
                const dec = (format === "v18" || isZstd(raw)) ? zstdDecompress(raw) : raw;
                if (dec && dec.length && dec.length <= maxBytes) out[name] = dec;
              } catch {
                if (raw.length <= maxBytes) out[name] = raw;
              }
            }
          } catch {}
        } else {
          for (const name of names) {
            const dec = this.extractMedia(name);
            if (dec && dec.length && dec.length <= maxBytes) out[name] = dec;
          }
        }
        return out;
      },
      close() {
        try { db.close(); } catch {}
        try { wasm.uninstallFunction(cmpFn); } catch {}
      },
    };
  } catch (err) {
    try { db.close(); } catch {}
    try { wasm.uninstallFunction(cmpFn); } catch {}
    throw err;
  }
}

// ---- Save modified .colpkg back to Uint8Array ----
export async function saveColpkg(handle) {
  const { db, sqlite3, format, dbEntryName, zipEntries, mediaEntries, mediaDirty, opts } = handle;
  const rawDb = sqlite3.capi.sqlite3_js_db_export(db.pointer);
  const outEntries = {};

  // Copy existing entries except the ones we rebuild
  for (const k of Object.keys(zipEntries)) {
    if (k === dbEntryName || (mediaDirty && k === "media")) continue;
    outEntries[k] = zipEntries[k];
  }

  if (format === "v18") {
    const zstd = await getZstd(opts.zstdWasm);
    outEntries[dbEntryName] = zstd.compress(rawDb, 3);
    if (mediaDirty || !outEntries["media"]) {
      const proto = encodeMediaEntries(mediaEntries);
      outEntries["media"] = zstd.compress(proto, 3);
    }
    if (!outEntries["meta"]) {
      outEntries["meta"] = new Uint8Array([0x08, 0x03]);
    }
  } else {
    outEntries[dbEntryName] = rawDb;
    if (mediaDirty || !outEntries["media"]) {
      const map = {};
      mediaEntries.forEach((e) => { map[e.index] = e.name; });
      outEntries["media"] = TE.encode(JSON.stringify(map));
    }
  }

  // Store zstd-compressed entries without double-deflating (level 0), deflate uncompressed ones
  const zipInput = {};
  for (const k of Object.keys(outEntries)) {
    const data = outEntries[k];
    if (format === "v18" && (k === dbEntryName || k === "media" || /^\d+$/.test(k))) {
      zipInput[k] = [data, { level: 0 }];
    } else {
      zipInput[k] = [data, { level: 6 }];
    }
  }
  if (typeof Worker === "undefined") return fflate.zipSync(zipInput);
  return new Promise((resolve, reject) => fflate.zip(zipInput, (err, bytes) => err ? reject(err) : resolve(bytes)));
}

// ---- Read full collection metadata, notes, cards, revlog from opened handle ----
function getConfigVal(db, key, fallback) {
  const row = db.selectObject("SELECT val FROM config WHERE key = ?", [key]);
  if (!row || row.val == null) return fallback;
  try {
    const str = row.val instanceof Uint8Array ? TD.decode(row.val) : String(row.val);
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function setConfigVal(db, key, val, nowSecs) {
  const bytes = TE.encode(JSON.stringify(val));
  db.exec({
    sql: "INSERT OR REPLACE INTO config (key, usn, mtime_secs, val) VALUES (?, -1, ?, ?)",
    bind: [key, nowSecs, bytes],
  });
}

function ankiTodayFor(crt, nowSecs) {
  return Math.max(0, Math.floor((nowSecs - crt) / 86400));
}

export function readColpkgData(handle, opts = {}) {
  const { db, isV18Schema } = handle;
  const nowSecs = Math.floor(Date.now() / 1e3);
  const colRow = db.selectObject("SELECT id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags FROM col LIMIT 1");
  const crt = Number(colRow.crt);
  const ankiToday = ankiTodayFor(crt, nowSecs);

  let rollover = 4;
  let nextPos = 1;
  const decks = [];
  const configs = [];
  const models = [];

  if (isV18Schema) {
    rollover = Number(getConfigVal(db, "rollover", 4));
    nextPos = Number(getConfigVal(db, "nextPos", 1));

    const deckRows = db.selectObjects("SELECT id, name, mtime_secs, usn, common, kind FROM decks");
    for (const r of deckRows) {
      const common = decodeDeckCommon(r.common);
      const kind = decodeDeckKind(r.kind);
      decks.push({
        id: Number(r.id),
        name: String(r.name).split(US).join("::"),
        conf: Number(kind.config_id || 1),
        dyn: !!kind.dyn,
        desc: kind.description || "",
        collapsed: !!common.study_collapsed,
      });
    }

    const dcRows = db.selectObjects("SELECT id, name, mtime_secs, usn, config FROM deck_config");
    for (const r of dcRows) {
      const c = decodeDeckConfig(r.config);
      configs.push({
        id: Number(r.id),
        name: String(r.name),
        newPerDay: c.newPerDay,
        revPerDay: c.revPerDay,
        learnSteps: c.learnSteps.length ? c.learnSteps : [1, 10],
        relearnSteps: c.relearnSteps.length ? c.relearnSteps : [10],
        retention: Math.round((c.retention || 0.9) * 100) / 100,
        maxIvl: c.maxIvl || 36500,
        leechFails: c.leechFails || 8,
        leechAction: c.leechAction === 0 ? "suspend" : "tag",
        buryNew: !!c.buryNew,
        buryRev: !!c.buryRev,
        buryInterday: !!c.buryInterday,
        w: c.w,
        newGather: c.newGather,
        newSort: c.newSort,
        reviewSort: c.reviewSort,
        newMix: c.newMix,
        interdayMix: c.interdayMix,
        autoplay: !c.disableAutoplay,
        replayQ: !c.skipQuestionReplay,
        showTimer: !!c.showTimer,
        maxAnswerSecs: c.maxAnswerSecs || 60,
        secsQ: c.secsQ || 0,
        secsA: c.secsA || 0,
        questionAction: c.questionAction || 0,
        answerAction: c.answerAction || 0,
        waitAudio: c.waitAudio !== false,
        easyDays: c.easyDays,
      });
    }

    const ntRows = db.selectObjects("SELECT id, name, mtime_secs, usn, config FROM notetypes");
    const fldRows = db.selectObjects("SELECT ntid, ord, name, config FROM fields ORDER BY ntid, ord");
    const tmplRows = db.selectObjects("SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord");
    const fldsByNt = Object.create(null);
    const tmplsByNt = Object.create(null);
    for (const f of fldRows) {
      (fldsByNt[f.ntid] = fldsByNt[f.ntid] || []).push(f);
    }
    for (const t of tmplRows) {
      (tmplsByNt[t.ntid] = tmplsByNt[t.ntid] || []).push(t);
    }
    for (const nt of ntRows) {
      const cfg = decodeNotetypeConfig(nt.config);
      const flist = (fldsByNt[nt.id] || []).map((f) => String(f.name));
      const tlist = (tmplsByNt[nt.id] || []).map((t) => {
        const tc = decodeTemplateConfig(t.config);
        return { name: String(t.name), q: tc.q, a: tc.a };
      });
      models.push({
        id: Number(nt.id),
        name: String(nt.name),
        cloze: cfg.kind === 1,
        sortf: cfg.sortf || 0,
        css: cfg.css || "",
        io: cfg.original_stock_kind === 6 || /image-occlusion/.test((tlist[0] && tlist[0].q) || ""),
        fields: flist,
        tmpls: tlist,
      });
    }
  } else {
    // Legacy v11 JSON schema in col table
    const conf = JSON.parse(colRow.conf || "{}");
    rollover = conf.rollover != null ? Number(conf.rollover) : 4;
    nextPos = Number(conf.nextPos || 1);

    const dObj = JSON.parse(colRow.decks || "{}");
    for (const k of Object.keys(dObj)) {
      const d = dObj[k];
      decks.push({
        id: Number(d.id),
        name: String(d.name),
        conf: Number(d.conf || 1),
        dyn: !!d.dyn,
        desc: d.desc || "",
        collapsed: !!d.collapsed,
      });
    }

    const dcObj = JSON.parse(colRow.dconf || "{}");
    for (const k of Object.keys(dcObj)) {
      const c = dcObj[k];
      const nw = c.new || {};
      const rv = c.rev || {};
      const lp = c.lapse || {};
      const w = (c.fsrsParams6 && c.fsrsParams6.length ? c.fsrsParams6 : null)
        || (c.fsrsParams5 && c.fsrsParams5.length ? c.fsrsParams5 : null)
        || (c.fsrsWeights && c.fsrsWeights.length ? c.fsrsWeights : null);
      configs.push({
        id: Number(c.id),
        name: String(c.name || "Default"),
        newPerDay: nw.perDay != null ? nw.perDay : 20,
        revPerDay: rv.perDay != null ? rv.perDay : 200,
        learnSteps: nw.delays && nw.delays.length ? nw.delays : [1, 10],
        relearnSteps: lp.delays && lp.delays.length ? lp.delays : [10],
        retention: c.desiredRetention != null ? c.desiredRetention : 0.9,
        maxIvl: rv.maxIvl != null ? rv.maxIvl : 36500,
        leechFails: lp.leechFails != null ? lp.leechFails : 8,
        leechAction: lp.leechAction === 0 ? "suspend" : "tag",
        buryNew: !!nw.bury,
        buryRev: !!rv.bury,
        buryInterday: !!c.buryInterdayLearning,
        w,
        newOrder: nw.order === 0 ? "random" : "due",
        autoplay: c.autoplay !== false,
        replayQ: c.replayq !== false,
        showTimer: !!c.timer,
        maxAnswerSecs: c.maxTaken || 60,
      });
    }

    const mObj = JSON.parse(colRow.models || "{}");
    for (const k of Object.keys(mObj)) {
      const m = mObj[k];
      const flist = (m.flds || []).slice().sort((a, b) => a.ord - b.ord).map((f) => f.name);
      const tlist = (m.tmpls || []).slice().sort((a, b) => a.ord - b.ord).map((t) => ({
        name: t.name,
        q: t.qfmt || "",
        a: t.afmt || "",
      }));
      models.push({
        id: Number(m.id),
        name: String(m.name),
        cloze: m.type === 1,
        sortf: m.sortf || 0,
        css: m.css || "",
        io: m.originalStockKind === 6 || /image-occlusion/.test((tlist[0] && tlist[0].q) || ""),
        fields: flist,
        tmpls: tlist,
      });
    }
  }

  // Read notes & cards
  const noteRows = db.selectObjects("SELECT id, guid, mid, mod, tags, flds FROM notes");
  const cardRows = db.selectObjects("SELECT id, nid, did, ord, mod, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data FROM cards");

  const cardsByNid = Object.create(null);
  for (const c of cardRows) {
    let cdata = {};
    if (c.data) {
      try { cdata = JSON.parse(c.data); } catch {}
    }
    const type = Number(c.type);
    const queue = Number(c.queue);
    // A card in a filtered deck: report its home deck and real due, as addon/sync.py does
    const due = Number(c.odid ? c.odue : c.due);
    // Anki keeps the steps still to go in left % 1000 (older versions put the
    // steps doable today in the thousands); the remaining count is what we want
    const stepsLeft = Number(c.left || 0) % 1000;
    const item = {
      id: Number(c.id),
      did: Number(c.odid || c.did),
      ord: Number(c.ord),
      mod: Number(c.mod),
      type,
      queue,
      ivl: Number(c.ivl),
      factor: Number(c.factor || 0),
      reps: Number(c.reps),
      lapses: Number(c.lapses),
      left: stepsLeft,
      flags: Number(c.flags || 0),
      s: cdata.s || null,
      d: cdata.d || null,
      lastReview: cdata.lrt || null,
    };
    if (queue === 1 || (queue < 0 && (type === 1 || type === 3) && due > 1e9)) {
      item.dueSecs = due;
    } else if (queue === 2 || queue === 3 || (queue < 0 && type === 2)) {
      item.dueDays = due - ankiToday;
    } else {
      item.pos = due;
    }
    (cardsByNid[c.nid] = cardsByNid[c.nid] || []).push(item);
  }

  const notes = noteRows.map((n) => ({
    id: Number(n.id),
    guid: String(n.guid || ""),
    mid: Number(n.mid),
    mod: Number(n.mod),
    tags: String(n.tags || "").trim().split(/\s+/).filter(Boolean),
    f: String(n.flds || "").split(US),
    cards: cardsByNid[n.id] || [],
  }));

  // Read revlog (last 365 days + full dayCounts for heatmap)
  const cutoffMs = opts.allReviews ? 0 : (nowSecs - 365 * 86400) * 1000;
  const revRows = db.selectObjects("SELECT id, cid, ease, ivl, lastIvl, time, type FROM revlog WHERE id >= ? ORDER BY id ASC", [cutoffMs]);
  const revlog = revRows.map((r) => [
    Number(r.id), Number(r.cid), Number(r.ease), Number(r.ivl), Number(r.lastIvl), Number(r.time), Number(r.type),
  ]);

  const allRevIds = db.selectObjects("SELECT id FROM revlog");
  const daysAgo = {};
  const todayKey = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4 - rollover * 36e5) / 864e5);
  for (const r of allRevIds) {
    const ms = Number(r.id);
    const dk = Math.floor((ms - new Date(ms).getTimezoneOffset() * 6e4 - rollover * 36e5) / 864e5);
    const ago = todayKey - dk;
    if (ago >= 0) daysAgo[ago] = (daysAgo[ago] || 0) + 1;
  }

  return {
    crt,
    ankiToday,
    rollover,
    nextPos,
    decks,
    configs,
    models,
    notes,
    noteIds: notes.map((n) => n.id),
    revlog,
    daysAgo,
  };
}

// ---- Anki-style millisecond ID allocator (NEVER allocates future timestamps!) ----
class IdAlloc {
  constructor(db, isV18Schema) {
    this.used = new Set();
    const addCol = (sql) => {
      try {
        for (const r of db.selectArrays(sql)) this.used.add(Number(r[0]));
      } catch {}
    };
    addCol("SELECT id FROM notes");
    addCol("SELECT id FROM cards");
    addCol("SELECT id FROM revlog");
    if (isV18Schema) {
      addCol("SELECT id FROM decks");
      addCol("SELECT id FROM deck_config");
      addCol("SELECT id FROM notetypes");
    } else {
      const colRow = db.selectObject("SELECT decks, dconf, models FROM col LIMIT 1");
      if (colRow) {
        for (const colKey of ["decks", "dconf", "models"]) {
          try {
            const obj = JSON.parse(colRow[colKey] || "{}");
            for (const k of Object.keys(obj)) this.used.add(Number(k));
          } catch {}
        }
      }
    }
  }

  // Returns an Anki-style 13-digit millisecond epoch ID guaranteed <= Date.now() and unique
  alloc(preferredId) {
    const now = Date.now();
    let cand = preferredId ? idToMs(preferredId) : now;
    if (!Number.isFinite(cand) || cand < 1e12 || cand > now) cand = now;
    while (this.used.has(cand)) cand--;
    this.used.add(cand);
    return cand;
  }
}

// ---- Push local Socratic Review changes into the opened .colpkg SQLite DB ----
export async function pushChangesToColpkg(handle, col, changes, mediaDataFn) {
  const { db, isV18Schema, format } = handle;
  const OSRCore = globalThis.OSRCore;
  const nowMs = Date.now();
  const nowSecs = Math.floor(nowMs / 1e3);
  const colRow = db.selectObject("SELECT id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags FROM col LIMIT 1");
  const crt = Number(colRow.crt);
  const ankiToday = ankiTodayFor(crt, nowSecs);
  const lastPull = Number((col.d.sync && col.d.sync.last) || 0);
  const ids = new IdAlloc(db, isV18Schema);

  // Legacy JSON caches (loaded once for v11, written back at end)
  let v11Conf = null, v11Decks = null, v11Dconf = null, v11Models = null, v11Tags = null;
  if (!isV18Schema) {
    v11Conf = JSON.parse(colRow.conf || "{}");
    v11Decks = JSON.parse(colRow.decks || "{}");
    v11Dconf = JSON.parse(colRow.dconf || "{}");
    v11Models = JSON.parse(colRow.models || "{}");
    v11Tags = JSON.parse(colRow.tags || "{}");
  }

  let nextPos = isV18Schema ? Number(getConfigVal(db, "nextPos", 1)) : Number(v11Conf.nextPos || 1);
  // Also make sure nextPos is > max existing new card due
  const maxPosRow = db.selectObject("SELECT MAX(due) as m FROM cards WHERE type = 0");
  if (maxPosRow && maxPosRow.m != null) nextPos = Math.max(nextPos, Number(maxPosRow.m) + 1);

  const result = {
    presets: {},
    models: {},
    decks: {},
    notes: {},
    cardIds: {},
    conflicts: [],
    reviews: 0,
    notesNewCount: 0,
    notesEditCount: 0,
    cardsUpdatedCount: 0,
    mediaAddedCount: 0,
    deletedCount: 0,
  };

  // Anki's own note and card mtimes as the file came, read before this push
  // changes anything: a field reorder or a retype below rewrites notes and
  // cards, and the conflict checks must see whether Anki changed them since
  // the last pull, not whether this push just did.
  const ankiNoteMod = new Map();
  for (const ne of (changes.notesEdit || [])) {
    const r = ne.anki ? db.selectObject("SELECT mod FROM notes WHERE id = ?", [Number(ne.anki)]) : null;
    if (r) ankiNoteMod.set(Number(ne.anki), Number(r.mod || 0));
  }
  const ankiCardMod = new Map();
  for (const c of (changes.cards || [])) {
    const r = c.anki ? db.selectObject("SELECT mod FROM cards WHERE id = ?", [Number(c.anki)]) : null;
    if (r) ankiCardMod.set(Number(c.anki), Number(r.mod || 0));
  }

  // Helpers for deck name conversion
  const toDbDeckName = (name) => isV18Schema ? String(name).split("::").join(US) : String(name);
  const fromDbDeckName = (name) => isV18Schema ? String(name).split(US).join("::") : String(name);

  function findDeckByName(name) {
    const dbName = toDbDeckName(name);
    if (isV18Schema) {
      const r = db.selectObject("SELECT id, name, common, kind FROM decks WHERE name = ? COLLATE unicase", [dbName]);
      return r ? { id: Number(r.id), name: fromDbDeckName(r.name), common: r.common, kind: r.kind } : null;
    }
    const low = name.toLowerCase();
    for (const k of Object.keys(v11Decks)) {
      if (String(v11Decks[k].name || "").toLowerCase() === low) return v11Decks[k];
    }
    return null;
  }

  function findDeckById(id) {
    if (!id) return null;
    if (isV18Schema) {
      const r = db.selectObject("SELECT id, name, common, kind FROM decks WHERE id = ?", [id]);
      return r ? { id: Number(r.id), name: fromDbDeckName(r.name), common: r.common, kind: r.kind } : null;
    }
    return v11Decks[String(id)] || null;
  }

  function ensureDeck(name, preferredId, confId, desc) {
    const parts = String(name || "Default").split("::").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return 1;
    let lastId = 1;
    for (let i = 1; i <= parts.length; i++) {
      const subName = parts.slice(0, i).join("::");
      const existing = findDeckByName(subName);
      if (existing) {
        lastId = Number(existing.id);
        continue;
      }
      const isLeaf = i === parts.length;
      const did = ids.alloc(isLeaf ? preferredId : null);
      const cid = isLeaf && confId ? Number(confId) : 1;
      const ddesc = isLeaf && desc != null ? String(desc) : "";
      if (isV18Schema) {
        const commonBytes = encodeDeckCommon({});
        const kindBytes = encodeDeckNormalKind({ config_id: cid, description: ddesc });
        db.exec({
          sql: "INSERT INTO decks (id, name, mtime_secs, usn, common, kind) VALUES (?, ?, ?, -1, ?, ?)",
          bind: [did, toDbDeckName(subName), nowSecs, commonBytes, kindBytes],
        });
      } else {
        v11Decks[String(did)] = {
          id: did, name: subName, mod: nowSecs, usn: -1, desc: ddesc, dyn: 0, conf: cid,
          collapsed: false, browserCollapsed: false,
          newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0],
          extendNew: 0, extendRev: 0,
        };
      }
      lastId = did;
    }
    return lastId;
  }

  function findModelById(mid) {
    if (!mid) return null;
    if (isV18Schema) {
      const nt = db.selectObject("SELECT id, name, config FROM notetypes WHERE id = ?", [mid]);
      if (!nt) return null;
      const cfg = decodeNotetypeConfig(nt.config);
      const flds = db.selectObjects("SELECT ord, name, config FROM fields WHERE ntid = ? ORDER BY ord", [mid]);
      const tmpls = db.selectObjects("SELECT ord, name, config FROM templates WHERE ntid = ? ORDER BY ord", [mid]);
      return {
        id: Number(nt.id),
        name: String(nt.name),
        cloze: cfg.kind === 1,
        sortf: cfg.sortf || 0,
        css: cfg.css || "",
        rawConfig: nt.config,
        flds: flds.map((f) => ({ ord: Number(f.ord), name: String(f.name), rawConfig: f.config })),
        tmpls: tmpls.map((t) => ({ ord: Number(t.ord), name: String(t.name), rawConfig: t.config, ...decodeTemplateConfig(t.config) })),
      };
    }
    const m = v11Models[String(mid)];
    if (!m) return null;
    return {
      id: Number(m.id),
      name: String(m.name),
      cloze: m.type === 1,
      sortf: m.sortf || 0,
      css: m.css || "",
      flds: (m.flds || []).slice().sort((a, b) => a.ord - b.ord),
      tmpls: (m.tmpls || []).slice().sort((a, b) => a.ord - b.ord).map((t) => ({ ord: t.ord, name: t.name, q: t.qfmt, a: t.afmt })),
      rawObj: m,
    };
  }

  function findMatchingModel(spec) {
    const allMids = isV18Schema
      ? db.selectArrays("SELECT id FROM notetypes").map((r) => Number(r[0]))
      : Object.keys(v11Models).map(Number);
    for (const mid of allMids) {
      const m = findModelById(mid);
      if (!m) continue;
      if (
        m.name.toLowerCase() === String(spec.name || "").toLowerCase() &&
        m.flds.length === spec.fields.length &&
        m.tmpls.length === spec.tmpls.length &&
        !!m.cloze === !!spec.cloze
      ) {
        return m;
      }
    }
    return null;
  }

  function uniqueModelName(base) {
    const taken = new Set(
      isV18Schema
        ? db.selectArrays("SELECT name FROM notetypes").map((r) => String(r[0]).toLowerCase())
        : Object.values(v11Models).map((m) => String(m.name || "").toLowerCase())
    );
    let cand = base || "Basic";
    if (!taken.has(cand.toLowerCase())) return cand;
    for (let i = 2; i < 1000; i++) {
      const next = cand + " (" + i + ")";
      if (!taken.has(next.toLowerCase())) return next;
    }
    return cand + "-" + Date.now();
  }

  function createModel(spec) {
    const existing = findMatchingModel(spec);
    if (existing) return existing.id;
    const mid = ids.alloc();
    const modelName = uniqueModelName(spec.name || "Basic");
    const fields = spec.fields || ["Front", "Back"];
    const tmpls = spec.tmpls || [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}<hr id=answer>{{Back}}" }];
    const css = spec.css || ".card {\n  font-family: arial;\n  font-size: 20px;\n  text-align: center;\n  color: black;\n  background-color: white;\n}\n";
    if (isV18Schema) {
      const reqs = spec.cloze ? [] : tmpls.map((_, idx) => ({ ord: idx, kind: 1, fields: [0] }));
      const ntCfg = encodeNotetypeConfig({
        cloze: !!spec.cloze,
        sortf: spec.sortf || 0,
        css,
        reqs,
        original_stock_kind: spec.io ? 6 : 0,
      });
      db.exec({
        sql: "INSERT INTO notetypes (id, name, mtime_secs, usn, config) VALUES (?, ?, ?, -1, ?)",
        bind: [mid, modelName, nowSecs, ntCfg],
      });
      fields.forEach((f, ord) => {
        const fname = typeof f === "string" ? f : f.name;
        db.exec({
          sql: "INSERT INTO fields (ntid, ord, name, config) VALUES (?, ?, ?, ?)",
          bind: [mid, ord, fname, encodeFieldConfig({ font_name: "Arial", font_size: 20 })],
        });
      });
      tmpls.forEach((t, ord) => {
        db.exec({
          sql: "INSERT INTO templates (ntid, ord, name, mtime_secs, usn, config) VALUES (?, ?, ?, ?, -1, ?)",
          bind: [mid, ord, t.name || ("Card " + (ord + 1)), nowSecs, encodeTemplateConfig({ q: t.q, a: t.a })],
        });
      });
    } else {
      v11Models[String(mid)] = {
        id: mid,
        name: modelName,
        type: spec.cloze ? 1 : 0,
        mod: nowSecs,
        usn: -1,
        sortf: spec.sortf || 0,
        did: 1,
        css,
        latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
        latexPost: "\\end{document}",
        latexsvg: false,
        flds: fields.map((f, ord) => ({
          name: typeof f === "string" ? f : f.name,
          ord, sticky: false, rtl: false, font: "Arial", size: 20, media: [],
        })),
        tmpls: tmpls.map((t, ord) => ({
          name: t.name || ("Card " + (ord + 1)),
          ord, qfmt: t.q, afmt: t.a, bqfmt: "", bafmt: "", did: null, bfont: "", bsize: 0,
        })),
        req: tmpls.map((_, ord) => [ord, "any", [0]]),
        tags: [],
        vers: [],
      };
    }
    return mid;
  }

  function addTagsToDb(tags) {
    if (!tags || !tags.length) return;
    for (const tag of tags) {
      if (!tag) continue;
      if (isV18Schema) {
        db.exec({
          sql: "INSERT OR IGNORE INTO tags (tag, usn, collapsed, config) VALUES (?, -1, 0, NULL)",
          bind: [tag],
        });
      } else {
        v11Tags[tag] = 0;
      }
    }
  }

  // ---- Wrap all SQLite mutations in a single transaction ----
  db.exec("BEGIN");
  try {
    // 1. Presets (deck_config)
    const presetMap = Object.create(null); // local id -> anki id
    for (const p of (changes.presets || [])) {
      let pid = p.anki ? Number(p.anki) : null;
      if (isV18Schema) {
        const existing = pid ? db.selectObject("SELECT id, config FROM deck_config WHERE id = ?", [pid]) : null;
        if (existing) {
          const cfgBytes = encodeDeckConfig(p, existing.config);
          db.exec({
            sql: "UPDATE deck_config SET name = ?, mtime_secs = ?, usn = -1, config = ? WHERE id = ?",
            bind: [p.name, nowSecs, cfgBytes, pid],
          });
        } else {
          pid = ids.alloc();
          // Start new preset from Anki's exact default deck_config bytes!
          const cfgBytes = encodeDeckConfig(p, null);
          db.exec({
            sql: "INSERT INTO deck_config (id, name, mtime_secs, usn, config) VALUES (?, ?, ?, -1, ?)",
            bind: [pid, p.name, nowSecs, cfgBytes],
          });
        }
      } else {
        const existing = pid && v11Dconf[String(pid)];
        if (!existing) pid = ids.alloc();
        const base = existing || {
          id: pid, name: p.name, mod: nowSecs, usn: -1, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
          new: { delays: [1, 10], ints: [1, 4, 0], initialFactor: 2500, order: 1, perDay: 20, bury: true, separate: true },
          rev: { perDay: 200, ease4: 1.3, ivlFct: 1, maxIvl: 36500, bury: true, hardFactor: 1.2, fuzz: 0.05 },
          lapse: { delays: [10], mult: 0, minInt: 1, leechFails: 8, leechAction: 1 },
        };
        base.name = p.name;
        base.mod = nowSecs;
        base.usn = -1;
        base.maxTaken = p.maxAnswerSecs || 60;
        base.autoplay = p.autoplay !== false;
        base.replayq = p.replayQ !== false;
        base.timer = p.showTimer ? 1 : 0;
        base.new.delays = p.learnSteps || [1, 10];
        base.new.perDay = p.newPerDay != null ? p.newPerDay : 20;
        base.new.bury = !!p.buryNew;
        base.rev.perDay = p.revPerDay != null ? p.revPerDay : 200;
        base.rev.maxIvl = p.maxIvl || 36500;
        base.rev.bury = !!p.buryRev;
        base.lapse.delays = p.relearnSteps || [10];
        base.lapse.leechFails = p.leechFails != null ? p.leechFails : 8;
        base.lapse.leechAction = p.leechAction === "suspend" ? 0 : 1;
        base.desiredRetention = p.retention || 0.9;
        if (p.w && p.w.length) {
          base.fsrsWeights = p.w;
          if (p.w.length >= 19) base.fsrsParams6 = p.w;
        }
        v11Dconf[String(pid)] = base;
      }
      result.presets[String(p.id)] = pid;
      presetMap[String(p.id)] = pid;
    }

    const resolveConfId = (conf) => {
      if (conf == null) return 1;
      if (presetMap[String(conf)]) return presetMap[String(conf)];
      if (typeof conf === "string" && conf.startsWith("a")) return Number(conf.slice(1)) || 1;
      return Number(conf) || 1;
    };

    // 2. Models (notetypes — create OR edit including field reorders without bumping notes.mod!)
    const modelMap = Object.create(null); // modelKey -> anki mid
    for (const m of (changes.models || [])) {
      let mid = m.anki ? Number(m.anki) : null;
      const existing = mid ? findModelById(mid) : null;
      if (!existing) {
        mid = createModel({
          name: m.name,
          cloze: !!m.cloze,
          css: m.css,
          sortf: m.sortf || 0,
          fields: (m.fields || []).map((f) => f.name),
          tmpls: m.tmpls || [],
        });
      } else {
        // Edit existing model
        const oldFlds = existing.flds;
        const newFlds = m.fields || [];
        const fieldOrderChanged =
          oldFlds.length !== newFlds.length ||
          newFlds.some((f, idx) => f.ord == null || Number(f.ord) !== idx);

        if (isV18Schema) {
          const reqs = m.cloze ? [] : (m.tmpls || []).map((_, idx) => ({ ord: idx, kind: 1, fields: [0] }));
          const ntCfg = encodeNotetypeConfig(
            { cloze: !!m.cloze, sortf: m.sortf || 0, css: m.css || "", reqs },
            existing.rawConfig
          );
          db.exec({
            sql: "UPDATE notetypes SET name = ?, mtime_secs = ?, usn = -1, config = ? WHERE id = ?",
            bind: [m.name, nowSecs, ntCfg, mid],
          });
          // Replace fields cleanly (avoids UNIQUE(name, ntid) collision during swaps/renames)
          db.exec({ sql: "DELETE FROM fields WHERE ntid = ?", bind: [mid] });
          newFlds.forEach((f, ord) => {
            const origFld = f.ord != null ? oldFlds[f.ord] : null;
            const fcfg = origFld && origFld.rawConfig
              ? origFld.rawConfig
              : encodeFieldConfig({ font_name: "Arial", font_size: 20 });
            db.exec({
              sql: "INSERT INTO fields (ntid, ord, name, config) VALUES (?, ?, ?, ?)",
              bind: [mid, ord, f.name, fcfg],
            });
          });
          // Replace templates cleanly
          const oldTmpls = existing.tmpls;
          db.exec({ sql: "DELETE FROM templates WHERE ntid = ?", bind: [mid] });
          (m.tmpls || []).forEach((t, ord) => {
            const origTmpl = t.ord != null ? oldTmpls[t.ord] : null;
            const tcfg = encodeTemplateConfig(
              { q: t.q, a: t.a },
              origTmpl ? origTmpl.rawConfig : null
            );
            db.exec({
              sql: "INSERT INTO templates (ntid, ord, name, mtime_secs, usn, config) VALUES (?, ?, ?, ?, -1, ?)",
              bind: [mid, ord, t.name, nowSecs, tcfg],
            });
          });
        } else {
          const rawM = existing.rawObj;
          rawM.name = m.name;
          rawM.mod = nowSecs;
          rawM.usn = -1;
          rawM.css = m.css || "";
          rawM.sortf = m.sortf || 0;
          rawM.flds = newFlds.map((f, ord) => {
            const orig = f.ord != null ? oldFlds[f.ord] : null;
            return Object.assign(
              { sticky: false, rtl: false, font: "Arial", size: 20, media: [] },
              orig || {},
              { name: f.name, ord }
            );
          });
          rawM.tmpls = (m.tmpls || []).map((t, ord) => ({
            name: t.name, ord, qfmt: t.q, afmt: t.a, bqfmt: "", bafmt: "", did: null, bfont: "", bsize: 0,
          }));
        }

        // Remap existing notes' flds if fields were added/removed/reordered.
        // CRITICAL: Do NOT bump notes.mod so pending notesEdit isn't blocked as a conflict!
        if (fieldOrderChanged) {
          const sortIdx = m.sortf || 0;
          const nRows = db.selectObjects("SELECT id, flds FROM notes WHERE mid = ?", [mid]);
          for (const nr of nRows) {
            const oldArr = String(nr.flds || "").split(US);
            const newArr = newFlds.map((f) => (f.ord != null && oldArr[f.ord] != null ? oldArr[f.ord] : ""));
            const sfld = stripForSort(newArr[sortIdx] || newArr[0] || "");
            const csum = fieldChecksum(newArr[0] || "");
            db.exec({
              sql: "UPDATE notes SET flds = ?, sfld = ?, csum = ?, usn = -1 WHERE id = ?",
              bind: [newArr.join(US), /^\d+$/.test(sfld) ? Number(sfld) : sfld, csum, nr.id],
            });
          }
        }

        // Remap card ordinals if templates were reordered/deleted
        const newTmpls = m.tmpls || [];
        const tmplChanged =
          existing.tmpls.length !== newTmpls.length ||
          newTmpls.some((t, idx) => t.ord == null || Number(t.ord) !== idx);
        if (tmplChanged && !m.cloze) {
          const oldToNew = Object.create(null);
          newTmpls.forEach((t, idx) => {
            if (t.ord != null) oldToNew[t.ord] = idx;
          });
          const cRows = db.selectObjects(
            "SELECT c.id, c.ord FROM cards c JOIN notes n ON c.nid = n.id WHERE n.mid = ?",
            [mid]
          );
          for (const cr of cRows) {
            if (oldToNew[cr.ord] == null) {
              db.exec({ sql: "DELETE FROM cards WHERE id = ?", bind: [cr.id] });
              db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 0)", bind: [cr.id] });
            } else if (oldToNew[cr.ord] !== cr.ord) {
              db.exec({ sql: "UPDATE cards SET ord = ?, usn = -1 WHERE id = ?", bind: [oldToNew[cr.ord], cr.id] });
            }
          }
        }
      }
      result.models[m.key] = mid;
      modelMap[m.key] = mid;
    }

    // 3. Decks (create / rename / update conf & desc)
    const deckMap = Object.create(null); // local id -> anki did
    for (const d of (changes.decks || [])) {
      const confId = d.conf != null ? resolveConfId(d.conf) : null;
      let did = d.anki ? Number(d.anki) : null;
      const existing = did ? findDeckById(did) : null;
      if (existing) {
        if (isV18Schema) {
          const kind = decodeDeckKind(existing.kind);
          if (confId != null) kind.config_id = confId;
          if (d.desc != null) kind.description = d.desc;
          // Ensure parent decks exist if renamed into hierarchy
          const parts = String(d.name).split("::").map((s) => s.trim()).filter(Boolean);
          if (parts.length > 1) ensureDeck(parts.slice(0, -1).join("::"));
          db.exec({
            sql: "UPDATE decks SET name = ?, mtime_secs = ?, usn = -1, kind = ? WHERE id = ?",
            bind: [toDbDeckName(d.name), nowSecs, encodeDeckNormalKind(kind), did],
          });
        } else {
          existing.name = d.name;
          existing.mod = nowSecs;
          existing.usn = -1;
          if (confId != null) existing.conf = confId;
          if (d.desc != null) existing.desc = d.desc;
        }
      } else {
        did = ensureDeck(d.name, d.id, confId || 1, d.desc || "");
      }
      result.decks[String(d.id)] = did;
      deckMap[String(d.id)] = did;
    }

    const resolveDeckId = (did) => {
      if (did == null) return 1;
      if (deckMap[String(did)]) return deckMap[String(did)];
      const existing = findDeckById(Number(did));
      if (existing) return Number(existing.id);
      const localDeck = col.deck && col.deck[did];
      if (localDeck) {
        if (localDeck.anki && findDeckById(localDeck.anki)) return Number(localDeck.anki);
        const created = ensureDeck(localDeck.name, localDeck.id, resolveConfId(localDeck.conf), localDeck.desc);
        deckMap[String(did)] = created;
        result.decks[String(did)] = created;
        return created;
      }
      return 1;
    };

    // 4. Retypes (note type changes on existing Anki notes)
    for (const rt of (changes.retype || [])) {
      let toMid = rt.toAnki ? Number(rt.toAnki) : (modelMap[rt.to] || null);
      if (!toMid) {
        const tm = (col.d.models && col.d.models[rt.to]) || (OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES[rt.toKind]);
        if (tm) toMid = createModel(tm);
      }
      const targetModel = findModelById(toMid);
      if (!targetModel) continue;
      for (const nid of (rt.notes || [])) {
        const nr = db.selectObject("SELECT id, flds FROM notes WHERE id = ?", [nid]);
        if (!nr) continue;
        const oldArr = String(nr.flds || "").split(US);
        const newArr = new Array(targetModel.flds.length).fill("");
        const fMap = rt.fields || [];
        for (let srcIdx = 0; srcIdx < fMap.length; srcIdx++) {
          const dstIdx = fMap[srcIdx];
          if (dstIdx != null && dstIdx >= 0 && dstIdx < newArr.length && oldArr[srcIdx] != null) {
            newArr[dstIdx] = oldArr[srcIdx];
          }
        }
        const sfld = stripForSort(newArr[targetModel.sortf || 0] || newArr[0] || "");
        const csum = fieldChecksum(newArr[0] || "");
        db.exec({
          sql: "UPDATE notes SET mid = ?, flds = ?, sfld = ?, csum = ?, mod = ?, usn = -1 WHERE id = ?",
          bind: [toMid, newArr.join(US), /^\d+$/.test(sfld) ? Number(sfld) : sfld, csum, nowSecs, nid],
        });
        const tMap = rt.tmpls || [];
        const cRows = db.selectObjects("SELECT id, ord FROM cards WHERE nid = ?", [nid]);
        for (const cr of cRows) {
          const dstOrd = tMap[cr.ord];
          if (dstOrd == null || dstOrd < 0) {
            db.exec({ sql: "DELETE FROM cards WHERE id = ?", bind: [cr.id] });
            db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 0)", bind: [cr.id] });
          } else if (dstOrd !== cr.ord) {
            db.exec({ sql: "UPDATE cards SET ord = ?, mod = ?, usn = -1 WHERE id = ?", bind: [dstOrd, nowSecs, cr.id] });
          }
        }
      }
    }

    // 5. New Notes (with Anki-style millisecond IDs!)
    const localCardToAnki = Object.create(null); // local cid -> anki cid
    const newAnkiCardIds = new Set();

    for (const n of (changes.notesNew || [])) {
      // Already in this file (an earlier result of this note's sync that
      // came back, or an .apkg the app made): map it, never add it twice.
      const knownRow = n.guid ? db.selectObject("SELECT id, mid FROM notes WHERE guid = ?", [String(n.guid)]) : null;
      if (knownRow) {
        const known = Number(knownRow.id);
        const cardMap = {};
        for (const c of (n.cards || [])) {
          let cr = db.selectObject("SELECT id FROM cards WHERE nid = ? AND ord = ?", [known, c.ord || 0]);
          if (!cr) {
            const cid = ids.alloc(c.id);
            db.exec({
              sql: "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '{}')",
              bind: [cid, known, resolveDeckId(c.did || n.did || 1), c.ord || 0, nowSecs, nextPos++],
            });
            newAnkiCardIds.add(cid);
            cr = { id: cid };
          }
          cardMap[String(c.id)] = Number(cr.id);
          localCardToAnki[String(c.id)] = Number(cr.id);
        }
        result.notes[String(n.id)] = { nid: known, cards: cardMap };
        result.notesKnownCount = (result.notesKnownCount || 0) + 1;
        continue;
      }
      // Resolve model
      let mid = n.ankiMid ? Number(n.ankiMid) : (n.modelKey && modelMap[n.modelKey]) || null;
      if (!mid || !findModelById(mid)) {
        const localM =
          (n.modelKey && col.d.models && col.d.models[n.modelKey]) ||
          (n.kind && col.d.models && col.d.models[n.kind]) ||
          (n.kind && OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES[n.kind]) ||
          (OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES.basic);
        mid = createModel(localM || { name: "Basic", fields: ["Front", "Back"], tmpls: [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}<hr id=answer>{{Back}}" }] });
        if (n.modelKey) modelMap[n.modelKey] = mid;
      }
      const model = findModelById(mid);
      const nid = ids.alloc(n.id);
      const flds = (n.f || []).slice();
      while (flds.length < model.flds.length) flds.push("");
      if (flds.length > model.flds.length) flds.length = model.flds.length;
      const sfld = stripForSort(flds[model.sortf || 0] || flds[0] || "");
      const csum = fieldChecksum(flds[0] || "");
      const tags = (n.tags || []).filter(Boolean);
      const tagStr = tags.length ? " " + tags.join(" ") + " " : "";
      const guid = n.guid || makeGuid(nid);

      db.exec({
        sql: "INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data) VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')",
        bind: [nid, guid, mid, nowSecs, tagStr, flds.join(US), /^\d+$/.test(sfld) ? Number(sfld) : sfld, csum],
      });
      addTagsToDb(tags);

      const cardMap = {};
      for (const c of (n.cards || [])) {
        const cid = ids.alloc(c.id);
        const did = resolveDeckId(c.did || n.did || 1);
        const pos = nextPos++;
        db.exec({
          sql: "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '{}')",
          bind: [cid, nid, did, c.ord || 0, nowSecs, pos],
        });
        cardMap[String(c.id)] = cid;
        localCardToAnki[String(c.id)] = cid;
        newAnkiCardIds.add(cid);
      }

      result.notes[String(n.id)] = { nid, cards: cardMap };
      result.notesNewCount++;
    }

    // 6. Three-way merge from the saved first edit, including same-second edits.
    for (const ne of (changes.notesEdit || [])) {
      const nr = db.selectObject("SELECT id, mid, mod, flds, tags FROM notes WHERE id = ?", [ne.anki]);
      if (!nr) {
        result.conflicts.push({ nid:Number(ne.anki), kind:"note_edit" });
        continue;
      }
      const ankiMod = ankiNoteMod.get(Number(nr.id)) ?? Number(nr.mod || 0);
      const model = findModelById(nr.mid);
      const flds = (ne.f || []).slice();
      let tags = (ne.tags || []).filter(Boolean);
      const base = ne.base, remote = nr.flds.split(US);
      if (Array.isArray(base?.fields) && Array.isArray(base.tags)) {
        if (remote.length !== base.fields.length || flds.length !== remote.length ||
            remote.some((v,i)=>v!==base.fields[i] && flds[i]!==base.fields[i] && flds[i]!==v)) {
          result.conflicts.push({nid:Number(nr.id),kind:"note_edit"});
          continue;
        }
        remote.forEach((v,i)=>{ if (flds[i]===base.fields[i]) flds[i]=v; });
        const original = new Set(base.tags), local = new Set(tags);
        const other = nr.tags.trim().split(/\s+/).filter(Boolean);
        tags = [...new Set([...other.filter(t=>!original.has(t)||local.has(t)), ...tags.filter(t=>!original.has(t))])];
      } else if (lastPull && ankiMod > lastPull) {
        result.conflicts.push({nid:Number(nr.id),kind:"note_edit"});
        continue;
      }
      if (model) {
        while (flds.length < model.flds.length) flds.push("");
        if (flds.length > model.flds.length) flds.length = model.flds.length;
      }
      const sortIdx = model ? (model.sortf || 0) : 0;
      const sfld = stripForSort(flds[sortIdx] || flds[0] || "");
      const csum = fieldChecksum(flds[0] || "");
      const tagStr = tags.length ? " " + tags.join(" ") + " " : "";
      db.exec({
        sql: "UPDATE notes SET flds = ?, tags = ?, sfld = ?, csum = ?, mod = ?, usn = -1 WHERE id = ?",
        bind: [flds.join(US), tagStr, /^\d+$/.test(sfld) ? Number(sfld) : sfld, csum, nowSecs, nr.id],
      });
      addTagsToDb(tags);
      result.notesEditCount++;
    }

    // 7. Cards & Revlogs (scheduling, flags, deck moves, new cards on existing notes, conflict handling)
    for (const c of (changes.cards || [])) {
      let cid = c.anki ? Number(c.anki) : (localCardToAnki[String(c.id)] || null);
      if (!cid && c.new && c.nid) {
        // New card created on an already-synced Anki note (e.g. new cloze ordinal or template)
        const existingOrd = db.selectObject("SELECT id FROM cards WHERE nid = ? AND ord = ?", [c.nid, c.ord || 0]);
        if (existingOrd) {
          cid = Number(existingOrd.id);
        } else {
          cid = ids.alloc(c.id);
          const did = resolveDeckId(c.did || 1);
          const pos = nextPos++;
          db.exec({
            sql: "INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data) VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '{}')",
            bind: [cid, c.nid, did, c.ord || 0, nowSecs, pos],
          });
          newAnkiCardIds.add(cid);
        }
        result.cardIds[String(c.id)] = cid;
        localCardToAnki[String(c.id)] = cid;
      }
      if (!cid) continue;

      const cardRow = db.selectObject("SELECT id, nid, did, mod, type, queue, due, ivl, factor, reps, lapses, left, odid, odue, flags, data FROM cards WHERE id = ?", [cid]);
      if (!cardRow) continue;

      // As addon/sync.py: Anki changed this card since the last pull if its
      // mtime (as the file came) or its latest review is newer than the pull.
      // Read Anki's latest review BEFORE inserting ours.
      const localReviews = c.reviews || [];
      const lastAnkiRev = Number((db.selectObject("SELECT MAX(id) AS m FROM revlog WHERE cid = ?", [cid]) || {}).m || 0);
      const ankiMod = ankiCardMod.has(cid) ? ankiCardMod.get(cid) : Number(cardRow.mod || 0);
      const changedInAnki = !!lastPull && !c.new && !newAnkiCardIds.has(cid) &&
        (ankiMod > lastPull || lastAnkiRev > lastPull * 1000);
      const firstLocalRev = localReviews.reduce((m, rv) => {
        const id = Number(rv.id) || 0;
        return id && (!m || id < m) ? id : m;
      }, 0);

      // Insert local revlog entries (always keep both sets of reviews!)
      let lastLocalRevMs = 0;
      for (const rv of localReviews) {
        // already in the file (a resend of a file that reached Anki): as addon/sync.py, not twice
        const want = idToMs(rv.id);
        // A new note can share the millisecond of an unrelated review.
        // Only the revlog primary key constrains the review timestamp.
        let rid = want;
        if (!Number.isSafeInteger(rid) || rid < 1e12) throw Error("Invalid review timestamp.");
        // Retries must also find a previously shifted review after a collision.
        let existing;
        while ((existing = db.selectObject("SELECT cid FROM revlog WHERE id=?", [rid])) && Number(existing.cid)!==cid) rid++;
        if (rid !== want) (result.reviewIds ||= {})[c.id + ":" + rv.id] = rid;
        if (existing) continue;
        ids.used.add(rid);
        db.exec({
          sql: "INSERT OR IGNORE INTO revlog (id, cid, usn, ease, ivl, lastIvl, factor, time, type) VALUES (?, ?, -1, ?, ?, ?, 0, ?, ?)",
          bind: [rid, cid, rv.ease || 3, rv.ivl || 0, rv.lastIvl || 0, Math.min(60000, Math.max(0, Math.round(rv.time || 0))), rv.type || 0],
        });
        result.reviews++;
        if (rid > lastLocalRevMs) lastLocalRevMs = rid;
      }

      // Anki's schedule wins when it was changed after the app's first review here
      if (changedInAnki && lastAnkiRev > firstLocalRev) {
        result.conflicts.push({ cid, nid: Number(cardRow.nid), kind: "schedule" });
        continue;
      }

      // Update card state, flags, deck
      // A card in a filtered deck goes home (as addon/sync.py's _apply_state):
      // start from its home deck and real due, and clear odid/odue below.
      const inFiltered = Number(cardRow.odid || 0) !== 0;
      const did = c.did != null ? resolveDeckId(c.did) : Number(inFiltered ? cardRow.odid : cardRow.did);
      const flags = c.flags != null ? Number(c.flags) : Number(cardRow.flags || 0);
      let type = Number(cardRow.type);
      let queue = Number(cardRow.queue);
      let due = Number(inFiltered ? cardRow.odue : cardRow.due);
      let ivl = Number(cardRow.ivl);
      let reps = Number(cardRow.reps);
      let lapses = Number(cardRow.lapses);
      let left = Number(cardRow.left);
      let factor = Number(cardRow.factor || 0);
      let cdata = {};
      if (cardRow.data) {
        try { cdata = JSON.parse(cardRow.data); } catch {}
      }

      if (c.state) {
        const st = c.state;
        if (st.type != null) type = Math.max(0, Math.round(Number(st.type) || 0));
        if (st.queue != null) queue = Math.round(Number(st.queue) || 0);
        if (st.ivl != null) ivl = Math.max(0, Math.round(Number(st.ivl) || 0));
        if (st.reps != null) reps = Math.max(0, Math.round(Number(st.reps) || 0));
        if (st.lapses != null) lapses = Math.max(0, Math.round(Number(st.lapses) || 0));
        if ("dueSecs" in st && st.dueSecs != null) {
          due = Math.round(Number(st.dueSecs));
        } else if ("dueDays" in st && st.dueDays != null) {
          due = Math.round(ankiToday + Number(st.dueDays));
        } else if (type === 0 && queue === 0 && !newAnkiCardIds.has(cid)) {
          // Forgotten card back to New queue
          due = nextPos++;
          ivl = 0; reps = 0; lapses = 0; left = 0; factor = 0;
          delete cdata.s; delete cdata.d; delete cdata.lrt;
        }
        if (st.stepsLeft != null) {
          left = Math.max(1, Math.round(Number(st.stepsLeft) || 1));
        } else if (type === 2 || type === 0) {
          left = 0;
        }
        if (st.s != null) {
          cdata.s = Math.round(Number(st.s) * 1e4) / 1e4;
          cdata.d = Math.round(Number(st.d || 5) * 1e4) / 1e4;
          if (!cdata.dr) {
            const localCard = col.card && col.card[c.id];
            const cc = localCard ? col.cconf(localCard) : null;
            cdata.dr = Math.round(((cc && cc.retention) || 0.9) * 100) / 100;
          }
          if (!factor && type === 2) factor = 2500;
        }
        if (lastLocalRevMs) {
          cdata.lrt = Math.floor(lastLocalRevMs / 1000);
        }
      }
      ivl = Math.max(0, Math.round(Number(ivl) || 0));
      factor = Math.max(0, Math.min(65535, Math.round(Number(factor) || 0)));
      reps = Math.max(0, Math.round(Number(reps) || 0));
      lapses = Math.max(0, Math.round(Number(lapses) || 0));
      left = Math.max(0, Math.round(Number(left) || 0));
      due = Math.max(-2147483648, Math.min(2147483647, Math.round(Number(due) || 0)));

      const dataStr = Object.keys(cdata).length ? JSON.stringify(cdata) : (isV18Schema ? "{}" : "");
      db.exec({
        sql: "UPDATE cards SET did = ?, mod = ?, usn = -1, type = ?, queue = ?, due = ?, ivl = ?, factor = ?, reps = ?, lapses = ?, left = ?, odid = 0, odue = 0, flags = ?, data = ? WHERE id = ?",
        bind: [did, nowSecs, type, queue, due, ivl, factor, reps, lapses, left, flags, dataStr, cid],
      });
      result.cardsUpdatedCount++;
    }

    // 8. Deletions (notes, cards, decks, models) + graves
    for (const cid of (changes.cardsDelete || [])) {
      const ex = db.selectObject("SELECT id FROM cards WHERE id = ?", [cid]);
      if (ex) {
        db.exec({ sql: "DELETE FROM cards WHERE id = ?", bind: [cid] });
        db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 0)", bind: [cid] });
        result.deletedCount++;
      }
    }
    for (const nid of (changes.notesDelete || [])) {
      const ex = db.selectObject("SELECT id FROM notes WHERE id = ?", [nid]);
      if (ex) {
        const cids = db.selectArrays("SELECT id FROM cards WHERE nid = ?", [nid]).map((r) => Number(r[0]));
        db.exec({ sql: "DELETE FROM cards WHERE nid = ?", bind: [nid] });
        db.exec({ sql: "DELETE FROM notes WHERE id = ?", bind: [nid] });
        db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 1)", bind: [nid] });
        for (const cid of cids) {
          db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 0)", bind: [cid] });
        }
        result.deletedCount++;
      }
    }
    for (const did of (changes.decksDelete || [])) {
      if (Number(did) === 1) continue;
      if (isV18Schema) {
        const ex = db.selectObject("SELECT id FROM decks WHERE id = ?", [did]);
        if (ex) {
          db.exec({ sql: "DELETE FROM decks WHERE id = ?", bind: [did] });
          db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 2)", bind: [did] });
          result.deletedCount++;
        }
      } else if (v11Decks[String(did)]) {
        delete v11Decks[String(did)];
        db.exec({ sql: "INSERT OR IGNORE INTO graves (usn, oid, type) VALUES (-1, ?, 2)", bind: [did] });
        result.deletedCount++;
      }
    }
    for (const mid of (changes.modelsDelete || [])) {
      const inUse = db.selectValue("SELECT count(*) FROM notes WHERE mid = ?", [mid]);
      if (inUse) continue;
      if (isV18Schema) {
        db.exec({ sql: "DELETE FROM fields WHERE ntid = ?", bind: [mid] });
        db.exec({ sql: "DELETE FROM templates WHERE ntid = ?", bind: [mid] });
        db.exec({ sql: "DELETE FROM notetypes WHERE id = ?", bind: [mid] });
      } else {
        delete v11Models[String(mid)];
      }
    }

    // 9. Update col metadata & nextPos
    if (isV18Schema) {
      setConfigVal(db, "nextPos", nextPos, nowSecs);
      db.exec({ sql: "UPDATE col SET mod = ?, usn = -1", bind: [nowMs] });
    } else {
      v11Conf.nextPos = nextPos;
      db.exec({
        sql: "UPDATE col SET mod = ?, usn = -1, conf = ?, models = ?, decks = ?, dconf = ?, tags = ?",
        bind: [nowMs, JSON.stringify(v11Conf), JSON.stringify(v11Models), JSON.stringify(v11Decks), JSON.stringify(v11Dconf), JSON.stringify(v11Tags)],
      });
    }

    db.exec("COMMIT");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }

  // 10. Media additions (outside SQLite transaction; modifies zip entries + media index)
  const mediaNames = new Set(changes.media || []);
  // Also collect media referenced in newly added or edited notes
  const mediaRe = /<img[^>]*?src=["']?([^"' >]+)|\[sound:([^\]]+)\]/gi;
  const scanFields = (arr) => {
    for (const f of (arr || [])) {
      mediaRe.lastIndex = 0;
      let m;
      while ((m = mediaRe.exec(String(f || "")))) {
        const name = m[1] || m[2];
        if (name && !/^(https?:|data:|blob:)/.test(name)) mediaNames.add(name);
      }
    }
  };
  (changes.notesNew || []).forEach((n) => scanFields(n.f));
  (changes.notesEdit || []).forEach((n) => scanFields(n.f));

  if (mediaNames.size && mediaDataFn) {
    let nextIdx = 0;
    for (const e of handle.mediaEntries) {
      const n = parseInt(e.index, 10);
      if (Number.isFinite(n) && n >= nextIdx) nextIdx = n + 1;
    }
    const zstd = format === "v18" ? await getZstd(handle.opts.zstdWasm) : null;
    for (const name of mediaNames) {
      if (handle.mediaByName[name]) continue;
      const b64 = await mediaDataFn(name);
      if (!b64) continue;
      const rawBytes = b64ToBytes(b64);
      const idxStr = String(nextIdx++);
      handle.zipEntries[idxStr] = format === "v18" ? zstd.compress(rawBytes, 3) : rawBytes;
      const entry = {
        index: idxStr,
        name,
        size: rawBytes.length,
        sha1: sha1Bytes(rawBytes),
      };
      handle.mediaEntries.push(entry);
      handle.mediaByName[name] = entry;
      handle.mediaDirty = true;
      result.mediaAddedCount++;
    }
  }

  result.mtime = nowSecs;
  return result;
}

// ---- Pull data from .colpkg into Socratic Review Col instance ----
// Notes here that Anki no longer has, leaving out those with unsent work.
function notesGone(data, col) {
  const inFile = Object.create(null);
  data.noteIds.forEach((id) => { inFile[id] = 1; });
  return col.d.notes.filter((n) => {
    if (!n.anki || inFile[n.anki] || n.dirty || n.fdirty) return false;
    return !(col.cardsOf[n.id] || []).some((c) => c.dirty);
  });
}

export function pullDataIntoCol(data, col) {
  const OSRCore = globalThis.OSRCore;
  const enums = globalThis.OSRSyncEnums || {
    GATHER: { 0: "deck", 5: "deckRandom", 1: "posAsc", 2: "posDesc", 3: "randomNotes", 4: "randomCards" },
    NSORT: { 0: "template", 1: "gather", 2: "templateRandom", 3: "noteRandomTemplate", 4: "random" },
    RSORT: { 0: "day", 1: "dayDeck", 2: "deckDay", 3: "ivlAsc", 4: "ivlDesc", 5: "easeAsc", 6: "easeDesc", 7: "rAsc", 11: "rDesc", 12: "overdue", 8: "random", 9: "added", 10: "addedDesc" },
    MIX: { 0: "mix", 1: "after", 2: "before" },
    QACT: { 0: "answer", 1: "reminder" },
    AACT: { 0: "bury", 1: "again", 2: "good", 3: "hard", 4: "reminder" },
  };
  const S = col.d;
  const today = OSRCore.today();
  const pulled = { notes: 0, reviews: 0 };

  // Decks
  const deckByAnki = Object.create(null);
  S.decks.forEach((d) => { if (d.anki) deckByAnki[d.anki] = d; });
  data.decks.forEach((d) => {
    if (d.dyn) return;
    let cur = deckByAnki[d.id] || col.deckByName[d.name.toLowerCase()];
    if (!cur) {
      cur = { id: d.id, name: d.name, conf: "a" + d.conf };
      S.decks.push(cur);
    }
    if (!cur.dirty) cur.name = d.name;
    cur.anki = d.id;
    if (!cur.confDirty) cur.conf = "a" + d.conf;
    if (!cur.descDirty && d.desc != null) cur.desc = d.desc;
    if (d.collapsed) {
      S.conf.collapsed = S.conf.collapsed || {};
      S.conf.collapsed[cur.id] = 1;
    }
  });
  const keepDeck = Object.create(null);
  data.decks.forEach((d) => { keepDeck[d.id] = 1; });
  S.decks = S.decks.filter((d) => !d.anki || keepDeck[d.anki] || d.dirty);

  // Presets (dconf)
  data.configs.forEach((c) => {
    const aid = "a" + c.id;
    const cur = S.dconf.find((x) => x.id === aid);
    if (cur && cur.dirtyLocal) return;
    const mapped = {
      id: aid,
      anki: c.id,
      name: c.name,
      newPerDay: c.newPerDay,
      revPerDay: c.revPerDay,
      learnSteps: c.learnSteps,
      relearnSteps: c.relearnSteps,
      retention: c.retention,
      maxIvl: c.maxIvl,
      leechFails: c.leechFails,
      leechAction: c.leechAction,
      buryNew: c.buryNew,
      buryRev: c.buryRev,
      newOrder: "due",
      w: c.w,
    };
    if (c.newGather != null) {
      Object.assign(mapped, {
        newGather: enums.GATHER[c.newGather] || "deck",
        newSort: enums.NSORT[c.newSort] || "template",
        reviewSort: enums.RSORT[c.reviewSort] || "day",
        newMix: enums.MIX[c.newMix] || "mix",
        interdayMix: enums.MIX[c.interdayMix] || "mix",
        buryInterday: !!c.buryInterday,
        autoplay: c.autoplay !== false,
        replayQ: c.replayQ !== false,
        showTimer: !!c.showTimer,
        maxAnswerSecs: c.maxAnswerSecs || 60,
        secsQ: c.secsQ || 0,
        secsA: c.secsA || 0,
        questionAction: enums.QACT[c.questionAction] || "answer",
        answerAction: enums.AACT[c.answerAction] || "bury",
        waitAudio: c.waitAudio !== false,
        easyDays: c.easyDays && c.easyDays.length === 7 ? c.easyDays : [1, 1, 1, 1, 1, 1, 1],
      });
    } else if (c.newOrder === "random") {
      mapped.newGather = "randomCards";
    }
    if (cur) Object.assign(cur, mapped);
    else S.dconf.push(Object.assign(JSON.parse(JSON.stringify(OSRCore.DEFAULT_CONF)), mapped));
  });

  // Models
  const keepModel = Object.create(null);
  data.models.forEach((m) => {
    const aid = "a" + m.id;
    keepModel[aid] = 1;
    const cur = S.models[aid];
    if (cur && cur.mdirty) return;
    S.models[aid] = {
      anki: m.id,
      name: m.name,
      cloze: !!m.cloze,
      fields: m.fields,
      tmpls: m.tmpls,
      css: m.css,
      sortf: m.sortf || 0,
      io: !!m.io,
      fieldOrds: m.fields.map((_, idx) => idx),
      tmplOrds: m.tmpls.map((_, idx) => idx),
    };
  });
  Object.keys(S.models).forEach((k) => {
    if (k.charAt(0) === "a" && !keepModel[k] && !S.models[k].mdirty && !S.notes.some((n) => n.mid === k)) {
      delete S.models[k];
    }
  });

  S.dayCounts = {};
  Object.keys(data.daysAgo || {}).forEach((ago) => {
    S.dayCounts[today - Number(ago)] = data.daysAgo[ago];
  });
  if (data.rollover != null) S.conf.rollover = data.rollover;
  col.reindex();

  // Notes & Cards
  const noteByAnki = Object.create(null);
  const cardByAnki = Object.create(null);
  const deckLocalByAnki = Object.create(null);
  S.notes.forEach((n) => { if (n.anki) noteByAnki[n.anki] = n; });
  S.cards.forEach((c) => { if (c.anki) cardByAnki[c.anki] = c; });
  S.decks.forEach((d) => { if (d.anki) deckLocalByAnki[d.anki] = d.id; });

  let chunk = S.conf.fillChunk || 0;
  let chunkCount = S.notes.filter((n) => (n.k || 0) === chunk).length;

  for (const n of data.notes) {
    let localN = noteByAnki[n.id];
    if (localN) {
      if (!localN.fdirty && !localN.dirty) {
        localN.f = n.f;
        localN.tags = n.tags;
        localN.mod = n.mod;
        localN.mid = "a" + n.mid;
      }
    } else {
      if (chunkCount >= 300) { chunk++; chunkCount = 0; }
      localN = {
        id: n.id, anki: n.id, mid: "a" + n.mid, f: n.f, tags: n.tags, mod: n.mod, k: chunk,
      };
      if (n.guid) localN.guid = n.guid;
      chunkCount++;
      S.notes.push(localN);
      noteByAnki[n.id] = localN;
      pulled.notes++;
    }
    if (n.guid) localN.guid = n.guid;
    col.dirty.notes[localN.k || 0] = 1;

    for (const c of n.cards) {
      let localC = cardByAnki[c.id];
      if (!localC) {
        localC = { id: c.id, anki: c.id, nid: localN.id };
        S.cards.push(localC);
        cardByAnki[c.id] = localC;
      } else if (localC.dirty) {
        continue;
      }
      const did = deckLocalByAnki[c.did] || c.did;
      const cc = col.confFor(did);
      if (localC.odid && (col.deck[localC.did] || {}).dyn) localC.odid = did;
      else localC.did = did;
      localC.ord = c.ord;
      localC.type = c.type;
      localC.queue = c.queue;
      localC.ivl = c.ivl;
      localC.reps = c.reps;
      localC.lapses = c.lapses;
      localC.flags = c.flags;
      localC.mod = c.mod;
      if ("dueDays" in c) localC.due = today + c.dueDays;
      else if ("dueSecs" in c) localC.due = c.dueSecs;
      else {
        localC.due = c.pos;
        S.conf.nextPos = Math.max(S.conf.nextPos || 1, (c.pos || 0) + 1);
      }
      const steps = localC.type === 3 ? cc.relearnSteps : cc.learnSteps;
      localC.left = (localC.type === 1 || localC.type === 3)
        ? Math.max(0, Math.min(steps.length - 1, steps.length - (c.left || steps.length)))
        : 0;
      localC.s = c.s || null;
      localC.d = c.d || null;
      localC.lastReview = c.lastReview || null;
      if (localC.queue === -2 || localC.queue === -3) localC.buriedDay = today;
      if (c.factor) localC.factor = c.factor;
    }
  }

  // Delete notes removed in Anki
  const toDrop = notesGone(data, col);
  toDrop.forEach((n) => col.deleteNote(n.id, true));
  S.sync.deletedNotes = (S.sync.deletedNotes || []).filter((id) => !toDrop.some((n) => n.anki === id));

  // Revlog
  const seenRev = new Set(S.revlog.map(r=>r.id + ":" + r.cid));
  for (const r of data.revlog) {
    const cid = cardByAnki[r[1]]?.id ?? r[1];
    const key = r[0] + ":" + cid;
    if (seenRev.has(key)) continue;
    seenRev.add(key);
    S.revlog.push({ id: r[0], cid, ease: r[2], ivl: r[3], lastIvl: r[4], time: r[5], type: r[6] });
    pulled.reviews++;
  }
  S.revlog.sort((a, b) => a.id - b.id);

  S.sync.last = Math.floor(Date.now() / 1e3) - 2;
  S.sync.via = "colpkg";
  S.sync.lastAt = Date.now();
  col.reindex();
  col.unburyOld();
  col.dirty.revlog = true;
  col.dirty.allMonths = true;
  col.dirty.meta = true;
  return pulled;
}

// ---- High-level two-way .colpkg file sync (used by Socratic Review UI) ----
// Builds the updated file without touching the app's collection. Nothing is
// marked as sent, and Anki's side isn't merged in, until the caller runs the
// returned commit() once the user has saved the file: a file that is never
// saved leaves every change waiting for the next sync, and an error while
// building it loses nothing.
//   opts.confirmOlder(info) -> Promise<boolean>: asked when the chosen file is
//   older than the last file this app made (info: { inputMod, lastMod, lastName, lastAt });
//   false stops the sync (an error with code "cancelled").
export async function syncColpkgFile(app, fileBytes, opts = {}) {
  const col = app.col;
  const progress = opts.progress || (() => {});
  progress("Opening Anki collection file…");
  const handle = await openColpkg(fileBytes, opts);
  try {
    // D4: a file older than the last one made here would bring back an old
    // state of Anki (and miss what was sent in between)
    const last = col.d.sync && col.d.sync.colpkgOut;
    const inMeta = handle.colMeta;
    if (last && inMeta && inMeta.mod && last.mod && inMeta.mod < last.mod && opts.confirmOlder) {
      const go = await opts.confirmOlder({ inputMod: inMeta.mod, lastMod: last.mod, lastName: last.name || "", lastAt: last.at || 0 });
      if (!go) throw Object.assign(new Error("Sync cancelled: that file is older than the last one made here."), { code: "cancelled" });
    }

    // Drop example deck if present
    let droppedExample = false;
    col.d.notes.filter((n) => n.example).forEach((n) => {
      col.deleteNote(n.id, true);
      droppedExample = true;
    });
    col.d.decks.filter((d) => d.example).forEach((d) => {
      if (col.d.cards.some((c) => col.subtreeIds(d.id)[c.did])) delete d.example;
      else col.deleteDeck(d.id);
    });
    delete col.d.sample;
    col.reindex();

    // Compute local changes via app.sync.changes()
    const syncObj = app.sync;
    const changes = syncObj.changes();

    progress("Merging your reviews and cards…");
    const pushRes = await pushChangesToColpkg(
      handle,
      col,
      changes,
      app.mediaData ? (name) => app.mediaData(name) : null
    );
    const sentSomething = !!(changes.notesNew.length || changes.notesEdit.length || changes.cards.length ||
      changes.decks.length || changes.presets.length || changes.models.length || changes.retype.length ||
      changes.media.length || changes.notesDelete.length || changes.decksDelete.length ||
      changes.cardsDelete.length || changes.modelsDelete.length);

    // Anki's side as it will be in the new file, read now (the file closes
    // below) and merged in only by commit()
    progress("Reading updated collection…");
    const pulledData = readColpkgData(handle, opts);
    const outMeta = handle.db.selectObject("SELECT mod, scm FROM col LIMIT 1") || {};

    // Cache referenced media from .colpkg into browser IndexedDB if callback provided
    let mediaImported = 0;
    if (opts.cacheMedia && handle.mediaEntries.length) {
      progress("Caching card media…");
      for (const e of handle.mediaEntries) {
        if (mediaImported >= 200) break; // keep memory bounded for huge media collections
        const raw = handle.extractMedia(e.name);
        if (raw && raw.length) {
          const dataUrl = "data:" + mimeFor(e.name) + ";base64," + bytesToB64(raw);
          await opts.cacheMedia(e.name, dataUrl);
          mediaImported++;
        }
      }
    }

    if (syncObj.beforeRemoving) await syncObj.beforeRemoving(notesGone(pulledData, col));
    progress("Building updated .colpkg file…");
    const outBytes = await saveColpkg(handle);

    const dateTag = new Date().toISOString().slice(0, 10);
    const baseName = (opts.fileName || "collection.colpkg").replace(/\.colpkg$/i, "");
    const outName = baseName + "-synced-" + dateTag + ".colpkg";

    const summary = {
      format: handle.format,
      notesNew: pushRes.notesNewCount,
      notesKnown: pushRes.notesKnownCount || 0,
      notesEdit: pushRes.notesEditCount,
      cardsUpdated: pushRes.cardsUpdatedCount,
      reviews: pushRes.reviews,
      mediaAdded: pushRes.mediaAddedCount,
      deleted: pushRes.deletedCount,
      pulledNotes: 0,
      pulledReviews: 0,
      mediaImported,
      conflicts: pushRes.conflicts || [],
      droppedExample,
      sentSomething,
      totalNotes: col.d.notes.length,
      totalCards: col.d.cards.length,
    };
    let committed = false;
    // Mark what went into the file as sent and merge Anki's side in.
    function commit() {
      if (committed) return summary;
      committed = true;
      // Apply ID mappings & clear dirty flags for what the file carries
      syncObj.applyPush(changes, pushRes);
      col.d.sync.conflicts = pushRes.conflicts || [];
      if (sentSomething) {
        col.d.sync.colpkgOut = { mod: Number(outMeta.mod || 0), scm: Number(outMeta.scm || 0), name: outName, at: Date.now() };
      }
      col.touch();
      try {
        const pulled = pullDataIntoCol(pulledData, col);
        summary.pulledNotes = pulled.notes;
        summary.pulledReviews = pulled.reviews;
        // The pull marks "last" a little before now, but every row this push
        // wrote carries mod = the push's start, and the file stays as written
        // until Anki opens it: nothing up to then is a change made in Anki.
        if (pushRes.mtime && Number(col.d.sync.last || 0) < pushRes.mtime) col.d.sync.last = pushRes.mtime;
      } finally {
        // the push stands even if merging Anki's side failed: the file has it
        summary.totalNotes = col.d.notes.length;
        summary.totalCards = col.d.cards.length;
      }
      return summary;
    }

    return {
      bytes: outBytes,
      filename: outName,
      summary,
      // nothing to send: Anki's side can come in at once
      needsSave: sentSomething,
      commit,
    };
  } finally {
    handle.close();
  }
}

// ---- One-way additive import of an Anki .apkg or .colpkg into Socratic Review ----
// Never deletes existing local decks, models, or notes; deduplicates by guid / Anki ID.
export async function importAnkiPackage(app, fileBytes, opts = {}) {
  const OSRCore = globalThis.OSRCore || (app && app.K);
  const col = app.col;
  const S = col.d;
  const progress = opts.progress || (() => {});
  const includeSchedule = opts.includeSchedule !== false;
  const enums = globalThis.OSRSyncEnums || {
    GATHER: { 0: "deck", 5: "deckRandom", 1: "posAsc", 2: "posDesc", 3: "randomNotes", 4: "randomCards" },
    NSORT: { 0: "template", 1: "gather", 2: "templateRandom", 3: "noteRandomTemplate", 4: "random" },
    RSORT: { 0: "day", 1: "dayDeck", 2: "deckDay", 3: "ivlAsc", 4: "ivlDesc", 5: "easeAsc", 6: "easeDesc", 7: "rAsc", 11: "rDesc", 12: "overdue", 8: "random", 9: "added", 10: "addedDesc" },
    MIX: { 0: "mix", 1: "after", 2: "before" },
    QACT: { 0: "answer", 1: "reminder" },
    AACT: { 0: "bury", 1: "again", 2: "good", 3: "hard", 4: "reminder" },
  };

  progress("Opening Anki package…");
  const handle = await openColpkg(fileBytes, Object.assign({}, opts, { importOnly: true }));
  try {
    progress("Reading decks, notes and cards…");
    const data = readColpkgData(handle, opts);
    const today = OSRCore.today();
    delete S.sample;

    // Presets (dconf): add new presets without clobbering existing local ones
    const presetMap = Object.create(null);
    for (const c of data.configs) {
      const aid = "a" + c.id;
      let cur = S.dconf.find((x) => x.id === aid);
      if (!cur) {
        const mapped = {
          id: aid,
          name: c.name || "Imported",
          newPerDay: c.newPerDay != null ? c.newPerDay : 20,
          revPerDay: c.revPerDay != null ? c.revPerDay : 200,
          learnSteps: c.learnSteps && c.learnSteps.length ? c.learnSteps : [1, 10],
          relearnSteps: c.relearnSteps && c.relearnSteps.length ? c.relearnSteps : [10],
          retention: c.retention != null ? c.retention : 0.9,
          maxIvl: c.maxIvl || 36500,
          leechFails: c.leechFails || 8,
          leechAction: c.leechAction || "tag",
          buryNew: !!c.buryNew,
          buryRev: !!c.buryRev,
          newOrder: "due",
          w: c.w || null,
        };
        if (c.newGather != null) {
          Object.assign(mapped, {
            newGather: enums.GATHER[c.newGather] || "deck",
            newSort: enums.NSORT[c.newSort] || "template",
            reviewSort: enums.RSORT[c.reviewSort] || "day",
            newMix: enums.MIX[c.newMix] || "mix",
            interdayMix: enums.MIX[c.interdayMix] || "mix",
            buryInterday: !!c.buryInterday,
            autoplay: c.autoplay !== false,
            replayQ: c.replayQ !== false,
            showTimer: !!c.showTimer,
            maxAnswerSecs: c.maxAnswerSecs || 60,
            secsQ: c.secsQ || 0,
            secsA: c.secsA || 0,
            questionAction: enums.QACT[c.questionAction] || "answer",
            answerAction: enums.AACT[c.answerAction] || "bury",
            waitAudio: c.waitAudio !== false,
            easyDays: c.easyDays && c.easyDays.length === 7 ? c.easyDays : [1, 1, 1, 1, 1, 1, 1],
          });
        }
        cur = Object.assign(JSON.parse(JSON.stringify(OSRCore.DEFAULT_CONF)), mapped);
        S.dconf.push(cur);
      }
      presetMap[c.id] = cur.id;
    }

    // Decks: create missing decks additively; skip empty dummy "Default" deck from single-deck .apkg exports
    const usedDeckIds = new Set();
    for (const n of data.notes) {
      for (const c of n.cards) usedDeckIds.add(c.did);
    }
    const deckIdMap = Object.create(null);
    let decksAdded = 0;
    for (const d of data.decks) {
      if (d.dyn) continue;
      if (d.id === 1 && d.name === "Default" && !usedDeckIds.has(1)) continue;
      const existed = !!col.deckByName[d.name.toLowerCase()];
      const localId = col.deckId(d.name, true);
      deckIdMap[d.id] = localId;
      if (!existed) {
        decksAdded++;
        const dk = col.deck[localId];
        if (dk) {
          if (presetMap[d.conf]) dk.conf = presetMap[d.conf];
          if (d.desc) dk.desc = d.desc;
        }
      }
    }

    // Models: reuse matching model or allocate a non-colliding key
    const modelKeyMap = Object.create(null);
    const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
    for (const m of data.models) {
      let key = "a" + m.id;
      const cur = S.models[key];
      if (cur && (!sameList(cur.fields, m.fields) || !!cur.cloze !== !!m.cloze)) {
        let suffix = 2;
        while (S.models["a" + m.id + "_" + suffix]) suffix++;
        key = "a" + m.id + "_" + suffix;
      }
      if (!S.models[key]) {
        S.models[key] = {
          name: m.name || "Imported",
          cloze: !!m.cloze,
          fields: m.fields && m.fields.length ? m.fields : ["Front", "Back"],
          tmpls: m.tmpls && m.tmpls.length ? m.tmpls : [{ name: "Card 1", q: "{{Front}}", a: "{{FrontSide}}<hr id=answer>{{Back}}" }],
          css: m.css || "",
          sortf: m.sortf || 0,
          io: !!m.io,
          fieldOrds: (m.fields || []).map((_, idx) => idx),
          tmplOrds: (m.tmpls || []).map((_, idx) => idx),
        };
      }
      modelKeyMap[m.id] = key;
    }

    col.reindex();

    // Track existing IDs and GUIDs to avoid collisions or duplicates
    const existingGuids = Object.create(null);
    const existingNoteAnki = Object.create(null);
    const usedNoteIds = new Set();
    const usedCardIds = new Set();
    for (const n of S.notes) {
      usedNoteIds.add(n.id);
      if (n.guid) existingGuids[n.guid] = 1;
      if (n.anki) existingNoteAnki[n.anki] = 1;
    }
    for (const c of S.cards) usedCardIds.add(c.id);

    let nextLocalId = Date.now();
    const allocUnique = (preferred, usedSet) => {
      let cand = Number(preferred);
      if (Number.isFinite(cand) && cand > 0 && !usedSet.has(cand)) {
        usedSet.add(cand);
        return cand;
      }
      while (usedSet.has(nextLocalId)) nextLocalId++;
      usedSet.add(nextLocalId);
      return nextLocalId++;
    };

    let chunk = S.conf.fillChunk || 0;
    let chunkCount = S.notes.filter((n) => (n.k || 0) === chunk).length;
    let notesAdded = 0;
    let cardsAdded = 0;
    let skipped = 0;
    const cardIdMap = Object.create(null);
    const referencedMedia = new Set();

    const collectMediaRefs = (fields) => {
      for (const raw of fields || []) {
        const s = String(raw || "");
        let m;
        const imgRe = /<img[^>]*?src\s*=\s*(?:["']([^"']+)["']|([^\s"'>]+))/gi;
        while ((m = imgRe.exec(s))) {
          const name = m[1] || m[2];
          if (name && !/^data:/i.test(name)) {
            referencedMedia.add(name);
            try { referencedMedia.add(decodeURIComponent(name)); } catch {}
          }
        }
        const sndRe = /\[sound:([^\]]+)\]/gi;
        while ((m = sndRe.exec(s))) {
          if (m[1]) referencedMedia.add(m[1]);
        }
      }
    };

    const fallbackDid = S.conf.curDeck || (S.decks[0] && S.decks[0].id) || 1;
    for (const n of data.notes) {
      if (!n.cards || !n.cards.length) { skipped++; continue; }
      if ((n.guid && existingGuids[n.guid]) || existingNoteAnki[n.id]) {
        skipped++;
        continue;
      }
      if (chunkCount >= 300) { chunk++; chunkCount = 0; }
      const localNid = allocUnique(n.id, usedNoteIds);
      const mid = (modelKeyMap[n.mid] && S.models[modelKeyMap[n.mid]]) ? modelKeyMap[n.mid] : "basic";
      const modelObj = S.models[mid] || S.models.basic;
      const expectedFlds = (modelObj && modelObj.fields && modelObj.fields.length) || 2;
      const normFields = (Array.isArray(n.f) ? n.f.slice() : []).map((v) => (v == null ? "" : String(v)));
      while (normFields.length < expectedFlds) normFields.push("");
      const localN = {
        id: localNid,
        mid,
        f: normFields,
        tags: n.tags || [],
        mod: n.mod || Math.floor(Date.now() / 1000),
        k: chunk,
        dirty: 1,
      };
      if (n.guid) {
        localN.guid = n.guid;
        existingGuids[n.guid] = 1;
      }
      chunkCount++;
      S.notes.push(localN);
      col.dirty.notes[localN.k || 0] = 1;
      notesAdded++;
      collectMediaRefs(normFields);

      for (const c of n.cards) {
        const localCid = allocUnique(c.id, usedCardIds);
        const did = deckIdMap[c.did] || fallbackDid;
        const cc = col.confFor(did);
        let ord = Number(c.ord || 0);
        if (!Number.isFinite(ord) || ord < 0) ord = 0;
        if (modelObj && !modelObj.cloze && modelObj.tmpls && modelObj.tmpls.length && ord >= modelObj.tmpls.length) {
          ord = 0;
        }
        const localC = {
          id: localCid,
          nid: localNid,
          did,
          ord,
          flags: c.flags || 0,
          mod: c.mod || Math.floor(Date.now() / 1000),
          dirty: 1,
        };
        if (includeSchedule) {
          localC.type = c.type || 0;
          localC.queue = c.queue || 0;
          localC.ivl = c.ivl || 0;
          localC.reps = c.reps || 0;
          localC.lapses = c.lapses || 0;
          if ("dueDays" in c) localC.due = today + c.dueDays;
          else if ("dueSecs" in c) localC.due = c.dueSecs;
          else {
            localC.due = c.pos != null ? c.pos : (S.conf.nextPos || 1);
            S.conf.nextPos = Math.max(S.conf.nextPos || 1, (localC.due || 0) + 1);
          }
          const steps = localC.type === 3 ? (cc.relearnSteps || [10]) : (cc.learnSteps || [1, 10]);
          localC.left = (localC.type === 1 || localC.type === 3)
            ? Math.max(0, Math.min(steps.length - 1, steps.length - (c.left || steps.length)))
            : 0;
          localC.s = Number.isFinite(c.s) ? Math.max(0, Math.min(36500, c.s)) : null;
          localC.d = Number.isFinite(c.d) ? Math.max(0, Math.min(10, c.d)) : null;
          localC.lastReview = Number.isFinite(c.lastReview) ? c.lastReview : null;
          if (localC.queue === -2 || localC.queue === -3) localC.buriedDay = today;
          if (c.factor) localC.factor = c.factor;
        } else {
          localC.type = 0;
          localC.queue = 0;
          localC.ivl = 0;
          localC.reps = 0;
          localC.lapses = 0;
          localC.due = S.conf.nextPos = (S.conf.nextPos || 1) + 1;
          localC.left = 0;
          localC.s = null;
          localC.d = null;
          localC.lastReview = null;
        }
        S.cards.push(localC);
        cardIdMap[c.id] = localCid;
        cardsAdded++;
      }
    }

    // Revlog for imported cards
    let reviewsAdded = 0;
    if (includeSchedule && data.revlog && data.revlog.length) {
      const seenRev = Object.create(null);
      for (const r of S.revlog) seenRev[r.id] = 1;
      for (const r of data.revlog) {
        const localCid = cardIdMap[r[1]];
        if (!localCid || seenRev[r[0]]) continue;
        seenRev[r[0]] = 1;
        S.revlog.push({ id: r[0], cid: localCid, ease: r[2], ivl: r[3], lastIvl: r[4], time: r[5], type: r[6], local: 1 });
        reviewsAdded++;
      }
      if (reviewsAdded) S.revlog.sort((a, b) => a.id - b.id);
      if (data.daysAgo) {
        S.dayCounts = S.dayCounts || {};
        for (const ago of Object.keys(data.daysAgo)) {
          const day = today - Number(ago);
          S.dayCounts[day] = Math.max(S.dayCounts[day] || 0, data.daysAgo[ago]);
        }
      }
    }

    // Cache media referenced by imported notes (extracted in one filtered pass so huge decks stay fast)
    let mediaImported = 0;
    if (opts.cacheMedia && handle.mediaEntries.length) {
      progress("Importing card media…");
      const toImport = referencedMedia.size
        ? handle.mediaEntries.filter((e) => referencedMedia.has(e.name))
        : handle.mediaEntries;
      const list = (toImport.length ? toImport : handle.mediaEntries).slice(0, 500);
      const extracted = handle.extractMediaBatch
        ? handle.extractMediaBatch(list.map((e) => e.name), 8 * 1024 * 1024)
        : null;
      for (const e of list) {
        const raw = extracted ? extracted[e.name] : handle.extractMedia(e.name);
        if (raw && raw.length && raw.length <= 8 * 1024 * 1024) {
          const dataUrl = "data:" + mimeFor(e.name) + ";base64," + bytesToB64(raw);
          await opts.cacheMedia(e.name, dataUrl);
          mediaImported++;
        }
      }
    }

    S.conf.fillChunk = chunk;
    col.reindex();
    col.unburyOld();
    col.dirty.revlog = true;
    col.dirty.allMonths = true;
    col.dirty.meta = true;
    col.touch();

    return {
      format: handle.format,
      decksAdded,
      notesAdded,
      cardsAdded,
      skipped,
      reviewsAdded,
      mediaImported,
    };
  } finally {
    handle.close();
  }
}

export async function readAnkimonDb(dbBytes, customWasmBytes) {
  const sqlite3 = await getSqlite(customWasmBytes);
  const u8 = dbBytes instanceof Uint8Array ? dbBytes : new Uint8Array(dbBytes);
  const p = sqlite3.wasm.allocFromTypedArray(u8);
  const db = new sqlite3.oo1.DB();
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer,
    "main",
    p,
    u8.byteLength,
    u8.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_READONLY
  );
  if (rc) {
    try { sqlite3.wasm.dealloc(p); } catch {}
    db.close();
    throw new Error("Could not open ankimon.db (SQLite " + rc + ")");
  }
  try {
    const collection = [];
    db.exec({
      sql: "SELECT individual_id, is_main, data FROM captured_pokemon",
      rowMode: "object",
      callback: (r) => {
        try {
          const parsed = JSON.parse(r.data || "{}");
          if (parsed && typeof parsed === "object") {
            parsed.individual_id = String(parsed.individual_id || r.individual_id || "");
            parsed.is_main = !!r.is_main;
            collection.push(parsed);
          }
        } catch {}
      },
    });
    const teamIds = [];
    try {
      db.exec({
        sql: "SELECT individual_id FROM team ORDER BY slot_position ASC",
        rowMode: "array",
        callback: (r) => { if (r && r[0]) teamIds.push(String(r[0])); },
      });
    } catch {}
    return { collection, teamIds };
  } finally {
    db.close();
  }
}

export const OSRColpkg = {
  open: openColpkg,
  save: saveColpkg,
  read: readColpkgData,
  push: pushChangesToColpkg,
  pullInto: pullDataIntoCol,
  gone: notesGone,
  syncFile: syncColpkgFile,
  importPackage: importAnkiPackage,
  readAnkimonDb,
  unzip: (u8) => fflate.unzipSync(u8 instanceof Uint8Array ? u8 : new Uint8Array(u8)),
  sha1Bytes,
  fieldChecksum,
};

if (typeof window !== "undefined") {
  window.OSRColpkg = OSRColpkg;
}
globalThis.OSRColpkg = OSRColpkg;

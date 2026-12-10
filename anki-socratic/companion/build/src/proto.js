// Minimal, lossless Protobuf 3 codec for Anki v18 (.anki21b / .colpkg) schemas.
// Field numbers verified directly against Anki 26.9.4 *_pb2.pyc descriptors.

const TE = new TextEncoder();
const TD = new TextDecoder();

export function readVarint(buf, pos) {
  let lo = 0, hi = 0, shift = 0, b;
  while (pos < buf.length) {
    b = buf[pos++];
    if (shift < 28) {
      lo |= (b & 0x7f) << shift;
    } else if (shift === 28) {
      lo |= (b & 0x0f) << 28;
      hi |= (b & 0x70) >> 4;
    } else {
      hi |= (b & 0x7f) << (shift - 32);
    }
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  // Combine into signed/unsigned JS number (safe up to 53 bits, or BigInt for negative int64)
  if (hi === 0) return [lo >>> 0, pos];
  const big = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
  const signed = BigInt.asIntN(64, big);
  return [Number(signed), pos];
}

export function writeVarint(val, out) {
  let v = typeof val === "bigint" ? val : BigInt(Math.trunc(val || 0));
  if (v < 0n) v = BigInt.asUintN(64, v);
  while (v > 0x7fn) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
}

export function zigzagEncode(n) {
  const v = BigInt(Math.trunc(n || 0));
  return (v << 1n) ^ (v >> 63n);
}

export function zigzagDecode(n) {
  const v = BigInt(Math.trunc(n || 0));
  return Number((v >> 1n) ^ -(v & 1n));
}

export function readFloat32(buf, pos) {
  const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
  return dv.getFloat32(0, true);
}

export function writeFloat32(val, out) {
  const ab = new ArrayBuffer(4);
  new DataView(ab).setFloat32(0, val, true);
  const u8 = new Uint8Array(ab);
  out.push(u8[0], u8[1], u8[2], u8[3]);
}

export function writeTag(fieldNum, wireType, out) {
  writeVarint((fieldNum << 3) | wireType, out);
}

export function writeBytesField(fieldNum, bytes, out) {
  if (!bytes || !bytes.length) return;
  writeTag(fieldNum, 2, out);
  writeVarint(bytes.length, out);
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
}

export function writeStringField(fieldNum, str, out) {
  if (!str) return;
  writeBytesField(fieldNum, TE.encode(String(str)), out);
}

export function writeVarintField(fieldNum, val, out, forceZero = false) {
  if (!val && !forceZero) return;
  writeTag(fieldNum, 0, out);
  writeVarint(val, out);
}

export function writeBoolField(fieldNum, val, out) {
  if (!val) return;
  writeTag(fieldNum, 0, out);
  out.push(1);
}

export function writeFloatField(fieldNum, val, out) {
  if (!val) return;
  writeTag(fieldNum, 5, out);
  writeFloat32(val, out);
}

export function writePackedFloats(fieldNum, arr, out) {
  if (!arr || !arr.length) return;
  const body = [];
  for (let i = 0; i < arr.length; i++) writeFloat32(arr[i], body);
  writeTag(fieldNum, 2, out);
  writeVarint(body.length, out);
  for (let i = 0; i < body.length; i++) out.push(body[i]);
}

export function writePackedVarints(fieldNum, arr, out) {
  if (!arr || !arr.length) return;
  const body = [];
  for (let i = 0; i < arr.length; i++) writeVarint(arr[i], body);
  writeTag(fieldNum, 2, out);
  writeVarint(body.length, out);
  for (let i = 0; i < body.length; i++) out.push(body[i]);
}

// Generic raw field parser so unknown fields are preserved byte-for-byte
export function parseRawFields(buf) {
  const fields = [];
  if (!buf || !buf.length) return fields;
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let pos = 0;
  while (pos < u8.length) {
    const start = pos;
    const [tag, p1] = readVarint(u8, pos);
    pos = p1;
    const fieldNum = tag >>> 3;
    const wireType = tag & 7;
    if (wireType === 0) {
      const [val, p2] = readVarint(u8, pos);
      pos = p2;
      fields.push({ num: fieldNum, wire: 0, val, raw: u8.subarray(start, pos) });
    } else if (wireType === 1) {
      const bytes = u8.subarray(pos, pos + 8);
      pos += 8;
      fields.push({ num: fieldNum, wire: 1, bytes, raw: u8.subarray(start, pos) });
    } else if (wireType === 2) {
      const [len, p2] = readVarint(u8, pos);
      pos = p2;
      const bytes = u8.subarray(pos, pos + len);
      pos += len;
      fields.push({ num: fieldNum, wire: 2, bytes, raw: u8.subarray(start, pos) });
    } else if (wireType === 5) {
      const val = readFloat32(u8, pos);
      const bytes = u8.subarray(pos, pos + 4);
      pos += 4;
      fields.push({ num: fieldNum, wire: 5, val, bytes, raw: u8.subarray(start, pos) });
    } else {
      break;
    }
  }
  return fields;
}

function appendUnknown(rawFields, knownSet, out) {
  if (!rawFields) return;
  for (const f of rawFields) {
    if (!knownSet.has(f.num)) {
      for (let i = 0; i < f.raw.length; i++) out.push(f.raw[i]);
    }
  }
}

function readPackedOrSingleFloats(f, arr) {
  if (f.wire === 5) {
    arr.push(f.val);
  } else if (f.wire === 2) {
    for (let i = 0; i + 4 <= f.bytes.length; i += 4) {
      arr.push(readFloat32(f.bytes, i));
    }
  }
}

// ---- Deck.Common ----
export function decodeDeckCommon(buf) {
  const raw = parseRawFields(buf);
  const res = {
    study_collapsed: false,
    browser_collapsed: false,
    last_day_studied: 0,
    new_studied: 0,
    review_studied: 0,
    learning_studied: 0,
    milliseconds_studied: 0,
    _raw: raw,
  };
  for (const f of raw) {
    if (f.num === 1) res.study_collapsed = !!f.val;
    else if (f.num === 2) res.browser_collapsed = !!f.val;
    else if (f.num === 3) res.last_day_studied = f.val;
    else if (f.num === 4) res.new_studied = f.val;
    else if (f.num === 5) res.review_studied = f.val;
    else if (f.num === 6) res.learning_studied = f.val;
    else if (f.num === 7) res.milliseconds_studied = f.val;
  }
  return res;
}

export function encodeDeckCommon(obj) {
  const out = [];
  writeBoolField(1, obj.study_collapsed, out);
  writeBoolField(2, obj.browser_collapsed, out);
  writeVarintField(3, obj.last_day_studied, out);
  writeVarintField(4, obj.new_studied, out);
  writeVarintField(5, obj.review_studied, out);
  writeVarintField(6, obj.learning_studied, out);
  writeVarintField(7, obj.milliseconds_studied, out);
  appendUnknown(obj._raw, new Set([1, 2, 3, 4, 5, 6, 7]), out);
  return new Uint8Array(out);
}

// ---- Deck.KindContainer ----
export function decodeDeckKind(buf) {
  const raw = parseRawFields(buf);
  const res = { dyn: false, config_id: 1, description: "", markdown_description: false, _raw: raw, _normalRaw: null };
  for (const f of raw) {
    if (f.num === 1 && f.wire === 2) {
      res.dyn = false;
      const nraw = parseRawFields(f.bytes);
      res._normalRaw = nraw;
      for (const nf of nraw) {
        if (nf.num === 1) res.config_id = nf.val;
        else if (nf.num === 4 && nf.wire === 2) res.description = TD.decode(nf.bytes);
        else if (nf.num === 5) res.markdown_description = !!nf.val;
      }
    } else if (f.num === 2 && f.wire === 2) {
      res.dyn = true;
    }
  }
  return res;
}

export function encodeDeckNormalKind(obj) {
  const nout = [];
  writeVarintField(1, obj.config_id || 1, nout, true);
  writeStringField(4, obj.description || "", nout);
  writeBoolField(5, !!obj.markdown_description, nout);
  appendUnknown(obj._normalRaw, new Set([1, 4, 5]), nout);
  const out = [];
  writeBytesField(1, new Uint8Array(nout), out);
  return new Uint8Array(out);
}

// ---- DeckConfig.Config ----
// Exact Anki 26.9.4 default deck config bytes (verified from Collection)
const DEFAULT_DECK_CONFIG_HEX =
  "0a080000803f00002041120400002041221c0000803f0000803f0000803f0000803f0000803f0000803f0000803f" +
  "481450c8015d00002040656666a63f6d9a99993f7d0000803f8001949d02880101900101980104a80101b00108" +
  "c0013cad026666663fc5026666663fe00201";

export function defaultDeckConfigBytes() {
  const u8 = new Uint8Array(DEFAULT_DECK_CONFIG_HEX.length / 2);
  for (let i = 0; i < u8.length; i++) {
    u8[i] = parseInt(DEFAULT_DECK_CONFIG_HEX.slice(i * 2, i * 2 + 2), 16);
  }
  return u8;
}

export function decodeDeckConfig(buf) {
  const raw = parseRawFields(buf);
  const res = {
    learnSteps: [],
    relearnSteps: [],
    fsrs4: [],
    fsrs5: [],
    fsrs6: [],
    easyDays: [],
    newPerDay: 20,
    revPerDay: 200,
    maxIvl: 36500,
    leechAction: 1, // 0=suspend, 1=tag
    leechFails: 8,
    disableAutoplay: false,
    maxAnswerSecs: 60,
    showTimer: false,
    skipQuestionReplay: false,
    buryNew: false,
    buryRev: false,
    buryInterday: false,
    newMix: 0,
    interdayMix: 0,
    newSort: 0,
    reviewSort: 0,
    newGather: 0,
    questionAction: 0,
    retention: 0.9,
    secsQ: 0,
    secsA: 0,
    answerAction: 0,
    waitAudio: false,
    _raw: raw,
  };
  let sawNewPerDay = false, sawRevPerDay = false, sawMaxIvl = false, sawLeechFails = false, sawLeechAction = false, sawMaxSecs = false, sawRet = false;
  for (const f of raw) {
    switch (f.num) {
      case 1: readPackedOrSingleFloats(f, res.learnSteps); break;
      case 2: readPackedOrSingleFloats(f, res.relearnSteps); break;
      case 3: readPackedOrSingleFloats(f, res.fsrs4); break;
      case 4: readPackedOrSingleFloats(f, res.easyDays); break;
      case 5: readPackedOrSingleFloats(f, res.fsrs5); break;
      case 6: readPackedOrSingleFloats(f, res.fsrs6); break;
      case 9: res.newPerDay = f.val; sawNewPerDay = true; break;
      case 10: res.revPerDay = f.val; sawRevPerDay = true; break;
      case 16: res.maxIvl = f.val; sawMaxIvl = true; break;
      case 21: res.leechAction = f.val; sawLeechAction = true; break;
      case 22: res.leechFails = f.val; sawLeechFails = true; break;
      case 23: res.disableAutoplay = !!f.val; break;
      case 24: res.maxAnswerSecs = f.val; sawMaxSecs = true; break;
      case 25: res.showTimer = !!f.val; break;
      case 26: res.skipQuestionReplay = !!f.val; break;
      case 27: res.buryNew = !!f.val; break;
      case 28: res.buryRev = !!f.val; break;
      case 29: res.buryInterday = !!f.val; break;
      case 30: res.newMix = f.val; break;
      case 31: res.interdayMix = f.val; break;
      case 32: res.newSort = f.val; break;
      case 33: res.reviewSort = f.val; break;
      case 34: res.newGather = f.val; break;
      case 36: res.questionAction = f.val; break;
      case 37: res.retention = f.val; sawRet = true; break;
      case 41: res.secsQ = f.val; break;
      case 42: res.secsA = f.val; break;
      case 43: res.answerAction = f.val; break;
      case 44: res.waitAudio = !!f.val; break;
    }
  }
  if (!sawNewPerDay) res.newPerDay = 0;
  if (!sawRevPerDay) res.revPerDay = 0;
  if (!sawMaxIvl) res.maxIvl = 36500;
  if (!sawLeechFails) res.leechFails = 0;
  if (!sawLeechAction) res.leechAction = 0;
  if (!sawMaxSecs) res.maxAnswerSecs = 60;
  if (!sawRet) res.retention = 0.9;
  const w = res.fsrs6.length ? res.fsrs6 : (res.fsrs5.length ? res.fsrs5 : (res.fsrs4.length ? res.fsrs4 : null));
  res.w = w ? w.map((x) => Math.round(x * 1e4) / 1e4) : null;
  if (res.easyDays.length !== 7) res.easyDays = [1, 1, 1, 1, 1, 1, 1];
  return res;
}

const DECK_CFG_KNOWN = new Set([
  1, 2, 3, 4, 5, 6, 9, 10, 16, 21, 22, 23, 24, 25, 26, 27, 28, 29,
  30, 31, 32, 33, 34, 36, 37, 41, 42, 43, 44,
]);

export function encodeDeckConfig(obj, baseBytes) {
  // Start from existing bytes OR Anki's default deck config bytes so all Anki-only fields
  // (initial_ease, multipliers, graduating intervals, historical_retention, etc.) stay valid!
  const baseRaw = parseRawFields(baseBytes && baseBytes.length ? baseBytes : defaultDeckConfigBytes());
  const out = [];
  writePackedFloats(1, obj.learnSteps || [], out);
  writePackedFloats(2, obj.relearnSteps || [], out);
  if (obj.w && obj.w.length) {
    if (obj.w.length >= 21) writePackedFloats(6, obj.w, out);
    else if (obj.w.length >= 19) writePackedFloats(5, obj.w, out);
    else if (obj.w.length >= 17) writePackedFloats(3, obj.w, out);
  }
  const ed = obj.easyDays && obj.easyDays.length === 7 ? obj.easyDays : [1, 1, 1, 1, 1, 1, 1];
  writePackedFloats(4, ed, out);
  writeVarintField(9, obj.newPerDay || 0, out);
  writeVarintField(10, obj.revPerDay || 0, out);
  writeVarintField(16, obj.maxIvl || 36500, out);
  const la = typeof obj.leechAction === "number" ? obj.leechAction : (obj.leechAction === "suspend" ? 0 : 1);
  writeVarintField(21, la, out);
  writeVarintField(22, obj.leechFails || 0, out);
  writeBoolField(23, obj.autoplay === false || !!obj.disableAutoplay, out);
  writeVarintField(24, obj.maxAnswerSecs || 60, out);
  writeBoolField(25, !!obj.showTimer, out);
  writeBoolField(26, obj.replayQ === false || !!obj.skipQuestionReplay, out);
  writeBoolField(27, !!obj.buryNew, out);
  writeBoolField(28, !!obj.buryRev, out);
  writeBoolField(29, !!obj.buryInterday, out);
  writeVarintField(30, obj.newMix || 0, out);
  writeVarintField(31, obj.interdayMix || 0, out);
  writeVarintField(32, obj.newSort || 0, out);
  writeVarintField(33, obj.reviewSort || 0, out);
  writeVarintField(34, obj.newGather || 0, out);
  writeVarintField(36, obj.questionAction || 0, out);
  writeFloatField(37, obj.retention || 0.9, out);
  writeFloatField(41, obj.secsQ || 0, out);
  writeFloatField(42, obj.secsA || 0, out);
  writeVarintField(43, obj.answerAction || 0, out);
  writeBoolField(44, obj.waitAudio !== false, out);
  appendUnknown(baseRaw, DECK_CFG_KNOWN, out);
  return new Uint8Array(out);
}

// ---- Notetype.Config ----
const DEFAULT_LATEX_PRE =
  "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n" +
  "\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n";
const DEFAULT_LATEX_POST = "\\end{document}";

export function decodeNotetypeConfig(buf) {
  const raw = parseRawFields(buf);
  const res = {
    kind: 0,
    sortf: 0,
    css: "",
    latex_pre: DEFAULT_LATEX_PRE,
    latex_post: DEFAULT_LATEX_POST,
    latex_svg: false,
    original_stock_kind: 0,
    _raw: raw,
  };
  for (const f of raw) {
    if (f.num === 1) res.kind = f.val;
    else if (f.num === 2) res.sortf = f.val;
    else if (f.num === 3 && f.wire === 2) res.css = TD.decode(f.bytes);
    else if (f.num === 5 && f.wire === 2) res.latex_pre = TD.decode(f.bytes);
    else if (f.num === 6 && f.wire === 2) res.latex_post = TD.decode(f.bytes);
    else if (f.num === 7) res.latex_svg = !!f.val;
    else if (f.num === 9) res.original_stock_kind = f.val;
  }
  return res;
}

export function encodeNotetypeConfig(obj, baseBytes) {
  const baseRaw = baseBytes ? parseRawFields(baseBytes) : null;
  const out = [];
  writeVarintField(1, obj.cloze ? 1 : (obj.kind || 0), out);
  writeVarintField(2, obj.sortf || 0, out);
  writeStringField(3, obj.css || "", out);
  writeStringField(5, obj.latex_pre || DEFAULT_LATEX_PRE, out);
  writeStringField(6, obj.latex_post || DEFAULT_LATEX_POST, out);
  writeBoolField(7, !!obj.latex_svg, out);
  // Card requirements (field 8): if not cloze, emit basic [ord, ANY(1), [0]] per template
  if (obj.reqs && obj.reqs.length) {
    for (const r of obj.reqs) {
      const rb = [];
      writeVarintField(1, r.ord || 0, rb);
      writeVarintField(2, r.kind != null ? r.kind : 1, rb);
      writePackedVarints(3, r.fields || [0], rb);
      writeBytesField(8, new Uint8Array(rb), out);
    }
  }
  if (obj.original_stock_kind) writeVarintField(9, obj.original_stock_kind, out);
  const known = new Set([1, 2, 3, 5, 6, 7, 9]);
  if (obj.reqs && obj.reqs.length) known.add(8);
  appendUnknown(baseRaw, known, out);
  return new Uint8Array(out);
}

// ---- Notetype.Field.Config ----
export function decodeFieldConfig(buf) {
  const raw = parseRawFields(buf);
  const res = { sticky: false, rtl: false, font_name: "Arial", font_size: 20, _raw: raw };
  for (const f of raw) {
    if (f.num === 1) res.sticky = !!f.val;
    else if (f.num === 2) res.rtl = !!f.val;
    else if (f.num === 3 && f.wire === 2) res.font_name = TD.decode(f.bytes);
    else if (f.num === 4) res.font_size = f.val;
  }
  return res;
}

export function encodeFieldConfig(obj, baseBytes) {
  if (baseBytes && baseBytes.length && !obj) return baseBytes;
  const baseRaw = baseBytes ? parseRawFields(baseBytes) : null;
  const o = obj || {};
  const out = [];
  writeBoolField(1, !!o.sticky, out);
  writeBoolField(2, !!o.rtl, out);
  writeStringField(3, o.font_name || "Arial", out);
  writeVarintField(4, o.font_size || 20, out);
  appendUnknown(baseRaw, new Set([1, 2, 3, 4]), out);
  return new Uint8Array(out);
}

// ---- Notetype.Template.Config ----
export function decodeTemplateConfig(buf) {
  const raw = parseRawFields(buf);
  const res = { q: "", a: "", _raw: raw };
  for (const f of raw) {
    if (f.num === 1 && f.wire === 2) res.q = TD.decode(f.bytes);
    else if (f.num === 2 && f.wire === 2) res.a = TD.decode(f.bytes);
  }
  return res;
}

export function encodeTemplateConfig(obj, baseBytes) {
  const baseRaw = baseBytes ? parseRawFields(baseBytes) : null;
  const out = [];
  writeStringField(1, obj.q || "", out);
  writeStringField(2, obj.a || "", out);
  appendUnknown(baseRaw, new Set([1, 2]), out);
  return new Uint8Array(out);
}

// ---- MediaEntries (v18 media file) ----
export function decodeMediaEntries(buf) {
  const raw = parseRawFields(buf);
  const entries = [];
  for (const f of raw) {
    if (f.num === 1 && f.wire === 2) {
      const eraw = parseRawFields(f.bytes);
      const entry = { name: "", size: 0, sha1: new Uint8Array(0) };
      for (const ef of eraw) {
        if (ef.num === 1 && ef.wire === 2) entry.name = TD.decode(ef.bytes);
        else if (ef.num === 2) entry.size = ef.val;
        else if (ef.num === 3 && ef.wire === 2) entry.sha1 = ef.bytes.slice();
      }
      entries.push(entry);
    }
  }
  return entries;
}

export function encodeMediaEntries(entries) {
  const out = [];
  for (const e of entries) {
    const eb = [];
    writeStringField(1, e.name, eb);
    writeVarintField(2, e.size, eb);
    writeBytesField(3, e.sha1, eb);
    writeBytesField(1, new Uint8Array(eb), out);
  }
  return new Uint8Array(out);
}

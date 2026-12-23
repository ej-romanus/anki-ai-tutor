// Sync adapters for Method 1 (AnkiMCP Claude connector) and Method 2 (AnkiConnect localhost:8765)
// plus enhanced OSRSync wiring that seamlessly supports:
//   1. Anki file (.colpkg) two-way sync (OSRColpkg) — works everywhere, zero network
//   2. AnkiMCP connector (Method 1) — works inside Claude apps via window.claude.use("mcp")
//   3. AnkiConnect (Method 2) — works in local browsers via http://localhost:8765
//   4. Legacy host:anki connector (preserved for backward compatibility)

import { ankiRequest, directSync, fetchMedia } from "./ankiweb.js";
import { bridgeFetch } from "./bridge_auth.js";

const DEFAULT_ANKICONNECT_URL = "http://localhost:8765";
const ANKIMCP_CANDIDATE_SERVERS = ["AnkiMCP", "ankimcp", "anki", "host:ankimcp"];

function defaultAnkiConnectUrl() {
  try {
    if (typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol) && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)) {
      return window.location.origin + "/api/ankiconnect";
    }
  } catch {}
  return DEFAULT_ANKICONNECT_URL;
}

// ---- Method 2: AnkiConnect (http://localhost:8765 or /api/ankiconnect proxy on phone/remote) ----
export async function ankiConnectInvoke(url, action, params = {}) {
  const endpoint = (url || defaultAnkiConnectUrl()).trim();
  const timeoutMs = action === "sync" ? 120000 : action === "version" ? 5000 : 30000;
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  let resp;
  try {
    // Through the Socratic Bridge proxy the call needs this device's pairing token.
    const viaBridge = /\/api\/ankiconnect\/?$/.test(endpoint);
    resp = await (viaBridge ? bridgeFetch : fetch)(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, version: 6, params }),
      signal: ac ? ac.signal : undefined,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err && err.code === "pairing_required") throw err;
    const msg = err && err.name === "AbortError"
      ? "Timed out after " + Math.round(timeoutMs / 1000) + "s (check if an Anki dialog is blocking AnkiConnect)"
      : String((err && err.message) || err || "");
    throw new Error(
      "Couldn't reach AnkiConnect at " +
        endpoint +
        ". Make sure Anki Desktop is open with AnkiConnect (2055492159) installed and \"file://\" or \"*\" added to webCorsOriginList." +
        (msg ? " (" + msg + ")" : "")
    );
  }
  if (timer) clearTimeout(timer);
  let data = null;
  try {
    data = await resp.json();
  } catch {}
  if (!resp.ok) {
    throw new Error((data && data.error) || ("AnkiConnect HTTP error " + resp.status));
  }
  if (data && data.error) {
    throw new Error("AnkiConnect (" + action + "): " + data.error);
  }
  return data ? data.result : null;
}

function modelFieldsMap(model, fieldValues) {
  const out = {};
  const flds = (model && model.fields) || ["Front", "Back"];
  flds.forEach((name, idx) => {
    out[name] = fieldValues && fieldValues[idx] != null ? String(fieldValues[idx]) : "";
  });
  return out;
}

// Anki's copy of a note type can have fewer fields than the app's (an older
// Socratic Card without Spec, Command and Steps, say). Anki refuses a note
// that names a field it doesn't have, so only Anki's fields are sent. A field
// Anki lacks is dropped when it's empty; when it holds text the note is not
// sent at all (so nothing is lost) and the caller reports the missing fields.
// Anki's own day number ("today" as Anki counts it, days since the collection was made).
// AnkiConnect gives a review card's due as that day number, not a date, so the app needs Anki's
// today to turn it into its own. Found by asking for cards due a known number of days from
// today and reading one's due. null when no review card is due near today.
export async function ankiConnectToday(invoke) {
  for (const k of [0, 1, -1, 2, -2, 3, -3, 7, -7, 14, -14, 30, -30, 90, -90]) {
    const ids = await invoke("findCards", { query: "prop:due=" + k });
    if (!ids || !ids.length) continue;
    const info = await invoke("cardsInfo", { cards: [ids[0]] });
    const due = Number(info && info[0] && info[0].due);
    if (Number.isFinite(due) && due >= 0 && due < 1e9) return due - k;
  }
  return null;
}

// A card's due in the app's terms from AnkiConnect's cardsInfo: seconds for intraday learning
// (Anki stores epoch seconds), a new card's position as is, and for review and interday
// learning cards the app's day number (Anki's day number moved by ankiToday -> today). With no
// ankiToday, a card the app already has keeps its date unless Anki changed its interval, and
// otherwise gets the same half-interval estimate the AnkiMCP pull uses.
export function ankiConnectDue(ci, today, ankiToday, prev) {
  const due = Number(ci.due || 0);
  const type = Number(ci.type || 0);
  const ivl = Number(ci.interval || 0);
  if (due >= 1e9) return due; // epoch seconds (queue 1)
  if (type === 0) return due; // new: its position
  // In a filtered deck Anki's due is a negative position and the real date is odue.
  const odue = Number(ci.odue || 0);
  const day = due < 0 ? (odue > 0 && odue < 1e9 ? odue : null) : due;
  if (ankiToday != null && day != null) return today + (day - ankiToday);
  if (prev && prev.type === type && Number(prev.ivl || 0) === ivl && prev.due != null && prev.due < 1e9) return prev.due;
  return today + Math.max(1, Math.round(ivl / 2));
}

export function fitFields(fields, ankiNames) {
  if (!Array.isArray(ankiNames) || !ankiNames.length) return { fields, missing: [] };
  const have = new Set(ankiNames);
  const out = {};
  const missing = [];
  Object.keys(fields).forEach((k) => {
    if (have.has(k)) out[k] = fields[k];
    else if (String(fields[k] || "").replace(/<[^>]*>|&nbsp;|\s/g, "")) missing.push(k);
  });
  return { fields: out, missing };
}

// What an AnkiMCP model_field_names reply holds, whatever its shape.
export function fieldNamesFrom(res) {
  if (Array.isArray(res)) return res.map(String);
  if (!res || typeof res !== "object") return null;
  for (const k of ["field_names", "fieldNames", "fields", "result", "names"]) {
    const v = res[k];
    if (Array.isArray(v)) return v.map((x) => String(x && typeof x === "object" ? x.name : x));
  }
  if (typeof res.text === "string") {
    try { return fieldNamesFrom(JSON.parse(res.text)); } catch {}
  }
  return null;
}

function missingFieldsNote(byModel, via) {
  const parts = Object.keys(byModel).map((m) => "\u201c" + m + "\u201d in Anki has no " + Array.from(byModel[m]).join(", ") + " field");
  return parts.length
    ? parts.join("; ") + ". Notes that use " + (parts.length > 1 ? "them" : "it") + " stay here until you add the field" +
      (parts.length > 1 ? "s" : "") + " to the note type in Anki (Tools \u203a Manage Note Types \u203a Fields), then sync again" + (via ? " via " + via : "") + "."
    : "";
}

// AnkiMCP's "monthly quota ... exhausted" (or a rate limit) as an error of its
// own: sync stops there with a plain message instead of trying other routes.
export function quotaError(err) {
  const msg = String((err && (err.message || err.text)) || err || "");
  if (!/quota|exhausted|rate.?limit|too many requests|\b429\b/i.test(msg)) return null;
  return {
    code: "quota",
    message: "AnkiMCP's quota of calls is used up for now, so sync has stopped. Nothing was lost: your changes stay here " +
      "and go to Anki on the next sync once AnkiMCP takes calls again. (AnkiMCP said: " + msg.slice(0, 160) + ")",
  };
}

// AnkiMCP answering that Anki itself isn't linked to it (the add-on's cloud
// tunnel is down, e.g. Anki closed, the Mac asleep or the add-on's sign-in
// lapsed): its own error, so sync says what to do instead of guessing.
export function ankiOfflineError(err) {
  const msg = String((err && (err.message || err.text || err.error)) || err || "");
  if (!/addon\/CLI is not connected|anki (?:add-?on )?is not connected|anki not connected|tunnel (?:is )?(?:not connected|disconnected|offline)/i.test(msg)) return null;
  return {
    code: "anki-offline",
    message: "Anki isn't connected to AnkiMCP right now, so sync can't reach your cards. On the computer that runs Anki, open Anki, " +
      "go to Tools \u203a AnkiMCP Server Settings and press Connect, then sync again. Your changes stay here until then.",
  };
}

// An AnkiMCP error that ends the sync where it is: trying again, another
// server name or another route would only spend more of the call quota.
function stopError(err) {
  if (err && (err.code === "quota" || err.code === "anki-offline" || err.code === "signin")) return err;
  const msg = String((err && (err.message || err.text || err.error)) || err || "");
  // The bridge's own AnkiMCP sign-in is missing or lapsed: its message already says what to tap.
  if (/AnkiMCP sign-in expired|AnkiMCP isn't connected yet/i.test(msg)) return { code: "signin", message: msg };
  return quotaError(err) || ankiOfflineError(err);
}

// Runs fn over items, at most n at a time; results keep the items' order.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

function collectMediaNames(changes) {
  const names = new Set(changes.media || []);
  const re = /<img[^>]*?src=["']?([^"' >]+)|\[sound:([^\]]+)\]/gi;
  const scan = (arr) => {
    for (const s of arr || []) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(String(s || "")))) {
        const name = m[1] || m[2];
        if (name && !/^(https?:|data:|blob:)/.test(name)) names.add(name);
      }
    }
  };
  (changes.notesNew || []).forEach((n) => scan(n.f));
  (changes.notesEdit || []).forEach((n) => scan(n.f));
  return Array.from(names);
}


// Record a note Anki just added, at once rather than after the whole loop,
// as applyPush would (the note and its cards get their Anki ids and the note
// is no longer new). If a later note fails, a retry then won't add this one
// again.
function recordAddedNote(col, n, nid, cardMap) {
  const note = col.note[n.id];
  if (!note || !nid) return;
  note.anki = nid;
  delete note.dirty;
  delete note.fdirty;
  (col.cardsOf[note.id] || []).forEach((c) => {
    const a = cardMap && cardMap[String(c.id)];
    if (a) c.anki = a;
  });
  col.dirty.notes[note.k || 0] = 1;
}

// Keep what was recorded when a push stops part way, then rethrow.
function saveAndRethrow(col, err) {
  try { if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col); } catch {}
  throw err;
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};

// AnkiConnect replies true / [true] when a card write worked; false or
// [[false, message]] when it didn't.
const cardWriteOk = (r) => r === true || r == null || (Array.isArray(r) && r[0] === true);

// Send the app's card changes through AnkiConnect, as far as its actions
// allow, mirroring the add-on's push (addon/sync.py):
//   reviews        insertReviews (history only; ids already in Anki skipped)
//   review states  setDueDate + setSpecificValueOfCard ivl/reps/lapses
//   reset to new   forgetCards
//   flags          setSpecificValueOfCard flags
//   deck moves     changeDeck
//   suspensions    suspend / unsuspend
// Not sendable: learning and relearning steps (their due time and steps
// left), and FSRS memory state (Anki works it out again from the history).
// A card whose schedule can't be sent goes back with keepDirty, so it keeps
// waiting here; its reviews that did reach Anki are marked sent.
// Like the add-on, when Anki reviewed a card after the last pull and after
// the app's first review of it, Anki's schedule is kept (a conflict).
export async function pushCardsAnkiConnect(col, cards, ctx) {
  const { invoke, lastPull, ankiNameOf, notePushRes } = ctx;
  const progress = ctx.progress || (() => {});
  const out = { sent: [], unsent: 0, reviews: 0, updated: 0, conflicts: [] };
  if (!cards.length) return out;
  progress("Sending card changes to Anki…");

  // Anki's id for each card; new cards of notes Anki has are found by note and ord
  const byNote = {};
  const entries = [];
  for (const c of cards) {
    const lc = col.card[c.id];
    if (!lc) continue; // deleted here since: nothing left to send
    let aid = Number(c.anki || lc.anki || 0);
    if (!aid) {
      const ln = col.note[lc.nid];
      const nid = Number(c.nid || (ln && ln.anki) || 0);
      if (nid) {
        if (!byNote[nid]) {
          try {
            const cids = await invoke("findCards", { query: "nid:" + nid });
            byNote[nid] = cids && cids.length ? await invoke("cardsInfo", { cards: cids }) : [];
          } catch { byNote[nid] = []; }
        }
        const hit = byNote[nid].find((ci) => Number(ci.ord) === Number(lc.ord));
        if (hit) { aid = Number(hit.cardId); notePushRes.cardIds[String(c.id)] = aid; }
      }
    }
    if (!aid) { out.unsent++; continue; }
    entries.push({ c, lc, aid, ok: true, revOk: true, scheduled: false });
  }

  // Anki's view of each card: its state and its review history
  const info = {}, hist = {};
  for (let i = 0; i < entries.length; i += 200) {
    const ids = entries.slice(i, i + 200).map((e) => e.aid);
    const infos = await invoke("cardsInfo", { cards: ids });
    (infos || []).forEach((ci) => { if (ci && ci.cardId) info[Number(ci.cardId)] = ci; });
    try {
      const h = await invoke("getReviewsOfCards", { cards: ids });
      Object.keys(h || {}).forEach((k) => { hist[Number(k)] = h[k] || []; });
    } catch {}
  }

  // 1. reviews
  const rows = [];
  for (const e of entries) {
    if (!info[e.aid]) { e.ok = false; e.revOk = false; continue; } // gone from Anki
    const have = new Set((hist[e.aid] || []).map((r) => Number(r.id)));
    e.lastAnki = Math.max(0, ...(hist[e.aid] || []).map((r) => Number(r.id) || 0));
    e.rows = (e.c.reviews || []).filter((r) => !have.has(Number(r.id))).map((r) => [
      Number(r.id), e.aid, -1, clampInt(r.ease, 1, 4, 3), clampInt(r.ivl, -2147483648, 2147483647, 0),
      clampInt(r.lastIvl, -2147483648, 2147483647, 0), 0, clampInt(r.time, 0, 60000, 0), clampInt(r.type, 0, 4, 0),
    ]);
    rows.push(...e.rows);
  }
  if (rows.length) {
    progress("Sending reviews to Anki…");
    try {
      await invoke("insertReviews", { reviews: rows });
    } catch {
      // one bad card shouldn't hold back the rest
      for (const e of entries) {
        if (!e.rows || !e.rows.length) continue;
        try { await invoke("insertReviews", { reviews: e.rows }); } catch { e.revOk = false; e.ok = false; }
      }
    }
    entries.forEach((e) => { if (e.revOk && e.rows) out.reviews += e.rows.length; });
  }

  // 2. what each card needs
  const forget = [], dueGroups = {}, meta = [], flags = [], moves = {}, sus = [], unsus = [];
  for (const e of entries) {
    if (!e.ok) continue;
    const { c, lc, aid } = e;
    const ci = info[aid];
    const local = c.reviews || [];
    const firstLocal = local.length ? Math.min(...local.map((r) => Number(r.id))) : 0;
    const changedInAnki = lastPull && (Number(ci.mod || 0) > lastPull || e.lastAnki > lastPull * 1000);
    if (changedInAnki && !c.new && e.lastAnki > firstLocal) {
      out.conflicts.push({ card: aid, kept: "anki" });
      e.conflict = true;
      continue;
    }
    const st = c.state || {};
    if ("reps" in st) {
      // the app's whole schedule for this card
      if (st.type === 0) {
        if (Number(ci.type) !== 0) forget.push(e);
      } else if (st.type === 2 && "dueDays" in st) {
        const days = String(Math.max(0, Math.round(st.dueDays)));
        (dueGroups[days] = dueGroups[days] || []).push(e);
        meta.push(e);
        e.scheduled = true;
      } else e.partial = true; // learning steps: AnkiConnect can't set them
    }
    if ((c.flags || 0) !== Number(ci.flags || 0)) flags.push(e);
    const home = col.deck[lc.odid || lc.did];
    if (home && !home.dyn) {
      const name = ankiNameOf(home);
      if (name && String(ci.deckName || "").toLowerCase() !== name.toLowerCase()) (moves[name] = moves[name] || []).push(e);
    }
    if (st.queue === -1 && (Number(ci.queue) !== -1 || e.scheduled)) sus.push(e);
    else if (st.queue != null && st.queue !== -1 && Number(ci.queue) === -1) unsus.push(e);
  }
  const fail = (list) => list.forEach((e) => { e.ok = false; });
  const each = async (list, fn) => { for (const e of list) { try { if (!cardWriteOk(await fn(e))) e.ok = false; } catch { e.ok = false; } } };

  if (forget.length) { try { await invoke("forgetCards", { cards: forget.map((e) => e.aid) }); } catch { fail(forget); } }
  for (const days of Object.keys(dueGroups)) {
    try { await invoke("setDueDate", { cards: dueGroups[days].map((e) => e.aid), days }); } catch { fail(dueGroups[days]); }
  }
  await each(meta.filter((e) => e.ok), (e) => invoke("setSpecificValueOfCard", {
    card: e.aid, keys: ["ivl", "reps", "lapses"],
    newValues: [Math.max(1, e.c.state.ivl || 1), e.c.state.reps || 0, e.c.state.lapses || 0], warning_check: true,
  }));
  await each(flags, (e) => invoke("setSpecificValueOfCard", { card: e.aid, keys: ["flags"], newValues: [clampInt(e.c.flags, 0, 7, 0)] }));
  for (const name of Object.keys(moves)) {
    try { await invoke("changeDeck", { cards: moves[name].map((e) => e.aid), deck: name }); } catch { fail(moves[name]); }
  }
  // last, so a new due date can't undo a suspension
  if (sus.length) { try { await invoke("suspend", { cards: sus.map((e) => e.aid) }); } catch { fail(sus); } }
  if (unsus.length) { try { await invoke("unsuspend", { cards: unsus.map((e) => e.aid) }); } catch { fail(unsus); } }

  for (const e of entries) {
    if (!e.revOk) { out.unsent++; continue; } // nothing of it reached Anki for sure: send it all again
    const reviews = (e.c.reviews || []).map((r) => ({ id: r.id }));
    if (!e.ok || e.partial) {
      out.unsent++;
      out.sent.push({ id: e.c.id, reviews, keepDirty: true });
    } else {
      out.sent.push({ id: e.c.id, reviews });
      if (!e.conflict) out.updated++;
    }
  }
  return out;
}

export const OSRAnkiConnect = {
  DEFAULT_URL: DEFAULT_ANKICONNECT_URL,
  invoke: ankiConnectInvoke,

  async check(url) {
    const ver = await ankiConnectInvoke(url, "version");
    const decks = await ankiConnectInvoke(url, "deckNames");
    return { ok: true, version: ver, deckCount: Array.isArray(decks) ? decks.length : 0 };
  },

  async previewSync(app, url) {
    const col = app.col;
    const S = col.d;
    const endpoint = url || (S.settings && S.settings.ankiConnectUrl) || DEFAULT_ANKICONNECT_URL;
    const invoke = (action, params) => ankiConnectInvoke(endpoint, action, params);
    await invoke("version");
    const changes = app.sync.changes();
    const lastPull = Number((S.sync && S.sync.last) || 0);
    const remoteCardIds = (await invoke("findCards", { query: "" })) || [];
    const localAnkiCids = new Set(S.cards.filter((c) => c.anki).map((c) => Number(c.anki)));
    const incomingNewCards = remoteCardIds.filter((id) => !localAnkiCids.has(Number(id))).length;
    const outgoingReviews = changes.cards.reduce((sum, c) => sum + ((c.reviews && c.reviews.length) || 0), 0);
    const conflicts = [];
    if (changes.notesEdit.length && lastPull) {
      const editIds = changes.notesEdit.map((n) => Number(n.anki)).filter(Boolean);
      const remoteNotes = editIds.length ? ((await invoke("notesInfo", { notes: editIds })) || []) : [];
      remoteNotes.forEach((rn) => {
        if (rn && Number(rn.mod || 0) > lastPull) {
          const fields = rn.fields || {};
          const firstKey = Object.keys(fields)[0];
          const label = firstKey ? String((fields[firstKey] && fields[firstKey].value) || "").replace(/<[^>]+>/g, "").trim().slice(0, 80) : "Note #" + rn.noteId;
          conflicts.push({ id: rn.noteId, reason: "Edited in both Neurogenesis and Anki since last sync", label: label || "Note #" + rn.noteId });
        }
      });
    }
    return {
      incomingNewCards,
      remoteTotalCards: remoteCardIds.length,
      outgoingNewNotes: changes.notesNew.length,
      outgoingEditedNotes: changes.notesEdit.length,
      outgoingReviews,
      outgoingCardUpdates: changes.cards.length,
      outgoingDeletes: (changes.notesDelete || []).length + (changes.cardsDelete || []).length + (changes.decksDelete || []).length,
      conflicts,
    };
  },

  async pushAndSync(app, opts = {}) {
    const col = app.col;
    const S = col.d;
    const url = opts.url || (S.settings && S.settings.ankiConnectUrl) || DEFAULT_ANKICONNECT_URL;
    const progress = opts.progress || (() => {});
    const triggerAnkiWeb = opts.ankiweb !== false;
    const OSRCore = globalThis.OSRCore;

    progress("Connecting to AnkiConnect…");
    await ankiConnectInvoke(url, "version");

    // Drop example notes if user has real decks/cards or is pushing
    let droppedExample = false;
    const realNotes = S.notes.filter((n) => !n.example);
    if (realNotes.length) {
      S.notes.filter((n) => n.example).forEach((n) => { col.deleteNote(n.id, true); droppedExample = true; });
      S.decks.filter((d) => d.example).forEach((d) => {
        if (!S.cards.some((c) => col.subtreeIds(d.id)[c.did])) col.deleteDeck(d.id);
        else delete d.example;
      });
      delete S.sample;
      col.reindex();
    }

    const changes = app.sync.changes();
    const summary = {
      notesNew: 0,
      notesEdit: 0,
      decksCreated: 0,
      mediaAdded: 0,
      deleted: 0,
      cardsUpdated: 0,
      pulledNotes: 0,
      reviews: 0,
      conflicts: [],
      unsent: 0,
      ankiweb: "",
      droppedExample,
    };

    // Only what Anki took is marked as sent (applyPush below); everything else
    // stays waiting here, for the Anki add-on or a .colpkg sync to carry.
    const sent = { decks: [], notesNew: [], notesEdit: [], cards: [], notesDelete: [], decksDelete: [], cardsDelete: [], modelsDelete: [], media: [] };
    let unsent = 0;
    const lastPull = Number((S.sync && S.sync.last) || 0);
    const invoke = (action, params) => ankiConnectInvoke(url, action, params);

    // 1. Decks: made here, or moved to another preset. AnkiConnect can't
    // rename a deck or set its description.
    const existingDecks = await invoke("deckNamesAndIds");
    const deckIdByLower = Object.create(null);
    const ankiDeckName = Object.create(null);
    Object.keys(existingDecks || {}).forEach((name) => {
      deckIdByLower[name.toLowerCase()] = Number(existingDecks[name]);
      ankiDeckName[Number(existingDecks[name])] = name;
    });
    // A deck's name in Anki: its old name there while a rename waits here.
    const ankiNameOf = (dk) => (dk && dk.anki && ankiDeckName[dk.anki]) || (dk && dk.name) || "Default";
    const ankiPresetId = (ref) => {
      const cf = (S.dconf || []).find((x) => x.anki === ref || x.id === ref);
      if (cf && cf.anki) return Number(cf.anki);
      return ref === 1 ? 1 : 0;
    };

    const deckMap = {};
    for (const d of changes.decks || []) {
      let ok = true;
      let did = d.anki && ankiDeckName[d.anki] != null ? Number(d.anki) : 0;
      if (did) {
        if (ankiDeckName[did] !== d.name) ok = false;
      } else {
        const low = String(d.name || "").toLowerCase();
        did = deckIdByLower[low];
        if (!did) {
          progress("Creating deck " + d.name + "…");
          did = Number(await invoke("createDeck", { deck: d.name }));
          deckIdByLower[low] = did;
          summary.decksCreated++;
        }
        ankiDeckName[did] = d.name;
      }
      deckMap[String(d.id)] = did;
      if (d.conf != null) {
        const conf = ankiPresetId(d.conf);
        if (!conf) ok = false; // a preset Anki doesn't have yet
        else {
          try {
            if ((await invoke("setDeckConfigId", { decks: [ankiDeckName[did]], configId: conf })) === false) ok = false;
          } catch { ok = false; }
        }
      }
      if (d.desc != null) ok = false;
      if (ok) sent.decks.push(d);
      else {
        unsent++;
        const dk = col.deck[d.id];
        if (dk && did) dk.anki = did; // made in Anki: found by id from now on
      }
    }

    // 2. Ensure models exist for new notes
    const existingModels = new Set(await invoke("modelNames"));
    const ensureModel = async (midKey, kind) => {
      const m =
        (midKey && S.models[midKey]) ||
        (kind && S.models[kind]) ||
        (kind && OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES[kind]) ||
        (OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES.basic);
      const modelName = (m && m.name) || "Basic";
      if (!existingModels.has(modelName) && m) {
        progress("Creating note type " + modelName + "…");
        await invoke("createModel", {
          modelName,
          inOrderFields: m.fields || ["Front", "Back"],
          css: m.css || "",
          isCloze: !!m.cloze,
          cardTemplates: (m.tmpls || []).map((t) => ({
            Name: t.name || "Card 1",
            Front: t.q || "{{Front}}",
            Back: t.a || "{{FrontSide}}<hr id=answer>{{Back}}",
          })),
        });
        existingModels.add(modelName);
      }
      return { modelName, model: m };
    };
    const ankiFieldCache = {};
    const ankiFields = async (modelName) => {
      if (!(modelName in ankiFieldCache)) {
        try { ankiFieldCache[modelName] = await invoke("modelFieldNames", { modelName }); }
        catch { ankiFieldCache[modelName] = null; }
      }
      return ankiFieldCache[modelName];
    };
    const missingByModel = {};
    const noteMissing = (modelName, missing) => {
      if (!missing.length) return false;
      const set = missingByModel[modelName] || (missingByModel[modelName] = new Set());
      missing.forEach((x) => set.add(x));
      unsent++;
      return true;
    };

    // 3. Push media files
    const mediaList = collectMediaNames(changes);
    if (mediaList.length && app.mediaData) {
      progress("Sending images to Anki…");
      for (const name of mediaList) {
        const b64 = await app.mediaData(name);
        if (!b64) continue;
        await invoke("storeMediaFile", { filename: name, data: b64 });
        sent.media.push(name);
        summary.mediaAdded++;
      }
    }

    // 4. Push new notes
    const notePushRes = { decks: deckMap, notes: {}, cardIds: {}, presets: {}, models: {} };
    const newNotes = changes.notesNew || [];
    try {
      for (let i = 0; i < newNotes.length; i++) {
        const n = newNotes[i];
        if (i % 5 === 0) progress("Adding notes to Anki… (" + (i + 1) + "/" + newNotes.length + ")");
        const localNote = col.note[n.id];
        const localCard = (col.cardsOf[n.id] || [])[0];
        const deckObj = localCard ? col.deck[localCard.odid || localCard.did] : col.deck[n.did];
        const deckName = ankiNameOf(deckObj);
        if (!deckIdByLower[deckName.toLowerCase()]) {
          const did = Number(await invoke("createDeck", { deck: deckName }));
          deckIdByLower[deckName.toLowerCase()] = did;
          ankiDeckName[did] = deckName;
          if (deckObj) deckMap[String(deckObj.id)] = did;
        }
        const { modelName, model } = await ensureModel(localNote ? localNote.mid : n.modelKey, n.kind);
        const fit = fitFields(modelFieldsMap(model, n.f), await ankiFields(modelName));
        if (noteMissing(modelName, fit.missing)) continue;
        const fields = fit.fields;
        const nid = Number(
          await invoke("addNote", {
            note: {
              deckName,
              modelName,
              fields,
              tags: n.tags || [],
              options: { allowDuplicate: true },
            },
          })
        );
        // Look up created card IDs so future edits/moves map cleanly
        const cardMap = {};
        try {
          const createdCids = await invoke("findCards", { query: "nid:" + nid });
          const cInfo = createdCids && createdCids.length ? await invoke("cardsInfo", { cards: createdCids }) : [];
          const byOrd = {};
          (cInfo || []).forEach((ci) => { byOrd[ci.ord] = Number(ci.cardId); });
          (n.cards || []).forEach((c) => {
            if (byOrd[c.ord]) cardMap[String(c.id)] = byOrd[c.ord];
          });
        } catch {}
        notePushRes.notes[String(n.id)] = { nid, cards: cardMap };
        recordAddedNote(col, n, nid, cardMap);
        summary.notesNew++;
      }
    } catch (err) {
      saveAndRethrow(col, err);
    }

    try {
    // 5. Push edited notes (Anki's edit since the last pull wins, as with the add-on)
    const editedNotes = changes.notesEdit || [];
    const ankiNoteMod = {};
    if (lastPull && editedNotes.length) {
      for (let i = 0; i < editedNotes.length; i += 200) {
        try {
          const infos = await invoke("notesInfo", { notes: editedNotes.slice(i, i + 200).map((x) => Number(x.anki)) });
          (infos || []).forEach((ni) => { if (ni && ni.noteId) ankiNoteMod[ni.noteId] = Number(ni.mod || 0); });
        } catch {}
      }
    }
    for (let i = 0; i < editedNotes.length; i++) {
      const ne = editedNotes[i];
      if (i % 5 === 0) progress("Updating edited notes… (" + (i + 1) + "/" + editedNotes.length + ")");
      const localNote = S.notes.find((x) => x.anki === ne.anki);
      const model = localNote && S.models[localNote.mid];
      if (!model) { unsent++; continue; }
      const am = ankiNoteMod[Number(ne.anki)] || 0;
      if (lastPull && am > lastPull && am > Number(ne.mod || 0)) {
        summary.conflicts.push({ note: Number(ne.anki), kept: "anki" });
        sent.notesEdit.push(ne); // settled: the pull brings Anki's version
        continue;
      }
      const fit = fitFields(modelFieldsMap(model, ne.f), await ankiFields(model.name));
      if (noteMissing(model.name, fit.missing)) continue;
      const fields = fit.fields;
      await invoke("updateNoteFields", {
        note: { id: Number(ne.anki), fields },
      });
      try {
        await invoke("updateNoteTags", {
          note: Number(ne.anki),
          tags: ne.tags || [],
        });
      } catch {
        // Older AnkiConnect fallback: add tags if updateNoteTags isn't available
        if (ne.tags && ne.tags.length) {
          try {
            await invoke("addTags", { notes: [Number(ne.anki)], tags: ne.tags.join(" ") });
          } catch {}
        }
      }
      sent.notesEdit.push(ne);
      summary.notesEdit++;
    }

    // 6. Cards: reviews, schedules, flags, deck moves, suspensions
    const cardRes = await pushCardsAnkiConnect(col, changes.cards || [], {
      invoke, progress, lastPull, ankiNameOf, notePushRes,
    });
    sent.cards = cardRes.sent;
    unsent += cardRes.unsent;
    summary.reviews += cardRes.reviews;
    summary.cardsUpdated += cardRes.updated;
    summary.conflicts.push(...cardRes.conflicts);

    // 7. Deletions: notes and decks. AnkiConnect can't delete single cards or note types.
    if (changes.notesDelete && changes.notesDelete.length) {
      progress("Removing deleted notes…");
      await invoke("deleteNotes", { notes: changes.notesDelete.map(Number) });
      sent.notesDelete = changes.notesDelete.slice();
      summary.deleted += changes.notesDelete.length;
    }
    if (changes.decksDelete && changes.decksDelete.length) {
      const names = changes.decksDelete.map((id) => ankiDeckName[Number(id)]).filter((x) => x && x !== "Default");
      try {
        if (names.length) await invoke("deleteDecks", { decks: names, cardsToo: true });
        sent.decksDelete = changes.decksDelete.slice(); // the rest are gone from Anki already
        summary.deleted += names.length;
      } catch { unsent += changes.decksDelete.length; }
    }
    unsent += (changes.cardsDelete || []).length + (changes.modelsDelete || []).length +
      (changes.presets || []).length + (changes.retype || []).length +
      (changes.models || []).filter((m) => S.models[m.key] && S.models[m.key].mdirty).length;
    } catch (err) {
      saveAndRethrow(col, err);
    }

    // Mark as sent only what Anki took
    app.sync.applyPush(sent, notePushRes);
    summary.unsent = unsent;
    summary.fieldsNote = missingFieldsNote(missingByModel, "");
    col.touch();

    // 8. Optional pull from AnkiConnect if requested
    if (opts.pull) {
      // "last" means "Anki's state is known up to here": only a pull moves it
      const pullStarted = Math.floor(Date.now() / 1e3) - 2;
      summary.pulledNotes = await this.pullNotes(app, url, progress);
      S.sync.last = pullStarted;
      S.sync.via = "ankiconnect";
    }

    // 9. Trigger AnkiWeb sync via AnkiConnect!
    if (triggerAnkiWeb) {
      progress("Syncing Anki Desktop with AnkiWeb…");
      try {
        await ankiConnectInvoke(url, "sync");
        summary.ankiweb = "Synced with AnkiWeb";
      } catch (err) {
        summary.ankiweb = "AnkiWeb sync failed: " + ((err && err.message) || err);
      }
    }

    S.sync.lastAt = Date.now();
    col.reindex();
    if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
    return summary;
  },

  async pullNotes(app, url, progress = () => {}) {
    const col = app.col;
    const S = col.d;
    const OSRCore = globalThis.OSRCore;
    progress("Reading decks from AnkiConnect…");
    const decksMap = await ankiConnectInvoke(url, "deckNamesAndIds");
    const deckByAnki = {};
    S.decks.forEach((d) => { if (d.anki) deckByAnki[d.anki] = d; });
    Object.keys(decksMap || {}).forEach((name) => {
      const id = Number(decksMap[name]);
      let cur = deckByAnki[id] || col.deckByName[name.toLowerCase()];
      if (!cur) {
        cur = { id, name, conf: 1 };
        S.decks.push(cur);
      }
      cur.anki = id;
      if (!cur.dirty) cur.name = name;
    });

    // Models
    const modelIds = await ankiConnectInvoke(url, "modelNamesAndIds");
    const modelNameToKey = {};
    for (const name of Object.keys(modelIds || {})) {
      const mid = Number(modelIds[name]);
      const key = "a" + mid;
      modelNameToKey[name] = key;
      if (S.models[key] && S.models[key].mdirty) continue;
      try {
        const [flds, tmplsObj, styleObj] = await Promise.all([
          ankiConnectInvoke(url, "modelFieldNames", { modelName: name }),
          ankiConnectInvoke(url, "modelTemplates", { modelName: name }),
          ankiConnectInvoke(url, "modelStyling", { modelName: name }),
        ]);
        const tmpls = Object.keys(tmplsObj || {}).map((tname) => ({
          name: tname,
          q: tmplsObj[tname].Front || "",
          a: tmplsObj[tname].Back || "",
        }));
        const isCloze = tmpls.some((t) => /\{\{[^}]*cloze:/i.test(t.q));
        S.models[key] = {
          anki: mid,
          name,
          cloze: isCloze,
          fields: flds || ["Front", "Back"],
          tmpls: tmpls.length ? tmpls : [{ name: "Card 1", q: "{{Front}}", a: "{{Back}}" }],
          css: (styleObj && styleObj.css) || "",
          sortf: 0,
          io: /image-occlusion/.test((tmpls[0] && tmpls[0].q) || ""),
          fieldOrds: (flds || []).map((_, i) => i),
          tmplOrds: tmpls.map((_, i) => i),
        };
      } catch {}
    }
    col.reindex();

    const syncDecks = (S.settings && S.settings.syncDecks) || [];
    const query = syncDecks.length
      ? syncDecks
          .map((did) => {
            const d = col.deck[did];
            return d ? 'deck:"' + d.name.replace(/"/g, '\\"') + '"' : null;
          })
          .filter(Boolean)
          .join(" OR ")
      : "deck:*";

    const cids = await ankiConnectInvoke(url, "findCards", { query });
    if (!cids || !cids.length) return 0;

    const noteByAnki = {};
    const cardByAnki = {};
    S.notes.forEach((n) => { if (n.anki) noteByAnki[n.anki] = n; });
    S.cards.forEach((c) => { if (c.anki) cardByAnki[c.anki] = c; });

    let pulledNotes = 0;
    const batchSize = 200;
    const today = OSRCore.today();
    let ankiToday = null;
    try { ankiToday = await ankiConnectToday((a, p) => ankiConnectInvoke(url, a, p)); } catch {}
    for (let i = 0; i < cids.length; i += batchSize) {
      progress("Pulling cards from AnkiConnect… " + Math.min(cids.length, i + batchSize) + "/" + cids.length);
      const slice = cids.slice(i, i + batchSize);
      const infos = await ankiConnectInvoke(url, "cardsInfo", { cards: slice });
      const nids = Array.from(new Set((infos || []).map((c) => c.note)));
      const nInfos = nids.length ? await ankiConnectInvoke(url, "notesInfo", { notes: nids }) : [];
      const nInfoMap = {};
      (nInfos || []).forEach((ni) => { nInfoMap[ni.noteId] = ni; });

      for (const ci of infos || []) {
        const ni = nInfoMap[ci.note];
        if (!ni) continue;
        const mKey = modelNameToKey[ni.modelName] || "basic";
        const model = S.models[mKey];
        const orderedFields = model
          ? model.fields.map((fn) => (ni.fields[fn] ? ni.fields[fn].value : ""))
          : Object.keys(ni.fields || {})
              .sort((a, b) => (ni.fields[a].order || 0) - (ni.fields[b].order || 0))
              .map((fn) => ni.fields[fn].value || "");

        let ln = noteByAnki[ni.noteId];
        if (!ln) {
          ln = {
            id: Number(ni.noteId),
            anki: Number(ni.noteId),
            mid: mKey,
            f: orderedFields,
            tags: ni.tags || [],
            mod: Number(ni.mod || OSRCore.nowS()),
            k: 0,
          };
          S.notes.push(ln);
          noteByAnki[ni.noteId] = ln;
          pulledNotes++;
        } else if (!ln.dirty && !ln.fdirty) {
          ln.f = orderedFields;
          ln.tags = ni.tags || [];
          ln.mid = mKey;
        }

        let lc = cardByAnki[ci.cardId];
        const deckObj = col.deckByName[String(ci.deckName || "Default").toLowerCase()];
        const did = deckObj ? deckObj.id : 1;
        if (!lc) {
          lc = {
            id: Number(ci.cardId),
            anki: Number(ci.cardId),
            nid: ln.id,
            did,
            ord: Number(ci.ord || 0),
            type: Number(ci.type || 0),
            queue: Number(ci.queue || 0),
            due: ankiConnectDue(ci, today, ankiToday, null),
            ivl: Number(ci.interval || 0),
            reps: Number(ci.reps || 0),
            lapses: Number(ci.lapses || 0),
            left: Number(ci.left || 0),
            flags: Number(ci.flags || 0),
            mod: Number(ci.mod || OSRCore.nowS()),
          };
          S.cards.push(lc);
          cardByAnki[ci.cardId] = lc;
        } else if (!lc.dirty) {
          // Anki's due date comes with its interval: an interval with the old date left the
          // card due at the wrong time after a review in Anki.
          lc.due = ankiConnectDue(ci, today, ankiToday, lc);
          lc.did = did;
          lc.type = Number(ci.type || 0);
          lc.queue = Number(ci.queue || 0);
          lc.ivl = Number(ci.interval || 0);
          lc.reps = Number(ci.reps || 0);
          lc.lapses = Number(ci.lapses || 0);
          lc.flags = Number(ci.flags || 0);
        }
      }
    }
    col.reindex();
    return pulledNotes;
  },
};

// ---- Method 1: AnkiMCP Connector (via window.claude.use("mcp")) ----
export const OSRAnkiMCP = {
  async call(mcp, serverName, toolName, args) {
    // Every AnkiMCP call counts against the AnkiMCP plan's monthly quota:
    // a sync keeps to a budget, and the count goes in its report.
    if (this.budget != null && this.calls >= this.budget) {
      throw { code: "budget", message: "Stopped after " + this.calls + " AnkiMCP calls so as not to use up your AnkiMCP quota." };
    }
    this.calls = (this.calls || 0) + 1;
    let res;
    try {
      res = await mcp.callTool(serverName, toolName, args || {});
    } catch (err) {
      throw stopError(err) || err;
    }
    const isErr = !!(res && res.isError);
    let payload = res && (res.payload || res.structuredContent || res);
    // MCP tool responses often wrap JSON in content[0].text
    if (payload && Array.isArray(payload.content) && payload.content[0] && payload.content[0].text) {
      try {
        payload = JSON.parse(payload.content[0].text);
      } catch {
        payload = { text: payload.content[0].text };
      }
    }
    if (isErr || (payload && (payload.isError || payload.error))) {
      const e = new Error(String((payload && (payload.error || payload.text || payload.message)) || "AnkiMCP tool error (" + toolName + ")"));
      throw stopError(e) || e;
    }
    return payload;
  },

  // Tries each argument shape in turn while AnkiMCP says the arguments are
  // wrong (a renamed parameter); any other error is AnkiMCP's answer.
  async callFirst(mcp, serverName, toolName, shapes) {
    let last;
    for (const args of shapes) {
      try {
        return await this.call(mcp, serverName, toolName, args);
      } catch (err) {
        last = err;
        const msg = String((err && err.message) || "");
        if (err && err.code === "cancelled") throw err;
        if (/Unknown fields for this model/i.test(msg) || !/argument|parameter|required|validation|unexpected keyword/i.test(msg)) throw err;
      }
    }
    throw last;
  },

  // Anki note ids in a deck whose first field matches; [] when AnkiMCP can't search.
  async findNoteIds(mcp, serverName, deckName, fieldName, value) {
    const text = String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return [];
    // Anki search: quoted, with its wildcards (* _) and quotes escaped.
    const esc = (x) => String(x).replace(/[\\"*_]/g, (c) => "\\" + c);
    const query = '"deck:' + esc(deckName) + '" "' + esc(fieldName) + ":*" + esc(text.slice(0, 80)) + '*"';
    for (const tool of ["find_notes", "search_notes"]) {
      try {
        const r = await this.call(mcp, serverName, tool, { query });
        const ids = Array.isArray(r) ? r : (r && (r.note_ids || r.noteIds || r.notes || r.result || r.ids)) || [];
        return ids.map((x) => Number(x && typeof x === "object" ? (x.note_id || x.noteId || x.id) : x)).filter(Boolean);
      } catch {}
    }
    return [];
  },

  // Reads Anki's collection through AnkiMCP's tools: list_decks, model_names,
  // model_field_names/model_templates/model_styling, find_notes, notes_info and
  // cards_stats. AnkiMCP gives each card's type, queue, interval and whether
  // it is due today, but not its due date, reps or lapses: a review card that
  // isn't due today gets an estimated date here, and each pull puts the cards
  // Anki says are due today back on today. Nothing here changes Anki.
  async pullNotes(app, mcp, serverName, progress = () => {}, how = {}) {
    const col = app.col;
    const S = col.d;
    const OSRCore = globalThis.OSRCore;
    const today = OSRCore.today();
    const nowS = OSRCore.nowS();
    S.sync = S.sync || {};
    // After the first full pull, only notes edited or studied in Anki since
    // then are read (find_notes "edited:N OR rated:N"): usually one call.
    const since = Number(S.sync.mcpFullAt || 0);
    if (since && !how.full) return this.pullChanged(app, mcp, serverName, progress, since);

    // Decks
    progress("Reading your decks from Anki…");
    const dres = await this.call(mcp, serverName, "list_decks", { include_stats: true }).catch((e) => {
      if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline")) throw e;
      return this.call(mcp, serverName, "list_decks", {});
    });
    const ankiDecks = ((dres && dres.decks) || []).filter((d) => d && d.name && !d.is_filtered);
    const deckByAnki = {};
    S.decks.forEach((d) => { if (d.anki) deckByAnki[d.anki] = d; });
    ankiDecks.forEach((ad) => {
      const id = Number(ad.deck_id);
      let cur = deckByAnki[id] || col.deckByName[String(ad.name).toLowerCase()];
      if (!cur) { cur = { id, name: ad.name, conf: 1 }; S.decks.push(cur); }
      cur.anki = id;
      if (!cur.dirty) cur.name = ad.name;
    });
    col.reindex();

    // Which decks: the ones chosen in Settings, or all of them
    const syncDecks = (S.settings && S.settings.syncDecks) || [];
    const chosen = syncDecks.map((did) => col.deck[did]).filter(Boolean).map((d) => d.name);
    // (skipping decks list_decks counts as empty)
    const allRoots = chosen.length ? chosen : ankiDecks.filter((d) => d.name.indexOf("::") < 0 && !(d.stats && d.stats.total_in_deck === 0)).map((d) => d.name);

    // Note types, as Anki has them
    const modelKeyByName = {};
    Object.keys(S.models).forEach((k) => { const m = S.models[k]; if (m && m.ankiName) modelKeyByName[m.ankiName] = k; });
    const modelDone = {};
    const ensureModel = async (name) => {
      if (modelDone[name]) return modelDone[name];
      if (modelKeyByName[name] && S.models[modelKeyByName[name]] && S.models[modelKeyByName[name]].mdirty) return (modelDone[name] = modelKeyByName[name]);
      const key = modelKeyByName[name] || "amcp_" + String(name).replace(/[^\w]/g, "_");
      modelKeyByName[name] = key;
      try {
        const [flds, tres, sres] = await Promise.all([
          this.call(mcp, serverName, "model_field_names", { model_name: name }).then(fieldNamesFrom),
          this.call(mcp, serverName, "model_templates", { model_name: name }).catch((e) => { if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline")) throw e; return null; }),
          this.call(mcp, serverName, "model_styling", { model_name: name }).catch((e) => { if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline")) throw e; return null; }),
        ]);
        const tobj = (tres && tres.templates) || {};
        const tmpls = Object.keys(tobj).map((t) => ({ name: t, q: tobj[t].Front || "", a: tobj[t].Back || "" }));
        const fields = flds && flds.length ? flds : ["Front", "Back"];
        S.models[key] = {
          ankiName: name, name,
          cloze: tmpls.some((t) => /\{\{[^}]*cloze:/i.test(t.q)),
          fields,
          tmpls: tmpls.length ? tmpls : [{ name: "Card 1", q: "{{" + fields[0] + "}}", a: "{{FrontSide}}<hr id=answer>{{" + (fields[1] || fields[0]) + "}}" }],
          css: (sres && sres.css) || "",
          sortf: 0,
          io: /image-occlusion/.test((tmpls[0] && tmpls[0].q) || ""),
          fieldOrds: fields.map((_, i) => i),
          tmplOrds: tmpls.map((_, i) => i),
        };
      } catch (e) { if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline")) throw e; }
      return (modelDone[name] = key);
    };

    // A first pull of a big collection can take more calls than one sync
    // allows: it goes one top-level deck at a time and carries on where it
    // stopped on the next sync.
    if (!S.sync.mcpFullStart) { S.sync.mcpFullStart = nowS; S.sync.mcpDoneRoots = []; }
    const doneRoots = S.sync.mcpDoneRoots || (S.sync.mcpDoneRoots = []);
    const finishRoot = (root) => {
      doneRoots.push(root);
      col.reindex();
      if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
    };
    let pulled = 0;
    let rootNo = 0;
    for (const root of allRoots) {
      rootNo++;
      if (doneRoots.indexOf(root) >= 0) continue;
      progress("Bringing in " + root + " (" + rootNo + "/" + allRoots.length + ")…");
      const roots = [root];
      // Notes
      const nids = [];
      {
        for (let offset = 0; ; offset += 500) {
          progress("Finding your notes in Anki… (" + nids.length + ")");
          const r = await this.call(mcp, serverName, "find_notes", { query: '"deck:' + String(root).replace(/[\\"*_]/g, (c) => "\\" + c) + '"', limit: 500, offset });
          const ids = (r && (r.noteIds || r.note_ids)) || (Array.isArray(r) ? r : []);
          ids.forEach((x) => { if (nids.indexOf(Number(x)) < 0) nids.push(Number(x)); });
          if (!(r && r.hasMore) || !ids.length) break;
        }
      }
      if (!nids.length) { finishRoot(root); continue; }


      const noteByAnki = {}, cardByAnki = {};
      S.notes.forEach((n) => { if (n.anki) noteByAnki[n.anki] = n; });
      S.cards.forEach((c) => { if (c.anki) cardByAnki[c.anki] = c; });
      const cardNote = {}; // Anki card id -> { note, ord }
      // notes_info takes at most 100 notes (AnkiMCP's default max_notes_per_batch); a few batches at a time
      const batches = [];
      for (let i = 0; i < nids.length; i += 100) batches.push(nids.slice(i, i + 100));
      let done = 0;
      const infoBatches = await pool(batches, 4, async (b) => {
        const r = await this.call(mcp, serverName, "notes_info", { notes: b });
        done += b.length;
        progress("Bringing your notes from Anki… " + done + "/" + nids.length);
        return (r && (r.notes || r.result)) || (Array.isArray(r) ? r : []);
      });
      for (const infos of infoBatches) {
        for (const ni of infos) {
          if (!ni || !ni.noteId) continue;
          const mKey = await ensureModel(ni.modelName);
          const model = S.models[mKey];
          const fobj = ni.fields || {};
          const f = model
            ? model.fields.map((fn) => (fobj[fn] ? fobj[fn].value : ""))
            : Object.keys(fobj).sort((a, b) => (fobj[a].order || 0) - (fobj[b].order || 0)).map((fn) => fobj[fn].value || "");
          let ln = noteByAnki[ni.noteId];
          if (!ln) {
            ln = { id: Number(ni.noteId), anki: Number(ni.noteId), mid: mKey, f, tags: ni.tags || [], mod: Number(ni.mod || nowS), k: 0 };
            S.notes.push(ln);
            noteByAnki[ni.noteId] = ln;
            pulled++;
          } else if (!ln.dirty && !ln.fdirty) {
            ln.f = f; ln.tags = ni.tags || []; ln.mid = mKey;
          }
          // notes_info lists a note's cards in template order; a cloze note's
          // cards follow its cloze numbers.
          const cz = model && model.cloze ? OSRCore.clozeOrds(f.join(" ")).sort((a, b) => a - b) : null;
          (ni.cards || []).forEach((cid, idx) => { cardNote[cid] = { note: ln, ord: cz && cz[idx] ? cz[idx] - 1 : idx }; });
        }
      }

      // Card schedules. cards_stats takes subdecks along, so it's asked only for
      // decks that hold cards of their own (from list_decks' counts), a few at a
      // time, and the deepest deck wins: each card lands in its own subdeck.
      const inRoots = (n) => roots.some((r) => n === r || n.indexOf(r + "::") === 0);
      const total = (d) => (d.stats && d.stats.total_in_deck != null ? Number(d.stats.total_in_deck) : null);
      const statDecks = ankiDecks.filter((d) => {
        if (!inRoots(d.name)) return false;
        const t = total(d);
        if (t == null) return true; // no counts: ask every deck
        if (!t) return false;
        const kids = ankiDecks.filter((k) => k.name.indexOf(d.name + "::") === 0 && k.name.slice(d.name.length + 2).indexOf("::") < 0);
        return t > kids.reduce((sum, k) => sum + (total(k) || 0), 0);
      }).sort((a, b) => a.name.split("::").length - b.name.split("::").length);
      let asked = 0;
      const statPages = await pool(statDecks, 6, async (d) => {
        const out = [];
        for (let offset = 0; ; offset += 1000) {
          let r;
          try { r = await this.call(mcp, serverName, "cards_stats", { deck: d.name, limit: 1000, offset }); }
          catch (err) { if (err && (err.code === "quota" || err.code === "budget" || err.code === "anki-offline")) throw err; break; }
          out.push(...((r && r.cards) || []));
          if (!(r && r.hasMore)) break;
        }
        asked++;
        progress("Reading card schedules from Anki… " + asked + "/" + statDecks.length + " decks");
        return out.map((c) => Object.assign({}, c, { deckName: d.name }));
      });
      const stat = {};
      statPages.forEach((cards) => cards.forEach((c) => { stat[c.cid] = c; })); // in depth order: deeper decks overwrite

      let newPos = 0;
      Object.keys(cardNote).forEach((cidStr) => {
        const cid = Number(cidStr);
        const { note, ord } = cardNote[cidStr];
        const st = stat[cid] || {};
        const deckObj = st.deckName ? col.deckByName[String(st.deckName).toLowerCase()] : null;
        const did = deckObj ? deckObj.id : (col.deckByName[String(roots[0] || "default").toLowerCase()] || { id: 1 }).id;
        const type = Number(st.type || 0), queue = st.queue != null ? Number(st.queue) : 0, ivl = Number(st.ivl || 0);
        const due = queue === 1 ? (st.dueToday ? nowS : nowS + 3600)
          : queue === 2 || queue === 3 || type === 2 ? (st.dueToday ? today : today + Math.max(1, Math.round(ivl / 2)))
          : newPos++;
        let lc = cardByAnki[cid];
        if (!lc) {
          lc = { id: cid, anki: cid, nid: note.id, did, ord, type, queue, due, ivl, reps: type ? 1 : 0, lapses: 0, left: 0, flags: 0, mod: nowS };
          S.cards.push(lc);
          cardByAnki[cid] = lc;
        } else if (!lc.dirty) {
          lc.did = did; lc.type = type; lc.queue = queue; lc.ivl = ivl;
          if (queue === 2 || queue === 3) {
            if (st.dueToday) lc.due = Math.min(lc.due, today);
            else if (lc.due <= today) lc.due = today + 1;
          } else if (queue === 1) lc.due = st.dueToday ? Math.min(lc.due, nowS) : lc.due;
        }
      });
      finishRoot(root);
    }
    col.reindex();
    S.sync.mcpFullAt = S.sync.mcpFullStart;
    delete S.sync.mcpFullStart;
    delete S.sync.mcpDoneRoots;
    S.sync.mcpRoots = allRoots;
    return pulled;
  },

  // Notes edited, or cards studied, in Anki since the last pull: their fields,
  // and for their cards Anki's interval and deck (present_card, at most 40).
  async pullChanged(app, mcp, serverName, progress, since) {
    const col = app.col;
    const S = col.d;
    const OSRCore = globalThis.OSRCore;
    const today = OSRCore.today();
    const nowS = OSRCore.nowS();
    const days = Math.max(1, Math.ceil((nowS - since) / 86400) + 1);
    const roots = S.sync.mcpRoots || [];
    const esc = (x) => String(x).replace(/[\\"*_]/g, (c) => "\\" + c);
    const scope = roots.length && roots.length <= 20 ? "(" + roots.map((r) => '"deck:' + esc(r) + '"').join(" OR ") + ") " : "";
    const query = scope + "(edited:" + days + " OR rated:" + days + ")";
    progress("Checking Anki for changes…");
    const nids = [];
    for (let offset = 0; ; offset += 500) {
      const r = await this.call(mcp, serverName, "find_notes", { query, limit: 500, offset });
      const ids = (r && (r.noteIds || r.note_ids)) || [];
      ids.forEach((x) => nids.push(Number(x)));
      if (!(r && r.hasMore) || !ids.length) break;
    }
    const pendingCards = Array.isArray(S.sync.mcpPendingCards) ? S.sync.mcpPendingCards : [];
    if (!nids.length && !pendingCards.length) { S.sync.mcpFullAt = nowS; return 0; }

    const noteByAnki = {}, cardByAnki = {};
    S.notes.forEach((n) => { if (n.anki) noteByAnki[n.anki] = n; });
    S.cards.forEach((c) => { if (c.anki) cardByAnki[c.anki] = c; });
    const modelKeyByName = {};
    Object.keys(S.models).forEach((k) => { const m = S.models[k]; if (m && (m.ankiName || m.name)) modelKeyByName[m.ankiName || m.name] = modelKeyByName[m.ankiName || m.name] || k; });
    let pulled = 0;
    const changedCards = [];
    for (let i = 0; i < nids.length; i += 100) {
      progress("Bringing changes from Anki… " + Math.min(nids.length, i + 100) + "/" + nids.length);
      const r = await this.call(mcp, serverName, "notes_info", { notes: nids.slice(i, i + 100) });
      for (const ni of (r && r.notes) || []) {
        if (!ni || !ni.noteId) continue;
        const mKey = modelKeyByName[ni.modelName];
        const model = mKey && S.models[mKey];
        if (!model) continue; // a note type this app hasn't seen: the next full pull brings it
        const fobj = ni.fields || {};
        const f = model.fields.map((fn) => (fobj[fn] ? fobj[fn].value : ""));
        let ln = noteByAnki[ni.noteId];
        if (!ln) {
          ln = { id: Number(ni.noteId), anki: Number(ni.noteId), mid: mKey, f, tags: ni.tags || [], mod: Number(ni.mod || nowS), k: 0 };
          S.notes.push(ln); noteByAnki[ni.noteId] = ln; pulled++;
        } else if (!ln.dirty && !ln.fdirty) { ln.f = f; ln.tags = ni.tags || []; }
        const cz = model.cloze ? OSRCore.clozeOrds(f.join(" ")).sort((a, b) => a - b) : null;
        (ni.cards || []).forEach((cid, idx) => changedCards.push({ cid: Number(cid), note: ln, ord: cz && cz[idx] ? cz[idx] - 1 : idx }));
      }
    }
    // Cards left over from the last sync go first; each is { cid, nid, ord } of a note we have.
    const seenCid = {};
    changedCards.forEach((cc) => { seenCid[cc.cid] = 1; });
    const carried = pendingCards
      .filter((p) => p && !seenCid[p.cid] && noteByAnki[p.nid])
      .map((p) => ({ cid: Number(p.cid), note: noteByAnki[p.nid], ord: Number(p.ord || 0) }));
    changedCards.unshift(...carried);
    // Card details, one call each, so at most 40 per sync. The rest are kept for the next sync
    // (they used to be dropped, so their schedules never arrived).
    const leftOver = [];
    let left = 40;
    for (const cc of changedCards) {
      const lc = cardByAnki[cc.cid];
      if (lc && lc.dirty) continue;
      if (left-- <= 0) { leftOver.push({ cid: cc.cid, nid: cc.note.anki, ord: cc.ord }); continue; }
      let pc;
      try { pc = await this.call(mcp, serverName, "present_card", { card_id: cc.cid }); }
      catch (err) { if (err && (err.code === "quota" || err.code === "budget" || err.code === "anki-offline")) throw err; continue; }
      const card = (pc && (pc.card || pc)) || {};
      const deckObj = card.deck_name ? col.deckByName[String(card.deck_name).toLowerCase()] : null;
      const ivl = Number(card.interval || 0);
      const type = ivl > 0 ? 2 : (Number(card.reviews || 0) > 0 ? 1 : 0);
      // AnkiMCP gives no due date. A card whose interval Anki didn't change (an edit, say)
      // keeps the date it has here; otherwise it was reviewed within the last `days` days, so
      // it's due about its interval after the middle of that window. (Today + interval put a
      // card that was merely edited, or reviewed days ago, far too late.)
      const sameSchedule = lc && lc.type === 2 && type === 2 && Number(lc.ivl || 0) === ivl && lc.due != null;
      const due = sameSchedule ? lc.due
        : type === 2 ? today + Math.max(1, ivl - Math.floor((days - 1) / 2))
        : type === 1 ? nowS : (lc ? lc.due : 0);
      if (!lc) {
        const c = { id: cc.cid, anki: cc.cid, nid: cc.note.id, did: deckObj ? deckObj.id : 1, ord: cc.ord, type, queue: type === 2 ? 2 : type, due, ivl,
          reps: Number(card.reviews || 0), lapses: Number(card.lapses || 0), left: 0, flags: 0, mod: nowS };
        S.cards.push(c); cardByAnki[cc.cid] = c;
      } else {
        if (deckObj) lc.did = deckObj.id;
        if (lc.queue >= 0) { lc.type = type; lc.queue = type === 2 ? 2 : type; }
        lc.ivl = ivl; lc.due = due; lc.reps = Number(card.reviews || lc.reps || 0); lc.lapses = Number(card.lapses || lc.lapses || 0);
      }
    }
    col.reindex();
    S.sync.mcpPendingCards = leftOver.slice(0, 5000);
    S.sync.mcpFullAt = nowS;
    return pulled;
  },

  async detect(mcp, preferredName) {
    if (!mcp) return null;
    const names = [];
    if (preferredName) names.push(preferredName);
    ANKIMCP_CANDIDATE_SERVERS.forEach((n) => {
      if (names.indexOf(n) < 0) names.push(n);
    });
    for (const server of names) {
      try {
        const decks = await this.call(mcp, server, "list_decks", {});
        if (decks != null) return { server, decks };
      } catch (err) {
        const code = err && err.code;
        if (code === "cancelled" || code === "quota" || code === "anki-offline" || code === "signin") throw err;
      }
    }
    return null;
  },

  async pushAndSync(app, mcp, serverName, opts = {}) {
    const col = app.col;
    const S = col.d;
    this.calls = 0;
    this.budget = opts.budget != null ? opts.budget : 400;
    const progress = opts.progress || (() => {});
    const triggerAnkiWeb = opts.ankiweb !== false;
    const OSRCore = globalThis.OSRCore;

    const changes = app.sync.changes();
    const summary = {
      notesNew: 0,
      notesEdit: 0,
      ankiweb: "",
      pushed: 0,
      conflicts: [],
      reviews: 0,
    };

    const notePushRes = { decks: {}, notes: {}, cardIds: {}, presets: {}, models: {} };

    // Anki's own field names for each note type, so add_note never names a
    // field Anki's copy of the type lacks.
    const ankiFieldCache = {};
    const ankiFields = async (modelName) => {
      if (!(modelName in ankiFieldCache)) {
        let names = null;
        try {
          names = fieldNamesFrom(await this.callFirst(mcp, serverName, "model_field_names", [{ model_name: modelName }, { model: modelName }, { modelName }]));
        } catch (e) { if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline")) throw e; }
        ankiFieldCache[modelName] = names;
      }
      return ankiFieldCache[modelName];
    };
    const missingByModel = {};
    const noteMissing = (modelName, missing) => {
      if (!missing.length) return false;
      const set = missingByModel[modelName] || (missingByModel[modelName] = new Set());
      missing.forEach((x) => set.add(x));
      return true;
    };

    // 0. Pictures made here (pasted images, diagram cards) go to Anki's media
    // folder first, so the notes that show them don't arrive with a broken
    // image: one store_media_file call per picture, never per card. To keep
    // to the AnkiMCP quota, only pictures a note in Anki (or going there now)
    // shows are sent, at most MEDIA_PER_SYNC a sync; the rest wait for the
    // next. An AnkiMCP without the tool is remembered and not asked again.
    const sentMedia = [];
    let mediaLeft = 0;
    const MEDIA_PER_SYNC = 15;
    const pendingAll = (changes.media || []).slice();
    if (pendingAll.length && app.mediaData && !(S.sync && S.sync.mcpNoMedia)) {
      const shown = new Set(collectMediaNames({ notesNew: S.notes.filter((n) => !n.example) }));
      const pendingMedia = pendingAll.filter((nm) => shown.has(nm));
      mediaLeft = pendingMedia.length;
      const batch = pendingMedia.slice(0, MEDIA_PER_SYNC);
      if (batch.length) progress("Sending " + batch.length + " picture" + (batch.length === 1 ? "" : "s") + " to Anki\u2026");
      for (const name of batch) {
        const data = await app.mediaData(name);
        if (!data) continue;
        try {
          await this.callFirst(mcp, serverName, "store_media_file", [{ filename: name, data }, { filename: name, data_base64: data }]);
          sentMedia.push(name);
          mediaLeft--;
        } catch (e) {
          if (e && (e.code === "quota" || e.code === "budget" || e.code === "anki-offline" || e.code === "signin" || e.code === "cancelled")) throw e;
          if (/unknown tool|not found|no such tool|tool .*not/i.test(String((e && e.message) || ""))) { S.sync.mcpNoMedia = 1; break; }
          // anything else: this picture waits for the next sync
        }
      }
    }

    let dupSkipped = 0;
    // 1. Add new notes via AnkiMCP add_note
    const newNotes = changes.notesNew || [];
    try {
      for (let i = 0; i < newNotes.length; i++) {
        const n = newNotes[i];
        if (i % 3 === 0) progress("Sending new notes via AnkiMCP… (" + (i + 1) + "/" + newNotes.length + ")");
        const localNote = col.note[n.id];
        const localCard = (col.cardsOf[n.id] || [])[0];
        const deckObj = localCard ? col.deck[localCard.odid || localCard.did] : col.deck[n.did];
        const deckName = (deckObj && deckObj.name) || "Default";
        const model =
          (localNote && S.models[localNote.mid]) ||
          (n.kind && OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES[n.kind]) ||
          (OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES.basic);
        const modelName = (model && model.name) || "Basic";
        const fit = fitFields(modelFieldsMap(model, n.f), await ankiFields(modelName));
        if (noteMissing(modelName, fit.missing)) continue;
        const fields = fit.fields;

        // AnkiMCP 0.42+ takes deck_name and model_name; older versions deck and model.
        let res;
        try {
          res = await this.callFirst(mcp, serverName, "add_note", [
            { deck_name: deckName, model_name: modelName, fields, tags: n.tags || [] },
            { deck: deckName, model: modelName, fields, tags: n.tags || [] },
          ]);
        } catch (err) {
          if (!/duplicate/i.test(String((err && err.message) || ""))) throw err;
          // Anki already has this note (an earlier sync added it but its id
          // never came back): link to it rather than add it twice.
          const first = (model && model.fields && model.fields[0]) || "Front";
          const nids = await this.findNoteIds(mcp, serverName, deckName, first, fields[first]);
          if (nids.length === 1) res = { note_id: nids[0] };
          else { dupSkipped++; continue; }
        }
        const nid = Number((res && (res.note_id || res.noteId || res.id)) || 0);
        if (nid) {
          notePushRes.notes[String(n.id)] = { nid, cards: {} };
          recordAddedNote(col, n, nid, {});
        }
        summary.notesNew++;
        summary.pushed++;
      }
    } catch (err) {
      saveAndRethrow(col, err);
    }

    // 2. Update edited notes via AnkiMCP update_note_fields
    const editedNotes = changes.notesEdit || [];
    const sentEdits = [];
    for (let i = 0; i < editedNotes.length; i++) {
      const ne = editedNotes[i];
      if (i % 3 === 0) progress("Updating edited notes via AnkiMCP… (" + (i + 1) + "/" + editedNotes.length + ")");
      const localNote = S.notes.find((x) => x.anki === ne.anki);
      const model = localNote && S.models[localNote.mid];
      if (!model) continue;
      const fit = fitFields(modelFieldsMap(model, ne.f), await ankiFields(model.name));
      if (noteMissing(model.name, fit.missing)) continue;
      const fields = fit.fields;
      try {
        // AnkiMCP 0.42+ takes "id"; older versions "note_id".
        await this.callFirst(mcp, serverName, "update_note_fields", [
          { id: Number(ne.anki), fields },
          { note_id: Number(ne.anki), fields },
        ]);
      } catch (err) {
        saveAndRethrow(col, err);
      }
      sentEdits.push(ne);
      summary.notesEdit++;
      summary.pushed++;
    }

    // AnkiMCP's tools add and edit notes only: reviews, schedules, card and
    // deck changes and deletions stay waiting here for the Anki add-on or a
    // .colpkg sync. Only the notes Anki took are marked as sent.
    const notesNewLeft = newNotes.filter((n) => !notePushRes.notes[String(n.id)]).length;
    summary.unsent = notesNewLeft + (editedNotes.length - sentEdits.length) + (changes.cards || []).length +
      (changes.decks || []).length + (changes.presets || []).length + (changes.retype || []).length +
      (changes.models || []).filter((m) => S.models[m.key] && S.models[m.key].mdirty).length +
      (changes.notesDelete || []).length + (changes.decksDelete || []).length + (changes.cardsDelete || []).length +
      (changes.modelsDelete || []).length + mediaLeft;
    summary.fieldsNote = [missingFieldsNote(missingByModel, ""),
      dupSkipped ? dupSkipped + " note" + (dupSkipped === 1 ? " is" : "s are") + " already in Anki but couldn\u2019t be matched, so " + (dupSkipped === 1 ? "it was" : "they were") + " left out" : ""].filter(Boolean).join(" \u00b7 ");
    app.sync.applyPush({ notesNew: [], notesEdit: sentEdits, cards: [], media: sentMedia }, notePushRes);
    col.touch();

    // 3. Bring Anki's decks, notes and cards here
    if (opts.pull !== false) {
      const pullStarted = Math.floor(Date.now() / 1e3) - 2;
      try {
        summary.pulledNotes = await this.pullNotes(app, mcp, serverName, progress, { full: !!opts.full });
        S.sync.last = pullStarted;
      } catch (err) {
        if (!err || (err.code !== "budget" && err.code !== "quota")) throw err;
        // Keep what came in; say why the pull stopped.
        col.reindex();
        if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
        if (err.code === "quota") throw err;
        const D = S.sync.mcpDoneRoots;
        summary.pullNote = "Brought in part of your collection" + (D ? " (" + D.length + " top-level decks so far)" : "") +
          ". Sync again to carry on from there; each sync keeps to " + this.budget + " AnkiMCP calls.";
      }
    }

    // 4. Trigger AnkiWeb sync via AnkiMCP sync (supports async job_id polling!)
    if (triggerAnkiWeb) {
      progress("Asking Anki to sync with AnkiWeb…");
      // Save what was sent first: AnkiWeb can take a while, or never answer.
      if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
      const LIMIT = opts.ankiwebTimeoutMs || 45000;
      const started = Date.now();
      // Each poll shares the original deadline. Release its timer as soon as it settles.
      const timed = (p) => {
        let timer;
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject({ code: "ankiweb-timeout" }), Math.max(1, LIMIT - (Date.now() - started)));
        });
        return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
      };
      try {
        let syncRes = await timed(this.call(mcp, serverName, "sync", {}));
        // Poll while AnkiMCP reports an async job still running
        for (let tries = 0; tries < 20 && syncRes && syncRes.job_id && syncRes.status !== "completed" && syncRes.status !== "done"; tries++) {
          await timed(new Promise((r) => setTimeout(r, 1500)));
          syncRes = await timed(this.call(mcp, serverName, "sync", { job_id: syncRes.job_id }));
        }
        summary.ankiweb = (syncRes && syncRes.message) || "Synced with AnkiWeb";
      } catch (err) {
        summary.ankiweb = err && err.code === "ankiweb-timeout"
          ? "Anki is still syncing with AnkiWeb; your changes are already in Anki"
          : "AnkiWeb sync didn't finish: " + ((err && err.message) || err);
      }
    }

    // No pull here, so "last" (Anki's state known up to) stays where it was
    S.sync.lastAt = Date.now();
    summary.calls = this.calls;
    this.budget = null;
    if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
    return summary;
  },
};

// ---- Method 3: Headless Anki on Cloud VM / Socratic Bridge (/api/anki/*) ----
// Runs Anki's official Python `anki` package on the bridge (with no GUI window).
// Uses the exact same lossless protocol as addon/sync.py (FSRS memory state,
// revlog timestamps, learning steps, presets, note types, media, deletions),
// then syncs directly with AnkiWeb using Anki's real sync engine.
export const OSRBridgeAnki = {
  defaultUrl(app) {
    try {
      const s = (app && app.col && app.col.d && app.col.d.settings) || {};
      if (s.bridgeAnkiUrl && String(s.bridgeAnkiUrl).trim()) {
        return String(s.bridgeAnkiUrl).trim().replace(/\/+$/, "");
      }
      if (s.aiBridgeUrl && String(s.aiBridgeUrl).trim()) {
        return String(s.aiBridgeUrl).trim().replace(/\/+$/, "");
      }
      if (globalThis.OSRAI && typeof globalThis.OSRAI.defaultBridgeUrl === "function") {
        return String(globalThis.OSRAI.defaultBridgeUrl()).replace(/\/+$/, "");
      }
      if (typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol)) {
        return window.location.origin.replace(/\/+$/, "");
      }
    } catch {}
    return "http://127.0.0.1:18765";
  },

  async status(bridgeUrl, opts) {
    if (typeof location !== "undefined" && location.protocol === "file:" && !(opts && opts.manual)) {
      return { ok: false, available: false, loggedIn: false, offlineFile: true };
    }
    const base = String(bridgeUrl || this.defaultUrl()).replace(/\/+$/, "");
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), 6000) : null;
    try {
      const resp = await bridgeFetch(base + "/api/anki/status", {
        method: "GET",
        signal: ac ? ac.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data) {
        const msg = (data && data.error) || ("Bridge Anki status HTTP " + resp.status);
        throw new Error(msg);
      }
      return data;
    } catch (err) {
      if (timer) clearTimeout(timer);
      throw err;
    }
  },

  // Sign in to AnkiWeb on the bridge from the app. The password goes to AnkiWeb once;
  // the bridge keeps only AnkiWeb's sync key.
  async login(bridgeUrl, user, pass) {
    const base = String(bridgeUrl || this.defaultUrl()).replace(/\/+$/, "");
    const resp = await bridgeFetch(base + "/api/anki/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: String(user || ""), pass: String(pass || "") }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || data.ok === false) throw new Error((data && data.error) || "AnkiWeb sign-in failed (HTTP " + resp.status + ").");
    return data;
  },

  async logout(bridgeUrl) {
    const base = String(bridgeUrl || this.defaultUrl()).replace(/\/+$/, "");
    const resp = await bridgeFetch(base + "/api/anki/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error((data && data.error) || "Sign-out failed (HTTP " + resp.status + ").");
    return data;
  },

  async call(bridgeUrl, tool, input = {}) {
    const base = String(bridgeUrl || this.defaultUrl()).replace(/\/+$/, "");
    const timeoutMs = /^(sync|sync_down|sync_media)$/.test(tool) ? 905000 : 50000;
    const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
    let resp;
    try {
      resp = await bridgeFetch(base + "/api/anki/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool, input: input || {} }),
        signal: ac ? ac.signal : undefined,
      });
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (err && err.code === "pairing_required") throw err;
      throw new Error(
        err && err.name === "AbortError"
          ? "Bridge AnkiWeb (" + tool + ") timed out after " + Math.round(timeoutMs / 1000) + "s."
          : "Couldn't reach Bridge AnkiWeb at " + base + ": " + ((err && err.message) || err)
      );
    }
    if (timer) clearTimeout(timer);
    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      throw new Error((data && data.error) || ("Bridge AnkiWeb HTTP " + resp.status));
    }
    if (data && data.fullSyncRequired) {
      const e = new Error(data.error || "AnkiWeb requires a full sync.");
      e.code = "full_sync_required";
      e.fullSyncRequired = data.fullSyncRequired;
      throw e;
    }
    if (data && data.error) {
      throw new Error(String(data.error));
    }
    return data == null ? data : JSON.parse(JSON.stringify(data));
  },
};

// The Mac and Windows apps, which carry their own bridge: "mac", "windows" or "" (a browser, Claude,
// the iPhone and iPad app). There AnkiWeb sign-in is the main way to sync, with AnkiConnect and the
// .colpkg file as the alternatives; AnkiMCP (a monthly call quota, for the same result) isn't offered.
export function desktopApp() {
  if (typeof window === "undefined" || globalThis.OSRNative?.active) return "";
  if (window.osrWindowsSetup) return "windows";
  const handlers = window.webkit?.messageHandlers;
  return handlers?.socrates && !handlers.socratesNative ? "mac" : "";
}

// Why AnkiWeb can't sync yet in the Mac or Windows app, given the bridge's status.
export function desktopAnkiWebNote(status) {
  if (status?.available) return "Sign in to AnkiWeb in Settings \u203a Sync to sync your cards.";
  return desktopApp() === "mac"
    ? "AnkiWeb sync uses Anki\u2019s own sync engine. Install Anki on this Mac from apps.ankiweb.net (it can stay closed), then press Check again."
    : "This copy of the app is missing its AnkiWeb part. Install the latest version of the app, then press Check again.";
}

// The Mac and Windows apps, moving to AnkiWeb from another way of syncing. The first pull reads
// everything on AnkiWeb (the "changed since" mark came from the other method), and cards AnkiWeb
// doesn't have are kept: they may simply not have been synced from Anki yet, and a pull would
// otherwise take them for deleted. They stay on the kept list until they show up on AnkiWeb.
function keepCardsMissingFromAnkiWeb(sync, meta) {
  const col = sync.app.col, S = col.d;
  if (!meta || !Array.isArray(meta.noteIds)) return meta;
  const live = new Set(meta.noteIds);
  const local = S.notes.filter((n) => n.anki);
  const before = new Set(S.sync.keepNotes || []);
  const kept = local.filter((n) => !live.has(n.anki) && (sync._switching || before.has(n.anki)));
  // One that has reached AnkiWeb since: read everything again, to get its real schedule.
  sync._readAll = !!sync._switching || local.some((n) => before.has(n.anki) && live.has(n.anki));
  S.sync.keepNotes = kept.map((n) => n.anki);
  if (!kept.length) return meta;
  const decks = meta.decks.slice(), have = new Set(decks.map((d) => d.id));
  kept.forEach((n) => (col.cardsOf[n.id] || []).forEach((c) => {
    const deck = col.deck[c.odid || c.did];
    if (!deck || !deck.anki || have.has(deck.anki)) return;
    have.add(deck.anki);
    decks.push({ id: deck.anki, name: deck.name, conf: Number(String(deck.conf).replace(/^a/, "")) || 1 });
  }));
  return Object.assign({}, meta, { decks, noteIds: meta.noteIds.concat(S.sync.keepNotes) });
}

// What the sync report says about changes a method couldn't send; they stay
// waiting here (and in the pending count) until a sync that can carry them.
export function unsentNote(n, via) {
  if (!n) return "";
  return n.toLocaleString() + " change" + (n === 1 ? "" : "s") + " couldn\u2019t be sent via " + via +
    " \u2014 use the Anki add-on or .colpkg sync";
}

// ---- Patch OSRSync.prototype to seamlessly support host:anki, Bridge AnkiWeb, AnkiMCP, AND AnkiConnect ----
export function installSyncAdapters() {
  const OSRSync = globalThis.OSRSync;
  if (!OSRSync || OSRSync.__adaptersInstalled) return;
  OSRSync.__adaptersInstalled = true;

  const proto = OSRSync.prototype;
  const origCall = proto.call;
  const origConnect = proto.connect;
  const origRun = proto.run;

  proto.mode = function () {
    const s = (this.app && this.app.col && this.app.col.d && this.app.col.d.settings) || {};
    const direct = globalThis.OSRNative?.ankiWeb;
    // Settings can come from another device's backup, or from before AnkiMCP was dropped here.
    if (desktopApp() && (s.syncMethod === "ankimcp" || s.syncMethod === "ios-ankiweb")) return "auto";
    if (!direct && s.syncMethod === "ios-ankiweb") return "colpkg";
    return s.syncMethod || (direct ? "ios-ankiweb" : "auto");
  };

  const origMedia = proto.media;
  proto.media = function (name) {
    if (this.mode() !== "ios-ankiweb") return origMedia.call(this,name);
    const user = this.app.col.d.sync.directAccount;
    if (!user) return Promise.resolve(null);
    return fetchMedia(ankiRequest(globalThis.OSRNative.ankiWeb,user), name);
  };

  proto.call = function (tool, input) {
    if (this.backend === "bridge-anki") {
      const self = this;
      const base = OSRBridgeAnki.defaultUrl(this.app);
      const args = Object.assign({}, input);
      if (this._readAll && tool === "pull_notes") args.since = 0;
      if (this._readAll && tool === "pull_revlog") args.days = 365;
      return OSRBridgeAnki.call(base, tool, args).then(
        (out) => (tool === "pull_meta" && desktopApp() ? keepCardsMissingFromAnkiWeb(self, out) : out),
        (err) => {
          self.note = (err && err.message) || "Bridge AnkiWeb couldn't be reached.";
          throw err;
        }
      );
    }
    return origCall.call(this, tool, input);
  };

  proto.connect = function () {
    const self = this;
    const mode = this.mode();
    const s = (this.app && this.app.col && this.app.col.d && this.app.col.d.settings) || {};

    if (mode === "ios-ankiweb") {
      self.backend = "ios-ankiweb";
      self.state = "off";
      return globalThis.OSRNative.ankiWeb({action:"status"}).then(status => {
        if (self.mode() !== mode) return false;
        self.state = status.loggedIn ? "on" : "off";
        self.note = status.loggedIn ? "Signed in to AnkiWeb on this device." : "Sign in to AnkiWeb in Settings → Sync.";
        self.app.changed();
        return !!status.loggedIn;
      }, () => { self.note = "Unable to check AnkiWeb sign-in."; return false; });
    }
    // Mode: Cloud VM / Bridge Headless AnkiWeb
    if (mode === "bridge-anki") {
      const base = OSRBridgeAnki.defaultUrl(self.app);
      return OSRBridgeAnki.status(base).then(
        (st) => {
          self.backend = "bridge-anki";
          self.bridgeAnkiStatus = st;
          if (st.loggedIn) {
            self.state = "on";
            self.note = "Connected to Bridge AnkiWeb" + (st.user ? " (" + st.user + ")" : "") +
              (st.cards ? " · " + Number(st.cards).toLocaleString() + " cards." : ".");
            self.app.changed();
            return true;
          }
          self.state = "unreachable";
          self.note = desktopApp() && !s.bridgeAnkiUrl ? desktopAnkiWebNote(st) : st.available
            ? "AnkiWeb isn't signed in on your server yet. Sign in under Settings \u203a Sync \u203a AnkiWeb."
            : "Headless Anki isn't installed on this bridge yet (run setup-cloud-vm.sh or pip install anki).";
          self.app.changed();
          return false;
        },
        (err) => {
          self.backend = "bridge-anki";
          self.state = "unreachable";
          self.note = (err && err.message) || "Couldn't reach Bridge AnkiWeb at " + base + ".";
          self.app.changed();
          return false;
        }
      );
    }

    // Mode: AnkiConnect (localhost:8765)
    if (mode === "ankiconnect") {
      return OSRAnkiConnect.check(s.ankiConnectUrl).then(
        (info) => {
          self.backend = "ankiconnect";
          self.state = "on";
          self.note = "Connected to AnkiConnect v" + info.version + " (" + info.deckCount + " decks).";
          self.app.changed();
          return true;
        },
        (err) => {
          self.backend = "ankiconnect";
          self.state = "unreachable";
          self.note = (err && err.message) || "AnkiConnect isn't reachable at " + (s.ankiConnectUrl || DEFAULT_ANKICONNECT_URL) + ".";
          self.app.changed();
          return false;
        }
      );
    }

    // Mode: AnkiMCP (Method 1)
    if (mode === "ankimcp") {
      return globalThis.claudeUse("mcp").then((mcp) => {
        self.mcp = mcp;
        if (!mcp) {
          self.backend = "ankimcp";
          self.state = "off";
          self.note = "AnkiMCP works inside Claude (Desktop or claude.ai) with the AnkiMCP connector added.";
          self.app.changed();
          return false;
        }
        return OSRAnkiMCP.detect(mcp, s.ankiMcpServer).then(
          (found) => {
            if (found) {
              self.backend = "ankimcp";
              self.ankiMcpServer = found.server;
              self.state = "on";
              self.note = "Connected to AnkiMCP (" + found.server + ").";
              self.app.changed();
              return true;
            }
            self.backend = "ankimcp";
            self.state = "unreachable";
            self.note = "AnkiMCP didn't answer. Make sure Anki is open with AnkiMCP connected (Tools \u203a AnkiMCP Server Settings \u203a Connect), then sync again.";
            self.app.changed();
            return false;
          },
          (err) => {
            self.backend = "ankimcp";
            self.state = "unreachable";
            self.note = (err && err.message) || "AnkiMCP request was declined or unreachable.";
            self.app.changed();
            return false;
          }
        );
      });
    }

    // Mode: file (.colpkg) — always ready offline!
    if (mode === "colpkg") {
      self.backend = "colpkg";
      self.state = "on";
      self.note = "Using Anki collection file (.colpkg) sync — no server or connector needed.";
      self.app.changed();
      return Promise.resolve(true);
    }

    // Mode: auto in the Mac and Windows apps: AnkiWeb once signed in, until then Anki on this
    // computer if AnkiConnect answers.
    if (desktopApp()) {
      return OSRBridgeAnki.status(OSRBridgeAnki.defaultUrl(self.app)).catch((err) => ({ error: err })).then((st) => {
        const use = (backend, state, note) => {
          self.backend = backend;
          self.state = state;
          self.note = note;
          self.app.changed();
          return state === "on";
        };
        if (st && st.loggedIn) {
          self.bridgeAnkiStatus = st;
          return use("bridge-anki", "on", "Connected to AnkiWeb" + (st.user ? " (" + st.user + ")" : "") +
            (st.cards ? " \u00b7 " + Number(st.cards).toLocaleString() + " cards." : "."));
        }
        return OSRAnkiConnect.check(s.ankiConnectUrl).then(
          (info) => use("ankiconnect", "on", "Connected to AnkiConnect v" + info.version + " (" + info.deckCount + " decks)."),
          () => use("bridge-anki", "off", st && st.error ? (st.error.message || "Couldn't check AnkiWeb.") : desktopAnkiWebNote(st))
        );
      });
    }

    // Mode: auto elsewhere. Outside Claude, a bridge signed in to AnkiWeb comes first: it has Anki's real
    // schedule and no call quota, so AnkiMCP (via the VM's shim) is only the fallback.
    const bridgeFirst = typeof window !== "undefined" && !window.claude &&
      /^https?:$/i.test((window.location && window.location.protocol) || "")
      ? OSRBridgeAnki.status(OSRBridgeAnki.defaultUrl(self.app)).then((st) => {
          if (!(st && st.loggedIn)) return false;
          self.backend = "bridge-anki";
          self.bridgeAnkiStatus = st;
          self.state = "on";
          self.note = "Connected to Bridge AnkiWeb" + (st.user ? " (" + st.user + ")" : "") +
            (st.cards ? " \u00b7 " + Number(st.cards).toLocaleString() + " cards." : ".");
          self.app.changed();
          return true;
        }, () => false)
      : Promise.resolve(false);
    // then host:anki, then AnkiMCP (if in Claude), then AnkiConnect (if local browser)
    return bridgeFirst.then((viaBridge) => viaBridge || origConnect.call(self).then((ok) => {
      if (ok) {
        self.backend = "host:anki";
        return true;
      }
      if (self.mcp) {
        return OSRAnkiMCP.detect(self.mcp, s.ankiMcpServer).then(
          (found) => {
            if (found) {
              self.backend = "ankimcp";
              self.ankiMcpServer = found.server;
              self.state = "on";
              self.note = "Connected to AnkiMCP (" + found.server + ").";
              self.app.changed();
              return true;
            }
            return false;
          },
          () => false
        );
      }
      // Outside Claude (e.g., Cloud VM / local bridge / HTML file): prefer signed-in Bridge Headless AnkiWeb first, then AnkiConnect!
      if (typeof window !== "undefined" && !window.claude) {
        const base = OSRBridgeAnki.defaultUrl(self.app);
        return OSRBridgeAnki.status(base)
          .then((st) => {
            if (st && st.loggedIn) {
              self.backend = "bridge-anki";
              self.bridgeAnkiStatus = st;
              self.state = "on";
              self.note = "Connected to Bridge AnkiWeb" + (st.user ? " (" + st.user + ")" : "") +
                (st.cards ? " · " + Number(st.cards).toLocaleString() + " cards." : ".");
              self.app.changed();
              return true;
            }
            return false;
          }, () => false)
          .then((usedBridge) => {
            if (usedBridge) return true;
            return OSRAnkiConnect.check(s.ankiConnectUrl).then(
              (info) => {
                self.backend = "ankiconnect";
                self.state = "on";
                self.note = "Connected to AnkiConnect v" + info.version + " (" + info.deckCount + " decks).";
                self.app.changed();
                return true;
              },
              () => {
                self.backend = "colpkg";
                self.state = "off";
                self.note = "Sync via Cloud VM Bridge AnkiWeb, an Anki .colpkg file, or AnkiConnect (localhost:8765).";
                self.app.changed();
                return false;
              }
            );
          });
      }
      return false;
    }));
  };

  proto.run = function (opts) {
    const self = this;
    opts = opts || {};
    const mode = this.mode();

    if (mode === "ios-ankiweb") {
      this.busy = true;
      this.app.changed();
      return directSync(this.app,globalThis.OSRNative.ankiWeb,opts).finally(() => {
        this.busy = false;
        this.app.changed();
      });
    }

    // .colpkg sync needs the user to pick a file: open its dialog, but never
    // for a quiet (automatic, e.g. start-up) sync, which has nothing to do here.
    if (mode === "colpkg" && opts.quiet) return Promise.resolve(null);
    if (!opts.quiet && (mode === "colpkg" || (self.state !== "on" && self.backend === "colpkg"))) {
      if (self.app && self.app.win && self.app.win.OSRTabs && self.app.win.OSRTabs.colpkgSyncDialog) {
        self.app.win.OSRTabs.colpkgSyncDialog();
        return Promise.resolve(null);
      }
    }

    if (this.busy) return Promise.resolve(null);
    self.busy = true;
    self.app.changed();

    const finishBusy = () => {
      self.busy = false;
      self.app.changed();
    };

    // Once Anki's own notes are here, the example deck goes (as the add-on sync does).
    const dropExample = () => {
      const col = self.app.col;
      if (!col.d.notes.some((n) => n.anki && !n.example)) return false;
      let dropped = false;
      col.d.notes.filter((n) => n.example && !n.anki).forEach((n) => { col.deleteNote(n.id, true); dropped = true; });
      col.d.decks.filter((x) => x.example).forEach((x) => {
        if (!col.d.cards.some((c) => col.subtreeIds(x.id)[c.did])) col.deleteDeck(x.id); else delete x.example;
      });
      delete col.d.sample;
      if (dropped && globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
      return dropped;
    };

    const runWithBackend = () => {
      if (self.backend === "bridge-anki") {
        const progress = opts.progress || (() => {});
        const report = { droppedExample: dropExample() };
        const saved = self.app.col.d.sync;
        self._switching = !!desktopApp() && (saved.via ? saved.via !== "ankiweb" : (self.app.col.d.settings || {}).syncMethod !== "bridge-anki");
        self._readAll = false;
        // The "have Anki sync to AnkiWeb too" setting is about AnkiConnect; in the Mac and Windows
        // apps this sync is AnkiWeb itself.
        const doAnkiWeb = !!desktopApp() || opts.ankiweb !== false;
        const stepDown = doAnkiWeb && !opts.skipDown
          ? (progress("Syncing bridge with AnkiWeb…"),
             self.call("sync_down", {
               allowFullDownload: !!opts.allowFullDownload,
               media: !!opts.syncMedia,
             }))
          : Promise.resolve(null);
        return stepDown
          .then(() => self.push(progress))
          .then((pushRes) => {
            report.push = pushRes || { pushed: 0, reviews: 0, conflicts: [] };
            return self.pull(progress);
          })
          .then(() => {
            self._readAll = false;
            if (desktopApp() && saved.via !== "ankiweb") {
              saved.via = "ankiweb";
              if (globalThis.OSRStore) globalThis.OSRStore.saveAll(self.app.col);
            }
            report.droppedExample = report.droppedExample || dropExample();
            if (!doAnkiWeb) return null;
            progress("Uploading to AnkiWeb…");
            return self.call("sync", {
              allowFullUpload: !!opts.allowFullUpload,
              allowFullDownload: !!opts.allowFullDownload,
              media: !!opts.syncMedia,
            }).then((s) => {
              report.ankiweb = (s && s.status) || "Synced with AnkiWeb";
              if (s && s.notes != null) {
                self.bridgeAnkiStatus = Object.assign({}, self.bridgeAnkiStatus || {}, {
                  loggedIn: true,
                  notes: s.notes,
                  cards: s.cards,
                  lastSyncAt: s.lastSyncAt || Date.now(),
                });
              }
            });
          })
          .then(
            () => {
              self.pendCache = null;
              finishBusy();
              return report;
            },
            (err) => {
              self._readAll = false;
              self.pendCache = null;
              finishBusy();
              throw err;
            }
          );
      }
      if (self.backend === "ankiconnect") {
        return OSRAnkiConnect.pushAndSync(self.app, {
          ankiweb: opts.ankiweb != null ? !!opts.ankiweb : !!(self.app.col.d.settings && self.app.col.d.settings.ankiweb),
          pull: opts.pull !== false,
          progress: opts.progress,
        }).then(
          (sum) => {
            finishBusy();
            return {
              push: {
                pushed: sum.notesNew + sum.notesEdit + sum.cardsUpdated, reviews: sum.reviews, conflicts: sum.conflicts,
                notesNew: sum.notesNew, notesEdit: sum.notesEdit, unsent: sum.unsent, unsentNote: [sum.fieldsNote, unsentNote(sum.unsent, "AnkiConnect")].filter(Boolean).join(" \u00b7 "), pulledNotes: sum.pulledNotes || 0,
              },
              ankiweb: sum.ankiweb,
              droppedExample: dropExample(),
            };
          },
          (err) => {
            finishBusy();
            throw err;
          }
        );
      }
      if (self.backend === "ankimcp") {
        return OSRAnkiMCP.pushAndSync(self.app, self.mcp, self.ankiMcpServer || "AnkiMCP", {
          // A start-up sync only sends; reading from Anki waits for a sync you start.
          pull: !opts.quiet,
          full: !!opts.full,
          ankiweb: opts.ankiweb != null ? !!opts.ankiweb : !!(self.app.col.d.settings && self.app.col.d.settings.ankiweb),
          progress: opts.progress,
        }).then(
          (sum) => {
            finishBusy();
            return {
              push: {
                pushed: sum.pushed, reviews: 0, conflicts: [], notesNew: sum.notesNew, notesEdit: sum.notesEdit,
                unsent: sum.unsent, unsentNote: [sum.fieldsNote, unsentNote(sum.unsent, "AnkiMCP")].filter(Boolean).join(" \u00b7 "),
                pulledNotes: sum.pulledNotes || 0,
                pullNote: sum.pullNote || "",
                calls: sum.calls || 0,
              },
              ankiweb: sum.ankiweb,
              droppedExample: dropExample(),
            };
          },
          (err) => {
            finishBusy();
            throw err;
          }
        );
      }
      finishBusy();
      return origRun.call(self, opts);
    };

    if (this.state !== "on") {
      return this.connect().then(
        (ok) => {
          if (!ok) {
            finishBusy();
            // Bridge AnkiWeb, AnkiMCP or AnkiConnect chosen but not answering: say why, don't switch to the file window
            if (self.backend === "bridge-anki" || self.backend === "ankimcp" || self.backend === "ankiconnect") return Promise.reject({ message: self.note });
            if (!opts.quiet && self.app && self.app.win && self.app.win.OSRTabs && self.app.win.OSRTabs.colpkgSyncDialog) {
              self.app.win.OSRTabs.colpkgSyncDialog();
              return null;
            }
            return Promise.reject({ message: self.note });
          }
          return runWithBackend();
        },
        (err) => {
          finishBusy();
          throw err;
        }
      );
    }
    return runWithBackend();
  };

  // One sync at a time, shared: a Sync pressed while another is running (the start-up sync,
  // say) waits for that one and gets its result, instead of nothing or a second push of the
  // same changes alongside it.
  const runOne = proto.run;
  proto.run = function (opts) {
    opts = opts || {};
    if (this._running) {
      // The running sync covers this one unless this asks for more (shown progress, or the
      // AnkiWeb step): then one more sync with these options follows it.
      const cur = this._runOpts || {};
      if (opts.quiet || (!cur.quiet && (!opts.ankiweb || cur.ankiweb))) return this._running;
      if (!this._next) {
        const again = () => { this._next = null; return this.run(opts); };
        this._next = this._running.then(again, again);
      }
      return this._next;
    }
    this._runOpts = opts;
    const p = Promise.resolve()
      .then(() => runOne.call(this, opts))
      .then(
        (v) => { if (this._running === p) this._running = null; return v; },
        (e) => { if (this._running === p) this._running = null; throw e; }
      );
    this._running = p;
    return p;
  };
}

globalThis.OSRBridgeAnki = OSRBridgeAnki;
globalThis.OSRAnkiConnect = OSRAnkiConnect;
globalThis.OSRAnkiMCP = OSRAnkiMCP;
globalThis.OSRDesktopApp = desktopApp;
globalThis.OSRDesktopAnkiWebNote = desktopAnkiWebNote;
globalThis.OSRInstallSyncAdapters = installSyncAdapters;
globalThis.OSRSyncUnsentNote = unsentNote;

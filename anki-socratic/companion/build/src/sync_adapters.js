// Sync adapters for Method 1 (AnkiMCP Claude connector) and Method 2 (AnkiConnect localhost:8765)
// plus enhanced OSRSync wiring that seamlessly supports:
//   1. Anki file (.colpkg) two-way sync (OSRColpkg) — works everywhere, zero network
//   2. AnkiMCP connector (Method 1) — works inside Claude apps via window.claude.use("mcp")
//   3. AnkiConnect (Method 2) — works in local browsers via http://localhost:8765
//   4. Legacy host:anki connector (preserved for backward compatibility)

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

export const OSRAnkiConnect = {
  DEFAULT_URL: DEFAULT_ANKICONNECT_URL,
  invoke: ankiConnectInvoke,

  async check(url) {
    const ver = await ankiConnectInvoke(url, "version");
    const decks = await ankiConnectInvoke(url, "deckNames");
    return { ok: true, version: ver, deckCount: Array.isArray(decks) ? decks.length : 0 };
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
      ankiweb: "",
      droppedExample,
    };

    // 1. Ensure decks exist
    const existingDecks = await ankiConnectInvoke(url, "deckNamesAndIds");
    const deckIdByLower = Object.create(null);
    Object.keys(existingDecks || {}).forEach((name) => {
      deckIdByLower[name.toLowerCase()] = Number(existingDecks[name]);
    });

    const deckMap = {};
    for (const d of changes.decks || []) {
      const low = String(d.name || "").toLowerCase();
      let did = deckIdByLower[low];
      if (!did) {
        progress("Creating deck " + d.name + "…");
        did = Number(await ankiConnectInvoke(url, "createDeck", { deck: d.name }));
        deckIdByLower[low] = did;
        summary.decksCreated++;
      }
      deckMap[String(d.id)] = did;
    }

    // 2. Ensure models exist for new notes
    const existingModels = new Set(await ankiConnectInvoke(url, "modelNames"));
    const ensureModel = async (midKey, kind) => {
      const m =
        (midKey && S.models[midKey]) ||
        (kind && S.models[kind]) ||
        (kind && OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES[kind]) ||
        (OSRCore && OSRCore.NOTETYPES && OSRCore.NOTETYPES.basic);
      const modelName = (m && m.name) || "Basic";
      if (!existingModels.has(modelName) && m) {
        progress("Creating note type " + modelName + "…");
        await ankiConnectInvoke(url, "createModel", {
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

    // 3. Push media files
    const mediaList = collectMediaNames(changes);
    if (mediaList.length && app.mediaData) {
      progress("Sending images to Anki…");
      for (const name of mediaList) {
        const b64 = await app.mediaData(name);
        if (!b64) continue;
        await ankiConnectInvoke(url, "storeMediaFile", { filename: name, data: b64 });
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
        const deckName = (deckObj && deckObj.name) || "Default";
        if (!deckIdByLower[deckName.toLowerCase()]) {
          const did = Number(await ankiConnectInvoke(url, "createDeck", { deck: deckName }));
          deckIdByLower[deckName.toLowerCase()] = did;
          if (deckObj) deckMap[String(deckObj.id)] = did;
        }
        const { modelName, model } = await ensureModel(localNote ? localNote.mid : n.modelKey, n.kind);
        const fields = modelFieldsMap(model, n.f);
        const nid = Number(
          await ankiConnectInvoke(url, "addNote", {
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
          const createdCids = await ankiConnectInvoke(url, "findCards", { query: "nid:" + nid });
          const cInfo = createdCids && createdCids.length
            ? await ankiConnectInvoke(url, "cardsInfo", { cards: createdCids })
            : [];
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

    // 5. Push edited notes
    const editedNotes = changes.notesEdit || [];
    for (let i = 0; i < editedNotes.length; i++) {
      const ne = editedNotes[i];
      if (i % 5 === 0) progress("Updating edited notes… (" + (i + 1) + "/" + editedNotes.length + ")");
      const localNote = S.notes.find((x) => x.anki === ne.anki);
      const model = localNote && S.models[localNote.mid];
      if (!model) continue;
      const fields = modelFieldsMap(model, ne.f);
      await ankiConnectInvoke(url, "updateNoteFields", {
        note: { id: Number(ne.anki), fields },
      });
      try {
        await ankiConnectInvoke(url, "updateNoteTags", {
          note: Number(ne.anki),
          tags: ne.tags || [],
        });
      } catch {
        // Older AnkiConnect fallback: add tags if updateNoteTags isn't available
        if (ne.tags && ne.tags.length) {
          try {
            await ankiConnectInvoke(url, "addTags", { notes: [Number(ne.anki)], tags: ne.tags.join(" ") });
          } catch {}
        }
      }
      summary.notesEdit++;
    }

    // 6. Push card suspend/unsuspend & deck moves for existing Anki cards
    const toSuspend = [], toUnsuspend = [];
    for (const c of changes.cards || []) {
      if (!c.anki) continue;
      if (c.state && c.state.queue === -1) toSuspend.push(Number(c.anki));
      else if (c.state && c.state.queue >= 0) {
        const lc = col.card[c.id];
        if (lc && lc.wasSuspended) toUnsuspend.push(Number(c.anki));
      }
      summary.cardsUpdated++;
    }
    if (toSuspend.length) {
      try { await ankiConnectInvoke(url, "suspend", { cards: toSuspend }); } catch {}
    }
    if (toUnsuspend.length) {
      try { await ankiConnectInvoke(url, "unsuspend", { cards: toUnsuspend }); } catch {}
    }

    // 7. Push deletions
    if (changes.notesDelete && changes.notesDelete.length) {
      progress("Removing deleted notes…");
      await ankiConnectInvoke(url, "deleteNotes", { notes: changes.notesDelete.map(Number) });
      summary.deleted += changes.notesDelete.length;
    }

    // Apply pushed state cleanly in Socratic Review
    app.sync.applyPush(changes, notePushRes);
    S.sync.deletedNotes = [];
    S.sync.deletedDecks = [];
    S.sync.deletedCards = [];
    S.sync.deletedModels = [];
    S.sync.mediaPending = [];
    col.touch();

    // 8. Optional pull from AnkiConnect if requested
    if (opts.pull) {
      // "last" means "Anki's state is known up to here": only a pull moves it
      const pullStarted = Math.floor(Date.now() / 1e3) - 2;
      summary.pulledNotes = await this.pullNotes(app, url, progress);
      S.sync.last = pullStarted;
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
            due: ci.type === 2 ? today + Math.max(0, Number(ci.interval || 0)) : Number(ci.due || 0),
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
    const res = await mcp.callTool(serverName, toolName, args || {});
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
      throw new Error(String((payload && (payload.error || payload.text || payload.message)) || "AnkiMCP tool error (" + toolName + ")"));
    }
    return payload;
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
        if (code === "cancelled") throw err;
      }
    }
    return null;
  },

  async pushAndSync(app, mcp, serverName, opts = {}) {
    const col = app.col;
    const S = col.d;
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
        const fields = modelFieldsMap(model, n.f);

        const res = await this.call(mcp, serverName, "add_note", {
          deck: deckName,
          deck_name: deckName,
          model: modelName,
          model_name: modelName,
          fields,
          tags: n.tags || [],
        });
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
    for (let i = 0; i < editedNotes.length; i++) {
      const ne = editedNotes[i];
      if (i % 3 === 0) progress("Updating edited notes via AnkiMCP… (" + (i + 1) + "/" + editedNotes.length + ")");
      const localNote = S.notes.find((x) => x.anki === ne.anki);
      const model = localNote && S.models[localNote.mid];
      if (!model) continue;
      const fields = modelFieldsMap(model, ne.f);
      await this.call(mcp, serverName, "update_note_fields", {
        note_id: Number(ne.anki),
        noteId: Number(ne.anki),
        fields,
      });
      summary.notesEdit++;
      summary.pushed++;
    }

    app.sync.applyPush(changes, notePushRes);
    S.sync.deletedNotes = [];
    S.sync.deletedDecks = [];
    S.sync.deletedCards = [];
    S.sync.deletedModels = [];
    col.touch();

    // 3. Trigger AnkiWeb sync via AnkiMCP sync (supports async job_id polling!)
    if (triggerAnkiWeb) {
      progress("Triggering AnkiWeb sync via AnkiMCP…");
      try {
        let syncRes = await this.call(mcp, serverName, "sync", {});
        // Poll up to 10 times if AnkiMCP returns an async job_id
        for (let tries = 0; tries < 10 && syncRes && syncRes.job_id && syncRes.status !== "completed" && syncRes.status !== "done"; tries++) {
          await new Promise((r) => setTimeout(r, 1000));
          syncRes = await this.call(mcp, serverName, "sync", { job_id: syncRes.job_id });
        }
        summary.ankiweb = (syncRes && syncRes.message) || "Synced with AnkiWeb";
      } catch (err) {
        summary.ankiweb = "AnkiWeb sync didn't finish: " + ((err && err.message) || err);
      }
    }

    // No pull here, so "last" (Anki's state known up to) stays where it was
    S.sync.lastAt = Date.now();
    if (globalThis.OSRStore) globalThis.OSRStore.saveAll(col);
    return summary;
  },
};

// ---- Patch OSRSync.prototype to seamlessly support host:anki, AnkiMCP, AND AnkiConnect ----
export function installSyncAdapters() {
  const OSRSync = globalThis.OSRSync;
  if (!OSRSync || OSRSync.__adaptersInstalled) return;
  OSRSync.__adaptersInstalled = true;

  const proto = OSRSync.prototype;
  const origConnect = proto.connect;
  const origRun = proto.run;

  proto.mode = function () {
    const s = (this.app && this.app.col && this.app.col.d && this.app.col.d.settings) || {};
    return s.syncMethod || "auto";
  };

  proto.connect = function () {
    const self = this;
    const mode = this.mode();
    const s = (this.app && this.app.col && this.app.col.d && this.app.col.d.settings) || {};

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
            self.note = "AnkiMCP connector not found. Make sure Anki is open with the AnkiMCP tunnel connected and added in Claude Plugins.";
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

    // Mode: auto — try host:anki, then AnkiMCP (if in Claude), then AnkiConnect (if local browser)
    return origConnect.call(self).then((ok) => {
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
      // Outside Claude (e.g., local HTML file): probe AnkiConnect automatically!
      if (typeof window !== "undefined" && !window.claude) {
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
            self.note = "Sync with an Anki .colpkg file, or open Anki with AnkiConnect (localhost:8765).";
            self.app.changed();
            return false;
          }
        );
      }
      return false;
    });
  };

  proto.run = function (opts) {
    const self = this;
    opts = opts || {};
    const mode = this.mode();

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

    const runWithBackend = () => {
      if (self.backend === "ankiconnect") {
        return OSRAnkiConnect.pushAndSync(self.app, {
          ankiweb: opts.ankiweb !== false,
          pull: !!opts.pull,
          progress: opts.progress,
        }).then(
          (sum) => {
            finishBusy();
            return {
              push: { pushed: sum.notesNew + sum.notesEdit, reviews: 0, conflicts: [], notesNew: sum.notesNew, notesEdit: sum.notesEdit },
              ankiweb: sum.ankiweb,
              droppedExample: sum.droppedExample,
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
          ankiweb: opts.ankiweb !== false,
          progress: opts.progress,
        }).then(
          (sum) => {
            finishBusy();
            return {
              push: { pushed: sum.pushed, reviews: 0, conflicts: [], notesNew: sum.notesNew, notesEdit: sum.notesEdit },
              ankiweb: sum.ankiweb,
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
}

globalThis.OSRAnkiConnect = OSRAnkiConnect;
globalThis.OSRAnkiMCP = OSRAnkiMCP;
globalThis.OSRInstallSyncAdapters = installSyncAdapters;

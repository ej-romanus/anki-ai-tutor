// iOS direct sync. Swift owns the account, session and allowed endpoints.
// The SQLite snapshot never goes back as a full upload. Send only changed
// rows in a normal Anki transaction, aborting on concurrent remote edits.
import { strToU8, strFromU8, unzipSync, zipSync } from "fflate";

function encode(bytes) {
  let s = "";
  for (let i=0; i<bytes.length; i+=32768) s += String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(s);
}
function decode(str) {
  const raw = atob(str), bytes = new Uint8Array(raw.length);
  for (let i=0;i<raw.length;i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
export function ankiRequest(native, user) {
  return async (action, value = {}) => {
    const input = typeof value === "string" ? value : JSON.stringify(value);
    const result = await native({action,user,input});
    if (result.error) throw Error(result.error);
    if (!result.id) return JSON.parse(result.json || "null");
    const bytes = new Uint8Array(result.size);
    for (let offset=0;offset<bytes.length;) {
      const chunk = await native({action:"read",user,input:result.id+":"+offset});
      if (!chunk.part) throw Error("AnkiWeb download interrupted.");
      const part = decode(chunk.part);
      bytes.set(part,offset);
      offset += part.length;
    }
    return bytes;
  };
}
const client = {v:10,cv:"Neurogenesis,2.7,ios"};
const mediaName = name => typeof name === "string" && name && !/[/\\\0]/.test(name) && !name.startsWith(".");
export async function fetchMedia(request,name) {
  if (!mediaName(name)) return null;
  const bytes = await request("downloadFiles",{files:[name]});
  const files = unzipSync(bytes,{filter:f=>f.originalSize<=10*1024*1024 && /^(?:_meta|[0-9]+)$/.test(f.name)});
  const names = JSON.parse(strFromU8(files._meta));
  const key = Object.keys(names).find(i=>names[i]===name);
  return key && files[key] ? {data:encode(files[key])} : null;
}
async function uploadMedia(app,request,changes) {
  for (const name of changes.media) {
    if (!mediaName(name)) throw Error("An invalid media filename needs attention before syncing.");
    const content = await app.mediaData(name);
    if (!content) throw Error("A queued attachment is missing. Restore it before syncing.");
    const zip = zipSync({0:decode(content),_meta:strToU8(JSON.stringify([[name.normalize("NFC"),"0"]]))},{level:0});
    const reply = await request("uploadChanges",encode(zip));
    if (reply?.data?.[0] !== 1) throw Error("AnkiWeb did not accept the attachment. It remains queued.");
  }
}
function assertUnchanged(remote) {
  if (remote && Object.values(remote).some(list => Array.isArray(list) && list.length))
    throw Error("Another device changed this collection. Sync again to merge its changes.");
}
async function transmit(request,db,meta) {
  const info = db.selectObject("SELECT models,decks,dconf,tags FROM col");
  const entries = key => Object.values(JSON.parse(info[key] || "{}"));
  const outgoing = key => entries(key).filter(item=>item.usn===-1).map(item=>({...item,usn:meta.usn}));
  const models = outgoing("models"), decks = [outgoing("decks"),outgoing("dconf")];
  const tags = Object.entries(JSON.parse(info.tags || "{}")).filter(([,usn])=>usn===-1).map(([tag])=>tag);
  const graves = db.selectObjects("SELECT oid,type FROM graves WHERE usn=-1");
  const count = table => db.selectValue("SELECT count(*) FROM "+table);
  const rows = {
    revlog: "id,cid,usn,ease,ivl,lastIvl,factor,time,type",
    notes: "id,guid,mid,mod,usn,COALESCE(tags,''),COALESCE(flds,''),'','',COALESCE(flags,0),COALESCE(data,'')",
    cards: "id,nid,did,ord,mod,usn,type,queue,due,ivl,factor,reps,lapses,left,odue,odid,flags,COALESCE(data,'')"
  };
  const int32 = (v, min = -2147483648, max = 2147483647) => {
    const n = Math.round(Number(v) || 0);
    return n < min ? min : n > max ? max : n;
  };
  const sanitizeRow = (table, row) => {
    if (table === "cards") {
      row[3] = int32(row[3], 0, 65535);          // ord: u16
      row[4] = int32(row[4], 0);                 // mod: TimestampSecs
      row[5] = meta.usn;                         // usn
      row[8] = int32(row[8]);                    // due: i32
      row[9] = int32(row[9], 0);                 // ivl: u32
      row[10] = int32(row[10], 0, 65535);        // factor: u16
      row[11] = int32(row[11], 0);               // reps: u32
      row[12] = int32(row[12], 0);               // lapses: u32
      row[13] = int32(row[13], 0);               // left: u32
      row[14] = int32(row[14]);                  // odue: i32
      row[16] = int32(row[16], 0, 255);          // flags: u8
      row[17] = typeof row[17] === "string" ? row[17] : "";
    } else if (table === "notes") {
      row[4] = meta.usn;
      row[5] = typeof row[5] === "string" ? row[5] : "";
      row[6] = typeof row[6] === "string" ? row[6] : "";
      row[9] = int32(row[9], 0);
      row[10] = typeof row[10] === "string" ? row[10] : "";
    } else {
      row[2] = meta.usn;
      row[3] = int32(row[3], 0, 255);
      row[4] = int32(row[4]);
      row[5] = int32(row[5]);
      row[6] = int32(row[6]);
      row[7] = int32(row[7], 0);
      row[8] = int32(row[8], 0, 255);
    }
  };
  try {
    assertUnchanged(await request("start",{minUsn:meta.usn,lnewer:false}));
    for (let i=0;i<graves.length;i+=250) {
      const chunk = {cards:[],notes:[],decks:[]};
      for (const {type,oid} of graves.slice(i,i+250)) [chunk.cards,chunk.notes,chunk.decks][type].push(oid);
      await request("applyGraves",{chunk});
    }
    const remote = await request("applyChanges",{changes:{models,decks,tags}});
    assertUnchanged({models:remote.models,decks:remote.decks.flat(),tags:remote.tags});
    for (;;) {
      const chunk = await request("chunk");
      assertUnchanged(chunk);
      if (chunk.done) break;
    }
    for (const [table,columns] of Object.entries(rows)) {
      let cursor = 0;
      for (;;) {
        const batch = db.selectArrays("SELECT "+columns+" FROM "+table+" WHERE usn=-1 AND id>? ORDER BY id LIMIT 250",[cursor]);
        if (!batch.length) break;
        for (const row of batch) sanitizeRow(table, row);
        await request("applyChunk",{chunk:{[table]:batch,done:false}});
        cursor = batch[batch.length-1][0];
      }
    }
    await request("applyChunk",{chunk:{done:true}});
    const counts = [[0,0,0],count("cards"),count("notes"),count("revlog"),count("graves"),
      entries("models").length,entries("decks").length,entries("dconf").length];
    const sanity = await request("sanityCheck2",{client:counts});
    if (sanity?.status !== "ok") throw Error("AnkiWeb collection counts differed. No changes were committed.");
    const stamp = await request("finish");
    if (!Number.isSafeInteger(stamp) || stamp <= 0) throw Error("Missing confirmation from AnkiWeb. Retry sync.");
    return stamp;
  } catch (err) {
    await request("abort").catch(()=>{});
    throw err;
  }
}

export async function directSync(app, native, opts={}) {
  const {col,sync} = app, state=col.d.sync, progress=opts.progress || (()=>{});
  const {user,loggedIn}=await native({action:"status"});
  if (!loggedIn || !user) throw Error("Sign in to AnkiWeb under Settings → Sync.");
  if (state.directAccount && state.directAccount!==user)
    throw Error("This collection belongs to another AnkiWeb account. Sign back in to that account.");
  if (!state.directAccount && opts.quiet) return null;
  if (!state.directAccount && col.d.notes.some(n=>!n.example) &&
      !globalThis.confirm?.("Merge this device’s cards and reviews with "+user+" on AnkiWeb? Make a backup first if these are different collections."))
    throw Error("Sync cancelled. Your cards have not been changed.");
  const request = ankiRequest(native,user);
  progress("Checking AnkiWeb…");
  const remote = await request("meta",client);
  if (!remote?.cont) throw Error(remote?.msg || "AnkiWeb requested a client update.");
  if (Math.abs(remote.ts-Date.now()/1000)>300) throw Error("Check this device’s clock before syncing.");
  if (state.directAccount && state.directSchema!==remote.scm)
    throw Error("AnkiWeb’s collection structure changed. Back up and reconcile in Anki before continuing.");
  if (state.directAccount && state.directStamp===remote.mod && !sync.pendingCount()) return {push:{reviews:0}};
  progress("Reading your AnkiWeb collection…");
  const snapshot=await request("download");
  const handle=await globalThis.OSRColpkg.open(snapshot,{rawSync:true,sqliteWasm:opts.sqliteWasm});
  try {
    const {db}=handle, api=globalThis.OSRColpkg;
    const header=db.selectObject("SELECT mod,usn,scm,ver FROM col");
    if (header.ver!==11 || db.selectValue("PRAGMA quick_check")!=="ok")
      throw Error("This AnkiWeb collection could not be verified.");
    const meta=await request("meta",client);
    if (!meta.cont || meta.scm!==header.scm || meta.usn!==header.usn || meta.mod!==header.mod)
      throw Error("AnkiWeb changed during download. Please sync again.");
    if (!state.directAccount && col.d.notes.some(n=>n.anki && !n.example) &&
        !col.d.notes.some(n=>n.anki && db.selectValue("SELECT 1 FROM notes WHERE id=?",[n.anki])))
      throw Error("AnkiWeb has no matching linked notes. Check the account before syncing.");
    const generation=col.gen;
    const changes=sync.changes();
    if (changes.modelsDelete.length || changes.retype.length || changes.models.some(m=>m.anki))
      throw Error("Sync structural note type changes with Anki using a collection file first.");
    const pending=Object.values(changes).some(v=>Array.isArray(v)&&v.length);
    progress("Merging notes and review history…");
    // A remote deletion must never acknowledge an unsent local review.
    for (const c of changes.cards) {
      if ((c.anki && !db.selectValue("SELECT 1 FROM cards WHERE id=?",[c.anki])) ||
          (c.nid && !db.selectValue("SELECT 1 FROM notes WHERE id=?",[c.nid])))
        throw Error("A card you changed was removed in Anki. Your changes remain on this device.");
    }
    const result=await api.push(handle,col,changes,null);
    if (changes.notesNew.some(n=>!result.notes[n.id]))
      throw Error("A new note could not be mapped to Anki. Your changes remain on this device.");
    const merged=api.read(handle,{allReviews:true});
    if (result.conflicts.some(c=>c.kind==="note_edit"))
      throw Error("A note was deleted or edited on both devices. Reconcile the versions before syncing again.");
    let stamp=meta.mod;
    if (pending) {
      await uploadMedia(app,request,changes);
      if (col!==app.col || col.gen!==generation) throw Error("The local collection changed. Sync again.");
      progress("Sending changes to AnkiWeb…");
      stamp=await transmit(request,db,meta);
    }
    if (sync.beforeRemoving) await sync.beforeRemoving(api.gone(merged,col));
    if (col!==app.col || col.gen!==generation) throw Error("Local changes are still pending. Sync again.");
    const examples=col.d.notes.filter(n=>n.example&&!n.anki);
    if (merged.notes.length) {
      for (const n of examples) col.deleteNote(n.id,true);
      delete col.d.sample;
      col.reindex();
    }
    sync.applyPush(changes,result);
    const pulled=api.pullInto(merged,col);
    state.directStamp=stamp;
    state.directSchema=meta.scm;
    state.directAccount=user;
    state.last=Math.floor(stamp/1000);
    col.touch();
    sync.pendCache=null;
    if (globalThis.OSRStore) await globalThis.OSRStore.saveAll(col);
    return {droppedExample:!!(examples.length && merged.notes.length),
      push:{reviews:result.reviews,conflicts:result.conflicts,pulledNotes:pulled.notes},ankiweb:"Synced directly with AnkiWeb."};
  } finally { handle.close(); }
}

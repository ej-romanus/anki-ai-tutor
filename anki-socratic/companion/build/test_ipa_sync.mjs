// Run with ANKIWEB_HARNESS pointing at the Swift CLI built in the iOS workflow.
// No live account. The only server used by this test is on loopback.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createServer} from "node:net";
import {createInterface} from "node:readline";
import vm from "node:vm";
import {fileURLToPath,pathToFileURL} from "node:url";
import esbuild from "esbuild";

const cwd=path.dirname(fileURLToPath(import.meta.url));
const python=process.env.OSR_ANKI_PY || "python3";
const root=fs.mkdtempSync(path.join(os.tmpdir(),"ipa-sync-"));
const port=await new Promise(resolve=>{
  const probe=createServer().listen(0,"127.0.0.1",()=>{
    const p=probe.address().port; probe.close(()=>resolve(p));
  });
});
const server=spawn(python,["-m","anki.syncserver"],{env:{...process.env,SYNC_BASE:path.join(root,"server"),SYNC_HOST:"127.0.0.1",SYNC_PORT:String(port),SYNC_USER1:"tester:sync-fixture"},stdio:["ignore","ignore","inherit"]});
let harness;
try {
  const endpoint="http://127.0.0.1:"+port+"/";
  for(let n=0;n<80;n++){
    try{await fetch(endpoint);break;}catch{await new Promise(r=>setTimeout(r,100));}
  }
  const desktop=code=>execFileSync(python,["-c",`
from anki.collection import Collection
col=Collection(${JSON.stringify(path.join(root,"desktop.anki2"))})
auth=col.sync_login("tester","sync-fixture",${JSON.stringify(endpoint)})
def add(q):
    note=col.new_note(col.models.by_name("Basic"))
    note["Front"]=q
    note["Back"]="Back"
    col.add_note(note,1)
${code}
col.close()
`],{stdio:["ignore","ignore","inherit"]});
  desktop(`add("Desktop")
result=col.sync_collection(auth,False)
col.close_for_full_sync()
col.full_upload_or_download(auth=auth,server_usn=result.server_media_usn,upload=True)
col.reopen(after_full_sync=True)`);
  harness=spawn(process.env.ANKIWEB_HARNESS,[String(port)],{stdio:["pipe","pipe","inherit"]});
  const lines=createInterface({input:harness.stdout})[Symbol.asyncIterator]();
  const native=async args=>{
    if(args.action==="status")return {loggedIn:true,user:"fixture"};
    harness.stdin.write(JSON.stringify(args)+"\n");
    const line=await lines.next();
    if(line.done)throw Error("Swift transport exited");
    const result=JSON.parse(line.value);
    if(result.error)throw Error(args.action+": "+result.error);
    return result;
  };
  const file=path.join(root,"client.mjs");
  await esbuild.build({stdin:{resolveDir:cwd,contents:'import "./src/colpkg.js"; export * from "./src/ankiweb.js";'},outfile:file,bundle:true,platform:"browser",format:"esm",external:["fs","path","crypto","url","module"],logLevel:"error"});
  globalThis.window=globalThis; globalThis.OSR_MS_IDS=true; globalThis.confirm=()=>true;
  for(const src of ["core","colx","sync"])vm.runInThisContext(fs.readFileSync(path.join(cwd,"../../claude-app/js/"+src+".js"),"utf8"));
  const {directSync,fetchMedia,ankiRequest}=await import(pathToFileURL(file));
  const opts={sqliteWasm:fs.readFileSync(path.join(cwd,"node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm")),progress:console.log};
  const col=new OSRCore.Col();col.d.settings={};
  const app={col};app.sync=new OSRSync(app);
  const sync=()=>directSync(app,native,opts);
  await sync();
  assert.equal(col.d.notes[0].f[0],"Desktop");
  const card=col.d.cards[0];
  col.answer(card,3,5000);
  col.addNote("basic",["Phone","Back"],1,["ios"]);
  const before=col.d.revlog.length;
  await assert.rejects(directSync(app,async msg=>{
    if(msg.action==="finish")throw Error("simulated disconnect");
    return native(msg);
  },opts),/simulated disconnect/);
  assert(col.d.revlog.some(r=>r.local));
  await sync(); await sync();
  assert.equal(col.d.revlog.length,before);
  assert(!col.d.revlog.some(r=>r.local));
  desktop(`col.sync_collection(auth,False)
assert len(col.find_notes("tag:ios"))==1
assert col.db.scalar("select count(*) from revlog")==1
add("Second desktop change")
col.sync_collection(auth,False)`);
  await sync();
  assert.equal(col.d.notes.length,3);
  assert(col.d.notes.some(n=>n.f[0]==="Second desktop change"));
  // Two devices can grade distinct cards in the same millisecond.
  const phone=col.d.notes.find(n=>n.f[0]==="Phone");
  col.answer(col.cardsOf[phone.id][0],3,4000);
  col.d.revlog.find(r=>r.local).id=col.d.revlog.find(r=>!r.local).id;
  await assert.rejects(directSync(app,async msg=>{
    const reply=await native(msg);
    if(msg.action==="finish")throw Error("confirmation lost");
    return reply;
  },opts),/confirmation lost/);
  await sync();
  assert.equal(col.d.revlog.length,2);
  assert.equal(new Set(col.d.revlog.map(r=>r.id)).size,2);
  const note=col.d.notes.find(n=>n.f[0]==="Desktop");
  col.updateNote(note,["Phone front","Back"],["phone"]);
  desktop(`col.sync_collection(auth,False)
note=col.get_note(col.find_notes("Front:Desktop")[0])
note["Back"]="Desktop back"
note.add_tag("desktop")
col.update_note(note)
col.sync_collection(auth,False)`);
  await sync();
  const edited=col.d.notes.find(n=>n.f[0]==="Phone front");
  assert.equal(edited.f[1],"Desktop back");
  assert.deepEqual([...edited.tags].sort(),["desktop","phone"]);
  const media=Buffer.from("audio fixture").toString("base64");
  app.mediaData=async()=>media;
  col.d.sync.mediaPending=["fixture.mp3"];col.touch();
  await sync();
  assert.equal((await fetchMedia(ankiRequest(native,"fixture"),"fixture.mp3")).data,media);
  col.updateNote(edited,["Local conflict","Desktop back"]);
  desktop(`col.sync_collection(auth,False)
note=col.get_note(col.find_notes("tag:phone")[0])
assert note["Front"]=="Phone front"
note["Front"]="Remote conflict"
col.update_note(note)
col.sync_collection(auth,False)`);
  await assert.rejects(sync(),/edited on both devices/);
  assert(edited.fdirty);
  assert.equal(edited.f[0],"Local conflict");
  console.log("iOS Swift transport, two-way notes, reviews, interrupted sync retry and media passed");
} finally {
  harness?.kill(); server.kill();
  fs.rmSync(root,{recursive:true,force:true});
}

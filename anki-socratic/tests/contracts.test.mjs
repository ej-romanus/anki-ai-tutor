import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const schema = JSON.parse(read('contracts/anki-call.v1.schema.json'));
const names = text => [...text.matchAll(/"([a-z_]+)"/g)].map(m=>m[1]).sort();

test('Headless bridge definitions match the v1 call contract',()=>{
  for (const [file,pattern] of [
    ['../mac-app/HeadlessAnki.swift',/static let tools[^=]*=\s*\[([^\]]+)\]/],
    ['../win-app/HeadlessAnki.cs',/HashSet<string> Tools[^{}]+\{([^}]+)\}/],
    ['companion/dist/socratic-bridge.mjs',/HEADLESS_ANKI_TOOLS = new Set\(\[([^\]]+)\]/]
  ]) assert.deepEqual(names(read(file).match(pattern)[1]),schema.properties.tool.enum.slice().sort(),file);
  assert.deepEqual(names(read('addon/bridge.py').match(/if name in \(("pull_meta"[^)]+)\)/)[1]),schema.$defs.addonSync.enum.slice().sort());
  const native = read('../ios-app/Sources/NativeBridge.swift').split('switch op {')[1].split('default:')[0];
  const ops = [...native.matchAll(/case "([A-Za-z]+)"/g)].map(m=>m[1]).sort();
  assert.deepEqual(ops,schema.$defs.iosNativeOperation.enum.slice().sort());
});

function syncFixture(){
  const context = vm.createContext({window:{}, console});
  for(const file of ['core','colx','sync']) vm.runInContext(read('claude-app/js/'+file+'.js'),context);
  const col = new context.window.OSRCore.Col();
  return {col,sync:new context.window.OSRSync({col})};
}
test('Overlapping review pages deduplicate by card and review, including remote aliases',async()=>{
  const {sync,col} = syncFixture();
  const note = col.addNote('basic',['Question','Answer'],1);
  const card = col.cardsOf[note.id][0];
  card.anki=999;
  col.d.revlog.push({id:101,cid:card.id,ease:3});
  sync.call = async (_,args)=>({revlog:[[101,999,3],[101,222,4],[100,222,2]],next:args.offset?null:3});
  await sync.pullRevlog();
  await sync.pullRevlog();
  assert.deepEqual(Array.from(col.d.revlog,r=>[r.id,r.cid]),[[100,222],[101,222],[101,card.id]]);
});
test('An incomplete metadata response cannot delete synced notes',async()=>{
  const {sync,col} = syncFixture();
  const note = col.addNote('basic',['Q','A'],1);
  note.anki=123; delete note.dirty;
  sync.call = async ()=>({notes:[]});
  await sync.pullNotes({});
  assert.equal(col.note[note.id],note);
});
test('A new edit made in flight survives the acknowledgement of the previous edit',()=>{
  const {sync,col} = syncFixture();
  const note = col.addNote('basic',['Q','A'],1);
  note.anki=123; delete note.dirty;
  col.updateNote(note,['Q','B']); note.fdirty=1;
  const batch=sync.changes();
  assert.equal(batch.notesEdit[0].base.fields[1],'A');
  col.updateNote(note,['Q','C']);
  sync.applyPush(batch,{notes:{},decks:{}});
  assert.equal(note.fdirty,1);
  assert.equal(sync.changes().notesEdit[0].base.fields[1],'B');
});

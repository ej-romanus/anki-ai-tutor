import {test} from "node:test";
import assert from "node:assert/strict";
import {createRouter, fromHash, destination, usesShell} from "../claude-app/js/router.mjs";

test("page names and deep links agree, including legacy settings links",()=>{
  for(const name of ["browse","stats","settings","appearance","profile","exam","import","notetypes","reading","add"]){
    assert.equal(destination(name),fromHash("#"+name));
    assert(usesShell(name));
  }
  assert.equal(fromHash("#preferences"),"settings");
  assert.equal(destination("decks"),"home");
  assert.equal(destination("constructor"),null);
  assert.equal(fromHash("#review"),"home");
  assert.equal(fromHash("#pair=fixture"),null);
});

test("back navigation keeps forward history and never rewrites pairing links",()=>{
  const win=new EventTarget(), calls=[];
  win.location=new URL("https://example.invalid/app/?test=1#settings");
  const write=op=>(state,title,url)=>{calls.push([op,url]);win.location=new URL(url,win.location)};
  win.history={pushState:write("push"),replaceState:write("replace")};
  let current="home";
  const router=createRouter(win,()=>current,page=>{current=page;router.commit(page,false)});
  router.commit(router.initial(),true);
  router.commit("browse",false);
  router.commit("review",false);
  win.location.hash="#preferences";
  win.dispatchEvent(new Event("hashchange"));
  assert.equal(current,"settings");
  win.location.hash="#pair=fixture";
  router.commit("stats",false);
  assert.deepEqual(calls,[["replace","/app/?test=1#preferences"],["push","/app/?test=1#browse"]]);
  router.dispose();
  win.location.hash="#stats";
  win.dispatchEvent(new Event("hashchange"));
  assert.equal(current,"settings");
});

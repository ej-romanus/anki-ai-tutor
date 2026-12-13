const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch();
 try {
 const p=await browser.newPage({viewport:{width:1360,height:970}});
 const errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await p.route(/^https?:/,r=>r.abort());
 await p.addInitScript({path:"ios-app/CollectionTools.js"});
 await p.goto(pathToFileURL(process.cwd()+"/StudyBuild/Socratic Review.html").href);
 await p.evaluate(()=>{
  const card={id:"native-Q",front:"What does mitosis produce?",back:"Two genetically identical cells",deck:"Biology",due:0,days:0,starred:false};
  CollectionTools.open(JSON.stringify({cards:[card]}),"notetypes","Biology",{examDays:{},specs:{},weights:OSRCore.W6,newLimit:20,reviewLimit:200,retention:0.9});
 });
 await p.waitForFunction(()=>OSR.win?.OSRTabs && OSR.col.d.cards.length===1,null,{timeout:6000});
 for(const route of ['notetypes','appearance','exam','options','sources','make','details','browse','settings','home']) {
   if(route!=="notetypes") await p.evaluate(route=>CollectionTools.route(route),route);
   await p.waitForTimeout(480);
   console.log(route,await p.evaluate(()=>[OSR.page,OSR.win.document.body.innerText.replace(/\s+/g,' ').slice(0,72)]));
   if(['notetypes','appearance','exam'].includes(route)) await p.screenshot({path:"StudyBuild/Tools-"+route+".png"});
 }
 const result=await p.evaluate(()=>{
   const col=OSR.col;
   col.answer(col.d.cards[0],4,1000);
   col.addNote("basic",["Hello","World"],col.d.cards[0].did,[]);
   OSR.save();
   const prior = JSON.stringify(localStorage);
   OSRStore.flush(col);
   if (JSON.stringify(localStorage)!==prior) throw Error("Legacy storage changed");
   return JSON.parse(CollectionTools.snapshot());
 });
 assert.equal(result.cards.length,2);assert.equal(result.events.length,1);
 assert.equal(result.cards[0].id,"native-Q");
 for (const practice of [true,false]) {
   await p.reload();
   await p.evaluate(practice=>{
     const card={id:"selected",front:"Question",back:"Answer",deck:"Biology",due:0,days:0,starred:false};
     CollectionTools.open(JSON.stringify({cards:[{...card,id:"other"},card]}),"home","Biology",{queue:["selected"],practice,examDays:{},specs:{},weights:OSRCore.W6,newLimit:20,reviewLimit:200,retention:0.9});
   },practice);
   await p.waitForFunction(()=>OSR.review?.card,null,{timeout:6000});
   assert.equal(await p.evaluate(()=>OSR.review.card.id === OSR.col.d.cards[1].id),true);
   await p.evaluate(()=>OSR.showAnswer());
   await p.waitForFunction(()=>OSR.review?.state==="answer");
   await p.evaluate(()=>OSR.answer(4));
   const saved=await p.evaluate(()=>JSON.parse(CollectionTools.snapshot()));
   assert.equal(saved.events.length,practice ? 0 : 1);
   assert.equal(saved.cards.length,practice ? 0 : 1);
 }
 assert.deepEqual(errors,[]);
 console.log("Integrated tool routes and SQLite change packet passed");
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

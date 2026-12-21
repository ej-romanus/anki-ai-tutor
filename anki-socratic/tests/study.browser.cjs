// Study report, spec coverage, confidence, the final drill and making cards
// from a gap with a checked source passage.
//   node tests/study.browser.cjs "companion/dist/Socratic Review.html"
//   SHOTS=folder keeps pictures of each step
const {chromium, webkit} = require('playwright');
const {pathToFileURL} = require('node:url');
const assert = require("node:assert");
(async()=>{
 const browser=await (process.env.WEBKIT?webkit:chromium).launch();
 try {
 const page=await browser.newPage({viewport:{width:1280,height:940}});
 const errors = [];
 const shot = async name => { if (process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/'+name}); };
 page.on("pageerror",e=>{if(!/access control checks/.test(e.message))errors.push(e.message)});
 await page.route(/^https?:/,route=>route.abort());
 await page.goto(pathToFileURL(require('node:path').resolve(process.argv[2]||'companion/dist/Socratic Review.html')).href);
 await page.waitForFunction(()=>window.OSR?.col && OSR.win?.OSRTabs,null,{timeout:7000});
 await page.evaluate(()=>{
 let O=OSR,k=O.K,c=O.col=new k.Col(); c.d.settings={}; c.deck[1].name='Biology';
 for(let [q,a] of [['What does mitosis produce?','Two genetically identical cells'],['What does meiosis produce?','Four genetically distinct haploid cells'],['Where does glycolysis occur?','Cytoplasm'],['Which organelle produces ATP?','Mitochondrion'],['What is osmosis?','Net movement of water through a partially permeable membrane']]){
 let n=c.addNote('basic',[q,a],1,[]),card=c.cardsOf[n.id][0];
 if(c.d.cards.length<5)c.answer(card,4,1000);
 }
 c.d.cards[0].lapses=5;
 c.d.tutorLog=[{t:Date.now(),cid:c.d.cards[0].id,m:"Confused with meiosis",g:1}];
 c.d.revlog.forEach((r,i)=>{ r.confidence=["Sure","Sure","Guess","Unsure"][i]; if (!i) r.ease=1; });
 c.d.cards[2].s=115; c.d.cards[3].s=120;
 c.d.settings.examDates={1:new Date((k.today()+6)*86400000).toISOString().slice(0,10)};
 c.d.settings.specPoints={1:["Mitosis","Osmosis","Cell signalling"]};
 c.d.sources=[{id:"demo",did:1,name:"Cell biology",text:"Cells use receptors to detect chemical signals."}];
 O.go('stats');
 });
 const wait = fn=>page.waitForFunction(fn,null,{timeout:4500});
 await wait(()=>OSR.win.document.querySelector('.sr-study'));
 await page.waitForTimeout(500);
 console.log(await page.evaluate(()=>OSR.win.document.querySelector('.sr-study').innerText));
 await shot('Progress.png');
 await page.setViewportSize({width:390,height:844});
 await page.waitForTimeout(370);
 await shot('Compact.png');
 await page.setViewportSize({width:1280,height:940});
 await page.waitForTimeout(370);
 await page.evaluate(()=>OSR.win.document.querySelector('.sr-actions button').click());
 await page.waitForTimeout(300);
 await shot('Doctor.png');
 await page.evaluate(()=>{let d=OSR.win.document;d.querySelector("dialog").close();[...d.querySelectorAll(".sr-actions button")].find(x=>x.textContent.startsWith("Confusables")).click()});
 await wait(()=>OSR.win.document.querySelector(".sr-inner textarea"));
 await page.waitForTimeout(230);
 await shot('Contrast.png');
 await page.evaluate(()=>{OSR.win.document.querySelector("dialog").close(); OSR.customSession(1,[OSR.col.d.cards[1].id])});
 await wait(()=>OSR.win.document.querySelector("#qa .sr-confidence"));
 await page.waitForTimeout(500);
 await page.evaluate(()=>OSR.win.document.querySelector(".sr-confidence button").click());
 await shot('Recall.png');
 const res=await page.evaluate(()=>{OSR.showAnswer(); OSR.answer(2);return OSR.col.d.revlog.at(-1).confidence});
 assert.equal(res,"Sure");
 await wait(()=>OSR.win.document.querySelector('dialog[aria-label="Final drill"]'));
 const check=await page.evaluate(()=>{let before=JSON.stringify(OSR.col.d);let d=OSR.win.document;d.querySelector('.sr-inner button').click();d.querySelector('.sr-inner button').click();return JSON.stringify(OSR.col.d)===before});
 assert(check);console.log("Answered and completed schedule-neutral drill");
 await page.evaluate(()=>OSR.go("stats"));
 await wait(()=>OSR.win.document.querySelector(".sr-point.gap"));
 await page.evaluate(()=>OSR.win.document.querySelector(".sr-spec").scrollIntoView());
 await page.waitForTimeout(430);
 await shot('Coverage.png');
 await page.evaluate(()=>OSR.win.document.querySelectorAll(".sr-point.gap button").forEach(b=>{if(b.textContent==="Make cards")b.click()}));
 await wait(()=>OSR.win.document.querySelector('[data-x="go"]'));
 await page.evaluate(()=>{
 const d=OSR.win.document;OSR.ask=async()=>({cards:[{front:"How do cells detect chemical signals?",answer:"Receptors",passage:"Cells use receptors to detect chemical signals."},{front:"Fake",answer:"bad",passage:"fake"}]});
 d.querySelector('[data-x="go"]').click();
 });
 await wait(()=>OSR.win.document.querySelector('[data-x="keep"]'));
 const proof=await page.evaluate(()=>{
 const d=OSR.win.document;d.querySelector('[data-x="keep"]').click();
 const n=OSR.col.d.notes.at(-1);return [n.evidence?.id,n.f[7],OSR.col.d.notes.length];
 });
 assert.deepEqual(proof,["demo","Cell signalling",6]);
 await page.evaluate(()=>OSR.customSession(1,[OSR.col.d.cards.at(-1).id]));
 await wait(()=>OSR.win.document.querySelector("#qa .sr-confidence"));
 await page.evaluate(()=>{OSR.showAnswer();[...OSR.win.document.querySelectorAll("#qa button")].find(b=>b.textContent==="Show in notes").click()});
 await wait(()=>OSR.win.document.querySelector("mark"));
 await page.waitForTimeout(460);
 await shot('Source.png');
 console.log("Spec mapping and exact passage verified");
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(-700));process.exitCode=1})

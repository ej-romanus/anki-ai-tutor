// Run with the portable HTML path. All data is synthetic, with a stub tutor.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
(async()=>{
  const b=await chromium.launch();
  try {
    const p=await b.newPage({viewport:{width:1366,height:900},colorScheme:'dark'});
    const errors=[];
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    p.setDefaultTimeout(4500);
    await p.route(/^https?:/,r=>r.abort());
    await p.addInitScript(()=>window.OSR_NO_AUTOSYNC=true);
    await p.goto(pathToFileURL(process.argv[2]).href);
    await p.waitForFunction(()=>window.OSR?.ready);
    await p.evaluate(()=>{
      const c=new OSR.K.Col();
      c.d.settings={autoSync:false};
      for(let i=0;i<8;i++)c.addNote('basic',['Question '+i,'Answer '+i],1,['tag'+i]);
      OSR.restore(c.d);
      window.calls=[];
      OSR.ask=async q=>{calls.push(q);return {answer:'Test response [1]'}};
    });
    await p.waitForFunction(()=>OSR.mounts>=2);
    await p.evaluate(()=>OSR.go('exam'));
    await p.getByText('Tutor sandbox',{exact:true}).first().click();
    async function send(q){
      await p.fill('.space-talk textarea',q);
      await p.click('.space-talk form button');
      await p.waitForSelector('.space-answer');
      return p.evaluate(()=>calls.at(-1));
    }
    assert.match(await send("Explain entropy"),/Evidence \[\]/);
    await p.click('[data-import] summary');
    await p.fill('[data-text]','private unselected source');
    await p.click('[data-paste]');
    await p.uncheck('[data-source="0"]');
    await p.fill('[data-text]','A cell has a membrane. '.repeat(5000)+' Zephyrin is the rare marker.');
    await p.click('[data-paste]');
    const q=await send("What is Zephyrin?");
    assert.ok(q.includes("rare marker") && !q.includes("private unselected") && q.length<8000);
    await p.selectOption('[data-scope]','filter');
    await p.fill('[data-query]','tag:tag3');
    await p.waitForTimeout(350);
    const follow=await send("What does the card say?");
    assert.ok(follow.includes("Answer 3")&&!follow.includes("Answer 4"));
    const pdf=await p.pdf();
    await p.setInputFiles('[data-files]',{name:"lesson.pdf",mimeType:"application/pdf",buffer:pdf});
    await p.waitForTimeout(1000);
    console.log(await p.textContent("[data-status]"));
    await p.waitForFunction(()=>OSR.col.d.sources.some(s=>s.name==='lesson.pdf'&&s.text.includes('Tutor')));
    await p.evaluate(()=>OSR.go("browse"));
    await p.locator('.osr-cards tr[data-id] input').nth(1).check();
    await p.click('[data-b=tutor]');
    const pick=await send("Quiz me");
    assert.ok(pick.includes('Answer 1')&&!pick.includes('Answer 3')&&!pick.includes('Zephyrin'));
    assert.equal(await p.evaluate(()=>OSR.col.d.revlog.length),0);
    if(process.env.SHOTS){
      await p.screenshot({path:process.env.SHOTS+'/sandbox.png'});
      await p.setViewportSize({width:390,height:844});
      await p.screenshot({path:process.env.SHOTS+'/sandbox-phone.png'});
    }
    if(process.env.FIXTURE){
      const data=fs.readFileSync(process.env.FIXTURE).toString('base64');
      await p.evaluate(async x=>{const h=await OSRColpkg.open(Uint8Array.from(atob(x),c=>c.charCodeAt(0)));h.db.close()},data);
    }
    await p.reload();
    await p.waitForFunction(()=>window.OSR?.ready);
    assert.equal(await p.evaluate(()=>OSR.col.d.sources.length),3);
    await p.evaluate(()=>OSR.study(1));
    await p.waitForFunction(()=>OSR.review?.card);
    await p.evaluate(()=>OSRStore.flush(OSR.col));
    const ids=await p.evaluate(()=>{
      for(let i=0;i<2;i++){OSR.showAnswer();OSR.answer(3);}
      return OSR.col.d.revlog.map(r=>r.cid);
    });
    assert.equal(ids.length,2);
    await p.waitForFunction(()=>!OSRStore.pending());
    await p.reload();
    await p.waitForFunction(()=>window.OSR?.ready);
    assert.deepEqual(await p.evaluate(()=>OSR.col.d.revlog.map(r=>r.cid)),ids);
    console.log("Passed consecutive-grade persistence");
    assert.deepEqual(errors,[]);
    console.log('Passed general chat, source exclusion, long document retrieval, PDF, filtered cards, Browse selection and reload.');
  } finally {await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

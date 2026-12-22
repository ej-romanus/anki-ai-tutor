const {chromium,webkit} = require("playwright");
const {pathToFileURL} = require("node:url");
const assert = require("node:assert/strict");
(async()=>{
  const browser=await (process.env.WEBKIT ? webkit : chromium).launch();
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(7000);
    page.on("pageerror",err=>console.error(err));
    await page.route(/^https?:/,r=>r.abort());
    await page.addInitScript(()=>{
      window.OSR_NO_AUTOSYNC=true;
      let loggedIn=false;
      window.calls=[];
      window.webkit={messageHandlers:{socratesNative:{postMessage(msg){
        if(msg.op==="installShortcut") { window.installRequest=msg; return {}; }
        if(msg.op==="keys") return {providers:{}};
        if(msg.op==="http") throw new Error("Unexpected API request");
        if(msg.op==="openGemini") { window.openedPrompt=msg.prompt; return {}; }
        if(msg.op==="shortcut") {
          if(window.failShortcut) return {error:"No text returned"};
          window.lastProvider=msg.provider;
          return {text:msg.prompt.includes("only the word READY")?"READY":'{"message":"Shortcut reply"}'};
        }
        if(msg.op!=="ankiweb")return {};
        calls.push(msg.action);
        if(msg.action==="login")loggedIn=true;
        if(msg.action==="logout")loggedIn=false;
        if(msg.action==="meta")return {error:"Test connection interrupted"};
        return {loggedIn,user:loggedIn?"fixture@example.invalid":""};
      }}}};
    });
    await page.goto(pathToFileURL(process.argv[2]).href);
    await page.waitForFunction(()=>window.OSR?.col && OSR.win?.OSRTabs);
    await page.evaluate(()=>OSR.go("settings",{onigiriPage:"sync"}));
    const account=page.locator("[data-direct-account]"), sync=page.locator("[data-direct-now]");
    await account.waitFor();
    assert.equal(await page.evaluate(()=>OSR.sync.mode()),"ios-ankiweb");
    assert(await sync.isDisabled());
    assert.equal(await page.locator('[data-x="syncMethod"] option[value="ankimcp"]').count(),1,"the iPad app keeps AnkiMCP");
    assert(await page.locator('[data-x="syncnow"]').isHidden());
    assert(await page.locator('[data-x="ankiweb"]').isHidden());
    assert((await sync.boundingBox()).height>=44);
    await account.click();
    await page.getByText("Signed in as fixture@example.invalid").waitFor();
    await sync.click();
    await page.getByText("Test connection interrupted",{exact:true}).first().waitFor();
    await account.click();
    await page.locator('[data-direct-account][data-action=login]').waitFor();
    assert(await sync.isDisabled());
    assert.deepEqual(await page.evaluate(()=>calls.filter(x=>x!=="status")),["login","meta","logout"]);
    console.log("Native iPhone settings, login, sync error recovery and logout passed");
    await page.evaluate(()=>OSR.go("settings",{onigiriPage:"ai_tutor"}));
    await page.locator('[data-prov="chatgpt"]').first().click();
    await page.evaluate(()=>window.failShortcut=true);
    await page.locator("[data-ios-test]").click();
    await page.getByText("No text returned").waitFor();
    await page.evaluate(()=>window.failShortcut=false);
    for (const provider of ["chatgpt","claude","gemini"]) {
      if(provider!=="chatgpt") await page.locator('[data-x="editSetup"]').click();
      await page.locator('[data-ios-provider="'+provider+'"]').click();
      await page.locator("[data-ios-install]").click();
      assert.deepEqual(await page.evaluate(()=>window.installRequest),{op:"installShortcut",provider,save:false});
      await page.locator("[data-ios-save]").click();
      assert.equal(await page.evaluate(()=>window.installRequest.save),true);
      await page.locator("[data-ios-test]").click();
      await page.waitForFunction(id=>OSR.settings().aiIOSRoutes?.[id]==="shortcut",provider);
      await page.locator("[data-ios-test]").waitFor({state:"detached"});
      assert.equal(await page.evaluate(async()=>(await OSR.ask("Explain","quick")).message),"Shortcut reply");
      assert.equal(await page.evaluate(()=>window.lastProvider),provider);
    }
    await page.locator('[data-x="editSetup"]').click();
    await page.locator("[data-ios-manual]").click();
    await page.evaluate(()=>{window.answer=OSR.ask("Question for Gemini","quick");});
    await page.getByText("1. Copy & open Gemini").click();
    assert.equal(await page.evaluate(()=>window.openedPrompt),"Question for Gemini");
    await page.locator('[data-x="reply"]').fill('{"message":"Pasted reply"}');
    await page.locator('[data-x="submit"]').click();
    assert.equal(await page.evaluate(async()=>(await window.answer).message),"Pasted reply");
    console.log("iOS Shortcut setup, failure, routing and manual Gemini passed");
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

'use strict';
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright-core');
async function test(browserType){
 const browser=await browserType.launch();
 try{
  for(const android of [true,false]){
   const page=await browser.newPage({viewport:{width:320,height:700}});
   page.setDefaultTimeout(5000);
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const profile={tier:'premium',lang:'uk',device:android?'Android':'Linux',variant:android?'small':'base',
    installed:false,allowed:true,reason:'ok',bytes:143914407,ramMB:12000,freeMB:4000,diskMB:6000};
   const calls=[];
   await page.route('http://127.0.0.1:18789/**',r=>{
    if(r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="uk"><style>*{box-sizing:border-box}</style><div><label><input id="keyword" type="checkbox"><span></span></label><p></p></div>'});
    calls.push(r.request().url());return r.fulfill({json:profile});
   });
   await page.goto('http://127.0.0.1:18789/');
   for(const path of ['web/voice-setup.js','web/wake.js'])await page.addScriptTag({path});
   await page.evaluate(({android,profile})=>{
    window.apexAndroid=android;window.profile=profile;window.calls=[];
    const keyword=document.getElementById('keyword');
    window.dev=PilotWake.create(()=>{},()=>false,()=>{});
    keyword.onchange=()=>keyword.checked?dev.request('uk'):dev.stop();
    if(android){
     const c=new MessageChannel();
     c.port2.onmessage=e=>{
      const m=JSON.parse(e.data);calls.push(m);
      if(m.op==='profile')c.port2.postMessage(JSON.stringify({...window.profile,sessionId:m.sessionId,state:'profile'}));
     };
     window.postMessage('apex-vosk',location.origin,[c.port1]);
    }
   },{android,profile});
   if(android)await page.waitForFunction(()=>PilotWake.isNative());
   await page.click('#asrCheck');
   await page.waitForSelector('#asrInstall',{state:'visible'});
   const label=await page.textContent('#asrProfile');
   assert.match(label,android?/Vosk UK Small/:/Vosk UK Nano/);
   assert.match(label,/138/);
   assert.equal(await page.evaluate(()=>dev.active()),false);
   if(android){
    assert.deepEqual(await page.evaluate(()=>calls.map(m=>m.op)),['profile']);
    await page.click('#asrInstall');
    await page.waitForFunction(()=>calls.some(m=>m.op==='start'&&m.variant==='small'));
    await page.click('#keyword');
    await page.evaluate(()=>Object.assign(profile,{allowed:false,reason:'wifi'}));
    await page.click('#keyword');
    await page.waitForFunction(()=>document.getElementById('asrProfile').textContent.includes('Wi-Fi'));
    assert.equal(await page.isVisible('#asrInstall'),false);
    await page.evaluate(()=>Object.assign(profile,{allowed:true,installed:true,bytes:0,reason:'ok'}));
    await page.click('#keyword');
    await page.waitForFunction(()=>calls.filter(m=>m.op==='start').length===2);
   }else assert.deepEqual(calls,['http://127.0.0.1:18789/api/v1/voice-profile?lang=uk']);
   assert.deepEqual(errors,[]);
   await page.close();
  }
  console.log(browserType.name(),'profile, consent, metered denial and reuse OK');
 }finally{await browser.close()}
}
(async()=>{for(const b of [chromium,webkit])await test(b)})().catch(e=>{console.error(e);process.exitCode=1});

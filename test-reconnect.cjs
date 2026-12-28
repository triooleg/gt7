'use strict';
const assert=require('node:assert/strict');

// Simulated network failures, no real pairing session or voice channel.
async function run(engine){
 const {setupPortrait}=require('./test-portrait.cjs');
 const browser=await engine.launch();
 const errors=[];
 try{
  async function fixture(status,paired=true){
   const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
   page.setDefaultTimeout(5000);
   page.on('pageerror',e=>errors.push(e.message));
   await setupPortrait(page,paired);
   let calls=0;
   await page.route('http://localhost/api/v1/status',route=>{
    if(++calls===1&&status!==200)return route.fulfill({status,json:{}});
    return route.fallback();
   });
   await page.route('http://localhost/api/v1/discord',r=>r.fulfill({json:{enabled:false,online:true,status:'off',settings:{}}}));
   await page.goto('http://localhost/');
   if(status!==200)await page.waitForFunction(()=>$('link').textContent!=='Подключение…');
   return {page,calls:()=>calls};
  }
  const online=page=>page.evaluate(()=>window.dispatchEvent(new Event('online')));
  const connected=page=>page.waitForFunction(()=>!$('live').hidden&&sockets.length===1&&ws.readyState===1);
  async function startup(signal){
   const {page,calls}=await fixture(503);
   if(signal)await online(page);
   await connected(page);
   assert.equal(calls(),2);
   if(!signal){
    // A normal socket close still reconnects independently of the startup retry.
    await page.evaluate(()=>ws.close());
    await page.waitForFunction(()=>sockets.length===2&&ws.readyState===1);
   }else{
    // Leave the transport OPEN, without telemetry or pong. It must be replaced.
    await page.waitForTimeout(2500);
    assert.equal(await page.evaluate(()=>sockets.length),1);
    await page.waitForFunction(()=>sockets.length===2&&ws.readyState===1,null,{timeout:9000});
    assert.equal(await page.evaluate(()=>sockets[0].readyState),3);
   }
   await page.close();
  }
  async function authorization(code){
   const {page,calls}=await fixture(code,false);
   await online(page);
   await page.waitForTimeout(1700);
   assert.equal(calls(),1);
   assert.equal(await page.evaluate(()=>sockets.length),0);
   if(code===401){
    await page.fill('#pin','000000');
    await page.click('#pair form button');
    await connected(page);
    await page.reload();
    await connected(page);
    assert.equal(calls(),3);
   }
   await page.close();
  }
  async function preferences(){
   const {page}=await fixture(200);
   await connected(page);
   const data=await page.evaluate(async()=>{
    for(const k of ['hc80.radioEffect','hc80.radioBeep','hc80.backgroundVoice'])localStorage.setItem(k,'off');
    localStorage.setItem('unrelated','never-export');
    const change=(id,value)=>{
     $(id).value=value;
     $(id).dispatchEvent(new Event('change',{bubbles:true}));
    };
    change('layout29','engineer');change('uiLanguage','uk');change('frequency29','120');
    let url;
    HTMLAnchorElement.prototype.click=function(){url=this.href};
    $('exportPrefs').click();
    return (await fetch(url)).json();
   });
   assert.equal(data.items['hc80.cockpit.v1.active'],'engineer');
   assert.equal(data.items['hc80.radioEffect'],'off');
   assert.equal(data.items['hc80.radioBeep'],'off');
   assert.equal(data.items['hc80.backgroundVoice'],'off');
   assert.ok(!Object.hasOwn(data.items,'unrelated'));
   async function restore(json){
    await page.evaluate(()=>{window.confirm=()=>true});
    await Promise.all([page.waitForNavigation(),page.setInputFiles('#importPrefs',{
     name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(json))
    })]);
    await connected(page);
   }
   await page.evaluate(()=>{
    $('layout29').value='training';$('layout29').dispatchEvent(new Event('change'));
    localStorage.clear();
   });
   await restore(data);
   assert.deepEqual(await page.evaluate(()=>[document.documentElement.lang,$('layout29').value,$('frequency29').value,
    $('radioEffect').checked,$('radioBeep').checked,$('backgroundVoice').checked]),
    ['uk','engineer','120',false,false,false]);
   await restore({format:'homecat-1',items:{uiLanguage:'ru',volume:'0.3',important:'true'}});
   assert.deepEqual(await page.evaluate(()=>[document.documentElement.lang,$('volume').value,$('important').checked]),
    ['ru','0.3',true]);
   await page.close();
  }
  await Promise.all([startup(true),startup(false),authorization(401),authorization(403),preferences()]);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'startup retry, pairing, reload and silent socket recovery PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser')){
 const {chromium,webkit}=require('playwright-core');
 (async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});
}

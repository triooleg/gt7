const {chromium,webkit}=require('playwright-core');
const {setupPortrait}=require('./test-portrait.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=Array.from({length:90},(_,i)=>[Math.sin(i/14),Math.cos(i/14)]);
const example={sid:'s',car:3659,trackId:'SUGO',path,laps:[1,2].map(lap=>({
 id:'lap'+lap,lap,ms:107376+lap,ref_ms:107376,rows:[{n:1,ms:4000,ref_ms:3900,loss_ms:100,
 path:path.slice(5,20),actual:{entry_kmh:108},ref:{entry_kmh:103},side:'right'}]}))};
async function check(engine,recording){
 const browser=await engine.launch();
 try{
 const p=await browser.newPage({viewport:{width:360,height:740}});
 p.setDefaultTimeout(4000);
 const errors=[];
 p.on('pageerror',e=>{console.log(e);errors.push(e)});
 p.on('console',m=>{if(m.text().includes('Apex Radio UI')){errors.push(m.text());console.log(m.text())}});
 await setupPortrait(p,true,true);
 const {data,frames}=recording?JSON.parse(fs.readFileSync(recording)):{data:example};
 await p.route('**/sessions/*/dashboard*',r=>r.fulfill({json:data}));
 await p.addInitScript(()=>localStorage.setItem('hc80.apex6.mode','classic'));
 if(!recording&&engine===chromium)await p.setViewportSize({width:1280,height:800});
 await p.goto('http://localhost/?race=0&panel=classic');
 const ui=p.locator('#apex6'),btn=k=>ui.locator('[data-action="'+k+'"]');
 await ui.waitFor();
 await p.keyboard.press('Escape');
 if(!await ui.isVisible()||await p.locator('#layoutV6,#panelClassic,#panelMode31,#auto31,#apex6 [data-action=exit]').count())throw Error('Legacy UI accessible');
 await p.evaluate(f=>{
  window.tick=f=>sockets.at(-1).onmessage({data:JSON.stringify({state:'running',source:'live',hz:60,age:0,stats:{},f})});
  window.pump=setInterval(()=>tick(f),60);
 },frames?JSON.parse(frames[0]):{car:3659,sid:'s',lid:'l',lap:3,total:5,t:31,speed:182,gear:5,rpm:5000,gas:90,brake:0,tyres:[70,80,89,79],fuel:20,capacity:50,pos:[0,0,0]});
 await btn('page2').click();
 await btn('lap1').waitFor();
 if(frames){
  await p.evaluate(()=>clearInterval(pump));
  for(let i=0;i<frames.length;i+=60)await p.evaluate(batch=>{for(const f of batch)tick(JSON.parse(f))},frames.slice(i,i+60));
  console.log('replayed',frames.length);
 }
 await btn('lap1').click();
 await ui.locator('.matrix').first().waitFor();
 if(recording)await p.screenshot({path:'runtime/report315.png'});
 await btn('return').first().click();
 for(const [lang,title] of [['uk','Темп'],['en','Pace'],['ru','Темп']]){
  await p.evaluate(l=>{const el=document.querySelector('#uiLanguage');el.value=l;el.dispatchEvent(new Event('change',{bubbles:true}))},lang);
  assert.equal((await btn('page2').textContent()).trim(),title);
  for(const tab of [0,1,3,2]){
   await btn('page'+tab).click();
   assert(await ui.locator('#scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   if(recording&&lang==='uk')await p.screenshot({path:'runtime/tab315'+tab+'.png'});
  }
 }
 await btn('quick').click();
 await btn('dismiss').click();
 await btn('settings').first().click();
 await p.locator('#raceSettings.remoteMobile[open]').waitFor();
 await p.locator('.remoteMobile .remoteItems button').first().waitFor();
 assert.deepEqual(errors,[]);
 console.log(engine.name(),'v6 OK');
 }finally{await browser.close()}
}
(async()=>{if(process.argv[2])await check(chromium,process.argv[2]);else for(const e of [chromium,webkit])await check(e)})().catch(e=>{console.error(e);process.exitCode=1});

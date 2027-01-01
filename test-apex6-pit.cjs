'use strict';
const {chromium,webkit}=require('playwright-core');
const {setupPortrait}=require('./test-portrait.cjs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
for(const engine of [chromium,webkit])test(engine.name()+' automatic pit visit and manual override',async()=>{
 const browser=await engine.launch();
 try{
  const p=await browser.newPage({viewport:{width:360,height:656}});
  p.setDefaultTimeout(3500);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.text().includes('Apex Radio UI'))errors.push(m.text())});
  await setupPortrait(p,true);
  await p.goto('http://localhost/');
  const ui=p.locator('#apex6'),btn=k=>ui.locator('[data-action="'+k+'"]');
  await btn('page1').click();
  await p.evaluate(()=>{
   let seq=0;
   window.opts={sid:'s',active:true,id:'A'};
   const send=()=>{
    const {source='live',age=0,litres=false,...over}=window.opts;
    const pitStop={lap:4,entryLevel:10,level:30,added:20,capacity:50,elapsedMs:12800,stopMs:5000,
     tyres:'likely',rangeLaps:5.5,paceMs:93212,paceLossMs:220,...over};
    const f={car:3659,sid:'s',lid:'l',lap:4,total:8,seq:++seq,t:31,speed:0,gear:1,gas:0,brake:0,
     tyres:[70,80,89,79],fuel:30,capacity:50,pos:[0,0,0],pitActive:pitStop.active};
    sockets.at(-1).onmessage({data:JSON.stringify({state:'running',source,hz:60,age,stats:{},f,pitStop,litres})});
   };
   window.opts.sid='foreign';
   setInterval(send,40);
  });
  const push=async changes=>{
   await p.evaluate(changes=>Object.assign(window.opts,changes),changes);
   await p.waitForTimeout(210);
  };
  const selected=async i=>assert(await btn('page'+i).evaluate(b=>b.classList.contains('selected')));
  await push({});await selected(1);
  await push({sid:'s',age:300});await selected(1);
  await btn('quick').click();
  await push({age:0});await selected(1);
  await btn('dismiss').click();
  await ui.locator('#pitLive').waitFor();
  await selected(3);
  assert.equal(await p.evaluate(()=>localStorage.getItem('hc80.apex6.page')),'1');
  for(const [lang,title] of [['ru','Пит-стоп'],['uk','Піт-стоп'],['en','Pit stop']]){
   await p.evaluate(l=>{const el=document.querySelector('#uiLanguage');el.value=l;el.dispatchEvent(new Event('change',{bubbles:true}))},lang);
   await ui.locator('#pitLive').waitFor();
   assert.equal(await ui.locator('#pitLive h2').textContent(),title);
   assert(await ui.locator('#scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  }
  for(const [id,expected] of Object.entries({Tank:'20.0% → 60.0%',Fill:'40.0%',Range:'≈ 5.5',
    Tyres:'Likely',Elapsed:'≈ 12.8 s',Still:'≈ 5.0 s',Pace:'1:33.212',Trend:'+0.220 s'}))
    assert.equal(await ui.locator('#pit'+id).textContent(),expected);
  await push({litres:true,rangeLaps:null,tyres:'unknown',paceMs:null,added:null});
  assert.equal(await ui.locator('#pitTank').textContent(),'10.0 L → 30.0 L');
  for(const k of ['Fill','Range','Tyres','Pace'])assert.equal(await ui.locator('#pit'+k).textContent(),'—');
  await push({active:false,done:true});await selected(1);
  await push({id:'B',active:true,done:false});await selected(3);
  await btn('pitReturn').click();await push({});await selected(1);
  await push({id:'C'});await selected(3);
  await btn('page2').click();await push({});await selected(2);
  await push({active:false,done:true});await selected(2);
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});

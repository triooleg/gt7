const {chromium,webkit}=require('playwright-core');
const {setupPortrait}=require('./test-portrait.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=Array.from({length:90},(_,i)=>[Math.sin(i/14),Math.cos(i/14)]);
const example={sid:'s',car:3659,trackId:'SUGO',path,laps:[1,2].map(lap=>({
 id:'lap'+lap,lap,ms:107376+lap,ref_ms:107376,rows:[{n:1,ms:4000,ref_ms:3900,loss_ms:100,
 path:path.slice(5,20),actual:{entry_kmh:108},ref:{entry_kmh:103},side:'right'}]}))};
async function zoneChecks(p,ui){
 const counts=await p.evaluate(path=>{
  const root=raceView.host.shadowRoot.querySelector('#apex6').shadowRoot;
  const g={car:3659,path:path.map(([x,z],i)=>[x,0,z,i]),zones:[{n:1,start:2,end:9},{n:2,start:33,end:45}]};
  const draw=(locked,lid,car=g.car,sid='neutral')=>{
   const f={car,lid,sid,lap:1,pos:[0,0,0],tyres:[]};
   if(f.finished)tick(f);
   raceView.apex6.frame({f,source:'live',state:'running'},{f,ok:true,locked},g,false);
   return root.querySelectorAll('#course polyline.zone[stroke-dasharray]').length;
  };
  return [draw(false,'a'),draw(true,'b'),draw(false,'c'),draw(true,'d',123),draw(false,'e',3659,'new')];
 },path);
 assert.deepEqual(counts,[0,2,2,0,0]);
}
async function finishChecks(p,ui,btn){
 let finished=false,afterFinish=0;
 let release;
 const lastFlush=new Promise(resolve=>release=resolve);
 const laps=[155873,138814,142052,140503].map((ms,i)=>({
  id:'finish'+i,lap:i+1,ms,reason:['partial','candidate','gap','candidate'][i],rows:[]
 }));
 await p.route('**/sessions/mount/dashboard*',async r=>{
  if(finished&&afterFinish===2){
   await lastFlush;
   laps[2].ms=142053;
   laps[3].rows=example.laps[0].rows;
  }
  if(finished)afterFinish++;
  return r.fulfill({json:{sid:'mount',car:3256,best_ms:138814,path,
   laps:afterFinish<2?laps.slice(0,3):laps}});
 });
 await p.evaluate(()=>{
  clearInterval(pump);
  window.mountFrame=extra=>raceView.frame({
    f:{...sampleFrame,car:3256,lap:4,total:4,...extra},source:'live',state:'running',
    hz:60,age:0,remoteRefMs:138814,stats:{}
  },null,null,false);
  mountFrame({sid:'mount',lid:'finish3'});
 });
 await btn('lap2').waitFor();
 assert.match(await btn('lap0').textContent(),/Неполный/);
 assert.match(await btn('lap1').textContent(),/Лучший/);
 assert.match(await btn('lap2').textContent(),/Разрыв/);
 assert.equal(await ui.locator('#ref').textContent(),'2:18.814');
 for(const [t,gameMs,expected] of [[32,42116,'0:42.116'],[32.2,null,'0:42.316']]){
  await p.waitForFunction(({t,gameMs,expected})=>{
   mountFrame({sid:'mount',lid:'finish3',t,gameMs});
   return raceView.host.shadowRoot.querySelector('#apex6').shadowRoot.querySelector('#now').textContent===expected;
  },{t,gameMs,expected},{polling:50,timeout:3000});
  assert.equal(await ui.locator('#now').textContent(),expected);
 }
 // Live polling before the finish depends on machine load and cannot flush the final lap.
 finished=true;
 await p.evaluate(()=>mountFrame({sid:null,lid:null,lap:5,finished:true,finishSid:'mount',
  finishLid:'finish3',finishLap:4,finishMs:140503}));
 // Database flush is later than the last frame. No extra frame or click.
 await btn('lap3').waitFor({timeout:3500});
 assert.match(await btn('lap3').textContent(),/2:20.503/);
 assert.match(await btn('lap3').textContent(),/1[.,]689/);
 assert.equal(afterFinish,2);
 await p.route('**/sessions/mount/pilot?review=finish3',r=>r.fulfill({json:{
  id:'finish3',retrospective:true,rows:[
   {...example.laps[0].rows[0],loss_ms:null},
   {...example.laps[0].rows[0],n:4,loss_ms:111,actual:{gas_m:1971},ref:{gas_m:null}}
  ],ref_lap:2,ref_ms:138814}}));
 await btn('lap3').click();
 await ui.getByText(/Сравнение после заезда/).waitFor();
 assert.match(await ui.locator('#zoneCard h2').textContent(),/Зона 4/);
 assert.doesNotMatch(await ui.locator('#zoneCard p').first().textContent(),/1971/);
 // The final background refresh must not replace the control under a pressed finger.
 const back=btn('return').first();
 const response=p.waitForResponse(r=>r.url().includes('/sessions/mount/dashboard'));
 await back.hover();
 await p.mouse.down();
 release();
 await (await response).finished();
 assert.equal(afterFinish,3);
 await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 await p.mouse.up();
 await ui.getByText('2:22.053',{exact:true}).waitFor();
 await btn('lap3').click();
 await btn('prev').click();
 await ui.locator('.head h2').filter({hasText:/Круг 3/i}).waitFor();
 await btn('next').click();
 await ui.locator('.head h2').filter({hasText:/Круг 4/i}).waitFor();
 await back.click();
 await p.route('**/sessions/mount/pilot?review=finish0',r=>r.fulfill({json:{
  id:'finish0',trace:path,brakingZones:[{n:1,path:path.slice(4,18),braking:171,minimum:92}]
 }}));
 await btn('lap0').click();
 await ui.getByText(/171 → 92/).waitFor();
 assert.equal(await ui.locator('#review polyline.zone[stroke-dasharray]').count(),1);
 assert.equal(await ui.locator('#review .legend').count(),0);
 await btn('return').first().click();
}
async function tyreChecks(p,ui,btn){
 const allUnknown=['','','',''];
 const frame=async(tyreWearPct,age=0)=>p.evaluate(({tyreWearPct,age})=>{
  clearInterval(pump);
  const f={...sampleFrame,sid:'tyre-test',c:{category:'GR3',surface:'TCGS',left:.05,right:.04,lat:10,longitudinal:-2},tech:{review:{events:{abs:[.35,120]}}},tyres:[64,70,95,105],tyreWearPct};
  window.pump=setInterval(()=>tick(f,age),60);
  tick(f,age);
 },{tyreWearPct,age});
 const check=async(values,heat=['cold','ok','ok','hot'])=>{
  await ui.locator('#tyre3 .wearFill').waitFor({state:'attached'});
  await p.waitForFunction(({values,heat})=>{
   const root=raceView.host.shadowRoot.querySelector('#apex6').shadowRoot;
   return values.every((w,i)=>{
    const n=root.getElementById('tyre'+i);
    return n?.dataset.wear===String(w)&&n.dataset.heat===heat[i];
   });
  },{values,heat});
  const gauges=await ui.evaluate(host=>{
   const root=host.shadowRoot;
   return Array.from({length:4},(_,i)=>{
    const n=root.getElementById('tyre'+i);
    const rect=n.getBoundingClientRect();
    const fill=n.querySelector('.wearFill'),rubber=fill.parentElement;
    return {height:fill.style.height,level:fill.getBoundingClientRect().height/rubber.clientHeight,
     heat:getComputedStyle(rubber).borderTopColor,wear:getComputedStyle(fill).backgroundColor,
     label:root.getElementById('wear'+i).textContent,
     visible:rect.height>0&&rect.width>0&&rect.left>=0&&rect.right<=innerWidth};
   });
  });
  for(const [i,g] of gauges.entries()){
   assert(g.visible);
   assert.equal(g.height,(values[i]||0)+'%');
   assert(Math.abs(g.level-(values[i]||0)/100)<.01);
   assert.match(g.label,values[i]===''?/—/:/%/);
  }
  assert.equal(new Set(gauges.map(g=>g.heat)).size,new Set(heat).size);
  if(values.every(Number.isFinite))
   assert.equal(new Set(gauges.map(g=>g.wear)).size,new Set(values.map(w=>w>=75?2:w>=50?1:0)).size);
  assert(await ui.locator('#scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 };
 for(const [tab,width,height] of [[1,320,640],[3,390,844],[1,844,390]]){
  await p.setViewportSize({width,height});
  await btn('page'+tab).click();
  await frame([0,22.5,75,100]);
  await check([0,22.5,75,100]);
  assert.equal(await ui.locator('.road340:visible').count(),4);
  if(tab===1)assert.match(await ui.locator('#techValues').textContent(),/GR3 · TCGS/);
  await frame([null,55,-1,101]);
  await check(['',55,'','']);
  await frame([5,10]);
  await check(allUnknown);
  await frame([25,50,74,75]);
  await check([25,50,74,75]);
  await frame(undefined);
  await check(allUnknown);
  await frame([10,20,30,40]);
  await check([10,20,30,40]);
  await frame([10,20,30,40],300);
  await check(allUnknown,Array(4).fill('unknown'));
 }
 await p.setViewportSize({width:390,height:844});
 await frame(undefined);
 await btn('page2').click();
}
async function check(engine,recording){
 const browser=await engine.launch();
 try{
 const p=await browser.newPage({viewport:{width:360,height:740},timezoneId:'Europe/Kiev'});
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
 if(!recording){
  await p.route('**/api/v1/sessions',r=>r.fulfill({json:[{id:'s',started:'2027-01-01 22:19:55'}]}));
  await p.evaluate(()=>document.getElementById('history').click());
  const title=await p.locator('#list button').first().textContent();
  assert.match(title,/02[./]01[./]2027.*00:19:55/);
  assert.doesNotMatch(title,/UTC/);
  await p.evaluate(()=>document.getElementById('historyDialog').close());
  const times=await p.evaluate(()=>['2026-07-01 21:10:20','2026-07-01T21:10:20Z','2026-07-02T00:10:20+03:00',null].map(DriverProfile.localStart));
  assert.match(times[0],/02[./]07[./]2026.*00:10:20/);
  assert.deepEqual(times,[times[0],times[0],times[0],'—']);
  await p.unroute('**/api/v1/sessions');
 }
 if(!recording){
  // Android 11's original WebView ignores the inset shorthand.
  const size=p.viewportSize();
  await p.setViewportSize({width:360,height:656});
  await p.evaluate(()=>{
   for(const root of [raceView.host.shadowRoot,raceView.host.shadowRoot.querySelector('#apex6').shadowRoot]){
    for(const style of root.querySelectorAll('style'))style.textContent=style.textContent.replace(/\binset:[^;}]+/g,'');
   }
  });
  const rect=await ui.boundingBox();
  assert.equal(rect.width,360);
  assert.equal(rect.height,656);
  assert.ok((await ui.locator('footer').boundingBox()).y<656);
  await p.setViewportSize(size);
 }
 if(!recording)await zoneChecks(p,ui);
 await p.keyboard.press('Escape');
 if(!await ui.isVisible()||await p.locator('#layoutV6,#panelClassic,#panelMode31,#auto31,#apex6 [data-action=exit]').count())throw Error('Legacy UI accessible');
 await p.evaluate(f=>{
  window.sampleFrame=f;
  window.tick=(f,age=0)=>sockets.at(-1).onmessage({data:JSON.stringify({state:'running',source:'live',hz:60,age,stats:{},f})});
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
  if(!recording){
   const checks=await p.evaluate(async()=>{
    const grid=raceView.q('wheelGrid'),curve=raceView.q('curve');
    const f={...sampleFrame,tyreWearPct:[21,11,15,9],wheelKmh:[180,181,182,183]};
    tick(f);
    await Promise.resolve();
    const before=grid.textContent;
    const observer=new MutationObserver(()=>{});
    observer.observe(grid,{childList:true,subtree:true});
    observer.observe(curve,{attributes:true});
    tick(f);
    const changes=observer.takeRecords().length;
    observer.disconnect();
    tick({...f,tyreWearPct:[48,11,15,9]});
    await Promise.resolve();
    return [changes,before.includes('21%'),grid.textContent.includes('48%')];
   });
   assert.deepEqual(checks,[0,true,true],lang+' keeps unchanged wheel labels and skips hidden SVG');
  }
  for(const tab of [0,1,3,2]){
   await btn('page'+tab).click();
   if(tab===1&&!recording&&lang==='uk'){
    const size=p.viewportSize();
    for(const width of [320,360,393,430,768]){
     await p.setViewportSize({...size,width});
     const fits=await ui.locator('.readout').evaluate(el=>{
      const [km,gear]=el.children,pedals=el.parentElement.nextElementSibling;
      const original=[km.textContent,gear.textContent];
      try{
       return [['—','—'],['0','N'],['88','R'],['388','10']].every(([v,g])=>{
        km.textContent=v;gear.textContent=g;
        const [a,b,c]=[km,gear,pedals].map(e=>e.getBoundingClientRect());
        return b.left-a.right>=10&&c.left-b.right>=6&&Math.abs(a.top+a.height/2-b.top-b.height/2)<1;
       });
      }finally{[km.textContent,gear.textContent]=original}
     });
     assert(fits,'Pilot speed/gear layout at '+width);
     if(width===393&&engine===chromium)await ui.locator('.readout').locator('../..').screenshot({path:'runtime/pilot344.png'});
    }
    await p.setViewportSize(size);
   }
   assert(await ui.locator('#scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   if(recording&&lang==='uk')await p.screenshot({path:'runtime/tab315'+tab+'.png'});
  }
 }
 if(!recording){await finishChecks(p,ui,btn);await tyreChecks(p,ui,btn)}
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

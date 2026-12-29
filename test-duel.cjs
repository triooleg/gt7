'use strict';
// Synthetic coverage of the history only. No live or Discord traffic.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright-core');
const laps=['first','next','last'].map((id,i)=>({lap:i+2,id,ms:90700+i*1000}));
const points=Array.from({length:91},(_,i)=>[
 i*10,i*8,100*Math.sin(i/12),i*8+1,100*Math.sin(i/12)+2,i*1000,i*1020,190,185,60,45,5,10,-1.7
]);
const segments=[-105,200,15].map((loss_ms,i)=>({
 n:i+1,first:i*30,last:(i+1)*30,loss_ms,line_m:1.2,trail_ms:i?600:null,ref_trail_ms:530,
 gas_m:6.2,full_m:-3.4,exit_kmh:180.1,ref_exit_kmh:176,spread_ms:i===2?510:200,gain_ms:300
}));
const report={count:3,best_ms:90700,median_ms:91700,metrics:{},laps,car:'Lexus',
 pair:{a:laps[0],b:laps[2],points,segments},
 garage:[{car:1,carName:'Lexus',track:'Dragon Trail',best_ms:90700,median_ms:91500,count:3,sessions:1},
         {car:2,carName:'Honda',track:'Mount Panorama',best_ms:141700,median_ms:142500,count:5,sessions:2}],
 achievements:['record','consistent','clean5','improved'],recommendations:[{code:'gas',history:3,n:2,loss_ms:200}]
};
async function run(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(3500);
  await page.setContent('<dialog id="historyDialog"><div id="list"><div></div></div></dialog>');
  await page.addStyleTag({path:'web/style.css'});await page.addScriptTag({path:'web/pilot.js'});
  await page.evaluate(()=>document.querySelector('dialog').showModal());
  for(const [lang,title,garage] of [['ru','Сравнение кругов','Личный гараж'],['uk','Порівняння кіл','Мій гараж'],['en','Lap comparison','My garage']]){
   await page.evaluate(({lang,report})=>{
    document.documentElement.lang=lang;
    const target=document.querySelector('#list>div');target.replaceChildren();
    window.calls=[];
    Pilot.mount(target,report,async(a,b)=>{
     calls.push([a,b]);
     if(b==='next')throw Error('409');
     return {...report.pair,a:report.laps.find(l=>l.id===a),b:report.laps.find(l=>l.id===b)};
    });
   },{lang,report});
   const text=await page.locator('.pilot28').textContent();
   assert.ok(text.includes(title)&&text.includes(garage));
   assert.equal(await page.locator('.p-picks [aria-pressed=true]').textContent(),'2');
   assert.equal(await page.locator('.p-stage .p-map').count(),2);
   assert.equal(await page.locator('.p-stage .p-columns b').count(),8);
   assert.equal(await page.locator('.p-stage .p-columns b').first().innerText(),'0:30.000');
   assert.match(await page.locator('.p-detail').innerText(),/6[,.]2/);
   await page.locator('.p-picks button').first().click();
   assert.equal(await page.locator('.p-scrub').inputValue(),'0');
   const play=page.locator('.p-stage button').first();
   await play.click();
   await page.waitForFunction(()=>+document.querySelector('.p-scrub').value>0);
   await play.click();
   const a=page.locator('.p-compare select').first(),b=page.locator('.p-compare select').last();
   await a.selectOption('next');
   assert.equal(await a.inputValue(),'next');
   await a.selectOption('last'); // swap A with B; request rejected while driving
   await page.waitForFunction(()=>document.querySelector('.p-line [role=status]').textContent.length>0);
   assert.equal(await a.inputValue(),'next');assert.equal(await b.inputValue(),'last');
   assert.deepEqual(await page.evaluate(()=>calls),[['next','last'],['last','next']]);
   await page.locator('.p-garage summary').click();
   await page.locator('.p-garage select').selectOption('2');
   assert.match(await page.locator('.p-garage-table').innerText(),/Mount Panorama/);
   assert.doesNotMatch(await page.locator('.pilot28').innerText(),/NaN|undefined|null|Infinity/);
   for(const [width,height] of [[320,568],[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('dialog,.pilot28,.pilot28 *'))
     .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[e.nodeName,e.className,e.textContent.slice(0,18)]));
    assert.deepEqual(overflow,[],lang+' '+width+' '+JSON.stringify(overflow));
   }
  }
  if(process.env.PILOT_REPORT){
   const raw=JSON.parse(require('node:fs').readFileSync(process.env.PILOT_REPORT,'utf8'));
   await page.evaluate(r=>{document.documentElement.lang='uk';const target=document.querySelector('#list>div');
    target.replaceChildren();Pilot.mount(target,r)},raw);
   assert.ok(await page.locator('.p-scrub').isVisible());
   assert.equal(await page.locator('.p-picks button').count(),raw.pair.segments.length);
   await page.setViewportSize({width:390,height:844});
   await page.locator('.p-compare').scrollIntoViewIfNeeded();
   await page.screenshot({path:'runtime/pilot300-'+engine.name()+'.png'});
  }
  assert.deepEqual(errors,[]);
  console.log(engine.name(), '9 layouts, map, track replay, lap switch, busy response and garage OK');
 }finally{await browser.close()}
}
(async()=>{for(const e of [chromium,webkit])await run(e)})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium,webkit}=require('playwright-core');

const report={
 count:8,best_ms:89682,median_ms:90789,track:'Dragon Trail · Seaside',car:"Lexus RC F GT500 '16",
 metrics:{coast_ms:1350,smooth_pct:89.4,rebrakes:2,relifts:1.5,slip_ms:null,accel_ms:511,exit_kmh:130.8},
 potential:{best_ms:89682,potential_ms:89450,gain_ms:232,segments:[
  {n:1,points:[[0,0],[25,84],[31,92],[56,75]],best_ms:21511,loss_ms:250,exit_kmh:131,ref_exit_kmh:134},
  {n:2,points:[[56,75],[100,5],[0,0]],best_ms:24211,loss_ms:-80,exit_kmh:125,ref_exit_kmh:123}
 ]},
 skills:{consistency:92,braking:83,coasting:80,traction:null,exits:75,corners:90},focus:'exits',rating:85,
 lap_times:Array.from({length:12},(_,i)=>({lap:i+2,ms:89682+i*100})),
 timeline:Array.from({length:12},(_,i)=>({day:'2026-12-12',best_ms:90782-i*100,median_ms:92123-i*100})),
 previous:{best_ms:90082,median_ms:91600,count:9},record:true,
 goal:{skill:'exits',baseline:75,target:80,unit:'%',lower:false,passes:3,done:2,max_ms:91234,next:[{skill:'braking',target:87}]}
};
async function run(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.setContent('<dialog id="historyDialog"><div id="list"><div></div></div></dialog>');
  await page.addStyleTag({path:'web/style.css'});
  await page.addScriptTag({path:'web/pilot.js'});
  await page.evaluate(()=>document.querySelector('dialog').showModal());
  for(const [lang,heading,delta] of [['ru','Мой пилотаж','Выигрыш 0,080'],['uk','Мій пілотаж','Виграш 0,080'],['en','My driving','Gained 0.080']]){
   await page.evaluate(({report,lang})=>{
    document.documentElement.lang=lang;
    const target=document.querySelector('#list>div');target.replaceChildren();
    Pilot.mount(target,null);Pilot.mount(target,{count:0});Pilot.mount(target,report);
   },{report,lang});
   assert.equal(await page.locator('.p-hero').textContent(),heading);
   assert.equal(await page.locator('.p-picks [aria-pressed=true]').textContent(),'1');
   await page.locator('.p-picks button').last().click();
   assert.ok((await page.locator('.p-detail').textContent()).includes(delta));
   await page.locator('.pilot28 summary').click();
   const text=await page.locator('.pilot28').innerText();
   assert.ok(text.includes('1:29.450')&&text.includes('2 / 3'));
   assert.ok(text.includes('85 / 100')&&text.includes('1:31.234')&&text.includes('≥ 87%'));
   assert.equal(await page.locator('.p-chart').count(),2);
   await page.locator('.p-chart button').first().click();
   assert.ok((await page.locator('.p-chart + .p-small').first().textContent()).includes('1:29.682'));
   assert.equal(await page.locator('.p-chart [aria-pressed=true]').count(),2);
   assert.doesNotMatch(text,/NaN|undefined|null|Infinity/);
   for(const [width,height] of [[320,568],[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('dialog,.pilot28,.pilot28 *'))
      .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.className));
    assert.deepEqual(overflow,[],lang+' '+width+' '+JSON.stringify(overflow));
   }
  }
  const [download]=await Promise.all([page.waitForEvent('download',{timeout:20000}),page.locator('.p-save').click()]);
  assert.equal(download.suggestedFilename(),'ApexRadio-89682.png');
  const png=fs.readFileSync(await download.path());
  assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16),1080);assert.equal(png.readUInt32BE(20),1080);
  assert.ok(png.length<8388608);
  await page.evaluate(()=>{
   const target=document.querySelector('#list>div');target.replaceChildren();
   Pilot.mount(target,{count:1,best_ms:111111,metrics:{},track:'<img src=x onerror=alert(1)>'});
  });
  assert.equal(await page.locator('.p-map,.p-picks,.pilot28 img').count(),0);
  assert.equal(await page.locator('#pilot28-style').count(),1);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'pilot: 9 layouts, map, sparse session, progress, PNG OK');
 }finally{await browser.close()}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict');
async function test(){
 const browser=await require('playwright-core').chromium.launch();
 try{
  const p=await browser.newPage({viewport:{width:360,height:740}});
  await require('./test-portrait.cjs').setupPortrait(p,true);
  await p.route('http://localhost/api/v1/sessions',r=>r.fulfill({json:[{id:'s',car:3659,started:'2026-01-01'}]}));
  const review={count:3,best_ms:100667,median_ms:101062,spread_ms:600,change_ms:-395,compared:3,
   goals:[{n:5,loss_ms:400,target_ms:300}]};
  await p.route('http://localhost/api/v1/sessions/s/laps',r=>r.fulfill({json:[{reason:'postfinish',driver_review:review}]}));
  await p.goto('http://localhost/');
  await p.evaluate(()=>$('history').click());
  await p.click('#list button');
  const text=await p.locator('#list .teamCard').innerText({timeout:2500});
  for(const token of ['1:40.667','выиграл 0,395','Поворот 5','≤ 0,300'])assert.ok(text.includes(token),text);
  assert.ok(await p.evaluate(r=>{
   $('uiLanguage').value='uk';$('uiLanguage').dispatchEvent(new Event('change',{bubbles:true}));
   return driverSummary({...r,change_ms:800}).textContent.includes('програв 0,800');
  },review));
  assert.ok(await p.evaluate(r=>{
   $('uiLanguage').value='en';$('uiLanguage').dispatchEvent(new Event('change',{bubbles:true}));
   return driverSummary(r).textContent.includes('gained 0.395 s');
  },review));
  console.log('History and goals RU/UK/EN PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))test().catch(e=>{console.error(e);process.exitCode=1});

'use strict';
// Fake browser audio device. The real worklet feeds a simulated local recognizer.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright-core');
const markup=fs.readFileSync('web/index.html','utf8').match(/<details id="askPanel"[^]*?<\/details>/)[0];
async function test(browser,origin,lang){
 const page=await browser.newPage({viewport:{width:390,height:780}});
 page.setDefaultTimeout(5000);
 const errors=[],api=[],calls=[];
 let text='Яка позиція?',defer,signal;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{
  const req=r.request(),url=new URL(req.url());
  assert.equal(url.origin,origin);
  if(req.isNavigationRequest())return r.fulfill({contentType:'text/html',body:
   '<!doctype html><html lang="'+lang+'"><meta charset=utf-8><style>*{box-sizing:border-box}</style><div id=raceSettings>'+markup+'</div>'});
  if(url.pathname==='/wake-input.js')return r.fulfill({path:'web/wake-input.js',contentType:'application/javascript'});
  if(url.pathname==='/api/v1/voice-profile')return r.fulfill({json:{
   device:'Windows',tier:'standard',lang,allowed:true,bytes:100,installed:false}});
  api.push(url.pathname);
  if(url.pathname.endsWith('/profile'))return r.fulfill({json:{available:true,engines:[
   {id:'faster-whisper',supported:true,ready:false,mb:125},
   {id:'whisper-cpp',supported:true,ready:true,active:false},
   {id:'not-supported',supported:false,ready:true}]}});
  if(url.pathname.endsWith('/install')){
   assert.equal(req.method(),'POST');assert.equal(req.postData(),'{}');
   return r.fulfill({json:{ready:true}});
  }
  assert.equal(url.pathname,'/api/v1/ai/transcribe');
  assert.equal(req.headers()['content-type'],'application/octet-stream');
  assert.equal(url.searchParams.get('lang'),lang);
  const bytes=req.postDataBuffer().length;
  assert.ok(bytes>=9600&&bytes<=192000&&bytes%2===0);
  calls.push(url.searchParams.get('engine'));
  if(defer){signal();await defer}
  return r.fulfill({json:{text}});
 });
 try{
  await page.goto(origin);
  for(const name of ['voice-setup','wake','voice-commands','questions'])await page.addScriptTag({path:'web/'+name+'.js'});
  await page.evaluate(()=>{
   window.$=id=>document.getElementById(id);
   window.HomecatLocale={choose:(ru,uk)=>document.documentElement.lang==='uk'?uk:ru};
   Object.assign(window,{enabled:true,current:null,priority:0,testing:false,blocked:false});
   window.q=createPilotQuestions();$('askPanel').open=true;
  });
  await page.check('#queries');await page.click('#asrCheck');await page.waitForSelector('#asrInstall');
  if(!origin.includes('127.0.0.1')){
   assert.equal(await page.isVisible('#winSpeech'),false);
   assert.deepEqual(api,[]);return;
  }
  await page.waitForSelector('#winPrepare');
  assert.deepEqual(api,['/api/v1/ai/profile']);
  assert.equal(await page.locator('#winEngine option').count(),2);
  assert.match(await page.textContent('#winPrepare'),/125/);
  assert.match(await page.textContent('#winTalk'),{uk:/Утримуй/,en:/Hold/,ru:/Удерживайте/}[lang]);
  await page.selectOption('#winEngine','whisper-cpp');
  await page.click('#winPrepare');await page.waitForSelector('#winTalk');
  if(lang!=='uk')return;
  const press=async()=>{
   await page.waitForSelector('#winTalk');
   await page.focus('#winTalk');await page.keyboard.down('Space');
   await page.waitForFunction(()=>document.querySelector('#winSpeech span').textContent==='Слухаю…');
   await page.waitForTimeout(530);
  };
  const release=()=>page.keyboard.up('Space');
  await page.locator('#winTalk').scrollIntoViewIfNeeded();
  const rect=await page.locator('#winTalk').boundingBox();
  await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
  await page.mouse.down();
  await page.waitForFunction(()=>document.querySelector('#winSpeech span').textContent==='Слухаю…');
  await page.waitForTimeout(530);
  await page.mouse.up();
  await page.waitForFunction(()=>$('answer').textContent==='Немає свіжих даних.');
  assert.deepEqual(calls,['whisper-cpp']);
  await press();await page.evaluate(()=>q.stop());await release();
  assert.equal(calls.length,1);
  await page.selectOption('#winEngine','faster-whisper');await page.click('#winPrepare');
  text='Увімкни тренера';
  await press();await release();
  await page.waitForFunction(()=>$('answer').textContent==='Команда зараз недоступна.');
  assert.deepEqual(calls,['whisper-cpp','faster-whisper']);
  let settle;
  defer=new Promise(ok=>settle=ok);
  const sent=new Promise(ok=>signal=ok);
  text='Яка позиція?';
  await press();
  await release();
  await Promise.race([sent,page.waitForTimeout(2000)]);
  assert.equal(calls.length,3);
  await page.evaluate(()=>q.stop());settle();
  await page.waitForTimeout(120);
  assert.equal(await page.textContent('#answer'),'Команда зараз недоступна.');
  await page.evaluate(()=>window.priority=4);await page.click('#winTalk');
  assert.equal(calls.length,3);
 }finally{await page.close();assert.deepEqual(errors,[])}
}
(async()=>{
 // Chromium fetches the worklet outside Playwright's page route.
 const server=require('node:http').createServer((req,res)=>{
  if(req.url!=='/wake-input.js')return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':'application/javascript'}).end(fs.readFileSync('web/wake-input.js'));
 });
 const browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  for(const lang of ['uk','ru','en'])await test(browser,'http://127.0.0.1:'+server.address().port,lang);
  await test(browser,'https://remote.test','uk');
  console.log('Local Windows hold, PCM, preemption, stale results, read-only questions and LAN isolation OK');
 }finally{server.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

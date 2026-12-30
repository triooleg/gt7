'use strict';
// Simulates native transcript delivery, never opens a real microphone.
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright-core');
const {profile,valid,near}=require('./web/voice-setup.js');
const {gate}=require('./web/wake.js');
const contour=require('./web/call-pattern.js');
// Identical long-term spectral envelope, opposite temporal changes.
function sample(direction,jitter){
 return btoa(Array.from({length:144},(_,i)=>String.fromCharCode(Math.round(
  100+55*Math.sin(i%9*.72)+30*Math.cos(i%9*1.4+direction*Math.floor(i/9)*.45+jitter)))).join(''));
}
const examples=[0,.01,.02].map(j=>sample(1,j));
assert(contour.match(sample(1,.03),examples));
assert(!contour.match(sample(-1,0),examples));
assert(!contour.match(sample(1,0),examples.slice(0,2)));
assert.equal(near('джар вис','Джарвис','ru'),true);
assert(!near('газ','Джарвис','ru'));
assert(!valid('записати радіо','uk'));
assert(!valid('stop recording','en'));
assert(!valid('включи тренера','ru'));
assert(!valid('[[noise]]','en'));
assert.deepEqual(profile('uk',{kind:'coach',samples:['тренир','газ','увімкни','піт стоп']}).samples,['тренир']);
assert.deepEqual(profile('en',{kind:'custom',custom:'captain'}).names,['captain']);
const g=gate(()=>['coach']);
assert.equal(g.listen('coach',true,5),null);
assert.equal(g.listen('disable voice',false,20),null);
assert.equal(g.listen('coach disable voice',false,30),'disable voice');
const markup=`<!doctype html><html lang=uk><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><style>input,button,select{box-sizing:border-box;font:inherit}</style>
<dialog id=raceSettings open style="width:280px"><details open id=askPanel>
<div><label><input id=keyword type=checkbox><span></span></label><p></p><b id=micStatus></b></div>
</details></dialog>`;
async function run(type){
 const browser=await type.launch();
 try{
  const page=await browser.newPage({viewport:{width:320,height:680}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(3000);
  await page.route('http://127.0.0.1:18789/**',r=>r.fulfill({contentType:'text/html',body:markup}));
  await page.goto('http://127.0.0.1:18789/');
  for(const path of ['web/call-pattern.js','web/voice-setup.js','web/wake.js'])await page.addScriptTag({path});
  await page.evaluate(()=>{
   window.pattern=n=>btoa(Array.from({length:144},(_,i)=>String.fromCharCode(
     120+Math.round(70*Math.sin(i*.47+n*.002)+25*Math.sin(i*.815)))).join(''));
   window.apexAndroid=true;window.heard=[];window.commands=[];window.statuses=[];
   window.device=PilotWake.create(text=>heard.push(text),()=>!!window.speaking,state=>statuses.push(state));
   const channel=new MessageChannel();
   channel.port2.onmessage=e=>commands.push(JSON.parse(e.data));
   window.deviceSend=data=>channel.port2.postMessage(JSON.stringify({sessionId:'1',...data}));
   window.postMessage('apex-vosk',location.origin,[channel.port1]);
  });
  await page.waitForFunction(()=>PilotWake.isNative());
  await page.selectOption('#wakeName','jarvis');
  await page.evaluate(()=>device.start('uk'));
  await page.waitForFunction(()=>commands.length>0);
  assert.deepEqual(await page.evaluate(()=>commands[0]),{op:'start',variant:'base',lang:'uk',sessionId:'1'});
  await page.evaluate(()=>deviceSend({state:'ready'}));
  await page.waitForFunction(()=>statuses.at(-1)==='ready');
  await page.click('#wakeSummary');await page.click('#wakeTrain');
  await page.evaluate(()=>{
   for(const [i,text] of ['увімкни запис','Джарвіс','джар віс','джарвис'].entries())deviceSend({text,pattern:pattern(i)});
  });
  await page.waitForFunction(()=>!document.querySelector('#wakeKeep').disabled);
  assert.match(await page.textContent('#wakeSamples'),/^3\/5/);
  await page.click('#wakeKeep');
  assert.equal(await page.evaluate(()=>heard.length),0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('apex.callSign.uk')).templates.length),3);
  assert(await page.evaluate(()=>commands.some(c=>c.op==='patterns'&&c.enabled)));
  await page.click('#wakeSummary');await page.click('#wakeTry');
  await page.evaluate(()=>deviceSend({text:'джар віс'}));
  await page.getByText('Ім’я розпізнано.').waitFor({state:'attached'});
  await page.evaluate(()=>{
   window.mobileInBackground=true;
   deviceSend({state:'hot'});deviceSend({text:'джарвіс як справи'});
   deviceSend({state:'ready'});deviceSend({text:'джарвіс газ',confidence:.2});
   deviceSend({text:'джарвіс газ',sessionId:'0'});
   deviceSend({text:'інженере газ'});
   deviceSend({text:'джар віс скільки кіл'});
  });
  await page.waitForFunction(()=>heard.length>0);
  assert.deepEqual(await page.evaluate(()=>heard),['скільки кіл']);
  await page.evaluate(()=>{
   deviceSend({text:'увімкни запис',pattern:pattern(8)});
   deviceSend({text:'який час'});
   deviceSend({text:'',confidence:.1,pattern:pattern(9)});
   deviceSend({text:'позиція'});
  });
  await page.waitForFunction(()=>heard.length===3);
  assert.deepEqual(await page.evaluate(()=>heard),['скільки кіл','який час','позиція']);
  await page.evaluate(()=>{device.mute();deviceSend({text:'джар віс позиція'})});
  await page.waitForFunction(()=>commands.some(x=>x.op==='mute'));
  await page.evaluate(()=>{window.mobileInBackground=false;device.stop()});
  await page.waitForFunction(()=>commands.at(-1).op==='stop');
  assert.equal(await page.evaluate(()=>heard.length),3);
  await page.evaluate(()=>device.start('uk'));
  await page.waitForFunction(()=>commands.at(-1).op==='patterns'&&commands.at(-1).enabled);
  await page.evaluate(()=>deviceSend({state:'ready',sessionId:'2'}));
  await page.waitForFunction(()=>statuses.at(-1)==='ready');
  await page.click('#wakeSummary');await page.click('#wakeClear');
  await page.waitForFunction(()=>commands.at(-1).op==='patterns'&&!commands.at(-1).enabled);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('apex.callSign.uk')).templates.length),0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('apex.callSign.uk')).samples.length),0);
  await page.selectOption('#wakeName','custom');await page.fill('#wakeCustom','Штурман');await page.click('#wakeApply');
  assert.equal(await page.evaluate(()=>device.name()),'штурман');
  await page.click('#wakeSummary');await page.click('#wakeTrain');
  await page.evaluate(()=>{
   for(const [i,text] of ['','шалаш',''].entries())deviceSend({text,sessionId:'2',pattern:pattern(i+1)});
  });
  await page.waitForFunction(()=>!document.querySelector('#wakeKeep').disabled);
  await page.click('#wakeKeep');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('apex.callSign.uk')).samples),[]);
  await page.evaluate(()=>device.stop());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  // The browser fallback requests the selected model only on start and
  // never accesses the microphone if the server is busy with a race.
  await page.reload();
  for(const path of ['web/call-pattern.js','web/voice-setup.js','web/wake.js'])await page.addScriptTag({path});
  const requests=[];
  await page.route('**/api/v1/wake/**',r=>{
   requests.push(r.request().method()+' '+new URL(r.request().url()).search);
   return r.request().method()==='POST'?r.fulfill({status:409}):r.fulfill({json:{ready:false}});
  });
  await page.evaluate(async()=>{
   window.AudioContext=class {async resume(){}async close(){}};
   Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>{window.openedMic=true}}});
   window.remote=PilotWake.create(()=>{},()=>false,()=>{});
   await remote.start('uk');
  });
  assert.deepEqual(requests,['GET ?lang=uk','POST ?lang=uk']);
  assert.equal(await page.evaluate(()=>!!window.openedMic||remote.active()),false);
  assert.equal(await page.evaluate(()=>remote.name()),'штурман');
  await page.getByText('Встанови модель поза заїздом.').waitFor({state:'attached'});
  assert.deepEqual(errors,[]);
  console.log(type.name(),'call signs, training, confirmed aliases, session and load guards OK');
 }finally{await browser.close()}
}
(async()=>{for(const browser of [chromium,webkit])await run(browser)})().catch(e=>{console.error(e);process.exitCode=1});

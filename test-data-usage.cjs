'use strict';
const assert=require('node:assert/strict');
const {size,journal,request,clearDevice}=require('./web/data-usage.js');
assert.equal(size(-1),'—');
assert.equal(size(null),'—');
assert.equal(size(0),'0 Б');
assert.equal(size(1024),'1 КиБ');
assert.equal(size(1024**2,true),'1 МіБ');
assert.equal(size(1024**3,true),'1 ГіБ');
assert.equal(journal([]),0);
assert.equal(journal([{textContent:'Круг'},{textContent:'Газ'}]),Buffer.byteLength('Круг\nГаз'));
(async()=>{
 const data={busy:false,voiceCount:10,telemetryLaps:2,captureCount:3};
 for(const category of [undefined,'voice','telemetry','captures']){
  const value=await request(category,async(path,opts)=>{
   assert.equal(path,'/api/v1/data-usage');
   assert.equal(opts.cache,'no-store');
   assert.equal(opts.credentials,'same-origin');
   assert.equal(opts.redirect,'error');
   if(category){
    assert.equal(opts.method,'POST');
    assert.equal(opts.headers['Content-Type'],'application/json');
    assert.deepEqual(JSON.parse(opts.body),{category,confirm:true});
   }else assert.equal(opts.body,undefined);
   return {ok:true,json:async()=>data};
  });
  assert.deepEqual(value,data);
 }
 for(const invalid of ['local','all','settings','constructor','__proto__','']){
  await assert.rejects(request(invalid,()=>assert.fail('unsafe request')),/category/);
 }
 await assert.rejects(request('captures',async()=>({ok:false,status:409})),/409/);
 await assert.rejects(request('voice',async()=>({ok:true,json:async()=>({busy:false})})),/response/);
 for(const phrase of ['УДАЛИТЬ ВСЁ','ВИДАЛИТИ ВСЕ']){
  await request('all',async(path,opts)=>{
   assert.equal(opts.method,'POST');
   assert.deepEqual(JSON.parse(opts.body),{category:'all',confirm:true,phrase});
   return {ok:true,json:async()=>({reset:true})};
  },phrase);
 }
 for(const phrase of ['УДАЛИТЬ ВСЕ','удалить всё','ВИДАЛИТИ ВСЕ ',null,1,'']){
  await assert.rejects(request('all',()=>assert.fail('unexpected reset'),phrase),/category/);
 }
 await assert.rejects(request('all',async()=>({ok:true,json:async()=>data}),'УДАЛИТЬ ВСЁ'),/response/);
 const storage=keys=>Object.assign(Object.fromEntries(keys.map(k=>[k,'x'])),{removeItem(k){delete this[k]}});
 const removed=[],device={
  localStorage:storage(['uiLanguage','engineerVoice','coachVoice','spotterVoice','spotterRole','engineerRole','coachLevel','coachRadio','engineerLevel','spotterRadio','car-3657','track-f3','hc80.pit.v1.4','hc80.cockpit.v1.active','other']),
  sessionStorage:storage(['hc80.cockpit.v1.active','other']),
  caches:{keys:async()=>['other','hc80.assets'],delete:async k=>removed.push(k)},
  indexedDB:{deleteDatabase(k){removed.push(k);const op={};queueMicrotask(()=>op.onsuccess());return op}},
 };
 for(const lang of ['uk','en','ru'])device.localStorage['apex.callSign.'+lang]='voice template';
 await clearDevice(device);
 for(const s of [device.localStorage,device.sessionStorage])assert.deepEqual(Object.keys(s),['other','removeItem']);
 assert.deepEqual(removed.sort(),['hc80.analysis.v1','hc80.assets']);
 device.indexedDB.deleteDatabase=()=>{const op={};queueMicrotask(()=>op.onblocked());return op};
 await assert.rejects(clearDevice(device),/device/);
 console.log('Storage sizes, journal, selective and full confirmation, local reset scope, blocked database PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

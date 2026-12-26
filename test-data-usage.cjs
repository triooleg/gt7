'use strict';
const assert=require('node:assert/strict');
const {size,journal,request}=require('./web/data-usage.js');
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
 console.log('Storage sizes, journal, safe categories, confirmation payload and busy response PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

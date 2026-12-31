'use strict';
const assert=require('node:assert/strict');
const P=require('./web/presets.js');
const f={car:3,sid:'s'},a={car:3,id:'s',trackName:'A'};
assert.ok(P.key(a,f));
assert.equal(P.key({...a,trackName:null},f),null);
assert.equal(P.key(a,{...f,sid:'b'}),null);
assert.equal(P.key({...a,id:null},{...f,sid:null}),null);
assert.equal(P.key({...a,id:undefined},undefined),null);
assert.notEqual(P.key(a,f),P.key({...a,car:7},{...f,car:7}));
assert.notEqual(P.key(a,f),P.key({...a,trackName:'B'},f));
for(const m of ['qualifying','practice','race','endurance']){
 const data={...P.preset(m),autoReaction:true,serviceVoice:false,trimBrake:'0',trimGas:'25'};
 assert.ok(P.valid(data));assert.ok(!P.valid({...data,trimGas:'400'}));
 for(const trimGas of [' ','0x19','1e2',{},null])assert.ok(!P.valid({...data,trimGas}));
}
async function test(){
 const browser=await require('playwright-core').chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:360,height:720}});
  await require('./test-portrait.cjs').setupPortrait(page,true,false);
  await page.goto('http://localhost/');await page.waitForSelector('#toggle');
  const result=await page.evaluate(()=>{
   openPanel('racePage');$('presetBox').open=true;
   identity={id:'a',trackName:'SUGO',car:3};radioFrame={sid:'a',car:3};
   state='pause';refreshPresets();
   $('presetChoice').value='practice';$('presetUse').click();$('presetSave').click();
   $('presetChoice').value='race';$('presetUse').click();
   const race=$('frequency29').value;
   identity.car=radioFrame.car=4;
   $('presetSave').click();
   const untouched=Object.keys(JSON.parse(localStorage.getItem('hc80.pairs.v1'))).length===1;
   refreshPresets();
   const safe=$('presetRestore').disabled;
   identity.car=radioFrame.car=3;refreshPresets();$('presetRestore').click();
   state='running';refreshPresets();
   return [race,safe,$('frequency29').value,$('coachProgress').checked,$('presetUse').disabled,untouched];
  });
  assert.deepEqual(result,['60',true,'35',true,true,true]);console.log('Profiles browser PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))test().catch(e=>{console.error(e);process.exitCode=1});

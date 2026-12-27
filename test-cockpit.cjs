'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {preset,diagnostic,demo,profileStore}=require('./web/cockpit.js');
function memory(){
 const values=new Map();
 return {getItem:k=>values.get(k),setItem:(k,v)=>{values.set(k,v);return true}};
}
assert.equal(preset('engineer',{hidden:['tyres']}).serviceVoice,false);
assert.equal(preset('engineer',{hidden:['tyres'],serviceVoice:true}).serviceVoice,true);
assert.equal(preset('training',{}).serviceVoice,true);
const local=memory(),one=memory(),two=memory();
for(const name of ['training','endurance','engineer'])for(const language of ['ru','uk']){
 const s=profileStore(local,one);
 s.choose(name);
 const p=s.get(language);
 p.language=language;
 p.order.reverse();
 p.frequency=60;
 s.save(p);
 const reloaded=profileStore(local,one);
 assert.equal(reloaded.name(),name);
 assert.deepEqual(reloaded.get('ru'),p);
}
const viewer=profileStore(local,two);
viewer.choose('engineer');
profileStore(local,one).choose('training');
assert.equal(viewer.name(),'engineer');
assert.equal(preset('training',{language:'de',order:['unknown'],frequency:-1},'uk').language,'uk');
assert.equal(preset('training',{frequency:0},'ru').frequency,0);
const unavailable={getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}};
const transient=profileStore(unavailable,unavailable);
transient.choose('endurance');
const profile=transient.get('uk');profile.frequency=120;transient.save(profile);
assert.equal(transient.get('uk').frequency,120);
const diag=diagnostic({format:{actual:'A'},strategy:{revision:7},f:{sid:'SECRET',pos:[1,2,3],
 speed:120,tyres:[80,80,null,80]},latency:{send:[1,2,3],process:['SECRET',5,6]}},
 47,'training','running',{api:[1,2,3]}, {late:1,SECRET:44});
assert(!JSON.stringify(diag).includes('SECRET'));
assert.equal(diag.fields.speed,true);
assert.equal(diag.fields.tyres,false);
assert.equal(diag.fields.wear,false);
assert.equal(diag.revision,7);
assert.equal(diag.speaker_ms,null);
assert.deepEqual(diag.latency.api,[1,2,3]);
const samples=Array.from({length:361},(_,i)=>demo(i));
assert.deepEqual(samples[198],demo(198));
assert(samples.some(m=>m.state==='stale'));
assert(samples.some(m=>m.pitStop?.active));
assert(samples.some(m=>m.f?.finished));
assert(samples.every(m=>m.source==='demo'&&!m.strategy&&!m.f?.sid));
const listeners={};
vm.runInNewContext(fs.readFileSync('web/sw.js','utf8'),{
 self:{addEventListener:(name,handler)=>listeners[name]=handler},Response,URL,
 fetch(){return Promise.reject(Error('offline'))}
});
(async()=>{
 for(const lang of ['ru','uk']){
  let pending;
  listeners.fetch({request:{mode:'navigate',url:'https://localhost/'},respondWith:p=>pending=p});
  const response=await pending;
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  const html=await response.text();
  const document={documentElement:{lang:'ru'},querySelector:()=>({})};
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],{document,localStorage:{getItem:()=>lang},sessionStorage:{getItem:()=>lang}});
  assert.equal(document.documentElement.lang,lang);
 }
 listeners.fetch({request:{mode:'cors',url:'https://localhost/api/v1/live'},respondWith:()=>assert.fail()});
 console.log('Presets, two tabs, settings, diagnostics allow-list, isolated demo and offline fallback PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

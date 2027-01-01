'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const src=require('node:fs').readFileSync('web/app.js','utf8');
const start=src.slice(src.indexOf('async function startCoach()'),src.indexOf("$('coachStart').onclick"));
const pedals=['brake','quick','full'];
function panel(fetch){
 const lines=Object.fromEntries(['in1','in2','gain',...pedals].map(k=>[k,k]));
 const app={
  window:{},trainer:null,loading:false,enabled:true,coachPack:'uk',desiredVoice:()=>'uk',
  voiceQuery:()=>'?voice=uk',resumeAudio:async()=>{},ctx:{state:'running'},
  job:0,guide:{lines},baseGuide:{lines},api:'/',clips:{},duration:{},reasons:{network:'error'},
  systemLog(){},txt(){},syncCoach(){},attachGuide(profile){app.trainer=profile},
  audioBuffer:async url=>fetch(url.split('cue-')[1].split('?')[0])
 };
 vm.runInNewContext(start,app);
 return app;
}
test('slow and missing introductions cannot block pedals or later optional clips',async()=>{
 let finish;
 const slow=new Promise(done=>{finish=done});
 const calls=[];
 const app=panel(key=>{
  calls.push(key);
  if(['in1','soft','gas','release','short'].includes(key))throw Error('missing');
  if(key==='tiplong')return slow;
  return {duration:.24};
 });
 await app.startCoach();
 assert.ok(app.trainer);
 assert.equal(app.loading,false);
 assert.deepEqual(calls.slice(0,3),pedals);
 for(const key of pedals)assert.equal(app.duration[key],.24);
 await new Promise(setImmediate);
 assert.ok(app.clips.in2&&app.clips.gain);
 assert.equal(app.clips.soft,undefined);
 assert.equal(app.clips.in1,undefined);
 app.job++; // stopped or changed voice while a clip was in flight
 finish({duration:1});
 await new Promise(setImmediate);
 assert.equal(app.clips.tiplong,undefined);
});
test('missing short gas falls back to the real duration of smooth gas',async()=>{
 const app=panel(key=>{
  if(key==='quick')throw Error('missing');
  return {duration:key==='gas'?.65:.25};
 });
 await app.startCoach();
 assert.ok(app.trainer);
 assert.equal(app.duration.gas,.65);
 assert.equal(app.duration.quick,undefined);
});
test('required pedal retries once and a failed pack never claims readiness',async()=>{
 let attempts=0;
 const app=panel(key=>{
  if(key==='brake'&&++attempts<=2)throw Error('missing');
  return {duration:.25};
 });
 await app.startCoach();
 assert.equal(app.trainer,null);
 assert.equal(app.loading,false);
 assert.equal(attempts,2);
 await app.startCoach();
 assert.ok(app.trainer);
 assert.equal(app.duration.brake,.25);
});

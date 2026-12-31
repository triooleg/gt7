'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const RadioRoad=require('./web/road.js');
const src=fs.readFileSync('web/app.js','utf8');
const section=(start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));
const adviceQueue=[],heard=[],raceUpdates=new Map();
let now=5000,service=true;
const c=vm.createContext({
  adviceQueue,raceUpdates,RadioRoad,enabled:true,priority:0,state:'running',generation:1,
  finishPendingAt:null,testing:false,blocked:false,trainer:null,lapReport:null,current:null,
  speechGap:.4,last:now,window:{},document:{documentElement:{lang:'uk'}},api:'/',
  audioHidden:()=>false,roleAllowed:()=>true,roleMix:()=>({level:1}),voiceRole:()=>'engineer',
  voiceQuery:()=>'',cockpit:{serviceVoice:()=>service},FinishDistance:{read:m=>m.distance},
  performance:{now:()=>now},$:_=>({value:'1',open:false}),betweenCalls:()=>false,
  clips:{},audioBuffer:async()=>({duration:1}),joinAdvice:b=>({duration:b.length}),
  logVoice:()=>{},speak:e=>{heard.push(e);e.meta.started()}
});
vm.runInContext(section('function finishCall(','function forecastFrame(')+
  section('function enqueueAdvice(','let stoppedReview=')+section('function playAdvice(','raceView.onHeat=')+
  section('function serviceMessage(','function muteService(')+section('function fitsRadio(','let studySince='),c);
const keys=(d,on=true)=>Array.from(c.finishCall(d,on,'en')?.keys||[]);
assert.deepEqual(keys({left:5,balance:4}),['finish5','finishok']);
assert.deepEqual(keys({left:10,range:12}),['finish10']);
assert.deepEqual(keys({left:3,balance:-.5}),['finish3','finishsave']);
assert.deepEqual(keys({left:3,balance:1}),['finish3']);
assert.deepEqual(keys({left:5,balance:1,uncertain:true}),['finish5']);
assert.deepEqual(keys({left:5,balance:1},false),['finish5']);
assert.deepEqual(keys({left:2}),['finish2']);
assert.deepEqual(keys({left:1}),['finish1']);
assert.deepEqual(keys({left:5,minutes:8,timed:true}),['timeleft8','estimate5']);
assert.deepEqual(keys({left:1,timed:true}),['estimate1']);
assert.deepEqual(keys(null),[]);
assert.deepEqual(keys({left:4}),[]);
const f={sid:'A',t:1,lap:3,seq:5,gas:100,brake:0,speed:160,straight:true};
const m={source:'live',distance:{left:5,balance:2}};
async function step(age=0){
  now+=2000;c.last=now-age;c.radioFrame={...f};
  c.finishFrame(m,c.radioFrame,age);
  await new Promise(resolve=>setImmediate(resolve));
  c.playAdvice(m,c.radioFrame,age);
}
(async()=>{
  for(const kind of ['study','engineer','question','corner']){
    c.enqueueAdvice(kind,kind,kind,f,()=>true,1000);
  }
  assert.deepEqual(adviceQueue.map(a=>a.logKind),['corner','question','engineer','study']);
  assert.equal(c.enqueueAdvice('question','question','question',f,()=>true),false);
  assert.equal(c.enqueueAdvice('expired','question','question',f,()=>true,0),false);
  assert(adviceQueue.every(a=>a.expires_at===a.created_at+1000&&a.session_id===f.sid));
  adviceQueue.length=0;
  await step(181);
  assert.equal(adviceQueue.length,0);
  f.straight=false;await step();
  assert.equal(adviceQueue.length,1);
  f.straight=true;f.brake=5;await step();
  f.brake=0;c.priority=4;await step();
  c.priority=0;c.trainer={quiet:true};await step();
  c.trainer=null;c.lapReport={};await step();
  c.lapReport=null;raceUpdates.set('position',{});await step();raceUpdates.clear();
  await step();f.t=7;f.gas=85;await step();f.gas=100;
  assert.equal(heard.length,0);
  await step();await step();
  assert.equal(heard.length,1);
  assert.equal(heard[0].longRadio,true);
  assert.equal(heard[0].buffer.duration,2);
  f.lap++;m.distance={left:3,balance:-1};f.straight=false;await step();
  f.lap++;f.straight=true;m.distance={left:2};await step();await step();
  assert.equal(heard.length,2);assert.equal(heard[1].lap,5);
  f.lap++;m.distance={left:1};f.nativeFinish=true;await step();f.nativeFinish=false;await step();
  assert.equal(heard.length,2);
  f.sid='B';f.lap=1;m.distance={left:10,range:12};service=false;await step();
  assert.equal(heard.length,3);assert.equal(heard[2].buffer.duration,1);
  f.sid='C';service=true;
  c.trainer={locked:true,radioRoom:1.6,g:{duration:60,zones:[],
    path:Array.from({length:241},(_,i)=>[i*11,0,0,i/4,i*11,160])},index:8,before:{time:2}};
  await step();
  assert.equal(heard.length,4);assert.equal(heard[3].buffer.duration,1);
  assert(!heard[3].text.includes('12'));
  f.sid='D';c.trainer.radioRoom=1.2;await step();
  assert.equal(heard.length,4);
  c.trainer.radioRoom=5;c.trainer.g.zones=[{start:5,marks:[6,7,8,9].map(t=>({t}))}];await step();
  assert.equal(heard.length,4);
  f.finished=true;await step();assert.equal(adviceQueue.length,0);
  console.log('Finish radio: milestones, straight windows, stale laps, mute, fallback and priority OK');
})().catch(e=>{console.error(e);process.exitCode=1});

vm.runInContext(section('function radioUnsafe(','function prefetchRadio('),c);
const shifting={...f,gas:0,straight:false};
c.current={meta:{finishCall:true},lap:f.lap,sid:f.sid,longRadio:true};
assert.equal(c.radioUnsafe(shifting,0),false);
assert.equal(c.radioUnsafe({...shifting,brake:10},0),true);
assert.equal(c.radioUnsafe(shifting,181),true);
now+=601;
assert.equal(c.radioUnsafe(shifting,0),true);
c.current=null;

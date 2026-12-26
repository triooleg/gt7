'use strict';
const assert=require('node:assert/strict');
const {createRefuelGuide,createFillEstimator}=require('./web/pit.js');
const strategy=require('./web/strategy-live.js');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function flow(rate){
 const estimate=createFillEstimator();
 const sample=(i,level,more={})=>estimate({id:'x',confirmed:true,t:i/10,level,capacity:50,
   target:35,age:50,latency:.1,speech:.45,reaction:.3,revision:1,...more});
 let peak=0,near=0,done=0;
 for(let i=0;i<=100;i++){
  const result=sample(i,Math.min(35,26+i/10*rate));
  if(i<3)assert.equal(result,null);
  if(!result)continue;
  peak=Math.max(peak,Math.abs(result.eta-Math.max(0,9/rate-i/10)));
  near+=Number(result.near);done+=Number(result.done);
 }
 assert(peak<=.3);assert.equal(near,1);assert.equal(done,1);
 return sample;
}
const sample=flow(1);flow(3);
assert.equal(sample(101,35),null);
for(let i=0;i<4;i++)assert.equal(sample(102+i,12,{id:'new'}),null);
assert.equal(sample(106,35,{id:'new'}),null);
assert.equal(sample(107,35,{id:'new',age:300}),null);
assert.equal(sample(108,35,{id:'new',confirmed:false}),null);
assert.equal(sample(110,12,{id:'third'}),null);
assert.equal(sample(111,12.1,{id:'third'}),null);
assert.equal(sample(112,12.2,{id:'third'}),null);
assert(sample(113,12.3,{id:'third'}));
assert.equal(sample(116,12.6,{id:'third'}),null);
assert.equal(sample(117,12.7,{id:'third',revision:2}),null);
const calls=[];
const guide=createRefuelGuide([],call=>calls.push(call));
const cfg={refuel_guide:true,refuel:true,unit:'l',capacity:50};
function pit(id,target,fuel=12,extras={},settings=cfg,age=0){
 const stop={sid:'s',id,active:true,done:false,lap:5,capacity:50,added:0,...extras};
 const f={sid:'s',lap:5,capacity:50,pitActive:true,fuel,mono:10};
 const refuelIntent={sid:'s',lap:5,revision:9,plan_id:'B',target,unit:settings.unit};
 return guide.frame({source:'live',state:'running',f,pitStop:stop,refuelIntent},age,settings);
}
assert.equal(pit('one',35).add,23);
assert(Object.isFrozen(guide.snapshot()));assert.equal(guide.snapshot().id,'one');assert.equal(guide.snapshot().add,23);
assert.equal(calls[0].code,'fillL');assert.equal(calls[0].plan_id,'B');assert.equal(calls[0].revision,9);
assert(calls[0].valid());
pit('one',39);
assert.equal(calls.length,1);
pit('one',39,13,{added:1});
assert(!calls[0].valid());
const final=pit('one',45,34,{active:false,done:true,added:22,finalLevel:34});
assert.equal(final.target,35);assert.equal(final.deviation,-1);assert.equal(final.added,22);
assert.match(pit('large',60).text,/ёмкост/);
pit('enough',35,36);assert.equal(calls.length,1);
pit('stale',35,12,{},cfg,181);assert.equal(guide.snapshot(),null);assert.equal(calls.length,1);
pit('service',35,12,{added:1});assert.equal(calls.length,1);
const pct={...cfg,unit:'%',capacity:100};
const second=pit('two',70,12,{},pct);
assert.equal(second.add,46);assert.doesNotMatch(second.text,/литр| л/);
assert.equal(calls[1].code,'fillP');
assert.equal(pit('two',70,12,{active:false,done:true,added:0,finalLevel:12},pct).deviation,-46);
assert.equal(calls.length,2);
guide.disconnect();assert(!calls[1].valid());
(async()=>{
 const active={...cfg,laps:8,pace:100,reserve:1,rate:5,front:'RM',rear:'RM'};
 const view={config:()=>active,selected:()=>null,update(){}};
 const live=strategy.create(view,async()=>({plans:[{scenario:'laps',laps:8,stops:[{lap:5,to:35,add:20}]}]}),()=>{});
 view.onchange();
 const frame=(t,active=false)=>{
  const m={state:'running',source:'live',f:{sid:'s',lap:5,t,mono:t,total:8,fuel:12,capacity:50,pitActive:active},
   pitStop:active?{id:'new',sid:'s',lap:5,active:true}:null};
  live.frame(m,30,'dry');
  return m;
 };
 frame(79.9);await flush();
 const planned=frame(79.95).strategy;
 frame(80);await flush();
 const entry=frame(80.05,true).refuelIntent;
 assert.equal(entry.revision,planned.revision);
 assert.equal(entry.target,35);
 assert.equal(entry.plan_id,'A');
 live.disconnect();
 assert(!frame(83,true).refuelIntent);
 console.log('Refuel calibration at 10 Hz, gaps, one-shot entry, frozen revision and actual deviation OK');
})().catch(e=>{console.error(e);process.exitCode=1});

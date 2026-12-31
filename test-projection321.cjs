'use strict';
const assert=require('node:assert/strict');
const StrategyLive=require('./web/strategy-live.js');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

(async()=>{
  const config={laps:4,unit:'l',capacity:100,pace:90,rate:9,reserve:1,refuel:true};
  let latest,request;
  const view={config:()=>config,selected:()=>null,update:r=>{latest=r}};
  const live=StrategyLive.create(view,body=>{
    request=body;
    return {projection:{},plans:[{stops:[{lap:1,to:28,add:21}],scenario:'laps',laps:4}]};
  },()=>{});
  view.onchange();
  const tick=(seq,fuel,pitStop)=>live.frame({source:'live',state:'running',fraction:.5,pitStop,
    f:{car:77,lap:1,seq,mono:seq/10,sid:'s',fuel,capacity:100}},0,'dry');
  tick(1,7);
  await flush();
  const rev=latest.revision;
  tick(2,7,{sid:'s',id:'one',active:true,lap:1});
  tick(3,21,{sid:'s',id:'one',done:true,capacity:100,lap:1,entryLevel:7,finalLevel:21,measuredFlow:3});
  await flush();
  assert.deepEqual(latest.visit,{revision:rev,plan:'A',expected:21,actual:14});
  assert.equal(request.live.measuredFlow,3);
  tick(4,21,{sid:'s',id:'two',active:true,lap:1});
  tick(5,21,null);
  await flush();
  assert.equal(latest?.visit,undefined);
  console.log('Plan revision, measured flow and partial service OK');
})().catch(e=>{console.error(e);process.exitCode=1});

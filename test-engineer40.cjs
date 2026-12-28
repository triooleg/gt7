'use strict';
const assert=require('node:assert/strict');
const road=require('./web/road.js');
const sync=road.sync(180);
let now=0;
const update=(sample,base=180,auto=true)=>sync(base,auto,sample,now+=1000);
for(const n of [60,63,60,400,60,60,60])assert.equal(update(n),180);
assert.equal(update(200),180);
assert.equal(update(200),180);
assert.equal(update(200),195);
for(let i=0;i<10;i++)update(200);
assert.equal(update(200),270);
for(let i=0;i<12;i++)update(20);
assert.equal(update(20),140);
now+=13000;
assert.equal(update(null),155);
assert.equal(update(null),170);
assert.equal(update(null),180);
assert.equal(update(10,200,false),195);
assert.equal(update(20,200,false),200);
for(const base of [0,440]){
 const follow=road.sync(base);
 for(let i=0;i<14;i++){
  const actual=follow(base,true,i<3?100:base?300:5,i*1000);
  assert.ok(actual>=0&&actual<=450);
  if(i===13)assert.equal(actual,base?450:0);
 }
}
const f={lid:'a',sid:'s',car:7,t:60},t={fromStart:'a',sid:'s',locked:true,
 g:{car:7,times:[[1,100000]],duration:100},before:{time:61},delta:-1};
assert.equal(road.forecast(f,t,20),99000);
for(const bad of [{car:2},{sid:'x'},{pitActive:true},{finished:true},{lid:'b'}])
 assert.equal(road.forecast({...f,...bad},t,20),null);
for(const bad of [{wide:true},{reversed:true},{locked:false},{delta:null},{before:{time:10}}])
 assert.equal(road.forecast(f,{...t,...bad},20),null);
assert.equal(road.forecast(f,t,181),null);
console.log('Transport baseline, jitter, slew, stale samples, reset and lap forecast OK');

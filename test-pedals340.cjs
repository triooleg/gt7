'use strict';
const assert = require('node:assert/strict');
const Guide = require('./web/coach.js');
const profile = {
  car:42,version:'learned1',length:480,duration:12,
  zones:[{n:1,start:1.6,end:5.3,v:100,side:'Правый',
    marks:['brake','release','gas','full'].map((key,i)=>({key,t:2+i,s:40*(2+i),v:144}))}],
  path:Array.from({length:13},(_,i)=>[40*i,0,0,i,40*i,144])
};
const duration={brake:.5,gas:.5,full:.65,release:.7,short:.4,quick:.35};
function trace(tech,transport=.18,speed=144) {
  const guide=new Guide(profile,true), result=[], skipped=[];
  guide.onSkip=(cue,reason)=>skipped.push([cue.key,reason]);
  for(let i=18;i<105;i++) {
    const f={sid:'s',lid:'a',car:42,lap:1,t:i/20,mono:i/20,seq:i,pos:[2*i,0,0],speed,
      wheelKmh:Array(4).fill(speed),brake:0,gas:0,tech};
    const c=guide.process(f,{transport,brake:.48+transport,gas:.55+transport,full:.55+transport},
      duration,1,.04);
    if(c?.priority===4) result.push([c.key,i,c.wait]);
  }
  return {result, skipped};
}
for(const transport of [0,.18,.30]){
  const regular=trace(undefined,transport),blocked=trace({noFull:true},transport);
  assert.deepEqual(regular,trace({noFull:false},transport));
  assert.deepEqual(blocked.result,regular.result.filter(x=>x[0]!=='full'));
  assert.equal(regular.result.filter(x=>x[0]==='full').length,1);
  assert.equal(blocked.result.filter(x=>x[0]==='brake').length,1);
  assert.equal(blocked.skipped.filter(([k,r])=>k==='full'&&r==='slip').length,1);
}

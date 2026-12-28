'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');
const zone={n:1,start:6,end:11,entry:8,v:90,side:'Правый',marks:['brake','release','gas','full'].map((key,i)=>({key,t:7+i,s:(7+i)*40,v:i?90:144}))};
const g={version:'learned1',car:42,length:600,duration:15,zones:[zone],path:Array.from({length:151},(_,i)=>[i*4,0,0,i/10,i*4,144])};
function trial(speed,extra={},free=true,progress=true){
 const sim=new Guide(g,true),calls=[];
 sim.driver.progress=progress;
 const duration={r90:.6,lift:.5,release:.4,brake:.4,gas:.5,full:.5,quick:.3,short:.3};
 for(let i=0;i<145;i++){
  const t=i/20;
  const f={sid:'race',lid:'lap',lap:1,car:42,t,mono:t,pos:[t*40,0,0],seq:i,speed,brake:0,gas:100,...extra};
  const c=sim.process(f,{brake:.48,gas:.55},duration,1,.02,null,free,true);
  if(c)calls.push([c.key,t+c.wait]);
 }
 return calls;
}
const fast=trial(190);
assert.deepEqual(fast.map(c=>c[0]),['in1','lift','brake']);
assert(fast[2][1]-fast[1][1]>=1);
assert.deepEqual(fast.filter(c=>c[0]!=='lift'),trial(190,{},false));
for(const calls of [trial(144),trial(150),trial(190,{gas:0}),trial(190,{trafficConfirmed:true}),trial(190,{offTrack:true}),trial(190,{},true,false)]){
 assert(!calls.some(c=>c[0]==='lift'));
}
console.log('Forecast respects brake deadline and corrected distance');

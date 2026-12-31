'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');
const g={trackId:'ring',car:42,version:'learned1',length:480,duration:12,zones:[
 {n:1,start:1.6,end:5.3,v:100,side:'right',
  marks:['brake','release','gas','full'].map((key,i)=>({key,t:2+i,s:40*(2+i)}))}
],path:Array.from({length:13},(_,i)=>[40*i,0,0,i,40*i,144])};
const before=new Guide(g,true);
const after=new Guide({...g,duration:11.76,path:g.path.map(([x,y,z,t,s,v])=>[x,y,z,t*.98,s,v/.98])},true);
function frame(i){
 return {sid:'s',lid:'l',lap:3,seq:i,t:i/20,mono:i/20,pos:[2*i,0,0],car:42,
  speed:144,wheelKmh:[144,144,144,144],brake:0,gas:0};
}
function step(guide,i){
 return guide.process(frame(i),{brake:.48,gas:.55,full:.55},
  {brake:.5,gas:.5,full:.65,release:.7,short:.4,quick:.35},1,.04);
}
for(let i=0;i<121;i++)step(before,i);
assert(before.locked&&Math.abs(before.delta)<.001);
assert(before.sent.has('3:1:brake'));
after.adoptLap(before,frame(121));
assert(after.sent.has('3:1:brake'));
for(let i=121;i<=130;i++)assert(!step(after,i));
assert(after.locked&&Math.abs(after.delta-.13)<.001);
const other=new Guide({...g,trackId:'other'},true);
other.adoptLap(before,frame(121));
assert.equal(other.sent.size,0);
console.log('New lap guide recomputes live delta and retains prior pedal calls OK');

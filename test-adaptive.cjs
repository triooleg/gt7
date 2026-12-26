'use strict';
const assert=require('node:assert/strict');
const TrackGuide=require('./web/coach.js');
const zone={n:1,entry:6,v:90,start:2,end:9,side:'Правый',
  marks:['brake','release','gas','full'].map((key,i)=>({key,t:4+i,s:160+40*i,v:144}))};
const g={car:9,version:'learned1',length:440,duration:11,zones:[zone],
  path:Array.from({length:12},(_,i)=>[40*i,0,0,i,40*i,144])};
const guide=new TrackGuide(g,true),driver=guide.driver;
const f={car:9,speed:144,t:1,brake:0,gas:0,lap:1,fuel:20,capacity:50,tyres:[75,75,75,75]};
const plan=(p=f)=>driver.plan(zone,p,144,1,{r84:1,r87:1},new Set());
assert.equal(plan().shift,0);
assert(plan({...f,speed:164}).marks[0].s<160);
driver.surface='heavy';
assert.equal(plan().audio,'r84');
assert(plan().marks[2].s>240);
assert(plan().marks[0].s<160);
assert.equal(zone.marks[0].s,160);
driver.surface='dry';
for(let i=0;i<4;i++)driver.observe({...f,gas:100,wheelKmh:[144,144,144,190]});
assert.equal(plan().audio,'r87');
assert.equal(driver.surface,'dry');
driver.reset();
for(let i=0;i<3;i++){
  driver.heard({key:'brake'},i);
  driver.observe({...f,brake:30,mono:i+.7});
}
assert.equal(driver.correction('brake'),.12);
assert.equal(driver.correction('gas'),0);
driver.ideal={gain_ms:250,sections:[{reference_ms:6250,ms:6000,entry_kmh:90,brake_m:150,gas_m:239,full_m:282}]};
assert.equal(plan().shift,4);
assert.equal(plan().marks[2].s,239);
driver.ideal.sections[0].brake_m=163;
assert(plan().shift<0);
assert(plan({...f,speed:155}).shift>0);
driver.surface='wet';
assert(plan().shift>0&&plan().marks[2].s>240);
driver.surface='dry';
driver.progress=false;
driver.surface='heavy';driver.gripLoss=10;
assert.equal(plan({...f,speed:175}),zone);
assert.equal(driver.correction('brake'),.12);
driver.progress=true;driver.gripLoss=0;driver.surface='dry';
driver.ideal.sections[0].ms=6250;
assert.equal(plan().shift,0);
assert.equal(plan().marks[2].s,240);
driver.enabled=false;
assert.equal(plan(),zone);
assert.equal(driver.correction('brake'),0);
console.log('Speed, water, slip, reaction, sectors and original guide OK');

// Rejoining from the pits must establish a fresh lock. A passing line can
// retain a previous lock on approach, but cannot establish one on its own.
const straight={...g,path:Array.from({length:221},(_,i)=>[i*2,0,0,i*.05,i*2,144])};
const tracker=new TrackGuide(straight,true);
const tick=(i,z,extra={})=>tracker.process({...f,sid:'a',lid:'b',seq:i,pos:[i*2,0,z],t:i*.05,...extra},
  {brake:.48,gas:.55},{r90:1,brake:.45},1,.02);
tick(1,10);
assert.equal(tracker.locked,false);
let calls=[];
for(let i=2;i<80;i++){
 const cue=tick(i,Math.min(10,i*.2));
 if(cue)calls.push(cue.key);
}
assert.equal(calls.filter(k=>k==='brake').length,1);
tick(80,8,{pitActive:true});
assert.equal(tracker.locked,false);

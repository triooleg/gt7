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
driver.ideal={sections:[{entry_kmh:90,brake_m:150,gas_m:239,full_m:282}]};
assert.equal(plan().shift,4);
assert.equal(plan().marks[2].s,239);
driver.enabled=false;
assert.equal(plan(),zone);
assert.equal(driver.correction('brake'),0);
console.log('Speed, water, slip, reaction, sectors and original guide OK');

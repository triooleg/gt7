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

{
 const d=new TrackGuide(straight,true).driver;
 for(let i=0;i<3;i++){
   const at=i*2;
   d.heard({key:i?'gas':'quick'},at);
   for(let j=0;j<=4;j++)d.observe({...f,mono:at+.1*j,gas:j===4?10:0});
   d.heard({key:'full'},at+1);
   for(let j=0;j<=7;j++)d.observe({...f,mono:at+1+.1*j,gas:j===7?95:30+j*10});
 }
 assert.equal(d.correction('gas'),-.12);
 assert.equal(d.correction('full'),.12);
 assert.equal(d.correction('brake'),0);
 d.heard({key:'full'},8);
 d.observe({...f,mono:8.05,gas:100});
 d.heard({key:'full'},9);
 d.observe({...f,mono:9.05,gas:30});
 d.observe({...f,mono:9.7,gas:100});
 assert.equal(d.reactions.full.length,3);
}

function trial(profile=straight){
 const guide=new TrackGuide(profile,true);
 const cues=[],skips=[];
 guide.onSkip=(c,reason)=>skips.push(c.key+':'+reason);
 function frame(i,overrides={},age=.02){
   const c=guide.process({...f,sid:'a',lid:'b',seq:i,pos:[i*2,0,0],t:i*.05,mono:i*.05,...overrides},
    {brake:.48,gas:.43,full:.67},{r90:1,brake:.45,quick:.2,gas:.3,full:.4},1,age);
   if(c)cues.push(c);
   return guide.locked;
 }
 for(let i=50;i<=60;i++)frame(i);
 assert(guide.locked);
 return {guide,frame,cues,skips};
}
{
 const {frame,cues}=trial();
 assert(!frame(61,{},.2));
 assert(!frame(66));
 assert(!frame(67));
 assert(frame(68));
 for(let i=69;i<=145;i++)frame(i);
 assert.deepEqual(cues.filter(c=>c.priority===4).map(c=>[c.key,c.lead]),
   [['brake',.48],['gas',.43],['full',.67]]);
}
{
 const {frame,cues,skips}=trial();
 for(let i=61;i<=68;i++)frame(i);
 frame(72); // Still tracking but even the jitter allowance has elapsed.
 assert(skips.includes('brake:late'));
 assert(!cues.some(c=>c.key==='brake'));
}
{
 const {frame}=trial();
 assert(!frame(66)); // no packets for 300 ms
 assert(!frame(67));
 assert(frame(68));
 assert(!frame(69,{pos:[136,0,0]})); // frozen pose
 assert(!frame(70));
 assert(!frame(71));
 assert(frame(72));
}
for(const [fault,offset] of [[{pitActive:true},0],[{gear:'R'},0],[{},8],[{state:'paused'},0]]){
 const {frame}=trial();
 assert(!frame(61,fault,offset ? .3 : .02));
 for(let i=62;i<=66;i++)assert(!frame(i,{pos:[i*2+offset,0,0]}));
}
{
 const {guide,frame}=trial();
 guide.driver.reactions.full.push(.7);
 frame(61,{gear:'R'});
 assert.deepEqual(guide.driver.reactions.full,[]);
 guide.driver.reactions.full.push(.6);
 frame(62,{sid:'next'});
 assert.deepEqual(guide.driver.reactions.full,[]);
}
{
 // A jittery reference clock is tolerable only with independent geometric support.
 const path=straight.path.map((p,i)=>i<61?p:[...p.slice(0,3),p[3]+.2,...p.slice(4)]);
 assert(trial({...straight,path}).frame(61));
 assert(!trial({...straight,path}).frame(61,{pos:[126,0,0]}));
}
for(const [age,allowed] of [[.04,true],[.08,false]]){
 const {frame,cues}=trial();
 frame(61,{},.25);
 frame(68);frame(69);frame(70,{},age);
 assert.equal(cues.some(c=>c.key==='brake'),allowed);
}
{
 const {guide,frame}=trial();
 guide.driver.slipUntil=6;
 frame(61,{},.2);
 frame(62);frame(63);frame(64);
 assert.equal(guide.driver.slipUntil,6);
}
console.log('Independent throttle thresholds, transient recovery, lock and deadlines OK');

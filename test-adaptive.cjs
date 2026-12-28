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

// A light brake and a release are different reactions. Use pressure loss
// from the local peak, not zero pressure at the end of the corner.
{
 const d=new TrackGuide(g,true).driver;
 for(let i=0;i<3;i++){
   const t=i*3;
   d.heard({key:'soft'},t);
   d.observe({...f,mono:t+.3,brake:15});
   d.heard({key:i?'release':'short'},t+1,{brake:70});
   for(let j=0;j<=7;j++)d.observe({...f,mono:t+1+.1*j,brake:j===7?59:69});
 }
 assert.equal(d.correction('soft'),-.12);
 assert.equal(d.correction('release'),.12);
 assert.equal(d.correction('brake'),0);
 d.heard({key:'release'},11,{brake:80});
 d.observe({...f,mono:10.9,brake:40});
 d.observe({...f,mono:11.5,brake:0});
 assert.equal(d.reactions.release.length,3);
 d.heard({key:'quick'},12);
 d.observe({...f,mono:12.4,gas:70,brake:75});
 assert.equal(d.reactions.gas.length,0);
 d.observe({...f,mono:12.5,gas:0,brake:45});
 d.observe({...f,mono:12.6,gas:30,brake:0});
 assert.equal(d.reactions.gas.length,1);
 assert(Math.abs(d.reactions.gas[0]-.6)<.001);
 d.heard({key:'full'},13);
 for(let j=0;j<6;j++)d.observe({...f,mono:13.2+j*.1,gas:100,brake:j?0:55});
 assert.equal(d.pending,null);
 assert.equal(d.reactions.full.length,0);
}

// Rejoining from the pits must establish a fresh lock. A passing line can
// retain a previous lock on approach, but cannot establish one on its own.
const straight={...g,path:Array.from({length:221},(_,i)=>[i*2,0,0,i*.05,i*2,144])};
// Compare the actual crossings to the reference, never the previous lap.
function exitFeedback(delta,freeAt=9.7,drop=false){
 const track=new TrackGuide(straight),out=[];
 for(let i=1;i<=220;i++){
  const position=i*.05,time=position*(1+delta/(zone.end-zone.start));
  const frame={...f,sid:'race',lid:'lap',seq:i,total:1,gas:100,pos:[i*2,0,0],t:time,mono:time};
  const cue=track.process(frame,{brake:.48,gas:.55},{brake:.45},1,drop&&i===100 ? .3 : .02,
    null,false,position>=freeAt);
  if(cue?.priority===1)out.push([cue.detailKey||cue.key,i]);
 }
 return out;
}
assert.deepEqual(exitFeedback(.106),[['lost1',194]]);
assert.deepEqual(exitFeedback(-.22),[['win2',194]]);
assert.deepEqual(exitFeedback(.04),[['same',194]]);
assert.deepEqual(exitFeedback(1.21),[['plus12',194]]);
assert.deepEqual(exitFeedback(-1.02),[['minus10',194]]);
assert.deepEqual(exitFeedback(.106,11.5),[],'never replay a stale result');
assert.deepEqual(exitFeedback(.106,9.7,true),[],'no timing across an interrupted trace');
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

// Rejoin well below flying-lap speed. Wide samples may establish the
// direction, but the first actionable frame must be inside the normal gate.
const outZone={...zone,start:2.6,end:9.7,v:133,entry:4.4,marks:zone.marks.map((m,i)=>{
 const s=[200,276,313,343][i];
 return {...m,s,t:s/60,v:[224,110,82,82][i]};
})};
const outProfile={...g,duration:20,length:1200,zones:[outZone],
 path:Array.from({length:601},(_,i)=>[2*i,0,0,i/30,i*2,216])};
function rejoin({observed=true,exit=false,surface='dry',age=.04,brake=0,gas=100,
                 speed=154,delay=0,progress=true,pit=false,offset=8.98}={}){
 const guide=new TrackGuide(outProfile,true),calls=[];
 guide.driver.surface=surface;
 guide.driver.progress=progress;
 for(let i=-7;i<=19;i++){
   const t=7.57+i*.05,z=offset-.1*i;
   const car={...f,sid:'p',lid:'out',t,mono:t,seq:50+i,lap:5,gas,brake,speed,
     pos:[200+delay+i*speed/72,0,z],pitActive:pit||observed&&i===-7,pitExit:exit};
   const c=guide.process(car,{brake:.6,gas:.55},{brake:.46,release:.85,short:.6},1,age);
   if(z>9||car.pitActive)assert(!guide.locked);
   if(c?.key==='brake')calls.push({...c,start:t+age+c.wait});
 }
 return calls;
}
for(const options of [{},{observed:false,exit:true}]){
 const calls=rejoin(options);
 assert.equal(calls.length,1);
 const [c]=calls;
 assert(c.wait>=0&&c.start+c.lead<8.55);
 assert(c.target>outZone.marks[0].t&&c.target<outZone.entry);
 assert(c.target*60<=200+.6*(264-200));
}
for(const options of [{observed:false},{brake:15},{brake:3},{gas:0},{pit:true},{speed:220},
 {speed:130},{progress:false},{surface:'wet'},{delay:15},{age:.18},{offset:12}]){
 assert.deepEqual(rejoin(options),[],JSON.stringify(options));
}
assert.equal(outZone.marks[0].s,200);
console.log('Confirmed pit exit, convergence, braking reserve and late suppression OK');

// The reference warning belongs between the speed preview and the brake, never in the exit report.
function longRun({rate=1,hold=2,free=true,clip=1.15,practice,early=false,entry=1,introFree=true}={}){
 const marks=zone.marks.map((m,i)=>{
  const t=[7,7+hold,9.3,9.6][i];
  return {...m,t,s:40*t};
 });
 const profile={...straight,zones:[{...zone,start:6,end:10,entry:9,marks}]};
 const guide=new TrackGuide(profile,false),result=[];
 const lengths={r90:entry,brake:.45,release:.4,short:.25,quick:.2,gas:.3,full:.4,tiplong:clip};
 for(let i=0;i<145;i++){
  const t=i*.05;
  const c=guide.process({...f,sid:'a',lid:'b',seq:i,pos:[i*2,0,0],t,mono:t,total:1,brake:early&&t>=3?40:0},
    {brake:.48,gas:.43,full:.67},lengths,rate,.02,practice,free,introFree);
  if(c)result.push({key:c.key,start:t+.02+c.wait});
 }
 return result;
}
for(const rate of [.85,1,1.2]){
 const calls=longRun({rate});
 assert.deepEqual(calls.map(c=>c.key),['in1','tiplong','brake']);
 const lead=calls[2].start-calls[1].start;
 assert(lead<=2.8&&lead>=1.15/rate+.5);
 assert.deepEqual(calls.filter(c=>c.key!=='tiplong'),longRun({rate,free:false}));
}
for(const options of [{hold:1.4},{clip:3},{early:true},{free:false},{practice:{n:1,mode:'tones'}},
                      {practice:{n:1,mode:'silent'}},{practice:{n:1,mode:'voice',detail:'minimal'}}]){
 assert(!longRun(options).some(c=>c.key==='tiplong'));
}

for(const rate of [.8,1,1.4]){
 const [entry,brake]=longRun({hold:1,rate,entry:1.6});
 assert.equal(entry.key,'in1');
 assert.equal(brake.key,'brake');
 assert(brake.start-entry.start<=3.2&&brake.start-entry.start>=1.6/rate+.4);
 const [first,warning,stop]=longRun({rate,entry:1.6});
 assert.equal(warning.key,'tiplong');
 assert(warning.start-first.start>=1.6/rate+.4);
 assert(stop.start-warning.start>=1.15/rate+.5);
}
for(const options of [{entry:6},{introFree:false}]){
 const calls=longRun(options);
 assert(!calls.some(c=>c.key==='in1'));
 assert(calls.some(c=>c.key==='brake'));
}

// A busy channel can postpone speech, never a brake-plan decision.
{
 const guide=new TrackGuide(straight,true);
 for(let i=0;i<35;i++){
  const t=i*.05;
  guide.process({...f,sid:'a',lid:'b',total:1,seq:i,t,mono:t,pos:[40*t,0,0]},
   {brake:.48,gas:.55},{r90:1,brake:.45},1,.02,null,false,false);
 }
 assert(guide.sent.has('1:entryPlan1'));
 assert(!guide.sent.has('1:in1'));
}

// Brake training is local to a comparable turn and can move the cue in either direction.
{
 const driver=new TrackGuide(straight,true).driver;
 const target=(lap,extra={})=>driver.plan(zone,{...f,lap,mono:100,...extra},144,1,{},new Set());
 function observe(lap,{press=3.9,entry=84,exit=144,loss=.12,gap=false}={}){
  let prev;
  for(let i=38;i<=181;i++){
   const time=i*.05,elapsed=time+Math.max(0,time-zone.start)*loss/(zone.end-zone.start);
   const p={time,elapsed,s:40*time,offset:0,brake:time>=press&&time<5?80:0,
    speed:Math.abs(time-zone.entry)<.1?entry:time>8.8?exit:144};
   if(prev)driver.measure(zone,{...f,lap,t:elapsed,mono:elapsed,brake:p.brake,offTrack:gap&&i===100},prev,p);
   prev=p;
  }
 }
 driver.tyreChange('first');
 target(1);observe(1);
 const later=target(2);
 assert(later.shift<0&&later.shift>=-2);
 assert.equal(later.marks[2].s,zone.marks[2].s);
 assert(target(2,{speed:160}).shift>0);
 driver.gripLoss=6;assert(target(2).shift>0);driver.gripLoss=0;
 driver.coldUntil=105;assert.equal(target(2).shift,0);driver.coldUntil=0;
 assert.equal(target(2,{pitExit:true}).shift,0);
 assert.equal(target(2,{trafficConfirmed:true}).shift,0);
 target(2);observe(2,{loss:.06});
 assert(target(3).shift<later.shift);
 observe(3,{loss:.01,exit:137});
 assert.equal(target(4).shift,0,'worse exit cancels a trial despite time gain');
 observe(4,{press:4.15,entry:99,exit:138});
 assert(target(5).shift>0,'late braking with exit loss calls for an earlier cue');
 observe(5,{loss:.25});
 assert.equal(target(6).shift,0);
 observe(6,{gap:true});assert.equal(target(7).shift,0);
 observe(7);assert(target(8).shift<0);
 driver.tyreChange('next');assert.equal(target(8).shift,0);
 observe(8);driver.progress=false;assert.equal(target(9),zone);
}
console.log('Turn feedback, traction guards, rollback and stability PASS');

// The first turn costs 100 ms, but earns 400 ms in the next. Keep the pass
// intact even when the server finishes another calculation mid-combination.
{
 const second={...zone,n:2,start:10,end:16,entry:13,
   marks:zone.marks.map(m=>({...m,s:m.s+280,t:m.t+7}))};
 const pair={...straight,zones:[zone,second],length:800,duration:20,
   path:Array.from({length:401},(_,i)=>[i*2,0,0,i*.05,i*2,144])};
 const guide=new TrackGuide(pair,true),d=guide.driver;
 const ideal={gain_ms:300,chains:[{first:1,last:2,gain_ms:300}],sections:[
  {entry_kmh:90,brake_m:158,gas_m:242,full_m:282,reference_ms:9000,ms:9100},
  {entry_kmh:90,brake_m:439,gas_m:521,full_m:561,reference_ms:11000,ms:10600}]};
 d.ideal=ideal;
 d.trials.set(1,{lap:0,next:-2});
 const one=d.plan(zone,f,144,1,{},new Set());
 assert.equal(one.shift,2);
 assert.equal(one.marks[2].s,242);
 d.ideal={...ideal,sections:[ideal.sections[0],{...ideal.sections[1],brake_m:437}]};
 assert.equal(d.plan(second,f,144,10,{},new Set()).shift,1);
 assert.equal(d.plan(second,{...f,trafficConfirmed:true},144,10,{},new Set()).shift,0);
 d.progress=false;assert.equal(d.plan(zone,f,144,1,{},new Set()),zone);
 d.progress=true;d.ideal=ideal;
 const feedback=[];
 for(let i=0;i<370;i++){
  const t=i*.05,elapsed=t+Math.max(0,Math.min(.2,(t-2)/35))-Math.max(0,Math.min(.4,(t-10)/15));
  const cue=guide.process({...f,sid:'s',lid:'l',total:1,seq:i,t:elapsed,mono:elapsed,
    gas:100,pos:[40*t,0,0]}, {brake:.48,gas:.55},{r90:1,brake:.45},1,.02);
  if(cue?.priority===1)feedback.push([cue.zone,cue.key]);
 }
 assert.deepEqual(feedback,[[2,'win2']]);
}
console.log('Linked entry sacrifice, locked source and combined feedback OK');

// Relative axle indices are independent of speech latency and driver reaction.
{
 const d=new TrackGuide(straight,true).driver;
 const car={...f,lap:5,sid:'test',mono:110};
 const stint={sid:'test',setId:2,surface:'dry',loss:null};
 const condition={sid:'test',lap:5,setId:2,surface:'dry',front:100,rear:100,
   zones:8,laps:4,confidence:'high'};
 const update=(extra={},status={})=>{
  d.setGrip({...stint,...status,condition:{...condition,...extra}},car);
  return d.plan(zone,car,144,1,{r84:1,r87:1},new Set());
 };
 const normal=update(),front=update({front:92});
 assert.equal(normal.v,90);assert.equal(front.v,84);
 assert.ok(front.shift>normal.shift);
 assert.equal(front.marks[2].s,zone.marks[2].s);
 assert.equal(update({front:92},{loss:8}).shift,front.shift);
 const rear=update({rear:94,confidence:'medium'});
 assert.ok(rear.marks[2].s>zone.marks[2].s);
 assert.ok(rear.marks[3].s-zone.marks[3].s>rear.marks[2].s-zone.marks[2].s);
 assert.equal(d.canAdvance(car,{}),false);
 for(const bad of [{lap:4},{sid:'other'},{setId:1},{surface:'wet'},{confidence:'low'},{zones:1},{laps:2}]){
   const p=update({front:90,rear:90,...bad});
   assert.equal(p.shift,normal.shift);
   assert.equal(p.marks[3].s,zone.marks[3].s);
 }
 assert.equal(update({rear:90},{confirm:true}).marks[2].s,zone.marks[2].s);
 d.progress=false;
 assert.equal(update({front:88,rear:90}),zone);
}
console.log('Axle-specific braking, progressive throttle and stale set guards OK');

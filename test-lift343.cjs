'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');
const Approach=require('./web/approach.js');
const duration={brake:.38,soft:.4,gas:.4,full:.55,release:.44,short:.3,quick:.3,tiplong:1.2};
const profile={version:'learned1',car:42,reference:'one',trackId:'ring',
 path:Array.from({length:321},(_,i)=>[i*4,0,0,i/10,i*4,144]),length:1280,duration:32,
 zones:[{n:1,start:19.3,end:26,v:139,side:'right',entry:21,
  marks:['brake','release','gas','full'].map((key,i)=>({key,v:144,t:20+[0,1.8,3,4][i],s:40*(20+[0,1.8,3,4][i])}))}]};
function run(guide,lap,transport=0,mode='lift'){
 const keys=[],skips=[];
 guide.onSkip=(cue,why)=>skips.push([cue.key,why]);
 for(let i=0;i<560;i++){
  const t=i/20;
  const gas=mode==='flat'||t<19.7||t>24?100:t>23?50:5;
  const speed=mode==='fast'?154:mode==='badExit'&&t>25?132:144;
  const f={sid:mode==='new'?'race2':'race',lid:'lap'+lap,car:42,lap,t,mono:lap*32+t,seq:lap*1000+i,
   pos:[2*i,0,0],speed,gas,brake:mode==='brake'&&t>=20&&t<=21.9?65:0,
   offTrack:mode==='off'&&t>22&&t<22.3};
  const c=guide.process(f,{transport,brake:.48+transport,gas:.55+transport,full:.55+transport},
   duration,1,.04,null,true,true);
  if(c)keys.push(c.key);
  if(mode==='jitter'&&(c?.key==='quick'||c?.key==='gas')){
   const deadline=guide.gasEnd;
   assert(deadline.at>f.mono);
   guide.process({...f,pos:null},{transport},duration,1,.04);
   assert(!guide.locked);
   assert.equal(guide.gasEnd,deadline);
  }
 }
 assert.equal(new Set(keys).size,keys.length);
 return {keys,skips};
}
function prepared(transport=0){
 const guide=new Guide(profile,true);
 for(const lap of [1,2])assert(run(guide,lap,transport).keys.includes('brake'));
 return guide;
}
for(const transport of [0,.18,.30]){
 const interrupted=new Guide(profile,true);
 const resumed=run(interrupted,1,transport,'jitter').keys;
 assert(resumed.some(k=>k==='quick'||k==='gas')&&resumed.includes('full'));
 interrupted.reset();
 assert.equal(interrupted.gasEnd,null);
 const guide=prepared(transport);
 const {keys,skips}=run(guide,3,transport);
 assert(!keys.some(k=>['tiplong','brake','release','short'].includes(k)));
 assert.deepEqual(skips.filter(([,reason])=>reason==='lift'),[['brake','lift'],['release','lift']]);
 assert(keys.includes('gas')&&keys.includes('full'));
 run(guide,4,transport,'brake');
 assert(run(guide,5,transport).keys.includes('brake'));
}
for(const mode of ['flat','off','badExit','brake']){
 const guide=new Guide(profile,true);
 run(guide,1);run(guide,2,0,mode);
 assert(run(guide,3).keys.includes('brake'),mode);
}
for(const mode of ['new','fast','wet','stable','tyres']){
 const guide=prepared();
 if(mode==='wet')guide.driver.surface='wet';
 if(mode==='stable')guide.driver.progress=false;
 if(mode==='tyres')guide.driver.tyreChange(2);
 assert(run(guide,3,0,mode).keys.includes('brake'),mode);
}
for(const mode of ['same','otherTrack','otherSide','otherCar','distance']){
 const old=prepared(),g=JSON.parse(JSON.stringify(profile));
 g.reference='two';
 if(mode==='otherTrack')g.trackId='other';
 if(mode==='otherSide')g.zones[0].side='left';
 if(mode==='otherCar')g.car=43;
 if(mode==='distance')g.zones[0].marks[0].s+=70;
 const next=new Guide(g,true);
 next.adoptLap(old,{sid:'race',lid:'lap3',lap:3,car:g.car});
 assert.equal(next.driver.habits.coasts.has(1),mode==='same');
 if(mode==='same'){
  const {keys,skips}=run(next,3);
  assert(!keys.some(k=>['brake','release','short','tiplong'].includes(k)));
  assert.deepEqual(skips.filter(([,why])=>why==='lift'),[['brake','lift'],['release','lift']]);
  assert(keys.includes('gas')&&keys.includes('full'));
 }
}
for(const mode of ['cold','wet','worn','newSet','differentSession','stable']){
 const old=prepared(),next=new Guide({...profile,reference:'new'},true);
 if(mode==='cold')old.driver.coldUntil=130;
 if(mode==='wet')old.driver.surface='wet';
 if(mode==='worn')old.driver.gripLoss=7;
 if(mode==='stable')next.driver.progress=false;
 next.adoptLap(old,{sid:mode==='differentSession'?'other':'race',lid:'lap3',lap:3,car:42});
 if(mode==='newSet')next.driver.tyreChange(2);
 assert(run(next,3).keys.includes('brake'),mode);
}
{
 const trainer=prepared();
 trainer.lid='lap3';trainer.before={time:9};trainer.index=90;trainer.quiet=false;
 const m={source:'live',state:'running',f:{sid:'race',lid:'lap3',lap:3,speed:144,t:9,car:42,brake:0}};
 const view=Approach.create(()=>assert.fail('unexpected braking preview'));
 const z=JSON.parse(JSON.stringify(profile.zones[0]));z.marks[0].key='soft';
 trainer.g={...profile,zones:[z]};
 assert.equal(view.frame(m,trainer,50),'');
}
console.log('Lift-only adaptation, resets, guide migration and relay deadlines OK');

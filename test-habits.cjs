'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');
const Approach=require('./web/approach.js');
const road=require('./web/road.js');
const marker=(key,t,v)=>({key,t,s:t*40,v});
const z={n:1,v:110,start:19,entry:21,end:25,marks:[
  marker('brake',20,144),marker('release',21.2,110),marker('gas',22,110),marker('full',23,125)]};
const g={path:Array.from({length:321},(_,i)=>[i*4,0,0,i/10,i*4,144]),
  duration:32,length:1280,car:7,reference:'test',zones:[z]};
const driver=()=>new Guide(g,true).driver;
{
  const d=driver();
  d.reactions.full=Array(6).fill(.55);
  for(const lap of [1,2,2,3]){
    d.heard({key:'full',zone:1,lap},10*lap);
    d.observe({lap,mono:10*lap+.65,t:22,gas:97,brake:0});
    if(lap<3)assert.equal(d.turnAdjustment(1,'full'),0);
  }
  assert(Math.abs(d.turnAdjustment(1,'full')-.05)<.001);
  for(const key of ['gas','brake'])assert.equal(d.turnAdjustment(1,key),0);
  assert.equal(d.turnAdjustment(2,'full'),0);
  d.tyreChange(2);
  assert.equal(d.turnAdjustment(1,'full'),0);
}
{
  const d=driver(),h=d.habits;
  for(let lap=1;lap<=3;lap++){
    h.record(1,{lap,press:-6,entry:-4,loss:.24,exit:-1});
    h.record(2,{lap,throttle:7,loss:.32,exit:-3});
    h.record(3,{lap,lifts:2,loss:.17,exit:-3});
    h.begin(lap+1);
    if(lap<3)assert.equal(h.goal,null);
  }
  assert.deepEqual([...h.history.values()].map(a=>a[0].style),['earlyBrake','lateGas','corrections']);
  assert.equal(h.goal.n,2);
  for(let lap=4;lap<=6;lap++){
    h.record(2,{lap,throttle:2,loss:.1,exit:0});
    h.record(3,{lap,lifts:2,loss:.4,exit:-3});
    h.begin(lap+1);
    if(lap<6)assert.equal(h.goal.streak,lap-3);
  }
  assert.equal(h.completed.get(2),6);
  assert.equal(h.goal.n,3);
  d.clearTrials();
  assert.equal(d.habits.goal,null);
}
{
  const d=driver(),calls=[];
  const view=Approach.create((keys,kind,text,f,valid,life,ready)=>calls.push({keys,ready,valid}));
  const f={sid:1,lid:4,lap:4,speed:144,t:9,car:7};
  const t={g,driver:d,locked:true,index:90,sid:1,lid:4,before:{time:9}};
  const m={source:'live',state:'running',f};
  for(let lap=1;lap<=3;lap++)d.habits.record(1,{lap,lifts:2,loss:.25,exit:-3});
  d.habits.begin(4);
  assert.equal(view.frame(m,t,80),'Открывай газ плавнее.');
  assert.match(m.turnTime,/0\/3/);
  assert.deepEqual(calls[0].keys,['tipgassmooth']);
  assert(calls[0].ready(2)&&!calls[0].ready(4));
  t.quiet=true;view.frame(m,t,80);
  assert(!calls[0].valid());
  t.quiet=false;view.frame(m,t,80);
  assert.equal(calls.length,1);
  f.trafficConfirmed=true;
  assert.equal(view.frame(m,t,80),'');
}
function trace(d,lap,hazard){
  let a;
  for(let i=378;i<=500;i++){
    const t=i/20;
    const b={time:t,elapsed:t,s:t*40,speed:144,offset:0,
      brake:t>=20&&t<21?70:0,gas:t>=22?65:0};
    const wheels=[144,144,144,144];
    if(hazard==='lock'&&b.brake)wheels[0]=100;
    if(hazard==='spin'&&b.gas)wheels[2]=184;
    if(hazard==='noise'&&i===444)wheels[2]=184;
    if(a)d.habits.sample(z,{...b,lap,wheelKmh:wheels},a,b,d);
    a=b;
  }
}
for(const hazard of ['lock','spin','noise']){
  const d=driver();
  const plan=lap=>d.plan(z,{lap,speed:144,brake:0,gas:100,t:15,mono:lap*32+15},144,15,{},new Set());
  trace(d,1,hazard);
  assert.equal(plan(2).v,110);
  trace(d,2,hazard);
  const next=plan(3);
  assert.equal(next.v,hazard==='lock'?107:110);
  assert.equal(next.marks[3].s>z.marks[3].s,hazard==='spin');
  trace(d,3,'clean');
  assert.equal(plan(4).v,110);
  assert.equal(plan(4).marks[3].s,z.marks[3].s);
}
console.log('Independent full-throttle reaction, driver habits, one objective, safe previews and grip recovery OK');

// Optional private replay. The 2 s clip is a timing probe, not captured speech.
// Supply frames.json guide.json durations.json. No locations or driver IDs logged.
if(process.argv.length===5){
  const read=p=>JSON.parse(require('node:fs').readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const [{samples},guide,duration]=process.argv.slice(2).map(read);
  const stats={frames:samples.length,phases:3,pedals:0,previews:0,overlaps:0};
  for(let offset=0;offset<3;offset++){
    const trainer=new Guide(guide,true),d=trainer.driver;
    let pending=null,busy=-Infinity,previewEnd=-Infinity;
    const view=Approach.create((keys,kind,text,f,valid,life,ready)=>pending={valid,ready});
    for(let i=offset;i<samples.length;i+=3){
      const f=samples[i],lead={transport:.18,autoGas:true};
      for(const key of ['brake','soft','release','gas','full'])
        lead[key]=(['gas','full'].includes(key)?.55:.48)+lead.transport+d.correction(key);
      const cue=trainer.process(f,lead,duration,1,.08);
      if(cue?.priority===4){
        const start=f.mono+.08+cue.wait;
        if(start<previewEnd)stats.overlaps++;
        stats.pedals++;
        d.heard(cue,start+lead.transport,f);
        busy=start+duration[cue.key]+.4;
      }
      view.frame({f,source:'live',state:'running'},trainer,80);
      if(pending?.valid()&&busy<=f.mono&&trainer.radioRoom>=2.4&&
         road.open(f,trainer,2.4)&&pending.ready(2)){
        pending=null;stats.previews++;
        previewEnd=f.mono+.08+2;
        busy=previewEnd+.4;
      }
    }
  }
  console.log(stats);
  assert(stats.pedals>0&&stats.overlaps===0);
}

'use strict';
const assert=require('node:assert/strict');
const Approach=require('./web/approach.js');

function fixture(loss=213,code='brake_earlier'){
  const calls=[];
  const view=Approach.create((keys,kind,text,f,valid,life,ready,meta)=>{
    assert.equal(kind,'corner');
    calls.push({keys,text,valid,ready,meta});
  });
  const f={sid:'race',lid:'lap4',lap:4,car:10,speed:130,t:3,mono:30};
  const m={source:'live',state:'running',f,stint:{front:'RM',rear:'RM'}};
  const zone=(n,t)=>({n,marks:[{t,key:'brake'},{t:t+2},{t:t+3},{t:t+4}]});
  const g={reference:'best',car:10,path:[[0,0,0,0,0,130]],zones:[zone(1,20),zone(2,40)]};
  const driver={surface:'dry',plans:{}};
  const trainer={sid:f.sid,lid:f.lid,g,driver,before:{},locked:true,index:0};
  const lap={sid:f.sid,lid:f.lid,car:f.car,lap:f.lap};
  const row={n:1,kind:'corner',ms:5742,ref_ms:5742-loss,loss_ms:loss,quality:.9,code,confirmations:3};
  const r={sid:f.sid,lid:'lap3',reference:'best',surface:'dry',tyres:['RM','RM'],quality:.95,rows:[row]};
  function frame(t,age=0,focus=null){
    trainer.before.time=t;
    return view.frame(m,trainer,age,focus);
  }
  return {view,calls,m,f,g,trainer,driver,r,row,frame,load:(valid=()=>true)=>view.load(r,lap,valid)};
}
{
  const q=fixture();
  q.load();
  assert.equal(q.frame(1),'');
  assert.equal(q.calls.length,0);
  q.frame(2);
  const a=q.calls[0];
  assert.deepEqual(a.keys,['tipbrakeearlier']);
  assert.deepEqual(a.meta.options.map(o=>o.mask),[4]);
  assert.equal(a.meta.zone,1);
  assert.equal(a.meta.tip,'brake_earlier');
  assert.equal(a.meta.timeMs,5742);assert.equal(a.meta.deltaMs,213);
  assert(a.valid()&&!a.ready(.5),'prefetch may not speak immediately');
  assert.equal(q.frame(9),'Начни тормозить чуть раньше.');
  assert.equal(q.m.turnTime,'5,742 с · Δ +0,213 с');
  assert(a.ready(3.5)&&!a.ready(3.6));
  q.frame(10,120);
  assert(!a.ready(2.4)&&a.ready(2.2),'include telemetry delay');
  q.driver.plans[1]={lap:4,surface:'dry',marks:[{t:19}]};
  q.frame(10);
  assert(!a.ready(2.2),'adaptive braking point moves the deadline');
  q.frame(12);
  assert(!a.valid());
  assert.equal(q.frame(15),'');
  assert(q.m.turnTime,'timing remains visible during the normal introduction');
  q.frame(20);assert.equal(q.m.turnTime,'');
  q.frame(23);assert.equal(q.calls.length,1);
}
{
  const q=fixture();
  q.g.zones[0].marks[1].t=20.5;
  q.frame(3);q.load();q.frame(4);
  assert(!q.calls[0].valid());
  assert.deepEqual(q.calls[1].keys,['tipbrakeearlier']);
  q.frame(7);assert(q.calls[1].ready(5.5));
  q.load();q.frame(8);assert.equal(q.calls.length,2);
}
{
  const q=fixture(-1189,null);
  q.load();q.frame(10);
  assert.equal(q.m.turnTime,'5,742 с · Δ −1,189 с');
  assert.equal(q.calls.length,0,'no previous result on the radio');
  q.m.stint.front='RH';q.frame(10);
  assert.equal(q.m.turnTime,'');
}
{
  const q=fixture();
  assert.equal(q.frame(10),'');
  assert.equal(q.calls.length,0,'no long-brake warning on exit from previous turn');
  q.g.zones[0].marks[1].t=20.5;q.g.zones[1].marks[1].t=40.5;
  q.trainer.lid=q.f.lid='next';
  q.frame(10);
  assert.deepEqual(q.calls[0].keys,['tipshort']);
  q.frame(25,0,1);assert.equal(q.calls.length,1);
  q.frame(25,0,2);assert.equal(q.calls.length,2);
  q.frame(30,0,2);assert(q.calls[1].ready(2));
  q.trainer.reversed=true;q.frame(31);
  assert(!q.calls[1].valid());
}
for(const change of [q=>q.m.state='pause',q=>q.f.finished=true,q=>q.m.source='demo',
    q=>q.m.pitStop={active:true},q=>q.trainer.locked=false,q=>q.trainer.wide=true,
    q=>q.f.lid='lap5',q=>q.f.sid='another',q=>q.f.car=11]){
  const q=fixture();q.load();q.frame(9);
  change(q);assert.equal(q.frame(10),'');
  assert(!q.calls[0].valid());assert.equal(q.m.turnTime,'');
}
for(const change of [q=>q.driver.slipUntil=10,q=>q.driver.coldUntil=40,
    q=>q.driver.gripLoss=6,q=>q.driver.surface=q.r.surface='wet',q=>q.row.confirmations=2]){
  const q=fixture(0,'brake_later');
  change(q);q.load();q.frame(10);
  assert.equal(q.calls.length,0);assert(q.m.turnTime);
}
{
  const q=fixture(-105);
  let active=true;
  q.load(()=>active);q.frame(9,181);assert.equal(q.calls.length,0);
  q.frame(9);assert.equal(q.calls[0].keys[0],'tipbrakeearlier');
  active=false;assert(!q.calls[0].ready(1));
}
for(const change of [q=>q.row.reason='gap',q=>q.row.quality=.5,q=>q.row.kind='fast',q=>q.row.loss_ms=null]){
  const q=fixture();change(q);q.load();q.frame(9);
  assert.equal(q.calls.length,0);assert.equal(q.m.turnTime,'');
}
function measure(interrupt=()=>{}){
  const q=fixture();
  q.g.zones[0].start=19.35;q.g.zones[0].end=24.15;
  const {f,trainer}=q;
  for(let i=0;i<55;i++){
    f.seq=i;f.t=19+i*.11;f.mono=80+i*.11;
    if(i===20)interrupt(q);
    q.frame(19+i*.1);
    q.m.state='running';trainer.locked=true;f.pitActive=false;
  }
  trainer.lid=f.lid='next';f.lap++;f.t=8;f.mono+=120;f.seq++;
  q.frame(8);
  return q;
}
{
  const q=measure();
  assert.equal(q.m.turnTime,'≈ 5,280 с · Δ +0,480 с');
  assert.equal(q.calls.length,0,'measured previous split is visual only');
  q.view.load(q.r,q.f,()=>true);q.frame(9);
  assert.equal(q.m.turnTime,'5,742 с · Δ +0,213 с','server row supersedes the local estimate');
  q.trainer.lid=q.f.lid='third';q.f.lap++;q.frame(10);
  assert.equal(q.m.turnTime,'','no carryover beyond the next lap');
}
for(const change of [q=>q.m.state='pause',q=>q.f.pitActive=true,q=>q.trainer.locked=false,
    q=>q.f.t+=.35,q=>q.f.mono+=.45,q=>q.g.reference='other',q=>q.m.stint.setId=2]){
  assert.equal(measure(change).m.turnTime,'');
}
{
  const q=fixture();
  q.load();q.frame(3);
  const a=q.calls[0];
  q.load();q.frame(3.1);
  assert.equal(q.calls.length,1,'duplicate report must reuse the queued clips');
  assert(a.valid());
  q.frame(4.5);
  assert(a.ready(2.5,4));
  q.frame(5,240);
  assert(!a.valid()&&!a.ready(1,4)&&a.meta.keep());
  q.trainer.locked=false;
  q.frame(5.1);
  assert(!a.valid()&&a.meta.keep());
  q.trainer.locked=true;
  q.frame(5.2);
  assert(a.valid()&&a.ready(2.5,4));
  q.frame(9.1);
  assert(a.ready(1,4)&&!a.ready(3.5,4));
  q.frame(12.6);assert(!a.valid()&&!a.meta.keep());
  assert.equal(q.calls.length,1);
}
for(const change of [q=>q.trainer.reversed=true,q=>q.f.gear='R',q=>q.m.state='pause',
    q=>q.f.car=q.g.car=22,q=>q.g.trackId='other-layout',
    q=>q.f.finished=true,q=>q.f.lid='other',q=>q.m.pitStop={active:true}]){
  const q=fixture();
  q.load();q.frame(6);
  change(q);q.frame(6.3,300);
  assert(!q.calls[0].meta.keep());
}
{
  const q=fixture();
  q.load();q.frame(6);
  const old=q.calls[0];
  q.f.car=q.g.car=22;
  q.frame(6.1);
  assert(!old.valid()&&!old.meta.keep(),'a different car cannot inherit a queued instruction');
  assert.equal(q.m.turnTime,'','the old car report must not be shown on the new car');
}
{
  const q=fixture(-263,null);
  q.g.zones[0].marks[1].t=21;
  q.load();q.frame(6);
  assert.equal(q.calls.length,0);
  assert.equal(q.m.turnTime,'5,742 с · Δ −0,263 с');
}
console.log('Approach timing, visual splits, dropout recovery, preloading, cancellation and HUD checks passed.');

{
 const q=fixture();q.load();q.trainer.before.time=8;
 const goal={mode:'voice',detail:'normal',n:1,code:'apex'};
 q.view.frame(q.m,q.trainer,0,null,{...goal,mode:'silent'});
 assert.equal(q.calls.length,0);
 q.view.frame(q.m,q.trainer,0,null,goal);
 assert.deepEqual(q.calls[0].keys,['tipapex']);
}

for(const phase of ['entry','exit'])for(const side of ['left','right']){
 const q=fixture(280,'line_'+phase+'_'+side);
 q.load();q.frame(9);
 assert.deepEqual(q.calls[0].keys,['tipline'+phase+side]);
 assert(q.calls[0].ready(1.5));
 q.f.trafficConfirmed=true;q.frame(9.1);
 assert(!q.calls[0].valid());
}

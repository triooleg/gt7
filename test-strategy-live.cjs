'use strict';
const assert=require('node:assert/strict');
const StrategyLive=require('./web/strategy-live.js');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const plan=(lap,seconds=300,add=8)=>({stops:lap?[{lap,add,to:20}]:[],seconds,scenario:'laps',laps:8});
const result=(...plans)=>({plans,ranked:true,range:4,balance:-9,rate:5,unit:'l'});
function fixture(extra={},response=()=>result(plan(5))){
  const config={laps:8,unit:'l',capacity:100,fuel:60,pace:10,reserve:1,rate:5,
    front:'RH',rear:'RH',pitEntry:.8,...extra};
  let settings=config,selected=null,last;
  const view={config:()=>settings,selected:()=>selected,update(x,note){last={x,note}},
    deactivate(){settings=null;view.onchange()}};
  const requests=[],voices=[];
  const live=StrategyLive.create(view,body=>{requests.push(body);return response(body)},
    (key,f,valid)=>voices.push({key,valid}));
  view.onchange();
  let seq=0;
  function tick(t,fields={},meta={},weather='dry',age=0){
    const f={sid:'s',lap:Math.floor(t/10)+1,t:t%10,last:10000,mono:t,seq:seq++,
      fuel:60-t*.5,capacity:100,...fields};
    const m={source:'live',state:'running',f,fraction:f.t/10,...meta};
    live.frame(m,age,weather);
    return m;
  }
  return {tick,requests,voices,live,last:()=>last,select(p){selected=p;view.onchange()},
    disable(){settings=null;view.onchange()},view};
}
(async()=>{
  for(const [remaining,refuel,add,fuel,expected] of [
    [80,true,12,18,'fuelsoon3'],[80,false,12,18,null],[80,true,0,18,null],
    [80,true,12,60,null],[0,true,12,18,null]
  ]){
    const h=fixture({duration:80,remaining,laps:null,refuel},()=>result(plan(3,300,add)));
    const fields={fuel,speed:120,brake:0};
    h.tick(0,fields);await flush();h.tick(.1,fields);h.tick(.2,fields);
    assert.deepEqual(h.voices.map(v=>v.key),expected?[expected]:[]);
    if(expected){
      assert(h.voices[0].valid());
      h.tick(.3,{...fields,fuel:50});
      assert(!h.voices[0].valid());
    }
  }
  {
    const condition={sid:'s',lap:5,setId:0,surface:'dry',confidence:'high',
      laps:4,zones:3,front:94,rear:97,remaining:2.5,replace:false};
    const m={stint:{condition,setId:0}};
    const h=fixture();
    h.tick(40,{},m);await flush();
    assert.deepEqual(h.requests.at(-1).live.condition,condition);
    h.select(plan(5));await flush();
    assert(!h.requests.at(-1).live.condition);
    h.select(null);await flush();
    assert.deepEqual(h.requests.at(-1).live.condition,condition);
    h.tick(41,{},{stint:{condition,setId:1}});await flush();
    assert(!h.requests.at(-1).live.condition);
    for(const invalid of [{confidence:'medium'},{sid:'other'},{lap:3},{surface:'wet'}]){
      const t=fixture();
      t.tick(40,{},{stint:{condition:{...condition,...invalid},setId:0}});
      assert(!t.requests.at(-1).live.condition);
    }
    const pending=fixture();
    pending.tick(40,{},{stint:{...m.stint,confirm:true}});
    assert(!pending.requests.at(-1).live.condition);
  }
  {
    // The runner never opens the manual strategy form.
    const calls=[];
    let muted=false,seq=1;
    const live=StrategyLive.create({config:()=>null},()=>assert.fail('unexpected request'),
      (key,f,valid,record)=>muted?false:calls.push({key,valid,record}));
    function tick(fields={},forecast={},meta={}){
      const f={sid:'s',lap:4,total:6,seq:seq++,fuel:7,capacity:100,speed:90,brake:0,last:90000,t:12,...fields};
      const plan={sid:f.sid,lap:f.lap,seq:f.seq,version:8,samples:3,rate:5,remaining:3,
        reserve:1,balance:-9,urgent:true,status:'pit',pit_lap:4,fill:9,...forecast};
      const fuelMetrics={sid:f.sid,lap:f.lap,seq:f.seq,level:{state:'available',age_ms:14}};
      live.frame({source:'live',state:'running',f,plan,fuelMetrics,...meta});
    }
    for(const p of [{samples:2},{lap:3},{sid:'x'},{balance:0},{seq:1000},{remaining:2},{urgent:false}])
      tick({},p);
    for(const m of [{source:'demo'},{state:'pause'},{age:181},{fuelMetrics:null},
      {reversed:true},{pitStop:{active:true}},{invalidReason:'refuel'},{fraction:.82}])tick({},{},m);
    tick({brake:90});
    assert.equal(calls.length,0);
    muted=true;tick();assert(!live.active());
    muted=false;tick();tick();
    assert(live.active());
    assert.deepEqual(calls.map(c=>c.key),['box']);
    assert(calls[0].valid());
    tick({},{version:9});assert(!calls[0].valid());
    calls[0].record.release();
    tick({},{version:9});assert(calls[1].valid());
    tick({},{version:9},{fraction:.8});assert(!calls[1].valid());
    assert(live.active()); // no duplicate long fuel message
    live.disconnect();assert(!live.active());
    tick();assert.equal(calls.length,2);
    tick({lap:6},{status:'save',remaining:1,balance:-.2});
    assert(!live.active());
    tick({lap:6,fuel:2},{status:'save',remaining:1,balance:-4});
    assert.equal(calls[2].key,'fuelcritical');
    assert(calls[2].valid());
    tick({lap:6,finished:true});assert(!calls[2].valid());
  }
  {
    const h=fixture({},()=>result(plan(1)));
    const meta={plan:{urgent:true,status:'pit',reason:'latest'}};
    h.tick(0,{},meta);await flush();h.tick(1,{},meta);
    assert.deepEqual(h.voices.map(v=>v.key),['box8']);
  }
  {
    const h=fixture({multiplier:2});
    assert.deepEqual(h.requests[0].live,{});
    for(let i=0;i<=30;i++)h.tick(i);
    await flush();
    const data=h.requests.at(-1).live;
    assert.equal(data.samples,3);
    assert.equal(data.rate,5);
    assert.equal(data.pace,10);
    assert.equal(data.best_rate,5);
    assert.deepEqual(h.last().x.observations.rate,[5,5]);
    h.tick(31,{},{} ,'wet');
    assert.equal(h.requests.at(-1).live.samples,0);
    assert.equal(h.requests.at(-1).live.rate,null);
    h.tick(32,{sid:'next'});
    assert(!h.live.active());
    assert.equal(h.view.config(),null);
  }
  {
    for(const error of [{state:'pause'},{reversed:true},{pitStop:{active:true}},
      {invalidReason:'jump'},{invalidReason:'gap'}]){
      const h=fixture();
      for(let i=0;i<=30;i++)h.tick(i,{},i===4?error:{});
      assert.equal(h.requests.at(-1).live.samples,2);
    }
  }
  {
    const h=fixture({service:'change',open:1,close:4});
    h.tick(0);
    const stop={id:'p',lap:1,added:10,done:true};
    h.tick(1,{fuel:70},{pitStop:stop,stint:{stop:'p',service:'unknown'}});
    assert.equal(h.requests.at(-1).live.stops,0);
    const service={pitStop:stop,stint:{stop:'p',service:'changed',setId:1,front:'RM',rear:'RM'}};
    for(let i=2;i<=4;i++)h.tick(i,{fuel:70},service);
    const s=h.requests.at(-1).live;
    assert.equal(s.stops,1);
    assert.equal(s.changed,true);
    assert.deepEqual(s.used,['RH','RM']);
    h.tick(5,{fuel:69},{pitStop:stop,stint:{stop:'p',service:'same',front:'RH',rear:'RH'}});
    assert.equal(h.requests.at(-1).live.stops,0);
  }
  {
    for(const amount of [8,8.4]){
      const h=fixture({},()=>result(plan(1,100,amount)));
      h.tick(0);
      await flush();
      const m=h.tick(1);
      assert.equal(m.strategy.chosen.stops[0].lap,1);
      assert.equal(h.voices[0].key,amount===8?'box8':'box');
      assert(h.voices[0].valid());
      for(let i=2;i<=8;i++)h.tick(i);
      assert.equal(h.voices.length,1);
      assert(!h.voices[0].valid());
      assert(h.requests.at(-1).live.passed);
      h.disable();
      assert(!h.live.active());
    }
  }
  {
    const pending=[];
    const h=fixture({},()=>new Promise(resolve=>pending.push(resolve)));
    h.tick(0);h.tick(8);
    pending.at(-1)(result(plan(3)));
    pending[1](result(plan(1)));
    pending[0](result(plan(1)));
    await flush();
    assert.equal(h.tick(9).strategy.chosen.stops[0].lap,3);
    assert.equal(h.voices.length,0);
  }
  {
    const h=fixture({},()=>result(plan(3)));
    h.tick(0,{fuel:1});
    assert.equal(h.voices[0].key,'fuelcritical');
    h.tick(1,{fuel:.7});
    assert.equal(h.voices.length,1);
    h.tick(2,{fuel:40});
    assert(!h.voices[0].valid());
  }
  {
    const h=fixture({},body=>body.live.lap===1?result(plan(3)):result(plan(4),plan(3,300.5)));
    h.tick(0);await flush();
    for(let i=1;i<=10;i++)h.tick(i);
    await flush();
    assert.equal(h.last().x.chosen.stops[0].lap,3);
    h.select(plan(4));
    await flush();
    assert.equal(h.last().x.chosen.stops[0].lap,4);
  }
  {
    const h=fixture({unit:'%',duration:2400,remaining:2100,laps:null,capacity:100});
    h.tick(0,{capacity:40,fuel:30});
    assert.equal(h.requests.at(-1).live.fuel,75);
    assert.equal(h.tick(1,{}, {state:'pause'}).finishPlan.seconds,2100);
    h.tick(5);
    h.tick(10);
    assert.equal(h.requests.at(-1).live.remaining,2095);
    assert.equal(h.tick(11,{capacity:0}).finishPlan.seconds,2094);
  }
  {
    const h=fixture({},()=>({...result(),no_stop_allowed:true,achieved:true,save:.3}));
    for(let i=0;i<=30;i++)h.tick(i,{fuel:60-i*.46});
    await flush();
    h.tick(31,{fuel:45.74});
    assert.deepEqual(h.voices.map(x=>x.key),['save3']);
    h.tick(32,{fuel:45},{state:'pause'});
    assert(!h.voices[0].valid());
  }
  {
    // A queued on this lap, then the driver chooses B and C. Neither the
    // pending clip nor a late response may supersede the visible C card.
    const variants=['RH','RM','RS'].map((compound,i)=>({...plan(1),stops:[
      {lap:1,compound,add:4+i,to:20},{lap:6,compound:'RH',add:2,to:16}]}));
    const pending=[], h=fixture({},()=>new Promise(resolve=>pending.push(resolve)));
    h.tick(0);
    pending.at(-1)(result(...variants));
    await flush();h.tick(.1);
    assert.equal(h.voices[0].key,'box4');
    for(const v of variants)h.select(v);
    const [a,b,c]=pending.slice(-3);
    c(result(...variants));await flush();
    a(result(...variants));b(result(...variants));await flush();
    const m=h.tick(.2);
    const active=h.voices.filter(x=>x.valid());
    assert.deepEqual(active.map(x=>x.key),['box6']);
    assert.equal(m.strategy.plan_id,'C');
    assert.equal(h.live.snapshot().revision,m.strategy.revision);
    assert.equal(h.last().x.source_seq,m.strategy.source_seq);
    assert.equal(m.strategy.chosen.stops[1].lap,6);
    h.tick(.3);assert.equal(h.voices.length,2);
    const other=fixture({},()=>result(...variants));
    other.tick(0);await flush();other.tick(.1);
    assert.equal(other.live.snapshot().plan_id,'A');
    h.live.disconnect();
    assert(!active[0].valid());
    assert.equal(h.live.snapshot(),null);
    assert(other.voices[0].valid());
    other.tick(.2,{},{plan:{urgent:true}});
    assert(!other.voices[0].valid());
    assert.equal(other.voices.at(-1).key,'fuelcritical');
    other.tick(.3,{},{plan:{urgent:true}});
    assert.equal(other.voices.length,2);
  }
  {
    const chosen={...plan(6),costs:{gain:12,uncertainty:1}};
    const h=fixture({pace_model:true},()=>({...result(chosen),complete:true}));
    const key={front:'RH',rear:'RH',surface:'dry',wear_x:1,fuel_x:1};
    const sources=Array.from({length:8},(_,i)=>({sid:'s',stint:Math.floor(i/4),age:i%4,pace:99+i%4,
      rate:4.5,started:i+1,excluded:i===3}));
    const meta={driveProfile:{key,sources,pace:{count:7,median:100},rate:{count:7,median:4.5}},stint:{setLap:1}};
    for(let i=0;i<=19;i++){h.tick(i,{},meta);await flush()}
    assert.equal(h.requests.at(-1).live.history.rows.length,7);
    assert(!h.voices.some(v=>v.key==='paceeco'));
    for(let i=20;i<=32;i++){h.tick(i,{},meta);await flush()}
    assert.equal(h.voices.filter(v=>v.key==='paceeco').length,1);
    h.tick(32.1,{},{...meta,plan:{urgent:true}});
    assert.equal(h.voices.at(-1).key,'fuelcritical');
    h.tick(32.2,{},{...meta,stint:{setLap:1,confirm:true}});
    assert(!h.requests.at(-1).live.history);
    h.tick(32.3,{},meta);
    assert(h.requests.at(-1).live.history);
    h.tick(32.4,{},{...meta,stint:{setLap:1,assessment:{replace:true}}});
    assert(!h.requests.at(-1).live.history);
    h.tick(32.5,{},meta,'wet');
    assert(!h.requests.at(-1).live.history);
  }
  console.log('Strategy samples, obligations, selection, late requests, fuel units and voice OK');
})().catch(error=>{console.error(error);process.exitCode=1});

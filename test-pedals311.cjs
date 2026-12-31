'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');

const zone=(n,t)=>({n,start:t-.4,end:t+3.3,v:100,side:'Правый',
  marks:['brake','release','gas','full'].map((key,i)=>({key,t:t+i,s:40*(t+i)}))});
const g={car:42,version:'learned1',length:480,duration:12,zones:[zone(1,2)],
  path:Array.from({length:13},(_,i)=>[40*i,0,0,i,40*i,144])};
const duration={brake:.5,gas:.5,full:.65,release:.7,short:.4,quick:.35};
function trial(profile=g,lead={brake:.48,gas:.55,full:.55}){
  const trainer=new Guide(profile,true),cues=[],skips=[],timing=[];
  trainer.onSkip=(c,r)=>skips.push(c.key+':'+r);
  function step(i,extra={},age=.04){
    const f={sid:'s',lid:'a',car:42,lap:1,t:i/20,mono:i/20,seq:i,pos:[2*i,0,0],
      speed:144,wheelKmh:[144,144,144,144],brake:0,gas:0,...extra};
    const cue=trainer.process(f,lead,duration,1,age);
    if(cue?.priority===4){cues.push(cue.key);timing.push({i,...cue})}
    return trainer.locked;
  }
  return {trainer,cues,skips,step,timing};
}
{
  const lead={brake:.66,gas:.73,full:.73,transport:.18};
  for(const mode of ['easing','held','under','normal','off','lift','wet']){
    const {step,trainer,timing}=trial(g,{...lead,autoGas:mode!=='off'});
    if(mode==='wet')trainer.driver.surface='wet';
    for(let i=18;i<=95;i++){
      const brake=mode==='held'&&i>=57?76:
        mode==='easing'&&i===60?39:mode==='easing'&&i>=51&&i<60?70:0;
      const speed=i>=73&&mode!=='normal'?132:144;
      const gas=i>=73?(mode==='lift'?140-i:50):0;
      step(i,{brake,gas,speed});
    }
    const throttle=timing.find(c=>c.key==='gas'),full=timing.find(c=>c.key==='full');
    if(mode==='held'){assert.deepEqual(timing.map(c=>c.key),['brake']);continue}
    if(mode==='easing'){
      assert.equal(throttle.i,60);assert.equal(throttle.wait,0);
      assert(Math.abs(throttle.lead-.96)<.001);
    }else assert(throttle.wait>0);
    if(mode==='under'){
      assert.equal(full.wait,0);assert(full.i<80);
    }else if(mode!=='easing')assert(full.i>=80&&full.wait>0,mode);
  }
}
{
  const {step,cues}=trial();
  assert(!step(26));assert(!step(27));assert(step(28));
  for(let i=28;i<=40;i++)step(i);
  assert.deepEqual(cues,['brake']);
}
for(const bad of [{gear:'R'},{pitExit:true},{speed:85},{mono:1},{pos:[54,0,7]},{seq:26}]){
  const {step,cues}=trial();
  step(26);step(27,bad);
  assert(!step(28));assert.deepEqual(cues,[]);
}
{
  const {step,cues,skips}=trial();
  for(let i=29;i<=40;i++)step(i);
  assert.deepEqual(cues,[]);assert(skips.includes('brake:late'));
}
for(const mode of ['dry','wet','spin','partial','ongoing','cold','delayed','late','braking']){
  const {trainer,step,cues,skips}=trial();
  if(mode==='wet')trainer.driver.surface='wet';
  if(mode==='cold')trainer.driver.coldUntil=10;
  for(let i=26;i<=100;i++){
    let extra={};
    if(i>=51&&i<=58)extra=mode==='spin'?{gas:85,wheelKmh:[144,144,180,180]}:
      {brake:90,wheelKmh:[98,144,144,144]};
    if(i>58){
      if(mode==='partial')extra={wheelKmh:[144,144,144]};
      if(mode==='ongoing')extra={wheelKmh:[144,144,184,144]};
      if(mode==='braking')extra={brake:82};
      if(mode==='delayed'&&i<66||mode==='late'&&i<67)extra={wheelKmh:null};
    }
    step(i,extra);
  }
  assert.equal(cues[0],'brake');
  assert(trainer.driver.slipUntil>5);
  if(['dry','delayed'].includes(mode))assert.deepEqual(cues,['brake','gas','full'],mode);
  else if(mode==='late')assert.deepEqual(cues,['brake','full']);
  else{
    assert(!cues.some(k=>['gas','quick','full'].includes(k)),mode);
    assert.equal(skips.filter(k=>k===(mode==='braking'?'full:brake':'full:slip')).length,1);
  }
}
{
  const {step,cues,skips}=trial({...g,zones:[zone(1,2),zone(2,5)]});
  for(let i=26;i<=100;i++)step(i);
  assert.deepEqual(cues,['brake','gas','brake']);
  assert(skips.includes('full:short'));
}
console.log('Flying start, grip recovery, deadlines and brake priority OK');

// Optional local replay: node test-pedals311.cjs <race.json> <profile.json> <dur.json>
// Simulate profile availability at 800 ms and uninterrupted 20 Hz delivery.
// The frozen twelfth lap is excluded. This measures scheduling only.
function replay(race,profile,audio){
  const read=file=>JSON.parse(require('node:fs').readFileSync(file,'utf8'));
  const frames=read(race).samples,g=read(profile),dur=read(audio);
  for(let phase=0;phase<3;phase++){
    const trainer=new Guide(g,true),d=trainer.driver,skip={},pedals=new Set(),gas=new Set(),seven=[];
    const pending=[],errors={brake:[],gas:[]};
    let brake=0,overlap=0,end=-Infinity,first,prev;
    trainer.onSkip=(c,reason)=>{
      const k=c.key+'_'+reason;
      skip[k]=(skip[k]||0)+1;
    };
    for(let i=phase;i<frames.length;i+=3){
      const f=frames[i];
      if(f.lap>11)break;
      if(f.lap===1&&f.t<.8)continue;
      const lead={brake:.48+d.correction('brake'),gas:.55+d.correction('gas'),full:.55+d.correction('full')};
      const c=trainer.process(f,lead,dur,1,.04);
      if(!first&&trainer.locked)first=f.t;
      // Interpolate the actual crossing of the planned station on the replay.
      // Ignore gaps and lap seams. Positive error means a later-than-planned cue.
      const pos=trainer.locked?trainer.before:null;
      if(!pos||!prev||prev.lap!==f.lap||f.mono-prev.mono>.15||pos.time<=prev.time)pending.length=0;
      while(pending.length&&pending[0].target<=pos.time){
        const p=pending.shift();
        const at=prev.mono+(f.mono-prev.mono)*(p.target-prev.time)/(pos.time-prev.time);
        errors[p.type].push(Math.round((p.start+p.lead-at)*1000));
      }
      prev=pos&&{lap:f.lap,time:pos.time,mono:f.mono};
      if(c?.priority!==4)continue;
      assert(!pedals.has(c.id));
      pedals.add(c.id);
      const start=f.mono+.04+c.wait;
      if(start<end)overlap++;
      end=start+dur[c.key];
      d.heard(c,start);
      const type=['brake','soft'].includes(c.key)?'brake':['gas','quick','full'].includes(c.key)?'gas':null;
      if(type)pending.push({start,type,target:c.target,lead:c.lead});
      if(type==='brake')brake++;
      if(type==='gas'){
        gas.add(c.lap+':'+c.zone);
        if(c.zone===7)seven.push(c.lap);
      }
    }
    const jitter={};
    for(const [k,list] of Object.entries(errors)){
      const a=list.map(Math.abs).sort((a,b)=>a-b);
      jitter[k]={count:a.length,medianMs:a[Math.floor(a.length*.5)],p95ms:a[Math.floor(a.length*.95)]};
    }
    console.log({phase,first,brake,gas:gas.size,seven,skip,overlap,jitter});
    assert.equal(brake,121);assert.equal(overlap,0);
    assert(gas.size>=105&&seven.length>=8);
  }
}
if(process.argv[2])replay(...process.argv.slice(2));

{
  const d=new Guide(g,true).driver,z=g.zones[0],lead={gas:.43};
  const f={mono:3.5,t:3.5,gas:22,brake:0,lap:1},prev={gas:0,mono:3.45};
  assert(d.canAdvance(f,lead));
  assert.equal(d.gasLead(z,f,prev,3.5,1,lead),.43);
  const next={...f,lap:2,gas:0};
  assert(Math.abs(d.gasLead(z,next,prev,3.2,1,lead)-.69)<1e-6);
  assert.equal(d.gasLead(z,{...next,lap:3},prev,3.2,1,lead),.43);
  assert.equal(d.gasLead(z,next,prev,3.2,1,{gas:.9}),.9);
  assert(!d.canAdvance(next,{...lead,autoGas:false}));
  for(const flag of ['pitExit','offTrack','trafficConfirmed','pitActive'])
    assert(!d.canAdvance({...next,[flag]:true},lead));
  d.surface='wet';assert(!d.canAdvance(next,lead));
  d.surface='dry';d.progress=false;assert(!d.canAdvance(next,lead));
  d.tyreChange(2);assert.equal(d.exits.size,0);
}
{
  const z=zone(1,2);
  z.marks[1]={key:'release',t:3.35,s:134};
  const {step,cues}=trial({...g,zones:[z]});
  for(let i=22;i<=100;i++)step(i,{brake:i>40&&i<61?40:0},.13);
  assert.deepEqual(cues,['brake','gas','full']);
}
{
  const {step,cues,skips}=trial();
  for(let i=22;i<=100;i++)step(i,{gas:i>=63?i>=84?94:15:0});
  assert(!cues.includes('gas')&&!cues.includes('quick'));
  assert(skips.includes('gas:gas'));
}
console.log('Exit prediction, release spacing and throttle suppression OK');
{
  const d=new Guide(g,true).driver;
  for(const key of ['brake','gas']){
    const base=key==='gas'?.55:.48;
    d.reactions[key]=Array(6).fill(base);
    for(const lap of [1,2,2,3]){
      const f={lap,mono:lap*10+base+.1,t:1,gas:0,brake:0,[key]:12};
      d.heard({key,zone:1,lap},lap*10);
      d.observe(f);
      if(lap<3)assert.equal(d.turnAdjustment(1,key),0);
    }
    assert(Math.abs(d.turnAdjustment(1,key)-.05)<.001);
    assert.equal(d.turnAdjustment(2,key),0);
  }
  d.tyreChange(4);
  assert.equal(d.turnAdjustment(1,'gas'),0);
  assert.equal(d.turnAdjustment(1,'brake'),0);
}
{
  for(const autoGas of [true,false]){
    const {cues,step}=trial(g,{brake:.48,gas:.55,full:.55,autoGas});
    for(let i=22;i<=64;i++)step(i,{brake:i===64?37:i>=54?84:0},.08);
    assert.equal(cues.some(k=>k==='gas'||k==='quick'),autoGas);
  }
}
{
  const lead={brake:.81,gas:.88,full:.88,transport:.33};
  for(const mode of ['smooth','rising','held','blip']){
    const {step,cues,skips}=trial(g,lead);
    for(let i=18;i<=98;i++){
      const gas=mode==='rising'&&i>=79?Math.min(90,30+10*(i-79)):0;
      const brake=mode==='held'&&i>=55&&i<65?70:
        mode==='blip'&&i>=60&&i<=64?(i-59)*11:0;
      step(i,{gas,brake});
    }
    assert(cues.includes('brake'));
    if(mode==='smooth')assert.deepEqual(cues,['brake','gas','full']);
    if(mode==='rising')assert(skips.includes('full:gas'));
    if(mode==='held'||mode==='blip')assert(skips.includes('gas:brake'));
  }
  const d=new Guide(g,true).driver,z=g.zones[0],prev={mono:4.45,gas:75};
  const f={lap:1,mono:4.5,gas:99,brake:0};
  assert.equal(d.fullAdvance(z,f,prev,4.5,1,lead),0);
  assert.equal(d.fullAdvance(z,{...f,lap:2},prev,4.5,1,lead),.42);
  d.tyreChange('new');
  assert.equal(d.fullExits.size,0);
}
{
  const trainer=new Guide({...g,path:[[0,0,0,0,0,100],[12,0,0,1,12,90],
    [24,0,9,2,27,80],[24,0,14,3,32,81]]},true);
  trainer.index=0;
  const inside=x=>trainer.insideTime({speed:72,pos:[0,0,x]},
    {s:0,d:Math.abs(x),unit:[1,0,0]},{s:27});
  assert(Math.abs(inside(6)-(27-6*Math.PI/2)/20)<1e-6);
  for(const offset of [-6,0,10])assert.equal(inside(offset),undefined);
}
{
  const lead={brake:.66,gas:.73,full:.73,transport:.18};
  function run(autoGas,gas){
    const z=zone(1,2);
    z.marks[0].v=150;
    z.marks[3]={key:'full',s:182,t:4.55,v:40};
    const {step,timing}=trial({...g,zones:[z]},{...lead,autoGas});
    for(let i=18;i<=95;i++)step(i,{gas:i>=66?gas:0});
    return key=>timing.find(c=>c.key===key);
  }
  const adaptive=run(true,0),fixed=run(false,0),opening=run(true,35);
  assert(adaptive('brake').i<fixed('brake').i);
  assert(adaptive('full').i>fixed('full').i);
  assert(opening('full').i<adaptive('full').i);
}
{
  const lead={brake:.66,gas:.73,full:.73,transport:.18};
  function soft(v,gas,autoGas=true){
    const z=zone(1,2);
    z.marks[0]={key:'soft',t:2,s:80,v};
    z.marks[1]={key:'release',t:2.25,s:90};
    const {step,cues}=trial({...g,zones:[z]},{...lead,autoGas});
    for(let i=16;i<=36;i++)step(i,{gas});
    return cues.includes('soft');
  }
  assert(!soft(150,70));
  assert(soft(130,70));
  assert(soft(150,0));
  assert(soft(150,70,false));

  const d=new Guide(g,true).driver,f={t:4,mono:4};
  d.slipUntil=6;
  d.rolling={start:3,count:20};
  assert(!d.canAdvance(f,lead));
  assert(d.canAdvance(f,lead,true));
  assert(!d.canAdvance({...f,trafficConfirmed:true},lead,true));
  d.spinUntil=5;
  assert(!d.canAdvance(f,lead,true));
  d.spinUntil=0;
  d.rolling.start=3.5;
  assert(!d.canAdvance(f,lead,true));
}
{
  // The first gas deadline falls under heavy braking. The next frames
  // show a genuine release with time left for Discord to carry the cue.
  function exit(delay,mode){
    const lead={autoGas:mode!=='off',transport:delay,gas:.55+delay,full:.55+delay,brake:.48+delay};
    const {trainer,timing,step}=trial(g,lead);
    if(mode==='wet')trainer.driver.surface='wet';
    for(let i=18;i<100;i++){
      const brake=i<48?0:i<65?85:i===65?50:i===66?25:0;
      step(i,{brake,gas:i>=72?30:0,trafficConfirmed:mode==='traffic'});
    }
    return timing;
  }
  for(const delay of [.33,.37]){
    const cues=exit(delay,'clear');
    const gas=cues.find(c=>c.key==='gas'||c.key==='quick');
    assert.equal(gas?.i,65);
    assert.equal(gas.wait,0);
    assert.equal(cues.filter(c=>c.key==='brake').length,1);
    const full=cues.find(c=>c.key==='full');
    assert(full&&full.i/20+full.wait>=gas.i/20+duration[gas.key]+.049);
    for(const mode of ['wet','off','traffic'])
      assert(!exit(delay,mode).some(c=>c.key==='gas'||c.key==='quick'));
  }
}
{
  // Early throttle on an exit where the gas call was suppressed.
  function opening(autoGas,trafficConfirmed){
    const lead={autoGas,transport:.33,brake:.81,gas:.88,full:.88};
    const {step,timing}=trial(g,lead);
    for(let i=18;i<100;i++){
      const brake=i<50||i>=74?0:80;
      step(i,{brake,gas:i<75?0:5,trafficConfirmed});
    }
    return timing.find(c=>c.key==='full');
  }
  assert(opening(true,false).i<opening(false,false).i);
  assert.equal(opening(true,true).i,opening(false,false).i);
}
{
  // Long Discord transit. The short gas clip leaves the next full cue clear.
  function run(delay,autoGas=true,speed=144){
    const profile={...g,zones:[zone(1,2)]};
    profile.zones[0].marks[3]={key:'full',s:192,t:4.8,v:150};
    const {step,timing}=trial(profile,{transport:delay,autoGas,brake:.48+delay,gas:.55+delay,full:.55+delay});
    for(let i=18;i<100;i++)step(i,{speed,gas:i>=76?30:0});
    return timing;
  }
  const slow=run(.33),gas=slow.find(c=>c.key==='quick'),full=slow.find(c=>c.key==='full');
  assert(gas&&full);
  assert(full.i/20+full.wait>=gas.i/20+gas.wait+duration.quick+.049);
  assert(run(.18).some(c=>c.key==='gas'));
  assert(run(.33,false).some(c=>c.key==='gas'));
  const coast=run(.33,true,138).find(c=>c.key==='quick'||c.key==='gas');
  assert(coast.i/20+coast.wait<gas.i/20+gas.wait);
}

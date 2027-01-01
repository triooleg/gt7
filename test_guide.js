const TrackGuide=require('./web/coach.js'),assert=require('node:assert/strict'),fs=require('node:fs');
const dir='runtime/sugo107376/',g=JSON.parse(fs.readFileSync(dir+'guide.json','utf8'));
const voice=process.env.GT7_TEST_VOICE||'denis';
assert(['denis','irina','dmitri','mykyta','lada','tetiana','denis_uk','irina_uk','dmitri_uk','alex','sam','jordan'].includes(voice));
const path=require('node:path');
const pack=path.join(process.env.GT7_TEST_PACK||dir,voice==='denis'?'':voice);
const durations=Object.fromEntries(Object.keys(g.lines).map(k=>{
 const prefix=/^in\d+$/.test(k)?'entry37':/^(gain|loss|lost\d+)$/.test(k)?'split391':'';
 const uk=voice.endsWith('_uk')||['mykyta','lada','tetiana'].includes(voice);
 const current=path.join(pack,'cue-'+(uk?'uk35':'')+prefix+k+'.wav');
 const b=fs.readFileSync(fs.existsSync(current)?current:path.join(pack,'cue-'+k+'.wav'));
 return [k,(b.length-44)/b.readUInt32LE(28)];
}));
const data=JSON.parse(fs.readFileSync('runtime/seen-'+g.reference+'.json','utf8'));
let worst=0,count=0;
const adaptive=process.env.GT7_ADAPTIVE==='1';
const protectedSkips={};
function replay(frames,lead,phase,latency,ref){
 const guide=new TrackGuide(g,adaptive),seen=new Set(),rows=[],blocked=[];
 if(adaptive&&ref)guide.onSkip=(c,reason,f)=>{
  if(c.key==='gas'&&c.zone===6&&reason==='short')return;
  if(!['gas','full'].includes(c.key))return;
  // Only two verified safeguards on the fixed SUGO recording can replace
  // an audible cue. Late, busy, lost and missing cues must still fail.
  const tag=c.zone+c.key;
  if(c.key==='gas')assert(reason==='brake'&&[1,2,4].includes(c.zone)&&f.brake>=60,tag);
  else assert(reason==='gas'&&c.zone===5&&f.gas>=85,tag);
  blocked.push(tag);
  protectedSkips[tag]=(protectedSkips[tag]||0)+1;
 };
 let busy=0;
 for(let i=phase;i<frames.length;i+=3){
  const f=frames[i],age=latency+.01*Math.sin(i),c=guide.process(f,lead,durations,1,age);
  if(!c)continue;
  assert(!seen.has(c.id));seen.add(c.id);
  const start=f.t+age+c.wait;
  if(start<busy&&c.priority<4)continue;
  busy=start+durations[c.key];
  rows.push(c.zone+c.key);
  if(c.priority===4&&ref){
    const err=Math.abs(start+c.lead-c.target);
    worst=Math.max(worst,err);count++;
    assert(err<.08,String(err));
  }
 }
 if(ref){
  assert.equal(rows.filter(r=>/brake|soft/.test(r)).length,6,rows.join(' '));
  const checked=rows.concat(blocked).map(x=>x.replace('quick','gas'));
  assert.deepEqual(checked.filter(r=>r.endsWith('gas')).sort(),['1gas','2gas','3gas','4gas','5gas']);
  assert.deepEqual(checked.filter(r=>r.endsWith('full')).sort(),['1full','2full','3full','4full','5full','6full']);
 }
 return rows;
}
for(const profile of [[.4,.44],[.55,.6],[.72,.68]]){
 for(let phase=0;phase<3;phase++)for(const ms of [20,75,135]){
  const rows=replay(data,{brake:profile[0],gas:profile[1]},phase,ms/1000,true);
  if(!phase&&ms===20)console.log(profile,rows.join(' '));
 }
}
if(adaptive&&voice==='denis')assert.deepEqual(protectedSkips,{'1gas':23,'2gas':27,'4gas':7,'5full':2});
console.log({count,worst,protectedSkips});
if(process.env.GT7_TEST_DISCORD==='1'){
 // Synthetic arrival on the headset, not a measurement of console output.
 // Separate simulated pedal reactions from the transport term exactly once.
 const driver=new TrackGuide(g,true).driver;
 const transport=.18,lead={transport};
 for(const [key,dt,base] of [['brake',.51,.48],['gas',.51,.55],['full',.6,.55]]){
  for(let lap=1;lap<=3;lap++){
   const at=lap*2+transport;
   driver.heard({key,lap},at);
   for(let i=0;i<=Math.round(dt*100);i++){
    const pressed=i===Math.round(dt*100);
    driver.observe({mono:at+i/100,t:i/100,brake:key==='brake'&&pressed?80:0,
      gas:key!=='brake'&&pressed?100:0});
   }
  }
  lead[key]=base+driver.correction(key)+transport;
  assert.ok(Math.abs(lead[key]-dt-transport)<1e-6,key);
 }
 count=worst=0;
 for(let phase=0;phase<3;phase++)for(const ms of [20,75,135])
  replay(data,lead,phase,ms/1000,true);
 console.log({voice,transport,count,worst});
}
for(const file of process.argv.slice(2)){
 const frames=JSON.parse(fs.readFileSync(file,'utf8'));
 console.log(frames[0].lap,replay(frames,{brake:.48,gas:.55},0,.04,false).join(' '));
}
const guide=new TrackGuide(g);
for(const f of data.slice(0,500)){
 for(const [x,age] of [[f,.3],[{...f,car:1},.01],[{...f,pos:[0,0,0]},.01]])
  assert.equal(guide.process(x,{brake:.5,gas:.5},durations,1,age),undefined);
}

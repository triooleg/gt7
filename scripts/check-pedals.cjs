'use strict';
// Private input: [frames, events, guide, clip durations], no network or raw data in output.
// Usage: node scripts/check-pedals.cjs run.json delay_ms age_ms [ideal.json grip.json]
const fs=require('node:fs');
const Guide=require('../web/coach.js');
const [run,delayMs,ageMs,idealPath,gripPath]=process.argv.slice(2);
const load=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const delay=Number(delayMs)/1000,age=Number(ageMs)/1000;
if(!(delay>=0&&delay<=.45&&age>=0&&age<=.18))throw Error('Expected delay 0…450 ms and frame age 0…180 ms');
const [frames,,guide,duration]=load(run);
const ideal=idealPath?load(idealPath):null,grip=gripPath?load(gripPath):[];
const totals={},late=new Set();
for(let phase=0;phase<3;phase++){
 const sim=new Guide(guide,true),driver=sim.driver;
 driver.ideal=ideal;
 let busy=-Infinity;
 for(let i=phase;i<frames.length;i+=3){
  const f=frames[i],lead={autoGas:true,transport:delay};
  for(const key of ['brake','soft','release','gas','full'])
   lead[key]=(['gas','full'].includes(key)?.55:.48)+delay+driver.correction(key);
  const state=grip[f.lap-1];
  if(state){driver.tyreChange(state.setId);driver.setGrip(state,f)}
  const c=sim.process(f,lead,duration,1,age);
  if(c?.priority!==4)continue;
  const key=({quick:'gas',soft:'brake',short:'release'})[c.key]||c.key;
  const stat=totals[key]??={starts:0,busy:0,late:0,near:0,unknown:0};
  const planned=f.mono+age+c.wait;
  if(key!=='brake'&&busy>planned+(key==='release'?.035:.07)){stat.busy++;continue}
  const start=key==='brake'?planned:Math.max(planned,busy);
  if(!(duration[c.key]>0))throw Error('Missing pedal clip duration');
  busy=start+duration[c.key];stat.starts++;driver.heard(c,start+delay,f);
  if(key==='release')continue;
  const pedal=key==='brake'?'brake':'gas',threshold=key==='full'?95:10;
  const hit=frames.slice(i,i+100).find(x=>x.lid===f.lid&&x[pedal]>=threshold);
  if(!hit){stat.unknown++;continue}
  const remaining=hit.mono-start-delay;
  if(remaining<=0){
   stat.late++;
   late.add([hit.lid,hit.seq,key].join(':'));
  }else if(remaining<.15)stat.near++;
 }
}
console.log(JSON.stringify({frames:frames.length,phases:3,delayMs:+delayMs,ageMs:+ageMs,totals,lateEvents:late.size}));

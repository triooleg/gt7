'use strict';
const assert=require('node:assert/strict');
const Guide=require('./web/coach.js');
const fs=require('node:fs');
const path=require('node:path');

// Forecasts made while the pilot is already opening the throttle are not
// reaction samples. The next ordinary instruction must still be measured.
const driver=new Guide({path:[],zones:[]},true).driver;
driver.heard({key:'gas'},1);
driver.heard({key:'full',anticipated:true},1.5);
assert.equal(driver.pending,null);
driver.heard({key:'full'},2);
driver.observe({lap:1,t:2.5,mono:2.5,brake:0,gas:100});
assert.deepEqual(driver.reactions.full,[.5]);
driver.observe({lap:1,t:3,mono:3,brake:25,gas:0});
assert.equal(driver.tapAt,3);
driver.reset();
assert.equal(driver.tapAt,-Infinity);
console.log('Forecast isolation and reset OK');

// Local exports stay outside Git. Run with --recordings to require all three.
// Compare modelled voice onset to the first recorded pedal crossing. This
// measures neither Web Audio completion nor sound actually heard on PS5.
function replay(file){
  const [frames,,guide,durations]=JSON.parse(fs.readFileSync(file,'utf8'));
  const age=.08,transport=.18;
  const late=new Set(),early=new Set();
  let total=0,lateFrames=0,earlyFrames=0,skips=0,unmatched=0;
  for(let phase=0;phase<3;phase++){
    const track=new Guide(guide,true),seen=new Set();
    track.onSkip=(_,reason)=>{if(reason==='late')skips++};
    let busy=0;
    for(let i=phase;i<frames.length;i+=3){
      const f=frames[i],lead={autoGas:true,transport};
      for(const k of ['brake','soft','release','gas','full'])
        lead[k]=(k==='gas'||k==='full'?.55:.48)+transport+track.driver.correction(k);
      const c=track.process(f,lead,durations,1,age);
      if(c?.priority!==4)continue;
      const key=({short:'release',quick:'gas',soft:'brake'})[c.key]||c.key;
      const start=f.mono+age+c.wait;
      assert(start>=busy-1e-6,'overlapping pedal clips '+c.id);
      busy=start+durations[c.key];
      track.driver.heard(c,start+transport,f);
      if(key==='release')continue;
      const id=f.lap+'.'+c.zone+'.'+key;
      assert(!seen.has(id),'duplicate '+id);
      seen.add(id);
      total++;
      const pedal=key==='brake'?'brake':'gas',minimum=key==='full'?95:10;
      const hit=frames.slice(i,i+135).find(x=>x.lid===f.lid&&x[pedal]>=minimum);
      if(!hit){unmatched++;continue}
      const ms=Math.round((hit.mono-start-transport)*1000);
      if(ms<=0){late.add(id);lateFrames++}
      if(ms>900){early.add(id);earlyFrames++}
    }
  }
  return {total,late:late.size,lateFrames,early:early.size,earlyFrames,skips,unmatched};
}
// 2.38.0 observed 4 + 6 + 8 late episodes and 38 late crossings over
// three sampling offsets. Keep both counts to avoid masking phase jitter.
for(const [id,total,late,lateFrames,early,earlyFrames,skips] of [
  [201,146,3,5,4,5,0],[505,139,6,15,8,18,3],[504,275,6,10,14,32,2]
]){
  const file=path.join(__dirname,'runtime','run'+id+'-0.json');
  if(!fs.existsSync(file)&&!process.argv.includes('--recordings')){
    console.log('Skipping local recording',id);
    continue;
  }
  const result=replay(file);
  console.log(id,JSON.stringify(result));
  assert(result.total>=total&&result.late<=late&&result.lateFrames<=lateFrames);
  assert(result.early<=early&&result.earlyFrames<=earlyFrames&&result.skips<=skips);
}

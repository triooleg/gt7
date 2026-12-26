// Local-only replay. Supply an exported session, its frozen guide and decoded clip durations.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const [race,profile,audio,version]=process.argv.slice(2);
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const samples=read(race).samples,g=read(profile),dur=read(audio);
const Guide=require(version?path.resolve(version):'../web/coach.js');
const road=require('../web/road.js'),approach=require('../web/approach.js');
const duration=new Proxy(dur,{get:(o,k)=>o[k]??1.5});
for(const phase of [0,1,2]){
 const trainer=new Guide(g,true);
 let losses=0,skips=[],total=0,locked=0,lap=0,until=0,overlaps=0;
 const shown=new Set(),spoken=new Set(),windows={},counts={};
 const reports=[];
 let remaining=0,playing=false,prev=0,liftAt;
 let suggestion;
 const view=approach.create((keys,kind,text,f,valid,life,ready)=>{suggestion={keys,valid,ready}});
 trainer.onSkip=(cue,reason)=>{if(reason==='late')skips.push([cue.lap,cue.zone,cue.key])};
 for(let i=phase;i<samples.length;i+=3){
  const f=samples[i],d=trainer.driver,age=+(process.env.REPLAY_AGE||40)/1000;
  const lead={brake:.48+d.correction('brake'),gas:.55+d.correction('gas'),full:.55+(d.reactions.full?d.correction('full'):0)};
  const was=trainer.locked,c=trainer.process(f,lead,duration,1,age);
  if(was&&!trainer.locked&&lap===f.lap&&!f.pitActive)losses++;
  if(lap!==f.lap){
   if(!version&&lap>1&&dur.reports)reports.push(Math.round(remaining*1000));
   remaining=dur.reports?.[f.lap-2]||0;
   playing=false;
  }
  lap=f.lap;
  if(trainer.locked)locked++;
  total++;
  if(c?.priority===4){
   const start=f.mono+age+c.wait;
   if(start<until-.01)overlaps++;
   until=start+duration[c.key];
   d.heard(c,start);
   counts[c.key]=(counts[c.key]||0)+1;
  }
  if(version)continue;
  const m={state:'running',source:'live',f};
  view.frame(m,trainer,age*1000);
  const zone=g.zones.find(z=>z.marks[0].t>trainer.before?.time);
  const id=lap+'-'+zone?.n;
  if(m.turnTime)shown.add(id);
  if(suggestion?.valid()&&suggestion.ready(1.5)&&road.open(f,trainer,1.5))spoken.add(id);
  if(remaining>0){
   if(playing)remaining=Math.max(0,remaining-Math.min(.1,f.mono-prev));
   if(f.gas>=80)liftAt=null;
   else liftAt??=f.mono;
   const frame=playing&&liftAt!=null&&f.mono-liftAt<=.17?{...f,gas:80}:f;
   playing=road.open(frame,trainer,playing?0:remaining)&&until<f.mono;
   prev=f.mono;
  }
  if(!road.open(f,trainer,0))continue;
  const runs=windows[lap]??=[];
  if(!runs.length||f.t-runs.at(-1)[1]>.09)runs.push([f.t,f.t]);
  runs.at(-1)[1]=f.t;
 }
 if(!version&&dur.reports)reports.push(Math.round(remaining*1000));
 console.log({lapAudioRemainingMs:reports,phase,total,locked,losses,counts,overlaps,skips,shown:shown.size,voiceSlots:spoken.size});
 if(!phase&&!version)for(const [l,runs] of Object.entries(windows))console.log(l,runs.filter(([a,b])=>b-a>=1).map(([a,b])=>a.toFixed(1)+'-'+b.toFixed(1)).join(' '));
}

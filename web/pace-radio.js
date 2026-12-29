'use strict';
// Consume confirmed lap reports only. The opening lap, traffic, pauses and pit
// laps are not a baseline for pace. Keep this separate from fuel estimates.
window.PaceRadio=(()=>{
 const median=a=>{
  const b=a.slice().sort((x,y)=>x-y),i=b.length>>1;
  return b.length%2?b[i]:(b[i-1]+b[i])/2;
 };
 let sid,car,run,lap,stop,spoken,trendAt,finish,clipsByKey,invalid,source,previous,gate,cached;
 const reset=(id,c)=>{
  sid=id;car=c;run=[];lap=0;stop=null;spoken=new Set();trendAt=-Infinity;
  previous=gate=cached=null;finish=null;clipsByKey=new Map();invalid=new Set();
 };
 reset(null,null);
 function result(e){
  if(source!=='live'||!sid||e.sid!==sid||!e.comparable||!Number.isInteger(e.lap)||e.lap<=1||
     invalid.has(e.lap)||e.lap<=(run.at(-1)?.lap||0)||!Number.isInteger(e.last_ms)||
     e.last_ms<5000||e.last_ms>1800000)return;
  cached=null;
  run.push({lap:e.lap,time:e.last_ms});
 }
 function stats(){
  if(run.length<3)return null;
  if(cached)return cached;
  const times=run.map(x=>x.time),pace=median(times),base=median(times.slice(0,-3));
  const last=times.slice(-3),delta=median(last)-base,threshold=Math.max(300,pace*.004);
  const adjacent=run.length>=6&&run.at(-1).lap-run.at(-6).lap===5;
  const trend=adjacent&&Math.abs(delta)>=threshold&&last.every(t=>Math.sign(t-base)===Math.sign(delta))?
    delta>0?'runslower':'runfaster':null;
  return cached={pace:Math.round(pace/1000),trend,
   summary:trend||(median(times.map(t=>Math.abs(t-pace)))<pace*.008?'runsteady':'runspread')};
 }
 function label(key){
  const i=({uk:1,en:2})[document.documentElement.lang]||0;
  if(key.startsWith('runpace')){
   const n=Number(key.slice(7));
   return ['Темп заезда','Темп заїзду','Race pace'][i]+' · '+Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
  }
  return ({runfaster:['Последние три круга быстрее','Останні три кола швидші','Last three laps faster'],
   runslower:['Последние три круга медленнее','Останні три кола повільніші','Last three laps slower'],
   runsteady:['Стабильный темп','Стабільний темп','Consistent pace'],
   runspread:['Темп неровный','Темп нерівний','Uneven pace']})[key][i];
 }
 const allowed=()=>enabled&&!testing&&!blocked&&!audioHidden()&&!window.discordRemote?.active()&&
  !$('historyDialog').open&&!$('important').checked&&roleAllowed({logKind:'engineer'})&&roleMix({logKind:'engineer'}).level>0;
 const channel=()=>!priority&&!current&&!betweenCalls()&&!lapReport;
 function load(key){
  const query=voiceQuery('engineer'),id=key+query;
  let row=clipsByKey.get(id);
  if(!row){
   row={query,key};clipsByKey.set(id,row);
   row.promise=audioBuffer(api+'audio/cue-'+id,6500).then(buffer=>row.buffer=buffer).catch(()=>null);
   if(clipsByKey.size>18)clipsByKey.delete(clipsByKey.keys().next().value);
  }
  return row;
 }
 function say(key,token,buffer,valid,extra){
  if(spoken.has(token)||!valid()||!channel()||!allowed())return;
  spoken.add(token);
  speak({id:'pace-'+sid+'-'+token,priority:1,ttl:1,logKind:'engineer',sid,lap,
   buffer,text:extra.text||label(key),valid,...extra});
 }
 function observe(m,f,age){
  source=m.source;
  if(source==='live'&&f.sid&&!f.finished&&(f.sid!==sid||car!==f.car))reset(f.sid,f.car);
  if(f.sid===sid&&sid&&source==='live'&&!f.finished){
   lap=f.lap;
   if(m.invalidReason||f.offTrack||f.pitActive||f.pitExit||m.pitStop?.active||
      f.trafficConfirmed||m.state==='pause'||f.gear==='R')invalid.add(lap);
  }
  // GT7 sometimes freezes the car at the service selection screen several
  // seconds before tyre/fuel confirmation. This observation only permits a
  // neutral pace call; it never asserts a pit stop or edits strategy.
  const fresh=source==='live'&&m.state==='running'&&age<=180&&sid&&f.sid===sid&&!f.finished;
  if(!fresh||f.speed>.5||f.gas>2||f.brake>2||f.offTrack||f.gear==='R'||!Number.isFinite(f.mono))gate=null;
  else if(previous?.speed>90&&previous.lap===lap&&f.total>0&&f.mono>previous.mono&&
          f.mono-previous.mono<=.24&&f.rpm>=3000&&previous.flags===25&&
          (f.flags===1041||f.flags===17)&&Number(f.gear)>=2)gate=f.mono;
  previous=fresh?f:null;
  const provisional=gate!=null&&f.flags===17&&Number(f.gear)>=2&&f.rpm>0&&f.rpm<3000&&f.mono-gate>=1.2&&f.mono-gate<=6;
  stop=fresh&&(m.pitStop?.active||provisional)&&f.speed<=.5&&f.gas<=2?lap:null;
  if(current?.pacePit&&(!stop||current.pacePit!==stop||current.sid!==sid||
     raceUpdates.has('pit_entry')||raceUpdates.has('pit_stop')))cancel(true,'change');
  if(current?.paceTrend&&(f.lap!==current.lap||age>180||m.pitStop?.active||f.offTrack||!trainer?.locked))cancel(true,'change');
 }
 function play(m,f,age){
  if(!sid||source!=='live'||f.sid!==sid||run.length<3||m.state!=='running'||f.finished||
     age>180||!channel()||!allowed())return;
  const data=stats();
  if(!data)return;
  if(stop||gate!=null){
   const id=lap,token='pit-'+id;
   if(spoken.has(token)||raceUpdates.has('pit_entry')||raceUpdates.has('pit_stop'))return;
   const key='runpace'+data.pace,row=load(key);
   if(stop&&row.buffer)say(key,token,row.buffer,()=>stop===id&&performance.now()-last<=180,
    {paceParked:true,pacePit:id});
   return;
  }
  const token='trend-'+lap;
  if(globalThis.RaceDirector?.quiet()||!data.trend||!trainer?.locked||run.at(-1).lap!==lap-1||lap-trendAt<3||spoken.has(token)||
     invalid.has(lap)||f.t<8||f.trafficConfirmed||f.pitExit||f.pitActive||m.pitStop?.active||
     !cockpit.frequency()||performance.now()-lastRadio<cockpit.frequency()*1000||
     raceUpdates.size||adviceQueue.length||!fitsRadio(4)||!clearStraight(f,4))return;
  const row=load(data.trend);
  if(!row.buffer)return;
  const sec=row.buffer.duration/(+$('rate').value);
  const valid=()=>radioFrame?.sid===f.sid&&radioFrame.lap===f.lap&&performance.now()-last<=180&&
    !globalThis.RaceDirector?.quiet()&&trainer?.locked&&fitsRadio(sec+.6)&&clearStraight(radioFrame,sec+.6+speechGap);
  say(data.trend,token,row.buffer,valid,{paceTrend:true,longRadio:true,kind:'straight'});
  if(spoken.has(token))trendAt=lap;
 }
 // The normal final lap report already includes the best time. Append the
 // session median and a consistency assessment only after Web Audio ended.
 async function afterFinish(e){
  if(e.sid!==sid||!e.finished||source!=='live'||finish||!allowed())return;
  const data=stats();
  const id=finish=e.id,query=voiceQuery('engineer'),key=data?'runpace'+data.pace:null;
  const valid=()=>sid===e.sid&&finish===id&&source==='live'&&finishAllowed(e)&&
    query===voiceQuery('engineer')&&allowed();
  // Start the review only after the final lap voice has completed. Keep
  // the existing pace clips independent of server computation or synthesis.
  const review=globalThis.RaceDirector&&valid()?audioBuffer(api+'audio/finish-review'+query+
   '&sid='+encodeURIComponent(e.sid),15000).catch(()=>null):null;
  const [pace,conclusion]=data?await Promise.all([load(key).promise,load(data.summary).promise]):[];
  const drain=(token,buffer,text)=>{
   if(!buffer||!valid())return;
   const due=performance.now()+20000;let tries=100;
   const play=()=>{
    if(!valid()||--tries<0||performance.now()>due)return;
    if(!channel()||raceUpdates.has('notice')){setTimeout(play,200);return}
    say(key,token,buffer,valid,{finished:true,paceFinish:true,paceParked:true,text});
   };
   setTimeout(play,Math.max(0,(radioFreeAt-ctx.currentTime)*1000)+35);
  };
  if(pace)drain('finish',conclusion?joinAdvice([pace,conclusion]):pace,
   label(key)+(conclusion?' · '+label(data.summary):''));
  if(review)drain('review',await review,
   ['Разбор гонки','Розбір гонки','Race review'][({uk:1,en:2})[document.documentElement.lang]||0]);
 }
 return {observe,result,play,afterFinish,stats};
})();

'use strict';
// Timing ends at the local Web Audio scheduler / Discord sender, never the PS5 speaker.
globalThis.RaceDirector=(()=>{
 const pedals=new Set(['brake','soft','gas','quick','full']);
 function summarize(events){
  let skipped=0,cuts=0,starts=0;
  const age=[];
  for(const e of events){
   if(!pedals.has(e.key))continue;
   if(e.phase==='start'){
    starts++;
    if(Number.isFinite(e.age_ms))age.push(e.age_ms);
   }
   if(e.phase==='cancel'&&!['session','off','finish','pause'].includes(e.reason))cuts++;
   if(e.phase==='skip'&&['late','busy','stale','network','timeout','decode','missing'].includes(e.reason))skipped++;
  }
  age.sort((a,b)=>a-b);
  return {starts,skipped,cuts,p95:age[Math.ceil(age.length*.95)-1]??null};
 }
 function create(){
  let airtime=[];
  let sid,until=-Infinity,events=[],transport=null,lastRead=-Infinity,reading=false,remoteRows=null,revision=0;
  function sample(m,f,age,now){
   if(m.source!=='live'||!f.sid||f.finished)return;
   if(sid!==f.sid){
    sid=f.sid;events=[];airtime=[];remoteRows=null;revision++;until=-Infinity;lastRead=-Infinity;
   }
   // Suppress optional speech beyond the unstable frame. No timer or
   // background callback ever schedules a driving command.
   if(age>140||m.invalidReason||f.offTrack||f.trafficConfirmed||m.reversed||
      f.pitActive||m.pitStop?.active||f.pitExit||f.gear==='R')
    until=Math.max(until,now+4500);
   if(f.brake>5)until=Math.max(until,now+1800);
  }
  function log(e,now){
   if(!pedals.has(e.key))return;
   events.push({key:e.key,phase:e.phase,reason:e.reason,age_ms:e.age_ms});
   if(events.length>80)events.shift();
   if(e.phase==='start')until=Math.max(until,now+2400);
   if(e.phase==='cancel'||e.phase==='skip'&&['late','stale','busy'].includes(e.reason))
    until=Math.max(until,now+6500);
  }
  function route(data,now){
   const prior=transport;
   if(!data){transport=null;return}
   const {live,delay,drops,gaps,interval,remote}=data;
   transport={live,delay,drops,gaps,interval,remote,at:now};
   if(!live||prior&&(gaps>prior.gaps||drops>prior.drops||Math.abs(delay-prior.delay)>45))
    until=Math.max(until,now+5000);
  }
  // Charge all voices against optional commentary. Critical calls, lap
  // results and replies never wait for this allowance. A cut clip counts
  // in full so a busy corner cannot release another background update.
  function reserve(e,now,duration){
   if(!Number.isFinite(duration)||duration<=0)return;
   const end=now+duration;
   airtime=airtime.filter(x=>x.end>now-20000);
   airtime.push({start:now,end});
   const used=airtime.reduce((sum,x)=>sum+x.end-Math.max(x.start,now-20000),0);
   const optional=e.kind==='straight'||e.paceTrend||e.meta?.forecast||e.meta?.rival||
    e.logKind==='corner'||e.cue?.priority===1;
   until=Math.max(until,end+(used>=8000?8000:optional?6000:1800));
  }
  function quiet(now=performance.now()){
   return now<until;
  }
  function lines(lang,now,fetchEvents){
   const i=lang==='uk'?1:lang==='en'?2:0,unit=i===2?' ms':' мс';
   const tr=(ru,uk,en)=>[ru,uk,en][i];
   const link=transport;
   if(link?.remote&&sid&&now-lastRead>=4000&&!reading){
    reading=true;lastRead=now;
    const id=revision;
    Promise.resolve().then(fetchEvents).then(rows=>{
     if(revision===id)remoteRows=Array.isArray(rows)?rows.filter(e=>e.sid===sid).slice(0,80):null;
    }).catch(()=>{remoteRows=null}).finally(()=>{reading=false});
   }
   const rows=link?.remote?remoteRows:events;
   const out=[tr('Команды педалей','Команди педалей','Pedal commands')+' · '+(link?'Discord':'Web Audio')];
   if(link){
    const valid=link.live&&now-link.at<6500;
    out.push(valid?tr('Поправка','Поправка','Applied lead')+' · '+(Number.isFinite(link.delay)?link.delay+unit:'—'):
      tr('Нет свежей связи','Немає свіжих даних','No recent connection'));
    if(valid&&Number.isFinite(link.interval))out.push(
     tr('Сброшено пакетов','Відкинуто пакетів','Dropped packets')+' · '+link.drops,
     tr('Разрывы / макс. интервал','Розриви / макс. інтервал','Gaps / max interval')+' · '+link.gaps+' / '+link.interval+unit);
   }
   if(rows?.length){
    const d=summarize(rows);
    out.push(tr('Запуски / пропуски / отмены','Запуски / пропуски / скасування','Starts / skips / cancellations')+
     ' · '+d.starts+' / '+d.skipped+' / '+d.cuts,
     tr('Возраст телеметрии p95','Вік телеметрії p95','Telemetry age p95')+' · '+(d.p95==null?'—':d.p95+unit));
   }
   out.push(tr('До 80 событий. Звук на PS5 не измеряется.','До 80 подій. Звук на PS5 не вимірюється.','Up to 80 events. PS5 playback is not measured.'));
   return out;
  }
  return {sample,log,route,lines,quiet,reserve};
 }
 return {create,summarize,...create()};
})();
if(typeof module!=='undefined')module.exports=globalThis.RaceDirector;

'use strict';
// Sample by elapsed driving time. A new lap, reference, gap or rejected
// frame breaks the window so a previous run can never speak for this one.
globalThis.RaceTools=(()=>{
 const finite=Number.isFinite;
 const median=a=>[...a].sort((x,y)=>x-y)[a.length>>1];
 function create(){
  let owner,lid,points=[],last,called;
  return function update(m,t,raw,age){
   const f=m.f;
   if(!finite(raw)||!t||!finite(f.mono)||age>180||!finite(age)||m.invalidReason||
      m.pitStop?.active||m.reversed||f.gear==='R'||f.pitActive||f.pitExit||f.finished||
      f.offTrack||f.trafficConfirmed||!t.locked||t.quiet||t.wide||t.exiting||t.reversed||
      t.sid!==f.sid||t.g.car!==f.car||t.fromStart!==f.lid||!f.lid){
    points=[];return null;
   }
   if(owner!==t.g||lid!==f.lid||last>f.mono||f.mono-last>.45)points=[];
   owner=t.g;lid=f.lid;last=f.mono;
   if(!points.length||last-points.at(-1).time>=.09){
    points.push({time:last,ms:raw});
    if(points.length>11)points.shift();
   }
   if(points.length<5)return null;
   const a=points.map(r=>r.ms),ms=median(a);
   const spread=Math.max(...a)-Math.min(...a);
   if(spread>600||Math.abs(raw-ms)>250||ms<=f.t*1000)return null;
   const ref=t.g.times?.[0]?.[1],diff=ms-ref;
   const stable=points.length>=9&&spread<=150&&finite(ref);
   // A manually chosen slower reference cannot represent the personal best.
   const best=stable&&ref>0&&(!finite(f.best)||f.best<=0||ref<=f.best);
   const n=Math.round(Math.abs(diff)/100);
   const key=best&&n>=2&&n<=99&&f.t>=ref*.0004&&f.t<ref*.00082?
     (diff<0?n<10?'win':'minus':n<10?'lost':'plus')+n:null;
   const token=f.sid+'/'+lid;
   return {ms,spread,stable,diff,best,key,available:key&&called!==token,mark:()=>{called=token}};
  };
 }
 // Compare only feasible, fully priced alternatives for the same finish.
 // Use disjoint time intervals before favouring an earlier or later stop.
 function pit(r,lang){
  if(!r?.complete||!r.ranked||!Array.isArray(r.plans)||r.validity&&r.validity!=='valid')return '';
  const candidates=r.plans.filter(p=>finite(p.seconds)&&p.seconds>0&&p.laps>0&&Array.isArray(p.stops));
  if(candidates.length<2)return '';
  const line=p=>p.stops[0]?.lap??Infinity;
  const best=candidates.reduce((a,b)=>a.seconds<=b.seconds?a:b);
  const other=candidates.filter(p=>p.laps===best.laps&&p.scenario===best.scenario&&line(p)!==line(best))
    .sort((a,b)=>a.seconds-b.seconds)[0];
  if(!other)return '';
  const i=lang==='uk'?1:lang==='en'?2:0;
  const name=p=>p.stops.length?['Боксы на круге ','Бокси на колі ','Pit on lap '][i]+Number(line(p)):
    ['Без остановки','Без зупинки','No stop'][i];
  const gain=other.seconds-best.seconds;
  const close=gain<.5||best.costs?.close||other.costs?.close||
   best.costs?.interval?.[1]>=other.costs?.interval?.[0];
  const result=close?['Разница в пределах погрешности','Різниця в межах похибки','Within forecast uncertainty'][i]:
    ['Первый вариант быстрее примерно на ','Перший варіант швидший приблизно на ','First option faster by about '][i]+
    gain.toFixed(1)+[' с',' с',' s'][i];
  return name(best)+' / '+name(other)+' · '+result;
 }
 return {create,pit};
})();
if(typeof module!=='undefined')module.exports=RaceTools;

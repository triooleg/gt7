'use strict';
// Read-only projection of the existing race frame. No clocks, audio calls,
// trainer.process() or writes to the WebSocket payload belong here.
const deriveRaceModel=(()=>{
 const finite=Number.isFinite;
 const positive=n=>finite(n)&&n>0;
 const keys=['brake','soft','release','gas','full'];
 const validPoint=p=>Array.isArray(p)&&p.length>=6&&finite(p[0])&&finite(p[1])&&finite(p[2])&&
   finite(p[3])&&p[3]>=0&&finite(p[4])&&p[4]>=0&&finite(p[5])&&p[5]>=0;
 function instruments(raw){
  const f={...raw};
  for(const key of ['rpm','speed','gas','brake','t','last','best','delta','fuel','capacity']){
   if(!finite(f[key])||key!=='delta'&&f[key]<0)f[key]=null;
  }
  if(!positive(f.capacity)||f.fuel>f.capacity)f.fuel=null;
  if(!Number.isInteger(f.lap)||f.lap<1)f.lap=null;
  if(!Number.isInteger(f.total)||f.total<1)f.total=null;
  if(!['number','string'].includes(typeof f.gear)||!/^(?:[RN]|[0-9]{1,2})$/.test(f.gear))f.gear=null;
  for(const key of ['gas','brake'])if(f[key]>100)f[key]=null;
  f.tyres=Array.isArray(f.tyres)?f.tyres.slice(0,4).map(t=>finite(t)?t:null):[];
  return f;
 }
 function route(x,coach,g,ui,m){
  const f=x.f;
  if(!x.fresh||!coach?.locked||coach.reversed||m.reversed||coach.wide||f.gear==='R'||
     x.pit||!g||!Array.isArray(g.path)||!Number.isInteger(coach.index))return;
  if(!ui.demo&&(m.source!=='live'||!['learned1','sugo107376'].includes(g.version)||
     f.car==null||f.car!==g.car||!f.lid||f.lid!==coach.lid||!f.sid||
     coach.sid!=null&&coach.sid!==f.sid))return;
  const p=g.path[coach.index];
  if(!validPoint(p)||!positive(g.length)||p[4]>g.length)return;
  x.pt=p.slice(0,6);x.locked=true;
  x.change=finite(f.speed)?Math.round(f.speed-p[5]):null;
  if((!ui.demo&&ui.coachOn===false)||!Array.isArray(g.zones)||!g.zones.length)return;
  const drill=ui.drill??m.visualDrill,focus=ui.focus??m.visualFocus;
  const a=ui.active?.action;
  // The driver's plan is valid for one lap and road surface only.
  function plan(zone,lap){
   const adjusted=coach.driver?.plans?.[zone?.n];
   return adjusted&&(adjusted.lap==null||adjusted.lap===lap)&&
     (adjusted.surface==null||adjusted.surface===coach.driver.surface)?adjusted:zone;
  }
  const t=finite(coach.before?.time)?coach.before.time:p[3];
  const s=finite(coach.before?.s)?coach.before.s:p[4];
  let next=null;
  for(const zone of g.zones){
   const item=plan(zone,f.lap),last=item?.marks?.at?.(-1);
   if(last?.t>=t&&last.s>=s){next=item;break}
  }
  const wrap=!next&&!(a?.priority===4&&a.lap===f.lap)&&(!f.total||f.lap<f.total)&&positive(g.duration)&&t>g.duration-10&&t<=g.duration;
  const lap=f.lap+Number(wrap);
  const pinned=a&&(a.priority===4||a.priority===2)&&(a.lap==null||a.lap===lap)&&
    g.zones.find(zone=>zone?.n===a.zone);
  const z=pinned?plan(pinned,lap):next||(wrap&&plan(g.zones[0],lap));
  if(!z||!Number.isInteger(z.n)||z.n<=0||!['Левый','Правый'].includes(z.side)||
     !Array.isArray(z.marks)||!z.marks.length||!positive(z.v)||!finite(z.entry)||
     focus&&focus!==z.n||ui.silent||drill?.n===z.n&&drill.mode==='silent')return;
  const stationTime=wrap?t-g.duration:t, station=wrap?s-g.length:s;
  if(!z.marks.every(mark=>keys.includes(mark?.key)&&finite(mark.t)&&finite(mark.s)&&
     mark.t>=0&&mark.s>=0&&mark.s<=g.length))return;
  const mark=z.marks.find(item=>item.t>=stationTime&&item.s>=station);
  const key=a?.key==='short'?'release':a?.key==='quick'?'gas':a?.key;
  if(pinned&&(a.priority===4&&keys.includes(key)||a.priority===2&&key==='lift'&&f.brake<10)){
   x.action={key,zone:z.n,lap,priority:a.priority,start:ui.active.start,end:ui.active.end};
  }
  if(!mark&&!x.action)return;
  x.wrap=wrap;x.stationTime=stationTime;
  x.z={n:z.n,v:z.v,entry:z.entry,side:z.side,gain:finite(z.gain)?z.gain:null};
  if(drill?.n===z.n&&positive(drill.speed)&&/^[1-9]\d?$/.test(drill.gear))x.gear=drill.gear;
  x.preview=!!(pinned&&a.priority===2);
  if(!mark)return;
  x.mark={key:mark.key,t:mark.t,s:mark.s};
  x.gap=mark.s-station;
  x.entered=mark!==z.marks[0];
  // Keep the trainer's clock and bounded speed ratio when available.
  // For other displays use distance along the route, never straight-line distance.
  if(positive(f.speed)&&finite(coach.before?.time)&&positive(p[5])){
   const dt=mark.t+(wrap?g.duration:0)-coach.before.time;
   x.eta=Math.max(0,dt*Math.min(1.35,Math.max(.65,p[5]/f.speed))-x.age/1000);
  }else if(f.speed>=20)x.eta=x.gap*3.6/f.speed;
 }
 return function deriveRaceModel(m,coach,profile,age,ui={}){
  age=ui.demo?0:finite(age)?Math.max(0,age):Infinity;
  const state=ui.hidden?'offline':m.state,raw=m.f;
  const ok=!!(state==='running'&&raw&&age<750);
  const f=ok?instruments(raw):{};
  const fresh=ok&&!f.finished&&age<=180;
  const stop=fresh&&f.sid&&m.pitStop?.id&&m.pitStop.sid===f.sid?m.pitStop:null;
  const lane=fresh&&f.pitActive===true;
  const service=stop?.active===true&&!stop.done;
  const r=ui.refuel??m.refuel;
  const refuel=stop&&r?.sid===f.sid&&r.id===stop.id&&['l','%'].includes(r.unit)&&
    (stop.done||lane&&service)?{...r}:null;
  if(refuel&&stop.added>0)delete refuel.add;
  const seq=Number.isInteger(f.seq)&&f.seq>=0&&f.seq<2**32?f.seq:null;
  const x={source:m.source,state,sid:f.sid,lid:f.lid,lap:f.lap,seq,frameId:ui.frameId,
   version:profile?.version,reference:profile?.reference,track:m.trackId,direction:m.direction,
   age,ok,fresh,f,locked:false,pt:null,change:null,z:null,mark:null,wrap:false,stationTime:null,
   gap:null,action:null,eta:null,preview:false,entered:false,gear:null,refuel,lane,service,
   pit:lane||service,stopId:stop?.id??null,done:!!stop?.done,
   servicing:service&&lane&&(stop.added>0||stop.tyres==='likely'),
   summary:stop?.done&&typeof m.serviceSummary==='string'?m.serviceSummary:'',
   strategy:fresh&&m.strategy?.sid===f.sid&&m.strategy?.lap===f.lap?m.strategy:null};
  route(x,coach,profile,ui,m);
  if(!x.pt)f.delta=null;
  return x;
 };
})();
if(typeof module!=='undefined')module.exports={deriveRaceModel};

'use strict';
// Preview the next mapped turn. The guide still owns every live pedal command.
const Approach = (() => {
  const tips = {
    brake_earlier:'Начни тормозить чуть раньше.', brake_later:'Попробуй тормозить чуть позже.',
    gas_earlier:'Начни разгон чуть раньше.', gas_smooth:'Открывай газ плавнее.',
    release_smooth:'Отпускай тормоз плавнее.',
    exit_focus:'Сохрани скорость на выходе.',
    release_earlier:'Начни отпускать тормоз чуть раньше.',
    line_entry_left:'На входе держись левее.',line_entry_right:'На входе держись правее.',
    line_exit_left:'На выходе чуть левее.',line_exit_right:'На выходе чуть правее.',
    line_left:'В апексе чуть левее.',line_right:'В апексе чуть правее.',
    apex:'Сохраняй скорость в апексе.', early_lift:'Сверь точку сброса газа.',
    short:'Короткое торможение.',
    soft:'Лёгкое торможение.', gradual:'Плавный разгон.'
  };
  const reliable = item => item && !item.reason && item.quality>=.6 && item.quality<=1;
  const seconds = ms => (ms/1000).toFixed(3).replace('.',',')+' с';
  function referenceTip([br,release,gas,full]){
    if(br.key==='soft')return 'soft';
    if(br.key==='brake'){
      const hold=release.t-br.t;
      if(hold>=1.7)return ''; // TrackGuide schedules this just before the brake call.
      if(hold>=.15&&hold<=.65)return 'short';
    }
    return full.t-gas.t>=1.25?'gradual':'';
  }
  // A missed sector elsewhere must not invalidate a complete turn. Retain only
  // uninterrupted crossings of both boundaries, for one subsequent lap.
  function localTiming(){
    let run=null, previous=null, point=null, pending=null;
    function breakTrace(reset=false){
      point=pending=null;
      if(reset)run=previous=null;
    }
    function sample(m,trainer){
      const {f,stint}=m, g=trainer.g, t=trainer.before.time;
      const surface=trainer.driver?.surface, set=stint?.setId;
      if(run&&(run.sid!==f.sid||run.reference!==g.reference||run.car!==f.car||run.trackId!==g.trackId||
         run.surface!==surface||run.set!==set))breakTrace(true);
      if(run?.lid!==f.lid){
        previous=run&&run.lap+1===f.lap?run:null;
        run={sid:f.sid,lid:f.lid,lap:f.lap,car:f.car,trackId:g.trackId,reference:g.reference,surface,set,rows:new Map()};
        breakTrace();
      }
      if(!Number.isFinite(f.t)||!Number.isFinite(f.mono)){breakTrace();return previous}
      const a=point;
      if(a&&a.seq!=null&&a.seq===f.seq)return previous;
      point={t,seq:f.seq,lapTime:f.t,mono:f.mono};
      if(!a)return previous;
      const dt=f.t-a.lapTime, step=t-a.t, wall=f.mono-a.mono;
      if(!(dt>0&&dt<=.25&&wall>0&&Math.abs(wall-dt)<=.1&&step>0&&step<=2.2*dt+.12)){
        pending=null;
        return previous;
      }
      const crossing=boundary=>a.lapTime+dt*(boundary-a.t)/step;
      if(pending&&t>=pending.z.end){
        const {z,start}=pending;
        const ms=Math.round(1000*(crossing(z.end)-start));
        const ref=Math.round(1000*(z.end-z.start));
        if(ms>0&&ref>0)run.rows.set(z.n,{ms,loss_ms:ms-ref,approx:true});
        pending=null;
      }
      if(!pending){
        const z=g.zones.find(z=>a.t<z.start&&t>=z.start&&t<z.end);
        if(z)pending={z,start:crossing(z.start)};
      }
      return previous;
    }
    return {breakTrace,sample};
  }
  function create(enqueue){
    let report=null, current=null, session=null, held=null;
    const timing=localTiming();
    const queued=new Map();
    function load(r,lap,valid){
      report=null;
      if(!reliable(r)||!lap?.lid||lap.end||r.sid!==lap.sid||!Array.isArray(r.rows))return;
      const rows=new Map();
      for(const row of r.rows){
        if(!reliable(row)||row.kind!=='corner'||!(row.n>0)||!(row.ms>0&&row.ref_ms>0)||
           !Number.isFinite(row.ms)||!Number.isFinite(row.loss_ms)||row.loss_ms!==row.ms-row.ref_ms)continue;
        rows.set(row.n,row);
      }
      report={r,lap:{lid:lap.lid,lap:lap.lap,car:lap.car},rows,valid};
    }
    function frame(m,trainer,age,focus,drill){
      const last=current||held;
      current=held=null;
      m.turnTime='';
      const f=m.f, g=trainer?.g, d=trainer?.driver, t=trainer?.before?.time;
      if(!g||!trainer.locked||trainer.reversed||trainer.wide||!Number.isFinite(t)||
         m.source!=='live'||m.state!=='running'||!(age>=0&&age<=180)||!f?.lid||!f.sid||
         f.finished||f.pitActive||m.pitStop?.active||trainer.lid!==f.lid||trainer.sid!==f.sid||
         f.gear==='R'||f.car!==g.car||!(f.speed>=25)){
        // Preserve the loaded buffers, never the authority to speak or an
        // unfinished measurement. A fresh matching frame must rearm playback.
        if(g&&last&&m.source==='live'&&(m.state==='running'||m.state==='stale')&&
           f?.lid===last.lid&&f.sid===last.sid&&g.reference===last.reference&&
           last.car===f.car&&last.trackId===g.trackId&&
           f.car===g.car&&!f.pitActive&&!m.pitStop?.active&&!f.finished&&
           f.gear!=='R'&&!trainer.reversed&&!trainer.wide&&f.speed>=25&&
           (!trainer.locked||age>180||m.state==='stale'))held=last;
        timing.breakTrace(!g||trainer.reversed||f?.pitActive||m.pitStop?.active||f?.finished);
        return '';
      }
      const previous=timing.sample(m,trainer);
      if(session?.lid!==f.lid||session.sid!==f.sid||session.car!==f.car||
         session.trackId!==g.trackId||session.reference!==g.reference){
        session={lid:f.lid,sid:f.sid,car:f.car,trackId:g.trackId,reference:g.reference};
        queued.clear();
      }
      // Never skip over an intervening turn, even in single-zone practice.
      const z=g.zones.find(zone=>zone.marks[3].t>=t);
      if(!z||focus&&focus!==z.n||drill&&(drill.n!==z.n||drill.mode==='silent'))return '';
      const planned=d?.plans?.[z.n];
      const marks=planned?.lap===f.lap&&planned.surface===d.surface?planned.marks:z.marks;
      const referenceSpeed=g.path?.[trainer.index]?.[5];
      if(!(referenceSpeed>0))return '';
      const left=(marks[0].t-t)*Math.min(1,referenceSpeed/f.speed)-age/1000;
      if(left<=0||left>18)return '';
      const match=report&&report.lap.lid===f.lid&&report.lap.lap===f.lap&&report.r.sid===f.sid&&
        (report.lap.car==null||report.lap.car===f.car)&&
        report.r.reference===g.reference&&report.r.surface===d?.surface&&report.valid()&&
        (!report.r.tyres||!m.stint||report.r.tyres[0]===m.stint.front&&report.r.tyres[1]===m.stint.rear);
      const reviewed=match&&report.rows.get(z.n);
      const row=reviewed||previous?.rows.get(z.n);
      const habits=d?.habits;
      const goal=!focus&&!drill&&m.exercise?.status!=='active'&&d?.progress&&
        habits?.lap===f.lap&&habits.goal;
      let tip='';
      if(row){
        if(left<=15.5){
          const chain=match&&report.r.chains?.find(c=>c.first<=z.n&&z.n<=c.last);
          const diff=chain?chain.loss_ms:row.loss_ms;
          const sign=diff>0?'+':diff<0?'−':'';
          if(Number.isFinite(diff))m.turnTime=(chain?'Связка '+chain.first+'–'+chain.last+' · ':row.approx?'≈ ':'')+
            seconds(chain?chain.actual_ms:row.ms)+' · Δ '+sign+seconds(Math.abs(diff));
        }
        // Only the server can confirm a recurring problem. Never infer a later
        // brake or earlier throttle from a time loss alone.
        if(row.confirmations>=3&&Object.hasOwn(tips,row.code))tip=row.code;
      }
      if(goal){
        // Explicit drills and a selected turn take precedence. Keep timing on
        // the HUD for other turns without offering a competing instruction.
        if(goal.n!==z.n||f.trafficConfirmed||f.offTrack||f.pitExit||d.slip||
           f.t<d.slipUntil||d.surface!=='dry'||f.mono<d.coldUntil||
           d.gripLoss>=4||d.rearLoss>=4)return '';
        m.turnTime='◎ '+z.n+' · '+goal.streak+'/3'+(m.turnTime?' · '+m.turnTime:'');
        if(!tip)tip=goal.tip;
      }
      if(drill&&Object.hasOwn(tips,drill.code))tip=drill.code;
      if((tip==='gas_earlier'||tip==='brake_later'||tip==='apex'||tip==='early_lift'||tip==='release_earlier'||tip.startsWith('line_'))&&
          (d.surface!=='dry'||d.gripLoss>=4||d.rearLoss>=4||f.t<d.slipUntil||f.mono<d.coldUntil||f.trafficConfirmed||f.offTrack||
           f.speed>referenceSpeed+1||planned?.shift>0))tip='';
      if(!tip&&!goal)tip=referenceTip(z.marks);
      if((tip==='soft'||tip==='short'||tip.startsWith('brake_')||tip.startsWith('release_'))&&
          d?.liftOnly?.(z,f,f.lap,referenceSpeed))tip='';
      const text=tips[tip]||'';
      const caption=left<=15.5&&left>5.4?text:'';
      if(left<=7.5||trainer.quiet||!tip)return caption;
      const id=f.lid+':'+z.n, sid=f.sid, reference=g.reference;
      const origin=reviewed?report:previous||null;
      const now=performance.now();
      current={id,origin,tip,left,at:now-age,lid:f.lid,sid,reference,car:f.car,trackId:g.trackId};
      const old=queued.get(id);
      const timeMs=row?.ms??null, deltaMs=row?.loss_ms??null;
      if(old&&reviewed&&old.tip===tip&&old.timeMs===timeMs&&old.deltaMs===deltaMs){
        // A server result can confirm a preloaded local estimate verbatim.
        // Keep its buffers and refresh just the source validity guard.
        old.origin=origin;
        old.check=origin.valid;
      }
      // A report may arrive after prefetch, before the playback window. Replace
      // the estimate then, but never repeat a message that could have started.
      if(!old||reviewed&&!old.offered&&old.origin!==origin){
        const item={origin,tip,timeMs,deltaMs,offered:false,check:reviewed?origin.valid:null};
        queued.set(id,item);
        const same=point=>point?.id===id&&queued.get(id)===item&&point.origin===item.origin&&point.tip===tip&&
          point.reference===reference&&point.sid===sid&&(!item.check||item.check());
        const valid=()=>same(current)&&performance.now()-current.at<=180;
        const keep=()=>{
          const point=current||held;
          if(!same(point))return false;
          const gap=performance.now()-point.at;
          return gap<=1000&&point.left-gap/1000>7.5;
        };
        // Preview only the instruction. The previous lap stays on the HUD.
        // TrackGuide announces the actual gain/loss once the car exits.
        const keys=['tip'+tip.replaceAll('_','')];
        const ready=seconds=>{
          if(!valid()||!(seconds>0)||current.left>15.5||current.left-seconds<7.5)return false;
          item.offered=true;
          return true;
        };
        const meta={zone:z.n,options:[{mask:4,keys}],keep,tip,timeMs,deltaMs};
        enqueue(keys,'corner',text,f,valid,15000,ready,meta);
      }
      return caption;
    }
    return {frame,load};
  }
  return {create};
})();
if(typeof window!=='undefined')window.Approach=Approach;
if(typeof module!=='undefined')module.exports=Approach;

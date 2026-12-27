'use strict';
// Preview the next mapped turn. The guide still owns every live pedal command.
const Approach = (() => {
  const tips = {
    brake_earlier:'Начни тормозить чуть раньше.', brake_later:'Попробуй тормозить чуть позже.',
    gas_earlier:'Начни разгон чуть раньше.', gas_smooth:'Открывай газ плавнее.',
    release_smooth:'Отпускай тормоз плавнее.',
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
  function parts(row,tip){
    // Bit flags also identify the actual composition in the voice log.
    const clips={};
    if(row){
      const time=Math.round(row.ms/100), d=Math.round(Math.abs(row.loss_ms)/100);
      if(time>=10&&time<=300)clips[1]='clock'+time;
      if(!d)clips[2]='same';
      else if(d<10)clips[2]=(row.loss_ms>0?'slower':'faster')+d;
      else if(d<100)clips[2]=(row.loss_ms>0?'plus':'minus')+d;
      else clips[2]=row.loss_ms>0?'loss':'gain';
    }
    if(tip)clips[4]='tip'+tip.replaceAll('_','');
    // Never announce a bare time without context. A short pair can fit even
    // when the neutral reference reminder would make the full call too long.
    const available=(clips[1]?1:0)|(clips[2]?2:0)|(clips[4]?4:0);
    return [7,3,6,4,2].filter(mask=>(mask&available)===mask)
      .map(mask=>({mask,keys:[1,2,4].filter(bit=>bit&mask).map(bit=>clips[bit])}));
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
      if(run&&(run.sid!==f.sid||run.reference!==g.reference||run.car!==f.car||
         run.surface!==surface||run.set!==set))breakTrace(true);
      if(run?.lid!==f.lid){
        previous=run&&run.lap+1===f.lap?run:null;
        run={sid:f.sid,lid:f.lid,lap:f.lap,car:f.car,reference:g.reference,surface,set,rows:new Map()};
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
      report={r,lap:{lid:lap.lid,lap:lap.lap},rows,valid};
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
           f.car===g.car&&!f.pitActive&&!m.pitStop?.active&&!f.finished&&
           f.gear!=='R'&&!trainer.reversed&&!trainer.wide&&f.speed>=25&&
           (!trainer.locked||age>180||m.state==='stale'))held=last;
        timing.breakTrace(!g||trainer.reversed||f?.pitActive||m.pitStop?.active||f?.finished);
        return '';
      }
      const previous=timing.sample(m,trainer);
      if(session!==f.lid){session=f.lid;queued.clear()}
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
        report.r.reference===g.reference&&report.r.surface===d?.surface&&report.valid()&&
        (!report.r.tyres||!m.stint||report.r.tyres[0]===m.stint.front&&report.r.tyres[1]===m.stint.rear);
      const reviewed=match&&report.rows.get(z.n);
      const row=reviewed||previous?.rows.get(z.n);
      let tip='';
      if(row){
        if(left<=15.5){
          const sign=row.loss_ms>0?'+':row.loss_ms<0?'−':'';
          m.turnTime=(row.approx?'≈ ':'')+seconds(row.ms)+' · Δ '+sign+seconds(Math.abs(row.loss_ms));
        }
        // Only the server can confirm a recurring problem. Never infer a later
        // brake or earlier throttle from a time loss alone.
        if(row.confirmations>=3&&Object.hasOwn(tips,row.code))tip=row.code;
      }
      if(drill&&Object.hasOwn(tips,drill.code))tip=drill.code;
      if((tip==='gas_earlier'||tip==='brake_later'||tip==='apex'||tip==='early_lift')&&
          (d.surface!=='dry'||d.gripLoss>=4||f.t<d.slipUntil||f.mono<d.coldUntil||
           f.speed>referenceSpeed+1||planned?.shift>0))tip='';
      if(!tip)tip=referenceTip(z.marks);
      const text=tips[tip]||'';
      const caption=left<=15.5&&left>5.4?text:'';
      if(left<=7.5||trainer.quiet||(!tip&&!row))return caption;
      const id=f.lid+':'+z.n, sid=f.sid, reference=g.reference;
      const origin=reviewed?report:previous||null;
      const now=performance.now();
      current={id,origin,tip,left,at:now-age,lid:f.lid,sid,reference};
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
        // One turn goal per lap. Short windows favour its instruction.
        const options=parts(drill&&drill.detail!=='detail'?null:row,tip);
        if(drill){
          const cue=options.findIndex(o=>o.mask===4);
          if(cue>1)options.splice(1,0,options.splice(cue,1)[0]);
        }
        if(!options.length)return caption;
        const paired=options.some(o=>o.mask===3);
        const waitForFull=()=>paired&&valid()&&current.left>11&&performance.now()-now<450;
        const ready=(seconds,mask)=>{
          if(!valid()||!(seconds>0)||current.left>15.5||current.left-seconds<7.5)return false;
          if(paired&&mask!=null&&(mask&3)!==3&&current.left>12.5)return false;
          item.offered=true;
          return true;
        };
        const meta={zone:z.n,options,keep,waitForFull,tip,timeMs,deltaMs};
        enqueue(options[0].keys,'corner',text||('Зона '+z.n),f,valid,15000,ready,meta);
      }
      return caption;
    }
    return {frame,load};
  }
  return {create};
})();
if(typeof window!=='undefined')window.Approach=Approach;
if(typeof module!=='undefined')module.exports=Approach;

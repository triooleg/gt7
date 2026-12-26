'use strict';
// Preview the next mapped turn. The guide still owns every live pedal command.
const Approach = (() => {
  const tips = {
    brake_earlier:'Начни тормозить чуть раньше.', brake_later:'Попробуй тормозить чуть позже.',
    gas_earlier:'Начни разгон чуть раньше.', gas_smooth:'Открывай газ плавнее.',
    release_smooth:'Отпускай тормоз плавнее.',
    long:'Длинное торможение.', short:'Короткое торможение.',
    soft:'Лёгкое торможение.', gradual:'Плавный разгон.'
  };
  const reliable = item => item && !item.reason && item.quality>=.6 && item.quality<=1;
  const seconds = ms => (ms/1000).toFixed(3).replace('.',',')+' с';
  function referenceTip([br,release,gas,full]){
    if(br.key==='soft')return 'soft';
    if(br.key==='brake'){
      const hold=release.t-br.t;
      if(hold>=1.7)return 'long';
      if(hold>=.15&&hold<=.65)return 'short';
    }
    return full.t-gas.t>=1.25?'gradual':'';
  }
  function parts(row,tip){
    const keys=[];
    if(row){
      const time=Math.round(row.ms/100), d=Math.round(Math.abs(row.loss_ms)/100);
      if(time>=10&&time<=300)keys.push('turn'+time);
      if(!d)keys.push('same');
      else if(d<10)keys.push((row.loss_ms>0?'lost':'win')+d);
      else if(d<100)keys.push((row.loss_ms>0?'plus':'minus')+d);
      else keys.push(row.loss_ms>0?'loss':'gain');
    }
    if(tip)keys.push('tip'+tip.replaceAll('_',''));
    return keys;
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
    let report=null, current=null, session=null;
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
    function frame(m,trainer,age,focus){
      current=null;
      m.turnTime='';
      const f=m.f, g=trainer?.g, d=trainer?.driver, t=trainer?.before?.time;
      if(!g||!trainer.locked||trainer.reversed||trainer.wide||!Number.isFinite(t)||
         m.source!=='live'||m.state!=='running'||!(age>=0&&age<=180)||!f?.lid||!f.sid||
         f.finished||f.pitActive||m.pitStop?.active||trainer.lid!==f.lid||trainer.sid!==f.sid||
         f.gear==='R'||f.car!==g.car||!(f.speed>=25)){
        timing.breakTrace(!g||trainer.reversed||f?.pitActive||m.pitStop?.active||f?.finished);
        return '';
      }
      const previous=timing.sample(m,trainer);
      if(session!==f.lid){session=f.lid;queued.clear()}
      // Never skip over an intervening turn, even in single-zone practice.
      const z=g.zones.find(zone=>zone.marks[3].t>=t);
      if(!z||focus&&focus!==z.n)return '';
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
        if(left<=13){
          const sign=row.loss_ms>0?'+':row.loss_ms<0?'−':'';
          m.turnTime=(row.approx?'≈ ':'')+seconds(row.ms)+' · Δ '+sign+seconds(Math.abs(row.loss_ms));
        }
        // Only the server can confirm a recurring problem. Never infer a later
        // brake or earlier throttle from a time loss alone.
        if(row.confirmations>=3&&Object.hasOwn(tips,row.code))tip=row.code;
      }
      if((tip==='gas_earlier'||tip==='brake_later')&&
          (d.surface!=='dry'||d.gripLoss>=4||f.t<d.slipUntil||f.mono<d.coldUntil||
           f.speed>referenceSpeed+1||planned?.shift>0))tip='';
      if(!tip)tip=referenceTip(z.marks);
      const text=tips[tip]||'';
      const caption=left<=13&&left>5.4?text:'';
      if(left<=7.5||trainer.quiet||(!tip&&!row))return caption;
      const id=f.lid+':'+z.n;
      const origin=reviewed?report:previous||null;
      current={id,origin,tip,left,at:performance.now()-age};
      const old=queued.get(id);
      // A report may arrive after prefetch, before the playback window. Replace
      // the estimate then, but never repeat a message that could have started.
      if(!old||reviewed&&!old.offered&&old.origin!==origin){
        const item={origin,offered:false};
        queued.set(id,item);
        const valid=()=>current?.id===id&&queued.get(id)===item&&current.origin===origin&&current.tip===tip&&
          (!reviewed||origin.valid())&&performance.now()-current.at<=180;
        const ready=seconds=>{
          if(!valid()||!(seconds>0)||current.left>13||current.left-seconds<7.5)return false;
          item.offered=true;
          return true;
        };
        enqueue(parts(row,tip),'corner',text||('Зона '+z.n),f,valid,15000,ready);
      }
      return caption;
    }
    return {frame,load};
  }
  return {create};
})();
if(typeof window!=='undefined')window.Approach=Approach;
if(typeof module!=='undefined')module.exports=Approach;

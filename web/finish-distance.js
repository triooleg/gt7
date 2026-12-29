'use strict';

// Count crossings still required, including the one at the end of the current lap.
// Fuel range is a separate quantity and must never stand in for race distance.
const FinishDistance=(()=>{
  const finite=Number.isFinite;
  const positive=n=>Number.isInteger(n)&&n>0;
  function read(m){
    const f=m?.f;
    if(!positive(f?.lap)||f.finished||!['running','pause'].includes(m.state))return null;
    const cfg=m.finishPlan;
    let left,minutes=null,timed=false,uncertain=false;
    let fraction=finite(m.fraction)?Math.max(0,Math.min(1,m.fraction)):null;
    if(positive(f.total)){
      left=f.total-f.lap+1;
    }else if(positive(cfg?.laps)){
      left=cfg.laps-f.lap+1;
    }else if(cfg?.seconds>0&&finite(cfg.seconds)){
      timed=true;
      minutes=Math.ceil(cfg.seconds/60);
      if(!(cfg.pace>0&&finite(cfg.pace)))return {left:null,minutes,timed,range:null,balance:null,uncertain:true};
      if(fraction===null&&finite(f.t))fraction=Math.min(1,Math.max(0,f.t/cfg.pace));
      if(fraction===null)return null;
      const plan=m.strategy;
      const chosen=plan?.sid===f.sid&&plan.validity==='valid'?plan.chosen:null;
      uncertain=cfg.rule==='leader';
      left=positive(chosen?.laps)&&chosen.laps>=f.lap?chosen.laps-f.lap+1:
        Math.max(1,Math.ceil(cfg.seconds/cfg.pace+fraction-1e-9))+(cfg.rule==='extra'?1:0);
    }
    if(!positive(left))return null;
    let range=null,balance=null;
    const p=m.plan,metrics=m.fuelMetrics;
    if(m.state==='running'&&f.sid&&p?.sid===f.sid&&p.lap===f.lap&&p.samples>=3&&
       metrics?.sid===f.sid&&metrics.lap===f.lap&&metrics.seq===f.seq&&!metrics.constant&&
       metrics.level?.state==='available'&&metrics.level.age_ms<=180&&
       !m.invalidReason&&!m.reversed&&!f.pitActive&&!m.pitStop?.active&&
       [p.rate,p.reserve,f.fuel,f.capacity].every(finite)&&p.rate>0&&p.rate<=f.capacity&&
       p.reserve>=0&&p.reserve<=f.capacity&&f.fuel>=0&&f.fuel<=f.capacity){
      const reach=Math.max(0,f.fuel-p.reserve)/p.rate;
      range=Math.floor(reach+1e-9);
      if(!uncertain){
        if(fraction!==null)balance=reach-(left-fraction);
        else if(reach>=left||reach<left-1)balance=reach-left;
      }
    }
    return {left,timed,minutes,range,balance,uncertain};
  }
  function format(m){
    const d=read(m);
    return !d?'—':d.timed?(d.left?'≈'+d.left+' · ':'')+d.minutes+'′':String(d.left);
  }
  return {read,format};
})();
if(typeof module!=='undefined')module.exports=FinishDistance;

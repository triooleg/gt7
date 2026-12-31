'use strict';

// The optimiser runs on the server. This controller only samples line crossings
// and invalidates a plan when its inputs have materially changed.
const StrategyLive=(()=>{
  const finite=Number.isFinite;
  const median=values=>{
    const a=[...values].sort((x,y)=>x-y),n=a.length;
    return (a[n>>1]+a[(n-1)>>1])/2;
  };
  const bounds=a=>a.length?[Math.min(...a),Math.max(...a)]:null;
  const signature=p=>p&&JSON.stringify([p.scenario,p.stops.map(s=>[s.lap,s.compound])]);
  function choose(result,selected,previous,noise){
    const plans=result.plans,first=plans[0];
    const matching=p=>p&&plans.find(q=>signature(q)===signature(p));
    const manual=matching(selected),same=matching(previous);
    if(selected)return manual||null;
    if(same&&same.laps===first.laps&&(!result.ranked||same.seconds-first.seconds<=noise))return same;
    return first||null;
  }

  // Keep the authenticated strategy payload compact. Segment numbers are
  // chronological within this request, never session or lap identifiers.
  function paceHistory(profile,front,rear,surface,capacity){
    const k=profile?.key;
    if(!k||front==='unknown'||front!==rear||k.front!==front||k.rear!==rear||
       k.surface!==surface||!(k.fuel_x>0&&k.wear_x>0)||!Array.isArray(profile.sources))return;
    const rows=[],ids=new Map();
    const sources=profile.sources.filter(r=>!r.excluded&&r.sid&&r.started!=null&&
      Number.isInteger(r.stint)&&Number.isInteger(r.age)&&finite(r.pace)&&r.pace>5)
      .sort((a,b)=>a.started<b.started?-1:a.started>b.started?1:a.lap-b.lap).slice(-48);
    for(const r of sources){
      const id=r.sid+'/'+r.stint;
      if(!ids.has(id))ids.set(id,ids.size);
      rows.push([ids.get(id),r.age,+r.pace.toFixed(3),r.rate>0&&finite(r.rate)?+(r.rate*capacity/100).toFixed(5):null]);
    }
    return {weather:surface,compound:front,rows};
  }

  function create(view,request,announce){
    let cleanLap,paceState,profileSource,entryPlan,lockedVisit,actualVisit,measuredFlow;
    let revision=0,distance,serviceId,connection=0;
    let config,session,current,report,lastQuery,pending,version=0,choice;
    let clockSession,raceStart,pausedAt,elapsedPause,condition,line,lastFuel,lastTime,lastSeq;
    let samples,services,initial,front,rear,passed,decision,critical,announced,failedAt;
    function invalidate(){
      version++;revision++;
      paceState=cleanLap=profileSource=entryPlan=null;
      pending=lastQuery=report=null;
    }
    function reset(){
      invalidate();connection++;
      clockSession=session=condition=line=lastFuel=lastTime=lastSeq=pausedAt=raceStart=failedAt=null;
      distance=serviceId=lockedVisit=actualVisit=measuredFlow=null;
      elapsedPause=0;
      samples=[];
      services=new Map();
      announced=new Map();
      initial=front=rear=choice=null;
      critical=decision=passed=false;
    }
    reset();

    function observe(m,f,fuel,surface){
      const stint=m.stint||{},stop=m.pitStop;
      const known=(v,fallback)=>v&&v!=='unknown'?v:fallback;
      const oldFront=front||config.front||'unknown',oldRear=rear||config.rear||'unknown';
      front=known(stint.front,oldFront);
      rear=known(stint.rear,oldRear);
      if(!initial)initial=stop?[oldFront,oldRear]:[front,rear];
      if(stop?.active&&stop.id&&!services.has(stop.id))
        services.set(stop.id,{before:[oldFront,oldRear]});
      if(stop?.done&&stop.id&&(!stop.sid||stop.sid===session)){
        const old=services.get(stop.id);
        const before=old?.before||[oldFront,oldRear];
        const tyres=stint.stop===stop.id&&stint.service==='changed';
        const change=tyres&&front===rear&&front!=='unknown'&&
          before.every(v=>v&&v!=='unknown'&&v!==front);
        services.set(stop.id,{before,entry:true,tyres,change,refuel:stop.added>=.05,
          lap:stop.lap,used:tyres&&front===rear?front:null});
      }
      const conditions=[surface,front,rear,stint.setId].join('/');
      if(condition!==conditions){
        samples=[];
        if(line)line.bad=true;
        condition=conditions;
      }
      const refuel=lastFuel!==null&&fuel-lastFuel>.05;
      const pit=!!(stop?.active||f.pitActive);
      const invalid=pit||refuel||m.reversed||f.gear==='R'||!!m.invalidReason||
        (lastTime!==null&&f.mono-lastTime>1.5);
      if(!line||line.lap!==f.lap){
        announced.clear();
        cleanLap=null;
        if(line&&!line.bad&&!invalid&&f.lap===line.lap+1){
          const pace=f.last>0?f.last/1000:f.mono-line.time,rate=line.fuel-fuel;
          if(pace>5&&rate>0&&Math.abs(f.mono-line.time-pace)<Math.max(2,pace*.05)){
            samples.push({pace,rate});
            cleanLap=line.lap;
            if(samples.length>9)samples.shift();
          }
        }
        line={lap:f.lap,time:f.mono,fuel,bad:f.t>1||m.fraction>.02};
        decision=passed=false;
      }
      if(invalid)line.bad=true;
      lastFuel=fuel;
      lastTime=f.mono;
      lastSeq=f.seq;
      return {pit,refuel};
    }

    function estimate(){
      const values=k=>samples.map(x=>x[k]);
      const p=median(values('pace')),r=median(values('rate'));
      const good=samples.filter(x=>Math.abs(x.pace-p)<=.15*p&&Math.abs(x.rate-r)<=.25*r);
      const rates=good.map(x=>x.rate),paces=good.map(x=>x.pace);
      return {samples:good.length,rate:good.length>=3?median(rates):null,
        pace:good.length>=3?median(paces):null,best_rate:good.length>=3?Math.min(...rates):null,
        observations:{rate:bounds(rates),pace:bounds(paces)}};
    }

    function obligations(){
      const stops=[...services.values()].filter(s=>
        s.lap>=(config.open||1)&&s.lap<=(config.close||Infinity)&&s[config.service||'entry']);
      const used=new Set();
      if(initial[0]===initial[1]&&initial[0]&&initial[0]!=='unknown')used.add(initial[0]);
      for(const s of services.values())if(s.used)used.add(s.used);
      return {stops:stops.length,changed:[...services.values()].some(s=>s.change),used:[...used]};
    }

    function action(result,chosen){
      const next=chosen?.stops[0];
      if(result.urgent||critical)return 'Мало топлива';
      if(next)return 'Боксы · кр. '+next.lap;
      if(chosen)return 'Без остановки';
      if(result.no_stop_allowed&&result.save>0)return result.achieved?'Экономия':'Цель расхода';
      return 'Проверь план';
    }

    async function calculate(live,observations){
      const id=++version;
      pending=id;
      lastQuery=live;
      const previous=view.selected()||choice;
      try{
        const inputs={...config};
        if(inputs.pace==null&&live.profilePace>0)inputs.pace=live.profilePace;
        if(inputs.rate==null&&live.profileRate>0){
          inputs.rate=live.profileRate;
          inputs.multiplier=1;
        }
        const result=await request({config:inputs,live});
        if(version!==id)return;
        if(live.sid&&((result.sid!=null&&result.sid!==live.sid)||
           (result.revision!=null&&result.revision!==revision)||
           (result.source_seq!=null&&result.source_seq!==live.source_seq)))throw Error('Пересчёт…');
        const spread=observations?.pace;
        const chosen=choose(result,view.selected(),previous,
          result.projection&&result.plans[0]?.timeRange?
            Math.max(1,(result.plans[0].timeRange[1]-result.plans[0].timeRange[0])/2):
            spread?Math.max(1,(spread[1]-spread[0])/2):1);
        choice=chosen;
        const plan_id=chosen?'ABC'[result.plans.indexOf(chosen)]:null;
        const missing=!!view.selected()&&!chosen;
        report={...result,chosen,observations,sid:live.sid,revision,source_seq:live.source_seq,
          lap:live.lap,plan_id,scenario:chosen?.scenario??null,pit_window:result.window??null,
          reason:missing?'selection':result.reason,validity:chosen?'valid':'unavailable',
          action:missing?'Проверь план':action(result,chosen)};
        if(result.projection&&actualVisit)report.visit=actualVisit;
        view.update(report);
        failedAt=null;
      }catch(error){
        if(version!==id)return;
        report=null;
        failedAt=lastTime;
        view.update(null,error.message||'Расчёт недоступен');
      }finally{
        if(version===id)pending=null;
      }
    }

    function voice(key,f,tag){
      const danger=tag==='danger';
      const token=danger?f.lap+'/danger':[f.lap,revision,tag,report?.plan_id,key].join('/');
      if(announced.has(token))return;
      const sid=session,lap=f.lap,rev=revision,card=report,epoch=connection;
      const valid=()=>!!(connection===epoch&&session===sid&&line?.lap===lap&&current?.fresh&&config&&
        (danger?critical||report?.urgent:rev===revision&&!pending&&!critical&&!report?.urgent&&
          card?.plan_id===report?.plan_id&&card?.sid===report?.sid&&
          (tag!=='forecast'||current.forecast===key)&&
          (tag!=='pace'||paceState?.key===key&&paceState.confirmed)&&
          (tag!=='box'||current.canEnter&&card.chosen.stops[0].add===report.chosen?.stops[0]?.add)));
      if(valid()){
        const record={revision:rev,source_seq:f.seq,plan_id:danger?null:card.plan_id,
          release:()=>{if(announced.get(token)===record)announced.delete(token)}};
        announced.set(token,record);
        if(announce(key,f,valid,record)===false)record.release();
        return announced.has(token);
      }
    }

    function comparePace(f){
      const costs=report.chosen?.costs;
      if(!config.pace_model||!report.complete||!finite(costs?.gain)||!finite(costs.uncertainty)||
         Math.abs(costs.gain)<=Math.max(.1,costs.uncertainty)||line.bad||cleanLap!==f.lap-1){
        paceState=null;
        return;
      }
      const key=costs.gain>0?'paceeco':'pacepit';
      const group=[revision,report.scenario,report.chosen.laps,signature(report.chosen)].join('/');
      if(paceState?.group!==group||paceState.key!==key){
        paceState={group,key,lap:cleanLap,confirmed:false};
        return;
      }
      if(paceState.lap===cleanLap)return;
      if(!paceState.confirmed&&paceState.lap+1===cleanLap){
        paceState.confirmed=true;
        voice(key,f,'pace');
      }
      paceState.lap=cleanLap;
    }

    // The headless Discord runner has no confirmed A/B/C configuration.
    // Reuse GT7's session forecast, never infer race rules or litres.
    let automatic=null,autoCall=null;
    function automaticFuel(m,f,fresh){
      automatic=null;
      const p=m.plan,metrics=m.fuelMetrics;
      if(!fresh||!p?.urgent||p.sid!==f.sid||p.lap!==f.lap||!Number.isInteger(p.version)||
        !Number.isInteger(f.total)||f.total<f.lap||p.remaining!==f.total-f.lap+1||
        ![p.samples,p.rate,p.balance,p.reserve].every(finite)||
        !(p.samples>=3&&p.rate>0&&p.rate<=f.capacity&&p.balance<0&&p.reserve>=0)||
        !finite(f.fuel)||f.fuel<0||f.fuel>f.capacity||!finite(f.capacity)||
        !finite(p.seq)||!finite(f.seq)||((f.seq-p.seq)>>>0)>=0x80000000||
        metrics?.constant||metrics?.sid!==f.sid||metrics.lap!==f.lap||metrics.seq!==f.seq||
        metrics.level?.state!=='available'||!finite(metrics.level.age_ms)||metrics.level.age_ms>180||
        m.invalidReason||m.reversed||f.gear==='R'||f.pitActive||m.pitStop?.active)return;
      let key;
      if(p.status==='pit'&&p.pit_lap===f.lap&&f.lap<f.total&&p.fill>0){
        key='box';
      }else if(p.status==='save'&&f.lap===f.total&&p.balance < -p.reserve){
        key='fuelcritical';
      }else return;
      const token=[f.sid,f.lap,key].join('/');
      // Avoid a second, longer server call even after the entry window closes.
      const repeat=autoCall?.token===token;
      const progress=finite(m.fraction)?m.fraction:f.last>0?f.t*1000/f.last:null;
      if(key==='box'&&!(finite(progress)&&progress>=0&&progress<.65)){
        if(repeat)automatic={token};
        return;
      }
      if(!repeat&&!(f.speed>=25&&f.brake<=5))return;
      automatic={token,version:p.version};
      if(repeat)return;
      const epoch=connection;
      const valid=()=>!config&&epoch===connection&&current?.fresh&&
        automatic?.token===token&&automatic.version===p.version;
      const record={token,revision:p.version,source_seq:f.seq,plan_id:null,
        release:()=>{if(autoCall===record)autoCall=null}};
      autoCall=record;
      if(announce(key,f,valid,record)===false){
        record.release();
        automatic=null;
      }
    }

    function frame(m,age=0,surface){
      const f=m.f;
      const live=m.source==='live'&&f?.sid&&f.lap>0;
      const fresh=live&&m.state==='running'&&!f.finished&&Math.max(age,m.age||0)<=180;
      current={m,age,surface,fresh};
      delete m.strategy;
      delete m.finishPlan;
      delete m.refuelIntent;
      if(!config)return automaticFuel(m,f,fresh);
      automatic=null;
      if(live&&(session||clockSession)&&(session||clockSession)!==f.sid){
        reset();
        config=null;
        view.deactivate();
        return;
      }
      // Race distance remains useful even in events with fuel consumption off.
      if(live&&(fresh||m.state==='pause')&&finite(f.mono)){
        clockSession=f.sid;
        if(config.laps)m.finishPlan={laps:config.laps};
        if(config.duration){
          const pace=estimate().pace||config.pace||(f.last>0?f.last/1000:null);
          if(raceStart==null&&fresh&&(config.remaining!=null||f.lap===1||pace>0)){
            raceStart=f.mono-(config.remaining==null?(f.lap-1)*pace+(f.t||0):0);
          }
          if(raceStart!=null){
            if(!fresh&&pausedAt===null)pausedAt=lastTime??f.mono;
            if(fresh&&pausedAt!=null){elapsedPause+=f.mono-pausedAt;pausedAt=null}
            const seconds=Math.max(0,(config.remaining??config.duration)-((pausedAt??f.mono)-raceStart-elapsedPause));
            m.finishPlan={seconds,pace,rule:config.rule};
          }
        }
      }
      if(!fresh){
        entryPlan=null;
        if(line)line.bad=true;
        if(m.state==='pause'&&pausedAt===null)pausedAt=lastTime;
        if(f?.finished&&(pending||report)){
          invalidate();
          critical=false;
          view.update(null,'Заезд завершён');
        }
        return;
      }
      if(!(f.capacity>0&&finite(f.fuel)&&f.fuel>=0&&f.fuel<=f.capacity&&finite(f.mono))){
        current.fresh=false;
        if(line)line.bad=true;
        return;
      }
      if(!session){
        invalidate();
        session=f.sid;
        if(!config.duration)raceStart=f.mono;
      }
      if(pausedAt!==null){elapsedPause+=f.mono-pausedAt;pausedAt=null}
      if(lastSeq!=null&&f.seq!=null&&((f.seq-lastSeq)>>>0)>=0x80000000){
        current.fresh=false;return;
      }
      const capacity=config.unit==='%'?100:config.capacity;
      const fuel=f.fuel*(capacity/f.capacity);
      const lastCondition=condition;
      const {pit,refuel}=observe(m,f,fuel,surface);
      if(pit){
        // Capture the last accepted target BEFORE invalidate() advances the
        // revision. The configured entry marker can precede the limiter.
        const service=m.pitStop;
        if(service?.active&&service.sid===session&&report?.projection&&report.validity==='valid'&&
           report.revision===revision&&report.chosen?.stops?.[0]?.lap===service.lap&&
           service.id&&lockedVisit?.id!==service.id){
          actualVisit=null;
          lockedVisit={id:service.id,revision,plan:report.plan_id,unit:config.unit,
            target:report.chosen.stops[0].to,capacity,car:f.car};
        }
        if(entryPlan&&entryPlan.revision===revision&&service?.active&&service.sid===session&&
           service.lap===entryPlan.lap&&entryPlan.total===f.total&&surface===entryPlan.surface&&
           !m.reversed&&f.gear!=='R'&&f.mono-entryPlan.at<=30&&f.mono>=entryPlan.at)
          m.refuelIntent=entryPlan;
        entryPlan=null;
        current.fresh=false;
        if(report||pending){
          invalidate();
          view.update(null,'Обслуживание…');
        }
        return;
      }
      const {observations,...stats}=estimate();
      const profile=m.driveProfile;
      const trusted=profile?.pace?.count>=3&&profile.key.fuel_x!=null&&profile.key.wear_x!=null;
      const profilePace=trusted?profile.pace.median:null;
      const profileRate=trusted&&profile.rate.count>=3?profile.rate.median*capacity/100:null;
      const pace=stats.pace||config.pace||profilePace;
      const rate=stats.rate??(config.rate!=null?config.rate*(config.multiplier||1):profileRate);
      const fraction=finite(m.fraction)?Math.min(1,Math.max(0,m.fraction)):
        pace>0&&finite(f.t)?Math.max(0,Math.min(1,f.t/pace)):null;
      const entry=config.pitEntry??.8;
      const before=decision,wasPassed=passed,wasCritical=critical;
      if(fraction!==null){
        decision ||= fraction>=entry-(pace>0?Math.max(.1,10/pace):.15);
        passed ||= fraction>=entry;
      }
      current.canEnter=!passed&&!m.reversed&&f.gear!=='R'&&fraction!==null&&
        entry-fraction>(pace>0?4/pace:.12);
      // Urgent can simply mean a scheduled stop on this lap. Do not
      // replace a confirmed manual box call with a false empty-tank alarm.
      const danger=m.plan?.urgent&&(m.plan.status!=='pit'||m.plan.reason==='short');
      critical=!!danger||fuel<=0||rate>0&&fraction!==null&&fuel+1e-6<rate*(1-fraction);
      if(lockedVisit&&lockedVisit.id!==m.pitStop?.id)lockedVisit=null;
      const served=m.pitStop?.done&&m.pitStop.id&&serviceId!==m.pitStop.id;
      if(served){
        serviceId=m.pitStop.id;
        const done=m.pitStop;
        actualVisit=null;
        if(done.sid===session&&done.capacity===f.capacity&&finite(done.entryLevel)&&finite(done.finalLevel)){
          if(lockedVisit?.id===done.id&&lockedVisit.unit===config.unit&&lockedVisit.car===f.car&&
             lockedVisit.capacity===capacity&&finite(lockedVisit.target)){
            const scale=capacity/f.capacity;
            actualVisit={revision:lockedVisit.revision,plan:lockedVisit.plan,
              expected:Math.max(0,lockedVisit.target-done.entryLevel*scale),
              actual:Math.max(0,(done.finalLevel-done.entryLevel)*scale)};
          }
          if(config.unit==='l'&&done.capacity===capacity&&done.measuredFlow>=.001&&done.measuredFlow<=1000)
            measuredFlow={rate:done.measuredFlow,car:f.car,capacity};
        }
        lockedVisit=null;
        view.serviced?.(m.pitStop.lap);
      }
      const state=obligations();
      const c=m.stint?.condition,manual=view.selected();
      // Never replace a hand-picked fuel schedule with an automatic tyre
      // decision. A selected combined plan remains eligible while supported.
      const grip=c?.confidence==='high'&&(!manual||manual.tyreCheck)&&!m.stint.confirm&&
        !m.invalidReason&&!m.reversed&&f.gear!=='R'&&c.sid===session&&c.lap===f.lap&&
        c.surface===surface&&surface==='dry'&&c.setId===m.stint.setId?c:null;
      const change=[condition,profilePace,profileRate,state.stops,state.used.join(','),state.changed,
        grip?.remaining,grip?.replace,grip?.paceLossMs].join(':');
      const remaining=config.duration?m.finishPlan?.seconds??null:null;
      if(config.duration&&raceStart!=null&&pace>0)m.finishPlan={seconds:remaining,pace,rule:config.rule};
      const liveData={...stats,...state,lap:f.lap,fraction,
        profilePace,profileRate,
        fuel:fraction===null&&!line.bad?line.fuel:fuel,capacity,front,rear,weather:surface,
        age:finite(m.stint?.setLap)?Math.max(0,f.lap-m.stint.setLap):null,
        passed,remaining,previous:(view.selected()||choice)?.stops[0]?.lap??null};
      if(grip)liveData.condition=grip;
      if(observations.pace&&stats.pace)liveData.paceSpread=Math.max(
        stats.pace-observations.pace[0],observations.pace[1]-stats.pace);
      if(measuredFlow&&measuredFlow.car===f.car&&measuredFlow.capacity===capacity&&config.unit==='l')
        liveData.measuredFlow=measuredFlow.rate;
      const deviation=lastQuery&&lastQuery.fraction!=null&&fraction!==null&&rate>0&&
        Math.abs(lastQuery.fuel-fuel-rate*(fraction-lastQuery.fraction))>Math.max(.2,rate*.12);
      // An unconfirmed change or a replacement alert from TyreLife makes
      // extrapolating the previous set unsafe, even after a fuel-only stop.
      const activeProfile=config.pace_model&&!m.stint?.confirm&&!m.stint?.assessment?.replace&&!grip?.replace?
        m.driveProfile:null;
      const distanceChanged=distance!==f.total||profileSource!==activeProfile;
      profileSource=activeProfile;
      distance=f.total;
      const material=lastCondition!==condition||served||distanceChanged||refuel||
        (line.change&&change!==line.change);
      if(material){revision++;paceState=entryPlan=null}
      const transition=material||lastQuery?.lap!==f.lap||change!==line.change||before!==decision||
        wasPassed!==passed||refuel||critical!==wasCritical;
      const now=f.mono;
      if(transition||(!pending&&now-line.queryTime>=3&&(deviation||failedAt!==null))){
        if(material||lastQuery?.lap!==f.lap||change!==line.change||passed||refuel||critical!==wasCritical){
          report=null;
          if(view.selected()&&view.pending)view.pending();else view.update(null,'Пересчёт…');
        }
        line.change=change;
        line.queryTime=now;
        if(activeProfile)liveData.history=paceHistory(activeProfile,front,rear,surface,capacity);
        calculate({...liveData,sid:session,revision,source_seq:f.seq},observations);
      }
      if(critical||report?.urgent)voice('fuelcritical',f,'danger');
      if(pending||critical||failedAt!==null)m.strategy={unit:config.unit,fuel,capacity,sid:session,
        revision,lap:f.lap,source_seq:f.seq,validity:pending?'pending':'unavailable',
        action:critical?'Мало топлива':pending?'Расчёт…':'Проверь план'};
      if(!report||pending)return;
      const stop=report.chosen?.stops[0];
      if(stop&&(stop.lap<f.lap||stop.lap===f.lap&&passed))return;
      m.strategy={...report,action:action(report,report.chosen),fuel,capacity,
        range:report.rate>0?Math.max(0,(fuel-config.reserve)/report.rate):report.range};
      if(!passed&&config.refuel_guide&&config.refuel){
        entryPlan=stop?.lap===f.lap&&stop.add>0&&report.validity==='valid'&&
          !m.reversed&&f.gear!=='R'?Object.freeze({sid:session,lap:f.lap,total:f.total,surface,
            revision,plan_id:report.plan_id,target:stop.to,unit:config.unit,at:f.mono}):null;
      }
      if(report.reason==='selection')return;
      if(pending||critical||report.urgent||m.reversed||f.gear==='R')return;
      // Only warn for an actual refuelling stop in the selected scenario.
      // A timed finish can require an extra lap; use the solver's finish lap.
      const until=stop?.lap-f.lap, reach=m.strategy.range;
      const finishDistance=report.chosen?.laps-f.lap+1-fraction;
      if(config.refuel&&stop?.add>0&&[1,2].includes(until)&&fraction!==null&&
         report.rate>0&&finite(reach)&&finishDistance>reach+1e-6&&
         (!config.duration||remaining>0)&&!m.fuelMetrics?.constant&&!refuel&&!passed){
        const count=Math.floor(reach);
        const cue=until===2?'fuelsoon':'fuelnext';
        current.forecast=cue+(count<=200?count:'');
        if(line.warned!==revision&&f.speed>=25&&f.brake<=5){
          if(voice(current.forecast,f,'forecast'))line.warned=revision;
        }
      }
      if(config.pace_model&&stop?.lap!==f.lap)comparePace(f);
      if(stop?.lap===f.lap&&current.canEnter){
        const litres=stop.add;
        voice(!config.refuel_guide&&config.unit==='l'&&Number.isInteger(litres)&&litres>0&&litres<=200?'box'+litres:'box',f,'box');
      }else if(!report.chosen&&report.no_stop_allowed&&report.achieved&&config.unit==='l'&&report.save>0){
        const tenths=Math.ceil(report.save*10-1e-6);
        if(tenths>=1&&tenths<=99&&finite(stats.best_rate)&&stats.best_rate<=report.rate-tenths/10+1e-6)
          voice('save'+tenths,f,'save');
      }
    }

    view.onchange=()=>{
      automatic=null;
      const next=view.config();
      if(!next||!session)reset();
      else {
        // Keep the service history while retiring the previous plan.
        invalidate();
        choice=null;
        if(config!==next){
          lockedVisit=actualVisit=null;
          condition=lastFuel=line=null;
          raceStart=next.remaining!=null?lastTime:null;
          elapsedPause=0;pausedAt=null;
        }
      }
      config=next;
      if(!config){view.update(null);return}
      if(current?.fresh)frame(current.m,current.age,current.surface);
      else if(!session)calculate({},{rate:null,pace:null});
    };
    function disconnect(){
      automatic=null;
      if(current)current.fresh=false;
      if(line)line.bad=true;
      lastSeq=null;connection++;
      invalidate();
      if(config)view.update(null,'Пересчёт…');
    }
    const snapshot=()=>current?.fresh&&current.m.strategy?.revision===revision?current.m.strategy:null;
    return {frame,disconnect,snapshot,active:()=>!!(automatic||config&&session)};
  }
  return {create};
})();
if(typeof module!=='undefined')module.exports=StrategyLive;

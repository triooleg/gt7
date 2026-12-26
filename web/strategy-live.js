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
    if(manual)return manual;
    if(same&&same.laps===first.laps&&(!result.ranked||same.seconds-first.seconds<=noise))return same;
    return first||null;
  }

  function create(view,request,announce){
    let config,session,current,report,lastQuery,pending,version=0,choice;
    let raceStart,pausedAt,elapsedPause,condition,line,lastFuel,lastTime,lastSeq;
    let samples,services,initial,front,rear,passed,decision,critical,announced,failedAt;
    function invalidate(){
      version++;
      pending=lastQuery=report=null;
    }
    function reset(){
      invalidate();
      session=condition=line=lastFuel=lastTime=lastSeq=pausedAt=raceStart=failedAt=null;
      elapsedPause=0;
      samples=[];
      services=new Map();
      announced=new Set();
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
        if(line&&!line.bad&&!invalid&&f.lap===line.lap+1){
          const pace=f.last>0?f.last/1000:f.mono-line.time,rate=line.fuel-fuel;
          if(pace>5&&rate>0&&Math.abs(f.mono-line.time-pace)<Math.max(2,pace*.05)){
            samples.push({pace,rate});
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
        const result=await request({config,live});
        if(version!==id)return;
        const spread=observations?.pace;
        const chosen=choose(result,view.selected(),previous,
          spread?Math.max(1,(spread[1]-spread[0])/2):1);
        choice=chosen;
        report={...result,chosen,observations,action:action(result,chosen)};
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
      const token=f.lap+'/'+tag;
      if(announced.has(token))return;
      const sid=session,lap=f.lap,id=version;
      const valid=()=>!!(session===sid&&line?.lap===lap&&current?.fresh&&config&&
        (tag==='danger'?critical||report?.urgent:id===version&&!critical&&
          (tag!=='box'||current.canEnter)));
      if(valid()){
        announced.add(token);
        announce(key,f,valid);
      }
    }

    function frame(m,age=0,surface){
      const f=m.f;
      const live=m.source==='live'&&f?.sid&&f.lap>0;
      const fresh=live&&m.state==='running'&&!f.finished&&Math.max(age,m.age||0)<=180;
      current={m,age,surface,fresh};
      delete m.strategy;
      if(!config)return;
      if(live&&session&&session!==f.sid){
        reset();
        config=null;
        view.deactivate();
        return;
      }
      if(!fresh){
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
        raceStart=f.mono-(config.remaining==null?(f.lap-1)*config.pace+(f.t||0):0);
      }
      if(pausedAt!==null){elapsedPause+=f.mono-pausedAt;pausedAt=null}
      if(lastSeq!=null&&f.seq!=null&&((f.seq-lastSeq)>>>0)>=0x80000000){
        current.fresh=false;return;
      }
      const capacity=config.unit==='%'?100:config.capacity;
      const fuel=f.fuel*(capacity/f.capacity);
      const {pit,refuel}=observe(m,f,fuel,surface);
      if(pit){
        current.fresh=false;
        if(report||pending){
          invalidate();
          view.update(null,'Обслуживание…');
        }
        return;
      }
      const {observations,...stats}=estimate();
      const pace=stats.pace||config.pace,rate=stats.rate||config.rate*(config.multiplier||1);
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
      critical=fuel<=0||rate>0&&fraction!==null&&fuel+1e-6<rate*(1-fraction);
      const state=obligations();
      const change=[condition,state.stops,state.used.join(','),state.changed].join(':');
      const remaining=config.duration?Math.max(0,(config.remaining??config.duration)-(f.mono-raceStart-elapsedPause)):null;
      const liveData={...stats,...state,lap:f.lap,fraction,
        fuel:fraction===null&&!line.bad?line.fuel:fuel,capacity,front,rear,weather:surface,
        age:finite(m.stint?.setLap)?Math.max(0,f.lap-m.stint.setLap):null,
        passed,remaining,previous:(view.selected()||choice)?.stops[0]?.lap??null};
      const deviation=lastQuery&&lastQuery.fraction!=null&&fraction!==null&&rate>0&&
        Math.abs(lastQuery.fuel-fuel-rate*(fraction-lastQuery.fraction))>Math.max(.2,rate*.12);
      const transition=lastQuery?.lap!==f.lap||change!==line.change||before!==decision||
        wasPassed!==passed||refuel||critical!==wasCritical;
      const now=f.mono;
      if(transition||(!pending&&now-line.queryTime>=3&&(deviation||failedAt!==null))){
        if(lastQuery?.lap!==f.lap||change!==line.change||passed||refuel||critical!==wasCritical){
          report=null;
          view.update(null,'Пересчёт…');
        }
        line.change=change;
        line.queryTime=now;
        calculate(liveData,observations);
      }
      if(critical||report?.urgent)voice('fuelcritical',f,'danger');
      if(pending||critical)m.strategy={unit:config.unit,fuel,action:critical?'Мало топлива':'Расчёт…'};
      if(!report)return;
      const stop=report.chosen?.stops[0];
      if(stop&&(stop.lap<f.lap||stop.lap===f.lap&&passed))return;
      m.strategy={...report,action:action(report,report.chosen),fuel,capacity,
        range:report.rate>0?Math.max(0,(fuel-config.reserve)/report.rate):report.range};
      if(pending||critical||report.urgent||m.reversed||f.gear==='R')return;
      if(stop?.lap===f.lap&&current.canEnter){
        const litres=stop.add;
        voice(config.unit==='l'&&Number.isInteger(litres)&&litres>0&&litres<=200?'box'+litres:'box',f,'box');
      }else if(!report.chosen&&report.no_stop_allowed&&report.achieved&&config.unit==='l'&&report.save>0){
        const tenths=Math.ceil(report.save*10-1e-6);
        if(tenths>=1&&tenths<=99&&finite(stats.best_rate)&&stats.best_rate<=report.rate-tenths/10+1e-6)
          voice('save'+tenths,f,'save');
      }
    }

    view.onchange=()=>{
      const next=view.config();
      if(!next||!session)reset();
      else {
        // Reapplying a template must not forget an already completed service
        // or announce the same pit call a second time on this lap.
        invalidate();
        choice=null;
        if(config!==next){
          condition=lastFuel=line=null;
          if(next.remaining!=null){raceStart=lastTime;elapsedPause=0}
        }
      }
      config=next;
      if(!config){view.update(null);return}
      if(current?.fresh)frame(current.m,current.age,current.surface);
      else calculate({},{rate:null,pace:null});
    };
    return {frame,active:()=>!!(config&&session&&(report||pending||critical))};
  }
  return {create};
})();
if(typeof module!=='undefined')module.exports=StrategyLive;

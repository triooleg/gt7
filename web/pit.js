function createPitPanel(root, changed) {
  const choices = new Map([
    ['unknown', 'Неизвестно'], ['same', 'Без замены'],
    ['RH', 'Гоночные жёсткие (RH)'], ['RM', 'Гоночные средние (RM)'],
    ['RS', 'Гоночные мягкие (RS)'], ['IM', 'Промежуточные (IM)'],
    ['W', 'Дождевые (W)'], ['road', 'Дорожные'], ['sport', 'Спортивные'],
    ['CH','Комфорт жёсткие (CH)'], ['CM','Комфорт средние (CM)'], ['CS','Комфорт мягкие (CS)'],
    ['SH','Спортивные жёсткие (SH)'], ['SM','Спортивные средние (SM)'], ['SS','Спортивные мягкие (SS)'],
    ['dirt', 'Грязевые'], ['snow', 'Снежные']
  ]);
  root.innerHTML = `
    <style>
      :is(#pitPanel,.serviceRecord) h3{margin:16px 0 6px}
      :is(#pitPanel,.serviceRecord) label{display:grid;gap:6px}
      :is(#pitPanel,.serviceRecord) select{width:100%;min-width:0;border:1px solid #48545b;border-radius:10px;
        background:#263039;color:#f3f7fa;padding:10px;min-height:44px;font:16px Arial,sans-serif}
      :is(#pitPanel,.serviceRecord) [data-added]{color:var(--lime);margin:10px 0;font-weight:bold}
    </style>
    <h3>Пит-стоп</h3>
    <div data-economy></div>
    <p data-refuel hidden></p>
    <p data-empty>Нет данных об обслуживании в этом заезде.</p>
    <div data-stop hidden>
      <div data-added></div>
      <p data-tyres></p>
      <label>Какие шины поставили?
        <select>${Array.from(choices, ([key, name]) =>
          `<option value="${key}">${name}</option>`).join('')}</select>
      </label>
      <p data-note></p>
    </div>`;
  const title = root.querySelector('h3'), empty = root.querySelector('[data-empty]');
  const details = root.querySelector('[data-stop]'), added = root.querySelector('[data-added]');
  const tyres = root.querySelector('[data-tyres]'), note = root.querySelector('[data-note]');
  const select = root.querySelector('select');
  const saved = new Map();
  const storageKey = id => 'hc80.pit.v1.' + id;
  let stop = null, litres = false, persistent = true, text = '';

  function fuel() {
    const {added, capacity} = stop;
    if (!Number.isFinite(added) || added < 0) return '';
    if (!litres && !(Number.isFinite(capacity) && capacity > 0)) return '';
    if (Number.isFinite(capacity) && capacity > 0 && added > capacity) return '';
    const amount = litres ? added : 100 * added / capacity;
    const value = amount > 0 && amount < 0.1 ? '<0,1' : amount.toFixed(1).replace('.', ',');
    return (amount >= 0.1 ? '+' : '') + value + (litres ? ' л' : '% бака');
  }
  function render() {
    details.hidden = !stop;
    empty.hidden = !!stop;
    if (!stop) {
      title.textContent = 'Пит-стоп';
      text = '';
      return;
    }
    const lap = stop.lap > 0 ? ' · кр. ' + stop.lap : '';
    const phase = stop.active ? 'В боксах' : stop.done ? 'Последний пит-стоп' : 'Пит-стоп';
    title.textContent = phase + lap;
    const amount = fuel();
    added.textContent = amount ? 'Дозаправка · ' + amount : 'Дозаправка · нет замера';
    const key = select.value;
    const manual = key !== 'unknown';
    const likely = stop.tyres === 'likely';
    tyres.textContent = manual ? 'Шины указаны вручную.' : likely
      ? 'Судя по температуре, вероятно, заменили все четыре шины.'
      : 'По телеметрии нельзя подтвердить замену шин.';
    note.textContent = 'GT7 не передаёт состав шин. ' + (persistent
      ? 'Выбор сохраняется на этом устройстве для этого пит-стопа.'
      : 'Выбор действует до закрытия страницы.');
    const name = ['RH', 'RM', 'RS', 'IM', 'W'].includes(key) ? key : choices.get(key);
    const compound = manual ? name + ' (вручную)' : likely ? 'Вероятна замена 4 шин' : 'Шины неизвестны';
    text = (stop.active ? 'В боксах' : 'Пит') + lap + ' · ' + (amount || 'Нет замера топлива') + ' · ' + compound;
  }
  select.onchange = () => {
    if (!stop || !choices.has(select.value)) return;
    saved.set(stop.id, select.value);
    changed?.(stop,select.value);
    try {
      localStorage.setItem(storageKey(stop.id), select.value);
      persistent = true;
    } catch { persistent = false; }
    render();
  };
  function frame(m) {
    const next = m.pitStop;
    if (next?.id == null || next.id === '') {
      if (stop) { stop = null; render(); }
      return;
    }
    if (next.id !== stop?.id) {
      let key = saved.get(next.id);
      if (!key) {
        try { key = localStorage.getItem(storageKey(next.id)); }
        catch { persistent = false; }
      }
      select.value = choices.has(key) ? key : 'unknown';
    } else if (litres === (m.litres === true) && stop.active === next.active &&
        stop.done === next.done && stop.lap === next.lap && stop.added === next.added &&
        stop.capacity === next.capacity && stop.tyres === next.tyres) return;
    stop = {...next};
    litres = m.litres === true;
    render();
  }
  return {frame, summary: () => text,refuel:root.querySelector('[data-refuel]'),economy:root.querySelector('[data-economy]')};
}

// Read-only. Use the chosen scenario and observed consumption, never write
// back to the strategy or change a pit call to meet a training objective.
function createEconomyCoach(roots,announce,stillCurrent=()=>true) {
  const finite=Number.isFinite;
  const num=v=>v.toFixed(2).replace(/\.?0+$/,'').replace('.',',');
  const words={ecopre:'Предварительно. Есть первый замер расхода.',
    ecorisk:'Цель пока не подтверждена. Проверь остановку.',
    ecogood:'Расход в пределах цели.',ecoover:'Расход выше цели.',ecook:'По расходу есть запас.'};
  let enabled=false,latest=null,prior=null,atLine=null,session=null,shown='',spoken='',epoch=0,active=null;
  const panels=roots.filter(Boolean).map(root=>{
    root.innerHTML='<button type="button" aria-pressed="false" style="width:100%;min-height:44px;margin-top:8px;white-space:normal">Тренировать экономию</button><p hidden style="font:14px/1.5 Arial;white-space:pre-line;overflow-wrap:anywhere"></p>';
    const button=root.querySelector('button'),detail=root.querySelector('p');
    button.onclick=()=>enable(!enabled);
    return {button,detail};
  });
  function enable(value){
    enabled=!!value;
    epoch++;
    latest=active=prior=atLine=null;
    shown=spoken='';
    for(const {button,detail} of panels){
      button.setAttribute('aria-pressed',String(enabled));
      button.textContent=enabled?'Выключить экономию':'Тренировать экономию';
      detail.hidden=!enabled;
      detail.textContent=enabled?'Жду данные заезда':'';
    }
  }
  function show(row){
    latest=row;
    if(shown!==row.text){
      shown=row.text;
      for(const {detail} of panels)detail.textContent=shown;
    }
    return row;
  }
  function wait(text,reset=false){
    active=null;
    if(reset){prior=atLine=null;spoken='';epoch++}
    return show({text});
  }
  function disconnect(){if(enabled)wait('Жду данные заезда',true)}
  function frame(m,age,config){
    if(!enabled)return;
    const f=m.f,p=m.plan,s=m.strategy,h=m.fuelMetrics?.economy;
    if(!f?.sid||m.source!=='live'||f.finished||!Number.isInteger(f.lap)||f.lap<1)
      return wait('Жду данные заезда',true);
    if(session!==f.sid){disconnect();session=f.sid}
    if(f.pitActive||m.pitStop?.active||m.invalidReason==='refuel'&&p?.source!=='service')
      return wait('Обслуживание…',true);
    if(m.state!=='running'||!(age>=0&&Math.max(m.age||0,age)<=180)||m.reversed||f.gear==='R')
      return wait('Жду данные заезда');
    if(m.fuelMetrics?.constant)return wait('Расход топлива отключён или не измеряется',true);
    if(!h||!(h.rate>0&&h.samples>=1&&h.best>0&&h.actual>0))
      return wait('Пока нет чистого круга');
    if(!(f.capacity>0&&finite(f.fuel)&&f.fuel>=0&&f.fuel<=f.capacity)||
        h.capacity!=null&&h.capacity!==f.capacity)return wait('Нет замера топлива',true);
    if(config&&(!s||s.sid!==f.sid||s.lap!==f.lap||s.validity==='pending'))return wait('Пересчёт…');
    if(config&&s.validity!=='valid'&&s.reason!=='fuel')return wait('Проверь план',true);
    const unit=config?config.unit:m.litres?'l':'%',litres=unit==='l';
    const scale=(litres?(config?.capacity||f.capacity):100)/f.capacity;
    const fuel=f.fuel*scale,rate=h.rate*scale,actual=h.actual*scale;
    const reserve=config?config.reserve:(h.reserve??f.capacity*.01)*scale;
    const stop=config?s.chosen?.stops.find(x=>x.add>0&&x.lap>=f.lap)?.lap:
      p?.fill>0?p.pit_lap:null;
    const end=stop||(config?s.chosen?.laps||config.laps:f.total);
    if(!(end>=f.lap))return wait('Неизвестна дистанция до финиша',true);
    const pace=h.pace||config?.pace||(f.last>0?f.last/1000:null);
    const fraction=finite(m.fraction)?m.fraction:
      finite(f.t)&&f.t===0?0:pace>0&&finite(f.t)?Math.min(1,f.t/pace):null;
    if(!(fraction!==null&&fraction>=0&&fraction<=1))return wait('Жду положение на трассе');
    const distance=end-f.lap+1-fraction;
    if(!(distance>0&&reserve>=0))return wait('Расчёт завершён',true);
    const target=Math.max(0,fuel-reserve)/distance;
    const saving=Math.max(0,1-target/rate),projected=fuel-rate*distance;
    const risk=h.best*scale>target+1e-6;
    const key=[f.sid,unit,scale,reserve,config?s.revision:'auto',config?s.plan_id:'',end,
      m.pitStop?.id,m.stint?.setId].join('/');
    // Only compare a burn with a target captured at the previous timing line.
    // No retrospective comparison after a mid-lap plan change.
    if(!atLine||atLine.lap!==f.lap){
      prior=atLine;
      atLine={lap:f.lap,key,target:fraction<=.02&&f.t<=1?target:null};
    }else if(atLine.key!==key){prior=null;atLine={lap:f.lap,key,target:null}}
    const delta=prior?.key===key&&prior.target!=null&&prior.lap===f.lap-1&&
      h.lastLap===prior.lap?prior.target-actual:null;
    const amount=litres?' л':'% бака',u=litres?' л':' п. п.';
    const distances=config?.duration?(s.plans||[]).map(q=>q.laps-f.lap+1-fraction).filter(x=>x>0):[];
    const band=distances.length?[Math.min(...distances),Math.max(...distances)]:null;
    const rows=[];
    if(h.samples===1)rows.push('Предварительно');
    if(band)rows.push('До финиша по сценариям · '+band.map(num).join('–')+' кр.');
    rows.push((stop?'До заправки':'До финиша')+' · '+num(distance)+' кр.',
      'Цель на круг · '+num(target)+u+' · '+(100*saving).toFixed(1).replace('.',',')+'%',
      'Последний чистый круг · '+num(actual)+u,
      'Медиана расхода · '+num(rate)+u);
    if(delta!==null)rows.push((delta<0?'Перерасход':'Сэкономлено')+' · '+num(Math.abs(delta))+u);
    rows.push((projected<0?'Прогноз дефицита':'Прогноз остатка')+' · '+num(Math.abs(projected))+amount);
    if(risk)rows.push('Риск. Такой расход ещё не достигнут. Проверь остановку.');
    const text=rows.join('\n');
    const code=h.samples===1?'ecopre':delta!==null?(delta>=-1e-6?'ecogood':'ecoover'):risk?'ecorisk':'ecook';
    // Hold one state on the lap; a few drops of fuel must not repeatedly
    // trigger the same warning on either side of the target.
    const token=[key,f.lap].join('/');
    if(active?.token!==token)active={token,code};
    const stable=active,revision=epoch;
    const valid=()=>enabled&&revision===epoch&&active===stable&&stillCurrent(config,s);
    if(!(config?s?.urgent:p?.urgent)&&fuel>=rate*(1-fraction)&&spoken!==key+'/'+stable.code){
      if(announce(stable.code,words[stable.code],f,valid)!==false)spoken=key+'/'+stable.code;
    }
    return show({text,unit,rate,actual,target,delta,distance,saving,projected,risk,band,stop});
  }
  return {enable,frame,disconnect,snapshot:()=>latest};
}
// Calibration only. No phone playback path is connected to this estimator:
// the available PS5 sessions contain no continuous positive fuel ramp.
function createFillEstimator(){
  let id,revision,previous,near,done,rates=[];
  return ({id:stop,revision:rev,confirmed,t,level,capacity,target,age,latency,speech,reaction})=>{
    if(id!==stop||revision!==rev){
      id=stop;revision=rev;near=done=false;previous=null;rates=[];
    }
    if(!id||!confirmed||![t,level,capacity,target,age,latency,speech,reaction].every(Number.isFinite)||
       age<0||age>180||Math.min(latency,speech,reaction)<0||!(level>=0&&level<=capacity&&target>0&&target<=capacity)){
      previous=null;rates=[];return null;
    }
    const old=previous;
    previous={t,level,target,capacity};
    if(!old||target!==old.target||capacity!==old.capacity){rates=[];return null}
    const dt=t-old.t,delta=level-old.level,rate=delta/dt;
    const median=()=>[...rates].sort((a,b)=>a-b)[rates.length>>1];
    if(!(dt>0&&dt<=.25&&delta>0&&delta<=capacity*.1)||
       rates.length>=2&&rate>3*median()){rates=[];return null}
    rates.push(rate);
    if(rates.length>5)rates.shift();
    if(rates.length<3)return null;
    const speed=median(),eta=Math.max(0,(target-level)/speed);
    const result={speed,eta,near:!near&&!done&&eta>0&&eta<=latency+speech+reaction,
      done:!done&&level>=target};
    near||=result.near;done||=result.done;
    return result;
  };
}

function createRefuelGuide(roots,announce){
  let frozen=null,current=null,latest=null,shown='';
  const finite=Number.isFinite;
  const round=v=>Math.round(v*10)/10;
  const format=v=>String(round(v)).replace('.',',');
  function show(row){
    latest=row&&frozen?Object.freeze({sid:frozen.sid,id:frozen.id,...row}):null;
    const text=row?.text||'';
    if(text!==shown){
      shown=text;
      for(const root of roots){root.textContent=text;root.hidden=!text}
    }
    return row;
  }
  function disconnect(){frozen=current=null;show(null)}
  function frame(m,age,config){
    const f=m.f,stop=m.pitStop,plan=m.refuelIntent;
    current=null;
    if(m.source!=='live'||!config?.refuel_guide||!config.refuel||!stop?.id||f?.finished||
       frozen&&config!==frozen.config||f?.sid&&f.sid!==stop.sid){
      disconnect();
      if(!plan||!config?.refuel_guide||!config.refuel||!stop?.id||m.source!=='live'||f?.finished||f?.sid!==stop.sid)return;
    }
    if(frozen&&frozen.id!==stop.id)disconnect();
    if(!f?.sid||m.state!=='running'||!(age>=0&&Math.max(age,m.age||0)<=180))return show(null);
    if(!frozen&&stop.active&&f.pitActive&&plan?.sid===f.sid&&plan.lap===stop.lap&&
       ['A','B','C'].includes(plan.plan_id)&&Number.isSafeInteger(plan.revision)&&
       ['l','%'].includes(config.unit)&&plan.unit===config.unit&&finite(plan.target)&&plan.target>0&&
       finite(config.capacity)&&config.capacity>0&&finite(f.capacity)&&f.capacity>0&&f.capacity===stop.capacity){
      const litres=config.unit==='l',capacity=litres?config.capacity:100;
      frozen={...plan,config,id:stop.id,capacity,scale:capacity/f.capacity,native:f.capacity,
        units:litres?' л':'% бака',deltaUnits:litres?' л':' п. п.',litres};
    }
    if(!frozen||frozen.sid!==f.sid||frozen.native!==stop.capacity||f.capacity!==stop.capacity)return show(null);
    const x=frozen,base={target:x.target,unit:x.unit,revision:x.revision,plan_id:x.plan_id};
    const goal='План '+x.plan_id+' · до '+format(x.target)+x.units;
    if(x.target>x.capacity)return show({...base,reason:'capacity',text:'Цель выше ёмкости бака. Пересчитай план.'});
    if(stop.done){
      if(!finite(stop.added)||stop.added<0||stop.added>x.native||!finite(stop.finalLevel)||
         stop.finalLevel<0||stop.finalLevel>x.native)return show({...base,reason:'measurement',text:goal+' · нет замера топлива'});
      const added=stop.added*x.scale,deviation=stop.finalLevel*x.scale-x.target;
      return show({...base,added,deviation,text:goal+' · добавлено '+format(added)+x.deltaUnits+
        ' · отклонение от цели '+(round(deviation)>0?'+':'')+format(deviation)+x.deltaUnits});
    }
    if(!stop.active||!f.pitActive||!finite(f.fuel)||f.fuel<0||f.fuel>f.capacity)return show(null);
    const add=round(Math.max(0,x.target-f.fuel*x.scale));
    if(stop.added>0)return show({...base,text:goal});
    if(!add)return show({...base,add,text:goal+' · долив не нужен'});
    const text=goal+' · добавить '+format(add)+x.deltaUnits;
    current={id:x.id,lap:f.lap,add};
    if(!x.queued){
      x.queued=true;
      announce({...base,code:x.litres?'fillL':'fillP',n:round(x.target),add,text,f,id:x.id,
        valid:()=>frozen===x&&current?.id===x.id&&current.lap===f.lap&&current.add===add});
    }
    return show({...base,text,add});
  }
  return {frame,disconnect,snapshot:()=>latest,handles:e=>!!(frozen?.queued&&frozen.sid===e.sid&&e.id.endsWith('entry-'+frozen.id))};
}
if (typeof module !== 'undefined') module.exports = {createPitPanel,createEconomyCoach,createFillEstimator,createRefuelGuide};

// Compound and axle are declarations from the driver. Never derive them from temperature.
function createCompoundControls(root) {
  const choices = [['unknown','Не указаны'],['RH','RH · Жёсткие'],['RM','RM · Средние'],
    ['RS','RS · Мягкие'],['IM','IM · Промежуточные'],['W','W · Дождевые'],
    ['CH','CH · Комфорт'],['CM','CM · Комфорт'],['CS','CS · Комфорт'],
    ['SH','SH · Спорт'],['SM','SM · Спорт'],['SS','SS · Спорт'],
    ['dirt','Грязевые'],['snow','Снежные'],['road','Дорожные'],['sport','Спортивные']];
  const fields=choices.map(([value,name])=>'<option value="'+value+'">'+name+'</option>').join('');
  root.innerHTML='<style>#stint label{display:block;margin:.5em 0}#stint select{width:100%;font-size:16px;padding:.45em;background:#1b242d;color:white;border:1px solid #415263;border-radius:8px}#stint button{padding:.6em;background:#bdff43;color:#151b18;font-weight:bold;border-radius:8px}#stint output{display:block;line-height:1.4;margin:.5em 0;color:#bdff43}</style>'+
    '<b>Комплект в заезде</b><output></output><details><summary>Указать шины вручную</summary>'+
    '<label>Спереди<select>'+fields+'</select></label><label>Сзади<select>'+fields+'</select></label>'+
    '<label class="check"><input type="checkbox" data-new>Установлен новый комплект</label>'+
    '<label class="check" hidden><input type="checkbox" data-same>Оставили прежние шины</label>'+
    '<button type="button">Применить комплект</button><p role="status"></p></details>'+
    '<p>Состав указывает пилот. Процент изменения эффективности торможения не показывает износ протектора. До старта можно выбрать комплект на следующий заезд.</p>';
  const [front,rear]=root.querySelectorAll('select'),status=root.querySelector('[role=status]');
  const output=root.querySelector('output'),button=root.querySelector('button');
  const renewal=root.querySelector('[data-new]'),same=root.querySelector('[data-same]');
  function sync(){
    front.disabled=rear.disabled=renewal.disabled=same.checked;
    if(same.checked)renewal.checked=false;
  }
  same.onchange=sync;
  const short=k=>({unknown:'?',dirt:'ГР',snow:'СН',road:'Дор.',sport:'Сп.'})[k]||k;
  let last=null,signature='',pendingSurface=null,pendingSet=null;
  async function save(values,stop){
    if(!last||stop&&last.stop!==stop.id){status.textContent='Дождитесь начала заезда';return}
    const data={sid:last.sid,stop:last.stop,...values};
    try{
      const response=await fetch('/api/v1/tyres',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      if(!response.ok)throw Error();
      const current=await response.json();
      if(current.sid!==last?.sid||current.stop!==last.stop)return;
      if(!values.surface){
        renewal.checked=same.checked=false;sync();
        status.textContent='Комплект принят для этого заезда';
      }
    }catch{status.textContent='Не удалось сохранить. Проверьте соединение и повторите.'}
  }
  front.onchange=()=>{rear.value=front.value};
  button.onclick=()=>{
    const selected=same.checked?{front:'same',rear:'same'}:
      {front:front.value,rear:rear.value,newSet:renewal.checked};
    if(last){save(selected);return}
    pendingSet=selected;
    status.textContent='Выбрано для следующего заезда. Оставьте приложение открытым.';
  };
  function frame(m){
    const s=m.stint;
    if(!s){
      if(m.state==='menu'||m.f?.finished){
        last=null;signature='';output.textContent='Жду заезд';
        renewal.checked=same.checked=false;same.parentElement.hidden=true;sync();
      }else output.textContent='Нет свежих данных';
      return;
    }
    last=s;
    if(pendingSet){save(pendingSet);pendingSet=null}
    if(pendingSurface){save({surface:pendingSurface});pendingSurface=null}
    const key=[s.sid,s.stop,s.front,s.rear].join(':');
    if(signature!==key){
      signature=key;front.value=s.front;rear.value=s.rear;status.textContent='';
      renewal.checked=same.checked=false;sync();
    }
    same.parentElement.hidden=!s.stop;
    const label=short(s.front)+(s.rear===s.front?'':' / '+short(s.rear));
    const left=m.grip?m.grip.recheck:s.remaining;
    m.compound=label;
    m.checkIn=left;
    const loss=s.loss==null?'':' · снижение замедления '+s.loss+'%';
    const forecast=left!=null?'До проверки ≈ '+left+' кр.':
      s.condition?.confidence==='high'&&Number.isFinite(s.condition.remaining)?'':'Недостаточно данных для прогноза';
    const completed=s.confirm?'—':Number.isFinite(s.setLap)&&Number.isFinite(m.f?.lap)?Math.max(0,m.f.lap-s.setLap):
      ('setLap' in s?'—':s.laps??'—');
    const confirm=s.confirm||m.grip?.confirm?' Подтвердите, меняли ли шины.':
      s.service==='same'?' Без замены шин.':s.service==='changed'?' Замена подтверждена.':'';
    const text=(label==='?'?'Шины не указаны':label+' · вручную')+' · кругов на комплекте '+completed+loss+'. '+forecast+confirm;
    if(output.textContent!==text)output.textContent=text;
  }
  return {frame,select:(stop,key)=>save({front:key,rear:key,newSet:last?.service==='same'&&!['unknown','same'].includes(key)},stop),
    surface:value=>{if(last)save({surface:value});else pendingSurface=value}};
}

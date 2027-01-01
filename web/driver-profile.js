'use strict';
const DriverProfile=(()=>{
 function localStart(value){
  // SQLite CURRENT_TIMESTAMP is UTC without a suffix. Keep explicit ISO offsets.
  const stamp=String(value??'').trim().replace(' ','T');
  const date=new Date(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(stamp)?stamp+'Z':stamp);
  if(!Number.isFinite(date.getTime()))return '—';
  const lang=document.documentElement.lang;
  return date.toLocaleString(lang==='en'?'en-GB':lang==='uk'?'uk-UA':'ru-RU',
   {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 }
 function detector(){
  let last=null,heard=false;
  return (f,target,top,delay)=>{
   const gear=+f.gear;
   if(!last||last.sid!==f.sid||last.gear!==f.gear){last=null;heard=false}
   if(!Number.isInteger(gear)||gear<1||!(gear<top)||!target||!f.rpm||
      f.pitActive||f.brake>2||f.gas<85||f.speed<30){
    last=null;return false;
   }
   const dt=last?f.mono-last.mono:0;
   const rate=last?(f.rpm-last.rpm)/(dt>0?dt:1):0;
   if(f.rpm<target*.8)heard=false;
   const lead=Math.max(0,Math.min(500,rate*delay));
   const fire=last&&!heard&&rate>0&&last.rpm<target&&f.rpm+lead>=target&&
    f.rpm<=target*1.04&&(!Number.isFinite(dt)||dt>0&&dt<=.25);
   last=f;
   if(fire)heard=true;
   return !!fire;
  };
 }

 function create(api,tone){
  HomecatLocale.add(`
Профиль машины и разгон|Профіль машини й розгін
Использовать профиль|Використовувати профіль
Данные сохраняются на минисервере|Дані зберігаються на мінісервері
Разметка пилота|Розмітка пілота
Конфигурация трассы|Конфігурація траси
Направление|Напрямок
Шины спереди|Шини спереду
Шины сзади|Шини ззаду
Вариант настроек|Варіант налаштувань
Коробка|Коробка
Двигатель|Двигун
Пересчитать профиль|Перерахувати профіль
Тренировать разгон на круге|Тренувати розгін на колі
Удалить профиль|Видалити профіль
Удалить профиль без удаления кругов?|Видалити профіль без видалення кіл?
Исключить|Виключити
Включить круг|Включити коло
Сигнал переключения|Сигнал перемикання
Высшая передача|Найвища передача
Вручную для передачи|Вручну для передачі
Точка вручную, об/мин|Точка вручну, об/хв
Экономичный режим|Економний режим
Экономия не подтверждена|Економію не підтверджено
Передача ↑|Передача ↑
Поправка, мс|Поправка, мс
Недостаточно данных для переключения|Недостатньо даних для перемикання
Нет подходящего круга|Немає відповідного кола
Нужен активный заезд|Потрібен активний заїзд
Проверьте условия круга|Перевірте умови кола
Пересчитайте профиль|Перерахуйте профіль
Наблюдений|Спостережень
Разброс|Розкид
Отмечено вручную|Позначено вручну
По текущей сессии|За поточною сесією
Проверьте совпадение трассы, направления, шин и настроек|Перевірте відповідність траси, напрямку, шин і налаштувань
Для стратегии при пустых полях|Для стратегії за порожніх полів
`);
  const panel=document.createElement('details');
  panel.id='driveProfile';
  panel.innerHTML=`<style>
   #driveProfile>div:not([hidden]),#driveProfile section{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
   #driveProfile :is(label,select,input,button){min-width:0;max-width:100%;overflow-wrap:anywhere}
   #driveProfile label{display:flex;gap:6px;align-items:center;justify-content:space-between}
   #driveProfile label input:not([type=checkbox]){width:48%}
   #driveProfile input[type=checkbox]{width:20px}
   #driveProfile output{line-height:1.6}
   </style><summary>Профиль машины и разгон</summary>
   <label><input type="checkbox" name="enabled">Использовать профиль</label>
   <div hidden>
    <p>Данные сохраняются на минисервере</p>
    <strong>Разметка пилота</strong>
    <small>Проверьте совпадение трассы, направления, шин и настроек</small>
    <label>Конфигурация трассы<input name="config" maxlength="96"></label>
    <label>Направление<select name="direction"><option>X+</option><option>X−</option></select></label>
    <label>Шины спереди<input name="front" maxlength="12"></label>
    <label>Шины сзади<input name="rear" maxlength="12"></label>
    <label>Расход ×<input type="number" name="fuel_x" min=".001" max="100" step="any"></label>
    <label>Износ ×<input type="number" name="wear_x" min=".001" max="100" step="any"></label>
    <label>Вариант настроек<input name="setup" maxlength="96"></label>
    <label>Коробка<input name="gearbox" maxlength="96"></label>
    <label>Двигатель<input name="engine" maxlength="96"></label>
    <button type="button" name="read">Пересчитать профиль</button>
    <p role="status"></p>
    <select name="lap" aria-label="Круг"></select>
    <button type="button" name="add">Тренировать разгон на круге</button>
    <output style="display:block;white-space:pre-wrap;overflow-wrap:anywhere"></output>
    <section></section>
    <button type="button" name="delete">Удалить профиль</button>
    <label><input type="checkbox" name="signal">Сигнал переключения</label>
    <label>Высшая передача<input type="number" name="top" min="2" max="10"></label>
    <label>Вручную для передачи<input type="number" name="manual" min="1" max="9"></label>
    <label>Точка вручную, об/мин<input type="number" name="rpm" min="500" max="100000"></label>
    <label>Поправка, мс<input type="number" name="delay" min="0" max="500" value="80"></label>
    <label><input type="checkbox" name="economy">Экономичный режим</label>
   </div>`;
  document.getElementById('racePage').append(panel);
  const q=name=>panel.querySelector('[name="'+name+'"]');
  const note=t=>panel.querySelector('p[role]').textContent=t;
  let current,last,profile,epoch=0,detect=detector(),invalid=new Set(),conditions='';
  const enabled=q('enabled'),signal=q('signal');
  let markedSid=null;
  const keys=['config','direction','front','rear','fuel_x','wear_x','setup','gearbox','engine'];
  function clear(){
   profile=null;epoch++;detect=detector();
   panel.querySelector('output').textContent='';
   panel.querySelector('section').replaceChildren();
   q('lap').replaceChildren();
   note('Пересчитайте профиль');
  }
  panel.oninput=e=>{
   if(e.target===q('enabled')){
    panel.querySelector('div').hidden=!q('enabled').checked;
    clear();
    if(current)prefill(current);
   }
   if(keys.includes(e.target.name))clear();
  };
  function prefill(c){
   const defaults={config:c.m.trackName==='Трасса не определена'?'':c.m.trackName,
    front:c.m.stint?.front,rear:c.m.stint?.rear,fuel_x:c.rules?.multiplier,wear_x:c.rules?.wear};
   for(const [k,v] of Object.entries(defaults))if(v&&v!=='unknown'&&!q(k).value)q(k).value=v;
  }
  function render(data){
   const lines=['Отмечено вручную · v'+data.version+' · '+data.key.car,'Для стратегии при пустых полях'];
   for(const [name,unit] of [['pace',' с'],['rate','%']]){
    const metric=data[name];
    if(metric.count)lines.push('Наблюдений '+metric.count+' · '+metric.median.toFixed(2)+unit+
     ' · Разброс '+metric.mad.toFixed(2)+(metric.source==='live'?' · По текущей сессии':''));
   }
   if(!Object.keys(data.shifts).length)lines.push('Недостаточно данных для переключения');
   for(const [gear,row] of Object.entries(data.shifts)){
    lines.push(gear+' → '+(+gear+1)+' · '+row.rpm+' об/мин · '+row.speed+' км/ч · ×'+row.count);
    lines.push(row.eco?row.eco.rpm+' об/мин · −'+row.eco.saved+'% · Δ '+row.eco.cost+' с':'Экономия не подтверждена');
   }
   panel.querySelector('output').textContent=lines.join('\n');
   const list=panel.querySelector('section');
   list.replaceChildren();
   for(const row of data.sources){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=(row.excluded?'Включить круг':'Исключить')+' · '+row.lap+' · '+row.pace+' с · '+localStart(row.started);
    button.onclick=()=>run(row.excluded?'include':'exclude',row.lid);
    list.append(button);
   }
   q('lap').replaceChildren(...data.candidates.filter(r=>!invalid.has(r.lap))
    .map(r=>new Option('Круг '+r.lap,r.lid)));
   note(q('lap').options.length?'':'Нет подходящего круга');
  }
  async function run(action,lid){
   if(!current?.m.f?.sid||!current.active)return note('Нужен активный заезд');
   const {m,surface}=current;
   const key={car:m.f.car,surface};
   for(const k of keys){
    const value=q(k).value.trim();
    key[k]=k.endsWith('_x')?(value?Number(value):null):value;
   }
   const body={key,sid:m.f.sid,action,lid};
   const lap=profile?.candidates.find(r=>r.lid===lid)?.lap;
   if(action==='add'&&invalid.has(lap))return note('Проверьте условия круга');
   if(action==='add'&&m.stint?.setLap!=null&&lap>=m.stint.setLap){
    body.age=lap-m.stint.setLap;body.stint=m.stint.setId;
   }
   const id=++epoch;
   const sid=m.f.sid;
   try{
    const response=await fetch(api+'drive-profile',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body)});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(id!==epoch||sid!==current?.m.f?.sid)return;
    markedSid=sid;
    profile=data;render(data);
   }catch{if(id===epoch)note('Проверьте условия круга')}
  }
  q('read').onclick=()=>run('read');
  q('add').onclick=()=>{if(q('lap').value)run('add',q('lap').value)};
  q('delete').onclick=()=>{if(profile&&confirm(HomecatLocale.translate('Удалить профиль без удаления кругов?')))run('delete')};
  function frame(m,age,surface,rules){
   const f=m.f;
   const active=m.source==='live'&&m.state==='running'&&f?.sid&&!f.finished&&age<=180;
   current={m,surface,rules,active};
   if(!enabled.checked)return;
   if(!active){if(m.state==='pause'&&f?.lap)invalid.add(f.lap);detect=detector();return}
   if(last&&(last.sid!==f.sid||last.car!==f.car)){
    clear();invalid.clear();conditions='';
    for(const k of [...keys,'manual','rpm','top'])if(k!=='direction')q(k).value='';
    q('signal').checked=false;
   }
   last=f;
   const next=[surface,m.stint?.front,m.stint?.rear,m.stint?.setId].join('/');
   if(conditions&&conditions!==next)invalid.add(f.lap);
   conditions=next;
   if(m.reversed||f.gear==='R'||m.invalidReason||f.pitActive)invalid.add(f.lap);
   if(!profile||markedSid!==f.sid)return;
   const k=profile.key;
   const matches=(v,source)=>!source||source==='unknown'||v===source;
   if(m.trackName&&m.trackName!=='Трасса не определена'&&k.config!==m.trackName)return;
   if(k.car!==f.car||k.surface!==surface||!matches(k.front,m.stint?.front)||!matches(k.rear,m.stint?.rear)||
      (rules&&(k.fuel_x!==rules.multiplier||k.wear_x!==rules.wear)))return;
   m.driveProfile=profile;
   if(!signal.checked||f.pitActive||m.reversed)return;
   const row=profile.shifts[f.gear];
   const manual=+q('manual').value===+f.gear&&q('rpm').validity.valid?+q('rpm').value:0;
   const target=manual||(q('economy').checked?row?.eco?.rpm:row?.rpm);
   const top=+q('top').value;
   if(!Number.isInteger(top)||top<2||top>10)return;
   const delay=Math.min(.5,Math.max(0,+q('delay').value/1000))+age/1000;
   if(detect(f,target,top,delay)){
    m.shiftNow=true;
    const id=epoch;
    tone(f,()=>id===epoch&&current.active&&last.gear===f.gear&&!last.pitActive&&last.brake<2&&last.gas>=85);
   }
  }
  return {frame};
 }
 return {create,detector,localStart};
})();
if(typeof module!=='undefined')module.exports=DriverProfile;

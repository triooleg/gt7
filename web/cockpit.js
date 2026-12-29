'use strict';
const Cockpit=(()=>{
 const names={training:'Тренировка',endurance:'Выносливость',engineer:'Инженер'};
 const cards=['time','speed','tyres'];
 const labels={time:'Время и дельта',speed:'Скорость и педали',tyres:'Шины и топливо'};
 const intervals=[0,35,60,120];
 const lang=x=>['uk','en'].includes(x)?x:'ru';
 const safe=x=>Object.hasOwn(names,x)?x:'training';
 function preset(name,data,language){
  const d=data||{};
  const order=Array.isArray(d.order)&&d.order.length===3&&cards.every(c=>d.order.includes(c))?
   [...d.order]:name==='training'?[...cards]:['tyres','speed','time'];
  const hidden=cards.filter(c=>Array.isArray(d.hidden)&&d.hidden.includes(c));
  return {order,hidden:hidden.length<3?hidden:[],
    language:['ru','uk','en'].includes(d.language)?d.language:lang(language),
    serviceVoice:typeof d.serviceVoice==="boolean"?d.serviceVoice:!(hidden.length<3&&hidden.includes("tyres")),
    frequency:intervals.includes(d.frequency)?d.frequency:name==='engineer'?0:name==='endurance'?60:35,
    detail:['minimal','normal','detail'].includes(d.detail)?d.detail:'normal',
    important:typeof d.important==='boolean'?d.important:false,
    volume:Number.isFinite(d.volume)&&d.volume>=0&&d.volume<=1?d.volume:1};
 }
 function profileStore(local,tab){
  const prefix='hc80.cockpit.v1.';
  const read=(s,k)=>{try{return s?.getItem(prefix+k)}catch{return null}};
  const put=(s,k,v)=>{try{return !!s&&s.setItem(prefix+k,v)!==false}catch{return false}};
  let name=safe(read(tab,'active')||read(local,'active'));
  const values=new Map();
  return {name:()=>name,choose(next){
    name=safe(next);put(tab,'active',name);put(local,'active',name);
   },get(language,defaults={}){
    if(!values.has(name)){
     let data;
     try{data=JSON.parse(read(tab,name)||read(local,name)||'null')}catch{}
     values.set(name,preset(name,data||defaults,language));
    }
    return values.get(name);
   },save(value){
    const data=preset(name,value,value.language);
    values.set(name,data);
    put(tab,name,JSON.stringify(data));put(tab,'active',name);
    put(tab,'language',data.language);
    return put(local,name,JSON.stringify(data));
   }};
 }

 function diagnostic(m,age,name,audio,latency,skips){
  const f=m?.f||{},actual=m?.format?.actual;
  const finite=Number.isFinite;
  const fields=Object.fromEntries(['speed','rpm','brake','gas','fuel','capacity','lap','total',
      'gridPosition','totalCars','last','best','seq','car'].map(k=>[k,finite(f[k])]));
  fields.gear=/^(?:[1-9]|10|N|R)$/.test(f.gear);
  for(const k of ['pos','wheelKmh','tyres'])
   fields[k]=Array.isArray(f[k])&&f[k].length===(k==='pos'?3:4)&&f[k].every(finite);
  fields.wear=fields.rain=fields.gap=false;
  const dist=a=>Array.isArray(a)&&a.length===3&&a.every(x=>finite(x)&&x>=0)?a.map(x=>+x.toFixed(2)):null;
  const reasons={};
  for(const k of ['late','busy','off','stale','hidden','history','important','duplicate','quiet','expired',
    'superseded','disconnect','suspended','blocked','network','decode','missing','timeout','profile','brake',
    'gas','speed','short','slip','sync','lost','reverse','change','session','other'])
   if(Number.isSafeInteger(skips?.[k])&&skips[k]>0)reasons[k]=skips[k];
  const rev=m?.strategy?.revision;
  return {schema:1,profile:safe(name),packet:['A','B','~'].includes(actual)?actual:null,
   fields,age_ms:finite(age)&&age>=0?Math.round(age):null,revision:Number.isSafeInteger(rev)?rev:null,
   output:['running','suspended','blocked','closed'].includes(audio)?audio:'off',
   speaker_ms:null,skips:reasons,latency:{process:dist(m?.latency?.process),send:dist(m?.latency?.send),
    receive:dist(latency?.receive),queue:dist(latency?.queue),api:dist(latency?.api)}};
 }

 // The speed, pedals and temperatures follow demo.sample, compressed into
 // three 12-second laps. No live sid, persistent history, planner or audio.
 function demo(i){
  const tick=Math.min(360,Math.max(0,Math.floor(i))),lap=Math.min(3,1+Math.floor(tick/120));
  const t=(tick-(lap-1)*120)/10,a=Math.PI*2*t/12,slow=Math.max(0,Math.cos(a*2));
  const pit=tick>=170&&tick<200,gap=tick>=265&&tick<275;
  const brake=Math.sin(2*a)<0&&slow>.05;
  const f={seq:tick,lap,t,total:3,finished:tick===360,car:0,gas:pit||brake?0:90,brake:pit?0:brake?70:0,
    speed:pit?0:Math.round(170-80*slow),gear:pit?'N':slow>.5?'3':'5',rpm:pit?900:Math.round(7200-2300*slow),
    tyres:[76,77,78,79],last:lap>1?12000:0,best:lap>1?12000:0,delta:Math.round(300*Math.sin(a)),
    fuel:Math.min(70,35-tick/20+Math.max(0,Math.min(30,tick-170))),capacity:70,pitActive:pit};
  return {source:'demo',state:gap?'stale':'running',age:gap?900:0,hz:gap?0:10,
    pitStop:{active:pit},f:gap?null:f};
 }

 function create({view,telemetry,quiet,test,state,reasonNames,muteService}){
  HomecatLocale.add(`
Активен|Активний
Заблокирован|Заблокований
Приостановлен|Призупинений
Выкл.|Вимк.
До приёма телефоном|До отримання телефоном
Экран и связь|Екран і зв’язок
Тренировка|Тренування
Выносливость|Витривалість
Инженер|Інженер
Профиль экрана|Профіль екрана
Проверить слышимость|Перевірити чутність
Проверка до старта|Перевірка до старту
Микрофон|Мікрофон
Есть API|Є API
Доступ разрешён|Доступ дозволено
Нужно разрешение|Потрібен дозвіл
Нет распознавания|Немає розпізнавання
Нет доступа|Немає доступу
Связь с сервером|Зв’язок із сервером
Подключено|Підключено
Отключено|Відключено
Зритель. Звук выключен при выборе|Глядач. Звук вимкнено під час вибору
Озвучивать шины и топливо|Озвучувати шини та пальне
Фоновые сводки|Фонові зведення
Не чаще одного раза в|Не частіше одного разу на
Время и дельта|Час і дельта
Скорость и педали|Швидкість і педалі
Шины и топливо|Шини та пальне
Переместить выше|Перемістити вище
Порядок карточек|Порядок карток
Сбросить вид экрана|Скинути вигляд екрана
Пакет|Пакет
Поля кадра|Поля кадру
Доступно|Доступно
Нет данных|Немає даних
Ревизия стратегии|Ревізія стратегії
Аудиовыход браузера|Аудіовихід браузера
Динамик телефона не измерен|Динамік телефона не виміряно
Скачать диагностику|Завантажити діагностику
Причины пропусков|Причини пропусків
Задержки в мс|Затримки в мс
Ожидание аудио|Очікування аудіо
Запуск браузером|Запуск браузером
Демо без консоли|Демо без консолі
Вернуться к заезду|Повернутися до заїзду
Повторить демо|Повторити демо
Синтетическая гонка|Синтетична гонка
Потеря пакетов|Втрата пакетів
Старт|Старт
Только до закрытия страницы|Лише до закриття сторінки
`);
  const $=id=>document.getElementById(id);
  let local,tab;
  try{local=localStorage}catch{}
  try{tab=sessionStorage}catch{}
  const store=profileStore(local,tab);
  let profile=store.get(document.documentElement.lang,{important:$('important').checked,volume:+$('volume').value});
  const shell=document.createElement('details');
  shell.id='cockpit';
  shell.innerHTML=`<summary>Экран и связь</summary>
   <style>
   #cockpit label,#cockpit .move{display:flex;align-items:center;justify-content:space-between;gap:8px}
   #cockpit :is(select,button){min-width:0;max-width:100%;min-height:44px}
   #cockpit .move button{flex:none;width:44px}
   #cockpit input{width:20px}
   #cockpit output,#health29 output{display:block;white-space:pre-line;overflow-wrap:anywhere;font-size:14px;line-height:1.55}
   #cockpit .prep{padding:10px 0;color:#baf950}
   #cockpit .group{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
   #showcase29{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;background:#080b0e}
   #showcase29 .bar29{position:absolute;inset:0 0 auto;z-index:10000;display:flex;gap:6px;align-items:center;justify-content:center;flex-wrap:wrap;padding:6px;background:#121921;color:#ffd285;font-size:13px}
   #showcase29 .bar29 button{padding:5px;min-height:40px;font-size:13px}
   </style>
   <div class="group"><label>Профиль экрана<select id="layout29">
    <option value="training">Тренировка</option><option value="endurance">Выносливость</option>
    <option value="engineer">Инженер</option></select></label>
    <small id="view29" hidden>Зритель. Звук выключен при выборе</small>
    <output id="prep29" class="prep"></output>
    <button type="button" id="sound29">Проверить слышимость</button>
    <label class="check"><input type="checkbox" id="serviceVoice">Озвучивать шины и топливо</label>
    <label>Фоновые сводки<select id="frequency29"><option value="0">Выкл.</option>
    <option value="35">35 с</option><option value="60">60 с</option><option value="120">120 с</option></select></label>
    <label>Подробность<select id="detail29"><option value="minimal">Минимум</option>
    <option value="normal">Обычный</option><option value="detail">Подробно</option></select></label>
    <small>Порядок карточек</small>
    <div id="cards29"></div>
    <button type="button" id="reset29">Сбросить вид экрана</button>
    <button type="button" id="demo29">Демо без консоли</button>
    <output id="note29"></output></div>`;
  $('audioPage').append(shell);
  const health=document.createElement('section');health.id='health29';
  health.innerHTML='<output id="diag29"></output><button type="button" id="save29">Скачать диагностику</button>';
  $('diagnostics').prepend(health);
  const root=view.host.shadowRoot;
  const css=document.createElement('style');root.append(css);
  const items=[...root.querySelectorAll('main>section>article')];
  function layout(){
   const visible=profile.order.filter(k=>!profile.hidden.includes(k));
   const rest=visible.filter(k=>k!=='speed');
   const speed=visible.includes('speed');
   items.forEach((el,i)=>{el.hidden=!visible.includes(cards[i]);el.style.order=visible.indexOf(cards[i])});
   const columns=visible.map(k=>k==='speed'?'42fr':'28fr').join(' ');
   const up=visible[0]==='speed'||(speed&&visible[1]==='speed'&&visible.length===3);
   const rows=speed&&rest.length?'33fr 20fr 32fr':speed?'65fr 20fr':'60fr 25fr';
   let portrait='main{grid-template-rows:minmax(90px,11fr) '+rows+'}';
   if(speed)portrait+='main .core{grid-area:'+(up?2:4)+'/1/auto/3}';
   if(!rest.length)portrait+='main footer{grid-area:3/1/auto/3}';
   if(!speed)portrait+='main footer{grid-area:3/1/auto/3}';
   rest.forEach((k,j)=>{
    const row=speed&&up?4:2;
    portrait+='main article:nth-child('+(cards.indexOf(k)+1)+'){grid-area:'+row+'/'+(j+1)+'/auto/'+(rest.length===1?3:j+2)+'}';
   });
   css.textContent='main>section{grid-template-columns:'+columns+'}@media(orientation:portrait){'+portrait+'}';
   const controls=$('cards29');controls.replaceChildren();
   profile.order.forEach((k,i)=>{
    const row=document.createElement('div');row.className='move';
    const label=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';check.checked=visible.includes(k);check.disabled=check.checked&&visible.length===1;
    check.onchange=()=>{profile.hidden=check.checked?profile.hidden.filter(x=>x!==k):[...profile.hidden,k];
     if(k==='tyres'&&!check.checked)setServiceVoice(false);
     save();layout()};
    label.append(check,labels[k]);
    const button=document.createElement('button');button.type='button';button.textContent='↑';
    button.setAttribute('aria-label','Переместить выше · '+labels[k]);button.disabled=!i;
    button.onclick=()=>{profile.order.splice(i,1);profile.order.splice(i-1,0,k);save();layout()};
    row.append(label,button);controls.append(row);
   });
  }
  function save(){
   $('note29').textContent=store.save(profile)?'':'Только до закрытия страницы';
   try{local?.setItem('uiLanguage',profile.language)}catch{}
  }
  function setServiceVoice(on){
   profile.serviceVoice=on;
   $('serviceVoice').checked=on;
   if(!on)muteService();
  }
  $('serviceVoice').onchange=e=>{setServiceVoice(e.target.checked);save()};
  function apply(){
   setServiceVoice(profile.serviceVoice);
   $('layout29').value=store.name();$('view29').hidden=store.name()!=='engineer';
   $('frequency29').value=profile.frequency;
   if(store.name()==='engineer')quiet();
   if(profile.language!==document.documentElement.lang){
    $('uiLanguage').value=profile.language;$('uiLanguage').onchange();
   }
   $('important').checked=profile.important;
   $('detail29').value=profile.detail;
   if($('cornerDetail'))$('cornerDetail').value=profile.detail;
   $('volume').value=profile.volume;$('volume').oninput();
   layout();
  }
  $('layout29').onchange=e=>{
   save();store.choose(e.target.value);
   profile=store.get(document.documentElement.lang);apply();save();refresh();
  };
  $('reset29').onclick=()=>{
   profile=preset(store.name(),{language:profile.language},profile.language);apply();save();
  };
  for(const control of [$('detail29'),$('cornerDetail')])control?.addEventListener('change',e=>{
   profile.detail=e.target.value;
   $('detail29').value=profile.detail;
   if($('cornerDetail'))$('cornerDetail').value=profile.detail;
   save();
  });
  $('frequency29').onchange=e=>{profile.frequency=+e.target.value;save()};
  for(const element of document.querySelectorAll('[data-ui-language]'))element.addEventListener('change',()=>{
   profile.language=element.value;save();
  });
  for(const k of ['volume','important'])$(k).addEventListener('input',()=>{
   profile.important=$('important').checked;profile.volume=+$('volume').value;save();
  });
  const skips=Object.create(null);
  let latest={},at=0,lag=null;
  function frame(m,age){
   latest=m;at=performance.now();lag=m.f?age:null;
  }
  function snapshot(){
   const s=state();
   return diagnostic(latest,lag==null?null:lag+performance.now()-at,store.name(),s.audio,telemetry.summary(),skips);
  }
  const audioName={running:'Активен',blocked:'Заблокирован',suspended:'Приостановлен',closed:'Отключено',off:'Отключено'};
  const stages={process:'Обработка UDP',send:'До отправки',receive:'До приёма телефоном',
       queue:'Ожидание аудио',api:'Запуск браузером'};
  let permission;
  async function checkMic(){
   if(!window.isSecureContext||!navigator.permissions?.query)return;
   try{
    permission=await navigator.permissions.query({name:'microphone'});
    permission.onchange=refresh;
    refresh();
   }catch{}
  }
  function refresh(){
   const s=state();
   const mic=window.isSecureContext&&(navigator.mediaDevices?.getUserMedia&&window.AudioWorkletNode||window.SpeechRecognition||window.webkitSpeechRecognition);
   const availability=!mic?'Нет распознавания':({granted:'Доступ разрешён',denied:'Нет доступа',
     prompt:'Нужно разрешение'})[permission?.state]||'Есть API';
   $('prep29').textContent='Связь с сервером · '+(s.online?'Подключено':'Отключено')+
      '\nМикрофон · '+availability+'\nАудиовыход браузера · '+audioName[s.audio];
   $('sound29').disabled=$('demo29').disabled=s.running;
   if(!health.closest('details')?.open)return;
   const d=snapshot(),fields=Object.keys(d.fields);
   const lines=['Профиль экрана · '+names[d.profile],'Пакет · '+(d.packet||'—')+' · '+(d.age_ms??'—')+' мс',
    'Ревизия стратегии · '+(d.revision??'—'),'Аудиовыход браузера · '+audioName[d.output],'Динамик телефона не измерен',
    'Доступно · '+fields.filter(k=>d.fields[k]).join(', '),'Нет данных · '+fields.filter(k=>!d.fields[k]).join(', '),
    'Причины пропусков · '+(Object.entries(d.skips).map(([k,n])=>(reasonNames[k]||k)+' ×'+n).join(', ')||'—'),
    'Задержки в мс · p50 / p95 / p99'];
   for(const [k,v] of Object.entries(d.latency))lines.push(stages[k]+' · '+(v?.join(' / ')||'—'));
   if(globalThis.RaceDirector)lines.push('',...RaceDirector.lines(document.documentElement.lang,performance.now(),async()=>{
    const response=await fetch('/api/v1/voice-log',{cache:'no-store'});
    if(!response.ok)throw Error('offline');
    return response.json();
   }));
   $('diag29').textContent=lines.join('\n');
  }
  shell.ontoggle=()=>{refresh();if(shell.open&&!permission)checkMic()};
  health.closest('details').addEventListener('toggle',refresh);
  setInterval(()=>{if($('raceSettings').open&&(shell.open||health.closest('details').open))refresh()},700);
  $('sound29').onclick=()=>{if(!state().running)test()};
  $('save29').onclick=()=>{
   const a=document.createElement('a');
   a.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'}));
   a.download='homecat-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  const dialog=document.createElement('dialog');dialog.id='showcase29';
  dialog.innerHTML='<div class="bar29"><b id="mark29"></b><button id="again29">Повторить демо</button><button id="leave29">Вернуться к заезду</button></div>';
  document.body.append(dialog);
  let player,timer,step=0;
  function draw(){
   if(!dialog.open||state().running){dialog.close();clearInterval(timer);return}
   const m=demo(step);
   player.frame(m,null,null);
   $('mark29').textContent='ДЕМО · '+(m.f?.finished?'Финиш':m.state==='stale'?'Потеря пакетов':m.pitStop?.active?'Пит-стоп':'Синтетическая гонка');
   if(++step>360)clearInterval(timer);
  }
  function start(){
   if(state().running)return;
   quiet();
   if(!player){
    player=createRaceUI(true);player.host.inert=true;
    HomecatLocale.attach(player.host.shadowRoot);
   }
   dialog.append(player.host);
   if(!dialog.open)dialog.showModal();
   clearInterval(timer);step=0;draw();timer=setInterval(draw,100);
  }
  $('demo29').onclick=$('again29').onclick=start;
  $('leave29').onclick=()=>dialog.close();
  dialog.onclose=()=>{clearInterval(timer);player?.host.remove()};
  apply();store.save(profile);
  return {frame,snapshot,serviceVoice:()=>profile.serviceVoice,frequency:()=>profile.frequency,record(row){
   if(row.phase==='skip'||row.phase==='cancel'){
    const k=row.reason||'other';skips[k]=(skips[k]||0)+1;
   }
  }};
 }
 return {preset,profileStore,diagnostic,demo,create};
})();
if(typeof module!=='undefined')module.exports=Cockpit;

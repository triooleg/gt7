'use strict';
const HomecatDataUsage=(()=>{
 const resource='/api/v1/data-usage';
 const counts={voice:'voiceCount',captures:'captureCount',telemetry:'telemetryLaps'};
 const phrases=['УДАЛИТЬ ВСЁ','ВИДАЛИТИ ВСЕ','DELETE ALL'];
 const legacy=/^(uiLanguage|engineerVoice|coachVoice|spotterVoice|engineerRole|spotterRole|(?:engineer|coach|spotter)(?:Level|Radio)|volume|rate|important|adaptive|coachProgress|autoReaction|ghostVoice|trimBrake|trimGas|car-\d+|track-[a-f0-9]+)$/;
 const valid=n=>Number.isSafeInteger(n)&&n>=0;
 function size(n,uk,en=false){
  if(!valid(n))return '—';
  let i=0;
  while(n>=1024&&i<4){i++;n/=1024}
  return n.toLocaleString(en?'en-GB':uk?'uk-UA':'ru-RU',{maximumFractionDigits:i?2:0})+' '+(en?['B','KiB','MiB','GiB','TiB']:uk?
    ['Б','КіБ','МіБ','ГіБ','ТіБ']:['Б','КиБ','МиБ','ГиБ','ТиБ'])[i];
 }
 function journal(recent){
  return new TextEncoder().encode(recent.map(row=>row.textContent).join('\n')).length;
 }
 async function clearDevice(device){
  // Only Homecat settings, imported laps and application caches. No cookies or service workers.
  const tasks=['localStorage','sessionStorage'].map(async name=>{
   const storage=device[name];
   for(const key of Object.keys(storage)){
    if(key.startsWith('hc80.')||key.startsWith('apex.callSign.')||(name==='localStorage'&&legacy.test(key)))storage.removeItem(key);
   }
  });
  tasks.push(new Promise((resolve,reject)=>{
   const db=device.indexedDB;
   if(!db)return resolve();
   const op=db.deleteDatabase('hc80.analysis.v1');
   op.onsuccess=()=>resolve();
   op.onerror=op.onblocked=()=>reject(Error('database'));
  }));
  tasks.push((async()=>{
   const cache=device.caches;
   if(!cache)return;
   for(const key of await cache.keys())if(key.startsWith('hc80.'))await cache.delete(key);
  })());
  const results=await Promise.allSettled(tasks);
  if(results.some(result=>result.status==='rejected'))throw Error('device');
 }
 async function request(category,send=fetch,phrase){
  const options={cache:'no-store',credentials:'same-origin',redirect:'error'};
  if(category!==undefined){
   const payload={category,confirm:true};
   if(category==='all'&&phrases.includes(phrase))payload.phrase=phrase;
   else if(!Object.hasOwn(counts,category))throw Error('category');
   Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)});
  }
  const response=await send(resource,options);
  if(!response.ok)throw Error(String(response.status));
  const data=await response.json();
  if(category==='all'){
   if(data?.reset!==true)throw Error('response');
  }else if(typeof data?.busy!=='boolean'||category&&!valid(data[counts[category]]))throw Error('response');
  return data;
 }
 function mount(root,{recent,busy}){
  const summary=document.createElement('summary'),body=document.createElement('div');
  const status=document.createElement('p');
  status.setAttribute('role','status');
  root.replaceChildren(summary,status,body);
  const uk=()=>document.documentElement.lang==='uk';
  const en=()=>document.documentElement.lang==='en';
  const t=(ru,ua)=>document.documentElement.lang==='uk'?ua:document.documentElement.lang==='en'?HomecatLocale.translate(ru):ru;
  const bytes=n=>size(n,uk(),en());
  const count=n=>valid(n)?n.toLocaleString(en()?'en-GB':uk()?'uk-UA':'ru-RU'):'—';
  let stats,usage,pending=false,message=()=>'',serverReset=false,deviceReset=false,remaining=0;
  const blocked=()=>busy()||stats?.busy!==false;
  function render(){
   summary.textContent=t('Данные и память','Дані та пам’ять');
   if(!root.open)return;
   body.replaceChildren();
   status.textContent=message();
   const node=(tag,parent,text)=>{
    const el=document.createElement(tag);
    el.textContent=text;parent.append(el);return el;
   };
   function button(parent,text,fn){
    const b=node('button',parent,text);
    b.type='button';b.onclick=fn;b.disabled=pending;
    return b;
   }
   function row(label,value){
    const line=node('div',body,'');
    line.className='usageRow';
    node('span',line,label);node('strong',line,value);
   }
   if(serverReset){
    if(remaining)node('p',body,t('База очищена, но не все файлы записи PS5 удалены. Перезагрузите приложение и проверьте раздел «Записи пакетов PS5».',
     'Базу очищено, але не всі файли запису PS5 видалено. Перезавантажте застосунок і перевірте розділ «Записи пакетів PS5».'));
    if(!deviceReset)button(body,t('Повторить очистку устройства','Повторити очищення пристрою'),()=>refresh('all'));
    button(body,t('Перезагрузить приложение','Перезавантажити застосунок'),()=>location.reload());
    return;
   }
   function cancelConfirmation(){
    for(const other of body.querySelectorAll('.usageConfirm')){
     other.previousElementSibling.hidden=false;
     other.remove();
    }
   }
   function action(category,label,detail,n){
    const card=node('div',body,'');
    card.className='usageCard';
    const local=category==='local';
    const blocked=()=>busy()||(!local&&stats?.busy!==false);
    const title=label+' · '+count(n);
    node('b',card,title);
    node('p',card,detail);
    const clear=button(card,t('Очистить','Очистити'),()=>{
     if(blocked()||pending)return render();
     cancelConfirmation();
     clear.hidden=true;
     const box=node('div',card,'');
     box.className='usageConfirm';
     node('p',box,t('Удалить данные «','Видалити дані «')+title+
      t('»? Отменить удаление нельзя.','»? Скасувати видалення неможливо.'));
     const cancel=button(box,t('Отмена','Скасувати'),()=>{box.remove();clear.hidden=false;clear.focus()});
     button(box,t('Удалить','Видалити'),()=>{
      if(!pending&&!blocked())refresh(category);
      else render();
     });
     cancel.focus({preventScroll:true});
    });
    clear.setAttribute('aria-label',clear.textContent+' · '+label);
    clear.disabled=pending||blocked()||!valid(n)||!n;
   }
   button(body,t('Обновить размеры','Оновити розміри'),()=>refresh()).id='usageRefresh';
   if(busy()||stats?.busy)node('p',body,t('Очистка доступна после заезда. Обновите размеры в меню GT7.',
     'Очищення доступне після заїзду. Оновіть розміри в меню GT7.'));
   node('h3',body,t('Минисервер','Мінісервер'));
   if(stats){
    const d=stats;
    row(t('Свободно на диске','Вільно на диску'),bytes(d.freeBytes));
    row(t('Радио заездов · MP3','Радіо заїздів · MP3'),bytes(d.audioBytes||0));
    row(t('База заездов','База заїздів'),bytes(d.dbBytes));
    row(t('Свободно внутри базы','Вільно всередині бази'),bytes(d.reusableBytes));
    row(t('Заезды / круги','Заїзди / кола'),count(d.sessions)+' / '+count(d.laps));
    row(t('Профиль и эталоны без аудио','Профіль та еталони без аудіо'),bytes(d.profileBytes));
    node('p',body,t('После очистки база использует освободившееся место для новых кругов. Размер файла может не измениться.',
     'Після очищення база використовує звільнене місце для нових кіл. Розмір файлу може не змінитися.'));
    action('voice',t('Журнал голоса','Журнал голосу'),bytes(d.voiceBytes)+' · '+
     t('Все записи журнала на сервере и их копия в этой вкладке. Голоса сохранятся.',
     'Усі записи журналу на сервері та їх копія в цій вкладці. Голоси збережуться.'),d.voiceCount);
    action('telemetry',t('Неполные круги','Неповні кола'),
     (valid(d.telemetryBytes)?bytes(d.telemetryBytes)+' · ':'')+count(d.telemetryFrames)+' '+
     t('кадров. Только телеметрия кругов без результата и оценки старше 30 дней. Последние 10 заездов сохранятся.',
     'кадрів. Лише телеметрія кіл без результату й оцінки віком понад 30 днів. Останні 10 заїздів збережуться.'),d.telemetryLaps);
    action('captures',t('Записи пакетов PS5','Записи пакетів PS5'),bytes(d.captureBytes)+' · '+
     t('Все исходные файлы пакетов. История кругов сохранится.',
     'Усі вихідні файли пакетів. Історія кіл збережеться.'),d.captureCount);
   }
   node('h3',body,t('На этом устройстве','На цьому пристрої'));
   row(t('Хранилище сайта, оценка','Сховище сайту, оцінка'),bytes(usage));
   if(!valid(usage))node('p',body,t('Браузер не сообщил размер.','Браузер не надав розмір.'));
   action('local',t('Журнал этой вкладки','Журнал цієї вкладки'),bytes(journal(recent))+' · '+
    t('Только текст в памяти вкладки. Данные на сервере, настройки и круги сохранятся.',
    'Лише текст у пам’яті вкладки. Дані на сервері, налаштування й кола збережуться.'),recent.length);
   const danger=node('section',body,'');
   danger.className='usageDanger';
   node('b',danger,t('Полная очистка','Повне очищення'));
   node('p',danger,t('На минисервере удалятся все заезды и круги, обученные профили, журнал и записи PS5. На этом устройстве удалятся настройки, импортированные круги и кэш приложения.',
    'На мінісервері буде видалено всі заїзди й кола, навчені профілі, журнал та записи PS5. На цьому пристрої буде видалено налаштування, імпортовані кола й кеш застосунку.'));
   node('p',danger,t('Сохранятся сопряжение, встроенный профиль SUGO, голоса, резервные копии сервера и локальные данные других устройств.',
    'Збережуться сполучення, вбудований профіль SUGO, голоси, резервні копії сервера та локальні дані інших пристроїв.'));
   const reset=button(danger,t('Удалить все данные…','Видалити всі дані…'),()=>{
    if(pending||blocked())return render();
    cancelConfirmation();
    reset.hidden=true;
    const box=node('div',danger,'');
    box.className='usageConfirm';
    const phrase=en()?phrases[2]:t(...phrases);
    const label=node('label',box,t('Отменить удаление нельзя. Введите вручную','Скасувати видалення неможливо. Введіть вручну'));
    label.htmlFor='usagePhrase';
    node('strong',label,phrase);
    const input=node('input',box,'');
    input.id='usagePhrase';input.type='text';input.autocomplete='off';input.spellcheck=false;
    input.onpaste=input.ondrop=e=>e.preventDefault();
    button(box,t('Отмена','Скасувати'),()=>{cancelConfirmation();reset.focus()});
    const erase=button(box,t('Удалить всё','Видалити все'),()=>{
     if(input.value!==phrase||pending||blocked()||!root.open||!box.isConnected)return render();
     refresh('all',input.value);
    });
    erase.id='usageErase';erase.disabled=true;
    input.oninput=()=>{erase.disabled=input.value!==phrase||pending||blocked()};
    input.focus();
   });
   reset.id='usageReset';reset.disabled=pending||blocked();
  }
  async function refresh(category,phrase){
   if(pending)return;
   pending=true;
   message=()=>category?t('Очистка…','Очищення…'):t('Обновление…','Оновлення…');
   render();
   try{
    if(category!=='local'&&!serverReset)stats=await request(category,fetch,phrase);
    if(category==='all'){
     if(!serverReset)remaining=stats.captureCount>0||stats.remaining>0;
     serverReset=true;
     await clearDevice(window);
     deviceReset=true;
     if(!remaining)location.reload();
     else{
      message=()=>t('Устройство очищено.','Пристрій очищено.');
      pending=false;render();
      if(root.open)status.scrollIntoView({block:'nearest'});
     }
     return;
    }
    if(category==='local'||category==='voice')for(const row of recent.splice(0))row.remove();
    if(category==='captures'&&stats.captureCount>0){
     message=()=>t('Очистка прервана. Осталось файлов — ','Очищення перервано. Залишилося файлів — ')+count(stats.captureCount);
    }else message=()=>category?t('Очистка завершена.','Очищення завершено.'):'';
   }catch(e){
    stats=null;
    message=()=>serverReset?t('Сервер очищен. Закройте другие вкладки приложения и повторите очистку устройства.',
      'Сервер очищено. Закрийте інші вкладки застосунку та повторіть очищення пристрою.'):
     e.message==='409'?t('Сервер занят. Повторите после заезда.','Сервер зайнятий. Повторіть після заїзду.'):
     category?t('Удаление не подтверждено. Обновите размеры.','Видалення не підтверджено. Оновіть розміри.'):
     t('Данные сервера недоступны.','Дані сервера недоступні.');
   }
   try{usage=(await navigator.storage.estimate()).usage}catch{usage=null}
   pending=false;render();
   if(category&&root.open)status.scrollIntoView({block:'nearest'});
  }
  root.addEventListener('toggle',()=>{
   if(!root.open)body.replaceChildren();
   else if(serverReset||pending)render();
   else refresh();
  });
  root.closest('dialog')?.addEventListener('close',()=>{root.open=false});
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  render();
 }
 return {mount,size,journal,request,clearDevice};
})();
if(typeof module!=='undefined')module.exports=HomecatDataUsage;

'use strict';
const HomecatDataUsage=(()=>{
 const resource='/api/v1/data-usage';
 const counts={voice:'voiceCount',captures:'captureCount',telemetry:'telemetryLaps'};
 const valid=n=>Number.isSafeInteger(n)&&n>=0;
 function size(n,uk){
  if(!valid(n))return '—';
  let i=0;
  while(n>=1024&&i<4){i++;n/=1024}
  return n.toLocaleString(uk?'uk-UA':'ru-RU',{maximumFractionDigits:i?2:0})+' '+(uk?
    ['Б','КіБ','МіБ','ГіБ','ТіБ']:['Б','КиБ','МиБ','ГиБ','ТиБ'])[i];
 }
 function journal(recent){
  return new TextEncoder().encode(recent.map(row=>row.textContent).join('\n')).length;
 }
 async function request(category,send=fetch){
  const options={cache:'no-store',credentials:'same-origin',redirect:'error'};
  if(category!==undefined){
   if(!Object.hasOwn(counts,category))throw Error('category');
   Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({category,confirm:true})});
  }
  const response=await send(resource,options);
  if(!response.ok)throw Error(String(response.status));
  const data=await response.json();
  if(typeof data?.busy!=='boolean'||category&&!valid(data[counts[category]]))throw Error('response');
  return data;
 }
 function mount(root,{recent,busy}){
  const summary=document.createElement('summary'),body=document.createElement('div');
  const status=document.createElement('p');
  status.setAttribute('role','status');
  root.replaceChildren(summary,status,body);
  const uk=()=>document.documentElement.lang==='uk';
  const t=(ru,ua)=>uk()?ua:ru;
  const bytes=n=>size(n,uk());
  const count=n=>valid(n)?n.toLocaleString(uk()?'uk-UA':'ru-RU'):'—';
  let stats,usage,pending=false,message='';
  function render(){
   summary.textContent=t('Данные и память','Дані та пам’ять');
   if(!root.open)return;
   body.replaceChildren();
   status.textContent=message;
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
     for(const other of body.querySelectorAll('.usageConfirm'))other.previousElementSibling.hidden=false;
     for(const other of body.querySelectorAll('.usageConfirm'))other.remove();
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
  }
  async function refresh(category){
   if(pending)return;
   pending=true;
   message=category?t('Очистка…','Очищення…'):t('Обновление…','Оновлення…');
   render();
   try{
    if(category!=='local')stats=await request(category);
    if(category==='local'||category==='voice')for(const row of recent.splice(0))row.remove();
    if(category==='captures'&&stats.captureCount>0){
     message=t('Очистка прервана. Осталось файлов — ','Очищення перервано. Залишилося файлів — ')+count(stats.captureCount);
    }else message=category?t('Очистка завершена.','Очищення завершено.'):'';
   }catch(e){
    stats=null;
    message=e.message==='409'?t('Сервер занят. Повторите после заезда.','Сервер зайнятий. Повторіть після заїзду.'):
     category?t('Удаление не подтверждено. Обновите размеры.','Видалення не підтверджено. Оновіть розміри.'):
     t('Данные сервера недоступны.','Дані сервера недоступні.');
   }
   try{usage=(await navigator.storage.estimate()).usage}catch{usage=null}
   pending=false;render();
  }
  root.addEventListener('toggle',()=>{if(root.open)refresh()});
  root.closest('dialog')?.addEventListener('close',()=>{root.open=false});
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  render();
 }
 return {mount,size,journal,request};
})();
if(typeof module!=='undefined')module.exports=HomecatDataUsage;

'use strict';
// Bootstrap is scoped to the open remote. Keep the original controls and their state.
window.ApexControls=(()=>{
 const q=id=>document.getElementById(id);
 const root=q('raceSettings'),body=q('panelBody'),find=q('findSettings');
 const field=q('searchField'),search=q('searchSettings'),matches=q('matches');
 const icons={
  team:'M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2 M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 1 0 0 7 M16 4a3.5 3.5 0 0 1 0 6 M18 14q4 1 3 6',
  sound:'M4 10h4l5-5v14l-5-5H4Z M16 9q3 3 0 6 M19 6q6 6 0 12',
  screen:'M3 4h18v13H3Z M9 21h6 M12 17v4',
  coach:'M3 17a10 10 0 1 1 18 0 M12 14l5-6 M14 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  timer:'M4 14a8 8 0 1 0 16 0 8 8 0 0 0-16 0 M12 10v4l3 1 M10 2h4 M12 2v3 M20 5l-2 2',
  radio:'M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4',
  track:'M5 21V4q4-2 7 0t8 0v10q-4 2-8 0t-7 0',
  settings:'M3 7h6m4 0h8M3 17h11m4 0h3 M9 5h4v4H9Z M14 15h4v4h-4Z'
 };
 const decorate=node=>{
  const selectors='button,input,select,h3[data-icon]';
  const list=[...node.querySelectorAll(selectors)];
  if(node.matches(selectors))list.push(node);
  for(const el of list){
   if(el.tagName==='H3'){
    if(!el.querySelector('svg')&&icons[el.dataset.icon])el.insertAdjacentHTML('afterbegin',
      '<svg width="21" height="21" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>');
   }else if(el.matches('button'))el.classList.add('btn');
   else if(el.matches('select'))el.classList.add('form-select');
   else if(el.type==='checkbox'){
    el.classList.add('form-check-input');
    el.closest('label')?.classList.add('form-switch');
   }else if(el.type==='range')el.classList.add('form-range');
   else if(!['radio','file','hidden'].includes(el.type))el.classList.add('form-control');
  }
 };
 const observer=new MutationObserver(changes=>{
  for(const c of changes)for(const el of c.addedNodes)if(el.nodeType===1)decorate(el);
 });
 function hide(){
  search.hidden=true;find.setAttribute('aria-expanded','false');
  field.value='';matches.replaceChildren();
 }
 function results(){
  const term=field.value.trim().toLowerCase().replace(/реакци[яию]|реакці[яію]/g,'реакц');
  matches.replaceChildren();
  if(!term)return;
  const seen=new Set();
  for(const el of body.querySelectorAll('h3,summary,label,button')){
   const page=el.closest('#audioPage,#racePage,#coachPage');
   if(!page||el.closest('[hidden]')&&el.closest('[hidden]')!==page||el.closest('#voiceJournal,#rawFiles,#diagnostics ol,[data-economy]'))continue;
   const copy=el.cloneNode(true);
   copy.querySelectorAll('select,output,svg').forEach(n=>n.remove());
   const text=copy.textContent.trim().replace(/\s+/g,' ');
   const aliases={discordControl:'ps5 дискорд discord',volume:'громкость гучність volume',rate:'темп скорость речи швидкість мовлення speech speed',
    coachProgress:'скорость стабильность швидкість стабільність speed consistency',uiLanguage:'язык мова language',
    serviceVoice:'топливо бензин шины пальне шини fuel tyres tires',strategyEnabled:'план пит питстоп піт пітстоп pit pitstop strategy'};
   const key=el.querySelector('input,select')?.id||el.parentElement.id;
   if(!(text+' '+(aliases[key]||'')).toLowerCase().includes(term)||seen.has(text)||el.matches('#config>summary'))continue;
   const target=mobileActive&&locate(el);
   if(mobileActive&&(!target||tr(target.title)===text))continue;
   seen.add(text);
   const link=document.createElement('button');
   const tab=root.querySelector('[aria-controls="'+page.id+'"]');
   link.textContent=(target?tr(target.title):tab.textContent)+'  ›  '+text;
   link.onclick=()=>{
    if(mobileActive)return reveal(el);
    hide();tab.click();
    for(let n=el;n&&n!==body;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;
    const temporary=el.tabIndex<0&&!el.hasAttribute('tabindex');
    if(temporary)el.tabIndex=-1;
    el.focus({preventScroll:true});
    if(temporary)el.removeAttribute('tabindex');
    el.scrollIntoView({block:'center'});
   };
   matches.append(link);
  }
  if(mobileActive){
   for(const entry of entries){
    if(!available(entry)||!(tr(entry.title)+' '+tr(entry.note)).toLowerCase().includes(term))continue;
    const link=document.createElement('button');
    link.textContent=tr(pages[entry.page][1])+'  ›  '+tr(entry.title);
    link.onclick=()=>show(entry);
    matches.append(link);
   }
  }
  if(!matches.childElementCount)matches.textContent=HomecatLocale.translate('Ничего не найдено');
 }
 field.oninput=results;
 find.onclick=()=>{
  if(!search.hidden)return hide();
  search.hidden=false;find.setAttribute('aria-expanded','true');field.focus();
 };
 root.addEventListener('cancel',e=>{if(!search.hidden){e.preventDefault();e.stopImmediatePropagation();hide();find.focus()}});
 root.querySelector('.panelTabs').addEventListener('click',hide);
 // V6 is an index over the existing live controls. Never clone or reparent a
 // field: the coach, Discord, telemetry and strategy editors own their state.
 const pages={
  racePage:['track','Заезд|Заїзд|Race'],
  coachPage:['coach','Тренер|Тренер|Coach'],
  teamPage:['team','Команда|Команда|Team'],
  audioPage:['sound','Звук|Звук|Audio'],
  screenPage:['screen','Экран|Екран|Display'],
  systemPage:['settings','Система|Система|System']
 };
 const tr=s=>s.split('|')[({uk:1,en:2})[document.documentElement.lang]||0];
 function displayGuide(){
  const guide=q('displayGuide');
  guide.replaceChildren();
  for(const [title,tip] of [
   ['Трасса|Траса|Track','Нажми на номер поворота. Зелёный означает выигрыш, красный — потерю относительно эталона. Без сравнения карта остаётся серой.|Торкнися номера повороту. Зелений означає виграш, червоний — втрату відносно еталона. Без порівняння мапа залишається сірою.|Tap a corner number. Green shows time gained and red shows time lost against the reference. Without a comparison the map stays grey.'],
   ['Пилот|Пілот|Driver','Следи за скоростью, передачей и педалями. Нажми на шины, чтобы увидеть подробности. Влажность укажи вручную по шкале GT7.|Стеж за швидкістю, передачею та педалями. Торкнися шин для деталей. Вологість вкажи вручну за шкалою GT7.|Check speed, gear and pedals. Tap the tyres for details. Set wetness manually using the GT7 gauge.'],
   ['Темп|Темп|Pace','Выбери круг для разбора. Минус означает, что ты быстрее эталона, плюс — медленнее.|Вибери коло для розбору. Мінус означає, що ти швидший за еталон, плюс — повільніший.|Select a lap for review. A negative delta means you are faster than the reference. A positive delta means you are slower.'],
   ['Боксы|Бокси|Pits','Сравни запас топлива с дистанцией до финиша. Открой стратегию, чтобы уточнить план остановок.|Порівняй запас пального з дистанцією до фінішу. Відкрий стратегію, щоб уточнити план зупинок.|Compare fuel range with the distance to the finish. Open race strategy to review your pit stops.']
  ]){
   node(guide,'dt',tr(title));
   node(guide,'dd',tr(tip));
  }
 }
 const entries=[];
 function group(page,icon,title,note,selector,summary){
  entries.push({page,icon,title,note,selector,summary});
 }
 function value(id){
  const el=q(id);
  if(!el)return '';
  if(el.type==='checkbox')return el.checked?tr('Вкл.|Увімк.|On'):tr('Выкл.|Вимк.|Off');
  return (el.selectedOptions?.[0]?.textContent||el.value||'').trim();
 }
 const part=name=>'[data-part="'+name+'"]';
 const race='racePage',coach='coachPage',team='teamPage',sound='audioPage',screen='screenPage',system='systemPage';
 group(race,'track','Режим и профиль|Режим і профіль|Mode and profile',
  'Выбери режим на паузе или сохрани настройки для этой пары машины и трассы.|Вибери режим на паузі або збережи налаштування для цієї пари авто й траси.|Pick a preset while paused or save your settings for this car and track.',
  '#presetBox',()=>value('presetChoice').split(' · ')[0]);
 group(race,'timer','Дистанция и стратегия|Дистанція і стратегія|Distance and strategy',
  'Включи расширенный расчёт для финиша по кругам или времени, заправки, шин и правил пит-стопа.|Увімкни розширений розрахунок для фінішу за колами або часом, заправки, шин і правил піт-стопу.|Enable advanced strategy for lap or time limits, fuel, tyres and pit rules.',
  '#strategyView',()=>tr('Финиш · планы A, B, C|Фініш · плани A, B, C|Finish · plans A, B, C'));
 group(race,'settings','Топливо и пит-стоп|Пальне й піт-стоп|Fuel and pit stop',
  'Проверь топливо и укажи шины после обслуживания.|Перевір пальне та вкажи шини після обслуговування.|Check fuel and confirm tyres after service.','#pitPanel');
 group(race,'track','Покрытие и дождь|Покриття й дощ|Track surface and rain',
  'Укажи влажность вручную по индикатору в GT7.|Вкажи вологість вручну за індикатором у GT7.|Set track conditions manually using the GT7 gauge.',part('weather'));
 group(race,'coach','Машина и трасса|Авто й траса|Car and track',
  'Названия, конфигурация, шины и профиль разгона.|Назви, конфігурація, шини й профіль розгону.|Names, layout, tyres and acceleration profile.',
  '#identity,#identity+details,#driveProfile');
 group(coach,'coach','Цель тренировки|Мета тренування|Training goal',
  'Скорость, стабильность и виртуальный соперник.|Швидкість, стабільність і віртуальний суперник.|Speed, consistency and virtual rival.',
  part('mode')+',#noProfile',()=>q('coachProgress')?.checked?tr('Скорость|Швидкість|Speed'):tr('Стабильность|Стабільність|Consistency'));
 group(coach,'timer','Время команд|Час команд|Cue timing',
  'Положительная поправка сдвигает команду раньше.|Додатна поправка зсуває команду на раніший час.|Positive offsets make the cue play earlier.',part('timing'));
 group(coach,'track','Эталон и ориентиры|Еталон і орієнтири|Reference and markers',
  'Проверь пару машины и трассы перед выбором круга.|Перевір пару авто й траси перед вибором кола.|Check the car and track before choosing a lap.',part('reference')+',#referenceSlot');
 group(coach,'coach','Работа над поворотами|Робота над поворотами|Corner practice',
  'Профиль управления, сравнение и тренировка отдельного поворота.|Профіль керування, порівняння й тренування окремого повороту.|Driving input, comparison and single-corner practice.',part('corners'));
 group(coach,'track','План и разбор|План і розбір|Plan and debrief',
  'Выбери цели из истории. Чтобы начать разбор на остановке, удерживай тормоз вне боксов.|Вибери цілі з історії. Для розбору на зупинці утримуй гальмо поза боксами.|Pick goals from history. Stop outside the pits and hold the brake for a debrief.',
  '#coachPage>.exercise-plan,#coachPage>.exercise-plan+section',()=>tr('Удержание тормоза · |Утримання гальма · |Brake hold · ')+value('holdSeconds'));
 group(team,'radio','Сводки инженера|Зведення інженера|Engineer updates',
  'Настрой частоту, подробность и сообщения о шинах и топливе.|Вибери частоту, докладність і повідомлення про шини та пальне.|Set frequency, detail, tyre and fuel messages.',
  part('reports'),()=>[value('frequency29'),value('detail29')].filter(Boolean).join(' · '));
 group(team,'sound','Спросить инженера|Запитати інженера|Ask the engineer',
  'Вопросы, голосовая активация и распознавание речи.|Запитання, голосова активація й розпізнавання мовлення.|Questions, voice activation and speech recognition.','#askPanel');
 for(const [id,title] of [['coach','Тренер|Тренер|Coach'],['engineer','Инженер|Інженер|Engineer'],['spotter','Споттер|Спотер|Spotter']]){
  const controls=()=>[q(id+'Role')?.closest('.teamRole'),q(id+'Level')?.closest('section'),q('mixHelp'),q('mixStatus'),id==='spotter'?q('roleHelp'):null,q('roleRoute'),q('voiceHelp'),q('voiceHelp')?.nextElementSibling];
  group(team,'team',title,
   'Голос, громкость и эффект рации для этой роли. Общие параметры находятся в разделе «Звук».|Голос, гучність і ефект рації для цієї ролі. Спільні параметри в розділі «Звук».|Voice, volume and radio effect for this role. Shared controls are in Audio.',
   controls,()=>[value(id+'Role'),value(id+'Voice'),value(id+'Level')+'%'].join(' · '));
 }
 group(sound,'sound','Громкость и эффекты|Гучність та ефекти|Volume and effects',
  'Темп речи, рация и звук при блокировке телефона.|Темп мовлення, рація й звук під час блокування телефона.|Speech rate, radio sound and background playback.',part('sound'),()=>Math.round(Number(value('volume'))*100)+'% · '+value('rate')+'×');
 group(sound,'team','Язык и проверка голоса|Мова й перевірка голосу|Speech language and test',
  'Язык подсказок не меняет язык интерфейса. Голоса ролей находятся в разделе «Команда».|Мова підказок не змінює мову інтерфейсу. Голоси ролей у розділі «Команда».|Cue language is independent of display language. Role voices are in Team.',
  '.voices,#voiceHelp,#voiceHelp+[role=status],#sound29,#prep29',()=>value('speechLanguage'));
 group(sound,'radio','Discord · PS5|Discord · PS5|Discord · PS5',
  'Подключение, задержка и запись радио в MP3.|Підключення, затримка й запис радіо в MP3.|Connect, adjust delay and record race radio as MP3.','#discordControl');
 // Profiles store language, volume and report preferences independently.
 group(screen,'settings','Язык и профиль|Мова й профіль|Language and profile',
  'Каждый профиль запоминает язык, громкость и настройки сводок.|Кожен профіль запам’ятовує мову, гучність і налаштування зведень.|Each profile remembers its language, volume and update preferences.',
  ()=>[q('uiLanguage')?.closest('label'),q('layout29')?.closest('label'),q('view29'),q('note29')],()=>[value('uiLanguage'),value('layout29')].filter(Boolean).join(' · '));
 group(screen,'screen','Быстрые действия|Швидкі дії|Quick actions',
  'Полный экран, история, колёса и справка.|Повний екран, історія, колеса й довідка.|Full screen, history, wheels and help.','.panelActions');
 group(system,'screen','Установка|Встановлення|Installation',
  'Добавь пульт на главный экран телефона.|Додай пульт на головний екран телефона.|Add the remote to the phone home screen.','#installation');
 group(system,'settings','Лицензия|Ліцензія|Licence',
  'Проверка срока и активация.|Перевірка терміну й активація.|Check expiry and activate.','#licenseCard');
 group(system,'settings','Данные и копии|Дані й копії|Data and backups',
  'Размер файлов, очистка, экспорт и восстановление настроек.|Розмір файлів, очищення, експорт і відновлення налаштувань.|Storage usage, cleanup, export and restore settings.',
  '#dataUsage,#exportPrefs,#loadPrefs,#prefsNote');
 group(system,'radio','Связь с PS5|Зв’язок із PS5|PS5 connection',
  'Канал телеметрии, запись пакетов и повтор.|Канал телеметрії, запис пакетів і повтор.|Telemetry channel, packet recording and replay.','#telemetry');
 group(system,'timer','Диагностика|Діагностика|Diagnostics',
  'Задержки, журнал команд, проверка связи и видео.|Затримки, журнал команд, перевірка зв’язку й відео.|Latency, voice log, connection checks and video.',
  '#diagnostics');
 let mobileActive=false,currentPage=race,selected=null,origin=null;
 const nav=document.createElement('nav'),list=document.createElement('div');
 nav.className='remoteNav';list.className='remoteIndex';
 nav.translate=list.translate=false;
 const nativeTabs=root.querySelector('.panelTabs');
 nativeTabs.after(nav);
 body.prepend(list);
 nav.hidden=list.hidden=true;
 function node(parent,tag,label,css){
  const el=document.createElement(tag);
  if(css)el.className=css;
  if(label)el.textContent=label;
  if(tag==='button')el.type='button';
  parent.append(el);
  return el;
 }
 function glyph(parent,name){
  parent.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>');
 }
 function targets(entry){
  return (typeof entry.selector==='function'?entry.selector():[...body.querySelectorAll(entry.selector)]).filter(el=>el&&body.contains(el));
 }
 function available(entry){
  return targets(entry).some(el=>{
   const hidden=el.closest('[hidden]');
   return !hidden||hidden.parentElement===body;
  });
 }
 function locate(el){
  return entries.find(entry=>targets(entry).some(t=>t===el||t.contains(el)));
 }
 function clean(){
  for(const el of body.querySelectorAll('.remoteTrail,.remoteTarget,.remoteFocus'))el.classList.remove('remoteTrail','remoteTarget','remoteFocus');
  for(const el of body.querySelectorAll('details[data-remote-open]')){
   el.open=false;delete el.dataset.remoteOpen;
  }
  list.replaceChildren();
 }
 function tabBar(){
  nav.replaceChildren();
  nav.setAttribute('aria-label',tr('Раздел настроек|Розділ налаштувань|Settings category'));
  for(const [page,[icon,title]] of Object.entries(pages)){
   const item=node(nav,'button',tr(title));glyph(item,icon);
   item.setAttribute('aria-pressed',String(page===currentPage));
   item.dataset.remoteTab=page;
   item.onclick=()=>menu(page);
  }
 }
 function menu(page=currentPage,focus=false){
  if(!pages[page])page=race;
  const previous=selected;
  currentPage=page;selected=null;
  hide();clean();tabBar();
  root.classList.add('remoteOverview');
  const heading=node(list,'div',null,'remoteTitle');
  node(heading,'b',tr(pages[page][1]));
  const help=node(heading,'button','?','remoteHelp');
  help.setAttribute('aria-label',tr('Показать подсказки|Показати підказки|Show tips'));
  help.setAttribute('aria-pressed','false');
  const card=node(list,'div',null,'remoteItems');
  help.onclick=()=>{
   const on=card.classList.toggle('remoteTips');
   help.setAttribute('aria-pressed',String(on));
  };
  for(const entry of entries.filter(e=>e.page===page&&available(e))){
   const item=node(card,'button');glyph(item,entry.icon);
   const text=node(item,'span');
   node(text,'b',tr(entry.title));
   const summary=entry.summary?.();
   if(summary)node(text,'small',summary,'remoteValue');
   node(text,'small',tr(entry.note),summary?'remoteNote':'');
   item.onclick=()=>show(entry);
   if(focus&&entry===previous)item.focus({preventScroll:true});
  }
  if(!card.childElementCount)node(card,'p',tr('Нет доступных настроек|Немає доступних налаштувань|No settings available'));
  body.scrollTop=0;
 }
 function expand(el){
  if(el.tagName==='DETAILS'&&!el.open){el.open=true;el.dataset.remoteOpen='1'}
 }
 function show(entry,el){
  const blocks=targets(entry);
  if(!blocks.length)return false;
  hide();clean();selected=entry;currentPage=entry.page;tabBar();
  root.classList.remove('remoteOverview');
  const page=blocks[0].closest('#racePage,#coachPage,#audioPage');
  if(!page)return false;
  nativeTabs.querySelector('[aria-controls="'+page.id+'"]').click();
  const back=node(list,'button',tr(entry.title),'remoteBack');
  back.setAttribute('aria-label',tr('Назад|Назад|Back')+' · '+tr(pages[currentPage][1]));
  back.onclick=()=>menu(currentPage,true);
  node(list,'p',tr(entry.note),'remoteHint');
  for(const block of blocks){
   block.classList.add('remoteTarget');
   expand(block);
   for(let n=block.parentElement;n&&n!==body;n=n.parentElement){
    n.classList.add('remoteTrail');expand(n);
   }
  }
  if(el){
   for(let n=el;n&&n!==body;n=n.parentElement)expand(n);
   el.classList.add('remoteFocus');
   const temporary=el.tabIndex<0&&!el.hasAttribute('tabindex');
   if(temporary)el.tabIndex=-1;
   el.focus({preventScroll:true});
   if(temporary)el.removeAttribute('tabindex');
   el.scrollIntoView({block:'center'});
  }else{
   back.focus({preventScroll:true});body.scrollTop=0;
  }
  return true;
 }
 function reveal(selector){
  const el=typeof selector==='string'?body.querySelector(selector):selector;
  if(!el||!body.contains(el))return false;
  const entry=locate(el);
  if(!entry)return false;
  if(!mobileActive)mobile(entry.page);
  return show(entry,el);
 }
 function mobile(page=race,selector){
  if(!root.open)return false;
  mobileActive=true;
  nav.hidden=list.hidden=false;
  root.classList.add('remoteMobile');
  language.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  menu(page);
  return selector?reveal(selector):true;
 }
 const language=new MutationObserver(()=>{
  if(!mobileActive)return;
  displayGuide();
  if(!search.hidden){results();return}
  if(selected){
   tabBar();
   list.querySelector('.remoteBack').textContent=tr(selected.title);
   list.querySelector('.remoteHint').textContent=tr(selected.note);
  }else menu();
 });
 function closeMobile(){
  if(!mobileActive)return;
  language.disconnect();mobileActive=false;selected=origin=null;
  nav.hidden=list.hidden=true;
  clean();nav.replaceChildren();root.classList.remove('remoteMobile','remoteOverview');
 }
 root.addEventListener('click',e=>{
  if(mobileActive&&e.target.closest('#presetDiscord'))queueMicrotask(()=>{if(mobileActive)reveal('#discordControl')});
 });
 root.addEventListener('cancel',e=>{
  if(!mobileActive||!selected||e.defaultPrevented)return;
  e.preventDefault();e.stopImmediatePropagation();menu(currentPage,true);
 });
 root.addEventListener('touchstart',e=>{
  origin=mobileActive&&search.hidden&&e.touches.length===1&&!e.target.closest('input,select,textarea,canvas,video,[contenteditable]')?e.touches[0]:null;
 },{passive:true});
 root.addEventListener('touchcancel',()=>{origin=null},{passive:true});
 root.addEventListener('touchend',e=>{
  if(!origin||!mobileActive)return;
  const t=e.changedTouches[0],dx=origin.clientX-t.clientX,dy=origin.clientY-t.clientY;
  origin=null;
  const keys=Object.keys(pages),next=keys[keys.indexOf(currentPage)+Math.sign(dx)];
  if(next&&Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.65)menu(next);
 },{passive:true});
 return {
  mobile,reveal,
  open(){
   // The profile editor still builds card controls for saved settings.
   // Keep them out of direct links and searches even before navigation starts.
   const caption=q('cards29')?.previousElementSibling;
   for(const el of [caption?.matches('small')&&caption,q('cards29'),q('reset29'),q('demo29')]){
    if(el)el.hidden=true;
   }
   displayGuide();
   decorate(root);
   observer.observe(body,{subtree:true,childList:true});
  },
  close(){
   observer.disconnect();closeMobile();hide();
   q('panelHelp').closest('details').open=false;
  }
 };
})();

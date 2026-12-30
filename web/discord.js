'use strict';
(()=>{
 const boundsKey=/^hc80\.tyre\.v1(?:\.(?:front|rear)\.[a-zA-Z0-9_-]{1,16})?$/;
 const mixRoles=['coach','spotter','engineer'];
 // Snapshot the visible controls, including unsaved values when storage is blocked.
 // Never export aliases, session identifiers, camera profiles or pairing data.
 function collect(q,coach,store,heat){
  const value=id=>q(id).value,flag=id=>q(id).checked?'on':'off';
  const settings={coach:coach?'1':'0',engineerVoice:value('engineerVoice'),
   engineerRole:flag('engineerRole'),spotterRole:flag('spotterRole'),
   coachVoice:value('coachVoice')||'inherit',spotterVoice:value('spotterVoice')||'inherit',
   volume:value('volume'),rate:value('rate'),important:String(q('important').checked),
   coachProgress:flag('coachProgress'),autoReaction:flag('autoReaction'),ghostVoice:flag('ghostVoice'),syncDelay:flag('discordSyncDelay'),
   trimBrake:value('trimBrake'),trimGas:value('trimGas'),
   'hc80.radioEffect':flag('radioEffect'),'hc80.radioBeep':flag('radioBeep'),
   'hc80.corners.v1':flag('cornerEnabled'),'hc80.corners.v1.input':value('cornerInput'),
   'hc80.heatVoice.v1':String(heat),'hc80.cockpit.v1.active':'training',
   'hc80.cockpit.v1.training':JSON.stringify({serviceVoice:q('serviceVoice').checked,
    frequency:+value('frequency29'),detail:value('detail29'),volume:+value('volume'),
    important:q('important').checked})};
  for(const role of mixRoles){
   settings[role+'Level']=value(role+'Level')??'100';
   settings[role+'Radio']=flag(role+'Radio');
  }
  try{
   for(const key of Object.keys(store)){
    if(!boundsKey.test(key))continue;
    let pair;
    try{pair=JSON.parse(store.getItem(key))}catch{continue}
    if(Array.isArray(pair)&&pair.length===2&&pair.every(Number.isFinite)&&
       pair[0]>=0&&pair[0]<pair[1]&&pair[1]<=200)settings[key]=JSON.stringify(pair);
   }
  }catch{}
  return settings;
 }
 if(typeof module!=='undefined'){module.exports={collect};return}
 const q=id=>document.getElementById(id);
 const text=(ru,uk)=>document.documentElement.lang==='uk'?uk:document.documentElement.lang==='en'?HomecatLocale.translate(ru):ru;
 const roleKeys=['coachVoice','spotterVoice','engineerRole','spotterRole','coachRole'];
 const read=id=>{try{return localStorage.getItem(id)}catch{return null}};
 const roleValue=id=>id.endsWith('Role')?(q(id).checked?'on':'off'):q(id).value||'inherit';
 const setRole=(id,value)=>{
  if(id.endsWith('Role'))q(id).checked=value==='on';
  else q(id).value=value==='inherit'?'':value;
 };
 const sectionRoles=document.createElement('section');
 sectionRoles.id='roleControls';
 sectionRoles.setAttribute('translate','no');
 sectionRoles.innerHTML=`
  <strong id="roleTitle"></strong><p id="roleRoute"></p>
  <div><label><input type="checkbox" id="coachRole"><span id="coachName"></span></label>
   <select id="coachVoice" aria-labelledby="coachName"></select></div>
  <div><label><input type="checkbox" id="spotterRole"><span id="spotterName"></span></label>
   <select id="spotterVoice" aria-labelledby="spotterName"></select></div>
  <p id="roleHelp"></p>
  <label><input type="checkbox" id="engineerRole"><span id="engineerName"></span></label>`;
 q('speechChoice').before(sectionRoles);
 const mix=document.createElement('details');
 mix.id='roleMix';
 mix.setAttribute('translate','no');
 mix.innerHTML='<summary id="mixTitle"></summary><p id="mixHelp"></p>'+
  mixRoles.map(role=>`<section>
   <label><span id="${role}LevelName"></span>
    <input type="range" min="0" max="100" step="1" id="${role}Level">
    <output for="${role}Level" id="${role}Percent"></output>
   </label>
   <div><label><input id="${role}Radio" type="checkbox"><span></span></label>
    <button type="button" id="${role}Preview"></button></div>
  </section>`).join('')+'<output id="mixStatus" role="status"></output>';
 sectionRoles.after(mix);
 const localMix={},draftMix={};
 function mixValue(el){return el.type==='range'?el.value:el.checked?'on':'off'}
 function setMix(el,value){
  if(el.type==='range'){
   el.value=/^(?:100|[1-9]?[0-9])$/.test(value)?value:'100';
   q(el.id.replace('Level','Percent')).value=el.value+'%';
  }else el.checked=value!=='off';
 }
 for(const el of mix.querySelectorAll('input')){
  setMix(el,read(el.id));
  localMix[el.id]=mixValue(el);
  const edit=()=>{
   const value=mixValue(el);
   setMix(el,value);
   if(window.discordRemote?.active())draftMix[el.id]=value;
   else{
    localMix[el.id]=value;
    try{localStorage.setItem(el.id,value)}catch{}
   }
   mixHelp();
  };
  el.oninput=el.onchange=edit;
 }
 for(const role of mixRoles)q(role+'Preview').onclick=()=>window.previewRole(role);
 function mixHelp(){
  const remote=window.discordRemote?.active();
  const hint=text('Громкость указана в долях от общей. Для рации включи общий эффект. Слушать можно на телефоне до старта или на паузе.',
   'Гучність у відсотках від загальної. Для рації ввімкни загальний ефект. Слухати можна на телефоні до старту або на паузі.');
  const extra=remote?text(' Для Discord нажми «Применить настройки» на паузе.',
   ' Для Discord натисни «Застосувати налаштування» на паузі.'):'';
  const dirty=remote&&Object.keys(draftMix).length?text('Есть несохранённые изменения. ','Є незбережені зміни. '):'';
  const value=dirty+hint+extra;
  if(q('mixHelp').textContent!==value)q('mixHelp').textContent=value;
 }
 // Voice IDs stay stable when only the display language changes.
 const voiceName=name=>document.documentElement.lang==='en'?HomecatLocale.translate(name):name;
 const originalNames=new WeakMap();
 for(const id of ['engineerRole','spotterRole'])setRole(id,read(id)||'on');
 const localRoles={};
 function translateRoles(){
  for(const id of ['engineerVoice','coachVoice','spotterVoice']){
   for(const option of q(id).options){
    if(!option.value)continue;
    if(!originalNames.has(option))originalNames.set(option,option.dataset.voiceName||option.textContent);
    option.textContent=voiceName(originalNames.get(option));
   }
  }
  q('roleTitle').textContent=text('Голоса команды','Голоси команди');
  q('coachName').textContent=text('Тренер','Тренер');
  q('engineerName').textContent=text('Инженер','Інженер');
  q('spotterName').textContent=text('Споттер','Споттер');
  q('mixTitle').textContent=text('Настроить звук ролей','Налаштувати звук ролей');
  mixHelp();
  for(const role of mixRoles){
   const name=q(role+'Name').textContent;
   q(role+'LevelName').textContent=name;
   q(role+'Level').setAttribute('aria-label',name+' · '+text('Громкость','Гучність'));
   q(role+'Radio').nextElementSibling.textContent=text('Рация','Рація');
   q(role+'Radio').setAttribute('aria-label',name+' · '+text('Рация','Рація'));
   q(role+'Preview').textContent=text('Слушать','Слухати');
   q(role+'Preview').setAttribute('aria-label',name+' · '+q(role+'Preview').textContent);
  }
  q('roleHelp').textContent=text('Споттер сообщает о смене позиции. GT7 не передаёт, с какой стороны соперник.',
   'Споттер повідомляє про зміну позиції. GT7 не передає, з якого боку суперник.');
  for(const id of ['coachVoice','spotterVoice']){
   if(!q(id).length)q(id).add(new Option('',''));
   q(id).options[0].textContent=text('Как у инженера','Як в інженера');
  }
 }
 translateRoles();
 new MutationObserver(translateRoles).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 window.homecatRoleNames=(all,uk=[],en=[])=>{
  for(const id of ['coachVoice','spotterVoice']){
   const value=read(id)||'inherit';
   const options=Object.entries(all).map(([key,name])=>new Option(name+' · '+(en.includes(key)?'EN':uk.includes(key)?'UK':'RU'),key));
   q(id).replaceChildren(q(id).options[0],...options);
   setRole(id,all[value]?value:'inherit');
  }
  translateRoles();
  if(window.discordRemote?.active())showRoles();
 };
 if(window.homecatRelay)return;
 const box=q('discordControl'),apply=q('discordApply'),stop=q('discordStop'),testButton=q('discordTest');
 const coachChoice=q('discordCoach'),delay=q('discordDelay'),note=q('discordNotice');
 delay.insertAdjacentHTML('afterend',`
  <div class="discordSteps">
   <button type="button" id="discordEarlier"></button>
   <button type="button" id="discordLater"></button>
  </div>
  <label><input type="checkbox" id="discordSyncDelay" checked><span id="discordSyncLabel"></span></label>
  <p id="discordEffective" role="status"></p>
  <label><input type="checkbox" id="recordAudio" disabled aria-describedby="recordHelp"><span id="recordLabel"></span></label>
  <p id="recordHelp"></p>`);
 const earlier=q('discordEarlier'),later=q('discordLater'),auto=q('discordSyncDelay'),effective=q('discordEffective');
 const recording=q('recordAudio');
 recording.onchange=()=>request({recordAudio:recording.checked},'');
 const voiceNote=document.createElement('p');
 voiceNote.setAttribute('role','status');
 voiceNote.setAttribute('translate','no');
 voiceNote.hidden=true;
 q('voiceHelp').after(voiceNote);
 const style=document.createElement('style');
 style.textContent=`
 #roleControls{border-top:1px solid #35414c;margin-top:12px;padding-top:14px}
 #roleControls strong{color:var(--lime);display:block;margin-bottom:8px}
 #roleControls>div{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:8px;margin:8px 0}
 #roleControls select{min-width:0;width:100%;font-size:15px;min-height:44px}
 #roleControls label{justify-content:flex-start;gap:8px;margin:0;min-height:44px}
 @media(max-width:355px){#roleControls>div{grid-template-columns:minmax(0,1fr);gap:0}}
 #discordControl{margin:0 0 12px;background:#10161b;border:1px solid #35414c;border-radius:14px;padding:0 13px}
 #discordControl summary{margin:0;cursor:pointer;min-height:44px;padding:12px 0;font-weight:650}
 #discordControl #discordBadge{font-size:13px;margin-inline-start:4px;color:#b4c2cd}
 #discordControl[data-state=live] #discordBadge{color:var(--lime)}
 #discordControl[data-state=error] #discordBadge,#discordNotice[data-error=yes]{color:#ffc284}
 #discordControl .discordGrid{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:0 0 12px}
 #discordControl :is(label,input,button,p){margin:0;min-width:0}
 #discordControl label[for]{justify-content:space-between;min-height:24px}
 #discordControl label span{color:#ecf2f8}
 #discordControl #discordDelay{width:100%;accent-color:var(--lime)}
 #discordControl .discordSteps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 #discordControl .discordSteps button{font-size:14px;padding:6px 2px;white-space:normal}
 #discordControl #discordEffective{font-size:14px;color:var(--lime)}
 #discordControl button{min-height:44px;width:100%}
 #discordControl #discordApply{background:var(--lime);color:#10150a}
 #discordControl button:disabled{opacity:.48}
 #discordControl button[hidden],#discordNotice:empty{display:none}
 #discordStatus,#discordNotice,#discordHelp{font-size:14px;line-height:1.42;overflow-wrap:anywhere}
 #discordNotice{color:var(--lime)}`;
 document.head.append(style);
 const words=()=>({
  off:text('Телефон','Телефон'),waiting:text('Жду канал','Чекаю на канал'),
  connecting:text('Подключение…','Підключення…'),live:text('В эфире','В ефірі'),
  error:text('Нет связи','Немає зв’язку'),offline:text('Бот не в сети','Бот не в мережі'),
  unknown:text('Проверка…','Перевірка…'),
  failed:text('Связь с минисервером потеряна. Проверь подключение.','Зв’язок із мінісервером втрачено. Перевір підключення.'),
  refused:text('Сервер не подтвердил команду. Проверь состояние и повтори.','Сервер не підтвердив команду. Перевір стан і повтори.'),
  moving:text('Применить настройки можно на паузе или после финиша.','Застосувати налаштування можна на паузі або після фінішу.'),
  applied:text('Настройки переданы минисерверу.','Налаштування передано мінісерверу.'),
  test:text('Проверка запрошена. Во время движения приоритет у подсказок.','Перевірку запитано. Під час руху пріоритет мають підказки.'),
  stopped:text('Discord выключен. Для звука на телефоне нажми «Включить голос».',
    'Discord вимкнено. Для звуку на телефоні натисни «Увімкнути голос».')
 });
 let state=null,editing=false,busy=false,loadingState=false,failed=false,notice='',serial=0;
 let pendingVoice='',names={},ukVoices=[],enVoices=[];
 let tuning={},debounce=0,sendingCoach;
 const switching=()=>!!(state?.enabled&&state.settings?.engineerVoice&&state.voice&&state.voice!==state.settings.engineerVoice);
 const labelFor=id=>id&&[voiceName(names[id]||id),enVoices.includes(id)?'EN':ukVoices.includes(id)?'UK':'RU'].join(' · ');
 const active=()=>!!state?.enabled;
 const coach=()=>active()&&state.settings?.coach==='1';
 function roleRoute(){
  const route=active()?text('Discord · Роли переключаются сразу. Голоса меняются на паузе или на финише.',
   'Discord · Ролі перемикаються відразу. Голоси змінюються на паузі або на фініші.'):
   text('Телефон · У команд торможения и газа высший приоритет.',
    'Телефон · Команди гальмування та газу мають найвищий пріоритет.');
  if(q('roleRoute').textContent!==route)q('roleRoute').textContent=route;
 }
 function showRoles(){
  const values={...state?.settings,...tuning};
  for(const el of mix.querySelectorAll('input')){
   if(!active())delete draftMix[el.id];
   if(!(el.id in draftMix))setMix(el,active()?values[el.id]:localMix[el.id]);
  }
  mixHelp();
  for(const id of roleKeys){
   const fallback=id.endsWith('Voice')?'inherit':'on';
   const remote=id==='coachRole'?(values.coach==='1'?'on':'off'):values[id]||fallback;
   setRole(id,active()?remote:localRoles[id]);
  }
  const voice=active()?pendingVoice||values.engineerVoice:localRoles.engineerVoice;
  if(voice&&voice!==q('engineerVoice').value)window.homecatShowEngineerVoice?.(voice);
  if(active())coachChoice.checked=q('coachRole').checked;
 }
 for(const id of roleKeys)q(id).onchange=()=>{
  const value=roleValue(id);
  if(!active()){
   if(id==='coachRole'){coachChoice.checked=q(id).checked;editing=true}
   return window.homecatRoleChange(id,value);
  }
  if(id==='coachRole')coachChoice.checked=q(id).checked;
  adjust(id==='coachRole'?{coach:q(id).checked?'1':'0'}:{[id]:value});
 };
 function render(){
  const w=words(),on=active();
  roleRoute();
  const key=failed?'error':!state?'unknown':!on?'off':!state.online?'offline':state.status==='off'?'connecting':state.status;
  box.dataset.state=key==='offline'?'error':key;
  q('discordBadge').textContent=w[key]||w.error;
  const voice=state?.voice||state?.settings?.engineerVoice;
  const label=labelFor(voice);
  const current=on?[label,coach()?text('с тренером','з тренером'):text('без тренера','без тренера')].filter(Boolean).join(' · '):'';
  const info=failed?w.failed:key==='live'?text('Минисервер передаёт звук. Телефон можно заблокировать.','Мінісервер передає звук. Телефон можна заблокувати.'):
   key==='error'||key==='offline'?text('Передача недоступна. Проверь бота и голосовой канал.','Передача недоступна. Перевір бота та голосовий канал.'):
   text('На PS5 войди в голосовой канал «Гоночный инженер» на сервере Homecat 80.',
     'На PS5 увійди в голосовий канал «Гоночный инженер» на сервері Homecat 80.');
  const pending=switching()?text('На паузе или финише голос сменится на ','На паузі або фініші голос зміниться на ')+labelFor(state.settings.engineerVoice)+'.':'';
  q('voiceHelp').hidden=on;
  voiceNote.hidden=!on;
  const message=notice==='refused'?w.refused:failed?w.failed:pending||['Discord',w[key],label].filter(Boolean).join(' · ');
  if(voiceNote.textContent!==message)voiceNote.textContent=message;
  const status=[current,pending||info].filter(Boolean).join('. ');
  if(q('discordStatus').textContent!==status)q('discordStatus').textContent=status;
  q('discordCoachLabel').textContent=text('Тренер в Discord','Тренер у Discord');
  q('discordDelayLabel').textContent=text('Базовая задержка','Базова затримка');
  q('discordSyncLabel').textContent=text('Автокоррекция задержки','Автокорекція затримки');
  earlier.textContent=text('Раньше +30 мс','Раніше +30 мс');
  later.textContent=text('Позже −30 мс','Пізніше −30 мс');
  const applied=on&&key==='live'&&Number.isInteger(state.actualDelay);
  const actual=applied?text('Применено ','Застосовано ')+state.actualDelay+text(' мс',' мс'):
    on?text('Жду подтверждения от минисервера','Чекаю підтвердження від мінісервера'):'';
  if(effective.textContent!==actual)effective.textContent=actual;
  effective.hidden=!on;
  recording.disabled=busy||!state;
  if(!busy)recording.checked=state?.recordAudio===true;
  q('recordLabel').textContent=text('Записывать радио в MP3','Записувати радіо в MP3');
  q('recordHelp').textContent=text('Только голоса помощника в Discord. Скачивание и удаление в истории заезда. Около 43 МБ в час.',
   'Лише голоси помічника в Discord. Завантаження й видалення в історії заїзду. Близько 43 МБ на годину.');
  q('discordHelp').textContent=text('Команды запаздывают? Нажми «Раньше». Если спешат — «Позже». Начни со 180 мс. Автокоррекция учитывает изменения задержки связи относительно базы. В Discord обе настройки действуют без перезапуска. Голос сменится в паузе или на финише. Для остальных настроек нажми «Применить настройки».',
    'Команди запізнюються? Натисни «Раніше». Якщо поспішають — «Пізніше». Почни зі 180 мс. Автокорекція враховує зміни затримки зв’язку відносно бази. У Discord обидва параметри діють без перезапуску. Голос зміниться на паузі або фініші. Для решти налаштувань натисни «Застосувати налаштування».');
  apply.textContent=on?text('Применить настройки','Застосувати налаштування'):text('Включить Discord','Увімкнути Discord');
  stop.textContent=text('Отключить Discord · На телефон','Вимкнути Discord · На телефон');
  testButton.textContent=text('Проверить голос в Discord','Перевірити голос у Discord');
  stop.hidden=testButton.hidden=!on;
  stop.disabled=coachChoice.disabled=busy;
  auto.disabled=delay.disabled=!state||(!on&&busy);
  earlier.disabled=delay.disabled||+delay.value>=450;
  later.disabled=delay.disabled||+delay.value<=0;
  apply.disabled=busy||!state;
  testButton.disabled=busy||failed||switching()||!state?.online||key!=='live';
  q('discordMs').value=delay.value+text(' мс',' мс');
  if(note.textContent!==(w[notice]||''))note.textContent=w[notice]||'';
  note.dataset.error=['refused','moving'].includes(notice)?'yes':'no';
 }
 const cockpitKey='hc80.cockpit.v1.training';
 let baseline=null,phoneSettings=null;
 function formSettings(){
  let store;
  try{store=localStorage}catch{}
  return collect(q,coachChoice.checked,store,!!raceView.q('heatVoice')?.checked);
 }
 function populate(settings){
  // Show the saved values without firing change handlers or persisting defaults on the phone.
  const profile=JSON.parse(settings[cockpitKey]||'{}');
  const fields={volume:settings.volume,rate:settings.rate,important:settings.important,
   trimBrake:settings.trimBrake,trimGas:settings.trimGas,autoReaction:settings.autoReaction,ghostVoice:settings.ghostVoice,
   coachProgress:settings.coachProgress,radioEffect:settings['hc80.radioEffect'],
   radioBeep:settings['hc80.radioBeep'],cornerEnabled:settings['hc80.corners.v1'],
   cornerInput:settings['hc80.corners.v1.input'],heatVoice:settings['hc80.heatVoice.v1'],
   serviceVoice:profile.serviceVoice,frequency29:profile.frequency,detail29:profile.detail};
  for(const [id,value] of Object.entries(fields)){
   const el=id==='heatVoice'?raceView.q(id):q(id);
   if(!el||value==null)continue;
   if(el.type==='checkbox')el.checked=[true,'on','true'].includes(value);
   else el.value=String(value);
  }
  q('radioBeep').disabled=!q('radioEffect').checked;
  for(const key of ['Brake','Gas']){
   const v=q('trim'+key).value;
   q('ms'+key).textContent=(+v>0?'+':'')+v+text(' мс',' мс');
  }
  showLevels();
 }
 function edited(form){
  if(!active()||!baseline)return form;
  // Preserve untouched fields, including tyre calibrations absent on a second device.
  const remote=state.settings||{},out={...remote};
  for(const [key,value] of Object.entries(form)){
   if(key===cockpitKey)continue;
   if(value!==baseline[key]||(!(key in remote)&&!boundsKey.test(key)))out[key]=value;
  }
  const profile=JSON.parse(form[cockpitKey]),old=JSON.parse(baseline[cockpitKey]);
  for(const [key,value] of Object.entries(JSON.parse(remote[cockpitKey]||'{}'))){
   if(profile[key]===old[key])profile[key]=value;
  }
  out[cockpitKey]=JSON.stringify(profile);
  return out;
 }
 function accept(data){
  if(typeof data?.enabled!=='boolean'||!Number.isInteger(data.delay)||data.delay<0||data.delay>450||
     !['off','waiting','connecting','live','error'].includes(data.status))throw Error('response');
  const changed=!state||active()!==data.enabled||state.status!==data.status||
    state.online!==data.online||state.settings?.coach!==data.settings?.coach;
  if(state&&state.revision!==data.revision)notice='';
  const wasActive=active();
  if(!wasActive&&data.enabled){
   for(const id of roleKeys)localRoles[id]=roleValue(id);
   localRoles.engineerVoice=q('engineerVoice').value;
  }
  state=data;failed=false;
  if(!window.apexAndroid)globalThis.RaceDirector?.route(data.enabled?
   {remote:true,live:data.status==='live',delay:data.actualDelay}:null,performance.now());
  if(!editing)coachChoice.checked=data.settings?.coach!=='0';
  if(active()||!editing){
   if(!('delay' in tuning))delay.value=String(data.delay);
   if(!('syncDelay' in tuning))auto.checked=data.settings?.syncDelay!=='off';
  }
  if(active()){
   if(trainer||loading)disableCoach();
   // A role audition is intentionally local even when the race audio is remote.
   if(enabled||(testing&&!current?.previewRole))setVoice(false,false);
  }
  if(active()||wasActive)showRoles();
  if(active()&&!wasActive){
   phoneSettings=formSettings();
   populate(data.settings||{});
   baseline=formSettings();
  }else if(!active()&&wasActive){
   if(phoneSettings)populate(phoneSettings);
   baseline=phoneSettings=null;
  }
  if(changed)window.dispatchEvent(new CustomEvent('discord-state',{detail:{enabled:active(),coach:coach(),status:state.status}}));
 }
 async function request(body,ok){
  if(busy||(!body&&(loadingState||document.hidden||q('live').hidden)))return;
  const ticket=++serial,controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  if(body){busy=true;sendingCoach=body.coach??body.settings?.coach;notice='';render()}else loadingState=true;
  try{
   const response=await fetch('/api/v1/discord',{cache:'no-store',signal:controller.signal,
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
   if(response.status===409&&body?.settings)throw Error('moving');
   if(!response.ok)throw Error('response');
   const data=await response.json();
   if(ticket!==serial)return;
   if(body&&'enabled' in body)editing=false;
   if(body?.settings)for(const key of Object.keys(draftMix)){
    if(data.settings?.[key]===draftMix[key])delete draftMix[key];
   }
   accept(data);
   if(body?.settings)baseline=formSettings();
   if(body)notice=ok;
  }catch(error){
   if(ticket!==serial)return;
   if(body)notice=error.message==='moving'?'moving':'refused';
   if(body&&active()){
    showRoles();
    // A rejected hot adjustment must not leave a fictitious base on the slider.
    if('delay' in body&&!body.settings&&!('delay' in tuning))delay.value=String(state.delay);
    if('syncDelay' in body&&!('syncDelay' in tuning))auto.checked=state.settings?.syncDelay!=='off';
   }
   failed=!body||!['response','moving'].includes(error.message);
  }finally{
   clearTimeout(timer);
   if(body){busy=false;sendingCoach=undefined}else loadingState=false;
   if(ticket===serial)render();
   if(!busy&&pendingVoice&&state){
    const voice=pendingVoice;pendingVoice='';
    selectVoice(voice);
   }
   flushTiming();
  }
 }
 function open(){
  if(!q('raceSettings').open)openPanel('audioPage');
  else section('audioPage');
  box.open=true;
  q('panelBody').scrollTop=0;
  request();
 }
 function test(){
  if(!active()||state.status!=='live'||!state.online||failed||switching())return open();
  return request({test:true},'test');
 }
 function toggleCoach(){
  if(!active())return;
  // Use the last intended value even while another command is travelling.
  // A hot toggle must never overwrite other settings with an old snapshot.
  const intended=tuning.coach??sendingCoach??state.settings?.coach;
  adjust({coach:intended==='1'?'0':'1'});
 }
 function selectVoice(voice){
  if(busy||!state){pendingVoice=voice;return}
  if(active()&&state.settings?.engineerVoice!==voice)return request({engineerVoice:voice},'applied');
 }
 function voiceNames(all,uk,en=[]){names=all;ukVoices=uk;enVoices=en;render()}
 window.discordRemote={active,coach,open,test,toggleCoach,selectVoice,voiceNames,
  voiceAdjust(delta){
   if(!active()||!Object.keys(delta).every(key=>['coach','spotterRole','engineerRole'].includes(key)))return false;
   adjust(delta);return true;
  }};
 apply.onclick=()=>{
  const settings=edited(formSettings());
  request({enabled:true,delay:+delay.value,settings},'applied');
 };
 stop.onclick=()=>request({enabled:false},'stopped');
 testButton.onclick=test;
 function flushTiming(){
  if(busy||debounce||!Object.keys(tuning).length)return;
  const body=tuning;tuning={};
  if(active())request(body,'applied');
 }
 function adjust(delta,wait=0){
  notice='';
  if(!active()){editing=true;render();return}
  Object.assign(tuning,delta);
  clearTimeout(debounce);
  debounce=wait?setTimeout(()=>{debounce=0;flushTiming()},wait):0;
  render();flushTiming();
 }
 function step(ms){
  delay.value=String(Math.min(450,Math.max(0,+delay.value+ms)));
  adjust({delay:+delay.value});
 }
 earlier.onclick=()=>step(30);
 later.onclick=()=>step(-30);
 delay.oninput=()=>adjust({delay:+delay.value},180);
 delay.onchange=()=>{
  if('delay' in tuning||!busy&&+delay.value!==state?.delay)adjust({delay:+delay.value});
 };
 auto.onchange=()=>adjust({syncDelay:auto.checked?'on':'off'});
 coachChoice.onchange=()=>{
  if(active())adjust({coach:coachChoice.checked?'1':'0'});
  else{editing=true;notice='';render()}
 };
 box.ontoggle=()=>{if(box.open)request()};
 new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 const dialog=q('raceSettings');
 new MutationObserver(()=>{
  if(dialog.open)q('audioPage').prepend(box);else q('config').querySelector('summary').after(box);
 }).observe(dialog,{attributes:true,attributeFilter:['open']});
 new MutationObserver(()=>request()).observe(q('live'),{attributes:true,attributeFilter:['hidden']});
 for(const type of ['pageshow','online'])window.addEventListener(type,()=>request());
 document.addEventListener('visibilitychange',()=>request());
 setInterval(()=>request(),4000);
 setInterval(()=>{if(box.open&&active()&&state.status==='live')request()},1000);
 box.hidden=false;
 render();request();
})();

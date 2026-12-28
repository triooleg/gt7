'use strict';
(()=>{
 const boundsKey=/^hc80\.tyre\.v1(?:\.(?:front|rear)\.[a-zA-Z0-9_-]{1,16})?$/;
 // Snapshot the visible controls, including unsaved values when storage is blocked.
 // Never export aliases, session identifiers, camera profiles or pairing data.
 function collect(q,coach,store,heat){
  const value=id=>q(id).value,flag=id=>q(id).checked?'on':'off';
  const settings={coach:coach?'1':'0',engineerVoice:value('engineerVoice'),
   volume:value('volume'),rate:value('rate'),important:String(q('important').checked),
   coachProgress:flag('coachProgress'),autoReaction:flag('autoReaction'),syncDelay:flag('discordSyncDelay'),
   trimBrake:value('trimBrake'),trimGas:value('trimGas'),
   'hc80.radioEffect':flag('radioEffect'),'hc80.radioBeep':flag('radioBeep'),
   'hc80.corners.v1':flag('cornerEnabled'),'hc80.corners.v1.input':value('cornerInput'),
   'hc80.heatVoice.v1':String(heat),'hc80.cockpit.v1.active':'training',
   'hc80.cockpit.v1.training':JSON.stringify({serviceVoice:q('serviceVoice').checked,
    frequency:+value('frequency29'),detail:value('detail29'),volume:+value('volume'),
    important:q('important').checked})};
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
 if(window.homecatRelay)return;
 const q=id=>document.getElementById(id);
 const box=q('discordControl'),apply=q('discordApply'),stop=q('discordStop'),testButton=q('discordTest');
 const coachChoice=q('discordCoach'),delay=q('discordDelay'),note=q('discordNotice');
 delay.insertAdjacentHTML('afterend',`
  <div class="discordSteps">
   <button type="button" id="discordEarlier"></button>
   <button type="button" id="discordLater"></button>
  </div>
  <label><input type="checkbox" id="discordSyncDelay" checked><span id="discordSyncLabel"></span></label>
  <p id="discordEffective" role="status"></p>`);
 const earlier=q('discordEarlier'),later=q('discordLater'),auto=q('discordSyncDelay'),effective=q('discordEffective');
 const voiceNote=document.createElement('p');
 voiceNote.setAttribute('role','status');
 voiceNote.setAttribute('translate','no');
 voiceNote.hidden=true;
 q('voiceHelp').after(voiceNote);
 const style=document.createElement('style');
 style.textContent=`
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
 const text=(ru,uk)=>document.documentElement.lang==='uk'?uk:ru;
 const words=()=>({
  off:text('Телефон','Телефон'),waiting:text('Жду канал','Чекаю на канал'),
  connecting:text('Подключение…','Підключення…'),live:text('В эфире','В ефірі'),
  error:text('Нет связи','Немає зв’язку'),offline:text('Бот не в сети','Бот не в мережі'),
  unknown:text('Проверка…','Перевірка…'),
  failed:text('Связь с минисервером потеряна. Проверь подключение.','Зв’язок із мінісервером втрачено. Перевір підключення.'),
  refused:text('Сервер не подтвердил команду. Проверь состояние и повтори.','Сервер не підтвердив команду. Перевір стан і повтори.'),
  applied:text('Настройки переданы минисерверу.','Налаштування передано мінісерверу.'),
  test:text('Проверка запрошена. Во время движения приоритет у подсказок.','Перевірку запитано. Під час руху пріоритет мають підказки.'),
  stopped:text('Discord выключен. Для звука на телефоне нажми «Включить голос».',
    'Discord вимкнено. Для звуку на телефоні натисни «Увімкнути голос».')
 });
 let state=null,editing=false,busy=false,loadingState=false,failed=false,notice='',serial=0;
 let pendingVoice='',names={},ukVoices=[];
 let tuning={},debounce=0;
 const switching=()=>!!(state?.enabled&&state.settings?.engineerVoice&&state.voice&&state.voice!==state.settings.engineerVoice);
 const labelFor=id=>id&&[names[id]||id,ukVoices.includes(id)?'UK':'RU'].join(' · ');
 const active=()=>!!state?.enabled;
 const coach=()=>active()&&state.settings?.coach==='1';
 function render(){
  const w=words(),on=active();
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
  const actual=applied?text('Применено ','Застосовано ')+state.actualDelay+' мс':
    on?text('Жду подтверждения от минисервера','Чекаю підтвердження від мінісервера'):'';
  if(effective.textContent!==actual)effective.textContent=actual;
  effective.hidden=!on;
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
  q('discordMs').value=delay.value+' мс';
  if(note.textContent!==(w[notice]||''))note.textContent=w[notice]||'';
  note.dataset.error=notice==='refused'?'yes':'no';
 }
 function accept(data){
  if(typeof data?.enabled!=='boolean'||!Number.isInteger(data.delay)||data.delay<0||data.delay>450||
     !['off','waiting','connecting','live','error'].includes(data.status))throw Error('response');
  const changed=!state||active()!==data.enabled||state.status!==data.status||
    state.online!==data.online||state.settings?.coach!==data.settings?.coach;
  if(state&&state.revision!==data.revision)notice='';
  state=data;failed=false;
  if(!editing)coachChoice.checked=data.settings?.coach!=='0';
  if(active()||!editing){
   if(!('delay' in tuning))delay.value=String(data.delay);
   if(!('syncDelay' in tuning))auto.checked=data.settings?.syncDelay!=='off';
  }
  if(active()){
   if(trainer||loading)disableCoach();
   if(enabled||testing)setVoice(false,false);
  }
  if(changed)window.dispatchEvent(new CustomEvent('discord-state',{detail:{enabled:active(),coach:coach(),status:state.status}}));
 }
 async function request(body,ok){
  if(busy||(!body&&(loadingState||document.hidden||q('live').hidden)))return;
  const ticket=++serial,controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  if(body){busy=true;notice='';render()}else loadingState=true;
  try{
   const response=await fetch('/api/v1/discord',{cache:'no-store',signal:controller.signal,
    ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
   if(!response.ok)throw Error('response');
   const data=await response.json();
   if(ticket!==serial)return;
   if(body&&'enabled' in body)editing=false;
   accept(data);
   if(body)notice=ok;
  }catch(error){
   if(ticket!==serial)return;
   if(body)notice='refused';
   failed=!body||error.message!=='response';
  }finally{
   clearTimeout(timer);
   if(body)busy=false;else loadingState=false;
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
  if(!active()||busy)return;
  return request({enabled:true,delay:state.delay,settings:{...state.settings,coach:coach()?'0':'1'}},'applied');
 }
 function selectVoice(voice){
  if(busy||!state){pendingVoice=voice;return}
  if(active()&&state.settings?.engineerVoice!==voice)return request({engineerVoice:voice},'applied');
 }
 function voiceNames(all,uk){names=all;ukVoices=uk;render()}
 window.discordRemote={active,coach,open,test,toggleCoach,selectVoice,voiceNames};
 apply.onclick=()=>{
  let store;
  try{store=localStorage}catch{}
  const settings=collect(q,coachChoice.checked,store,!!raceView.q('heatVoice')?.checked);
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
 coachChoice.onchange=()=>{editing=true;notice='';render()};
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

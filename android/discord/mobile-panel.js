'use strict';
// Runs only inside the Android server's loopback panel. Desktop Discord still owns
// its own runner. Android taps this page's existing coach/engineer/spotter mix.
(()=>{
 if(location.hostname!=='127.0.0.1'||window.homecatRelay)return;
 const q=id=>document.getElementById(id);
 const box=q('discordControl'),record=q('recordAudio');
 if(!box||!record||q('mobileConnect'))return;
 const original=box.querySelector('.discordGrid');
 original.style.display='none';
 q('discordBadge').style.display='none';
 const badge=document.createElement('span');
 badge.style.cssText='font-size:13px;color:var(--lime)';
 box.querySelector('summary').append(badge);
 const grid=document.createElement('div');
 grid.className='discordGrid';
 grid.innerHTML=`
 <p id="mobileStatus" role="status"></p>
 <button type="button" id="mobileConnect"></button>
 <button type="button" id="mobileTest" hidden></button>
 <label for="mobileLead"><span id="mobileLeadTitle"></span><output id="mobileMs" for="mobileLead"></output></label>
 <input type="range" min="0" max="450" step="10" id="mobileLead" style="width:100%;accent-color:var(--lime)">
 <div class="discordSteps">
   <button type="button" id="mobileEarlier"></button><button type="button" id="mobileLater"></button>
 </div>
 <label><input type="checkbox" id="mobileAuto"><span id="mobileAutoLabel"></span></label>
 <p id="mobileEffective" style="color:var(--lime)"></p>
 <p id="mobileHelp"></p>
 <p id="mobileRecording"></p>`;
 box.append(grid);
 // The default checkbox retains its original POST, confirmation and persistence.
 q('mobileRecording').before(record.closest('label'));
 record.setAttribute('aria-describedby','mobileRecording');
 const button=q('mobileConnect'),test=q('mobileTest'),lead=q('mobileLead'),auto=q('mobileAuto');
 const earlier=q('mobileEarlier'),later=q('mobileLater');
 const get=key=>{try{return localStorage.getItem('android.discord.'+key)}catch{return null}};
 const save=(key,value)=>{try{localStorage.setItem('android.discord.'+key,String(value))}catch{}};
 const initial=get('lead');
 lead.value=initial!==null&&Number.isFinite(+initial)?initial:'180';
 auto.checked=get('auto')!=='off';
 let adjust=RadioRoad.sync(+lead.value);
 let socket=null,stage='off',attempt=0,deadline=0,tap=null,source=null,muted=false,enabledAt=0;
 const prepared=new WeakMap();
 window.mobileDelay=0;
 const tr=(uk,en,ru)=>document.documentElement.lang==='en'?en:document.documentElement.lang==='ru'?ru:uk;
 function timing(lag){
  window.mobileDelay=muted?adjust(+lead.value,auto.checked,lag):0;
  const unit=tr(' мс',' ms',' мс');
  q('mobileMs').textContent=lead.value+unit;
  earlier.disabled=+lead.value>=450;later.disabled=+lead.value<=0;
  q('mobileEffective').textContent=muted?tr('Випередження Discord: ','Discord lead: ','Опережение Discord: ')+window.mobileDelay+unit:'';
  q('mobileEffective').hidden=!muted;
 }
 function render(){
  const labels={
   off:tr('Телефон','Phone','Телефон'),
   connecting:tr('Підключення…','Connecting…','Подключение…'),
   waiting:tr('Очікування каналу','Waiting for channel','Ожидание канала'),
   live:tr('В ефірі','Live','В эфире'),
   error:tr('Немає зв’язку','Disconnected','Нет связи'),
   configuration:tr('Потрібне налаштування','Setup required','Нужна настройка'),
   audio:tr('Аудіо недоступне','Audio unavailable','Звук недоступен')
  };
  badge.textContent=' · '+labels[stage];
  button.textContent=socket||stage==='connecting'?tr('На телефон','Use phone','На телефон'):tr('Увімкнути Discord','Enable Discord','Включить Discord');
  button.style.background=socket||stage==='connecting'?'':'var(--lime)';
  button.style.color=socket||stage==='connecting'?'':'#10150a';
  const active=stage==='live';
  test.hidden=!active;
  test.textContent=tr('Перевірити голос до старту','Test voice before driving','Проверить голос до старта');
  const setup=tr('На головному екрані відкрий «Discord · PS5» і налаштуй бота. На PS5 увійди у вибраний голосовий канал.',
   'Set up your bot under Discord · PS5 on the main screen. Join the selected voice channel on PS5.',
   'Настрой бота в разделе «Discord · PS5» главного экрана. На PS5 подключись к выбранному голосовому каналу.');
  q('mobileStatus').textContent=active?tr('Голос передається в Discord. Залиш пульт відкритим і екран увімкненим.',
   'Audio is routed to Discord. Keep this panel open and the screen on.',
   'Звук направлен в Discord. Оставь пульт открытым и экран включённым.'):
   stage==='audio'?tr('Перевір дозвіл на звук і онови Android System WebView.','Check audio access and update Android System WebView.','Проверь доступ к звуку и обнови Android System WebView.'):
   stage==='waiting'?tr('Увійди в голосовий канал на PS5. Поки що звук на телефоні.',
    'Join the voice channel on PS5. Audio is still on your phone.',
    'Войди в голосовой канал на PS5. Пока звук на телефоне.'):setup;
  q('mobileLeadTitle').textContent=tr('Базова затримка','Base delay','Базовая задержка');
  earlier.textContent=tr('Раніше +30 мс','Earlier +30 ms','Раньше +30 мс');
  later.textContent=tr('Пізніше −30 мс','Later −30 ms','Позже −30 мс');
  q('mobileAutoLabel').textContent=tr('Автокорекція затримки','Auto-adjust delay','Автокоррекция задержки');
  q('mobileHelp').textContent=tr('Вимкнення екрана перериває Discord. Якщо зв’язок зникає, підказки повертаються на телефон.',
   'Screen lock stops Discord. If the connection drops, cues return to your phone.',
   'Блокировка экрана прерывает Discord. При потере связи подсказки возвращаются на телефон.');
  q('mobileRecording').textContent=tr('Запис голосів під час заїзду з відкритим пультом. MP3 можна завантажити або видалити в історії кіл.',
   'Records the voice mix during a run with this panel open. Download or delete the MP3 in lap history.',
   'Запись голосов во время заезда с открытым пультом. MP3 можно скачать или удалить в истории кругов.');
  if(q('roleRoute'))q('roleRoute').hidden=active;
  timing(null);
 }
 function edit(){
  save('lead',lead.value);save('auto',auto.checked?'on':'off');
  adjust=RadioRoad.sync(+lead.value);timing(null);
 }
 earlier.onclick=()=>{lead.value=String(+lead.value+30);edit()};
 later.onclick=()=>{lead.value=String(+lead.value-30);edit()};
 lead.oninput=auto.onchange=edit;
 function local(){
  if(!muted)return;
  muted=false;window.mobileDelay=0;
  try{source.connect(source.context.destination)}catch{}
  try{source.disconnect(tap)}catch{}
  tap.disconnect();
 }
 function stop(reason='off'){
  attempt++;
  const old=socket;socket=null;
  clearTimeout(deadline);
  if(old?.readyState===1)try{old.send('{"flush":true}')}catch{}
  old?.close();
  local();
  if(tap){tap.port.onmessage=null;tap.port.close();tap.disconnect()}
  tap=source=null;stage=reason;render();
 }
 function watchdog(ms){
  clearTimeout(deadline);
  deadline=setTimeout(()=>stop('error'),ms);
 }
 function route(message){
  if(!['live','off','connecting','waiting','error'].includes(message.status))return stop('error');
  if(message.reason==='configuration')return stop('configuration');
  if(message.status==='off')return stop();
  if(message.status==='live'&&!muted){
   if(ctx!==source.context||ctx.state!=='running')return stop('audio');
   // Only detach the audible destination. The separate MP3 worklet stays wired.
   source.connect(tap);
   tap.connect(ctx.destination);
   source.disconnect(ctx.destination);
   muted=true;enabledAt=ctx.currentTime;
   adjust=RadioRoad.sync(+lead.value);
  }else if(message.status!=='live')local();
  const previous=stage;stage=message.status;
  if(previous!==stage)render();
  timing(message.lagMs);
  watchdog(stage==='connecting'?30000:4500);
 }
 async function prepare(context){
  if(!prepared.has(context)){
   if(!window.mobileTapSource||!context.audioWorklet||context.sampleRate!==48000)throw Error('worklet');
   const url=URL.createObjectURL(new Blob([window.mobileTapSource],{type:'text/javascript'}));
   const promise=context.audioWorklet.addModule(url).catch(e=>{prepared.delete(context);throw e})
    .finally(()=>URL.revokeObjectURL(url));
   prepared.set(context,promise);
  }
  return prepared.get(context);
 }
 async function start(){
  const current=++attempt;
  stage='connecting';render();
  try{
   if(!enabled)setVoice(true,false);
   await resumeAudio(true);
   const context=ctx;
   await prepare(context);
   if(current!==attempt)return;
   if(context!==ctx||context.state!=='running')throw Error('audio');
   source=volume;
   tap=new AudioWorkletNode(ctx,'radio-tap',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
   tap.onprocessorerror=()=>{if(current===attempt)stop('audio')};
   const ws=socket=new WebSocket('ws://'+location.host+'/api/v1/mobile-relay');
   watchdog(30000);
   ws.onmessage=e=>{
    if(socket!==ws)return;
    try{route(JSON.parse(e.data))}catch{stop('error')}
   };
   ws.onclose=ws.onerror=()=>{if(socket===ws)stop('error')};
   tap.port.onmessage=({data})=>{
    if(socket!==ws||ws.readyState!==1||!muted||stage!=='live'||ws.bufferedAmount>0)return;
    if(!data.pcm||data.pcm.byteLength!==1920||data.time<enabledAt||context.currentTime-data.time>.08)return;
    try{ws.send(data.pcm)}catch{stop('error')}
   };
  }catch{if(current===attempt)stop('audio')}
 }
 button.onclick=()=>socket||stage==='connecting'?stop():start();
 test.onclick=()=>{
  if(!muted||state==='running'&&radioFrame?.speed>5||priority||trainer?.quiet)return;
  if(!enabled)setVoice(true,false);
  check();
 };
 const suspend=()=>{if(socket||stage==='connecting')stop()};
 window.addEventListener('pagehide',suspend);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend()});
 document.addEventListener('freeze',suspend);
 window.mobileStopDiscord=suspend;
 window.mobileFlush=()=>{
  if(muted&&socket?.readyState===1)try{socket.send('{"flush":true}')}catch{}
 };
 new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 render();
})();

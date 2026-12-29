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
 <button type="button" id="mobileLockTest" hidden></button>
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
 let sent=0,voiced=0,testAt=0,retryAt=0,failures=0,requested=false;
 let upstream=[0,0,0,0,0,0],backpressure=0,late=0;
 const lockTest=q('mobileLockTest');
 const prepared=new WeakMap();
 window.mobileDelay=0;
 const tr=(uk,en,ru)=>document.documentElement.lang==='en'?en:document.documentElement.lang==='ru'?ru:uk;
 function timing(lag){
  window.mobileDelay=muted?adjust(+lead.value,auto.checked,lag)+20:0;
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
  button.textContent=requested?tr('На телефон','Use phone','На телефон'):tr('Увімкнути Discord','Enable Discord','Включить Discord');
  button.style.background=requested?'':'var(--lime)';
  button.style.color=requested?'':'#10150a';
  const active=stage==='live';
  test.hidden=!active;
  lockTest.hidden=!active||!backgroundVoice.checked;
  lockTest.textContent=testAt?tr('Скасувати перевірку','Cancel test','Отменить проверку'):
   tr('Перевірити через 12 с · заблокуй екран','Test in 12 s · lock the screen','Проверить через 12 с · заблокируй экран');
  test.textContent=tr('Перевірити голос до старту','Test voice before driving','Проверить голос до старта');
  const setup=tr('На головному екрані відкрий «Discord · PS5» і налаштуй бота. На PS5 увійди у вибраний голосовий канал.',
   'Set up your bot under Discord · PS5 on the main screen. Join the selected voice channel on PS5.',
   'Настрой бота в разделе «Discord · PS5» главного экрана. На PS5 подключись к выбранному голосовому каналу.');
  q('mobileStatus').textContent=active?tr('Голос передається в Discord.','Audio is routed to Discord.','Звук передаётся в Discord.'):
   stage==='audio'?tr('Перевір дозвіл на звук і онови Android System WebView.','Check audio access and update Android System WebView.','Проверь доступ к звуку и обнови Android System WebView.'):
   stage==='waiting'?tr('Увійди в голосовий канал на PS5. Поки що звук на телефоні.',
    'Join the voice channel on PS5. Audio is still on your phone.',
    'Войди в голосовой канал на PS5. Пока звук на телефоне.'):setup;
  q('mobileLeadTitle').textContent=tr('Базова затримка','Base delay','Базовая задержка');
  earlier.textContent=tr('Раніше +30 мс','Earlier +30 ms','Раньше +30 мс');
  later.textContent=tr('Пізніше −30 мс','Later −30 ms','Позже −30 мс');
  q('mobileAutoLabel').textContent=tr('Автокорекція затримки','Auto-adjust delay','Автокоррекция задержки');
  q('mobileHelp').textContent=backgroundVoice.checked?tr('Можна згорнути застосунок або заблокувати екран. Не зупиняй сервер.',
   'You can switch apps or lock the screen. Keep the server running.',
   'Можно свернуть приложение или заблокировать экран. Не останавливай сервер.'):
   tr('Увімкни фоновий звук перед блокуванням.','Enable background audio before locking.','Перед блокировкой включи фоновый звук.');
  q('mobileRecording').textContent=tr('Завантаж або видали MP3 в історії кіл.',
   'Download or delete the MP3 in lap history.','Скачать или удалить MP3 можно в истории кругов.');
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
  testAt=retryAt=0;
  if(reason==='error'&&requested&&enabled&&failures<5){
   retryAt=performance.now()+Math.min(30000,2000*2**failures++);
  }else requested=false;
  const old=socket;socket=null;
  clearTimeout(deadline);
  if(old?.readyState===1)try{old.send('{"flush":true}')}catch{}
  old?.close();
  local();
  if(tap){tap.port.onmessage=null;tap.port.close();tap.disconnect()}
  globalThis.RaceDirector?.route(null,performance.now());
  tap=source=null;stage=reason;render();
 }
 function watchdog(ms){
  clearTimeout(deadline);
  deadline=setTimeout(()=>stop('error'),ms);
 }
 function route(message){
  if(!['live','off','connecting','waiting','error'].includes(message.status))return stop('error');
  if(Array.isArray(message.stats)&&message.stats.length===6&&message.stats.every(Number.isSafeInteger))upstream=message.stats;
  if(message.reason==='configuration')return stop('configuration');
  if(message.status==='off')return stop();
  if(message.status==='live'&&!muted){
   if(ctx!==source.context||ctx.state!=='running')return stop('audio');
   // Only detach the audible destination. The separate MP3 worklet stays wired.
   source.connect(tap);
   tap.connect(ctx.destination);
   source.disconnect(ctx.destination);
   failures=0;muted=true;enabledAt=ctx.currentTime;
   socket.enable?.(enabledAt);
   adjust=RadioRoad.sync(+lead.value);
  }else if(message.status!=='live')local();
  const previous=stage;stage=message.status;
  if(previous!==stage)render();
  timing(message.lagMs);
  globalThis.RaceDirector?.route({live:muted,delay:window.mobileDelay,
   drops:backpressure+late+upstream[2],gaps:upstream[3],interval:upstream[5]},performance.now());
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
 // The AudioWorklet and socket exchange frames directly on a dedicated
 // thread. Only relay status and user commands cross the UI thread.
 function audioWorker(){
  let ws,live=false,enabledAt=Infinity,origin=null;
  let sent=0,voiced=0,backpressure=0,late=0;
  self.onmessage=({data})=>{
   if(data.url){
    ws=new WebSocket(data.url);
    ws.onclose=ws.onerror=()=>self.postMessage(null);
    ws.onmessage=e=>{
     live=JSON.parse(e.data).status==='live';
     if(!live)enabledAt=Infinity;
     self.postMessage({status:e.data,sent,voiced,backpressure,late});
    };
    data.port.onmessage=({data:{pcm,time}})=>{
     if(!live||time<enabledAt||ws.readyState!==1)return;
     // Compare clocks in this worker, independently of dashboard stalls.
     const skew=performance.now()-time*1000;
     if(origin===null||!pcm||skew<origin)origin=skew;
     if(!pcm||pcm.byteLength!==1920)return;
     if(skew-origin>80){late++;return}
     if(ws.bufferedAmount>=4*1920){backpressure++;return}
     ws.send(pcm);sent++;
     if(pcm.some(x=>Math.abs(x)>32))voiced++;
    };
   }else if(data.flush){
    enabledAt=data.at;
    if(ws.readyState===1)ws.send('{"flush":true}');
   }else if(data.at!==undefined){
    origin=null;enabledAt=data.at;
   }
  };
 }
 function audioSocket(url,port){
  if(typeof Worker==='undefined')return new WebSocket(url);
  const src=URL.createObjectURL(new Blob(['('+audioWorker.toString()+')()'],{type:'text/javascript'}));
  let worker;
  try{worker=new Worker(src)}finally{URL.revokeObjectURL(src)}
  const client={
   readyState:0,
   enable(at){worker.postMessage({at})},
   send(){worker.postMessage({flush:true,at:ctx.currentTime})},
   close(){client.readyState=3;worker.terminate()}
  };
  worker.onerror=()=>client.onerror?.();
  worker.onmessage=({data})=>{
   if(socket!==client)return;
   if(!data)return client.onclose?.();
   client.readyState=1;
   ({sent,voiced,backpressure,late}=data);
   client.onmessage({data:data.status});
  };
  try{worker.postMessage({url,port},[port])}catch(e){client.close();throw e}
  return client;
 }
 async function start(){
  retryAt=0;requested=true;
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
   tap=new AudioWorkletNode(ctx,'radio-tap',{processorOptions:{keepPauses:true},channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
   tap.onprocessorerror=()=>{if(current===attempt)stop('audio')};
   upstream=[0,0,0,0,0,0];sent=voiced=late=backpressure=0;
   const ws=socket=audioSocket('ws://'+location.host+'/api/v1/mobile-relay',tap.port);
   watchdog(30000);
   ws.onmessage=e=>{
    if(socket!==ws)return;
    try{route(JSON.parse(e.data))}catch{stop('error')}
   };
   ws.onclose=ws.onerror=()=>{if(socket===ws)stop('error')};
   if(!ws.enable)tap.port.onmessage=({data})=>{
    if(socket!==ws||ws.readyState!==1||!muted||stage!=='live' )return;
    if(!data.pcm||data.pcm.byteLength!==1920||data.time<enabledAt)return;
    if(context.currentTime-data.time>.08){late++;return}
    if(ws.bufferedAmount>=4*1920){backpressure++;return}
    try{ws.send(data.pcm);sent++;if(data.pcm.some(x=>Math.abs(x)>32))voiced++}catch{stop('error')}
   };
  }catch{if(current===attempt)stop('audio')}
 }
 button.onclick=()=>{failures=0;if(requested)stop();else start()};
 const canTest=()=>muted&&enabled&&!(state==='running'&&radioFrame?.speed>5)&&!priority&&!trainer?.quiet;
 test.onclick=()=>{if(canTest())check()};
 lockTest.onclick=()=>{
  testAt=!testAt&&canTest()?performance.now()+12000:0;
  render();
 };
 const suspend=()=>{if(requested||socket)stop()};
 window.mobileBackgroundEnabled=()=>enabled&&backgroundVoice.checked;
 function maintain(){
  const now=performance.now();
  if(retryAt&&now>=retryAt){
   if(enabled&&!audioHidden()&&!radio.paused)start();
   else if(!enabled)stop();
  }
  if(testAt&&now>=testAt){
   const fresh=now-testAt<2000;
   testAt=0;render();
   if(fresh&&canTest()&&!audioHidden())check();
  }
 }
 setInterval(maintain,500);
 window.mobileBackgroundTick=()=>{
  if(window.mobileBackgroundEnabled()&&!sleeping){
   checkSocket();
   if(ctx?.state==='suspended'&&!radio.paused)recover();
   maintain();
  }
  return [stage,ctx?.state||'none',window.mobileReceived||0,sent,voiced,trainer?1:0,backpressure,late,...upstream].join(' ');
 };
 backgroundVoice.addEventListener('change',()=>{testAt=0;render()});
 window.addEventListener('pagehide',suspend);
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&!window.mobileBackgroundEnabled())suspend()});
 window.mobileStopDiscord=suspend;
 window.mobileFlush=()=>{
  if(muted&&socket?.readyState===1)try{socket.send('{"flush":true}')}catch{}
 };
 new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 render();
})();

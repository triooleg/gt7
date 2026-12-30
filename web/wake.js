'use strict';
// Wake detection runs on the client. Optional push-to-talk is loopback only.
// Only a final result may trigger a command.
const PilotWake=(()=>{
 const clean=s=>s.toLowerCase().replace(/[^a-zа-яёіїєґ0-9]+/gu,' ').trim();
 function gate(names=()=>['инженер','інженер','інженере','інженера','engineer']){
  let until=0,confirmed=false;
  const reset=()=>{until=0;confirmed=false};
  const armed=now=>until>now;
  function listen(text,partial,now){
   const s=clean(text);
   const word=names().find(name=>s===name||s.startsWith(name+' '));
   if(!armed(now))reset();
   if(!word&&(!armed(now)||!confirmed))return null;
   if(word&&!armed(now))until=now+8000;
   if(partial)return null;
   if(word)confirmed=true;
   const question=s.slice(word?.length||0).trim();
   if(!question)return null;
   reset();return question;
  }
  return {listen,reset,armed};
 }
 let port=null;
 const isNative=()=>!!port;
 // A held question is the only path sending PCM to the paired Windows
 // process. Reject non-loopback origins and redirects even after discovery.
 function windowsPress(box,tr,canPress,accept){
  const local=()=>!window.apexAndroid&&!port&&window.isSecureContext&&
    ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  const lang=()=>document.documentElement.lang;
  const panel=document.createElement('div'),caption=document.createElement('strong'),
   help=document.createElement('small'),choice=document.createElement('select'),
   prepare=document.createElement('button'),talk=document.createElement('button'),
   info=document.createElement('span');
  panel.id='winSpeech';panel.hidden=true;panel.translate=false;
  panel.style.cssText='border-top:1px solid #34404b;padding-top:12px;min-width:0';
  choice.id='winEngine';prepare.id='winPrepare';talk.id='winTalk';
  prepare.type=talk.type='button';info.setAttribute('role','status');
  for(const el of [caption,help,choice,prepare,talk,info]){
   el.style.cssText='max-width:100%;width:100%;min-width:0;white-space:normal;height:auto;overflow-wrap:anywhere;margin:5px 0';
   if(el===talk||el===prepare||el===choice)el.style.minHeight='44px';
   else el.style.display='block';
  }
  talk.style.touchAction='none';talk.style.userSelect='none';
  panel.append(caption,help,choice,prepare,talk,info);box.append(panel);
  let job=null,engines=[],revision=0,installing=false;
  const failed=()=>tr('Проверьте доступ к пакету и повторите вне заезда.','Перевір доступ до пакета й повтори поза заїздом.','Check the pack and retry outside a session.');
  const busy=()=>tr('Включите голос и дождитесь тишины. Отключите прослушивание имени.','Увімкни голос і дочекайся тиші. Вимкни прослуховування імені.','Enable voice, turn off wake listening and wait for silence.');
  const repeat=()=>tr('Не расслышал. Повторите вопрос.','Не розчув. Повтори запитання.','Please repeat the question.');
  async function api(path,options){
   if(!local())throw Error();
   const r=await fetch('/api/v1/ai/'+path,{...options,redirect:'error',cache:'no-store',mode:'same-origin'});
   if(!r.ok)throw Error();
   return r.json();
  }
  function release(x){
   clearTimeout(x.timer);
   x.stream?.getTracks().forEach(t=>t.stop());
   x.source?.disconnect();x.node?.disconnect();
   if(x.context){x.context.close().catch(()=>{});x.context=null}
   x.stream=x.source=x.node=null;
  }
  function cancel(message=''){
   const x=job;
   if(!x)return;
   job=null;release(x);x.abort.abort();
   info.textContent=message;choice.disabled=false;
  }
  function render(){
   const e=engines.find(e=>e.id===choice.value);
   info.textContent='';
   if(!e){panel.hidden=true;return}
   talk.hidden=!e.ready||e.active===false;
   prepare.hidden=!talk.hidden;
   prepare.textContent=e.ready?tr('Запустить','Запустити','Start engine'):
    tr('Установить','Встановити','Install')+' · '+Math.ceil(e.mb)+tr(' МБ',' МБ',' MB');
  }
  function reset(){revision++;cancel();panel.hidden=true}
  async function discover(){
   if(!local()||installing)return;
   const id=++revision;
   try{
    const p=await api('profile');
    if(id!==revision||!p?.available||!Array.isArray(p.engines))return;
    engines=p.engines.filter(e=>e.supported&&['faster-whisper','whisper-cpp'].includes(e.id)&&
     (e.ready||Number.isFinite(e.mb)&&e.mb>0));
    if(!engines.length)return;
    const selected=choice.value;
    caption.textContent=tr('Вопрос на ПК','Запитання на ПК','Ask on this PC')+' · Windows';
    help.textContent=tr('Включите голос. Удерживайте кнопку до 6 секунд. Речь обрабатывается только на этом ПК. Только вопросы, без изменения настроек.',
     'Увімкни голос. Утримуй кнопку до 6 секунд. Мовлення обробляється лише на цьому ПК. Лише запитання, без зміни налаштувань.',
     'Enable voice. Hold for up to 6 seconds. Audio stays on this PC. Questions only, no settings changes.');
    talk.textContent=tr('Удерживайте и говорите','Утримуй і говори','Hold to ask');
    choice.setAttribute('aria-label',tr('Движок речи','Рушій мовлення','Speech engine'));
    choice.replaceChildren(...engines.map(e=>new Option(e.id==='whisper-cpp'?'whisper.cpp':'Faster Whisper',e.id)));
    choice.value=engines.find(e=>e.id===selected)?.id||engines.find(e=>e.active)?.id||engines[0].id;
    panel.hidden=false;render();
   }catch{if(id===revision)panel.hidden=true}
  }
  choice.onchange=()=>{cancel();render()};
  prepare.onclick=async()=>{
   const id=revision,e=engines.find(e=>e.id===choice.value);
   if(!e||installing||job||panel.hidden)return;
   installing=prepare.disabled=choice.disabled=true;
   info.textContent=tr('Подготовка…','Підготовка…','Preparing…');
   try{
    const response=await api('install?engine='+e.id,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(id!==revision)return;
    if(!response.ready)throw Error();
    for(const other of engines)other.active=other===e;
    e.ready=true;render();
   }catch{if(id===revision)info.textContent=failed()}
   finally{installing=prepare.disabled=choice.disabled=false}
  };
  const valid=x=>job===x&&local()&&!document.hidden&&lang()===x.lang&&canPress()&&talk.getClientRects().length>0;
  async function finish(key){
   const x=job;
   if(!x||key!==x.key||x.sent)return;
   if(!valid(x))return cancel();
   x.sent=true;release(x);
   if(x.used<4800)return cancel(repeat());
   info.textContent=tr('Распознаю…','Розпізнаю…','Recognizing…');
   x.timer=setTimeout(()=>cancel(repeat()),4500);
   try{
    const {text}=await api('transcribe?engine='+x.engine+'&lang='+x.lang,{
     method:'POST',headers:{'Content-Type':'application/octet-stream'},signal:x.abort.signal,body:x.pcm.subarray(0,x.used)});
    if(job!==x)return;
    if(!valid(x)||typeof text!=='string'||!text.trim()||text.length>160)return cancel(repeat());
    cancel(text);accept(text);
   }catch{if(job===x)cancel(repeat())}
  }
  async function begin(key){
   if(job||installing||talk.hidden||panel.hidden||!local())return;
   if(!canPress()){info.textContent=busy();return}
   const x=job={key,lang:lang(),engine:choice.value,abort:new AbortController(),pcm:new Int16Array(96000),used:0};
   choice.disabled=true;
   info.textContent=tr('Доступ к микрофону…','Доступ до мікрофона…','Opening microphone…');
   x.timer=setTimeout(()=>cancel(repeat()),12000);
   try{
    const ctx=x.context=new AudioContext({sampleRate:16000});
    if(ctx.sampleRate!==16000)throw Error();
    await Promise.all([ctx.resume(),ctx.audioWorklet.addModule('/wake-input.js')]);
    if(job!==x)return;
    if(!valid(x))return cancel();
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
    if(job!==x||x.sent){stream.getTracks().forEach(t=>t.stop());return}
    x.stream=stream;
    if(!valid(x))return cancel();
    x.node=new AudioWorkletNode(ctx,'pilot-input',{numberOfOutputs:0,processorOptions:{press:true}});
    x.node.port.onmessage=({data})=>{
     if(x!==job||x.sent)return;
     if(document.hidden||ctx.currentTime-data.time>.25||!canPress())return cancel();
     for(const v of data.pcm){
      x.pcm[x.used++]=Math.round(Math.max(-1,Math.min(1,v))*32767);
      if(x.used===x.pcm.length){finish(key);break}
     }
    };
    x.source=ctx.createMediaStreamSource(stream);x.source.connect(x.node);
    clearTimeout(x.timer);x.timer=setTimeout(()=>finish(key),6000);
    info.textContent=tr('Слушаю…','Слухаю…','Listening…');
   }catch{if(x===job)cancel(tr('Проверьте микрофон.','Перевір мікрофон.','Check your microphone.'))}
  }
  talk.onpointerdown=e=>{
   if(e.button||!e.isPrimary)return;
   talk.setPointerCapture(e.pointerId);begin(e.pointerId);
  };
  talk.onpointerup=e=>finish(e.pointerId);
  talk.onpointercancel=talk.onlostpointercapture=e=>{if(job?.key===e.pointerId&&!job.sent)cancel()};
  talk.oncontextmenu=e=>e.preventDefault();
  talk.onkeydown=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();if(!e.repeat)begin(e.key)}};
  talk.onkeyup=e=>finish(e.key);
  talk.onblur=()=>{if(job&&!job.sent)cancel()};
  window.addEventListener('blur',()=>cancel());
  return {discover,reset,cancel};
 }
 function create(receive,speaking,notify,desktop){
  let run=null,lib,setup=null,sequence=0;
  const listen=gate(()=>setup.config().names);
  const reset=listen.reset;
  const send=msg=>{try{port.postMessage(JSON.stringify(msg));return true}catch{return false}};
  // Device checks must not open the microphone or cause a package download.
  const locale=()=>document.documentElement.lang;
  const tr=(ru,uk,en)=>locale()==='uk'?uk:locale()==='en'?en:ru;
  const keyword=document.getElementById('keyword');
  const box=document.createElement('div');
  box.translate=false;box.id='asrProfile';
  box.style.cssText='display:grid;gap:9px;padding:14px;background:#111920;border:1px solid #34404b;border-radius:14px;margin:12px 0;overflow-wrap:anywhere;min-width:0';
  keyword.closest('label').before(box);
  const title=document.createElement('strong'),details=document.createElement('div');
  const check=document.createElement('button'),install=document.createElement('button');
  details.setAttribute('role','status');details.style.cssText='white-space:pre-line;font-size:.92em;line-height:1.5';
  for(const b of [check,install]){
   b.type='button';b.style.cssText='max-width:100%;white-space:normal;min-width:0;height:auto;min-height:44px;padding:10px';
  }
  check.id='asrCheck';install.id='asrInstall';
  box.append(title,details,check,install);
  const press=desktop&&!window.apexAndroid&&windowsPress(box,tr,
    ()=>!run&&!speaking()&&desktop.canPress(),desktop.question);
  const cancelPress=()=>{if(press)press.cancel()};
  let offer=null,pendingCheck=null;
  const reason=k=>({
   space:tr('Освободите место.','Звільни місце.','Free up storage.'),
   memory:tr('Мало свободной памяти.','Бракує оперативної пам’яті.','Not enough free memory.'),
   slow:tr('Модель слишком медленная. Проверьте снова.','Модель надто повільна. Перевір ще раз.','Model too slow. Check again.'),
   hot:tr('Дайте устройству остыть.','Зачекай, поки пристрій охолоне.','Let the device cool down.'),
   busy:tr('Повторите вне заезда с выключенным микрофоном.','Повтори поза заїздом із вимкненим мікрофоном.','Retry outside a session with listening off.'),
   wifi:tr('Подключитесь к Wi-Fi без ограничений.','Підключись до Wi-Fi без обмежень.','Connect to unmetered Wi-Fi.'),
   abi:tr('Процессор не поддерживается.','Процесор не підтримується.','Unsupported CPU.')
  })[k]||tr('Не удалось проверить устройство.','Не вдалося перевірити пристрій.','Device check failed.');
  function discard(){
   if(pendingCheck){clearTimeout(pendingCheck.timer);pendingCheck.abort.abort();pendingCheck=null}
   offer=null;install.hidden=true;check.disabled=false;
  }
  function intro(){
   discard();
   if(press)press.reset();
   title.textContent=tr('Подбор модели речи','Підбір моделі мовлення','Speech model selection');
   details.textContent=tr('Проверка без загрузки и микрофона.','Перевірка без завантаження та мікрофона.','No downloads or microphone access during the check.');
   check.textContent=tr('Подобрать автоматически','Підібрати автоматично','Check device');
  }
  intro();
  new MutationObserver(intro).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  function report(p){
   discard();
   if(!p||p.lang!==locale()||!['lite','standard','premium'].includes(p.tier)||!Number.isFinite(p.bytes)||p.bytes<0){
    details.textContent=reason(p?.reason);return;
   }
   const name='Vosk '+p.lang.toUpperCase()+(p.lang==='uk'&&p.variant!=='small'?' Nano':' Small');
   const tier={lite:'Lite',standard:'Standard',premium:'Premium'}[p.tier];
   const lines=[(isNative()?tr('Телефон','Телефон','Phone'):tr('Сервер','Сервер','Server'))+' · '+tier+' · '+String(p.device||'').slice(0,48)];
   const mb=tr(' МБ',' МБ',' MB');
   if(p.ramMB>0&&p.freeMB>=0)lines.push(tr('Свободно ОЗУ','Вільно ОЗП','Available RAM')+' '+p.freeMB+' / '+p.ramMB+mb);
   if(p.diskMB>0)lines.push(tr('На диске свободно','Вільне місце','Free storage')+' '+p.diskMB+mb);
   if(p.benchMs>0)lines.push(tr('Проба CPU','Проба CPU','CPU test')+' · '+p.benchMs+tr(' мс',' мс',' ms'));
   if(!isNative())lines.push(tr('Имя распознаёт браузер пульта.','Ім’я розпізнає браузер пульта.','Wake detection runs in the remote browser.'));
   if(press&&p.device==='Windows')press.discover();
   if(p.allowed!==true)lines.push(reason(p.reason));
   else{
    lines.push(name+' · '+(p.installed?tr('Установлена','Встановлено','Installed'):p.bytes?Math.ceil(p.bytes/1048576)+mb:tr('Архив загружен','Архів завантажено','Archive downloaded')));
    offer=p;
    if(!p.installed){
     lines.push(tr('Сначала включите голос. Установка запустит микрофон.','Спершу увімкни голос. Встановлення запустить мікрофон.','Enable voice first. Installation will start listening.'));
     install.textContent=tr('Установить и слушать','Встановити й слухати','Install and listen');
     install.hidden=false;
    }
   }
   details.textContent=lines.join('\n');
  }
  function inspect(auto=false){
   if(run||pendingCheck)return;
   if(press)press.reset();
   const lang=locale(),id='check'+(++sequence);
   if(!['ru','uk','en'].includes(lang))return;
   discard();check.disabled=true;
   details.textContent=tr('Проверка…','Перевірка…','Checking…');
   const abort=new AbortController();
   const finish=p=>{
    if(id!==pendingCheck?.id)return;
    if(p&&!isNative()&&p.allowed){
     // The browser hosts the actual recognizer. Do not rely on server RAM alone.
     if(navigator.deviceMemory&&navigator.deviceMemory<1)p={...p,allowed:false,reason:'memory'};
     else if(!p.installed&&navigator.connection?.saveData)p={...p,allowed:false,reason:'wifi'};
    }
    if(lang!==locale()){intro();return}
    report(p);
    if(auto&&offer?.installed&&!document.hidden&&!keyword.checked&&keyword.getClientRects().length)keyword.click();
   };
   pendingCheck={id,finish,abort,timer:setTimeout(()=>finish(null),10000)};
   if(isNative()){
    if(!send({op:'profile',lang,sessionId:id}))finish(null);
   }else if(window.apexAndroid)finish(null);
   else fetch('/api/v1/voice-profile?lang='+lang,{signal:abort.signal,cache:'no-store'})
     .then(r=>r.ok?r.json():null).then(finish,()=>finish(null));
  }
  check.onclick=()=>inspect(false);
  install.onclick=()=>{if(offer&&!keyword.checked)keyword.click()};
  function request(lang){
   if(!offer||offer.lang!==lang){
    keyword.checked=false;inspect(true);return;
   }
   const variant=offer.variant==='small'?'small':'base';
   discard();details.textContent=details.textContent.split('\n').slice(0,1).join('');
   return start(lang,variant);
  }
  function signal(state,percent){
   check.disabled=!!run||!!pendingCheck;
   if(state==='removed')intro();
   if(run&&run.signal===state&&run.percent===percent)return;
   if(run){run.signal=state;run.percent=percent}
   setup.status(state,percent);
   notify(({hot:'busy',download:'loading',removed:'off',permission:'off',blocked:'off'})[state]||state);
  }
  function stop(why='off'){
   cancelPress();
   if(pendingCheck||offer)intro();
   const x=run;run=null;reset();
   if(x){
    if(x.native)send({op:'stop'});
    x.cancelLoad?.();x.request?.abort();
    clearInterval(x.timer);
    x.stream?.getTracks().forEach(t=>t.stop());
    x.source?.disconnect();x.processor?.disconnect();
    x.context?.close().catch(()=>{});
    x.decoder?.remove();x.model?.terminate();
   }
   signal(why);
  }
  function mute(){
   cancelPress();
   const x=run;
   if(!x)return;
   const now=performance.now();
   reset();x.after=now+450;
   if(x.native){
    if(!x.ready||now-x.muted<300)return;
    x.muted=now;send({op:'mute',ms:800});
    signal('busy');
   }else if(x.decoder){
    x.decoder.remove();x.decoder=null;
    signal('busy');
   }
  }
  function patterns(enabled){
   if(!run?.native||!!run.patterns===enabled)return;
   run.patterns=enabled;
   send({op:'patterns',enabled});
  }
  function result(x,text,partial,confidence,pattern){
   if(x!==run||!x.ready||typeof text!=='string'||text.length>240||speaking()||
       (!x.native&&(document.hidden||window.mobileInBackground)))return;
   const now=performance.now();
   if(now<x.after)return;
   const {templates,names}=setup.config();
   const matched=x.native&&!partial&&x.patterns&&templates.length>=3&&
    typeof pattern==='string'&&globalThis.CallPattern.valid(pattern)&&globalThis.CallPattern.match(pattern,templates);
   if(setup.sample(text,partial,confidence,pattern,matched))return;
   if(/\[unk\]/i.test(text)){reset();return}
   const prefix=clean(text);
   if(matched&&(confidence<.60||!names.some(n=>prefix===n||prefix.startsWith(n+' ')))){
    // A template can open a second turn only; never dispatch the words
    // of a mismatched transcript as a command, even if already armed.
    reset();listen.listen(names[0],false,now);signal('armed');return;
   }
   if(Number.isFinite(confidence)&&confidence<.60){reset();return}
   const q=listen.listen(text,partial,now);
   if(q){
    signal('heard');receive(q,confidence);
   }else if(listen.armed(now))signal('armed');
  }
  function message(data){
   if(data.state==='profile'){
    if(data.sessionId===pendingCheck?.id)pendingCheck?.finish(data);
    else if(run&&data.sessionId===run.id)report(data);
    return;
   }
   const x=run;
   if(!x&&['removed','error'].includes(data.state)){signal(data.state);return}
   if(!x?.native||data.sessionId!=null&&String(data.sessionId)!==x.id)return;
   switch(data.state){
    case 'ready':x.ready=true;x.held=false;signal('ready');break;
    case 'download':case 'loading':signal(data.state,data.percent);break;
    case 'hot':case 'busy':reset();x.held=true;signal(data.state);break;
    case 'off':case 'permission':case 'error':case 'removed':
     clearInterval(x.timer);run=null;reset();signal(data.state);break;
    default:if(!x.held)result(x,data.text??'',!!data.partial,data.confidence,data.pattern);
   }
  }
  window.addEventListener('message',event=>{
   if(event.data!=='apex-vosk'||!event.ports?.[0]||!window.apexAndroid||
      location.origin!=='http://127.0.0.1:18789'||(event.origin&&event.origin!==location.origin&&!(event.origin==='null'&&!event.source))||
      event.source&&event.source!==window)return;
   intro();if(run)stop();
   port?.close();port=event.ports[0];
   port.onmessage=e=>{
    let data;try{data=JSON.parse(e.data)}catch{return}
    if(data&&typeof data==='object')message(data);
   };
   setup.render();
  });
  setup=VoiceSetup.mount({reset,patterns,native:isNative,refresh:()=>{if(run?.ready&&!run.held){run.signal=null;signal('ready')}},
    remove:()=>{stop();if(!send({op:'remove'}))signal('error')}});
  function decode(x){
   const rec=x.decoder=new x.model.KaldiRecognizer(x.context.sampleRate);
   rec.setWords?.(true);
   for(const type of ['result','partialresult']){
    rec.on(type,msg=>{
     if(x!==run||rec!==x.decoder)return;
     const words=msg.result.result;
     const confidence=words?.length?words.reduce((sum,w)=>sum+w.conf,0)/words.length:undefined;
     result(x,msg.result.text||msg.result.partial||'',type==='partialresult',confidence);
    });
   }
   x.ready=true;signal('ready');
  }
  async function prepare(x){
   const signalOptions={signal:x.request.signal,cache:'no-store'};
   const response=await fetch('/api/v1/wake/status?lang='+x.lang,signalOptions);
   if(!response.ok)throw Error();
   if((await response.json()).ready||x!==run)return;
   signal('download');
   const installed=await fetch('/api/v1/wake/install?lang='+x.lang,{...signalOptions,
    method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   if(installed.status===409&&x===run)stop('blocked');
   if(!installed.ok)throw Error();
  }
  async function start(lang,variant='base'){
   stop();
   if(!['ru','uk','en'].includes(lang))return signal('error');
   const x=run={lang,after:0,muted:-Infinity,native:isNative(),id:String(++sequence),ready:false};
   signal('loading');
   try{
    if(x.native){
     if(!send({op:'start',lang,variant,sessionId:x.id}))throw Error();
     setup.sync();
     x.timer=setInterval(()=>{
      if(x!==run)return;
      if(document.documentElement.lang!==lang)return stop();
      if(speaking())mute();
      else if(x.ready&&!x.held&&!listen.armed(performance.now())&&performance.now()>=x.after)signal('ready');
     },250);
     return;
    }
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||window.apexAndroid)throw Error();
    x.request=new AbortController();
    x.context=new AudioContext({sampleRate:16000});
    await x.context.resume();
    if(x!==run)return;
    await prepare(x);
    if(x!==run)return;
    if(!lib)lib=new Promise((ok,fail)=>{
     const js=document.createElement('script');
     js.src='/api/v1/audio/wake-lib';
     js.onload=ok;js.onerror=()=>{lib=null;fail(Error())};
     document.head.append(js);
    });
    await lib;
    if(x!==run)return;
    const url=location.origin+'/api/v1/audio/wake-'+lang+'?format=1';
    const model=x.model=new Vosk.Model(url,-1);
    await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error()),90000);
     x.cancelLoad=()=>{clearTimeout(timer);reject(Error())};
     model.on('load',m=>{clearTimeout(timer);m.result?resolve():reject(Error())});
     model.on('error',()=>{clearTimeout(timer);reject(Error())});
    });
    if(x!==run)return;
    await x.context.audioWorklet.addModule('/wake-input.js');
    if(x!==run)return;
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
    if(x!==run){stream.getTracks().forEach(t=>t.stop());return}
    x.stream=stream;
    stream.getTracks().forEach(t=>t.onended=()=>{if(x===run)stop('error')});
    x.source=x.context.createMediaStreamSource(stream);
    const node=x.processor=new AudioWorkletNode(x.context,'pilot-input',{numberOfOutputs:0});
    node.port.onmessage=e=>{
     if(x!==run)return;
     // Reject stale batches instead of decoding an accumulated backlog.
     if(speaking()||document.hidden||window.mobileInBackground||x.context.currentTime-e.data.time>.25){mute();return}
     if(performance.now()<x.after)return;
     if(!x.decoder)decode(x);
     x.decoder.acceptWaveformFloat(e.data.pcm||e.data,x.context.sampleRate);
    };
    x.timer=setInterval(()=>{
     if(document.hidden||window.mobileInBackground||document.documentElement.lang!==lang||x.context.state!=='running')stop();
     else if(x.decoder&&!listen.armed(performance.now()))signal('ready');
    },500);
    x.source.connect(node);
   }catch{if(x===run)stop('error')}
  }
  return {request,start,stop,mute,reset,cancelPress,active:()=>!!run,name:()=>setup.config().label};
 }
 return {gate,create,isNative};
})();
if(typeof module!=='undefined')module.exports=PilotWake;

'use strict';
// Intent parsing never sees telemetry. Answers only use a single client snapshot.
const PilotQuestions=(()=>{
 const patterns={
  why:/(?=.*(?:план|стратег|варіант|вариант))(?:.*)(?:почему|чому|навіщо|зачем|причин)/,
  to:/заправ\S* до|зал\S* до|дол\S* до|до ск[іо]льк|до якого|целев\S* уровень|цільов\S* рівень/,
  add:/дол[иь]|зал(?:ить|ити|ей|ий)|добав|додат|заправит|заправитись|заправля|ще пального|ще залити/,
  loss:/потер|втрат|проигр|програ|теря|втрача|слаб\S* (зон|повор)/,
  heat:/температур|нагрів|нагрел|градус|нагрі|перегр/,
  target:/эконом|економ|цел[ьи]|ціл[ьи]|ліміт|лимит|норм[ау] расход/,
  pit:/(?:^| )п[иі]т|бокс|остановк|зупин|когда заправ|коли заправ/,
  range:/хватит|вистач|запас|круг\S* проед|кіл прої|на ск[оі]льк|(?:круг\S*|кіл|кола) .*?(?:топлив|бензин|пальн|палив|бак)|(?:топлив|бензин|пальн|палив|бак).* (?:круг\S*|кіл|кола)/,
  finish:/^(?!.*(?:топлив|бензин|пальн|палив|бак)).*до ф[иі]н[иі]ш|(?:круг\S*|кіл|кола) (?:еще |ще )?(?:остал|залиш|лишил)|ск[оі]льк\S* .*(?:круг|кіл|кола)/,
  position:/позиц|мест[ое]|місц|каким иду|яким їду|я котор|який я/,
  best:/лучш|найкращ|рекорд/,
  last:/прошл|предыдущ|последн|попередн|останн|мину[лв]/,
  delta:/дель[т]|дельт|разниц|різниц|отстав|відстав|опереж/,
  fuel:/топлив|бензин|пальн|палив|бак[еу]?|остаток|залишок/,
  clarify:/сколько осталось|скільки лишил|скільки залиш/
 };
 const english={
  why:/\bwhy\b.*\b(?:plan|strategy|option)\b/,
  to:/\b(?:fill|fuel|refuel|top up)\b.*\bto\b(?! (?:go|finish|the finish))|\btarget (?:level|tank)\b/,
  pit:/\b(?:pit|pits|pitstop|stop|stopping)\b|\bwhen\b.*\brefuel\b/,
  add:/\b(?:add|refuel|top up|fill)\b/,
  loss:/\b(?:lose|losing|lost|mistake|weakest|loss)\b/,
  heat:/\b(?:heat|hot|temperature|temperatures|temps?|overheating)\b/,
  target:/\b(?:save|saving|economy|target|per lap|consumption)\b/,
  delta:/\b(?:delta|gap|difference|behind|ahead|gain)\b/,
  position:/\b(?:position|place|rank|standing|running order)\b/,
  best:/\b(?:best|record|fastest)\b/,last:/\b(?:last|previous)\b/,
  range:/\b(?:range|enough|go on|laps?\b.*\b(?:fuel|petrol|gas|tank)|(?:fuel|petrol|gas|tank)\b.*\blaps?|how many laps can (?:i|we) (?:do|drive|go))\b/,
  finish:/\b(?:laps? (?:left|remaining|to go|until|to (?:the )?finish)|how many (?:more )?laps|how (?:long|far) (?:until|to) (?:the )?finish)\b/,
  fuel:/\b(?:fuel|petrol|gas|tank)\b/,
  clarify:/\bhow much (?:is )?(?:left|remaining)\b/
 };
 function parse(s){
  const q=s.toLowerCase().replace(/[^a-zа-яёіїєґ0-9]+/gu,' ').trim();
  if(!q||/измен|змін|включ|выключ|вимк|увімк|поменя|поставь|зміни/.test(q))return null;
  if(/[a-z]/.test(q)&&!/[а-яёіїєґ]/.test(q)){
   if(/\b(?:change|switch|enable|disable|turn on|turn off|set|reset|delete)\b/.test(q))return null;
   return Object.keys(english).find(k=>english[k].test(q))||null;
  }
  return Object.keys(patterns).find(k=>patterns[k].test(q))||null;
 }
 const ok=Number.isFinite;
 function answer(k,m){
  const f=m.f||{},p=m.strategy, plan=p&&p.sid===f.sid&&p.lap===f.lap&&p.validity==='valid'?p:null;
  const stop=plan?.chosen?.stops?.[0], metrics=m.fuelMetrics;
  const val=(key,v)=>ok(v)&&v>=0?[key,Math.round(v*10)/10]:['missing'];
  const withUnit=(key,v,u)=>['l','%'].includes(u)?val(key+(u==='l'?'L':'P'),v):['missing'];
  const clean=['clean'];
  switch(k){
   case 'clarify':return [k];
   case 'finish':{
    const d=typeof FinishDistance==='undefined'?null:FinishDistance.read(m);
    if(!d)return ['missing'];
    if(Number.isInteger(d.left)&&d.left>0)return [d.timed?'estimate':'finish',d.left];
    return d.timed&&d.minutes>0?['timeleft',d.minutes]:['missing'];
   }
   case 'fuel':return withUnit(k,metrics?.level?.value,metrics?.level?.unit);
   case 'range':{
    const r=p?plan?.range:metrics?.range?.value;
    return ok(r)?val(k,r):clean;
   }
   case 'target':return ok(m.economy?.target)?withUnit(k,m.economy.target,m.economy.unit):withUnit(k,plan?.target,plan?.unit);
   case 'pit':return stop?val(k,stop.lap):plan?.chosen?['nonstop']:['missing'];
   case 'to':case 'add':return withUnit(k,stop?.[k],plan?.unit);
   case 'why':return !plan?['missing']:plan.chosen?.stops?.length===0?['nonstop']:
    plan.ranked&&plan.plan_id==='A'?['fastest']:['choice'];
   case 'position':return f.gridPosition>0?val(k,f.gridPosition):['missing'];
   case 'best':case 'last':return f[k]>0?val(k,f[k]/1000):clean;
   case 'delta':return ok(f.delta)?val(f.delta<0?'gain':'behind',Math.abs(f.delta)/1000):['missing'];
   case 'heat':return f.tyres?.length===4&&f.tyres.every(ok)?val(k,Math.max(...f.tyres)):['missing'];
   case 'loss':return m.lossZone>0?val(k,m.lossZone):clean;
   default:return ['unknown'];
  }
 }
 function dialogue(){
  let until=0,sid;
  return (text,id,t)=>{
   let k=parse(text);
   if(sid===id&&until>t){
    until=0;
    if(/^(?:круг(?:ов|а|и)?|кіл|кола|laps?)[.?! ]*$/i.test(text.trim()))return 'finish';
    if(k==='clarify')return null;
   }
   sid=id;until=k==='clarify'?t+8000:0;
   return k;
  };
 }
 // Commands which change timing or strategy must match the entire utterance.
 function controlCode(text){
  const q=text.toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-яіїєґ0-9]+/gu,' ').trim()
   .replace(/^(?:пожалуйста|будь ласка|please) /,'');
  if(/^(?:говори раньше|подсказывай раньше|говори раніше|підказуй раніше|speak earlier|call earlier|earlier calls)$/.test(q))return 'earlier';
  if(/^(?:говори позже|подсказывай позже|говори пізніше|підказуй пізніше|speak later|call later|later calls)$/.test(q))return 'later';
  if(/^(?:молчи (?:один |1 )?круг|мовчи (?:одне |1 )?коло|(?:mute|quiet|silence|stay quiet|be quiet) (?:for )?(?:one|a|1) lap)$/.test(q))return 'quietLap';
  const m=/^(?:(?:переключи(?:сь)? на|выбери|увімкни|обери|вибери|перемкни(?:сь|ся)? на) (?:стратегию|стратегію|план)|(?:select|choose|switch to) (?:strategy|plan)) (а|б|бе|бэ|бі|би|с|сі|си|це|цэ|ей|эй|a|b|c)$/.exec(q);
  if(!m)return null;
  return /^(а|ей|эй|a)$/.test(m[1])?'planA':/^(б|бе|бэ|бі|би|b)$/.test(m[1])?'planB':'planC';
 }
 function lapTime(n){
  const tenths=Math.round(10*n);
  return Math.floor(tenths/600)+':'+String(Math.floor(tenths/10)%60).padStart(2,'0')+'.'+tenths%10;
 }
 function sessionControls(){
  let adjustment=0,lastTrim=-Infinity,quiet=null;
  return {
   reset(){adjustment=0;lastTrim=-Infinity;quiet=null},
   offset:()=>adjustment/1000,
   silent:()=>!!quiet,
   resume(){quiet=null},
   mute(m){
    if(!(m.f.lap>0))return false;
    quiet={lap:m.f.lap,progress:Number.isFinite(m.fraction)?Math.min(1,Math.max(0,m.fraction)):0};
    return true;
   },
   frame(m){
    if(!quiet)return;
    const d=m.f.lap-quiet.lap;
    // The first position after crossing the line can still belong to the previous lap.
    if(d<0||d>1||d===1&&(!Number.isFinite(m.fraction)||m.fraction>=quiet.progress&&
       !(m.f.t<3&&m.fraction>.9)))quiet=null;
   },
   trim(code,now,inputs){
    const next=adjustment+(code==='earlier'?25:-25);
    if(now-lastTrim<3000||Math.abs(next)>100||inputs.some(x=>!x||x.disabled||!Number.isFinite(+x.value)||
       +x.value+next< -200||+x.value+next>350))return false;
    adjustment=next;lastTrim=now;return true;
   }
  };
 }
 return {parse,answer,dialogue,controlCode,lapTime,sessionControls};
})();
if(typeof module!=='undefined')module.exports=PilotQuestions;
// One press, one result. The optional browser service requires separate consent.
function pilotRecognizer(accept,end){
 let rec=null,timeout;
 function stop(){
  clearTimeout(timeout);
  const old=rec;rec=null;
  if(old){old.onresult=old.onerror=old.onend=null;try{old.abort()}catch{}}
 }
 function start(lang,network){
  stop();
  const API=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!API||!isSecureContext)return end('unsupported');
  const r=rec=new API();
  if(!network){
   if(!('processLocally' in r)){stop();return end('unsupported')}
   try{r.processLocally=true;if(r.processLocally!==true)throw Error()}catch{stop();return end('unsupported')}
  }
  r.lang=lang;r.continuous=false;r.interimResults=false;r.maxAlternatives=1;
  r.onresult=e=>{
   if(rec!==r)return;
   const text=e.results[0][0].transcript;
   stop();accept(text);
  };
  r.onerror=()=>{stop();end('error')};
  r.onend=()=>{stop();end('empty')};
  timeout=setTimeout(()=>{stop();end('empty')},8000);
  try{r.start()}catch{stop();end('error')}
 }
 return {stop,start,active:()=>!!rec};
}

function createPilotQuestions(){
 const root=$('askPanel'),labels={
  finish:['До финиша','До фінішу'],fuel:['Остаток','Залишок'],range:['Запас на баке','Запас на баку'],target:['Цель экономии','Ціль економії'],
  pit:['Пит-окно','Вікно піт-стопу'],add:['Долить','Долити'],to:['До уровня','До рівня'],
  why:['Почему этот план','Чому цей план'],position:['Позиция','Позиція'],last:['Прошлый круг','Минуле коло'],
  best:['Лучший круг','Найкраще коло'],delta:['Дельта','Дельта'],heat:['Температура шин','Температура шин'],
  loss:['Главная потеря','Головна втрата']
 };
 const uk=()=>Number(document.documentElement.lang==='uk');
 const messages={
  unsupported:['Локальная диктовка недоступна. Введите вопрос текстом.','Локальне диктування недоступне. Введіть запитання текстом.'],
  error:['Микрофон недоступен. Введите вопрос.','Мікрофон недоступний. Введіть запитання.'],
  empty:['Не расслышал.','Не розчув.'],busy:['Дождитесь конца фразы.','Дочекайтеся кінця фрази.'],
  listening:['Слушаю…','Слухаю…'],offline:['Нет свежих данных.','Немає свіжих даних.']
 };
 let snapshot=null,at=0,revision=0,pending=null,parse=PilotQuestions.dialogue();
 const assistant=PilotCommands.create();
 const session=PilotQuestions.sessionControls();
 const temporary=new Set(['earlier','later','quietLap']);
 const controls=k=>PilotCommands.controls.has(k)||temporary.has(k)||/^plan[ABC]$/.test(k);
 const remoteActive=()=>!!window.discordRemote?.active();
 const voiceActive=()=>enabled||remoteActive();
 const phrase=values=>document.documentElement.lang==='en'&&values[2]?values[2]:HomecatLocale.choose(...values);
 const commandMessages={
  done:['Готово.','Готово.','Done.'],sent:['Запрос отправлен.','Запит надіслано.','Request sent.'],
  unavailable:['Команда сейчас недоступна.','Команда зараз недоступна.','Command unavailable right now.'],
  uncertain:['Не уверен. Повтори команду.','Не впевнений. Повтори команду.','Please repeat the command.']
 };
 const feedback=k=>$('answer').textContent=phrase(commandMessages[k]);
 let pedals=false,previousImportant=null,lastCommand='',lastCommandAt=-Infinity;
 const help=document.createElement('details'),title=document.createElement('summary'),examples=document.createElement('p');
 help.append(title,examples);$('askBody').append(help);
 examples.style.whiteSpace='pre-line';
 const show=k=>$('answer').textContent=phrase(messages[k]);
 const rec=pilotRecognizer(text=>receive(text),show);
 const lamp=document.createElement('span');
 lamp.setAttribute('aria-live','polite');
 lamp.style.cssText='position:fixed;right:6px;top:1px;font:600 11px Arial;padding:2px 7px;background:#192220;color:#c1ff53;border-radius:8px;z-index:11000;pointer-events:none';
 lamp.hidden=true;document.body.append(lamp);
 const labelsMic={
  off:['Микрофон выключен','Мікрофон вимкнено'],
  loading:['Загрузка модели…','Завантаження моделі…'],
  ready:['🎙 Инженер','🎙 Інженере'],
  armed:['🎙 Слушаю вопрос','🎙 Слухаю запитання'],
  busy:['🎙 Пауза','🎙 Пауза'],
  heard:['🎙 Принято','🎙 Прийнято'],
  error:['Нет доступа к модели или микрофону. Проверьте разрешение и HTTPS.','Немає доступу до моделі або мікрофона. Перевірте дозвіл та HTTPS.'],
  voice:['Сначала включите голос инженера.','Спочатку увімкніть голос інженера.']
 };
 function statusMic(key){
  const on=!['off','error','voice'].includes(key);
  $('keyword').checked=on;lamp.hidden=!on;
  $('askNetwork').disabled=on;$('askMic').disabled=on;
  const text=key==='ready'?'🎙 '+wakeWord.name():phrase(labelsMic[key]||labelsMic.error);
  if(lamp.textContent!==text)lamp.textContent=$('micStatus').textContent=text;
 }
 const wakeWord=PilotWake.create((text,confidence)=>{
  if(active()&&voiceActive()&&!current&&!priority)receive(text,confidence);
 },()=>!!(priority||current||testing||blocked),statusMic,{
  canPress:()=>active()&&voiceActive()&&!rec.active()&&root.open,
  question:text=>receive(text,undefined,true)
 });
 $('keyword').onchange=()=>{
  rec.stop();
  if(!$('keyword').checked)return wakeWord.stop();
  if(!voiceActive()||!active())return statusMic('voice');
  $('askNetwork').checked=false;
  wakeWord.request(document.documentElement.lang);
 };
 window.addEventListener('pagehide',()=>wakeWord.stop());
 const nativeListening=()=>PilotWake.isNative?.()&&wakeWord.active();
 const active=()=>!!window.relaySink||$('queries').checked&&(!(document.hidden||window.mobileInBackground)||nativeListening());
 function clearSession(){
  rec.stop();wakeWord.cancelPress();wakeWord.reset();parse=PilotQuestions.dialogue();snapshot=pending=null;revision++;
  assistant.reset();session.reset();pedals=false;previousImportant=null;lastCommand='';at=-Infinity;
  $('answer').textContent='';
 }
 function reset(){wakeWord.stop();clearSession()}
 function background(){
  rec.stop();
  if(!nativeListening()&&!window.relaySink)reset();
 }
 function control(k){
  const remote=remoteActive();
  if(remote&&(PilotCommands.temporary.has(k)||temporary.has(k)))return window.sendRadioIntent?.(k)?'sent':'unavailable';
  if(temporary.has(k)||/^plan[ABC]$/.test(k)){
   if(!snapshot||performance.now()-at>180)return 'unavailable';
   if(k==='quietLap')return session.mute(snapshot)?'done':'unavailable';
   if(k.startsWith('plan')){
    const p=snapshot.strategy,f=snapshot.f;
    return p?.sid===f.sid&&p.lap===f.lap&&p.validity==='valid'&&strategyLive.snapshot()===p&&
     strategyView.selectPlan('ABC'.indexOf(k[4]),p)?'done':'unavailable';
   }
   return trainer&&session.trim(k,performance.now(),[$('trimBrake'),$('trimGas')])?'done':'unavailable';
  }
  const change=(id,on,event='change')=>{
   const el=$(id);
   if(!el||el.disabled)return 'unavailable';
   if(el.checked===on)return 'done';
   el.checked=on;el.dispatchEvent(new Event(event,{bubbles:true}));
   return id==='recordAudio'?'sent':'done';
  };
  if(k==='pedals'||k==='restore'){
   if(k==='pedals'&&!trainer)return 'unavailable';
   session.resume();
   pedals=k==='pedals';
   if(!pedals&&previousImportant!==null){change('important',previousImportant,'input');previousImportant=null}
   return 'done';
  }
  if(k==='important'||k==='all'){
   session.resume();
   pedals=false;
   if(previousImportant===null)previousImportant=$('important').checked;
   return change('important',k==='important','input');
  }
  if(k==='quieter'||k==='louder'){
   const el=$('volume');
   const n=Number(el?.value);
   // Never mute a driving cue or raise a manually muted device.
   if(!el||el.disabled||!Number.isFinite(n)||n<=0||k==='quieter'&&n<=.1)return 'unavailable';
   el.value=Math.max(.1,Math.min(1,n+(k==='louder'?.1:-.1))).toFixed(2);
   el.dispatchEvent(new Event('input',{bubbles:true}));return 'done';
  }
  if(k==='speed'||k==='stable')return change('coachProgress',k==='speed');
  const role=/^(engineer|coach|spotter|record)(On|Off)$/.exec(k);
  if(!role)return 'unavailable';
  const id=role[1],on=role[2]==='On';
  if(id==='record')return change('recordAudio',on);
  if(remote)return window.discordRemote.voiceAdjust?.(id==='coach'?{coach:on?'1':'0'}:
    {[id+'Role']:on?'on':'off'})?'sent':'unavailable';
  if(id==='coach'&&!on)pedals=false;
  return change(id+'Role',on);
 }
 function receive(text,confidence,questionsOnly=false){
  if(!active()||typeof text!=='string'||text.length>160)return;
  const now=performance.now(),k=PilotQuestions.controlCode(text)||PilotCommands.classify(text)||parse(text,snapshot?.f.sid,now);
  // Optional desktop decoders have no calibrated confidence for control commands.
  if(questionsOnly&&(controls(k)||/^(?:train|helpHere|endTask)/.test(k)))return feedback('unavailable');
  dispatch(k,confidence);
 }
 function dispatch(k,confidence){
  if(!active())return;
  const now=performance.now();
  if(k&&k===lastCommand&&now-lastCommandAt<1200)return;
  const editing=controls(k)||/^(?:train|helpHere|endTask)/.test(k);
  if(Number.isFinite(confidence)&&confidence<(editing ? .80 : .60))
   return feedback('uncertain');
  lastCommand=k;lastCommandAt=now;pending=null;revision++;
  if(controls(k))return feedback(control(k));
  if(!snapshot||now-at>180)return show('offline');
  if(remoteActive()&&k)return feedback(window.sendRadioIntent?.(k)?'sent':'unavailable');
  ask(assistant.resolve(k,snapshot,now,context(k)));
 }
 function context(k){
  return {surface:weather.surface,reference:guide?.reference,mode:progressSwitch.checked?'speed':'stable',
   input:cornerView.input(),ready:!!trainer?.locked&&cornerView.enabled(),
   guide,trainer,stats:['pace','trend','summary','paceWhy'].includes(k)?window.PaceRadio?.stats():null,
   distance:k==='enough'&&typeof FinishDistance!=='undefined'?FinishDistance.read(snapshot):null};
 }
 function remote(k,m,age){
  if(!window.relaySink||m!==snapshot||age>180||typeof k!=='string'||k.length>16)return;
  if(!controls(k)||PilotCommands.temporary.has(k)||temporary.has(k))dispatch(k);
 }
 function review(r,lap){
  if(!active()||!snapshot||snapshot.f.sid!==lap.sid||snapshot.f.lid!==lap.lid)return;
  if(assistant.review(r,lap)&&!pending&&!pedals&&performance.now()-at<=180&&!remoteActive())ask('result');
 }
 function present(){
  title.textContent=phrase(['Примеры голосовых команд','Приклади голосових команд','Voice command examples']);
  examples.textContent=phrase([
   'После обращения скажи «Включи тренера», «Тише», «Режим стабильности», «Только педали», «Верни подсказки», «Начни запись», «Останови запись».\nВ заезде спроси «Где теряю время?», затем «Почему?» или «Помоги там». Можно сказать «Тренируй поворот четыре». Сравню три новых проезда с предыдущим. Нужен разбор поворотов.',
   'Після звернення скажи «Увімкни тренера», «Тихіше», «Режим стабільності», «Тільки педалі», «Поверни підказки», «Почни запис», «Зупини запис».\nУ заїзді спитай «Де втрачаю час?», потім «Чому?» або «Допоможи там». Можна сказати «Тренуй поворот чотири». Порівняю три нові проїзди з попереднім. Потрібен розбір поворотів.',
   'After the wake word say “Enable coach”, “Quieter”, “Consistency mode”, “Pedals only”, “Restore calls”, “Start recording” or “Stop recording”.\nWhile driving ask “Where am I losing time?”, then “Why?” or “Help me there”. Or say “Practice turn four”. I compare the next three passes with the previous one. Turn analysis must be on.'
  ]);
  examples.textContent+='\n'+phrase([
   '«Дай полную сводку», «Как пройти следующий поворот?», «Переключи на стратегию Б» (если план доступен). «Молчи один круг» оставляет педали. «Говори раньше» или «Говори позже» сдвигает команды педалей на 25 мс за шаг, максимум на 100 мс в этом заезде.',
   '«Дай повне зведення», «Як пройти наступний поворот?», «Перемкни на стратегію Б» (якщо план доступний). «Мовчи одне коло» залишає підказки педалей. «Говори раніше» або «Говори пізніше» зсуває команди педалей на 25 мс за крок, щонайбільше на 100 мс у цьому заїзді.',
   '“Full summary”, “How do I take the next turn?”, “Switch to strategy B” (if available). “Quiet for one lap” keeps pedal calls. “Speak earlier” or “Speak later” shifts pedal calls by 25 ms per step, up to 100 ms for this session.'
  ]);
  $('question').setAttribute('aria-label',HomecatLocale.choose('Вопрос','Запитання'));
  if(!$('keyword').checked)$('micStatus').textContent=phrase(labelsMic.off);
  root.querySelectorAll('[data-ru]').forEach(el=>el.textContent=HomecatLocale.choose(el.dataset.ru,el.dataset.uk));
  root.querySelectorAll('[data-question]').forEach(el=>el.textContent=phrase(labels[el.dataset.question]));
 }
 function ask(k){
  rec.stop();
  if(!active()||!snapshot||performance.now()-at>180)return show('offline');
  const id=++revision,{f}=snapshot,plan=snapshot.strategy?.revision;
  const calculate=()=>assistant.answer(k,snapshot,context(k))||PilotQuestions.answer(k,snapshot);
  const [key,n,add,range]=calculate();
  const reach=k==='fuel'&&key!=='missing'?PilotQuestions.answer('range',snapshot)[1]:range;
  const distance=['finish','estimate','timeleft'].includes(key);
  const prefix=distance?phrase(labels.finish)+': '+(key==='estimate'?'≈':''):'';
  const unit=()=>{
   if(key==='timeleft')return phrase(['мин','хв']);
   if(document.documentElement.lang==='en')return n===1?'lap':'laps';
   const last=n%100>=11&&n%100<=14?0:n%10;
   return last===1?phrase(['круг','коло']):last>=2&&last<=4?phrase(['круга','кола']):phrase(['кругов','кіл']);
  };
  const value=['last','best','forecast','pace','ideal'].includes(key)?PilotQuestions.lapTime(n):String(n);
  const local=v=>document.documentElement.lang==='en'?String(v):String(v).replace('.',',');
  let text=distance?prefix+n+' '+unit():phrase(PilotAnswers[key]).replace('{n}',local(value));
  if(key==='summary')text=text.replace('{add}',local(PilotQuestions.lapTime(add))).replace('{reach}',local(range));
  else if(reach!=null)text+=' '+phrase(PilotAnswers.range).replace('{n}',local(reach));
  $('answer').textContent=text;
  if(!enabled||session.silent())return;
  const matches=()=>{
   const [answer,number,extra,r]=calculate();
   return key===answer&&n===number&&extra===add&&range===r&&
     (k!=='fuel'||key==='missing'||reach===PilotQuestions.answer('range',snapshot)[1]);
  };
  const valid=()=>id===revision&&active()&&snapshot?.f.sid===f.sid&&snapshot.f.lid===f.lid&&
    snapshot.strategy?.revision===plan&&performance.now()-at<=180&&
    matches();
  const deadline=pending?.until??performance.now()+12000;
  pending={k,valid,until:deadline,id,f,plan,retry:performance.now()+1000};
  const url=api+'audio/answer'+voiceQuery()+'&'+new URLSearchParams({sid:f.sid,code:key,n:n??0,
    ...(add==null?{}:{add}),...(reach==null?{}:{reach})});
  if(distance&&n>(key==='timeleft'?1440:200)){pending=null;return}
  enqueueAdvice(distance?key+n:'ask'+id,'question',text,f,valid,deadline-performance.now(),null,
    {load:distance?undefined:()=>audioBuffer(url,6000),started:()=>{if(pending?.id===id)pending=null}});
 }
 function frame(m,age){
  if(!active()||m.source!=='live'||m.state!=='running'||!m.f?.sid||m.f.finished){
   if(snapshot&&active()&&m.state==='pause'&&m.f?.sid===snapshot.f.sid){at=-Infinity;return}
   if(snapshot)clearSession();
   return;
  }
  if(snapshot&&(snapshot.f.sid!==m.f.sid||snapshot.f.car!==m.f.car))clearSession();
  if(age>180){at=-Infinity;return}
  snapshot=m;at=performance.now()-age;session.frame(m);
  const p=pending;
  if(p){
   if(performance.now()>=p.until||p.f.lid!==m.f.lid||p.plan!==m.strategy?.revision){pending=null;revision++}
   else if(at>=p.retry&&!p.valid())ask(p.k);
  }
 }
 for(const k of Object.keys(labels)){
  const b=document.createElement('button');b.dataset.question=k;
  b.onclick=()=>dispatch(k);$('fastQuestions').append(b);
 }
 $('askForm').onsubmit=e=>{e.preventDefault();receive($('question').value);$('question').value=''};
 $('askMic').onclick=()=>{
  wakeWord.cancelPress();
  if(rec.active()){rec.stop();show('empty');return}
  if(!active())return show('offline');
  if(current||priority)return show('busy');
  pending=null;revision++;show('listening');
  rec.start(document.documentElement.lang==='en'?'en-US':uk()?'uk-UA':'ru-RU',$('askNetwork').checked);
 };
 $('queries').onchange=()=>{$('askBody').hidden=!active();reset()};
 $('askNetwork').onchange=()=>rec.stop();
 const closeMic=()=>{rec.stop();wakeWord.cancelPress()};
 root.ontoggle=()=>{if(!root.open)closeMic()};
 $('raceSettings').addEventListener('close',closeMic);
 document.addEventListener('visibilitychange',()=>{if(document.hidden||window.mobileInBackground)background()});
 new MutationObserver(()=>{reset();present()}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 present();
 return {frame,reset,remote,review,background,quietLap:session.silent,timingOffset:session.offset,
  pedalsOnly:()=>pedals&&!!trainer,stop:()=>{wakeWord.mute();if(rec.active()){rec.stop();show('busy')}}};
}

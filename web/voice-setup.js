'use strict';
// Each device/language keeps only confirmed call signs and, on Android,
// compact acoustic features. Never save microphone samples or questions.
const VoiceSetup=(()=>{
 const presets={
  engineer:[['Инженер'],['Інженере','Інженер','Інженера'],['Engineer']],
  coach:[['Тренер'],['Тренер','Тренере'],['Coach','Trainer']],
  jarvis:[['Джарвис'],['Джарвіс','Джарвис'],['Jarvis']]
 };
 const index=lang=>({uk:1,en:2})[lang]||0;
 const clean=s=>String(s).trim().toLowerCase().replace(/\s+/g,' ');
 const unsafe=/^(?:[гґ]а[зс]|тормоз|гальм|швидк|скорост|увім|ввім|відкл|вимк|вкл|выкл|откл|поворот|позиц|топлив|пальн|коло|круг|громче|тише|тихіше|запис|зупин|пауза|начни|удал|сброс|выход|ответ|скільки|сколько|план|стоп|stop|start|enable|disable|begin|switch|turn|record|brake|throttle|fuel|speed|volume|radio|pause|delete|reset|position|time|lap|more|less|[а-яёіїєґa-z]$)/u;
 function valid(s,lang){
  if(typeof s!=='string'||s.length>24)return false;
  const text=clean(s);
  const pattern=lang==='en'?/^[a-z]+(?: [a-z]+)?$/:/^[а-яёіїєґ]+(?: [а-яёіїєґ]+)?$/u;
  return pattern.test(text)&&text.replace(' ','').length>=4&&
   !text.split(' ').some(w=>unsafe.test(w)||/(.)\1\1/u.test(w));
 }
 function near(value,base,lang){
  if(!valid(value,lang)||!valid(base,lang))return false;
  const fold=s=>clean(s).replace(' ','').replace(/і/g,'и').replace(/ё/g,'е');
  const a=fold(value),b=fold(base);
  if(a[0]!==b[0])return false;
  // Edit distance only applies to supervised samples. In a live race
  // the gate always requires an exact match with a confirmed phrase.
  let row=Array.from({length:b.length+1},(_,j)=>j);
  for(let i=0;i<a.length;i++){
   const next=[i+1];
   for(let j=0;j<b.length;j++)next.push(Math.min(next[j]+1,row[j+1]+1,row[j]+Number(a[i]!==b[j])));
   row=next;
  }
  return row.at(-1)<=Math.min(2,Math.floor((b.length+1)/4));
 }
 function defaults(kind,lang){
  return Object.hasOwn(presets,kind)?presets[kind][index(lang)]:[];
 }
 function profile(lang,raw={}){
  const kind=raw?.kind==='custom'&&valid(raw.custom,lang)?'custom':
   Object.hasOwn(presets,raw?.kind)?raw.kind:'engineer';
  const custom=kind==='custom'?clean(raw.custom):'';
  const labels=custom?[custom]:defaults(kind,lang);
  const samples=Array.isArray(raw?.samples)?raw.samples.filter(s=>labels.some(name=>near(s,name,lang))).slice(0,5).map(clean):[];
  const checkPattern=globalThis.CallPattern?.valid;
  const templates=checkPattern&&Array.isArray(raw?.templates)?raw.templates.slice(0,5)
    .filter(value=>typeof value==='string'&&checkPattern(value)):[];
  if(templates.length<3)templates.length=0;
  return {kind,custom,samples,templates,label:labels[0],names:[...new Set([...labels.map(clean),...samples])]};
 }
 function mount(actions){
  const keyword=document.getElementById('keyword'),label=keyword.closest('label');
  const box=label.parentElement,help=box.querySelector('p'),toggle=label.querySelector('span');
  for(const e of [help,toggle]){delete e.dataset.ru;delete e.dataset.uk}
  const edit=document.createElement('div');edit.id='voiceSetup';edit.translate=false;
  edit.style.cssText='display:grid;gap:10px;min-width:0;overflow-wrap:anywhere';
  box.insertBefore(edit,label);
  const note=document.createElement('p');note.setAttribute('role','status');
  note.style.cssText='font-size:.92em;overflow-wrap:anywhere;margin:.5em 0';
  box.append(note);
  const locale=()=>document.documentElement.lang;
  let config,lang,session=null,timeout=null,loaded=false,prevNotice='',remove=false;
  const tr=(...a)=>a[index(lang)];
  const key=()=> 'apex.callSign.'+lang;
  const fields=(parent,tag,id,text)=>{
   const e=document.createElement(tag);e.id=id;e.textContent=text||'';
   if(tag==='button')e.type='button';
   e.style.cssText='min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere';
   parent.append(e);return e;
  };
  function show(s){
   if(note.textContent!==s)note.textContent=s;
  }
  const acoustic=()=>actions.native()&&!!globalThis.CallPattern;
  function sync(){
   actions.patterns(acoustic()&&(session?.mode==='train'||config.templates.length>0));
  }
  function reset(){
   clearTimeout(timeout);session=null;actions.reset();remove=false;
   sync();show('');
  }
  function save(next){
   reset();config=profile(lang,next);
   sync();
   const {kind,custom,samples,templates}=config;
   let ok=true;
   try{localStorage.setItem(key(),JSON.stringify({kind,custom,samples,templates}))}catch{ok=false}
   render();
   if(!ok)show(tr('Изменено до закрытия страницы.','Змінено до закриття сторінки.','Saved for this page only.'));
   actions.refresh();
  }
  function read(){
   lang=locale();
   let value;
   try{value=JSON.parse(localStorage.getItem(key()))}catch{}
   config=profile(lang,value);
   reset();render();
  }
  function render(){
   edit.replaceChildren();
   const caption=fields(edit,'label','wakeTitle',tr('Имя для вызова','Ім’я для виклику','Wake name'));
   caption.htmlFor='wakeName';
   const choice=fields(edit,'select','wakeName');
   for(const kind of [...Object.keys(presets),'custom']){
    const name=kind==='custom'?tr('Своё имя','Власне ім’я','Custom name'):defaults(kind,lang)[0];
    choice.add(new Option(name,kind));
   }
   choice.value=config.kind;
   const custom=fields(edit,'input','wakeCustom');custom.maxLength=24;
   custom.placeholder=tr('Например, Штурман','Наприклад, Штурман','For example, Captain');
   custom.setAttribute('aria-label',tr('Своё имя','Власне ім’я','Custom name'));
   custom.value=config.custom;
   const apply=fields(edit,'button','wakeApply',tr('Применить имя','Застосувати ім’я','Apply name'));
   custom.hidden=apply.hidden=config.kind!=='custom';
   choice.onchange=()=>{
    if(choice.value!=='custom')return save({kind:choice.value});
    custom.hidden=apply.hidden=false;custom.focus();
   };
   apply.onclick=()=>{
    if(valid(custom.value,lang)){
     if(clean(custom.value)!==config.custom)save({kind:'custom',custom:custom.value});
    }else show(tr('Введите имя из 4–24 букв, без команд и цифр.','Введи ім’я з 4–24 літер, без команд і цифр.','Use 4–24 letters, no commands or digits.'));
   };
   toggle.textContent=tr('Слушать','Слухати','Listen for')+' «'+config.label+'»';
   help.textContent=tr('После имени задайте вопрос за 8 секунд.','Після імені постав запитання за 8 секунд.','Ask within 8 seconds of the wake name.')+' '+
    (actions.native()?tr('Микрофон работает и при блокировке. При первом запуске модель загрузится на телефон (45 МБ).','Мікрофон працює й після блокування. Перший запуск завантажить модель на телефон (73 МБ).','Microphone stays active when locked. First use downloads a 40 MB model to your phone.'):
    tr('Оставьте пульт на экране. При первом запуске модель загружается на сервер и пульт (около 45 МБ).','Залиш пульт на екрані. Під час першого запуску модель завантажується на сервер і пульт (близько 73 МБ).','Keep the remote open. First use downloads the model to your server and remote (about 40 MB).'));
   const options=fields(edit,'details','wakeOptions');
   fields(options,'summary','wakeSummary',tr('Обучить и проверить','Навчити й перевірити','Train and test')+' · '+Math.max(config.samples.length,config.templates.length)+'/5');
   fields(options,'p','wakePrivacy',tr(
    'Включите прослушивание ниже. Произнесите только имя 3–5 раз с паузами. Сохраняются варианты распознавания на этом устройстве. Запись голоса не хранится. Вызвать инженера сможет любой. При смене имени примеры сбрасываются.',
    'Увімкни прослуховування нижче. Вимов лише ім’я 3–5 разів з паузами. На пристрої залишаються варіанти розпізнавання без запису голосу. Викликати інженера може кожен. Зміна імені скидає приклади.',
    'Enable listening below. Say just the name 3–5 times with pauses. Only recognized variants are kept locally. No voice recordings. Anyone can activate it. Changing names clears examples.'));
   if(acoustic())fields(options,'p','wakeAcoustic',tr(
    'На Android после подтверждения сохраняются также звуковые признаки имени. Это не проверка личности. Если имя не распознано текстом, произнесите его отдельно, затем дождитесь «Слушаю вопрос». Удаление примеров стирает и признаки.',
    'На Android після підтвердження також зберігаються звукові ознаки імені. Це не перевірка особи. Якщо ім’я не розпізнається текстом, вимов його окремо й дочекайся «Слухаю запитання». Видалення прикладів стирає й ознаки.',
    'Android also saves acoustic features of the name after confirmation. This cannot identify a speaker. For a name missing from the dictionary, say the name alone, then wait for the listening indicator. Clearing examples removes these features too.'));
   if(config.samples.length)fields(options,'p','wakeExamples',config.samples.join(' · '));
   const buttons=fields(options,'div','wakeActions');buttons.style.cssText='display:grid;gap:8px';
   const action=(id,text,click)=>{const b=fields(buttons,'button',id,text);b.onclick=click;return b};
   const start=mode=>{
    if(!loaded)return show(tr('Сначала включите прослушивание и дождитесь готовности.','Спочатку ввімкни прослуховування й дочекайся готовності.','Enable listening and wait until ready.'));
    reset();session={mode,samples:[],templates:[]};sync();render();
    show(tr('Скажите только имя','Вимов лише ім’я','Say only the name')+' «'+config.label+'»');
    timeout=setTimeout(()=>{reset();render()},mode==='test'?12000:60000);
   };
   options.open=!!session||remove;
   options.addEventListener('toggle',()=>{if(!options.open&&options.isConnected&&(session||remove)){reset();render()}});
   if(session){
    if(session.mode==='train'){
     fields(buttons,'output','wakeSamples',session.samples.length+'/5 · '+session.samples.join(' · '));
     action('wakeKeep',tr('Сохранить примеры','Зберегти приклади','Save examples'),()=>save({...config,samples:session.samples,templates:session.templates})).disabled=session.samples.length<3;
    }
    action('wakeCancel',tr('Отмена','Скасувати','Cancel'),()=>{reset();render()});
   }else{
    action('wakeTrain',tr('Обучить имени','Навчити імені','Train wake name'),()=>start('train'));
    action('wakeTry',tr('Проверить имя','Перевірити ім’я','Test wake name'),()=>start('test'));
    if(config.samples.length||config.templates.length)action('wakeClear',tr('Удалить примеры','Видалити приклади','Clear examples'),()=>save({...config,samples:[],templates:[]}));
    if(actions.native())action('wakeRemove',remove?tr('Подтвердить удаление всех моделей','Підтвердити видалення всіх моделей','Confirm removal of all models'):
     tr('Удалить модели распознавания','Видалити моделі розпізнавання','Delete recognition models'),()=>{
      if(!remove){remove=true;render();return}
      reset();actions.remove();render();
     });
   }
  }
  function sample(text,partial,confidence,pattern,matched){
   if(!session)return false;
   if(partial||!text.trim()&&!pattern)return true;
   if(document.hidden||window.mobileInBackground){reset();render();return true}
   const value=clean(text);
   if(session.mode==='test'){
    // No live intent may be dispatched during the test.
    reset();render();
    show(matched||config.names.includes(value)&&!(confidence<.60)?tr('Имя распознано.','Ім’я розпізнано.','Name recognized.'):
     tr('Имя не распознано.','Ім’я не розпізнано.','Name not recognized.'));
   }else{
    const {samples,templates}=session;
    const recognized=!(confidence<.65)&&defaultsForTraining().some(n=>near(value,n,lang));
    const count=acoustic()?templates.length:samples.length;
    if(count>=5)return true;
    // An out-of-vocabulary wake name can produce no transcript at all.
    // Only a supervised cluster of similar acoustic examples is eligible.
    // Never turn unverified spelling into an extra text command prefix.
    const acceptable=acoustic()?globalThis.CallPattern.valid(pattern)&&
      (recognized||!value||value.length<=24&&value.split(' ').length<=2&&
       !value.split(' ').some(w=>unsafe.test(w)||/[^a-zа-яёіїєґ]/u.test(w)))&&
      templates.filter(other=>globalThis.CallPattern.similar(pattern,other)).length>=Math.min(2,count):recognized;
    if(!acceptable){
     show(tr('Повторите только имя с той же интонацией.','Повтори лише ім’я з тією ж інтонацією.','Repeat only the name with the same intonation.'));
     return true;
    }
    if(acoustic())templates.push(pattern);
    if(recognized)samples.push(value);
    edit.querySelector('#wakeSamples').textContent=(count+1)+'/5 · '+samples.join(' · ')+
     (templates.length?' · '+tr('Звуковых образцов','Звукових зразків','Acoustic samples')+' '+templates.length:'');
    edit.querySelector('#wakeKeep').disabled=count+1<3;
    show(count+1<3?tr('Повторите имя.','Повтори ім’я.','Repeat the name.'):tr('Проверьте варианты и сохраните.','Перевір варіанти й збережи.','Check the variants and save.'));
   }
   return true;
  }
  function defaultsForTraining(){
   return config.custom?[config.custom]:defaults(config.kind,lang);
  }
  function status(code,percent){
   loaded=['ready','armed','heard'].includes(code);
   if(!loaded&&code!=='busy'&&session){reset();render()}
   const message={
    download:tr('Загрузка модели…','Завантаження моделі…','Downloading model…')+(Number.isFinite(percent)?' '+percent+'%':''),
    hot:tr('Пауза из-за нагрева.','Пауза через нагрівання.','Paused due to heat.'),
    permission:tr('Разрешите доступ к микрофону в Android.','Дозволь доступ до мікрофона в Android.','Allow microphone access in Android.'),
    removed:tr('Модели удалены.','Моделі видалено.','Models deleted.'),
    blocked:tr('Установите модель вне заезда.','Встанови модель поза заїздом.','Install the model outside a race.'),
    error:actions.native()?tr('Проверьте микрофон и интернет для загрузки.','Перевір мікрофон та інтернет для завантаження.','Check the microphone and the download connection.'):
      tr('Проверьте HTTPS и установку модели на сервере.','Перевір HTTPS і встановлення моделі на сервері.','Check HTTPS and model installation on the server.')
   }[code];
   if(message||prevNotice===note.textContent)show(message||'');
   prevNotice=message||'';
  }
  read();
  new MutationObserver(read).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  for(const [root,event] of [[document,'visibilitychange'],[document.getElementById('raceSettings'),'close'],[document.getElementById('askPanel'),'toggle']])
   root?.addEventListener(event,()=>{if((event!=='toggle'||!root.open)&&(session||remove)){reset();render()}});
  return {sample,status,render,sync,config:()=>config};
 }
 return {mount,profile,valid,near};
})();
if(typeof module!=='undefined')module.exports=VoiceSetup;

'use strict';
// The microphone never sends text to the relay. Only a bounded intent or an
// exact, reversible control command may cross the local radio boundary.
globalThis.PilotCommands=(()=>{
 const actions=new Map();
 function define(key,words){for(const phrase of words.split('|'))actions.set(phrase,key)}
 for(const [name,targets] of Object.entries({
  coach:['тренера','тренера','coach'],engineer:['инженера','інженера','engineer'],
  spotter:['споттера','споттера','spotter'],record:['запись радио','запис радіо','recording']
 })){
  for(const [v,ru,uk,en] of [['On','включи','увімкни','on'],['Off','выключи','вимкни','off']]){
   const [a,b,c]=targets;
   define(name+v,ru+' '+a+'|'+uk+' '+b+'|turn '+en+' '+c+'|turn '+en+' the '+c+'|'+c+' '+en);
   if(v==='On')define(name+v,'ввімкни '+b+'|enable '+c+'|enable the '+c);
   else define(name+v,'отключи '+a+'|disable '+c+'|disable the '+c);
  }
 }
 define('spotterOn','включи спотера|увімкни спотера|ввімкни спотера');
 define('spotterOff','выключи спотера|вимкни спотера');
 define('recordOn','начни запись|запиши радио|начать запись радио|почати запис радіо|почни запис|почни запис радіо|start recording|start radio recording');
 define('recordOff','останови запись|остановить запись радио|зупини запис|зупини запис радіо|зупинити запис радіо|stop recording|stop radio recording');
 define('speed','режим скорости|тренировка скорости|режим швидкості|тренування швидкості|speed mode|speed training');
 define('stable','режим стабильности|тренировка стабильности|режим стабільності|тренування стабільності|consistency mode|stability mode|consistency training');
 define('louder','громче|голосніше|говори громче|говори голосніше|louder|speak louder|volume up');
 define('quieter','тише|тихіше|говори тише|говори тихіше|quieter|speak softer|volume down');
 define('important','только важное|только важные сообщения|тільки важливе|тільки важливі повідомлення|лише важливе|important only|important messages only');
 define('all','все сообщения|всі повідомлення|усі повідомлення|all messages');
 define('pedals','только педали|только тормоз и газ|только газ и тормоз|только торможение и газ|тільки педалі|тільки гальмо і газ|тільки газ і гальмо|тільки гальмування і газ|лише гальмо і газ|pedals only|brake and throttle only|throttle and brake only');
 define('restore','верни все подсказки|верни подсказки|поверни всі підказки|поверни підказки|поверни усі підказки|restore all calls|restore all hints|restore calls');
 define('endTask','закончи упражнение|останови задание|заверши упражнение|заверши вправу|зупини завдання|закінчи вправу|stop exercise|end exercise|cancel drill');
 define('result','результат упражнения|как успехи|результат задания|результат вправи|як успіхи|результат завдання|exercise result|drill result|how did i do');
 define('helpHere','помоги мне там|тренируем его|помоги там|допоможи мені там|тренуємо його|допоможи там|help me there|practice it|train there');
 define('whyLoss','почему|чому|почему так|чому так|why|why is that');
 define('repeat','повтори|ще раз|еще раз|repeat|say again');
 const numbers=new Map();
 const add=(i,s)=>s.split(' ').forEach(x=>numbers.set(x,i));
 ['один перший першого першому первом первый первого one first','два другий другого другому второй второго втором two second',
  'три третій третього третьому третий третьего третьем three third','чотири четвертий четвертого четвертому четыре четвертый четвертом four fourth',
  'пять пятый пятого пятому пятом пятий five fifth','шість шостий шостого шостому шесть шестой шестого шестом six sixth',
  'сім сьомий сьомого сьомому семь седьмой седьмого седьмом seven seventh','вісім восьмий восьмого восьмому восемь восьмой восьмом eight eighth',
  'девять девятый девятого девятому девятом девятий nine ninth','десять десятый десятого десятому десятом десятий ten tenth',
  'одинадцять одиннадцать eleven','дванадцять двенадцать twelve','тринадцять тринадцать thirteen',
  'чотирнадцять четырнадцать fourteen','пятнадцять пятнадцать fifteen','шістнадцять шестнадцать sixteen',
  'сімнадцять семнадцать seventeen','вісімнадцять восемнадцать eighteen','девятнадцять девятнадцать nineteen',
  'двадцять двадцать twenty'].forEach((s,i)=>add(i+1,s));
 function number(s){
  if(/^[1-9]\d?$/.test(s))return Number(s);
  if(numbers.has(s))return numbers.get(s);
  const [t,u,extra]=s.split(' ');
  if(!extra&&numbers.get(t)===20&&numbers.get(u)<=9)return 20+numbers.get(u);
  return null;
 }
 function classify(raw){
  if(typeof raw!=='string'||!raw.length||raw.length>160)return null;
  const q=raw.toLowerCase().replace(/[’'ʼ]/g,'').replace(/ё/g,'е')
   .replace(/[^a-zа-яіїєґ0-9]+/gu,' ').trim().replace(/^(?:будь ласка|пожалуйста|please) /,'');
  if(actions.has(q))return actions.get(q);
  // Avoid treating negatives, compound commands, or incidental mentions as actions.
  if(/(?:^| )(?:не|нет|ні|no|dont|not|never)(?: |$)/.test(q))return null;
  const task=/^(?:тренируй|отработай|тренируем|тренуємо|тренуй|відпрацюй|потренуй|train|practice|practise|work on)(?: the)? (.+)$/.exec(q);
  const turn=/^(?:поворот|turn|corner|зона|zone)(?: номер| number)? (.+)$/.exec(task?.[1]||'')||
   /^(.+) (?:поворот|turn|corner)$/.exec(task?.[1]||'');
  if(task)return turn&&number(turn[1])?'train'+number(turn[1]):null;
  if(/поворот|зон[аеіу]|\b(?:turn|corner|zone)\b/.test(q)){
   const found=q.replace(/(?:двадцать|двадцять|twenty) (\S+)/g,(both)=>number(both)||both).split(' ').map(number).filter(Boolean);
   if(found.length>1)return null;
   const n=found[0]||'';
   if(/скорост|швидкіс|вход|вх[оі]д|вході|speed|entry/.test(q))return 'entry'+n;
   if(/время|час|time/.test(q))return 'time'+n;
   if(/разниц|різниц|дельт|gap|delta/.test(q))return 'gap'+n;
   if(/почему|чому|помил|ошиб|why|how|як краще|как лучше/.test(q))return 'reason'+n;
  }
  if(/(?:хватит|вистачить|достатньо).*(?:бензин|топлив|пальн|палив).*ф[иі]н[иі]ш|(?:бензин|топлив|пальн|палив).*(?:вистачить|хватит).*ф[иі]н[иі]ш|\benough (?:fuel|gas).*finish\b/.test(q))return 'enough';
  if(/расход|витрат[аиу] (?:бензин|пальн|палив)|fuel consumption|fuel burn/.test(q))return 'fuelrate';
  if(/прогноз (?:круга|кола|времени|часу)|lap (?:forecast|prediction)|predicted lap/.test(q))return 'forecast';
  if(/сравни|порівняй|compare/.test(q)&&/круг|кол[ао]|кіл|lap/.test(q))return 'compare';
  if(/(?:динаміка|динамика|падає|падает|теряю|втрачаю|покращив|улучшил).*темп|pace trend|getting faster|slowing down/.test(q))return 'trend';
  if(/(?:^| )темп(?: |$)|\bpace\b/.test(q))return 'pace';
  return null;
 }
 const controls=new Set(['coachOn','coachOff','spotterOn','spotterOff','engineerOn','engineerOff',
  'recordOn','recordOff','speed','stable','louder','quieter','important','all','pedals','restore']);
 const temporary=new Set(['speed','stable','louder','quieter','important','all','pedals','restore']);
 const reliable=row=>row&&!row.reason&&row.quality>=.6&&row.quality<=1;
 const rounded=v=>Math.round(v*10)/10;
 const delta=(ms,win,loss)=>Math.abs(ms)<50?['sameTime']:[ms<0?win:loss,rounded(Math.abs(ms)/1000)];
 function create(){
  let last=null,report=null,task=null;
  function reset(){last=report=task=null}
  function review(r,lap){
   if(!r||r.sid!==lap.sid||r.car!=null&&r.car!==lap.car||r.mode!==lap.mode||lap.end)return;
   const context=JSON.stringify([lap.sid,lap.car,r.config,r.reference,r.mode,r.input,r.surface,r.tyres]);
   if(task&&task.context!==context)task=null;
   const rows=new Map();
   if(reliable(r))for(const row of r.rows||[]){
    if(row.kind==='corner'&&reliable(row)&&row.ms>0&&row.ref_ms>0)rows.set(row.n,row);
   }
   report={context,rows,lap,r};
   if(!task||task.done||task.seen===r.lid)return false;
   const row=rows.get(task.n);
   if(!row||task.source!==row.source)return false;
   task.seen=r.lid;task.times.push(row.ms);
   if(task.times.length===3){
    task.done=delta(task.times.slice().sort((a,b)=>a-b)[1]-task.before,'taskFaster','taskSlower');
    return true;
   }
   return false;
  }
  function valid(m,c){
   const f=m.f,r=report?.r,lap=report?.lap;
   return r&&lap.sid===f.sid&&lap.car===f.car&&lap.lid===f.lid&&lap.lap===f.lap&&
     c.reference===r.reference&&c.mode===r.mode&&c.surface===r.surface&&c.input===r.input&&
     (!r.tyres||!m.stint||r.tyres[0]===m.stint.front&&r.tyres[1]===m.stint.rear);
  }
  function resolve(k,m,t,c){
   const f=m.f,remember=last&&last.sid===f.sid&&last.car===f.car&&last.until>t;
   if(k==='repeat')return remember?last.key:null;
   if(k==='whyLoss'&&remember&&['pit','to','add','target','why'].includes(last.key))k='why';
   if(k==='whyLoss'&&!remember)return null;
   if(k==='helpHere'&&!remember)return null;
   const match=/^(entry|time|gap|reason|train|whyLoss|helpHere)(\d{1,2})?$/.exec(k);
   let zone=k==='loss'?m.lossZone:null;
   if(match){
    zone=Number(match[2])||(remember?last.zone:null);
    if(!zone)return null;
    k=({whyLoss:'reason',helpHere:'train'}[match[1]]||match[1])+zone;
    if(k.startsWith('train')){
     const row=valid(m,c)&&report.rows.get(zone);
     if(!row||!c.ready)return 'missing';
     task={context:report.context,n:zone,before:row.ms,source:row.source,times:[],seen:report.r.lid};
    }
   }
   if(k==='endTask'){task=null;return k}
   if(k)last={key:k,zone,sid:f.sid,car:f.car,until:t+18000};
   return k;
  }
  function answer(k,m,c){
   const f=m.f;
   if(k==='missing')return ['missing'];
   if(k==='endTask')return ['taskOff'];
   if(k==='result')return !task||!valid(m,c)?['missing']:task.done||['taskLeft',3-task.times.length];
   if(k==='compare')return f.last>0&&f.best>0?delta(f.last-f.best,'lapFaster','lapSlower'):['clean'];
   if(k==='forecast')return m.estimatedLap>0?['forecast',rounded(m.estimatedLap/1000)]:['missing'];
   if(k==='pace')return c.stats?.pace>0?['pace',c.stats.pace]:['needPace'];
   if(k==='trend')return c.stats?.trend?[c.stats.trend]:['noTrend'];
   if(k==='fuelrate'){
    const p=m.plan;
    return p?.sid===f.sid&&p.lap===f.lap&&p.samples>=3&&p.rate>0&&f.capacity>0&&
     !m.fuelMetrics?.constant&&Number.isFinite(p.rate)&&p.rate<=f.capacity?
     ['burnP',rounded(100*p.rate/f.capacity)]:['missing'];
   }
   if(k==='enough'){
    const balance=c.distance?.balance;
    return !Number.isFinite(balance)?['missing']:[balance>=0?'enoughFuel':'needFuel'];
   }
   const match=/^(train|entry|gap|time|reason)(\d+)$/.exec(k);
   if(!match)return null;
   const n=Number(match[2]),row=valid(m,c)&&report.rows.get(n);
   if(!row)return ['missing'];
   if(match[1]==='train')return task?.n===n&&!task.done?['task',n]:['missing'];
   if(match[1]==='entry')return row.ref?.entry_kmh>0?['entry',Math.round(row.ref.entry_kmh)]:['missing'];
   if(match[1]==='gap')return delta(row.ms-row.ref_ms,'areaFaster','areaSlower');
   if(match[1]==='time')return ['areaTime',rounded(row.ms/1000)];
   const d=row.delta;
   if(row.confirmations>=3&&Number.isFinite(d?.gas_m)&&Math.abs(d.gas_m)>=2)
    return [d.gas_m>0?'gasLater':'gasSooner',Math.round(Math.abs(d.gas_m))];
   if(row.confirmations>=3&&Number.isFinite(d?.brake_m)&&Math.abs(d.brake_m)>=2)
    return [d.brake_m>0?'brakeLater':'brakeSooner',Math.round(Math.abs(d.brake_m))];
   return delta(row.ms-row.ref_ms,'areaFaster','areaSlower');
  }
  return {reset,review,resolve,answer};
 }
 return {classify,controls,temporary,create};
})();
if(typeof module!=='undefined')module.exports=globalThis.PilotCommands;

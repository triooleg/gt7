'use strict';
// One shadow tree and one set of live controls. Only the fuel button changes parent.
function createDashboard({root,q,put,refresh,fmt}){
 const diagnostics=document.getElementById('diagnostics');
 const status=document.createElement('output');
 status.style.display='block';
 diagnostics?.append(status);
 let lastStatus='';
 const main=root.querySelector('main'),names=root.querySelector('.names'),footer=root.querySelector('footer');
 const select=document.getElementById('panelMode31'),auto=document.getElementById('auto31');
 const fuel=q('fuelPanel'),parent=fuel.parentNode,style=document.createElement('style');
 const key='hc80.dashboard.v1',extras=['ask31','place31','speedUnit31','note31','wait31','cost31'];
 let on=false,failed=false,rank,details='';
 const cards=[...main.querySelectorAll('section>article')];
 const num=Number.isFinite,number=v=>num(v)?String(Math.round(v*10)/10).replace('.',','):'—';
 const pedals={lift:'Сбрось газ',brake:'Тормози',soft:'Мягче',release:'Отпускай',gas:'Газ',full:'Полный газ'};
 const marks={brake:'До тормоза',soft:'До сброса',release:'До сброса',gas:'До газа',full:'До газа'};
 const set=(k,v)=>{if(main.dataset[k]!==v)main.dataset[k]=v};
 style.textContent=dashboardStyles;
 style.media='not all';root.append(style);
 function more(){
  put('moreText31',details);
  q('more31').showModal();
 }
 function interact(el,call){
  el.tabIndex=on?0:-1;
  if(on)el.setAttribute('role','button');else el.removeAttribute('role');
  el.onclick=on?call:null;
  el.onkeydown=on?e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();call()}}:null;
 }
 function configure(save){
  on=!failed&&select.value==='adaptive';
  auto.disabled=!on;
  style.media=on?'all':'not all';
  for(const k of extras)q(k).hidden=!on;
  if(on){
   set('screen','waiting');
   if(fuel.parentNode!==main)main.append(fuel);
  }else{
   if(fuel.parentNode!==parent)parent.append(fuel);
   for(const k of ['screen','phase','hidden'])delete main.dataset[k];
   q('arrow').hidden=false;
  }
  interact(names,more);interact(footer,more);
  if(!on){lastStatus='';status.textContent=''}
  if(save)try{localStorage.setItem(key,JSON.stringify({mode:select.value,auto:auto.checked}))}catch{}
  refresh();
 }
 function fallback(){
  if(failed)return;
  failed=true;select.value='classic';select.disabled=true;configure(false);
  console.warn('Apex Radio · классическая панель');
 }
 function paint(m,x,c,u){
  const {f,z,mark,pt}=x;
  // Only the most recent transition is retained, without session or vehicle identifiers.
  const reason=[c.screen,c.phase,c.reason].filter(Boolean).join(' · ');
  if(lastStatus!==reason){
   lastStatus=reason;
   status.textContent='UI · '+reason+' · '+Math.round(performance.now()-c.since)+' мс';
  }
  const screen=c.screen,corner=auto.checked&&screen==='corner'&&!!z;
  const action=screen==='corner'&&c.phase==='ACTION'&&x.action;
  const fresh=x.fresh&&screen!=='delay';
  const strategy=fresh&&!c.stalePlan?x.strategy:null;
  const source=m.source==='demo'?'ДЕМО':m.source==='replay'?'ПОВТОР':m.source==='live'?'LIVE':'GT7';
  set('screen',!auto.checked&&['pit','corner'].includes(screen)?'race':screen);
  set('phase',auto.checked?c.phase||'':'');
  set('hidden',cards.map((el,i)=>el.hidden?['time','speed','tyres'][i]:'').filter(Boolean).join(' '));
  if(!fresh||rank?.sid!==f.sid||rank?.position!==f.gridPosition||rank?.lap!==f.lap)rank=null;
  put('place31',rank?(rank.kind==='grid'?'Старт ':'P')+rank.position:'');
  q('lap').parentNode.dataset.long=rank||f.total>=100||f.lap>=100?'yes':'no';
  put('name',u.title||'Гоночный инженер');
  put('link',screen==='delay'?'Задержка':x.ok?source+(m.capture?.active?' ● ЗАП':num(m.hz)?' '+Math.round(m.hz):''):u.status);
  const wait={offline:['Нет связи','Восстанавливаю связь'],stale:['Задержка','Ожидаю свежие данные'],
   waiting:[m.state==='menu'?'Меню GT7':m.state==='unconfirmed'?'Проверка связи':'Ожидаю заезд',m.state==='menu'?'Начните заезд в GT7':'Ожидаю данные PS5'],
   pause:['Пауза','Вернитесь в гонку для продолжения'],finish:['Финиш','Прошлый · '+fmt(f.last)+'\nЛучший круг · '+fmt(f.best)]}[screen];
  details=[u.title,m.carName].filter(Boolean).join('\n');
  if(wait){
   put('waitSource31',source);put('waitTitle31',wait[0]);put('waitInfo31',wait[1]);
   put('waitAction31',screen==='finish'?'К анализу':'Настройки');
   q('wait31').dataset.finish=screen==='finish'?'yes':'no';
   details+='\n'+wait.join('\n');return;
  }
  let label='Гонка',cue=u.coachOn?'Тренер':'На трассе',note=u.coachOn&&!pt?'Ищу трассу':'';
  let first=['Запас',num(f.fuel)&&f.capacity>0?Math.round(f.fuel*100/f.capacity):'—','%'];
  let second=['Лучший',fmt(f.best),''];
  const pit=screen==='pit',r=x.refuel;
  const advice=strategy?.action||u.plan?.warning||m.approach||u.coachMessage;
  const summary=c.summary?.text;
  const short=t=>t&&t.length<=24?t:t?'Подробности':'';
  const cost=strategy||u.plan;
  const rate=strategy?strategy.rate:m.litres===true?cost?.rate:num(cost?.rate)&&f.capacity>0?100*cost.rate/f.capacity:null;
  const units=strategy?strategy.unit==='l'?' л':'%':m.litres===true?' л':'%';
  put('cost31',fresh&&num(rate)?'На круг · '+number(rate)+units:'');
  const pitLap=strategy?.chosen?.stops?.[0]?.lap||u.plan?.pit_lap;
  const plan=strategy?.plan_id?'План '+strategy.plan_id:'';
  const compact=[plan,pitLap>0?'Боксы · '+pitLap:''].filter(Boolean).join(' · ');
  put('strategyAction',compact||short(strategy?.action));
  q('strategyAction').hidden=!compact&&!strategy?.action;
  q('fuelTrack').hidden=false;
  if(screen==='delay'){
   cue='Задержка';note='Синхронизация';first=['GT7','—',''];
  }else if(pit){
   cue='Пит-лейн';note='';
   if(auto.checked){
    label=r?.plan_id?'План '+r.plan_id:'Боксы';
    const unit=r?.unit==='l'?'л':'%',delta=r?.unit==='l'?'л':'п. п.';
    note=c.phase==='SERVICE'?'Обслуживание':c.phase==='DONE'?'Итог':'';
    first=['Уровень',first[1],'%'];second=['Цель','—',''];
    if(r?.reason)note=r.reason==='capacity'?'Цель выше ёмкости':'Нет замера';
    else if(r){
     first=['Цель',number(r.target),unit];
     if(num(r.added))second=['Долито',number(r.added),delta];
     else if(num(r.add))second=['Добавить',number(r.add),delta];
     else second=['Уровень',num(f.fuel)?Math.round(100*f.fuel/f.capacity):'—','%'];
    }
   }
  }else if(corner){
   label='T'+z.n+' · '+z.side;
   cue=action?pedals[action.key]:z.side==='Правый'?'Вправо':'Влево';
   note=x.gear?'Передача '+x.gear:c.phase==='EXIT'?'Выезд':action?'': 'Подход';
   if(!action&&m.entryRisk?.zone===z.n)note='Вход ≈ +'+m.entryRisk.excess+' км/ч';
   first=[marks[mark?.key]||'Отметка',mark?'≈ '+Math.round(x.gap):'—',mark?'м':''];
   second=x.stationTime<=z.entry?['Вход',Math.round(z.v),'км/ч']:['Эталон',Math.round(pt[5]),'км/ч'];
  }else{
   if(action)cue=pedals[action.key];
   else if(u.plan?.status==='save')cue='Экономия';
   else if(u.plan?.status==='pit')cue='В боксы';
   else if(plan)cue=plan;
   note=short(summary||m.turnTime||advice||m.forecast||note);
   if(!action&&!summary&&!advice&&!m.turnTime&&m.economy?.text)note=short(m.economy.text);
   if(c.summary&&num(c.summary.added))note='Долито '+number(c.summary.added)+(c.summary.unit==='l'?' л':' п. п.');
   if(!action&&strategy?.action==='Мало топлива')cue='Мало топлива';
  }
  if(corner&&summary)put('cost31',num(c.summary.added)?'Долито '+number(c.summary.added)+(c.summary.unit==='l'?' л':' п. п.'):'Пит-стоп');
  q('arrow').hidden=!corner;
  if(!corner)q('distance').style.color='';
  q('zone').style.color=screen==='delay'||pit?'#ffb653':'#bdfe42';
  q('cue').style.color=action?.key==='lift'?'#ffb653':['brake','soft'].includes(action?.key)?'#ff695e':action?'#bdfe42':'#f6f8fa';
  q('cue').title=cue;
  put('zone',label);put('cue',cue);put('note31',note);
  for(const [ids,values] of [[['mark','distance','unit'],first],[['target','entry','units'],second]]){
   ids.forEach((k,i)=>put(k,values[i]));
  }
  details+=[label,cue,note,first.join(' '),second.join(' '),fresh&&advice,summary,pit&&r?.text,
   fresh&&m.economy?.text,fresh&&m.serviceSummary,fresh&&!pit&&u.active?.text].filter(Boolean).map(t=>'\n'+t).join('');
 }
 try{
  const pref=JSON.parse(localStorage.getItem(key));
  if(['classic','adaptive'].includes(pref?.mode))select.value=pref.mode;
  auto.checked=pref?.auto!==false;
 }catch{}
 if(globalThis.HOMECAT_CLASSIC===true||new URLSearchParams(location.search).get('panel')==='classic'){select.value='classic';select.disabled=true}
 select.onchange=auto.onchange=()=>configure(true);
 configure(false);
 return {enabled:()=>on,paint,fallback,position:e=>{if(Number.isInteger(e.position)&&e.position>0&&e.position<=64)
  rank={sid:e.sid,lap:e.lap,kind:e.kind,position:e.position}}};
}

const dashboardStyles=`
main #speedUnit31{white-space:nowrap}
#more31 p{white-space:pre-line;overflow-wrap:anywhere}
@media(max-width:365px){
 main #wheels b::after{font-size:9px}
 main #wheels svg{width:82%}
}
main #gear[data-shift=yes]{background:#bdfe42;color:#101709}
main #gear[data-shift=yes]::after{content:'↑';position:absolute;right:0;font-size:.36em}
main #gear{position:relative}
main #cue{overflow-wrap:anywhere}
main #fuelPanel small:empty{display:none}
/* One set of instruments shared with the classic view. */
:host{background:#070a0d;color:#f6f8fa;--green:#bdfe42;--blue:#6dcfff;--mut:#a5afb9;--red:#ff695e;overflow:auto}
main[data-screen]{
 --pad:clamp(10px,3vw,16px);--gap:8px;--speed:min(23vw,12vh);--gear:min(15vw,8vh);
 inset:0;margin:auto;max-width:1120px;height:100%; /* fixed host follows viewport rotations even on WebKit */
 padding:max(6px,env(safe-area-inset-top)) max(10px,env(safe-area-inset-right)) max(8px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
 font:600 clamp(12px,3.5vw,15px) Arial,sans-serif;font-variant-numeric:tabular-nums;
 gap:var(--gap);grid-template-columns:repeat(2,minmax(0,1fr));
 grid-template-rows:88px minmax(144px,1.15fr) minmax(156px,1fr) minmax(126px,.92fr);
 grid-template-areas:"head head" "hero hero" "time event" "fuel tires"
}
main>section{display:contents}
main>header{grid-area:head;display:grid;grid-template-columns:minmax(0,1fr) auto repeat(3,44px);grid-template-rows:44px 44px;gap:0;border:none}
main header button,main #wait31 button{min-height:44px;min-width:44px}
main header .logo{grid-area:1/1;gap:.28em;font-size:clamp(14px,4.55vw,19px)}
main .logo img{height:auto;width:1.72em}
main #link{grid-area:1/2;margin-right:3px;font-size:11px;padding:.4em .62em;color:var(--green);background:#151d20;max-width:24vw;line-height:1.12;gap:.4em;white-space:normal;text-align:center}
main #link:before{flex:none}
main #toggle{grid-area:1/3}
main #raceVoice,main #full{grid-area:1/4}
main #menu{grid-area:1/5}
main .title{grid-area:2/1/3/3;border:none;padding:0;gap:8px}
main #quickCoach,main #restoreSound{font-size:12px;padding:0 .58em;max-width:42%;white-space:normal}
main .names{cursor:pointer;display:flex;flex-direction:column;min-height:44px;justify-content:center;flex:1;line-height:1.25}
main #name{font-size:1.04em}
main header>.row:not(.logo){grid-area:2/3/3/5;justify-self:center;display:flex;gap:4px;white-space:nowrap;font-size:12px}
main #lap{font-size:1.05em!important}
main header>.row[data-long=yes] small{display:none}
main header>.row[data-long=yes]{flex-direction:column;line-height:1.1}
main #place31{color:var(--green)}
main #place31:empty{display:none}
main #ask31{grid-area:2/5;background:#24311b;color:var(--green);font-weight:bold;font-size:18px;border-radius:12px}
main :focus-visible{outline:2px solid var(--green);outline-offset:-2px}
main small{font-size:11px;letter-spacing:.04em;line-height:1.12}
main article,main>footer,main>#fuelPanel,main>#wait31{
 background:linear-gradient(125deg,#171d23,#101419);border:1px solid #293038;border-radius:14px;
 min-width:0;min-height:0;padding:var(--pad);overflow:hidden;position:relative
}
main section article:first-child{grid-area:time}
main section article:last-child{grid-area:tires}
main section article.core{
 grid-area:hero;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto min(12px,1.5vh) 1fr auto;
 gap:var(--gap) 4%;background:radial-gradient(ellipse at 40% 110%,#213129,transparent 65%),#12181d
}
main .core>.between,main #rpmbar,main .speed{grid-column:1/-1}
main .core>.between>small:last-child{display:none}
main #rev{font-size:1.17em}
main #rpmbar{gap:2px;margin:0 2px;height:100%;transform:skew(-14deg)}
main .speed{height:100%;gap:5%;justify-content:center;min-height:0}
main #gear{font:bold italic var(--gear)/1 Arial;width:1.22em;height:1.18em;padding-right:.08em;background:#baff420b;border:1px solid #baff4244;border-radius:.22em}
main #km{font:italic 900 var(--speed)/.95 Arial;letter-spacing:-.065em;width:1.92em;text-align:center}
main #speedUnit31{font-size:1em;letter-spacing:0;white-space:nowrap}
main .meter{grid-template-columns:1fr auto;gap:.4em}
main .meter b{font-size:1em}
main .meter .bar{grid-area:2/1/3/3;height:6px;background:#323a42}
main .between{gap:2px}
main article:not(.core) small,main .target small{font-size:11px;letter-spacing:0}
main #delta{font:bold clamp(26px,8.85vw,40px)/1.05 Arial;letter-spacing:-.044em}
main #result{font-size:10px;letter-spacing:0}
main #graph{display:block;flex:1;min-height:0;margin:.38em 0}
main .times{gap:.5em;border:none;padding:0}
main .times b{font-size:1em;letter-spacing:-.025em}
main>footer{
 grid-area:event;background:linear-gradient(115deg,#222e1c,#11181a 85%);border-color:#435333;
 display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto 1fr auto auto;
 column-gap:4px;row-gap:.45em;align-items:center;cursor:pointer
}
main:is([data-screen=pit],[data-screen=delay])>footer{background:linear-gradient(115deg,#362912,#151a1e 85%);border-color:#67522f}
main #prompt{grid-area:1/1/2/3}
main #zone{font-size:11px;display:block;letter-spacing:.035em}
main #cue{font-size:clamp(21px,6.5vw,30px)!important;line-height:1.06;letter-spacing:-.04em;margin-top:.28em;overflow:visible}
main #arrow{grid-area:2/2;width:clamp(32px,10vw,54px);height:auto;max-height:100%;align-self:center;background:none}
main #arrow svg{width:100%;height:100%}
main #arrow.idle{display:none}
main #note31{grid-area:2/1;color:#d5dcd5;font-size:.96em;font-weight:600;line-height:1.28;min-width:0;overflow-wrap:anywhere}
main #arrow:is(.idle,[hidden])~#note31{grid-column:1/-1}
main .target:nth-of-type(3){grid-area:3/1/4/3;border-top:1px solid #ffffff24;padding-top:.56em}
main .target:nth-of-type(4){grid-area:4/1/5/3}
main .target{display:flex;align-items:center;justify-content:space-between;gap:3px;border-left:0;padding:0;min-width:0}
main .target>div{white-space:nowrap}
main .target b,main #entry,main #entry.time{font-size:1.12em;letter-spacing:-.02em}
main>#fuelPanel{grid-area:fuel;grid-template-columns:auto minmax(0,1fr);grid-template-rows:auto auto auto auto;gap:.26em;align-content:space-between}
main #fuelPanel b{font-size:1.12em;letter-spacing:-.02em}
main #fuelPanel #fuel{color:var(--blue);font-size:1.45em}
main #fuelTrack{grid-row:2;height:7px;margin:0}
main #range{color:var(--green)}
main #strategyAction,main #cost31{grid-column:1/-1;text-align:left;white-space:normal;text-transform:none;letter-spacing:0;font-size:.9em;line-height:1.18}
main #wheels{height:100%;min-height:0;grid-template-columns:32% 36% 32%;margin-top:.35em}
main #wheels b{font-size:1.36em}
main #wheels b::after{font-size:10px}
main #wait31{display:none}
main:is([data-screen=offline],[data-screen=waiting],[data-screen=pause],[data-screen=finish],[data-screen=stale])>:is(section,footer,#fuelPanel){display:none}
main:is([data-screen=offline],[data-screen=waiting],[data-screen=pause],[data-screen=finish],[data-screen=stale])>#wait31{grid-area:2/1/-1/-1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1.15em;text-align:center;background:radial-gradient(ellipse at 50% 90%,#1d2b23,transparent 68%),#11171c}
main #wait31 strong{font:bold clamp(25px,7.5vw,46px)/1.05 Arial;letter-spacing:-.045em}
main #wait31 small{color:var(--green);letter-spacing:.14em}
main #wait31 span{font-size:1.12em;color:#c7d1d6;max-width:32em;white-space:pre-line}
main #wait31 button{background:var(--green);color:#101709;padding:0 1.2em}
@media(max-width:430px){
 main header>.row:not(.logo) small{display:none}
}
@media(max-width:365px){
 main[data-screen]{--pad:8px;--gap:6px;padding-inline:max(6px,env(safe-area-inset-left)) max(6px,env(safe-area-inset-right))}
 main #link{font-size:10px;max-width:21vw;padding:.3em}
 main .logo img{height:auto;width:1.48em}
 main article:not(.core) small,main .target small,main #result,main #zone{font-size:10px}
 main #quickCoach,main #restoreSound{font-size:11px;max-width:46%;padding:0 4px}
 main .title{gap:4px}
 main #fuelPanel #fuel{font-size:1.22em}
}
@media(max-height:675px){
 main[data-screen]{--pad:8px;--gap:6px}
 main #cue{margin-top:.12em}
 main .target:nth-of-type(3){padding-top:.3em}
 main .times,main>footer{row-gap:.3em}
 main #fuelPanel{row-gap:2px}
}
@media(min-width:720px){
 main[data-screen]{
  --pad:clamp(12px,1.6vw,20px);--speed:min(13vw,19vh,158px);--gear:min(8vw,12vh,90px);--gap:12px;
  grid-template-columns:minmax(0,1.2fr) repeat(2,minmax(0,1fr));grid-template-rows:72px minmax(205px,1.2fr) minmax(185px,1fr);
  grid-template-areas:"head head head" "hero hero time" "event fuel tires"
 }
 main .logo{font-size:22px}
 main #delta{font-size:clamp(34px,4.35vw,54px)}
 main #cue{font-size:clamp(26px,3.55vw,42px)!important}
 main .times b,main #fuelPanel b,main .target b,main #entry,main #entry.time{font-size:1.27em}
 main #wheels b{font-size:1.6em}
 main #wheels b::after,main article:not(.core) small,main .target small,main small,main #zone{font-size:12px;letter-spacing:.04em}
 main #arrow{width:clamp(54px,7vw,86px)}
 main #note31{font-size:1.08em}
 main #fuelPanel #fuel{font-size:2em}
 main .core{row-gap:12px}
}
@media(min-width:720px),(min-width:580px) and (orientation:landscape){
 main>header{grid-template-columns:auto auto minmax(0,1fr) auto repeat(4,44px);grid-template-rows:1fr;gap:3px}
 main #link{grid-area:1/2;margin-right:3px;max-width:120px}
 main .title{grid-area:1/3;gap:8px;padding-left:.65em}
 main header>.row:not(.logo){grid-area:1/4}
 main #ask31{grid-area:1/5}
 main #toggle{grid-area:1/6}
 main #raceVoice,main #full{grid-area:1/7}
 main #menu{grid-area:1/8}
 main header button{height:44px}
}
@media(orientation:landscape) and (max-height:570px){
 main[data-screen]{
  --speed:min(11vw,20vh);--gear:min(7vw,13vh);--pad:8px;--gap:6px;font-size:13px;
  padding-block:max(3px,env(safe-area-inset-top)) max(4px,env(safe-area-inset-bottom));
  grid-template-columns:repeat(6,minmax(0,1fr));grid-template-rows:44px minmax(148px,1.38fr) minmax(105px,1fr);
  grid-template-areas:"head head head head head head" "hero hero hero event event time" "fuel fuel fuel tires tires time"
 }
 main header .logo{font-size:16px}
 main #quickCoach{font-size:12px}
 main #link{font-size:11px;max-width:86px}
 main #delta{font-size:min(3.1vw,29px)}
 main .times .between{flex-direction:column;align-items:start;gap:.22em}
 main .times b,main #fuelPanel b,main .target b,main #entry,main #entry.time{font-size:1.08em}
 main #result{display:none}
 main #wheels b{font-size:1.28em}
 main #wheels:has(#gripStrip42:not([hidden])) b{font-size:1.14em;line-height:1.06}
 main #wheels:has(#gripStrip42:not([hidden])) b::after{font-size:10px;margin-top:1px}
 main #wheels{margin-top:0}
 main #wheels b::after,main article:not(.core) small,main .target small,main small,main #zone{font-size:11px;letter-spacing:0}
 main #arrow{width:36px}
 main #cue{font-size:24px!important}
 main #note31{font-size:13px}
 main #fuelPanel #fuel{font-size:1.28em}
 main #fuelPanel{grid-template-columns:auto 1fr auto 1fr;grid-template-rows:auto auto auto;gap:3px 14px}
 main #fuelTrack{grid-column:1/3;grid-row:2}
 main #strategyAction,main #cost31{grid-column:span 2;font-size:11px}
}
@media(orientation:landscape) and (max-width:719px){
 main .logo div,main .row:not(.logo) small{display:none}
 main #quickCoach{max-width:none}
 main header>.row:not(.logo){font-size:11px}
}
/* A saved card can be hidden independently without changing the telemetry layout. */
main[data-hidden~="time"]>footer{grid-column:1/-1}
main[data-hidden~="tyres"]>#fuelPanel{grid-column:1/-1}
main[data-hidden~="speed"]{grid-template-rows:88px 0 1fr 1fr}
@media(min-width:720px) and (min-height:571px){
 main[data-hidden~="speed"]{grid-template-rows:72px 1fr 1fr}
 main[data-hidden~="speed"] section article:first-child{grid-column:1/-1}
 main[data-hidden~="time"] section article.core{grid-column:1/-1}
 main[data-hidden~="time"]>footer{grid-column:1}
 main[data-hidden~="tyres"]>#fuelPanel{grid-column:2/-1}
 main[data-hidden~="time"][data-hidden~="speed"]{grid-template-rows:72px 0 1fr}
}
@media(orientation:landscape) and (max-height:570px){
 main[data-hidden~="speed"]{grid-template-rows:44px minmax(148px,1.38fr) minmax(105px,1fr)}
 main[data-hidden~="time"]>footer{grid-column:4/-1}
 main[data-hidden~="time"] section article:last-child{grid-column:4/-1}
 main[data-hidden~="speed"]>footer{grid-column:1/6}
 main[data-hidden~="tyres"]>#fuelPanel{grid-column:1/6}
 main[data-hidden~="time"][data-hidden~="speed"]>footer,main[data-hidden~="time"][data-hidden~="tyres"]>#fuelPanel{grid-column:1/-1}
}

`;

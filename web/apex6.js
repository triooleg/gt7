'use strict';
// The dashboard is a read-only consumer of the race model. Controls delegate
// to the existing handlers, including native Android and Discord routing.
window.Apex6 = function({view, get, prefs, open, identity, history, discord}) {
 const $=id=>document.getElementById(id), q=view.q, parent=view.host.shadowRoot;
 const panel=document.createElement('div'), root=panel.attachShadow({mode:'open'});
 panel.id='apex6';parent.append(panel);
 const el=id=>root.getElementById(id), lang=()=>document.documentElement.lang;
 const t=s=>s.split('|')[({uk:1,en:2})[lang()]||0]||s.split('|')[0];
 const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const num=Number.isFinite, dash='—', value=(n,s='')=>num(n)?Math.round(n)+s:dash;
 const dec=(n,d=1)=>num(n)?n.toFixed(d).replace('.',lang()==='en'?'.':','):dash;
 const diff=n=>num(n)?(n>0?'+':n<0?'−':'')+dec(Math.abs(n)/1000,3):dash;
 const time=n=>num(n)&&n>0?Math.floor(n/60000)+':'+((n%60000)/1000).toFixed(3).padStart(6,'0'):dash;
 const tint=n=>!num(n)?'#778492':Math.abs(n)<30?'#c0cad6':n>0?'#ff756b':'#bcf955';
 const label=['Трасса|Траса|Track','Пилот|Пілот|Driver','Темп|Темп|Pace','Боксы|Бокси|Pits'];
 const icon={map:'M4 17C-1 8 11 18 9 8S24 4 20 10L15 20Q11 24 4 17Z',pilot:'M3 18a10 10 0 1 1 18 0M12 14l5-6M5 12h1M9 7l1 1M18 12h1M9 19h6',pace:'M3 4v16h18M6 15l4-5 4 3 6-8',pit:'M4 21V4h11v17M2 21h15M4 11h11M15 13h2v4a2 2 0 0 0 4 0V8l-3-3',gear:'M3 7h6m4 0h8M3 17h11m4 0h3M9 5h4v4H9ZM14 15h4v4H14Z',sound:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8M19 5q6 7 0 14',mute:'M3 9h4l5-5v16l-5-5H3ZM16 10l5 5m0-5-5 5',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0M12 18v4',back:'M20 12H4m7-7-7 7 7 7',bolt:'M14 2 4 14h7l-1 8 10-13h-7Z'};
 const svg=k=>'<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icon[k]+'"/></svg>';
 const btn=(key,body,cl='',title='')=>'<button type="button" data-action="'+key+'" class="'+cl+'"'+(title?' aria-label="'+esc(t(title))+'" title="'+esc(t(title))+'"':'')+'>'+body+'</button>';
 const put=(id,s)=>{const x=el(id);
  if(lang()!=='ru'&&/[А-Яа-яЁё]/.test(s)&&window.HomecatLocale)s=HomecatLocale.translate(String(s));
  if(x&&x.textContent!==String(s))x.textContent=s};
 const putHTML=(id,s)=>{const x=el(id);if(x)x.innerHTML=s};
 const css=`
 :host{position:absolute;top:0;right:0;bottom:0;left:0;z-index:20;background:#080c11;display:flex;color:#f5f8fb;font:15px/1.3 system-ui,sans-serif;--g:#c0fc42;--m:#a9b7c8;--b:#2b3542;font-variant-numeric:tabular-nums}
 :host([hidden]),[hidden]{display:none!important}*{box-sizing:border-box}button{background:none;color:inherit;font:inherit;border:0;padding:0;font-weight:600;cursor:pointer;text-align:inherit}button:active{opacity:.75}button:focus-visible,[role=button]:focus-visible{outline:2px solid var(--g);outline-offset:-2px}
 #body{margin:auto;width:min(100%,580px);height:100%;display:flex;flex-direction:column;position:relative;background:#0d1117;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
 header,footer,.line,.row,.tools{display:flex;align-items:center;gap:8px}.line,.row{justify-content:space-between}
 header,footer{padding:9px 14px;border-bottom:1px solid var(--b)}header img{width:32px;border-radius:8px}header strong{font:bold italic 18px Arial;letter-spacing:-.8px;white-space:nowrap}em,.lime,.selected{color:var(--g)}#connection{color:var(--g);margin-left:auto;font-size:12px}
 .square{width:40px;height:40px;display:grid;place-items:center;border-radius:13px;background:#1d2631;flex:none}
 #scroll,dialog{overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;touch-action:pan-y pinch-zoom}
 #scroll{flex:1;min-height:0;padding:0 15px 10px}h1,h2,p{margin:0}h1{font-size:21px;letter-spacing:-.5px}h2{font-size:16px}p,small{font-size:13px;color:var(--m);line-height:1.45}small{display:block}.head{padding:12px 0}.head>div{min-width:0;overflow-wrap:anywhere}.head b{white-space:nowrap;color:#fff;font-size:13px}
 .card,.tiles,.map{display:block;width:100%;background:#171e27;border:1px solid var(--b);border-radius:17px;padding:14px;margin-top:10px;overflow-wrap:anywhere}
 .tiles{display:grid;grid-template-columns:repeat(3,1fr);text-align:center;padding:10px 0;margin:0}.tiles div+div{border-left:1px solid var(--b)}.tiles small,.tag{text-transform:uppercase;font-size:11px;letter-spacing:.7px;font-weight:600}.tiles b{font-size:clamp(15px,5vw,22px);letter-spacing:-.7px}
 .tools{margin:8px 0;font-size:12px}.tools button,.chip{background:#202b38;padding:9px;border-radius:10px;display:flex;align-items:center;gap:4px}.tools b{margin-left:auto}.tools svg{width:14px;height:14px}
 #cueBox{padding:9px 12px;background:linear-gradient(100deg,#232f20,#172026);border:1px solid #3a5031;border-radius:14px;overflow-wrap:anywhere}#cueBox small{font-size:12px}#call{font-size:17px}#cueBox.urgent{background:#1b222c;border-color:currentColor}#cueBox.urgent #call{font-size:24px;font-weight:900}#cueBox.urgent{position:sticky;top:0;z-index:4}#target{white-space:nowrap}
 .map{background:linear-gradient(#ffffff06 1px,transparent 1px),linear-gradient(90deg,#ffffff06 1px,transparent 1px),#101720;background-size:24px 24px;padding:10px}.map>svg{display:block;width:100%;height:clamp(188px,30vh,350px)}
 .legend{font-size:11px;color:#c8d2de;text-align:center}.legend i{display:inline-block;width:12px;height:5px;border-radius:2px;margin:0 4px 2px 8px}
 .lapNote{display:block;font-size:11px;line-height:1.2;margin-top:3px;overflow-wrap:anywhere;text-transform:none;letter-spacing:0}.row{width:100%;min-height:52px;border-bottom:1px solid var(--b);font-size:14px}.row:last-child{border:0}.row span:first-child{flex:1}.row b{min-width:75px;text-align:right}.row i{font-style:normal;color:var(--m)}
 .pair,.wheels{display:grid;grid-template-columns:1fr 1fr;gap:8px}.wheels{margin-top:8px}
 #body.servicing #summary .head,#body.servicing #summary .tiles,#body.servicing #cueBox:not(.urgent),#body.servicing #pitNormal{display:none}
 #pitLive{background:linear-gradient(120deg,#233020,#171e27 65%);border-color:#435637}
 #pitLive h2{display:flex;align-items:center;gap:8px}#pitLive .pair{margin:12px 0;row-gap:12px}
 #pitLive b{font-size:17px}#pitLive .chip{min-height:40px}#pitLive .chip svg{width:16px}
 .wheel{--heat:#8493a4;display:grid;grid-template-columns:auto 1fr;grid-template-rows:1fr auto;align-items:center;column-gap:10px;background:#10161e;border-radius:11px;padding:8px 10px}
 .wheel[data-heat=cold]{--heat:#59caff}.wheel[data-heat=ok]{--heat:#baff46}.wheel[data-heat=hot]{--heat:#ff655f;background:#291a20}
 .wheel .reading{display:flex;align-items:center;justify-content:space-between;gap:2px;flex-wrap:wrap;font-size:12px;color:var(--m)}
 .reading b{font-size:clamp(14px,4.3vw,18px);letter-spacing:-.5px;white-space:nowrap;color:var(--heat)}
 .wheel .road340{grid-column:2}
 .wheel small{font-size:12px;font-weight:600}
 .rubber{grid-row:1/3;width:27px;height:46px;position:relative;overflow:hidden;border:2px solid var(--heat);border-radius:7px;background:#384553;box-shadow:0 0 0 2px #080d12}
 .wearFill{position:absolute;right:0;bottom:0;left:0;background:var(--wear);height:0}
 .rubber svg{position:absolute;top:0;right:0;bottom:0;left:0;width:100%;height:100%}
 .wheel:not([data-wear=""]) small{color:var(--wear)}
 @media(max-width:370px){.wheel{column-gap:6px}.rubber{width:22px;height:42px}.wheel small{font-size:11px}.reading b{font-size:14px}}
 .pair b{font-size:18px}
 .readout{display:flex;align-items:center;white-space:nowrap}
 .speed{font:italic bold clamp(36px,13vw,72px)/1 Arial,sans-serif;letter-spacing:-.04em}
 .gear{display:grid;place-items:center;margin-left:12px;min-width:1.55em;height:1.55em;padding:0 .22em;background:var(--g);color:#101614;font-size:clamp(20px,6vw,26px);line-height:1;border-radius:10px}
 .pedals{width:44%;min-width:0;font-size:12px}.meter{height:7px;margin:4px 0;background:#35414d;border-radius:3px;overflow:hidden}.meter i{display:block;height:100%;background:var(--g)}#brakeBar{background:#ff7064}.led{flex:1;mask:repeating-linear-gradient(90deg,#000 0 3%,transparent 3% 4%);transform:skew(-14deg);height:10px}
 .hint{text-align:center;font-size:12px;margin-top:7px}.tiles #ref{color:var(--g)}#lap{background:#252f39;border-radius:10px;padding:6px}footer{border-top:1px solid var(--b);background:#121820;border-bottom:none;gap:3px}footer button:not(.square){flex:1;display:grid;place-items:center;gap:3px;min-height:47px;font-size:12px}.primary{background:var(--g);color:#101506}.link{color:var(--g);min-height:40px}.muted{color:var(--m)}.card p{margin-top:7px}.chosen{background:#293442;border-radius:10px}.bar{width:24%;height:6px;background:#313b47;border-radius:8px}.bar i{display:block;height:100%}
 dialog{background:#161e27;border:1px solid #37434f;color:white;width:min(100%,550px);max-width:100%;margin:auto auto 0;max-height:80%;border-radius:22px 22px 0 0;padding:15px 18px max(18px,env(safe-area-inset-bottom))}dialog::backdrop{background:#000a}.switch{padding:4px;border-radius:20px;width:45px;background:#4d5965}.switch:before{display:block;content:'';width:19px;height:19px;border-radius:50%;background:#fff}[aria-pressed=true] .switch{background:var(--g)}[aria-pressed=true] .switch:before{transform:translateX(18px);background:#101510}button:disabled{opacity:.5}
 .zone{cursor:pointer}.compare{display:grid;grid-template-columns:1.5fr 1fr 1fr;padding:8px 0;border-bottom:1px solid var(--b);font-size:13px}.compare b{text-align:right}.compare b:last-child{color:var(--g)}.compare span{color:var(--m)}.matrix{margin-top:12px}
 #flash{position:absolute;bottom:74px;left:10px;right:10px;border-radius:13px;font-size:23px;font-weight:bold;pointer-events:none;text-align:center;padding:12px;background:#0c1118;z-index:6;border:2px solid}
 @media(max-height:790px),(max-width:360px){header,footer{padding:5px 9px}.head{padding:7px 0}.tiles{padding:6px 0}.card{padding:10px;margin-top:7px}.tools{margin:5px 0}.tools button{padding:7px}.tools{font-size:11px}#scroll{padding-inline:10px}h1{font-size:18px}.map>svg{height:26vh}.wheel{padding:6px}header strong{font-size:15px}header img{width:26px}.row b{min-width:62px}.row{font-size:13px}}
 @media(orientation:landscape) and (max-height:550px){#body{width:min(100%,1050px)}#scroll{display:grid;grid-template-columns:35% 1fr;gap:10px;align-items:start}#summary{position:sticky;top:0}footer{padding:3px}footer button:not(.square){display:flex;justify-content:center;min-height:34px}.map>svg{height:50vh}}
 `;

 const key='hc80.apex6',loadTab=+prefs.getItem(key+'.page');
 let tab=[0,1,2,3].includes(loadTab)?loadTab:0,report=null,selected=null,latest=null,current=null,previous=null,
  sid='',car=null,track='',lapId='',pending=0,attempt=0,retryAt=0,shape=[],shapeKey='',projection=null,
  nextPaint=0,locale='',version=0,error=false,cacheKey='',viewLap=null,fromHistory=false;
 const histogram=()=>current?.laps||[];
 let pitKey='',pitReturn=null,clock=null;
 const classic=parent.querySelector('main');
 const sec=()=>t('с|с|s'),lap=()=>t('Круг|Коло|Lap'),zone=()=>t('Зона|Зона|Zone');
 const headerButton=(k,action,title)=>btn(action,svg(k),'square',title);
 // The outer shoulder shows heat. The tread fills from the bottom with percentage worn.
 const tyre=(label,i)=>'<div class="wheel" id="tyre'+i+'" data-heat="unknown">'+
  '<span class="rubber" aria-hidden="true"><i class="wearFill"></i>'+
  '<svg viewBox="0 0 24 44" preserveAspectRatio="none" fill="none" stroke="#080d12" stroke-opacity=".68" stroke-width="1.6">'+
  '<path d="M7 0V44M17 0V44M12 0V44"/>'+
  '<path d="'+Array.from({length:7},(_,j)=>'M0 '+(j*7)+'l7 4h3m4 0h3l7 -4').join('')+'"/>'+
  '<path stroke="white" stroke-opacity=".22" d="M2 4V40M22 4V40"/></svg></span>'+
  '<span class="reading">'+label+'<b id="temp'+i+'">—</b></span><small id="wear'+i+'">—</small></div>';
 function paintTyres(m,model){
  const f=model.f,wear=model.fresh&&m.source==='live'&&Array.isArray(f.tyreWearPct)&&f.tyreWearPct.length===4?f.tyreWearPct:null;
  for(let i=0;i<4;i++){
   const tile=el('tyre'+i),temp=model.fresh?f.tyres?.[i]:null;
   const heat=view.tyreGauge(i,temp),w=wear?.[i],known=num(w)&&w>=0&&w<=100;
   if(tile.dataset.heat!==heat)tile.dataset.heat=heat;
   const symbol=heat==='hot'?'↑':heat==='cold'?'↓':'';
   put('temp'+i,symbol+value(temp,'°C'));
   const ground=({T:'Асфальт|Асфальт|Tarmac',C:'Поребрик|Поребрик|Kerb',G:'Трава|Трава|Grass',D:'Грунт|Ґрунт|Dirt',S:'Песок|Пісок|Sand',s:'Снег|Сніг|Snow'})[model.fresh&&f.c?.surface?.[i]];
   let road=tile.querySelector('.road340');
   if(ground&&!road){road=document.createElement('small');road.className='road340';tile.append(road)}
   if(road){road.hidden=!ground;road.textContent=ground?t(ground):'';road.style.color=f.c?.surface?.[i]==='T'?'var(--m)':'#ffbf57'}
   const level=known?String(w):'';
   if(tile.dataset.wear!==level){
    tile.dataset.wear=level;
    tile.querySelector('.wearFill').style.height=(known?w:0)+'%';
    tile.style.setProperty('--wear',!known?'var(--m)':w>=75?'#ff756b':w>=50?'#ffbf57':'#baff46');
    put('wear'+i,t('Износ|Знос|Wear')+' '+(known?dec(w)+'%':dash));
   }
  }
 }
 const tiles=items=>'<div class="tiles">'+items.map(([title,v,id])=>'<div><small>'+title+'</small><b '+(id?'id="'+id+'"':'')+'>'+v+'</b></div>').join('')+'</div>';
 const meter=(k,label)=>'<div class="line"><b>'+label+'</b><span id="'+k+'"></span></div><div class="meter"><i id="'+k+'Bar"></i></div>';
 function base(){
  locale=lang();cacheKey='';nextPaint=0;
  root.innerHTML='<style>'+css+'</style><div id="body"><header>'+'<img src="/icon-192.png" width="32" height="32" alt="">'+
   '<strong>APEX <em>RADIO</em></strong><span id="connection"></span>'+headerButton('sound','voice','Звук|Звук|Sound')+
   headerButton('gear','settings','Настройки|Налаштування|Settings')+'</header><div id="scroll"><div id="summary"><div class="line head"><div><h1 id="track"></h1><small id="vehicle"></small></div><b id="lap"></b></div>'+
   tiles([[t('Сейчас|Зараз|Current'),dash,'now'],[t('Дельта|Дельта|Delta'),dash,'delta'],[t('Эталон|Еталон|Reference'),dash,'ref']])+
   '<div class="tools">'+btn('coach',t('Тренер|Тренер|Coach'))+btn('quick',svg('bolt')+t('Быстро|Швидко|Quick'))+'<b id="speed"></b></div>'+
   '</div><div id="content"></div></div><div id="flash" hidden></div><footer>'+label.map((l,i)=>btn('page'+i,svg(['map','pilot','pace','pit'][i])+t(l))).join('')+
   btn('ask',svg('mic'),'square primary',t('Спросить инженера|Запитати інженера|Ask engineer'))+'</footer><dialog id="sheet"></dialog></div>';
  el('sheet').addEventListener('click',e=>{if(e.target===el('sheet')){const r=e.target.getBoundingClientRect();if(e.clientY<r.top)e.target.close()}});
  shell();
 }
 const control=k=>root.querySelector('[data-action="'+k+'"]');
 function dynCard(){
  return '<section class="card" id="dynamicPanel" hidden><div class="line"><h2>'+t('Перегрузки|Перевантаження|G-forces')+'</h2><small id="dynSource"></small></div>'+
   '<div class="line"><svg viewBox="-55 -55 110 110" width="104" height="104" aria-hidden="true" style="flex:none">'+
   '<g stroke="#536274" fill="none"><circle r="48"/><circle r="24"/><path d="M-48 0H48M0 -48V48"/></g><circle id="gDot" r="5" fill="#c0fc42"/></svg>'+
   '<div style="flex:1"><small>'+t('Вперёд / вправо|Уперед / праворуч|Forward / right')+'</small><b id="gNow"></b><small id="peakLabel"></small><b id="gPeak"></b></div></div>'+
   '<small>'+t('Покрытие под колёсами|Покриття під колесами|Wheel surfaces')+'</small><div class="pair">'+
   t('ПЛ ПП ЗЛ ЗП|ПЛ ПП ЗЛ ЗП|FL FR RL RR').split(' ').map((s,i)=>'<small>'+s+' · <b id="roadWheel'+i+'"></b></small>').join('')+'</div></section>';
 }
 function paintDynamics(d,zoneId){
  el('dynamicPanel').hidden=!d;
  if(!d)return;
  const valid=['valid','unverified'].includes(d.quality);
  const pair=(a,b)=>valid?dec(a,2)+' / '+dec(b,2)+' g':dash;
  put('gNow',pair(d.longG,d.rightG));put('gPeak',pair(d.peakLongG,d.peakRightG));
  put('peakLabel',t('Пик|Пік|Peak')+(Number.isInteger(zoneId)&&zoneId>0?' · '+zone()+' '+zoneId:''));
  put('dynSource',!valid?dash:(d.source==='derived'?t('Расчёт|Розрахунок|Derived'):'GT7')+
   (d.quality==='unverified'?t(' · оценка| · оцінка| · estimate'):''));
  const dot=el('gDot'),show=valid&&num(d.longG)&&num(d.rightG);
  dot.setAttribute('visibility',show?'visible':'hidden');
  if(show){
   const scale=48/Math.max(2,Math.hypot(d.longG,d.rightG));
   dot.setAttribute('cx',d.rightG*scale);dot.setAttribute('cy',-d.longG*scale);
  }
  const surfaces=new Map([['asphalt','Асфальт|Асфальт|Asphalt'],['kerb','Поребрик|Поребрик|Kerb'],
   ['grass_dirt','Трава / грунт|Трава / ґрунт|Grass / dirt'],['gravel','Гравий|Гравій|Gravel']]);
  for(let i=0;i<4;i++){
   const code=d.surface?.[i]?.code;
   put('roadWheel'+i,t(surfaces.get(code)||dash));
  }
 }
 function shell(){
  cacheKey='';projection=null;el('summary').hidden=!!report;
  label.forEach((_,i)=>control('page'+i).classList.toggle('selected',tab===i));
  const cue='<div id="cueBox"><div class="line"><small id="zone"></small><b id="target"></b></div><b id="call"></b><small id="distance"></small></div>';
  const wheels=btn('tyres','<div class="line"><h2>'+t('Шины|Шини|Tyres')+' ›</h2><small>'+t('Температура · износ|Температура · знос|Temperature · wear')+'</small></div><div class="wheels">'+t('ПЛ ПП ЗЛ ЗП|ПЛ ПП ЗЛ ЗП|FL FR RL RR').split(' ').map(tyre).join('')+'</div>','card');
  const fuel='<div class="pair">'+btn('fuel','<small class="tag">'+t('Топливо|Пальне|Fuel')+' ›</small><b class="lime" id="range"></b><small id="fuel"></small>','card')+
   btn('weather','<small class="tag">'+t('Влажность|Вологість|Wetness')+' ›</small><b id="surface"></b><small>'+t('Вручную|Вручну|Manual')+'</small>','card')+'</div>';
  const pilot='<div class="card"><div class="line"><div class="meter led" id="revbar"></div><small id="rpm"></small></div><div class="line"><div><div class="readout"><span class="speed" id="km"></span><b class="gear" id="gear"></b></div><small>'+t('км/ч|км/год|km/h')+'</small></div><div class="pedals">'+meter('gas',t('Газ|Газ|Throttle'))+meter('brake',t('Тормоз|Гальмо|Brake'))+'</div></div></div>'+wheels+fuel+
   '<div class="card" id="analysis340" hidden><b>'+t('Техника · оценка|Техніка · оцінка|Technique · estimate')+'</b><p style="white-space:pre-line" id="techValues"></p></div>'+dynCard()+'<details class="card" id="groupA" hidden><summary>'+t('Каналы GT7 · эксперимент|Канали GT7 · експеримент|GT7 channels · experimental')+'</summary><small id="aValues" style="white-space:pre-wrap;overflow-wrap:anywhere"></small></details>';
  const pits=pitCard()+'<div id="pitNormal">'+fuel+'</div>'+btn('fuel','<small>'+t('До финиша|До фінішу|To finish')+'</small><div class="line"><h2 id="left"></h2><b id="balance"></b></div><p id="strategy"></p>','card')+wheels+btn('plan',t('Стратегия гонки|Стратегія гонки|Race strategy')+' ›','card');
  putHTML('content',report?'<div id="review"></div>':cue+[ '<div id="course"></div>',pilot,'<div id="laps"></div>',pits][tab]);
  el('scroll').scrollTop=0;
  el('body').classList.remove('servicing');
 }
 function pitCard(){
  const fields=[
   ['Elapsed','В боксах|У боксах|In pit lane'],['Still','Стоянка|Стоянка|Stopped'],
   ['Tank','Бак при въезде → сейчас|Бак на в’їзді → зараз|Entry → current fuel'],['Fill','Заправлено|Долито|Fuel added'],
   ['Range','Запас, круги|Запас, кола|Estimated laps'],['Tyres','Смена шин|Заміна шин|Tyre change'],
   ['Pace','Медиана круга|Медіана кола|Median lap'],['Trend','Последние 3 к прежним|Останні 3 до попередніх|Last 3 vs earlier laps']
  ];
  return '<section class="card" id="pitLive" hidden><div class="line"><h2 class="lime">'+svg('pit')+t('Пит-стоп|Піт-стоп|Pit stop')+'</h2>'+
   btn('pitReturn',svg('back')+t('Назад|Назад|Back'),'chip')+'</div><div class="pair">'+
   fields.map(([id,name])=>'<div><small>'+t(name)+'</small><b id="pit'+id+'"></b></div>').join('')+
   '</div><small>'+t('≈ оценка · — нет данных|≈ оцінка · — немає даних|≈ estimate · — unavailable')+'</small></section>';
 }
 function followPit(m,model,urgent){
  // The race model already checks session, age and the service identity.
  // Latch the stop even after a manual page change. Never persist an auto page.
  const stop=m.source==='live'&&model.service?m.pitStop:null;
  const id=stop?JSON.stringify([model.f.sid,stop.id]):'';
  const ended=model.fresh&&!model.pit||model.done||m.f?.finished||m.state==='menu'||m.source==='demo'||m.source==='replay';
  if(pitKey&&((id&&id!==pitKey)||ended)){
   if(pitReturn!==null){
    tab=pitReturn.tab;selected=pitReturn.selected;shell();paintData();el('scroll').scrollTop=pitReturn.scroll;
   }
   pitReturn=null;pitKey='';
  }
  if(id!==pitKey&&stop&&!urgent&&!report&&!el('sheet').open&&
     !document.querySelector('dialog[open]')&&!parent.querySelector('dialog[open]')){
   pitKey=id;
   if(tab!==3){
    pitReturn={tab,selected,scroll:el('scroll').scrollTop};
    tab=3;shell();
   }
  }
  if(tab!==3||report)return;
  el('body').classList.toggle('servicing',!!stop);
  el('pitLive').hidden=!stop;
  if(!stop)return;
  control('pitReturn').hidden=pitReturn===null;
  const capacity=stop.capacity,litres=m.litres===true;
  const amount=n=>num(capacity)&&capacity>0&&num(n)&&n>=0&&n<=capacity?
    dec(litres?n:100*n/capacity)+(litres?t(' л| л| L'):'%'):dash;
  const interval=ms=>num(ms)&&ms>=0?'≈ '+dec(ms/1000)+' '+sec():dash;
  put('pitElapsed',interval(stop.elapsedMs));put('pitStill',interval(stop.stopMs));
  put('pitTank',amount(stop.entryLevel)+' → '+amount('level' in stop?stop.level:model.f.fuel));
  put('pitFill',amount(stop.added));
  put('pitRange',num(stop.rangeLaps)&&stop.rangeLaps>=0?'≈ '+dec(stop.rangeLaps):dash);
  put('pitTyres',stop.tyres==='likely'?t('Вероятна|Імовірна|Likely'):dash);
  put('pitPace',time(stop.paceMs));
  put('pitTrend',num(stop.paceLossMs)?diff(stop.paceLossMs)+' '+sec():dash);
  el('pitTrend').style.color=tint(stop.paceLossMs);
 }
 let guideMap=null,finish=null,finishTimer=null,trackTurns=[];
 function referenceMap(profile){
  const points=profile.path.filter(p=>p&&num(p[0])&&num(p[2])&&num(p[3]));
  const xy=p=>[p[0],p[2]],rows=[];
  for(const z of profile.zones){
   if(!Number.isInteger(z?.n)||z.n<1||!num(z.start)||!num(z.end))continue;
   const path=points.filter(p=>p[3]>=z.start&&p[3]<=z.end).filter((_,i,a)=>i%3===0||i===a.length-1).map(xy);
   if(path.length>1)rows.push({n:z.n,path,loss_ms:null});
  }
  return {profile,path:points.filter((_,i)=>i%4===0).map(xy),rows};
 }
 function clean(){clearTimeout(finishTimer);finish=null;guideMap=null;pending++;attempt=0;retryAt=0;version++;current=null;previous=null;shape=[];trackTurns=[];shapeKey='';track='';projection=null;selected=null;error=false;lapId='';if(report){report=null;shell()}}
 async function fetchLaps(id,before=null){
  const ticket=++pending;
  retryAt=Infinity;
  try{
   const data=await get('sessions/'+encodeURIComponent(id)+'/dashboard'+(before?'?before='+before:''));
   if(ticket!==pending||sid!==id||data.sid!==id||car&&data.car!==car)return;
   if(before&&current)data.laps=[...data.laps,...current.laps];
   current=data;error=false;version++;
   if(!finish&&!before&&latest?.m.f?.lap>1){
    const last=data.laps.find(x=>x.lap===latest.m.f.lap-1);
    const missingMap=!data.path?.length&&!shape.length&&!guideMap;
    const delays=missingMap?[1500,3500,8000,15000,30000]:[1500,3500,8000];
    if(attempt<delays.length&&(missingMap||!last?.rows?.length))
     retryAt=performance.now()+delays[attempt++];
   }
  }catch{if(ticket===pending){error=true;version++;retryAt=performance.now()+10000}}
  // The writer and corner analysis may finish after the final live frame.
  // No further telemetry is required to refresh the session.
  if(ticket===pending&&finish&&finish.sid===id&&!before){
   const row=current?.laps.find(x=>x.id===finish.lid);
   if(attempt<5&&(error||!row?.ms||finish.ms&&row.ms!==finish.ms||
      row.reason==='candidate'&&!row.rows?.length)){
    finishTimer=setTimeout(()=>{if(ticket===pending&&id===sid)fetchLaps(id)},
      [300,750,1500,3000,6000][attempt++]);
   }
  }
  if(ticket===pending&&!view.host.hidden)paintData();
 }
 function follow(m,model){
  const f=m.f;
  if(m.source==='live'&&f?.finished){
   const id=f.finishSid||sid,lid=f.finishLid||lapId;
   if(!id||!lid||sid&&sid!==id||car&&f.car&&car!==f.car||lapId&&f.finishLid&&lapId!==f.finishLid&&
      current?.laps.some(x=>x.id===f.finishLid))return;
   if(!sid){sid=id;car=f.car}
   if(!finish||finish.lid!==lid||f.finishMs>0&&finish.ms!==f.finishMs){
    clearTimeout(finishTimer);
    finish={sid:id,lid,ms:f.finishMs};
    previous=true;attempt=0;fetchLaps(id);
   }
   return;
  }
  if(m.source==='live'&&f?.sid&&f.car>0&&model.ok){
   if(f.sid!==sid||car!==f.car){clean();sid=f.sid;car=f.car}
   const info=identity();
   const name=info?.id===sid&&info.car===car?info.trackName:null;
   if(name&&track!==name){
    if(track)guideMap=null;
    track=name;shapeKey=sid+name;const tag=shapeKey;
    shape=[];trackTurns=[];version++;
    let retries=0;
    const requestShape=()=>{
     if(tag!==shapeKey||current?.path?.length)return;
     get('track-map?trackId='+encodeURIComponent(track)).then(data=>{
     if(tag!==shapeKey||data.trackId!==name)return;
     shape=data.path||[];trackTurns=data.turns||[];version++;
     }).catch(()=>{
      if(tag===shapeKey&&retries<3)setTimeout(requestShape,700*++retries);
     });
    };
    requestShape();
   }
   const g=latest.profile;
   if(guideMap&&guideMap.profile!==g){guideMap=null;version++}
   if(!guideMap&&model.locked&&g?.car===car&&Array.isArray(g.path)&&Array.isArray(g.zones)){
    guideMap=referenceMap(g);version++;
   }
   if(lapId!==f.lid){lapId=f.lid;previous=false;attempt=0;retryAt=0}
   if(performance.now()>=retryAt)fetchLaps(sid);
  }else if(sid&&m.state==='menu'&&!previous){
   previous=true;attempt=0;finish={sid,lid:lapId};fetchLaps(sid);
  }
 }
 function plot(path,rows,live){
  if(!path?.length)return '<div class="card"><h2>'+t('Ожидаем трассу|Очікуємо трасу|Waiting for track')+'</h2><p>'+t('Схема появится после распознавания трассы или первого полного круга.|Схема з’явиться після розпізнавання траси або першого повного кола.|The map appears when a known track is recognised or after a full lap.')+'</p></div>';
  const bounds=path.reduce(([a,b,c,d],[x,z])=>[Math.min(a,x),Math.max(b,x),Math.min(c,z),Math.max(d,z)],[Infinity,-Infinity,Infinity,-Infinity]);
  const [a,b,c,d]=bounds,rotate=d-c>b-a,scale=Math.min(268/Math.max(1,rotate?d-c:b-a),190/Math.max(1,rotate?b-a:d-c));
  const project=([x,z])=>[177+scale*(rotate?z-(d+c)/2:x-(a+b)/2),139+scale*(rotate?(a+b)/2-x:z-(c+d)/2)].map(v=>+v.toFixed(1));
  if(live)projection=project;
  const line=(pts,color,w,extra='')=>'<polyline fill="none" stroke="'+color+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round" '+extra+' points="'+pts.map(project).join(' ')+'"/>';
  const occupied=[],pathPts=path.map(project);
  let lines=line(path,'#05080a',14)+line(path,'#536271',7),pins='';
  for(const r of rows){
   if(!r.path?.length)continue;
   let chosen=r.n===selected,col=r.loss_ms==null?'#b7c5d4':tint(r.loss_ms);
   lines+=line(r.path,col,chosen?11:7,'data-action="zone'+r.n+'" class="zone"'+(r.loss_ms==null?' stroke-dasharray="5 6"':''));
   const [x,y]=project(r.path[Math.floor(r.path.length/2)]);
   let best=-Infinity,px=x,py=y;
   for(let j=0;j<24;j++){
    const u=x+(j<12?32:47)*Math.cos(j*Math.PI/6),v=y+(j<12?32:47)*Math.sin(j*Math.PI/6);
    if(u<18||u>336||v<18||v>260)continue;
    let score=0;
    for(const [l,h] of occupied)score-=Math.max(0,38-Math.hypot(l-u,h-v))*10;
    for(let i=0;i<pathPts.length;i+=4)score-=Math.max(0,20-Math.hypot(pathPts[i][0]-u,pathPts[i][1]-v));
    if(score>best){best=score;px=u;py=v}
    if(!score)break;
   }
   occupied.push([px,py]);
   pins+='<g role="button" tabindex="0" aria-label="'+zone()+' '+r.n+'" aria-pressed="'+chosen+'" data-action="zone'+r.n+'" class="zone" transform="translate('+px+' '+py+')"><path d="M0 0L'+(x-px)+' '+(y-py)+'" stroke="'+col+'"/><circle r="20" fill="transparent"/><circle r="'+(chosen?16:13)+'" fill="'+(chosen?col:'#101820')+'" stroke="'+col+'" stroke-width="1.6"/><text text-anchor="middle" y="5" fill="'+(chosen?'#101820':col)+'" font-weight="700" font-size="14">'+r.n+'</text></g>';
  }
  return '<svg viewBox="0 0 354 278">'+lines+pins+'<circle cx="'+pathPts[0][0]+'" cy="'+pathPts[0][1]+'" r="4" fill="white"/>'+(live?'<g id="marker" visibility="hidden"><circle r="13" fill="#65bfff50"/><circle r="7" fill="#50adff" stroke="white" stroke-width="2"/></g>':'')+'</svg>';
 }

 const side=r=>r?.side==='left'?t('Левый|Лівий|Left'):r?.side==='right'?t('Правый|Правий|Right'):'';
 const winner=n=>!num(n)?t('Нет данных|Немає даних|No data'):!n?t('Ровно|Рівно|Even'):(n>0?t('Потеря|Втрата|Lost'):t('Выигрыш|Виграш|Gained'))+' '+dec(Math.abs(n)/1000,3)+' '+sec();
 function advice(r){
  if(!num(r.loss_ms))return t('Ненадёжное сравнение. Зона исключена из подсказок.|Ненадійне порівняння. Зону пропущено.|Insufficient data to compare this zone.');
  if(r.loss_ms<-29)return t('Повтори траекторию и проверь скорость на выходе.|Повтори траєкторію й перевір швидкість на виході.|Repeat this line and check your exit speed.');
  if(r.loss_ms<30)return t('В темпе эталона. Сохрани ориентиры.|У темпі еталона. Збережи орієнтири.|On reference pace. Keep your markers.');
  for(const k of ['brake_m','gas_m']){
   if(!num(r.actual?.[k])||!num(r.ref?.[k]))continue;
   const d=Math.round(r.actual[k]-r.ref[k]);
   if(!num(d)||Math.abs(d)<4)continue;
   return (k==='brake_m'?t('Торможение|Гальмування|Braking'):t('Газ|Газ|Throttle'))+' · '+Math.abs(d)+' '+t('м|м|m')+' '+(d>0?t('позже|пізніше|later'):t('раньше|раніше|earlier'))+'. '+t('Сравни с эталоном на следующем круге.|Порівняй з еталоном на наступному колі.|Compare with the reference next lap.');
  }
  return t('Сравни скорость на входе и выходе.|Порівняй швидкість на вході й виході.|Compare entry and exit speeds.');
 }
 function comparison(r,l){
  const row=(s,a,b)=>'<div class="compare"><span>'+s+'</span><b>'+a+'</b><b>'+b+'</b></div>';
  if(!num(r.loss_ms)&&!num(r.actual?.entry_kmh))return '';
  const fields=[
   ['entry_kmh','Вход|Вхід|Entry'],['min_kmh','Минимум|Мінімум|Minimum'],['exit_kmh','Выход|Вихід|Exit'],['entry_gear','Передача|Передача|Gear'],['brake_m','Торможение|Гальмування|Braking'],['gas_m','Разгон|Розгін|Throttle']];
  if(num(r.actual?.lift_m)||num(r.ref?.lift_m))fields.push(['lift_m',t('Сброс газа|Скидання газу|Lift')]);
  return '<div class="matrix">'+row(t('Показатель|Показник|Metric'),lap()+' '+l.lap,t('Эталон|Еталон|Reference'))+
   row(t('Время|Час|Time')+', '+sec(),num(r.ms)?dec(r.ms/1000,3):dash,num(r.ref_ms)?dec(r.ref_ms/1000,3):dash)+
   fields.map(([k,title],i)=>{const show=n=>i<3?dec(n):value(n,i>3?' '+t('м|м|m'):'');return row(t(title),show(r.actual[k]),show(r.ref[k]))}).join('')+
   '<p>'+t('Скорости в км/ч. Расстояния от старта по эталону.|Швидкості у км/год. Відстані від старту за еталоном.|Speeds in km/h. Distances from the reference start line.')+'</p></div>';
 }
 function paintMap(l,full){
  const data=full?report.data:current;
  const turns=data?.turns?.length?data.turns:!full&&shape.length?trackTurns:[];
  const rows=turns.length?turns.map((z,i)=>({actual:{},ref:{},loss_ms:null,...z,...l?.fixed?.[i]})):l?.rows||[];
  const best=rows.reduce((a,b)=>(b.loss_ms??-Infinity)>(a?.loss_ms??-Infinity)?b:a,rows[0]);
  let r=rows.find(x=>x.n===selected)||best;
  if(r&&num(r.loss_ms)&&!report?.loading)selected=r.n;
  let geometry=!turns.length&&l?.trace?.length?l.trace:data?.path?.length?data.path:full?[]:shape;
  const measured=!rows.length&&l?.brakingZones?.length?l.brakingZones:null;
  const neutral=!measured&&!full&&!rows.length&&guideMap?.rows.length?guideMap:null;
  if(neutral)geometry=neutral.path;
  if(!geometry.length&&!full&&latest?.model.locked&&latest.profile?.path?.length&&latest.profile?.car===car)
   geometry=latest.profile.path.filter((_,i)=>i%4===0).map(p=>[p[0],p[2]]);
  const target=full?'review':'course';
  const noData=full&&report.loading?t('Сравниваю повороты…|Порівнюю повороти…|Comparing corners…'):l&&lapNote(l)?lapNote(l)+' · '+t('Не используется как эталон|Не використовується як еталон|Not used as reference'):t('Для сравнения нужен полный круг и подходящий эталон этой машины.|Для порівняння потрібне повне коло й відповідний еталон цього авто.|Complete a lap with a matching car reference to compare zones.');
  let html='';
  if(full){
   const idx=data.laps.indexOf(l);
   html='<div class="line head">'+headerButton('back','return','К темпу|До темпу|Back to pace')+'<h2>'+t('Разбор|Розбір|Review')+' · '+lap()+' '+l.lap+'</h2><div class="line">'+
    (idx>0?btn('prev','‹','square',t('Предыдущий|Попередній|Previous')):'')+(idx<data.laps.length-1?btn('next','›','square',t('Следующий|Наступний|Next')):'')+'</div></div>'+
    tiles([[lap()+' '+l.lap,time(l.ms)],[l.ideal?t('Сборный|Збірний|Composite'):l.ref_lap?lap()+' '+l.ref_lap:t('Эталон|Еталон|Reference'),time(l.ref_ms)],[t('Разница|Різниця|Difference'),l.ref_ms?diff(l.ms-l.ref_ms):dash]])+
    '<small>'+esc(data.trackId)+(l.retrospective?' · '+t('Сравнение после заезда|Порівняння після заїзду|Post-race comparison'):'')+'</small>';
  }
  if(!full)projection=null;
  const compared=rows.some(x=>num(x.loss_ms));
  html+='<div class="map"><div class="line"><b>'+(compared?lap()+' '+l.lap+' · '+t('к эталону|до еталона|vs reference'):t('Карта трассы|Мапа траси|Circuit map'))+'</b>'+
   (l&&(r||measured&&!full)?btn(full?'all':'detail',full?t('Все зоны ↓|Усі зони ↓|All zones ↓'):t('Разбор ›|Розбір ›|Review ›'),'lime'):'')+'</div>'+plot(geometry,measured||neutral?.rows||rows,!full)+
   (compared?'<div class="legend"><i style="background:var(--g)"></i>'+t('Выигрыш|Виграш|Gain')+'<i style="background:#ff756b"></i>'+t('Потеря|Втрата|Loss')+'<i style="background:#becada"></i>±0.03 '+sec()+'</div>':'')+'</div>';
  if(measured){
   const z=measured.find(x=>x.n===selected)||measured[0];
   html+='<div class="card" id="zoneCard"><h2>'+lap()+' '+l.lap+' · '+t('Торможение|Гальмування|Braking')+' '+z.n+'</h2><p>'+
    t('Начало → минимум|Початок → мінімум|Start → minimum')+' ≈ '+z.braking+' → '+z.minimum+' '+t('км/ч|км/год|km/h')+'</p><small>'+
    (full&&report.loading?noData:t('Зоны по педали тормоза. Без сравнения времени.|Зони за педаллю гальма. Без порівняння часу.|Brake pedal zones. No time comparison.'))+'</small></div>';
  }
  else if(neutral)html+='<p class="card">'+t('Зоны эталона. Для сравнения проедь полный круг без пауз.|Зони еталона. Для порівняння проїдь повне коло без пауз.|Reference zones. Complete a lap without pauses to compare.')+'</p>';
  else if(!r)html+='<p class="card">'+(error&&!full?t('Ошибка загрузки|Помилка завантаження|Loading failed'):noData)+'</p>';
  else{
   html+='<div class="card" id="zoneCard"><div class="line"><h2>'+zone()+' '+r.n+' '+side(r)+'</h2><b style="color:'+tint(r.loss_ms)+'">'+winner(r.loss_ms)+'</b></div><p>'+(full&&report.loading?noData:turns.length&&!num(r.loss_ms)?t('Поворот трассы · без сравнения времени|Поворот траси · без порівняння часу|Circuit turn · no time comparison'):advice(r))+'</p>'+
    (full&&r.phases?'<div class="line">'+['entry','middle','exit'].map((key,i)=>'<small>'+
      [t('Вход|Вхід|Entry'),t('Середина|Середина|Middle'),t('Выход|Вихід|Exit')][i]+
      ' <b style="color:'+tint(r.phases[key])+'">'+diff(r.phases[key])+'</b></small>').join('')+'</div>':'')+
    (full?comparison(r,l):'<small>'+t('Вход|Вхід|Entry')+' · '+value(r.actual.entry_kmh,' '+t('км/ч|км/год|km/h'))+'</small>')+'</div>';
   if(full){
    const valid=rows.filter(x=>num(x.loss_ms)),max=Math.max(1,...valid.map(x=>Math.abs(x.loss_ms)));
    const gain=valid.reduce((s,x)=>s+Math.min(0,x.loss_ms),0),loss=valid.reduce((s,x)=>s+Math.max(0,x.loss_ms),0),total=l.ms-l.ref_ms;
    html+='<div class="card" id="all"><div class="line"><h2>'+t('Все зоны|Усі зони|All zones')+'</h2><small>'+valid.length+' / '+rows.length+'</small></div>'+
     rows.map(x=>btn('select'+x.n,'<span>'+x.n+' '+side(x)+'</span><span class="bar"><i style="width:'+Math.abs(x.loss_ms||0)/max*100+'%;background:'+tint(x.loss_ms)+'"></i></span><b style="color:'+tint(x.loss_ms)+'">'+diff(x.loss_ms)+'</b>','row'+(x.n===selected?' chosen':''))).join('')+
     (compared?[['Выиграно|Виграно|Gained',gain],['Потеряно|Втрачено|Lost',loss],['Другие участки|Інші ділянки|Other sections',total-gain-loss],['Итого|Разом|Total',total]]:[]).map(([s,n])=>'<div class="row">'+t(s)+'<b>'+diff(n)+' '+sec()+'</b></div>').join('')+
     '<small>'+t('Другие участки включают прямые и пропуски.|Інші ділянки включають прямі та пропуски.|Other sections include straights and gaps.')+'</small></div>';
   }
  }
  if(full)html+=techReview(l?.tech)+btn('return',t('К темпу|До темпу|Back to pace'),'link');
  putHTML(target,html);
 }
 function techReview(r){
  if(!r)return '';
  const notes={
   abs:'ABS · проверь плавность торможения|ABS · перевір плавність гальмування|ABS · review brake pressure',
   tcs:'TCS · плавнее открывай газ|TCS · плавніше додавай газ|TCS · ease onto the throttle',
   loose:'Рыхлое покрытие · проверь траекторию|Пухке покриття · перевір траєкторію|Loose surface · check the line',
   kerb:'Поребрик · сравни скорость выхода|Поребрик · порівняй швидкість виходу|Kerb · compare exit speed',
   under:'Возможен снос · проверь скорость входа|Можливе знесення · перевір швидкість входу|Possible understeer · check entry speed',
   over:'Возможен занос · проверь работу газом|Можливий занос · перевір роботу газом|Possible oversteer · check throttle input'
  };
  let rows='';
  for(const [key,label] of Object.entries(notes)){
   const e=r.events?.[key];
   if(num(e?.[0])&&num(e?.[1]))rows+='<p>'+t(label)+'<br><small>'+t('Первый эпизод|Перший епізод|First seen')+' · '+value(e[1],t(' м| м| m'))+' · '+t('всего|усього|total')+' '+dec(e[0],2)+' '+sec()+'</small></p>';
  }
  for(let g=1;g<=7;g++)if(num(r.shift?.[g]))rows+='<p>'+g+' → '+(g+1)+' ≈ '+value(r.shift[g],' RPM')+'</p>';
  return '<div class="card"><div class="line"><b>'+t('Техника · оценка|Техніка · оцінка|Technique · estimate')+'</b><small>GT7 C</small></div>'+
   (r.peak>0?'<small>'+t('Боковая нагрузка|Бічне навантаження|Lateral load')+' · '+dec(r.peak,2)+' g</small>':'')+
   (rows||'<p>'+t('Нет устойчивых признаков|Немає стійких ознак|No sustained events')+'</p>')+'</div>';
 }
 function paintTechnique(m,model){
  const f=model.f,c=model.fresh&&f.c,r=f.tech?.review,trend=model.fresh&&m.stint?.brakeTrend;
  const box=el('analysis340');if(!box)return;
  box.hidden=!c&&!trend?.state;
  if(box.hidden)return;
  const lines=[];
  if(c){
   lines.push(['GT7 C',c.category,c.surface].filter(Boolean).join(' · '));
   const angle=k=>num(c[k])?dec(c[k]*180/Math.PI)+'°':dash;
   lines.push(t('Руль · колёса|Кермо · колеса|Steering · wheels')+'   '+angle('steer')+' · '+angle('left')+' / '+angle('right'));
   lines.push(t('Боковое · продольное|Бічне · поздовжнє|Lateral · longitudinal')+'   '+dec(c.lat/9.80665,2)+' / '+dec(c.longitudinal/9.80665,2)+' g');
   lines.push('ABS ≈ '+dec(r?.events?.abs?.[0]||0,2)+' '+sec()+'   TCS ≈ '+dec(r?.events?.tcs?.[0]||0,2)+' '+sec());
   if(f.tech?.balance)lines.push(f.tech.balance==='under'?t('Возможен снос|Можливе знесення|Possible understeer'):t('Возможен занос|Можливий занос|Possible oversteer'));
   if(num(r?.shift?.[f.gear]))lines.push('↑ ≈ '+r.shift[f.gear]+' RPM');
  }
  if(trend?.state){
   lines.push(t('Потеря замедления|Втрата уповільнення|Deceleration loss')+' · '+(num(trend.loss)?dec(Math.max(0,trend.loss))+'%':t('Сбор данных|Збір даних|Learning')));
   if(trend.state==='check')lines.push(t('Падает темп. Проверь шины|Падає темп. Перевір шини|Pace dropping. Check tyres'));
  }
  put('techValues',lines.join('\n'));
 }
 function lapNote(x){
  if(x.reason==='candidate'&&x.ms>0)return '';
  const note=({surface:'Выезд с трассы|Виїзд із траси|Off track',partial:'Неполный|Неповне|Partial lap',gap:'Разрыв данных|Розрив даних|Data gap',
   pause:'Пауза|Пауза|Paused',pit:'Пит-лейн|Піт-лейн|Pit lane',outside:'Заезд прерван|Заїзд перервано|Run ended',
   interrupted:'Прерван|Перервано|Interrupted'})[x.reason];
  return t(note||(x.ms>0?'Вне зачёта|Поза заліком|Excluded':'Нет времени GT7|Немає часу GT7|No GT7 time'));
 }
 function list(){
  const laps=histogram(),best=current?.best_ms??Math.min(...laps.filter(x=>x.reason==='candidate'&&x.ms>0).map(x=>x.ms));
  putHTML('laps','<div class="card"><div class="line"><h2>'+t('Круги заезда|Кола заїзду|Session laps')+'</h2><small>'+t('К лучшему для анализа|До найкращого для аналізу|Vs best eligible lap')+'</small></div>'+
   (current?.before?btn('older',t('Ранее|Раніше|Earlier'),'link'):'')+
   (laps.length?laps.map((x,i)=>btn('lap'+i,'<span>'+lap()+' '+x.lap+(lapNote(x)?'<small class="lapNote">'+lapNote(x)+'</small>':'')+'</span><b>'+time(x.ms)+'</b><b class="'+(x.reason==='candidate'&&x.ms===best?'lime':'muted')+'">'+(x.reason!=='candidate'||!num(best)?dash:x.ms===best?t('Лучший|Найкраще|Best'):diff(x.ms-best))+'</b><i>›</i>','row')).join(''):'<p>'+t('Нет завершённых кругов|Немає завершених кіл|No completed laps')+'</p>')+
   '</div>'+(laps.length?'<p class=hint>'+t('Нажми на круг для разбора по зонам|Торкнися кола для розбору за зонами|Tap a lap for a corner breakdown')+'</p>':'')+btn('history',t('История и записи|Історія та записи|History and recordings')+' ›','link'));
 }
 function paintData(){
  // A review owns a snapshot. Background updates to the lap list must
  // not replace its buttons between pointerdown and pointerup.
  const k=report||[version,tab,selected,locale].join('/');
  if(k===cacheKey)return;
  if(report)paintMap(report.item,true);
  else if(tab===0){viewLap=histogram().at(-1);paintMap(viewLap,false)}
  else if(tab===2)list();
  cacheKey=k;
 }
 function frame(m,model,profile,urgent){
  latest={m,model,profile,urgent};
  if(view.host.hidden)return;
  if(locale!==lang())base();
  const now=performance.now(),f=model.f;
  if(urgent||!el('flash').hidden){
   const flash=el('flash');flash.hidden=!urgent;flash.textContent=urgent?q('cue').textContent:'';flash.style.color=q('cue').style.color;
   if(urgent&&el('sheet').open)el('sheet').close();
  }
  if(now<nextPaint&&(!m.f?.finished||finish?.lid===m.f.finishLid&&finish?.ms===m.f.finishMs)&&f.lid===lapId&&(!f.sid||sid===f.sid))return;
  nextPaint=now+95;follow(m,model);followPit(m,model,urgent);paintData();
  if(report)return;
  const live=model.ok;
  const speed=value(f.speed,' '+t('км/ч|км/год|km/h'));
  put('connection',q('link').textContent);
  put('track',live&&m.trackName&&m.trackName!=='Трасса не определена'?m.trackName:live?current?.trackId||t('Поиск трассы|Пошук траси|Finding circuit'):q('link').textContent);
  put('vehicle',[live?(m.carName||'').replace(/^Авто (?=\d+$)/,t('Авто |Авто |Car ')):'',window.apexAndroid?'Android':'',discord()?'Discord · PS5':''].filter(Boolean).join(' · '));
  put('lap',live?(f.finished?t('Финиш|Фініш|Finish'):lap()+' '+q('lap').textContent):'');
  for(const id of ['now','delta','ref','km','gear','range','fuel','balance'])put(id,q(id).textContent||dash);
  // First-lap GT7 time includes the rolling start. Retain its offset across
  // short gaps in clock validation, without changing pedal deadlines.
  if(!live||f.finished||!f.lid||!num(f.t))clock=null;
  else{
   const ms=Math.round(f.t*1000);
   if(!clock||clock.lid!==f.lid||clock.sid!==f.sid||ms<clock.ms)
    clock={lid:f.lid,sid:f.sid,offset:0,last:0};
   clock.ms=ms;
   if(model.fresh&&num(f.gameMs))clock.offset=f.gameMs-ms;
   clock.last=Math.max(clock.last,ms+clock.offset);
   if(clock.offset)put('now',time(clock.last));
  }
  const refLabel=el('ref').previousElementSibling;
  if(!model.locked&&m.remoteRefMs>0&&live)put('ref',time(m.remoteRefMs));
  const label=model.locked||m.remoteRefMs>0&&live?t('Эталон|Еталон|Reference'):t('Лучший|Найкраще|Best');
  if(refLabel.textContent!==label)refLabel.textContent=label;
  el('delta').style.color=tint(f.delta);
  put('speed',tab===1?t('Осталось |Залишилось |Left ')+q('lapsToFinish').textContent:speed+' · '+q('gear').textContent);
  const voice=q('raceVoice').ariaPressed==='true',coach=q('quickCoach').ariaPressed==='true';
  if(control('voice').dataset.on!==String(voice)){
   control('voice').innerHTML=svg(voice?'sound':'mute');control('voice').classList.toggle('lime',voice);
   control('voice').dataset.on=String(voice);
  }
  const cb=control('coach');cb.classList.toggle('lime',coach);cb.disabled=q('quickCoach').disabled;
  const caption=t('Тренер|Тренер|Coach')+' '+(coach?'✓':t('выкл|вимк|off'));
  if(cb.textContent!==caption)cb.textContent=caption;
  put('zone',q('zone').textContent);put('call',q('cue').textContent);
  put('target',model.z?q('entry').textContent+' '+q('units').textContent:'');
  put('distance',model.mark?[q('mark'),q('distance'),q('unit')].map(x=>x.textContent).join(' '):'');
  const phase=!model.ok?'offline':model.pit?'pit':model.z&&model.entered?'corner':
   model.z&&num(model.eta)&&model.eta<=5?'approach':'race';
  el('cueBox').dataset.phase=phase;
  if(m.f?.dynamics&&model.fresh&&!urgent){
   if(phase==='pit'){
    put('zone',t('Боксы|Бокси|Pits'));put('target','');put('distance','');
    put('call',m.serviceSummary||t('Пит-стоп|Піт-стоп|Pit stop'));
   }
   if(phase==='approach'||phase==='corner')put('zone',(phase==='approach'?t('Подход|Підхід|Approach'):t('Поворот|Поворот|Corner'))+' '+model.z.n+' · '+q('zone').textContent);
  }
  if(tab===0&&projection&&el('marker')){
   const pos=f.pos,marker=el('marker');const valid=model.fresh&&Array.isArray(pos)&&num(pos[0])&&num(pos[2]);
   marker.setAttribute('visibility',valid?'visible':'hidden');
   if(valid)marker.setAttribute('transform','translate('+projection([pos[0],pos[2]])+')');
  }
  if(tab===1){
   paintDynamics(model.fresh?m.f?.dynamics:null,m.f?.zone);
   const a=model.fresh&&f.ext?.v===1?f.ext:null;
   const high=a?.rpmHigh?.value,low=a?.rpmLow?.value,gear=a?.suggestedGear?.value;
   const forward=Number(f.gear)>0&&Number(f.gear)<=10&&!f.finished&&m.state==='running';
   const prompt=forward&&num(gear)&&gear!==Number(f.gear)?'GT7 '+gear+' · ':'';
   const lamp=forward&&high>0&&f.rpm>=high?'↑ ':forward&&low>0&&f.rpm>=low?'● ':'';
   put('rpm',prompt+lamp+value(f.rpm,' '+t('об/мин|об/хв|rpm')));
   const diag=el('groupA');diag.hidden=!a||!a.suggestedGear;
   if(!diag.hidden&&diag.open)put('aValues',Object.entries(a).filter(([k])=>k!=='v')
     .map(([k,v])=>k+' · '+(Array.isArray(v?.value)?v.value.map(x=>dec(x,3)).join(' / '):dec(v?.value,3))).join('\n'));
   const percent=Math.min(100,Math.round(100*(f.rpm||0)/Math.max(1,high||f.rpmMax||m.maxRpm||9000)));
   paintTechnique(m,model);
   el('revbar').style.background='linear-gradient(90deg,#c0fc42 0%,#c0fc42 '+percent+'%,#394756 '+percent+'%)';
   for(const k of ['gas','brake']){put(k,value(f[k],'%'));el(k+'Bar').style.width=(f[k]||0)+'%'}
  }
  if(tab===1||tab===3){
   put('surface',document.querySelector('#weather [data-surface][aria-pressed=true]')?.textContent||dash);
   put('left',q('lapsToFinish').textContent);
   put('strategy',q('strategyAction').hidden?'':q('strategyAction').textContent);
   paintTyres(m,model);
  }
 }

 function toggleQuick(){
  const dialog=el('sheet');
  const controls=[['coachRole','Тренер|Тренер|Coach'],['engineerRole','Инженер|Інженер|Engineer'],['spotterRole','Споттер|Спотер|Spotter'],['important','Только важное|Тільки важливе|Important only'],['serviceVoice','Топливо и шины|Пальне та шини|Fuel and tyres']];
  const android=$('mobileLead')?'mobile':'discord';
  dialog.innerHTML='<div class="line"><h2>'+t('Быстрые настройки|Швидкі налаштування|Quick controls')+'</h2>'+btn('dismiss','×','square')+'</div>'+
   (discord()&&$(android+'Earlier')?'<p>'+t('Задержка Discord|Затримка Discord|Discord delay')+'</p><div class="pair">'+['Later','Earlier'].map(k=>btn('copy'+android+k,esc($(android+k).textContent||k),'chip')).join('')+'</div>':'')+
   controls.filter(([id])=>$(id)).map(([id,name])=>btn('copy'+id,'<span>'+t(name)+'</span><span class="switch"></span>','row')).join('')+
   btn('weather',t('Покрытие|Покриття|Surface')+' ›','row')+
   btn('install',esc($('installBtn').textContent),'row')+btn('settings',t('Все настройки|Усі налаштування|All settings')+' ›','link');
  control('install').disabled=$('installBtn').disabled;
  for(const x of dialog.querySelectorAll('[data-action^=copy]')){
   const target=$(x.dataset.action.slice(4));x.disabled=target.disabled;
   if(target.type==='checkbox')x.setAttribute('aria-pressed',target.checked);
  }
  if(!dialog.open)dialog.showModal();
 }
 function weather(){
  const sheet=el('sheet'),opts=[...document.querySelectorAll('#weather [data-surface]')];
  sheet.innerHTML='<div class="line"><h2>'+t('Покрытие|Покриття|Surface')+'</h2>'+btn('dismiss','×','square')+'</div><p>'+t('Выбери вручную по индикатору GT7.|Вибери вручну за індикатором GT7.|Select manually using the GT7 indicator.')+'</p>'+
   opts.map((x,i)=>btn('road'+i,esc(x.textContent)+(x.ariaPressed==='true'?' ✓':''),'row')).join('');
  sheet.showModal();
 }
 function change(n){
  if(n<0||n>=label.length)return;
  pitReturn=null;
  tab=n;report=null;selected=null;fromHistory=false;prefs.setItem(key+'.page',n);
  shell();redraw();
 }
 function redraw(){
  nextPaint=0;cacheKey='';paintData();
  if(latest)view.refresh();
 }
 function review(data,item,archive=false){
  if(!item)return;
  pitReturn=null;
  tab=2;report={data,item};fromHistory=archive;selected=null;
  const postRace=(archive||previous)&&(!latest||latest.m.state!=='running'||latest.m.f?.finished);
  const needsFixed=data.turns?.length&&!item.fixed&&Number.isInteger(item.lap);
  if(data.sid&&['candidate','partial','surface'].includes(item.reason)&&(item.ms||item.reason==='partial')&&
     (needsFixed||postRace&&!item.rows?.length)){
   const request=report;
   request.loading=true;
   // During a race only request the compact page ending at the selected lap.
   // Full trajectory reconstruction stays disabled until the car finishes.
   get('sessions/'+encodeURIComponent(data.sid)+(postRace?'/pilot?review='+encodeURIComponent(item.id):'/dashboard?before='+(item.lap+1)))
    .then(result=>{
     if(!postRace){
      if(result?.sid!==data.sid||result.car!==data.car||result.trackId!==data.trackId)return;
      result=result.laps.find(x=>x.id===item.id);
     }
     if(result?.id===item.id&&result.retrospective&&result.rows?.length)Object.assign(item,result);
     else if(result?.id===item.id&&(result.brakingZones?.length||result.fixed?.length))Object.assign(item,result);
    }).catch(()=>{}).finally(()=>{
     if(report!==request)return;
     request.loading=false;cacheKey='';paintData();
    });
  }
  shell();paintData();
 }
 function act(a){
  if(a.startsWith('copy')){const x=$(a.slice(4));if(x&&!x.disabled)x.click();toggleQuick();return}
  if(el('sheet').open)el('sheet').close();
  if(a.startsWith('page'))return change(+a.slice(4));
  if(a.startsWith('road')){document.querySelectorAll('#weather [data-surface]')[+a.slice(4)]?.click();redraw();return}
  if(a.startsWith('lap'))return review(current,histogram()[+a.slice(3)]);
  if(a.startsWith('zone')||a.startsWith('select')){
   selected=+a.replace(/\D/g,'');cacheKey='';paintData();
   if(a.startsWith('select'))el('zoneCard')?.scrollIntoView({block:'start'});return;
  }
  if(a==='prev'||a==='next'){
   if(report){const {data,item}=report;review(data,data.laps[data.laps.indexOf(item)+(a==='next'?1:-1)],fromHistory)}return;
  }
  switch(a){
   case 'pitReturn':if(pitReturn)change(pitReturn.tab);break;
   case 'return':{const archive=fromHistory;change(2);if(archive)$('historyDialog').showModal();break}
   case 'older':if(current?.before)fetchLaps(sid,current.before);break;
   case 'detail':review(current,viewLap);break;
   case 'all':el('all')?.scrollIntoView({block:'start'});break;
   case 'quick':toggleQuick();break;
   case 'install':
    open('racePage','#installBtn');
    if($('installHelp').hidden)$('installBtn').click();
    break;
   case 'weather':weather();break;
   case 'voice':q('raceVoice').click();break;
   case 'coach':q('quickCoach').click();break;
   case 'tyres':q('detail').showModal();break;
   case 'fuel':q('fuelDetail').showModal();break;
   case 'settings':open('racePage');break;
   case 'ask':open('teamPage','#askPanel');break;
   case 'plan':open('racePage','#strategyEnabled');break;
   case 'history':history();break;
  }
 }
 root.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b)act(b.dataset.action)});
 root.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&(report||el('sheet').open)){e.stopPropagation();if(!el('sheet').open)act('return')}
  if(e.key==='Enter'&&e.target.tagName==='g')act(e.target.dataset.action);
 });
 let start;
 root.addEventListener('touchstart',e=>{start=e.touches.length===1&&!el('sheet').open?e.touches[0]:null},{passive:true});
 root.addEventListener('touchcancel',()=>start=null);
 root.addEventListener('touchend',e=>{
  if(!start)return;
  const end=e.changedTouches[0],dx=start.clientX-end.clientX,dy=start.clientY-end.clientY;
  start=null;
  if(Math.abs(dx)>56&&Math.abs(dx)>1.6*Math.abs(dy)){
   if(report)act(dx>0?'next':'prev');else change(tab+Math.sign(dx));
  }
 },{passive:true});
 classic.inert=true;
 classic.style.visibility='hidden';
 new MutationObserver(()=>{base();redraw()}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 base();redraw();
 return {frame,enabled:()=>true,focus:()=>control('settings')?.focus({preventScroll:true}),
  fallback(){nextPaint=0;cacheKey='';if(el('connection'))el('connection').textContent=t('Повтор…|Повтор…|Retrying…')},
  archive(data,item){review(data,item,true)}
 };
};

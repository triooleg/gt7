'use strict';
// The history panel receives a compact local report. It never subscribes to live frames.
window.Pilot=(()=>{
 const valid=Number.isFinite;
 const clock=ms=>{
  if(!valid(ms)||ms<=0)return '—';
  ms=Math.round(ms);
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
 };
 const css=`
 .pilot28{--line:#344150;--muted:#afbdca;--accent:#c0fc45;--slow:#ff987e;background:linear-gradient(160deg,#1d2933,#12191f 320px);border:1px solid var(--line);border-radius:18px;margin:14px 0;padding:14px;color:#f4f7fb;line-height:1.42;font-size:14px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
 .pilot28 .p-title{letter-spacing:.09em;text-transform:uppercase;font-weight:750;font-size:12px;color:var(--accent)}
 .pilot28 .p-hero{font-size:20px;font-weight:730;margin:3px 0}
 .pilot28 .p-cells{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,123px),1fr));gap:7px;margin-top:11px}
 .pilot28 .p-cell{background:#10161ccc;border-radius:11px;padding:9px;display:flex;flex-direction:column;justify-content:space-between}
 .pilot28 .p-number{font-size:17px;font-weight:700;white-space:nowrap;margin-top:4px}
 .pilot28 .p-small{font-size:13px;color:var(--muted)}
 .pilot28 .p-good{color:var(--accent)}
 .pilot28 .p-loss{color:var(--slow)}
 .pilot28 .p-line{border-top:1px solid var(--line);margin-top:15px;padding-top:13px}
 .pilot28 .p-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:8px 0}
 .pilot28 .p-score{display:grid;grid-template-columns:minmax(0,1.5fr) 1fr 39px;align-items:center;gap:9px;margin:10px 0}
 .pilot28 .p-bar{background:#32404d;height:6px;border-radius:6px;overflow:hidden}
 .pilot28 .p-fill{height:100%;background:var(--accent)}
 .pilot28 .p-note{background:#222e30;border-left:3px solid var(--accent);padding:10px 12px;margin-top:13px;border-radius:0 10px 10px 0}
 .pilot28 .p-chart{display:flex;align-items:flex-end;gap:3px;height:94px;margin-top:12px;background:#10161c;border-radius:10px;padding:7px 5px}
 #list .pilot28 .p-chart button,.pilot28 .p-chart button{width:auto;min-width:0;flex:1;padding:0;height:100%;background:transparent;color:var(--muted);display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;font-size:11px}
 .pilot28 .p-stick{width:76%;max-width:28px;background:#7198bb;border-radius:4px 4px 0 0}
 .pilot28 button[aria-pressed=true] .p-stick{background:var(--accent)}
 .pilot28 .p-chart button[aria-pressed=true]{color:var(--accent)}
 .pilot28 summary{padding:9px 0;font-weight:650;color:#f4f7fb}
 .pilot28 .p-map{width:100%;display:block;margin:10px 0;background:#0b1117;border-radius:12px}
 .pilot28 .p-picks{display:flex;flex-wrap:wrap;gap:5px}
 #list .pilot28 button,.pilot28 button{font:600 14px system-ui;margin:0;border:0;padding:8px;min-height:44px;background:#2d3a46;color:#f4f7fb;border-radius:10px;cursor:pointer}
 #list .pilot28 .p-picks button,.pilot28 .p-picks button{flex:1 1 44px;width:auto}
 #list .pilot28 button[aria-pressed=true],#list .pilot28 .p-save,.pilot28 .p-save{background:var(--accent);color:#111820}
 #list .pilot28 .p-save,.pilot28 .p-save{width:100%;margin:15px 0 0}
 .pilot28 button:focus-visible{outline:2px solid white;outline-offset:1px}
 .pilot28 .p-compare{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:10px 0}
 .pilot28 .p-compare label{display:grid;grid-template-columns:minmax(0,1fr);gap:5px;min-width:0;font-weight:650}
 .pilot28 select{width:100%;min-height:44px;min-width:0;color:inherit;background:#10161c;border:1px solid var(--line);padding:7px;border-radius:10px;font:600 14px system-ui}
 #list .pilot28 .p-a,.pilot28 .p-a{color:#6fd8ff}#list .pilot28 .p-b,.pilot28 .p-b{color:#efa9ff}
 .pilot28 .p-stage>.p-row>.p-small{white-space:nowrap}
 #list .pilot28 .p-stage>.p-row>button{flex:1;width:auto}
 .pilot28 .p-keys{display:flex;gap:6px 11px;flex-wrap:wrap;line-height:1.25;font-size:12px}
 .pilot28 .p-keys span::before{content:'●';margin-right:4px}
 .pilot28 .p-scrub{accent-color:var(--accent);margin:0;padding:0;display:block;width:100%;min-height:44px}
 .pilot28 .p-columns{display:grid;grid-template-columns:1.05fr 1fr 1fr;gap:9px;align-items:center;margin:7px 0}
 .pilot28 .p-columns b{font-size:13px;text-align:right}
 .pilot28 .p-columns .p-fill{background:currentColor}
 .pilot28 .p-frame{background:#10161c;padding:10px;margin:9px 0;border-radius:12px}
 .pilot28 .p-frame .p-number{font-size:15px;white-space:normal}
 .pilot28 .p-map + .p-map{margin-top:0}
 .pilot28 .p-garage select{margin:10px 0 0}
 .pilot28 .p-card-title{font-size:16px;font-weight:700;margin-bottom:4px}
 .pilot28 button:disabled{opacity:.55}
 `;
 function mount(host,r,fetchPair){
  if(!r?.count||!r.metrics)return;
  const lang=document.documentElement.lang;
  const t=(ru,uk,en)=>lang==='en'?en:lang==='uk'?uk:ru;
  const num=(x,d=0)=>valid(x)?x.toFixed(d).replace('.',lang==='en'?'.':','):'—';
  const sec=ms=>valid(ms)?num(ms/1000,3)+t(' с',' с',' s'):'—';
  const pct=x=>valid(x)?num(x)+'%':'—';
  const speed=x=>valid(x)?num(x,1)+t(' км/ч',' км/год',' km/h'):'—';
  function el(parent,tag,cls='',text=''){
   const e=document.createElement(tag);e.className=cls;e.textContent=text;parent.append(e);return e;
  }
  const box=(p,cls,text)=>el(p,'div','p-'+cls,text);
  const panel=el(host,'div','pilot28');panel.translate=false;
  if(!document.getElementById('pilot28-style'))el(document.head,'style','',css).id='pilot28-style';
  const cells=p=>box(p,'cells');
  function cell(p,label,value,accent=''){
   const b=box(p,'cell');box(b,'small',label);box(b,'number '+accent,value);
  }
  function section(label){
   const b=box(panel,'line');box(b,'title',label);return b;
  }
  const skills={
   consistency:t('Стабильность','Стабільність','Consistency'),
   braking:t('Торможение','Гальмування','Braking'),
   coasting:t('Накат','Рух накатом','Coasting'),
   traction:t('Сцепление','Зчеплення','Traction'),
   exits:t('Разгон на выходе','Розгін на виході','Exit acceleration'),
   corners:t('Повороты','Повороти','Cornering')
  };
  const data={r,t,panel,skills,sec,speed,pct,num,el,box,cells,cell,section,fetchPair};
  profile(data);
  if(!r.recommendations?.length)focus(data);
  if(!duel(data))map(data);
  recommendations(data);
  achievements(data);
  garage(data);
  comparison(data);
  goal(data);
  historyCharts(data);
  download(data);
 }
 // 2.22.0
 function profile({r,t,panel,skills,sec,speed,pct,num,el,box,cells,cell}){
  box(panel,'title','APEX RADIO  /  GT7');
  box(panel,'hero',t('Мой пилотаж','Мій пілотаж','My driving'));
  box(panel,'small',[r.track,r.car].filter(Boolean).join('  ·  '));
  const times=cells(panel);
  cell(times,t('Лучший круг','Найкраще коло','Best lap'),clock(r.best_ms));
  if(valid(r.potential?.potential_ms)){
   cell(times,t('Потенциал','Потенціал','Potential'),clock(r.potential.potential_ms),'p-good');
   cell(times,t('Резерв','Резерв','Room to gain'),sec(r.potential.gain_ms));
  }else cell(times,t('Медиана','Медіана','Median'),clock(r.median_ms));
  if(valid(r.rating)){
   cell(times,t('Мой рейтинг','Мій рейтинг','My rating'),num(r.rating)+' / 100','p-good');
   box(panel,'small',t('Среднее за стабильность, торможение, разгон и повороты относительно своих кругов.',
    'Середнє за стабільність, гальмування, розгін і повороти відносно власних кіл.',
    'Average of consistency, braking, exit acceleration and cornering against your own laps.'));
  }
  for(const [key,label] of Object.entries(skills)){
   const x=r.skills?.[key];if(!valid(x))continue;
   const row=box(panel,'score');box(row,'label',label);
   box(box(row,'bar'),'fill').style.width=Math.max(0,Math.min(x,100))+'%';
   box(row,'value',pct(x));
  }
  if(r.count<3)box(panel,'small',t('Для оценки нужны три сопоставимых круга.','Для оцінки потрібні три зіставні кола.','Scores need three comparable laps.'));
  box(panel,'small',t('Оценки по твоим сопоставимым кругам. Потенциал — прогноз, результат не гарантирован.',
   'Оцінки за твоїми зіставними колами. Потенціал — прогноз, результат не гарантовано.',
   'Scores use your comparable laps. Potential is an estimate, not a guaranteed lap time.'));
  const detail=el(panel,'details','p-line');
  el(detail,'summary','',t('Педали · медианы','Педалі · медіани','Pedals · medians'));
  const m=r.metrics;
  for(const [label,value] of [
   [t('Время накатом','Час накатом','Coasting time'),sec(m.coast_ms)],
   [t('Плавность торможения','Плавність гальмування','Brake smoothness'),pct(m.smooth_pct)],
   [t('Повторные торможения','Повторні гальмування','Brake reapplications'),num(m.rebrakes,1)],
   [t('Повторные сбросы газа','Повторні скидання газу','Throttle lifts'),num(m.relifts,1)],
   [t('Вероятная пробуксовка','Імовірне буксування','Possible wheelspin'),sec(m.slip_ms)],
   [t('Возможная блокировка колёс','Можливе блокування коліс','Possible wheel lock'),sec(m.lock_ms)],
   [t('Газ → полный газ','Газ → повний газ','Throttle → full'),sec(m.accel_ms)],
   [t('Время в поворотах','Час у поворотах','Time in corners'),sec(m.corner_ms)],
   [t('Скорость через 100 м','Швидкість через 100 м','Speed after 100 m'),speed(m.exit_kmh)]
  ]){
   const row=box(detail,'row');box(row,'small',label);el(row,'b','',value);
  }
 }
 // 2.23.0
 function focus({r,t,panel,box}){
  const advice={
   consistency:t('Повтори точки торможения на трёх чистых кругах.','Повтори точки гальмування на трьох чистих колах.','Repeat your braking points for three clean laps.'),
   braking:t('Отпускай тормоз плавнее. Сравни скорость в апексе.','Відпускай гальмо плавніше. Порівняй швидкість в апексі.','Release the brake smoothly and compare apex speed.'),
   coasting:t('Сверь паузы между педалями с быстрым кругом. Сохрани накат там, где он помогает.','Зістав паузи між педалями зі швидким колом. Залиш накат там, де він допомагає.','Compare pedal gaps with your fast lap. Keep coasting where it helps.'),
   traction:t('Добавляй газ плавнее при распрямлении руля.','Додавай газ плавніше, коли вирівнюєш кермо.','Feed in throttle as you unwind the steering.'),
   corners:t('Выбери поворот на карте потерь. Повтори траекторию быстрого круга и сравни время участка.',
    'Вибери поворот на карті втрат. Повтори траєкторію швидкого кола й порівняй час ділянки.',
    'Pick a corner on the time map. Repeat your fast line and compare the section time.'),
   exits:t('Проверь, как скорость на входе влияет на разгон через 100 м.','Перевір, як швидкість на вході впливає на розгін через 100 м.','Compare entry speed with your speed 100 m after the corner.')
  };
  const skill=r.goal?.skill||r.focus;
  if(Object.prototype.hasOwnProperty.call(advice,skill))box(panel,'note',advice[skill]);
 }
 // 2.24.0
 function map({r,t,sec,speed,el,box,cells,cell,section}){
  const rows=(r.potential?.segments||[]).filter(s=>Array.isArray(s.points)&&s.points.length>1&&
    s.points.every(p=>Array.isArray(p)&&valid(p[0])&&valid(p[1])));
  if(!rows.length)return;
  const region=section(t('Карта потерь','Карта втрат','Time map'));
  box(region,'small',t('Выбери участок. Сравнение последнего круга с лучшим.','Вибери ділянку. Порівняння останнього кола з найкращим.','Select a section. Last lap compared with your best.'));
  const points=rows.flatMap(row=>row.points);
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  const scale=Math.min(272/Math.max(1,w),154/Math.max(1,h));
  const chart=svgNode(region,'svg',{viewBox:'0 0 300 182',class:'p-map','aria-hidden':'true'});
  const picks=box(region,'picks'),detail=box(region,'detail');detail.setAttribute('aria-live','polite');
  const route=rows.map(s=>s.points.map(([a,b])=>[150+(a-x-w/2)*scale,91+(b-y-h/2)*scale].join(',')).join(' '));
  const make=(points,color,width)=>svgNode(chart,'polyline',{points,stroke:color,'stroke-width':width,
   fill:'none','stroke-linejoin':'round','stroke-linecap':'round'});
  const parts=rows.map((s,i)=>{
   const line=make(route[i],!valid(s.loss_ms)||!s.loss_ms?'#94a6b7':s.loss_ms>0?'#ff987e':'#c0fc45',4);
   const hit=make(route[i],'transparent',17);hit.style.cursor='pointer';
   const btn=el(picks,'button','',String(s.n));btn.type='button';
   btn.setAttribute('aria-label',t('Участок ','Ділянка ','Section ')+s.n);
   btn.onclick=hit.onclick=()=>select(i);
   return {btn,line};
  });
  function select(index){
   parts.forEach(({btn,line},i)=>{
    btn.setAttribute('aria-pressed',String(index===i));
    line.setAttribute('stroke-width',index===i?7:4);
    line.setAttribute('opacity',index===i?1:.54);
   });
   const s=rows[index],d=s.loss_ms;
   detail.replaceChildren();
   const diff=!valid(d)?'—':d>0?t('Потеря ','Втрата ','Lost ')+sec(d):d<0?t('Выигрыш ','Виграш ','Gained ')+sec(-d):t('Без разницы','Без різниці','Even');
   const top=box(detail,'row');
   box(top,'label',t('Участок ','Ділянка ','Section ')+s.n);
   box(top,d>0?'loss':d<0?'good':'label',diff);
   const c=cells(detail);
   cell(c,t('Лучшее время','Найкращий час','Section best'),sec(s.best_ms));
   cell(c,t('Выход','Вихід','Exit speed'),speed(s.exit_kmh));
   cell(c,t('Эталон','Еталон','Reference'),speed(s.ref_exit_kmh));
  }
  select(rows.reduce((k,s,i)=>(s.loss_ms??-Infinity)>(rows[k].loss_ms??-Infinity)?i:k,0));
 }
 // 2.42–2.44. The reference (A) and compared lap (B) use the same distance gates.
 function technique({t,box,sec,num,speed,cells,cell},host,s){
  const metres=v=>num(v,1)+t(' м',' м',' m');
  const shift=v=>!valid(v)?'—':Math.abs(v)<.05?t('Вместе','Разом','Together'):
   metres(Math.abs(v))+(v>0?t(' позже',' пізніше',' later'):t(' раньше',' раніше',' earlier'));
  const group=cells(host);
  if(valid(s.line_m))cell(group,t('Отклонение линии','Відхилення лінії','Mean line offset'),metres(s.line_m));
  if(valid(s.exit_kmh))cell(group,t('Выход B','Вихід B','Exit B'),speed(s.exit_kmh),'p-b');
  if(valid(s.ref_exit_kmh))cell(group,t('Выход A','Вихід A','Exit A'),speed(s.ref_exit_kmh),'p-a');
  if(valid(s.gas_m))cell(group,t('Газ B','Газ B','Throttle B'),shift(s.gas_m));
  if(valid(s.full_m))cell(group,t('Полный газ B','Повний газ B','Full throttle B'),shift(s.full_m));
  if(valid(s.spread_ms))cell(group,t('Разброс','Розкид','Time spread'),sec(s.spread_ms));
  if(valid(s.gain_ms)&&s.gain_ms>0)cell(group,t('Резерв B','Резерв B','Potential gain B'),sec(s.gain_ms),'p-good');
  if(!valid(s.trail_ms)&&!valid(s.ref_trail_ms))return;
  box(host,'row',t('Торможение в повороте','Гальмування в повороті','Trail braking'));
  const line=box(host,'row');
  box(line,'a','A · '+sec(s.ref_trail_ms));box(line,'b','B · '+sec(s.trail_ms));
  box(host,'small',t('Оценка по времени на тормозе при смене направления. Дольше не всегда быстрее.',
   'Оцінка за часом на гальмі під час зміни напрямку. Довше не завжди швидше.',
   'Estimated from braking while changing direction. Longer is not always faster.'));
 }
 function svgNode(parent,tag,attrs){
  const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attrs))e.setAttribute(key,value);
  parent.append(e);return e;
 }
 function projection(rows){
  const xs=rows.flatMap(p=>[p[1],p[3]]),ys=rows.flatMap(p=>[p[2],p[4]]);
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
  const scale=Math.min(272/Math.max(1,w),154/Math.max(1,h));
  return (p,j)=>[150+(p[1+j]-x-w/2)*scale,91+(p[2+j]-y-h/2)*scale];
 }
 function usable(pair){
  const p=pair?.points;
  return !!(pair?.a&&pair.b&&Array.isArray(p)&&p.length>=2&&p.length<=2000&&
   p.every((a,i)=>Array.isArray(a)&&a.length>=13&&a.slice(0,13).every(valid)&&(!i||a[5]>=p[i-1][5]))&&
   Array.isArray(pair.segments)&&pair.segments.length>0&&pair.segments.every(s=>s&&
    Number.isInteger(s.first)&&Number.isInteger(s.last)&&s.first>=0&&s.first<s.last&&s.last<p.length));
 }
 // 2.45. When A and B are close, show opportunities established by other laps.
 function trackMap(d,host,pair,jump){
  const {t,box,el,sec}=d,{points,segments}=pair;
  const colors=['#c0fc45','#ff897a','#ffcf58','#73bfff','#94a6b7'];
  const labels=[t('Выигрыш','Виграш','Gain'),t('Потеря','Втрата','Loss'),
   t('Нестабильно','Нестабільно','Variable'),t('Резерв','Резерв','Opportunity'),t('Ровно','Рівно','Even')];
  function category(s){
   if(Math.abs(s.loss_ms)<=50&&s.gain_ms>50)return 3;
   if(s.spread_ms>=500)return 2;
   if(s.loss_ms>50)return 1;
   if(s.loss_ms< -50)return 0;
   if(s.gain_ms>50)return 3;
   return 4;
  }
  const keys=box(host,'keys');
  labels.forEach((label,i)=>el(keys,'span','',label).style.color=colors[i]);
  const chart=svgNode(host,'svg',{viewBox:'0 0 300 182',class:'p-map','aria-hidden':'true'});
  const xy=projection(points),picks=box(host,'picks'),detail=box(host,'frame');
  const zoom=svgNode(detail,'svg',{viewBox:'0 0 300 182',class:'p-map','aria-hidden':'true'});
  const description=box(detail,'detail');
  const section=t('Участок ','Ділянка ','Section ');
  const names=segments.map(s=>section+s.n+' · '+labels[category(s)]);
  function path(parent,points,color,width){
   return svgNode(parent,'polyline',{points,stroke:color,'stroke-width':width,fill:'none','stroke-linejoin':'round','stroke-linecap':'round'});
  }
  const parts=segments.map((s,i)=>{
   const route=points.slice(s.first,s.last+1).map(p=>xy(p,0).join(',')).join(' ');
   const line=path(chart,route,colors[category(s)],4);
   const target=path(chart,route,'transparent',17);target.style.cursor='pointer';
   const b=el(picks,'button','',String(s.n));b.type='button';
   b.setAttribute('aria-label',names[i]);
   b.onclick=target.onclick=()=>jump(s.first);
   return {line,b};
  });
  const head=svgNode(chart,'circle',{r:4,stroke:'#10161c','stroke-width':1.5,fill:'#fff','pointer-events':'none'});
  let selected,local,markers;
  function select(i){
   selected=i;
   const s=segments[i],chunk=points.slice(s.first,s.last+1);
   local=projection(chunk);
   parts.forEach(({line,b},j)=>{
    b.setAttribute('aria-pressed',String(i===j));
    line.setAttribute('stroke-width',i===j?7:4);
    line.setAttribute('opacity',i===j?1:.58);
   });
   zoom.replaceChildren();
   const colors=['#6fd8ff','#efa9ff'];
   colors.forEach((color,k)=>{
    const shape=path(zoom,chunk.map(p=>local(p,k*2).join(',')).join(' '),color,2.5);
    if(k)shape.setAttribute('stroke-dasharray','5 4');
   });
   markers=colors.map((fill,k)=>svgNode(zoom,'circle',{r:k?3:5,fill,stroke:'#10161c','stroke-width':1}));
   description.replaceChildren();
   const top=box(description,'row');
   const diff=s.loss_ms;
   box(top,'label',names[i]);
   if(valid(diff))box(top,diff>0?'loss':'good',(diff>0?t('Потеря ','Втрата ','Lost '):diff<0?t('Выигрыш ','Виграш ','Gained '):'')+sec(Math.abs(diff)));
   technique(d,description,s);
  }
  function move(node,[x,y]){node.setAttribute('cx',x);node.setAttribute('cy',y)}
  return index=>{
   const current=segments.findIndex(s=>index>=s.first&&index<s.last);
   const i=current>=0?current:index<segments[0].first?0:segments.length-1;
   if(i!==selected)select(i);
   move(head,xy(points[index],0));
   markers.forEach((marker,k)=>move(marker,local(points[index],k*2)));
  };
 }
 // 2.46. Replay runs locally and does not send frames into the live coach.
 function duel(d){
  const {r,t,section,el,box,num,pct,sec,fetchPair}=d;
  const initial=usable(r.pair)?r.pair:null;
  if(!initial&&(!fetchPair||!(r.laps?.length>=2)))return false;
  const area=section(t('Сравнение кругов','Порівняння кіл','Lap comparison'));
  box(area,'small',t('A — ориентир. B — сравниваемый круг. Данные синхронизированы по расстоянию.',
    'A — орієнтир. B — коло для порівняння. Дані синхронізовано за відстанню.',
    'A is the reference. B is the lap under review. Both are aligned by distance.'));
  const laps=r.laps||[initial.a,initial.b];
  const options=box(area,'compare');
  const names=[t('A · эталон','A · еталон','A · reference'),t('B · мой круг','B · моє коло','B · my lap')];
  const selectors=names.map((name,i)=>{
   const parent=el(options,'label',i?'p-b':'p-a',name),select=el(parent,'select');
   for(const lap of laps)el(select,'option','',lap.lap+' · '+clock(lap.ms)).value=lap.id;
   select.disabled=!fetchPair||laps.length<2;
   return select;
  });
  const status=box(area,'small');status.setAttribute('role','status');
  const stage=box(area,'stage');
  let pair=initial,stop,revision=0;
  function reset(){
   selectors[0].value=pair?.a.id??'';
   selectors[1].value=pair?.b.id??'';
  }
  selectors.forEach((select,k)=>select.onchange=async()=>{
   stop?.();
   if(selectors[0].value===selectors[1].value)selectors[1-k].value=(k?pair?.b.id:pair?.a.id)??'';
   const [a,b]=selectors.map(e=>e.value),id=++revision;
   stage.hidden=true;
   if(!a||!b||a===b){
    status.textContent=t('Выбери два разных круга.','Вибери два різні кола.','Choose two different laps.');
    return;
   }
   status.textContent=t('Сравниваю…','Порівнюю…','Comparing…');
   try{
    const next=a===initial?.a.id&&b===initial?.b.id?initial:await fetchPair(a,b);
    if(id!==revision||!area.isConnected)return;
    if(!usable(next)||next.a.id!==a||next.b.id!==b)throw Error('pair');
    pair=next;status.textContent='';render();
   }catch(e){
    if(id!==revision)return;
    reset();
    status.textContent=e.message==='409'?t('Дождись окончания заезда.','Дочекайся кінця заїзду.','Wait until the session ends.'):
     t('Круги не удалось сопоставить. Выбери другую пару.','Кола не вдалося зіставити. Вибери іншу пару.','Could not align these laps. Try another pair.');
   }finally{if(id===revision)stage.hidden=false}
  });
  function render(){
   reset();stage.replaceChildren();
   const {points,segments}=pair;
   const controls=box(stage,'row'),play=el(controls,'button'),distance=box(controls,'small');
   play.type='button';
   const scrub=el(stage,'input','p-scrub');
   scrub.type='range';scrub.min=0;scrub.max=points.length-1;scrub.step=1;
   scrub.setAttribute('aria-label',t('Позиция на трассе','Позиція на трасі','Track position'));
   const fields=[];
   for(const [i,title] of [t('Время','Час','Time'),t('км/ч','км/год','km/h'),t('Тормоз','Гальмо','Brake'),t('Газ','Газ','Throttle')].entries()){
    const row=box(stage,'columns');box(row,'small',title);
    fields.push(...['a','b'].map(k=>{
     const group=el(row,'b','p-'+k);
     return {label:el(group,'span'),bar:i>=2?box(box(group,'bar'),'fill'):null};
    }));
   }
   const heading=box(stage,'row');
   box(heading,'label',t('Карта · выбери участок','Мапа · вибери ділянку','Map · select a section'));
   const delta=box(heading,'small');
   let index=0,frame=0;
   const move=trackMap(d,stage,pair,i=>{stop();show(i)});
   function show(i){
    const p=points[index=i];scrub.value=i;
    distance.textContent=num(p[0])+t(' м',' м',' m');
    scrub.setAttribute('aria-valuetext',distance.textContent);
    const diff=p[6]-p[5];
    delta.textContent=(diff>0?'+':'')+sec(diff);
    delta.className=diff>0?'p-loss':'p-good';
    fields.forEach(({label,bar},j)=>{
     const value=p[5+j];
     label.textContent=j<2?(value===0?'0:00.000':clock(value)):bar?pct(value):num(value,1);
     if(bar)bar.style.width=Math.min(100,Math.max(0,value))+'%';
    });
    move(i);
   }
   stop=()=>{
    cancelAnimationFrame(frame);frame=0;play.textContent=t('▶ Сравнить','▶ Порівняти','▶ Play');
   };
   scrub.oninput=()=>{stop();show(Number(scrub.value))};
   play.onclick=()=>{
    if(frame){stop();return}
    if(index===points.length-1)show(0);
    play.textContent=t('Ⅱ Пауза','Ⅱ Пауза','Ⅱ Pause');
    const start=performance.now()-points[index][5];
    function tick(now){
     if(!stage.isConnected||document.hidden||stage.hidden||stage.closest('dialog:not([open])'))return stop();
     let next=index;
     while(next<points.length-1&&points[next+1][5]<=now-start)next++;
     if(next!==index)show(next);
     if(next===points.length-1)return stop();
     frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
   };
   stop();
   const worst=segments.reduce((a,b)=>(a.loss_ms??-Infinity)>=(b.loss_ms??-Infinity)?a:b);
   show(worst.first);
  }
  if(initial)render();
  else{
   reset();
   status.textContent=t('Выбери два полных круга без разрывов.','Вибери два повні кола без розривів.','Choose two complete laps without gaps.');
  }
  return true;
 }
 // 2.47. Only local lap metadata is used to switch garage groups.
 function garage({r,panel,t,el,box,cell,cells,num}){
  const rows=(r.garage||[]).filter(row=>row.best_ms>0&&row.count>0);
  if(!rows.length)return;
  const area=el(panel,'details','p-line p-garage');
  el(area,'summary','',t('Личный гараж','Мій гараж','My garage')+' · '+new Set(rows.map(row=>row.car)).size);
  const select=el(area,'select');select.setAttribute('aria-label',t('Автомобиль','Автомобіль','Car'));
  const table=box(area,'garage-table');
  const cars=new Map(rows.map(row=>[String(row.car),row.carName||'GT7 #'+row.car]));
  for(const [id,title] of cars)el(select,'option','',title).value=id;
  select.onchange=()=>{
   table.replaceChildren();
   for(const row of rows.filter(item=>String(item.car)===select.value)){
    const card=box(table,'frame');
    const unknown=t('Трасса не указана','Трасу не вказано','Unknown track');
    const heading=[row.track&&row.track!=='unknown'?row.track:unknown];
    if(row.config&&row.config!==row.track&&row.config!=='unknown'&&!/^[a-f0-9-]{12,}$/i.test(row.config))heading.push(row.config);
    if(row.direction&&row.direction!=='unknown')heading.push(row.direction==='reverse'?t('Обратное направление','Зворотний напрямок','Reverse'):row.direction);
    box(card,'card-title',heading.join(' · '));
    box(card,'small',t('Заезды','Заїзди','Sessions')+' · '+num(row.sessions)+'   /   '+t('Круги','Кола','Laps')+' · '+num(row.count));
    const group=cells(card);
    cell(group,t('Лучший','Найкраще','Best'),clock(row.best_ms),'p-good');
    cell(group,t('Медиана','Медіана','Median'),clock(row.median_ms));
   }
  };
  for(const [id,title] of cars)if(title===r.car){select.value=id;break}
  select.onchange();
 }
 // 2.48. Criteria are the same as those used to evaluate the completed laps.
 function achievements({r,t,box,section}){
  const labels={
   record:t('Личный рекорд среди сопоставимых заездов','Особистий рекорд серед зіставних заїздів','Personal best across comparable sessions'),
   consistent:t('Три круга подряд с разбросом до 0,5%','Три кола поспіль із розкидом до 0,5%','Three laps in a row within 0.5%'),
   clean5:t('Пять чистых кругов за заезд','П’ять чистих кіл за заїзд','Five clean laps in a session'),
   improved:t('Медиана последних трёх кругов лучше первых трёх на 0,2 с или больше',
    'Медіана останніх трьох кіл краща за перші три на 0,2 с або більше','Last three laps at least 0.2 s faster on median than the first three')
  };
  const awards=(r.achievements||[]).filter(k=>Object.hasOwn(labels,k));
  if(!awards.length)return;
  const area=section(t('Достижения','Досягнення','Achievements'));
  for(const key of awards)box(area,'frame','★  '+labels[key]);
 }
 // 3.0. Keep the original historical comparison separate from the selected replay.
 function recommendations({r,t,sec,section,box}){
  const text={
   line:t('Сверь линию входа и апекс с быстрым кругом. Сравни скорость на выходе.',
    'Зістав лінію входу й апекс зі швидким колом. Порівняй швидкість на виході.',
    'Match the entry line and apex of your fast lap. Compare exit speed.'),
   brake:t('Проверь, как плавно отпускаешь тормоз в начале поворота. Повтори точку отпускания быстрого круга.',
    'Перевір, наскільки плавно відпускаєш гальмо на початку повороту. Повтори точку відпускання швидкого кола.',
    'Check brake release as you turn in. Try to match your fast lap’s release point.'),
   gas:t('Газ появляется позже, скорость на выходе ниже. Попробуй раньше выпрямить руль и плавно добавить газ.',
    'Газ з’являється пізніше, швидкість на виході нижча. Спробуй раніше вирівняти кермо й плавно додати газ.',
    'Throttle starts later and exit speed drops. Try unwinding the steering sooner and feeding in throttle.'),
   full:t('До полного газа доезжаешь позже. Сравни разгон и увеличивай газ по мере восстановления сцепления.',
    'Повний газ пізніше. Порівняй розгін і додавай газ у міру відновлення зчеплення.',
    'Full throttle comes later. Compare acceleration and build power as grip returns.'),
   pace:t('Повтори ориентиры быстрого круга и сравни время участка.',
    'Повтори орієнтири швидкого кола й порівняй час ділянки.',
    'Repeat your fast lap’s markers and compare the section time.'),
   repeat:t('Повторяющейся потери пока не видно. Повтори темп и сравни разброс следующих трёх кругов.',
    'Повторюваної втрати поки не видно. Повтори темп і порівняй розкид наступних трьох кіл.',
    'No recurring loss identified yet. Repeat your pace and check the spread over the next three laps.')
  };
  const rows=(r.recommendations||[]).filter(x=>x&&Object.hasOwn(text,x.code));
  if(!rows.length)return;
  const area=section(t('Тренер · история','Тренер · історія','Coach · history'));
  for(const x of rows){
   const card=box(area,'frame');
   if(x.n){
    box(card,'card-title',t('Участок ','Ділянка ','Section ')+x.n+' · '+sec(x.loss_ms));
    box(card,'small',t('Медианная потеря · повторений ','Медіанна втрата · повторень ','Median loss · occurrences ')+x.history);
   }
   box(card,'note',text[x.code]);
  }
  if(rows.some(x=>x.n))box(area,'small',t('Выбери одно упражнение на три круга. Номера участков относятся к лучшему кругу заезда.',
   'Вибери одну вправу на три кола. Номери ділянок стосуються найкращого кола заїзду.',
   'Pick one drill for three laps. Sections refer to the best lap of the session.'));
 }
 // 2.26.0
 function comparison({r,t,section,box,sec}){
  if(!r.previous&&!r.record)return;
  const area=section(t('Мой прогресс','Мій прогрес','Progress'));
  if(r.record)box(area,'good',t('Новый личный рекорд','Новий особистий рекорд','New personal best'));
  if(!r.previous)return;
  box(area,'small',t('Сравнение с предыдущим заездом','Порівняння з попереднім заїздом','Compared with the previous session'));
  for(const [key,label] of [['best_ms',t('Лучший','Найкраще','Best')],['median_ms',t('Медиана','Медіана','Median')]]){
   const old=r.previous[key],now=r[key];if(!(old>0&&now>0))continue;
   const row=box(area,'row');box(row,'label',label+' · '+clock(old)+' → '+clock(now));
   box(row,now>old?'loss':'good',(now>old?'+':'')+sec(now-old));
  }
 }
 // 2.27.0
 function download({r,t,panel,el,box,skills}){
  if(!(r.best_ms>0))return;
  const save=el(panel,'button','p-save',t('Сохранить карточку PNG','Зберегти картку PNG','Save PNG card'));save.type='button';
  save.onclick=()=>{
   const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1080;
   const ctx=canvas.getContext('2d'),lime='#c0fc45',white='#f4f8fc',dim='#b3c4d3';
   const bg=ctx.createLinearGradient(0,0,1080,1080);bg.addColorStop(0,'#25373e');bg.addColorStop(.7,'#0d141c');
   ctx.fillStyle=bg;ctx.fillRect(0,0,1080,1080);
   function text(s,y,size,color=white,x=72,width=930){
    ctx.font='bold '+size+'px sans-serif';ctx.fillStyle=color;ctx.fillText(s,x,y,width);
   }
   for(let i=0;i<6;i++){
    ctx.fillStyle=i===5?lime:'#39515d';ctx.beginPath();
    const x=730+48*i;ctx.moveTo(x,63);ctx.lineTo(x+33,63);ctx.lineTo(x+14,109);ctx.lineTo(x-19,109);ctx.fill();
   }
   text('APEX RADIO   /   GT7',108,47,lime,72,610);
   text(r.track||'Gran Turismo 7',236,66);
   text(r.car||'',299,41,dim);
   text(r.record?t('ЛИЧНЫЙ РЕКОРД','ОСОБИСТИЙ РЕКОРД','PERSONAL BEST'):t('ЛУЧШИЙ КРУГ','НАЙКРАЩЕ КОЛО','BEST LAP'),430,36,lime);
   text(clock(r.best_ms),615,188);
   ctx.fillStyle='#506472';ctx.fillRect(72,684,936,2);
   text(t('Чистые круги','Чисті кола','Clean laps'),760,32,dim,72,350);
   text(String(r.count),840,66);
   text(t('Медиана','Медіана','Median'),760,32,dim,500,500);
   text(clock(r.median_ms),840,66,white,500,500);
   text('ap-radio.yoleotard.com',991,38,lime,72,500);
   if(skills[r.focus])text(skills[r.focus],991,35,dim,635,365);
   save.disabled=true;
   canvas.toBlob(blob=>{
    save.disabled=false;
    if(!blob){box(panel,'loss',t('Не удалось создать PNG','Не вдалося створити PNG','PNG export failed'));return}
    const url=URL.createObjectURL(blob),a=el(panel,'a');a.download='ApexRadio-'+Math.round(r.best_ms)+'.png';
    a.href=url;a.hidden=true;a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   },'image/png');
  };
 }
 // 2.28.0
 function goal({r,t,section,skills,pct,box}){
  const g=r.goal;if(!g||!skills[g.skill]||!valid(g.target))return;
  const area=section(t('Цель тренировки','Мета тренування','Training target'));
  box(area,'row',skills[g.skill]+' · '+pct(g.baseline)+' → '+(g.lower?'≤ ':'≥ ')+pct(g.target));
  const total=g.passes||3,done=Math.max(0,Math.min(total,g.done||0));
  box(box(area,'bar'),'fill').style.width=done/total*100+'%';
  box(area,'small',t('Круги подряд с выполненной целью','Кола поспіль із досягнутою метою','Consecutive laps meeting target')+' · '+done+' / '+total);
  if(valid(g.max_ms))box(area,'small',t('Время каждого круга до ','Час кожного кола до ','Each lap within ')+clock(g.max_ms));
  if(g.completed?.length)box(area,'good',t('Выполнено','Виконано','Completed')+' · '+g.completed.map(k=>skills[k]).join(', '));
  if(g.next?.length){
   box(area,'row',t('Следующие упражнения','Наступні вправи','Up next'));
   for(const item of g.next){
    if(!skills[item.skill]||!valid(item.target))continue;
    const row=box(area,'row');box(row,'small',skills[item.skill]);box(row,'good','≥ '+pct(item.target));
   }
   box(area,'small',t('После трёх успешных кругов план пересчитывается.',
    'Після трьох успішних кіл план оновлюється.','The plan updates after three successful laps.'));
  }
 }
 function historyCharts({r,t,section,el,box,num}){
  const laps=(r.lap_times||[]).filter(x=>valid(x.ms)&&x.ms>0);
  const runs=(r.timeline||[]).filter(x=>valid(x.best_ms)&&x.best_ms>0);
  if(laps.length<2&&runs.length<2)return;
  const area=section(t('История темпа','Історія темпу','Pace history'));
  box(area,'small',t('Выше — быстрее. Выбери столбец для деталей.',
   'Вище — швидше. Вибери стовпчик для деталей.','Taller is faster. Select a bar for details.'));
  function chart(rows,label,metric,describe){
   if(rows.length<2)return;
   box(area,'row',label);
   const plot=box(area,'chart'),output=box(area,'small');
   output.setAttribute('aria-live','polite');
   const times=rows.map(x=>x[metric]),min=Math.min(...times),max=Math.max(...times);
   const buttons=rows.map((row,i)=>{
    const button=el(plot,'button');button.type='button';
    button.setAttribute('aria-label',describe(row,i));
    const stick=el(button,'span','p-stick');
    stick.style.height=(14+44*(max-times[i])/Math.max(1,max-min))+'px';
    el(button,'span','',num(row.lap??i+1));
    button.onclick=()=>{
     buttons.forEach((btn,n)=>btn.setAttribute('aria-pressed',String(n===i)));
     output.textContent=describe(row,i);
    };
    return button;
   });
   buttons.at(-1).onclick();
  }
  chart(laps,t('Круги заезда','Кола заїзду','Session laps'),'ms',
   row=>t('Круг ','Коло ','Lap ')+num(row.lap)+' · '+clock(row.ms));
  chart(runs,t('Лучшие круги по заездам','Найкращі кола за заїздами','Session bests'),'best_ms',
   (row,i)=>[t('Заезд ','Заїзд ','Session ')+num(i+1),row.day,clock(row.best_ms),
    t('Медиана ','Медіана ','Median ')+clock(row.median_ms)].filter(Boolean).join(' · '));
  if(runs.length>1)box(area,'small',t('Только эта машина, конфигурация трассы и совпадающие условия.',
   'Лише це авто, конфігурація траси й однакові умови.','Same car, layout and matching conditions only.'));
 }
 return {mount};
})();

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
 `;
 function mount(host,r){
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
  const data={r,t,panel,skills,sec,speed,pct,num,el,box,cells,cell,section};
  profile(data);
  focus(data);
  map(data);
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
  function svg(parent,tag,attrs){
   const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
   for(const [key,value] of Object.entries(attrs))e.setAttribute(key,value);
   parent.append(e);return e;
  }
  const chart=svg(region,'svg',{viewBox:'0 0 300 182',class:'p-map','aria-hidden':'true'});
  const picks=box(region,'picks'),detail=box(region,'detail');detail.setAttribute('aria-live','polite');
  const route=rows.map(s=>s.points.map(([a,b])=>[150+(a-x-w/2)*scale,91+(b-y-h/2)*scale].join(',')).join(' '));
  const make=(points,color,width)=>svg(chart,'polyline',{points,stroke:color,'stroke-width':width,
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

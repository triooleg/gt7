'use strict';
window.Analysis=(()=>{
  const number=Number.isFinite;
  const esc=v=>String(v??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const decimal=(n,d=1)=>number(n)?n.toFixed(d).replace('.',','):'—';
  const time=n=>number(n)?Math.floor(Math.round(n)/60000)+':'+decimal(Math.round(n)%60000/1000,3).padStart(6,'0'):'—';
  const delta=n=>number(n)?(n>0?'+':'')+decimal(n/1000,3)+' с':'—';
  const filters={sid:'Заезд',car:'Машина',track:'Трасса',config:'Конфигурация',direction:'Направление',
    input:'Управление',compound:'Состав',weather:'Покрытие',kind:'Режим'};
  const labels={unknown:'Неизвестно',stick:'Стики',gyro:'Гироскоп',wheel:'Руль',dry:'Сухо',damp:'Сыро',
    wet:'Мокро',heavy:'Много воды',race:'Гонка',practice:'Тренировка',time_trial:'На время',forward:'Прямое',
    reverse:'Обратное',live:'PS5',demo:'Демо',gap:'Разрыв',pit:'Пит-лейн',pause:'Пауза',partial:'Неполный',
    open:'На трассе',candidate:'Не проверен',interrupted:'Прерван',outside:'Выезд завершён',postfinish:'После финиша'};
  const label=v=>esc(Object.hasOwn(labels,v)?labels[v]:v);
  const json=lid=>'/api/v1/analysis/'+encodeURIComponent(lid)+'.json';
  const record=(ms,lid)=>lid?'<a download href="'+json(lid)+'" title="Круг-источник · JSON">'+time(ms)+'</a>':time(ms);
  const colors=['#bcfa46','#68c7ff'];
  function path(points,project,color,dashed=false){
    let d='',move=true;
    for(const p of points){
      const xy=project(p);
      if(!xy||!xy.every(number)){move=true;continue}
      d+=(move?'M':'L')+xy.map(x=>x.toFixed(2)).join(' ');
      move=false;
    }
    return '<path fill="none" stroke="'+color+'" stroke-width="2" '+(dashed?'stroke-dasharray="5 3"':'')+' d="'+d+'"/>';
  }
  const svg=(h,body,caption)=>'<svg role="img" aria-label="'+caption+'" viewBox="0 0 320 '+h+'">'+body+'</svg>';
  function mapScale(points){
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
    for(const p of points)for(const v of [p.a,p.b]){
      if(!number(v?.x)||!number(v?.z))continue;
      x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);z0=Math.min(z0,v.z);z1=Math.max(z1,v.z);
    }
    const scale=Math.min(300/(x1-x0||1),166/(z1-z0||1));
    return v=>number(v?.x)&&number(v?.z)?[160+(v.x-(x0+x1)/2)*scale,94+(v.z-(z0+z1)/2)*scale]:null;
  }
  function summary(stats,items){
    const s=stats||{},values=items.slice().reverse();
    const times=values.filter(p=>p.valid&&number(p.ms)).map(p=>p.ms);
    let graph='';
    if(times.length>1){
      const lo=Math.min(...times),hi=Math.max(...times);
      const xy=({ms,valid},i)=>[8+304*i/(values.length-1),hi===lo?40:8+64*(ms-lo)/(hi-lo)];
      const series=values.map((v,i)=>v.valid&&number(v.ms)?xy(v,i):null);
      graph='<p>Страница по времени · от старых к новым. Выше — быстрее.</p>'+
        svg(80,path(series,v=>v,colors[0])+series.filter(Boolean).map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="3" fill="'+colors[0]+'"/>').join(''),'Прогресс по кругам')+
        '<p>Лучшее на странице · '+time(lo)+' / худшее · '+time(hi)+'</p>';
    }
    const sectors=(s.sectors||[]).map(p=>'Сектор '+esc(p.n)+' · '+record(p.ms,p.lid)).join('<br>');
    const zones=(s.zones||[]).map(z=>'Зона '+esc(z.n)+' · '+delta(z.median_ms)+' · ошибок '+esc(z.errors)+' из '+esc(z.count)).join('<br>');
    return '<h3>Пригодных кругов · '+esc(s.count??0)+'</h3><div class="metrics">'+
      '<div>Лучший<br>'+record(s.best_ms,s.best_lid)+'</div><div>По секторам<br>'+time(s.ideal_ms)+'</div>'+
      '<div>Среднее последних '+esc(s.avg5_count??Math.min(5,s.count||0))+'<br>'+time(s.avg5_ms)+'</div><div>Отклонение σ<br>'+
      (s.count>1&&number(s.std_ms)?decimal(s.std_ms/1000,3)+' с':'—')+'</div></div>'+
      (sectors||zones?'<details><summary>Секторы и медианные потери</summary>'+sectors+
        '<p>Сопоставимых кругов · '+esc(s.comparable)+'<br>Повторных ошибок на круг · '+decimal(s.errors_per_lap,2)+'</p>'+zones+'</details>':'')+graph;
  }
  function draw(points,container,cursor,readout){
    const scale=mapScale(points),first=points[0].s,last=points.at(-1).s;
    const x=p=>8+304*(p.s-first)/(last-first||1);
    const keys=['a','b'];
    const map=svg(188,keys.map((k,i)=>path(points,p=>scale(p[k]),colors[i],i===1)+
      '<circle data-dot="'+k+'" r="'+(i?3:5)+'" stroke="#0c1217" fill="'+colors[i]+'"/>').join(''),'Траектория A и B');
    const speedMax=points.reduce((v,p)=>Math.max(v,p.a?.speed||0,p.b?.speed||0),1);
    const maximum=points.reduce((v,p)=>Math.max(v,Math.abs(p.delta_ms||0)),1);
    function graph(field,title){
      const diff=field==='delta_ms',top=field==='speed'?speedMax:100;
      const y=v=>diff?44-35*v/maximum:79-70*v/top;
      const line=diff?path(points,p=>number(p.delta_ms)?[x(p),y(p.delta_ms)]:null,'#ffd18a'):
        keys.map((k,i)=>path(points,p=>number(p[k]?.[field])?[x(p),y(p[k][field])]:null,colors[i],i===1)).join('');
      return '<div class="chart"><div>'+title+' · <output data-field="'+field+'"></output></div>'+
        svg(88,'<path stroke="#41515a" d="M8 9h304M8 44h304M8 79h304"/>'+line+
          '<line data-guide y1="4" y2="84" stroke="#f1f5fc"/>',title)+'</div>';
    }
    container.innerHTML=map+graph('speed','Скорость, км/ч')+graph('delta_ms','Δ A − B')+
      '<details><summary>Педали и руление</summary>'+graph('gas','Газ, %')+graph('brake','Тормоз, %')+
      '<p>Руление · нет подтверждённого угла колёс.</p></details>';
    const guides=container.querySelectorAll('[data-guide]'),dots=container.querySelectorAll('[data-dot]');
    const outputs=container.querySelectorAll('[data-field]');
    cursor.max=points.length-1;cursor.value=0;
    cursor.oninput=()=>{
      const p=points[Number(cursor.value)];
      readout.textContent=decimal(p.s)+' м от старта';
      for(const line of guides){line.setAttribute('x1',x(p));line.setAttribute('x2',x(p))}
      for(const dot of dots){
        const xy=scale(p[dot.dataset.dot]);
        dot.setAttribute('visibility',xy?'visible':'hidden');
        if(xy){dot.setAttribute('cx',xy[0]);dot.setAttribute('cy',xy[1])}
      }
      for(const output of outputs){
        const k=output.dataset.field;
        output.textContent=k==='delta_ms'?delta(p.delta_ms):keys.map(key=>key.toUpperCase()+' '+decimal(p[key]?.[k])).join(' / ');
      }
    };
    cursor.oninput();
    for(const chart of container.querySelectorAll('.chart svg'))chart.onclick=e=>{
      const box=chart.getBoundingClientRect();
      const target=first+((e.clientX-box.left)/box.width*320-8)/304*(last-first);
      cursor.value=points.reduce((best,p,i)=>Math.abs(p.s-target)<Math.abs(points[best].s-target)?i:best,0);
      cursor.oninput();
    };
  }
  function create(get){
    const dialog=document.getElementById('historyDialog');
    const root=document.createElement('section');
    root.id='analysis';
    root.innerHTML=`<style>
      #historyDialog{overflow:auto;overscroll-behavior:contain;padding:12px;max-width:96vw;max-height:94dvh}
      #analysis{margin:10px 0;overflow-wrap:anywhere;font-size:14px;line-height:1.4}
      #analysis [hidden]{display:none!important}
      #analysis input{margin:0}
      #analysis button,#analysis summary,#analysis a,#analysis select{min-height:44px;cursor:pointer;min-width:44px}
      #analysis summary,#analysis a{padding:12px 0}
      #analysis a{display:inline-block}
      #analysis select,#analysis input{padding:7px;min-width:0;width:100%;font-size:16px;background:#28333d;color:white;border-radius:8px;border:0}
      #analysis input[type=checkbox]{width:22px;accent-color:var(--lime)}
      #analysis button{font-size:14px;background:#2d3945;color:#f2f6fa}
      #analysis button:disabled{opacity:.5}
      #analysis #analysisOpen,#analysis #analysisApply,#analysis button[aria-pressed=true]{background:var(--lime);color:#101806}
      #analysis .metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
      #analysis .metrics>div,#analysis .lap{background:#0d1217;padding:9px;border-radius:10px}
      #analysis .metrics label{display:grid;gap:4px;min-width:0}
      #analysis .actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
      #analysis .lap{margin:8px 0}
      #analysis svg{display:block;width:100%;background:#090e12;border-radius:8px;margin:6px 0}
      #analysis output{color:#f1f5fc}
      #analysis .chart svg{cursor:crosshair}
      #analysisWarning,#analysisStatus{color:#ffd18a}
      #analysis .distance{position:sticky;top:0;z-index:1;background:#191b20;padding-top:6px}
    </style>
    <button id="analysisOpen" aria-expanded="false">Анализ</button>
    <div id="analysisBody" hidden>
     <details><summary>Фильтры и период</summary>
      <label>Период<select id="analysisPeriod"><option value="all">Всё время</option><option value="day">Сегодня</option><option value="7">7 дней</option><option value="30">30 дней</option><option value="range">Интервал</option></select></label>
      <div id="analysisDates" hidden><label>С<input type="date" id="analysisFrom"></label><label>По<input type="date" id="analysisTo"></label></div>
      <div class="metrics">${Object.entries(filters).map(([k,name])=>'<label>'+name+'<select id="analysis-'+k+'"><option value="">Все</option></select></label>').join('')}</div>
      <label><input id="analysisAll" type="checkbox">Включить непригодные и демо в список</label>
      <button id="analysisApply">Применить фильтры</button>
     </details>
     <p id="analysisStatus" role="status"></p>
     <div id="analysisStats"></div>
     <a id="analysisCSV" download hidden>Скачать сводку CSV</a>
     <h3>Сравнение кругов</h3>
     <div id="analysisSlots"></div>
     <button id="analysisCompare" disabled>Сравнить A и B</button>
     <p id="analysisWarning" role="status"></p>
     <div id="analysisPlot" hidden>
       <p>A — зелёная линия, B — голубой пунктир. Плюс означает, что A медленнее. Разрывы — нет данных.</p>
       <div class="distance"><output id="analysisDistance"></output><input type="range" aria-label="Дистанция" id="analysisCursor" min="0" step="1"></div>
       <div id="analysisCharts"></div>
     </div>
     <div id="analysisRows"></div>
     <div class="actions"><button id="analysisPrev">Назад</button><div id="analysisPage"></div><button id="analysisNext">Далее</button></div>
    </div>`;
    dialog.querySelector('h2').before(root);
    const q=k=>root.querySelector('#analysis'+k);
    const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    let page=1,items=[],selection={},loadId=0,compareId=0,query;
    const date=v=>v.started&&!isNaN(Date.parse(v.started))?new Date(v.started).toLocaleString(document.documentElement?.lang==='uk'?'uk-UA':'ru-RU'):esc(v.day);
    const name=v=>date(v)+' · круг '+esc(v.lap)+' · '+time(v.ms);
    function slots(){
      compareId++;q('Plot').hidden=true;q('Warning').textContent='';
      q('Slots').innerHTML=['a','b'].map(k=>k.toUpperCase()+' · '+(selection[k]?name(selection[k]):'выберите круг')).join('<br>');
      q('Compare').disabled=!selection.a||!selection.b;
      for(const b of q('Rows').querySelectorAll('button')){
        b.setAttribute('aria-pressed',String(items[b.dataset.index]?.lid===selection[b.dataset.slot]?.lid));
      }
    }
    function parameters(){
      const p=new URLSearchParams({tz:timezone,offset:-new Date().getTimezoneOffset()});
      const period=q('Period').value;
      if(period==='range'){
        const a=q('From').value,b=q('To').value;
        if(!a||!b||a>b)return null;
        p.set('from',a);p.set('to',b);
      }else p.set('period',period);
      for(const k of Object.keys(filters))if(q('-'+k).value)p.set(k,q('-'+k).value);
      if(q('All').checked)p.set('all','1');
      return p;
    }
    async function load(n,apply=false){
      if(apply){
        const params=parameters();
        if(!params){q('Status').textContent='Укажите даты от начала до конца интервала';return}
        query=params;selection={};slots();
      }
      const id=++loadId;
      q('Status').textContent='Загрузка…';
      q('Prev').disabled=q('Next').disabled=true;
      q('CSV').hidden=true;q('Stats').innerHTML=q('Rows').innerHTML='';items=[];slots();
      try{
        const data=await get('analysis?'+query+'&page='+n+'&limit=25');
        if(id!==loadId)return;
        page=data.page;items=data.items;
        for(const k of Object.keys(filters)){
          const field=q('-'+k),active=query.get(k)||'';
          const values=new Set([...(data.choices?.[k]||[]),active]);
          field.innerHTML='<option value="">Все</option>'+[...values].filter(x=>x!=null&&x!=='').map(v=>
            '<option value="'+esc(v)+'">'+label(v)+'</option>').join('');
          field.value=active;
        }
        q('Stats').innerHTML=summary(data.stats,items);
        q('Status').textContent=(data.total?'Кругов · '+data.total:'Круги не найдены')+' · '+timezone;
        q('CSV').href='/api/v1/analysis.csv?'+query;q('CSV').hidden=!data.total;
        q('Rows').innerHTML=items.map((v,i)=>'<div class="lap">'+name(v)+'<br>'+esc(v.track)+' · авто '+esc(v.car)+
          ' · '+label(v.direction)+'<br>'+label(v.input)+' · '+label(v.weather)+' · '+esc(v.front)+' / '+esc(v.rear)+
          (v.config&&v.track!==v.config?'<br>Конфигурация · '+esc(v.config):'')+
          ' · '+label(v.kind)+(v.valid?'':'<br>Исключён · '+label(v.reason))+
          '<div class="actions"><button data-slot="a" data-index="'+i+'">В A</button><button data-slot="b" data-index="'+i+
          '">В B</button><a download href="'+json(v.lid)+'">JSON</a></div></div>').join('');
        q('Page').textContent=page+' / '+Math.max(1,Math.ceil(data.total/data.limit));
        q('Prev').disabled=page<=1;q('Next').disabled=page*data.limit>=data.total;
        slots();
      }catch{if(loadId===id)q('Status').textContent='Не удалось загрузить данные. Повторите запрос.'}
    }
    q('Rows').onclick=e=>{
      const {slot,index}=e.target.dataset;
      if(!['a','b'].includes(slot)||!items[index])return;
      selection[slot]=items[index];slots();
      if(!q('Compare').disabled)q('Slots').scrollIntoView({block:'start'});
    };
    q('Compare').onclick=async()=>{
      const {a,b}=selection;
      if(!a||!b)return;
      const id=++compareId;
      q('Plot').hidden=true;
      if(!a.valid||!b.valid){q('Warning').textContent='Выберите два пригодных круга';return}
      if(['config','direction','car'].some(k=>a[k]&&b[k]&&a[k]!==b[k])){
        q('Warning').textContent='Разные машины, конфигурации или направления трассы';return;
      }
      q('Warning').textContent='Сопоставление…';
      try{
        const {points,warnings=[]}=await get('overlay?'+new URLSearchParams({a:a.lid,b:b.lid}));
        if(id!==compareId)return;
        if(!points?.length){q('Warning').textContent='Нет сопоставимых точек';return}
        q('Warning').textContent=warnings.join(' · ');
        draw(points,q('Charts'),q('Cursor'),q('Distance'));
        q('Plot').hidden=false;q('Compare').scrollIntoView({block:'start'});
      }catch(e){
        if(id===compareId)q('Warning').textContent=e.message==='409'?'Конфигурации несовместимы':'Не удалось сравнить круги';
      }
    };
    q('Period').onchange=()=>{q('Dates').hidden=q('Period').value!=='range'};
    q('Apply').onclick=()=>load(1,true);
    q('Prev').onclick=()=>load(page-1);q('Next').onclick=()=>load(page+1);
    function close(){
      loadId++;compareId++;q('Body').hidden=true;q('Open').setAttribute('aria-expanded','false');
      q('Cursor').oninput=null;q('Charts').innerHTML='';
    }
    q('Open').onclick=()=>{
      if(!q('Body').hidden){close();return}
      q('Body').hidden=false;q('Open').setAttribute('aria-expanded','true');return load(1,true);
    };
    dialog.addEventListener('close',close);
  }
  return {create};
})();

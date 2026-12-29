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
      '<div>Лучший<br>'+record(s.best_ms,s.best_lid)+'</div><div>Теоретический круг<br>'+time(s.ideal_ms)+'</div>'+
      '<div>Среднее последних '+esc(s.avg5_count??Math.min(5,s.count||0))+'<br>'+time(s.avg5_ms)+'</div><div>Отклонение σ<br>'+
      (s.count>1&&number(s.std_ms)?decimal(s.std_ms/1000,3)+' с':'—')+'</div></div>'+
      (sectors||zones?'<details><summary>Секторы и медианные потери</summary>'+sectors+
        '<p>Сопоставимых кругов · '+esc(s.comparable)+'<br>Повторных ошибок на круг · '+decimal(s.errors_per_lap,2)+'</p>'+zones+'</details>':'')+graph;
  }
  function draw(points,container,cursor,readout,onStation){
    const scale=mapScale(points),first=points[0].s,last=points.at(-1).s;
    const x=p=>8+304*(p.s-first)/(last-first||1);
    const keys=['a','b'];
    const map=svg(188,keys.map((k,i)=>path(points,p=>scale(p[k]),colors[i],i===1)+
      '<circle data-dot="'+k+'" r="'+(i?3:5)+'" stroke="#0c1217" fill="'+colors[i]+'"/>').join(''),'Траектория A и B');
    let loss='';
    const color=v=>v===null?'#929ca7':v>0?'#ff906e':v<0?'#c0fc45':'#77bcff';
    for(let i=1;i<points.length;i++){
      const p=points[i],prev=points[i-1],a=scale(prev.b||prev.a),b=scale(p.b||p.a);
      if(!a||!b)continue;
      const local=number(p.local_ms)?p.local_ms:null;
      loss+='<path d="M'+a.join(' ')+'L'+b.join(' ')+'" data-station="'+i+'" stroke="'+color(local)+
        '" stroke-width="5" stroke-linecap="round"/>';
    }
    const heat=svg(188,loss+'<circle data-dot="b" r="4" fill="white" stroke="#121b20"/>','Карта локальных потерь');
    const speedMax=points.reduce((v,p)=>Math.max(v,p.a?.speed||0,p.b?.speed||0),1);
    const maximum=points.reduce((v,p)=>Math.max(v,Math.abs(p.delta_ms||0)),1);
    function graph(field,title){
      const diff=field==='delta_ms',top=field==='speed'?speedMax:field==='gear'?10:100;
      const y=v=>diff?44-35*v/maximum:79-70*v/top;
      const line=diff?path(points,p=>number(p.delta_ms)?[x(p),y(p.delta_ms)]:null,'#ffd18a'):
        keys.map((k,i)=>path(points,p=>number(p[k]?.[field])?[x(p),y(p[k][field])]:null,colors[i],i===1)).join('');
      return '<div class="chart"><div>'+title+' · <output data-field="'+field+'"></output></div>'+
        svg(88,'<path stroke="#41515a" d="M8 9h304M8 44h304M8 79h304"/>'+line+
          '<line data-guide y1="4" y2="84" stroke="#f1f5fc"/>',title)+'</div>';
    }
    container.innerHTML=map+'<p><b style="color:#ff906e">+ Потеря</b> · <b style="color:#c0fc45">− Выигрыш</b> · 0 Равно · серый — пробел</p>'+
      heat+'<p>На участке · <output data-field="local_ms"></output></p>'+graph('gear','Передача')+graph('speed','Скорость, км/ч')+graph('delta_ms','Δ A − B')+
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
        output.textContent=k==='delta_ms'||k==='local_ms'?delta(p[k]):
          keys.map(key=>key.toUpperCase()+' '+decimal(p[key]?.[k],k==='gear'?0:1)).join(' / ');
      }
    };
    cursor.oninput();
    container.onclick=e=>{
      const index=e.target.dataset.station;
      if(index!=null){cursor.value=index;cursor.oninput();onStation?.(points[index].s)}
    };
    for(const chart of container.querySelectorAll('.chart svg'))chart.onclick=e=>{
      const box=chart.getBoundingClientRect();
      const target=first+((e.clientX-box.left)/box.width*320-8)/304*(last-first);
      cursor.value=points.reduce((best,p,i)=>Math.abs(p.s-target)<Math.abs(points[best].s-target)?i:best,0);
      cursor.oninput();
    };
  }
  // The imported trace stays on this device. It is never a live pedal profile.
  const units='ms,m,km/h,%',maxBytes=6*1024*1024,maxRows=40000;
  const guard=ok=>{if(!ok)throw Error('manifest')};
  const bytes=text=>new TextEncoder().encode(text);
  async function checksum(value){
    const hash=await crypto.subtle.digest('SHA-256',bytes(JSON.stringify(value)));
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
  }
  const nullable=(n,max)=>n===null||number(n)&&n>=0&&n<=max;
  function check(value){
    guard(value&&typeof value==='object'&&!Array.isArray(value));
    const {manifest_version,car,config,direction,conditions,time_ms,source_id,samples}=value;
    guard(manifest_version===1&&value.units===units&&Number.isSafeInteger(car)&&car>0);
    guard([config,direction,source_id].every(x=>typeof x==='string'&&x.length<=160&&x.trim()&&x!=='unknown'));
    guard(/^[\w-]{1,80}$/.test(source_id)&&Array.isArray(conditions)&&conditions.length===3&&
      conditions.every(v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,20}$/.test(v)));
    guard(Number.isInteger(time_ms)&&time_ms>=5000&&time_ms<=3600000&&Array.isArray(samples)&&
      samples.length>=40&&samples.length<=maxRows);
    let last;
    for(const p of samples){
      guard(Array.isArray(p)&&p.length===9);
      const [ms,s,x,z,v,gas,brake,gear,seq]=p;
      guard([ms,s,x,z,v].every(number)&&v>=0&&v<=1500&&Math.max(Math.abs(x),Math.abs(z))<=1e6&&
        nullable(gas,100)&&nullable(brake,100)&&(gear===null||Number.isInteger(gear)&&gear>=1&&gear<=10)&&
        Number.isInteger(seq)&&seq>=0&&seq<2**32);
      if(last){
        const dt=ms-last[0],ds=s-last[1];
        guard(dt>0&&dt<=250&&ds>=0&&ds<=dt*.42+2&&((seq-last[8])>>>0)===1);
        guard(Math.hypot(x-last[2],z-last[3])<=ds+2);
      }else guard(ms===0&&s>=0&&s<=3);
      last=p;
    }
    guard(last[0]===time_ms&&last[1]>=100&&last[1]<=100000);
    return {manifest_version,units,car,config,direction,conditions,time_ms,source_id,samples};
  }
  function local(lap){
    guard(lap?.valid&&lap.samples?.length&&lap.samples.length<=maxRows);
    const start=lap.samples[0].t,duration=lap.samples.at(-1).t-start;
    guard(start>=0&&start<.25&&duration>0&&Math.abs(duration-lap.ms/1000)<1);
    return check({manifest_version:1,units,car:lap.car,config:lap.config,direction:lap.direction,
      conditions:[lap.weather||'unknown',lap.front||'unknown',lap.rear||'unknown'],
      time_ms:lap.ms,source_id:lap.lid,samples:lap.samples.map((p,i)=>{
        const gear=Number(p.gear);
        return [i===lap.samples.length-1?lap.ms:Math.round(1000*lap.ms*(p.t-start)/duration)/1000,
          p.s,p.pos?.[0],p.pos?.[2],p.speed,p.gas??null,p.brake??null,
          Number.isInteger(gear)&&gear>0&&gear<=10?gear:null,p.seq];
      })});
  }
  async function pack(lap){
    const item=local(lap);
    // Keep a stable source fingerprint, not the server lap ID or PS5 packet numbers.
    item.source_id=await checksum(item.source_id);
    item.samples.forEach((p,i)=>p[8]=i);
    return {...item,checksum:await checksum(item)};
  }
  function align(a,b){
    const left=local(a),right=check(b);
    guard(['car','config','direction'].every(k=>left[k]===right[k])&&
      right.conditions.every((v,i)=>v===left.conditions[i]));
    const la=left.samples.at(-1)[1],lb=right.samples.at(-1)[1];
    guard(Math.abs(la/lb-1)<=.04);
    // Advance only along the recorded order. Nearest XYZ would swap branches on bridges.
    function sampler(samples,length){
      let i=1;
      return progress=>{
        const s=length*progress;
        while(i<samples.length-1&&samples[i][1]<s)i++;
        const a=samples[i-1],b=samples[i];
        const t=Math.max(0,Math.min(1,(s-a[1])/(b[1]-a[1]||1)));
        const mix=j=>a[j]===null||b[j]===null?null:a[j]+(b[j]-a[j])*t;
        return {x:mix(2),z:mix(3),ms:progress===1?samples.at(-1)[0]:Math.round(mix(0)),
          speed:mix(4),gas:mix(5),brake:mix(6),gear:(t<.5?a:b)[7]};
      };
    }
    const A=sampler(left.samples,la),B=sampler(right.samples,lb),points=[];
    const steps=Math.min(2400,Math.round(lb/2));
    let prev=0;
    for(let i=0;i<=steps;i++){
      const a=A(i/steps),b=B(i/steps),d=a.ms-b.ms;
      guard(Math.hypot(a.x-b.x,a.z-b.z)<=Math.min(55,lb*.04));
      points.push({s:lb*i/steps,a,b,delta_ms:d,local_ms:d-prev});
      prev=d;
    }
    return {points,zones:a.report?.rows?.filter(r=>r.kind==='corner'&&!r.reason)||[],
      reference:a.report?.reference,warnings:['Внешний эталон используется только в анализе.']};
  }
  async function preview(raw,lap){
    guard(typeof raw==='string'&&raw.length<=maxBytes&&bytes(raw).length<=maxBytes);
    const data=JSON.parse(raw),clean=check(data);
    guard(Object.keys(data).length===Object.keys(clean).length+1&&data.checksum===await checksum(clean));
    align(lap,clean);
    return {...clean,checksum:data.checksum};
  }
  function insert(db,item){
    guard(db.has(item.checksum)||db.size<8);
    db.set(item.checksum,item);
  }
  function report({points},trend){
    const fields=(...values)=>values.map(v=>number(v)?v:null);
    return {points:points.map(p=>fields(Math.round(p.s),p.local_ms)),
      runs:(trend?.runs||[]).map(p=>fields(p.best_ms,p.avg_ms,p.count)),
      errors:(trend?.errors||[]).map(p=>fields(p.n,p.count,p.median_ms))};
  }
  const library={pack,preview,align,insert,report};
  function storage(operation,item){
    return new Promise((resolve,reject)=>{
      const opening=indexedDB.open('hc80.analysis.v1',1);
      opening.onupgradeneeded=()=>opening.result.createObjectStore('laps',{keyPath:'checksum'});
      opening.onerror=opening.onblocked=()=>reject(Error('storage'));
      opening.onsuccess=()=>{
        const db=opening.result,tx=db.transaction('laps',operation==='getAll'?'readonly':'readwrite');
        const table=tx.objectStore('laps');
        let result;
        tx.onabort=tx.onerror=()=>{db.close();reject(Error('storage'))};
        tx.oncomplete=()=>{db.close();resolve(result)};
        const request=table.getAll();
        request.onsuccess=()=>{
          result=new Map(request.result.map(v=>[v.checksum,v]));
          if(operation==='delete'){table.delete(item);result.delete(item)}
          if(operation==='put'){
            try{insert(result,item);table.put(item)}catch{tx.abort()}
          }
        };
      };
    });
  }
  function download(name,type,text){
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type}));
    link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function create(get,train){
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
     <details id="analysisLibrary">
      <summary>Библиотека эталонов</summary>
      <p>Выберите круг A. Сохраните свой круг или проверьте файл для сравнения. Внешние данные остаются на этом устройстве и не меняют команды педалей.</p>
      <button id="analysisSave">Сохранить A в библиотеку</button>
      <button id="analysisPack">Скачать набор A с траекторией</button>
      <label>Импорт JSON · до 6 МБ<input type="file" id="analysisImport" accept=".json,application/json"></label>
      <p role="status" id="analysisPreview"></p>
      <button hidden id="analysisConfirm">Подтвердить импорт</button>
      <label>Локальные наборы<select id="analysisRefs"></select></label>
      <div class="actions"><button id="analysisUse">Взять как B</button><button id="analysisUndo">Вернуть прежний B</button>
      <button id="analysisDelete">Удалить набор</button></div>
      <p id="analysisNotice" role="status"></p>
      <label>Последние совместимые заезды<select id="analysisCount"><option>3</option><option>5</option><option>10</option></select></label>
      <button id="analysisRecent">Сравнить заезды</button>
      <div id="analysisTrend"></div>
     </details>
     <div id="analysisSlots"></div>
     <button id="analysisCompare" disabled>Сравнить A и B</button>
     <p id="analysisWarning" role="status"></p>
     <div id="analysisPlot" hidden>
       <p>A — зелёная линия, B — голубой пунктир. Плюс означает, что A медленнее. Разрывы — нет данных.</p>
       <div class="distance"><output id="analysisDistance"></output><input type="range" aria-label="Дистанция" id="analysisCursor" min="0" step="1"></div>
       <div id="analysisZones" class="metrics"></div>
       <p id="analysisTip"></p><button id="analysisCoach" hidden>Тренировать</button>
       <div id="analysisCharts"></div>
       <p>Без координат, идентификаторов и событий</p>
       <div class="actions"><button id="analysisAnonymous">Отчёт JSON</button>
       <button id="analysisAnonymousCSV">Отчёт CSV</button></div>
     </div>
     <div id="analysisRows"></div>
     <div class="actions"><button id="analysisPrev">Назад</button><div id="analysisPage"></div><button id="analysisNext">Далее</button></div>
    </div>`;
    dialog.querySelector('h2').before(root);
    const q=k=>root.querySelector('#analysis'+k);
    const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    let page=1,items=[],selection={},loadId=0,compareId=0,query;
    const date=v=>v.started&&!isNaN(Date.parse(v.started))?new Date(v.started).toLocaleString(document.documentElement?.lang==='en'?'en-GB':document.documentElement?.lang==='uk'?'uk-UA':'ru-RU'):esc(v.day);
    const name=v=>v.external?'Внешний · '+time(v.ms)+' · '+esc(v.external.checksum.slice(0,6)):date(v)+' · круг '+esc(v.lap)+' · '+time(v.ms);
    let libraryItems=new Map(),pending=null,previous=null,revision=0,trend=null,comparison=null;
    const own=a=>get('analysis/'+encodeURIComponent(a.lid)+'.json');
    const note=s=>{q('Notice').textContent=s};
    const remind=()=>note('Выберите пригодный круг A');
    const fail=()=>note('Проверьте файл, условия, геометрию и доступ к хранилищу. Нужен HTTPS.');
    function resetPending(){
      revision++;pending=null;q('Confirm').hidden=true;q('Preview').textContent='';q('Import').value='';
    }
    function resetTrend(){trend=null;q('Trend').textContent='';note('');resetPending()}
    function refresh(items){
      libraryItems=items;
      q('Refs').innerHTML=Array.from(items.values(),v=>'<option value="'+esc(v.checksum)+'">'+
        esc(v.config)+' · '+esc(v.direction)+' · '+esc(v.car)+' · '+time(v.time_ms)+' · '+esc(v.checksum.slice(0,6))+'</option>').join('');
      q('Use').disabled=q('Delete').disabled=!items.size;
      q('Undo').disabled=!previous;
    }
    q('Library').ontoggle=async()=>{
      if(!q('Library').open)return;
      const id=revision;
      try{
        const items=await storage('getAll');
        if(id===revision)refresh(items);
      }catch{fail()}
    };
    async function prepare(kind,file){
      resetPending();note('');
      const id=revision,a=selection.a;
      if(!a?.valid)return remind();
      try{
        if(kind==='file')guard(file&&file.size<=maxBytes);
        const lap=await own(a);
        const item=kind==='file'?await preview(await file.text(),lap):await pack(lap);
        if(id!==revision)return;
        if(kind==='download'){
          download('homecat-reference.json','application/json',JSON.stringify(item));
          return;
        }
        pending=item;
        q('Preview').textContent='Предпросмотр · '+item.config+' · '+item.direction+' · '+item.car+' · '+
          time(item.time_ms)+' · '+item.conditions.join(' / ')+' · '+item.samples.length+' · SHA-256 '+item.checksum.slice(0,12);
        q('Confirm').hidden=false;
      }catch{if(id===revision)fail()}
    }
    q('Refs').onchange=()=>{resetPending();note('')};
    q('Import').onchange=e=>prepare('file',e.target.files?.[0]);
    q('Save').onclick=()=>prepare('own');
    q('Pack').onclick=()=>prepare('download');
    q('Confirm').onclick=async()=>{
      if(!pending)return;
      const item=pending,id=revision;
      q('Confirm').hidden=true;
      try{
        const items=await storage('put',item);
        if(id!==revision)return;
        refresh(items);q('Refs').value=item.checksum;
        note('Набор сохранён на устройстве');resetPending();
      }catch{if(id===revision)fail()}
    };
    q('Use').onclick=async()=>{
      const item=libraryItems.get(q('Refs').value),a=selection.a;
      if(!item||!a?.valid)return remind();
      resetPending();
      const id=revision;
      try{
        const verified=await preview(JSON.stringify(item),await own(a));
        if(id!==revision)return;
        changeB({lid:'local-'+item.checksum,external:verified,ms:item.time_ms,valid:true,config:item.config,
          car:item.car,direction:item.direction});
        slots();return q('Compare').onclick();
      }catch{if(id===revision)fail()}
    };
    function changeB(next){
      if(selection.b?.lid!==next?.lid)previous=selection.b;
      selection.b=next;
      q('Undo').disabled=!previous;
    }
    q('Undo').onclick=()=>{if(previous){changeB(previous);slots()}};
    q('Delete').onclick=async()=>{
      const key=q('Refs').value;
      if(!libraryItems.has(key))return;
      resetPending();
      const id=revision;
      try{
        const items=await storage('delete',key);
        if(id!==revision)return;
        if(previous?.external?.checksum===key)previous=null;
        if(selection.b?.external?.checksum===key){selection.b=previous;previous=null;slots()}
        refresh(items);note('Набор удалён. Исходный круг сохранён.');
      }catch{if(id===revision)fail()}
    };
    q('Count').onchange=resetTrend;
    q('Recent').onclick=async()=>{
      const a=selection.a;
      if(!a?.valid)return remind();
      resetPending();
      const id=revision;
      try{
        const data=await get('analysis?'+new URLSearchParams({anchor:a.lid,sid:a.sid,trend:q('Count').value}));
        if(id!==revision)return;
        trend=data;
        q('Trend').innerHTML='<p>От новых к старым · лучшее / среднее</p>'+
          data.runs.map((v,i)=>(i+1)+' · '+time(v.best_ms)+' / '+time(v.avg_ms)).join('<br>')+
          '<p>Повторяющиеся ошибки</p>'+(data.errors.map(e=>'Зона '+esc(e.n)+' · '+esc(e.count)+' × · '+delta(e.median_ms)).join('<br>')||'—');
      }catch{if(id===revision)note('Нет сопоставимых заездов')}
    };
    q('Anonymous').onclick=()=>{
      if(comparison)download('homecat-loss.json','application/json',JSON.stringify(report(comparison,trend)));
    };
    q('AnonymousCSV').onclick=()=>{
      if(!comparison)return;
      const summary=report(comparison,trend);
      const rows=['distance_m,local_ms',...summary.points.map(p=>p.join(',')),'','best_ms,average_ms,laps',
        ...summary.runs.map(p=>p.join(',')),'','zone,count,median_ms',...summary.errors.map(p=>p.join(','))];
      download('homecat-loss.csv','text/csv',rows.join('\r\n'));
    };
    function showZones(result,lap){
      const {points,zones=[],reference}=result;
      q('Zones').innerHTML=zones.map((z,i)=>'<button data-zone="'+i+'">Зона '+esc(z.n)+'</button>').join('');
      q('Coach').hidden=true;q('Tip').textContent='';
      q('Zones').onclick=e=>select(zones[e.target.dataset.zone],true);
      function select(z,move){
        if(!z){q('Tip').textContent='';q('Coach').hidden=true;return}
        const start=points.findIndex(p=>p.s>=z.start_m);
        if(start<0)return;
        if(move){q('Cursor').value=start;q('Cursor').oninput()}
        const pedals=q('Charts').querySelector?.('details');
        if(pedals)pedals.open=true;
        const interval=points.filter(p=>p.s>z.start_m&&p.s<=z.end_m);
        const change=interval.length&&interval.every(p=>number(p.local_ms))?interval.reduce((s,p)=>s+p.local_ms,0):null;
        q('Tip').textContent='Зона '+z.n+' · '+delta(change)+' · '+(z.advice||'Нет подтверждённого совета')+
          ' · Источник участка · '+(z.source||'—');
        q('Coach').hidden=!reference||!train;
        q('Coach').onclick=()=>{
          if(!train(z.n,lap,reference))q('Tip').textContent='Нужен активный тренер с тем же эталоном';
        };
      }
      return s=>select(zones.find(z=>s>=z.start_m&&s<=z.end_m),false);
    }
    function slots(){
      resetPending();comparison=null;q('Undo').disabled=!previous;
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
        query=params;selection={};previous=null;resetTrend();slots();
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
      if(slot==='a'){selection.a=items[index];resetTrend()}
      else changeB(items[index]);
      slots();
      if(!q('Compare').disabled)q('Slots').scrollIntoView({block:'start'});
    };
    q('Compare').onclick=async()=>{
      const {a,b}=selection;
      if(!a||!b)return;
      const id=++compareId;
      q('Plot').hidden=true;comparison=null;
      if((!a.valid&&(a.reason!=='partial'||b.external))||!b.valid){q('Warning').textContent='Выберите два пригодных круга';return}
      if(['config','direction','car'].some(k=>a[k]&&b[k]&&a[k]!==b[k])){
        q('Warning').textContent='Разные машины, конфигурации или направления трассы';return;
      }
      q('Warning').textContent='Сопоставление…';
      try{
        const result=b.external?align(await own(a),b.external):
          await get('overlay?'+new URLSearchParams({a:a.lid,b:b.lid}));
        const {points,warnings=[]}=result;
        if(id!==compareId)return;
        if(!points?.length){q('Warning').textContent='Нет сопоставимых точек';return}
        q('Warning').textContent=warnings.join(' · ');
        draw(points,q('Charts'),q('Cursor'),q('Distance'),showZones(result,a));
        comparison=result;
        q('Plot').hidden=false;q('Compare').scrollIntoView({block:'start'});
      }catch(e){
        if(id===compareId)q('Warning').textContent=e.message==='409'?'Конфигурации несовместимы':'Не удалось сравнить круги';
      }
    };
    q('Period').onchange=()=>{q('Dates').hidden=q('Period').value!=='range'};
    q('Apply').onclick=()=>load(1,true);
    q('Prev').onclick=()=>load(page-1);q('Next').onclick=()=>load(page+1);
    function close(){
      resetTrend();comparison=previous=null;selection={};libraryItems.clear();
      q('Library').open=false;q('Refs').innerHTML='';
      q('Zones').onclick=q('Coach').onclick=q('Charts').onclick=null;
      q('Tip').textContent=q('Slots').textContent='';
      loadId++;compareId++;q('Body').hidden=true;q('Open').setAttribute('aria-expanded','false');
      q('Cursor').oninput=null;q('Charts').innerHTML='';
    }
    q('Open').onclick=()=>{
      if(!q('Body').hidden){close();return}
      q('Body').hidden=false;q('Open').setAttribute('aria-expanded','true');return load(1,true);
    };
    dialog.addEventListener('close',close);
  }
  return {create,library};
})();

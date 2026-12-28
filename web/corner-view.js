'use strict';
window.CornerView=(()=>{
  const num=Number.isFinite;
  const escape=value=>String(value??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const decimal=(n,d)=>n.toFixed(d).replace('.',',');
  const signed=(n,d=1)=>!num(n)?'—':(n<0?'−':n>0?'+':'')+decimal(Math.abs(n),d);
  const seconds=ms=>num(ms)?signed(ms/1000,3)+' с':'—';
  const time=ms=>num(ms)&&ms>=0?Math.floor(ms/60000)+':'+decimal(ms%60000/1000,3).padStart(6,'0'):'—';
  const reason=key=>({profile:'Другой профиль',gap:'Пропуск данных',pit:'Пит-стоп',partial:'Неполный круг',
    projection:'Не удалось сопоставить траекторию',traffic:'Трафик',reference:'Нет эталона',
    reverse:'Обратное движение',sync:'Нет синхронизации'})[key]||'Недостаточно данных';
  const metrics=[
    ['brake_m','Торможение','м'],['entry_kmh','Вход','км/ч'],['min_kmh','Минимум','км/ч'],
    ['min_m','Точка минимума','м'],['gas_m','Газ','м'],['exit_kmh','Выход','км/ч'],
    ['offset_m','Смещение','м'],['apex_ms','До вершины','мс'],['slip','Скольжение',''],['lift','Сброс газа','']
  ];
  const value=v=>typeof v==='boolean'?(v?'Да':'Нет'):num(v)?decimal(v,1):'—';
  const padFields=[
    ['taper_m','Снижение тормоза до 80%','м'],['release_m','Отпускание до 10%','м'],
    ['brake_m','Начало торможения','м'],['gas_m','Начало газа','м'],
    ['release_ms','Тормоз 80 → 20%','мс'],['rise_ms','Газ 20 → 80%','мс'],
    ['release_rate','Отпускание тормоза','п.п./с'],['rise_rate','Набор газа','п.п./с'],
    ['lifts','Повторные сбросы',''],['overlap_ms','Перекрытие','мс'],['delay_ms','Задержка','мс']
  ];
  function chart(r,index,label,key,color){
    const start=r.start_m,end=r.end_m;
    if(!num(start)||!num(end)||end<=start)return '';
    const x=s=>(34+256*(s-start)/(end-start)).toFixed(1);
    const inside=s=>num(s)&&s>=start&&s<=end;
    const paths=[r.ref?.pad,r.actual?.pad].map((pad,i)=>{
      let d='',move=true;
      if(!Array.isArray(pad?.trace))return '';
      for(const sample of pad.trace){
        const s=sample?.[0],v=sample?.[index];
        if(!inside(s)||!num(v)||v<0||v>100){move=true;continue}
        d+=(move?'M':'L')+x(s)+' '+(80-.68*v).toFixed(1);
        move=false;
      }
      if(!d.includes('L'))return '';
      const marker=inside(pad[key])?'<path d="M'+x(pad[key])+' 9v73" stroke-width="1"/>':'';
      return '<g stroke="'+(i?color:'#d4dfe8')+'" '+(i?'':'stroke-dasharray="5 4"')+
        ' fill="none" stroke-width="2">'+marker+'<path d="'+d+'"/></g>';
    }).join('');
    if(!paths)return '';
    return '<div class="padPlot"><strong style="color:'+color+'">'+label+'</strong>'+
      '<svg viewBox="0 0 304 104" role="img" aria-label="'+label+' по дистанции">'+
      '<path stroke="#364650" d="M34 12h256M34 46h256M34 80h256"/>'+
      '<g fill="#bfccd7" font-size="11"><text x="0" y="15">100%</text><text x="10" y="83">0%</text>'+
      '<text x="34" y="98">'+value(start)+' м</text><text x="290" y="98" text-anchor="end">'+value(end)+' м</text></g>'+
      paths+'</svg></div>';
  }
  function padDetails(r){
    if(r.reason||!r.n)return '';
    const a=r.actual?.pad,b=r.ref?.pad;
    if(!a&&!b)return '<p>Педали · нет данных для сравнения.</p>';
    const plots=chart(r,2,'Тормоз','brake_m','#ff9784')+chart(r,1,'Газ','gas_m','#bdff43');
    const numbers=padFields.map(([key,label,unit])=>{
      const current=a?.[key],ref=b?.[key];
      const delta=num(current)&&num(ref)?(r.pad_diff&&key in r.pad_diff?r.pad_diff[key]:current-ref):null;
      const digits=unit==='м'||unit==='п.п./с'?1:0;
      const format=v=>num(v)?decimal(v,digits):'—';
      return '<tr><th>'+label+(unit?', '+unit:'')+'</th><td>'+format(current)+'</td><td>'+
        format(ref)+'</td><td>'+signed(delta,digits)+'</td></tr>';
    }).join('');
    const speed=r.actual?.exit_kmh,base=r.ref?.exit_kmh;
    const note=num(speed)&&num(base)&&Math.abs(speed-base)>=.1?'Скорость выхода '+
      (speed<base?'ниже':'выше')+' на '+value(Math.abs(speed-base))+' км/ч. ':'';
    return '<h3>Педали по дистанции</h3><p>'+note+'Подтверждений подряд · '+
      (Number.isInteger(r.confirmations)?r.confirmations:'—')+'</p>'+
      (plots?plots+'<p>Сплошная линия — вы, пунктир — эталон. Вертикальные отметки показывают начало действия.</p>':
        '<p>Нет непрерывных данных для графика.</p>')+
      '<table><thead><tr><th>Показатель</th><th>Вы</th><th>Эталон</th><th>Δ</th></tr></thead><tbody>'+numbers+'</tbody></table>'+
      '<p>Δ — разница с эталоном. Отрицательная задержка означает, что газ нажат до отпускания тормоза. Перекрытие учитывает обе педали выше 10%. Прочерк означает, что измерения нет.</p>';
  }
  function difference(row){
    if(row.reason)return reason(row.reason);
    if(row.kind==='corner'&&row.delta){
      const d=row.delta,parts=[];
      if(num(d.brake_m)&&Math.abs(d.brake_m)>=1)
        parts.push((d.brake_m>0?'Торможение позже на ':'Торможение раньше на ')+value(Math.abs(d.brake_m))+' м');
      if(num(d.gas_m)&&Math.abs(d.gas_m)>=1)
        parts.push((d.gas_m>0?'Газ позже на ':'Газ раньше на ')+value(Math.abs(d.gas_m))+' м');
      if(num(d.exit_kmh)&&Math.abs(d.exit_kmh)>=1)
        parts.push('Выход '+signed(d.exit_kmh)+' км/ч');
      if(parts.length)return parts.join(' · ');
    }
    for(const [key,label,unit] of metrics.slice(0,7)){
      const a=row.actual?.[key],b=row.ref?.[key];
      if(num(a)&&num(b)&&Math.abs(a-b)>=.05)return label+' '+signed(a-b)+' '+unit;
    }
    return '—';
  }
  function details(r){
    const numbers=metrics.map(([k,label,unit])=>'<tr><th>'+label+(unit?', '+unit:'')+'</th><td>'+
      value(r.actual?.[k])+'</td><td>'+value(r.ref?.[k])+'</td></tr>').join('');
    return padDetails(r)+'<table><thead><tr><th>Показатель</th><th>Вы</th><th>Эталон</th></tr></thead><tbody>'+
      '<tr><th>Время</th><td>'+time(r.ms)+'</td><td>'+time(r.ref_ms)+'</td></tr>'+numbers+'</tbody></table>'+
      '<p>Границы · '+value(r.start_m)+' – '+value(r.end_m)+' м<br>Качество · '+
      (num(r.quality)?Math.round(r.quality*100)+'%':'—')+'<br>Источник эталона · '+escape(r.source)+'</p>';
  }
  function create(raceView,openPanel){
    const root=document.createElement('section');
    root.id='cornerView';
    root.innerHTML=`
      <style>
       #cornerView{margin:12px 0 16px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
       #cornerView h3{margin:8px 0;font-size:16px}
       #cornerView button,#cornerView select,#cornerView label{min-height:44px}
       #cornerView button{width:100%;margin:5px 0}
       #cornerView button[aria-pressed=true]{background:var(--lime);color:#161d10}
       #cornerView select{width:100%;padding:6px;background:#263039;color:white;border:0;border-radius:8px;font-size:16px}
       #cornerView .cols{display:grid;grid-template-columns:17fr 23fr 29fr 31fr;gap:4px;align-items:center;font-size:13px;line-height:1.35}
       #cornerView .cols>*{min-width:0}
       #cornerView .titles{color:#aebbc6;padding-top:12px}
       #cornerView details{border-bottom:1px solid #35404c}
       #cornerView summary{cursor:pointer;min-height:48px;list-style:none}
       #cornerView summary::-webkit-details-marker{display:none}
       #cornerView summary b:first-child:before{content:'› ';color:var(--lime)}
       #cornerView details[open] summary b:first-child:before{content:'⌄ '}
       #cornerView table{width:100%;text-align:right;font-size:13px;border-collapse:collapse}
       #cornerView th:first-child{text-align:left}
       #cornerView td,#cornerView th{padding:6px 2px;border-bottom:1px solid #29333c}
       #cornerView .slower{color:#ff998b}#cornerView .faster{color:var(--lime)}
       #cornerView #cornerTotals{background:#0f1519;border-radius:10px;padding:10px;color:white;white-space:pre-line}
       #cornerView #cornerLive{color:var(--lime);min-height:2.9em}
       #cornerView .padPlot{background:#0c1217;border-radius:10px;margin:6px 0;padding:8px}
       #cornerView .padPlot svg{display:block;width:100%}
       #cornerView .padPlot strong{font:700 14px Arial;letter-spacing:0}
       #cornerView label[for=cornerInput]{min-height:28px}
      </style>
      <label><input id="cornerEnabled" type="checkbox">Разбор поворотов</label>
      <div id="cornerBody">
       <h3 id="cornerTrack"></h3><p id="cornerLive"></p>
       <label for="cornerInput">Профиль управления</label>
       <select id="cornerInput"><option value="unknown">Не указан</option><option value="stick">DualSense · стики</option>
         <option value="gyro">DualSense · гироскоп</option><option value="wheel">Руль</option></select>
       <label><input type="checkbox" id="cornerSteering" disabled aria-describedby="cornerSteeringInfo">Анализ руления · недоступен</label>
       <p id="cornerSteeringInfo">В потоке A доступны газ и тормоз. Угол колёс и направление поворота в других форматах пока не подтверждены. Голосовые советы по рулению отключены.</p>
       <label><input id="cornerPractice" type="checkbox">Персональная тренировка</label>
       <div id="cornerDrill" hidden>
        <label for="cornerMode">В выбранном повороте</label>
        <select id="cornerMode"><option value="voice">Голос</option><option value="tones">Три сигнала</option>
         <option value="silent">Без подсказок</option></select>
        <p>Третий сигнал заменяет команду торможения. Поправка берётся из настройки тормоза. При плохом сцеплении остаётся голос.</p>
        <label for="cornerDetail">Подробность</label>
        <select id="cornerDetail"><option value="minimal">Минимум</option><option value="normal" selected>Обычный</option>
         <option value="detail">Подробно</option></select>
        <p id="cornerResult" aria-live="polite"></p>
        <button id="cornerRepeat" type="button" hidden>Следующая серия</button>
       </div>
       <button id="cornerReset" type="button" hidden></button>
       <p id="cornerTotals"></p>
       <div id="cornerData" hidden>
         <select id="cornerSort" aria-label="Порядок участков"><option value="loss">Сначала большие потери</option><option value="track">По ходу круга</option></select>
         <div class="cols titles"><span>Зона</span><span>Потеря</span><span>Отличие</span><span>Совет</span></div>
         <div id="cornerRows"></div>
         <p>Плюс означает потерю времени, минус — выигрыш. Нажмите на участок, чтобы сравнить показатели. Для совета нужны хотя бы три сопоставимых прохождения с повторяющейся ошибкой.</p>
       </div>
      </div>`;
    document.getElementById('coachPage').prepend(root);
    const q=id=>root.querySelector('#corner'+id);
    const toggle=q('Enabled'),sort=q('Sort'),reset=q('Reset'),rows=q('Rows');
    const storage='hc80.corners.v1';
    const controller=q('Input'),inputKey=storage+'.input';
    const clean=v=>['stick','gyro','wheel'].includes(v)?v:'unknown';
    const input=()=>clean(controller.value);
    controller.value='unknown';
    try{controller.value=clean(localStorage.getItem(inputKey))}catch{}
    toggle.checked=true;
    try{toggle.checked=localStorage.getItem(storage)!=='off'}catch{}
    let report=null,selected=null,session,guide,button;
    const enabled=()=>toggle.checked;
    const focus=()=>enabled()?selected:null;
    if(raceView&&openPanel){
      const card=raceView.q('delta').closest('article');
      card.style.position='relative';
      button=document.createElement('button');
      button.id='cornerOpen';
      button.style.cssText='position:absolute;inset:0;border:0;background:transparent;padding:0;min-height:44px';
      button.innerHTML='<span style="font-size:.9em;padding:.35em .55em;background:#0b131be0;color:#c0fc45;border-radius:.6em"></span>';
      button.onclick=()=>{openPanel();root.scrollIntoView({block:'start'})};
      card.appendChild(button);
    }
    const eligible=row=>Number.isInteger(row.n)&&!row.reason&&row.kind!=='fast'&&
      guide?.zones?.some(zone=>zone.n===row.n&&zone.marks?.length);
    let series=null;
    const active=()=>enabled()&&q('Practice').checked;
    q('Mode').value='voice';q('Detail').value='normal';
    const context=r=>JSON.stringify([r.sid,r.config,r.reference,r.mode,r.input,r.surface,r.tyres]);
    const median=a=>a.slice().sort((x,y)=>x-y)[1];
    function collect(r){
      if(!active()||!r?.lid)return;
      if(series&&context(r)!==series.key)series=null;
      if(r.reason||r.quality<.6)return;
      if(!series){
        if(!r.practice||selected&&selected!==r.practice.n)return;
        series={key:context(r),goal:r.practice,seen:new Set([r.lid]),times:[],pairs:[]};
        return;
      }
      const {goal,seen,times,pairs}=series;
      if(times.length>=3||seen.has(r.lid))return;
      const i=r.rows.findIndex(row=>row.n===goal.n&&row.source===goal.source);
      const valid=row=>row&&!row.reason&&row.quality>=.6&&num(row.ms)&&row.ms>0;
      if(i<0||!valid(r.rows[i]))return;
      seen.add(r.lid);
      times.push(r.rows[i].ms);
      const pair=r.rows[i].pair_ms;
      if(num(pair)&&pair>r.rows[i].ms)pairs.push(pair);
    }
    function practice(f,surface,mode,reference,stint){
      if(!active()||!series||series.times.length>=3||!report||f.sid!==report.sid||
         surface!==report.surface||mode!==report.mode||reference!==report.reference||
         (stint&&report.tyres&&(stint.front!==report.tyres[0]||stint.rear!==report.tyres[1])))return null;
      return {...series.goal,mode:q('Mode').value,detail:q('Detail').value};
    }
    function renderSeries(){
      q('Drill').hidden=!active();
      q('Repeat').hidden=!series||series.times.length<3;
      if(!active())return;
      if(!series){
        q('Result').textContent='Жду три чистых круга с повторяющейся потерей.';
        return;
      }
      const {goal:g,times,pairs}=series;
      const lines=['Зона '+g.n+' · '+times.length+' / 3',g.advice,
        'Медиана потери · '+seconds(g.median_ms)+' · разброс '+seconds(g.spread_ms),
        'Медиана до · '+decimal(g.before_ms/1000,3)+' с'];
      if(g.gear&&num(g.speed))lines.push('Передача по эталону · '+g.gear+' · '+Math.round(g.speed)+' км/ч');
      if(times.length===3){
        const delta=median(times)-g.before_ms;
        lines.push('Медиана после · '+decimal(median(times)/1000,3)+' с · Δ '+seconds(delta));
        if(pairs.length===3&&num(g.pair_ms)){
          const combined=median(pairs)-g.pair_ms;
          lines.push('С выходом · '+seconds(combined));
          if(delta<0&&combined>=0)lines.push('Выигрыш потерян на выходе.');
        }else lines.push('Нет сравнения выхода.');
      }
      q('Result').textContent=lines.join('\n');
    }
    function render(){
      renderSeries();
      q('Body').hidden=!enabled();
      if(button){
        button.hidden=!enabled()||!report?.rows?.length;
        button.firstElementChild.textContent=focus()?'Зона '+selected+' · разбор ›':'Разбор круга ›';
      }
      reset.hidden=!focus();
      reset.textContent='Только зона '+selected+' · вернуть все зоны';
      const list=report?.rows||[];
      q('Data').hidden=!list.length;
      if(!list.length){
        q('Totals').textContent=report?.reason?reason(report.reason):'Жду полный круг с эталоном';
        rows.innerHTML='';
        return;
      }
      const gains=list.filter(r=>!r.reason&&num(r.loss_ms));
      const sum=gains.length?gains.reduce((n,r)=>n+Math.max(0,r.loss_ms),0):null;
      const baseline=report.mode==='stable'?'Полный эталон':'Теоретический круг';
      q('Totals').textContent='Фактически · '+time(report.actual_ms)+'\n'+baseline+' · '+time(report.total_ms)+
        '\nРазница · '+seconds(report.loss_ms)+'\nПотери · '+seconds(sum)+' (оценка по участкам)';
      for(const c of report.chains||[])q('Totals').textContent+='\nСвязка '+c.first+'–'+c.last+
        ' · '+time(c.actual_ms)+' · Δ '+seconds(c.loss_ms);
      if(report.training_plan)q('Totals').textContent+='\n'+planText(report.training_plan);
      if(report.memory_count>0)q('Totals').textContent+='\nИз истории · '+report.memory_count;
      const sorted=list.map((r,i)=>({r,i}));
      if(sort.value!=='track'){
        const loss=r=>!r.reason&&num(r.loss_ms)?(num(r.pair_loss_ms)?r.pair_loss_ms:r.loss_ms):-Infinity;
        sorted.sort((a,b)=>loss(b.r)-loss(a.r));
      }
      rows.innerHTML=sorted.map(({r,i})=>{
        const loss=r.reason?null:r.loss_ms;
        const color=loss>0?'slower':loss<0?'faster':'';
        const name=r.n==null?'Прямая':escape(r.n)+(r.kind==='fast'?' · ходовая':'');
        const active=selected===r.n&&r.n!=null;
        const action=eligible(r)?'<button type="button" data-row="'+i+'" aria-pressed="'+active+'">'+
          (active?'Вернуть все зоны':'Тренировать только зону '+r.n)+'</button>':'';
        return '<details><summary class="cols"><b>'+name+'</b><b class="'+color+'">'+seconds(loss)+
          '</b><span>'+difference(r)+'</span><span>'+escape(r.reason?null:r.advice)+'</span></summary>'+
          (num(r.pair_loss_ms)?'<p>С выходом · '+seconds(r.pair_loss_ms)+'</p>':'')+
          details(r)+action+'</details>';
      }).join('');
    }
    const changed=()=>{render();document.dispatchEvent(new Event('cornerchange'))};
    q('Practice').onchange=()=>{series=null;selected=null;collect(report);changed()};
    q('Mode').onchange=q('Detail').onchange=changed;
    q('Repeat').onclick=()=>{series=null;collect(report);changed()};
    controller.onchange=()=>{
      series=null;
      try{localStorage.setItem(inputKey,input())}catch{}
      selected=report=null;
      changed();
    };
    sort.onchange=render;
    reset.onclick=()=>{selected=null;changed()};
    rows.onclick=e=>{
      const row=report?.rows?.[e.target.dataset.row];
      if(!row||!eligible(row))return;
      if(active()){q('Practice').checked=false;series=null}
      selected=selected===row.n?null:row.n;
      changed();reset.scrollIntoView({block:'nearest'});
    };
    toggle.onchange=()=>{
      series=null;
      try{localStorage.setItem(storage,enabled()?'on':'off')}catch{}
      selected=report=null;changed();
    };
    function clear(){
      series=selected=report=guide=session=null;
      q('Track').textContent='Тренер · ищу трассу';
      q('Live').textContent='Нет привязки';
      render();
    }
    function update(f,trainer,title){
      if(f?.sid&&session&&session!==f.sid)clear();
      if(f?.sid)session=f.sid;
      if(guide!==trainer?.g){
        guide=trainer?.g;
        if(selected&&!guide?.zones?.some(z=>z.n===selected))selected=null;
        render();
      }
      if(!enabled())return;
      const name=f&&title&&!['Трасса не определена','Мой круг','Обучение'].includes(title)?title:'ищу трассу';
      const track='Тренер · '+name;
      if(q('Track').textContent!==track)q('Track').textContent=track;
      const locked=trainer?.locked&&f?.lid&&f.lid===trainer.lid&&!f.finished&&!f.pitActive;
      const hud=key=>raceView?.q(key)?.textContent||'—';
      const line=locked?[hud('zone'),hud('mark')+' '+hud('distance')+' '+hud('unit'),
        hud('target')+' '+hud('entry')+' '+hud('units'),'Δ '+hud('delta')].join(' · '):'Нет привязки';
      if(q('Live').textContent!==line)q('Live').textContent=line;
    }
    function train(zone,reference){
      if(!enabled()||!Number.isInteger(zone)||guide?.reference!==reference||
         !guide?.zones?.some(z=>z.n===zone&&z.marks?.length))return false;
      if(q('Practice')?.checked)q('Practice').click();
      selected=zone;
      changed();
      return true;
    }
    function show(next){
      if(!enabled()||(next?.input&&next.input!==input()))return;
      if((report?.config&&next?.config&&report.config!==next.config)||
        (selected&&!next?.rows?.some(row=>row.n===selected&&eligible(row))))selected=null;
      report=next;collect(next);
      render();
    }
    clear();
    return {update,show,enabled,focus,input,clear,practice,train};
  }
  function planText(plan){
    if(!plan)return '';
    const prefix='План тренировки · ';
    if(plan.reason)return prefix+({invalid:'Нужен чистый круг',inconsistent:'Нет устойчивой потери',
      insufficient:'Нужно три чистых проезда'}[plan.reason]||'—');
    return prefix+'Зона '+plan.n+' · '+plan.advice+' · '+
      (plan.metric==='pair_ms'?'Поворот и прямая':'Поворот')+' · Медиана трёх чистых попыток · '+
      time(plan.baseline_ms)+' → ≤ '+time(plan.target_ms);
  }
  return {create,planText};
})();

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
  function difference(row){
    if(row.reason)return reason(row.reason);
    for(const [key,label,unit] of metrics.slice(0,7)){
      const a=row.actual?.[key],b=row.ref?.[key];
      if(num(a)&&num(b)&&Math.abs(a-b)>=.05)return label+' '+signed(a-b)+' '+unit;
    }
    return '—';
  }
  function details(r){
    const numbers=metrics.map(([k,label,unit])=>'<tr><th>'+label+(unit?', '+unit:'')+'</th><td>'+
      value(r.actual?.[k])+'</td><td>'+value(r.ref?.[k])+'</td></tr>').join('');
    return '<table><thead><tr><th>Показатель</th><th>Вы</th><th>Эталон</th></tr></thead><tbody>'+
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
      </style>
      <label><input id="cornerEnabled" type="checkbox">Разбор поворотов</label>
      <div id="cornerBody">
       <h3 id="cornerTrack"></h3><p id="cornerLive"></p>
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
    function render(){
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
      const sorted=list.map((r,i)=>({r,i}));
      if(sort.value!=='track'){
        const loss=r=>!r.reason&&num(r.loss_ms)?r.loss_ms:-Infinity;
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
          details(r)+action+'</details>';
      }).join('');
    }
    const changed=()=>{render();document.dispatchEvent(new Event('cornerchange'))};
    sort.onchange=render;
    reset.onclick=()=>{selected=null;changed()};
    rows.onclick=e=>{
      const row=report?.rows?.[e.target.dataset.row];
      if(!row||!eligible(row))return;
      selected=selected===row.n?null:row.n;
      changed();reset.scrollIntoView({block:'nearest'});
    };
    toggle.onchange=()=>{
      try{localStorage.setItem(storage,enabled()?'on':'off')}catch{}
      selected=report=null;changed();
    };
    function clear(){
      selected=report=guide=session=null;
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
    function show(next){
      if(!enabled())return;
      if((report?.config&&next?.config&&report.config!==next.config)||
        (selected&&!next?.rows?.some(row=>row.n===selected&&eligible(row))))selected=null;
      report=next;
      render();
    }
    clear();
    return {update,show,enabled,focus,clear};
  }
  return {create};
})();

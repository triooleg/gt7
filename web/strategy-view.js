'use strict';
window.StrategyView=(()=>{
  const finite=Number.isFinite;
  const escape=s=>String(s??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const names={RH:'RH',RM:'RM',RS:'RS',IM:'IM',W:'W',CH:'CH',CM:'CM',CS:'CS',SH:'SH',SM:'SM',SS:'SS',
    dirt:'Грязевые',snow:'Снег',road:'Дорожные',sport:'Спортивные'};
  const codes={unknown:'Не указан',...names};
  const reasons={selection:'Выбранный план недоступен. Выберите другой или пересчитайте.',fuel:'Нужен расход топлива',pace:'Нужен темп круга',rules:'Проверьте обязательные условия',
    window:'Нет доступного окна въезда',infeasible:'Не найден выполнимый план',timing:'Недостаточно данных о времени',
    limit:'Поиск ограничен',finished:'Заезд завершён'};
  const scenarios={laps:'По кругам',line:'До пересечения линии',extra:'С дополнительным кругом'};
  const confidence={observed:'по наблюдениям',estimate:'предварительная оценка',low:'низкая уверенность'};
  const amount=(v,unit='')=>finite(v)?Number(v.toFixed(2)).toString().replace('.',',')+unit:'—';
  const options=items=>Object.entries(items).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('');
  const select=(key,label,items)=>'<label>'+label+'<select name="'+key+'">'+options(items)+'</select></label>';
  const check=(key,label,on=false)=>'<label class="check"><input type="checkbox" name="'+key+'"'+(on?' checked':'')+'>'+label+'</label>';
  const field=(key,label,value='',type='number')=>'<label>'+label+'<input name="'+key+'" type="'+type+
    '" value="'+value+'" '+(type==='number'?'inputmode="decimal" step="any"':'maxlength="100"')+'></label>';
  const compounds=(key,label)=>'<details><summary>'+label+'</summary><div class="pairs">'+
    Object.entries(names).map(([k,v])=>check(key+'_'+k,v)).join('')+'</div></details>';
  const error=message=>{throw Error(message)};

  function parse(raw){
    const number=(k,min,max,optional=false,integer=false)=>{
      const v=raw[k]===''||raw[k]==null?null:Number(raw[k]);
      if(v===null&&optional)return null;
      if(!finite(v)||v<min||v>max||(integer&&!Number.isInteger(v))){
        const err=Error('Укажите '+(integer?'целое ':'')+'значение от '+min+' до '+max);
        err.field=k;throw err;
      }
      return v;
    };
    const minutes=k=>Math.round(number(k,k==='remaining'?0:1/60,1440)*60);
    const timed=raw.mode==='time',unit=raw.unit==='l'?'l':'%';
    const capacity=unit==='%'?100:number('capacity',.001,10000);
    const laps=timed?null:number('laps',1,1000,false,true);
    const duration=timed?minutes('duration'):null;
    const remaining=timed&&raw.remaining!==''?minutes('remaining'):null;
    const allowed=Object.keys(names).filter(k=>raw['allowed_'+k]);
    const required=Object.keys(names).filter(k=>raw['required_'+k]);
    const cfg={unit,capacity,rule:raw.rule,remaining,allowed,required,pace_model:!!raw.pace_model,
      fuel:number('fuel',0,capacity),reserve:number('reserve',0,capacity),
      rate:number('rate',0,10000,true),pace:number('pace',1,7200,true),
      refuel_guide:!!(raw.refuel&&raw.refuel_guide),
      refuel:raw.refuel,flow:raw.refuel?number('flow',.001,1000,true):null,
      pit:number('pit',0,3600,true),tyres:number('tyres',0,3600,true),parallel:raw.parallel,
      min_stops:number('min_stops',0,99,false,true),open:number('open',1,1000,false,true),
      close:number('close',1,1000,true,true)??(timed?1000:Math.max(1,laps-1)),
      service:raw.service,change:raw.change,multiplier:number('multiplier',.001,100),
      wear:number('wear',.001,100),weather:raw.weather,front:raw.front,rear:raw.rear,
      pitEntry:number('pitEntry',1,100)/100};
    if(timed)cfg.duration=duration;else cfg.laps=laps;
    if(remaining>duration)error('Остаток времени превышает длительность заезда');
    if(cfg.open>cfg.close||(!timed&&laps>1&&cfg.close>=laps))error('Проверьте окно въезда до финиша');
    if((!timed&&cfg.min_stops>=laps)||cfg.min_stops>cfg.close-cfg.open+1)error('Недостаточно кругов для обязательных остановок');
    if(!cfg.refuel&&cfg.min_stops&&cfg.service==='refuel')error('Для обязательной заправки разрешите дозаправку');
    if(allowed.length&&[...required,cfg.front,cfg.rear].some(c=>c!=='unknown'&&!allowed.includes(c)))
      error('Стартовые и обязательные составы должны быть в списке разрешённых');
    if((cfg.change||cfg.min_stops&&cfg.service==='change')&&allowed.length===1)
      error('Для смены состава нужны минимум два разрешённых варианта');
    return cfg;
  }

  const cardStyle=`<style>
   .plans{font-size:14px;line-height:1.45;overflow-wrap:anywhere}
   .plans .plan{background:#0d1318;border:1px solid #38434d;border-radius:12px;margin:8px 0;padding:10px}
   .plans .plan.active{border-color:#bcfa46}
   .plans .line{color:#c3d2db;margin:6px 0}
   .plans button{display:block;width:100%;min-height:44px;margin-top:6px;font:inherit}
   .plans strong{color:#c0fc45;display:block;font:700 15px Arial;letter-spacing:normal;white-space:normal}
  </style>`;
  const planHelp='<details class="strategyHelp"><summary>Чем отличаются планы A, B и C?</summary><p>A — базовый план. При полном расчёте времени это самый быстрый вариант для его сценария финиша.</p><p>B — второй вариант. Проверьте круг заезда в боксы. Если финиш зависит от лидера, B может учитывать ещё один круг.</p><p>C — третий вариант, если он возможен. Сравните остановки, шины и дозаправку с A.</p><p>Буквы могут меняться после пересчёта. Зелёная рамка показывает действующий план. Без рейтинга по времени порядок не указывает на скорость.</p></details>';
  function compare(p,a,ranked){
    if(p===a)return 'Базовый вариант';
    if(p.scenario!==a.scenario)return 'Другой сценарий финиша';
    if(p.laps!==a.laps)return 'Другая дистанция';
    const n=p.stops.length-a.stops.length;
    const lap=p.stops[0]?.lap-a.stops[0]?.lap;
    const reason=n<0?'Меньше остановок, чем в A':n>0?'Больше остановок, чем в A':
      lap<0?'Первый пит раньше, чем в A':lap>0?'Первый пит позже, чем в A':
      p.stops.some((s,i)=>s.compound!==a.stops[i].compound)?'Другие шины':'Другой график остановок';
    const delta=p.seconds-a.seconds;
    return reason+(ranked&&finite(p.seconds)&&finite(a.seconds)?
      '<br>Разница с A · '+(delta>0?'+':'')+amount(delta,' с'):'');
  }
  function costDetails(c){
    if(!c)return '';
    const sec=v=>amount(v,' с');
    const rows=['Базовое время · '+sec(c.base)];
    if(c.model==='observed'){
      rows.push('Поправка темпа · '+sec(c.drift));
      if(c.interval)rows.push('Диапазон прогноза · '+amount(c.interval[0])+'–'+sec(c.interval[1]));
      if(c.close)rows.push('Близкие планы');
    }else rows.push('Постоянный темп. Нет проверенного прогноза для этого отрезка.');
    if(finite(c.threshold)){
      rows.push('Порог окупаемости экономии · '+sec(c.threshold)+' на круг');
      if(finite(c.saving)){
        rows.push('Цена экономии · '+sec(c.saving));
        rows.push((c.gain>=0?'Выгода экономии':'Выгода остановки')+' · '+sec(Math.abs(c.gain)));
        if(Math.abs(c.gain)<=c.uncertainty)rows.push('Близкие планы');
      }else rows.push('Цена экономии не измерена для этой цели.');
    }
    return '<div class="line">'+rows.join('<br>')+'</div>';
  }
  function output(result,note,selected){
    if(!result)return escape(note||'Нет расчёта');
    const r=result,unit=r.unit==='l'?' л':'%',fuel=v=>amount(v,unit);
    const parts=[];
    const stat=(ru,uk,en)=>globalThis.document?.documentElement?.lang==='en'?en:
      globalThis.document?.documentElement?.lang==='uk'?uk:ru;
    if(note)parts.push(escape(note));
    if(r.projection){
      const x=r.projection;
      parts.push(stat('Без пит-стопа','Без піт-стопу','Without a stop')+' · '+
        stat('нужно','потрібно','required')+' '+fuel(x.required)+' · '+
        stat('резерв','резерв','reserve')+' '+fuel(x.reserve));
      if(x.deficit>0)parts.push(stat('Дефицит','Дефіцит','Shortfall')+' '+fuel(x.deficit)+
        ' · '+stat('экономия','економія','saving')+' '+amount(x.savePct,'%'));
      if(r.visit)parts.push(stat('Долив по плану / факт','Дозаправка за планом / факт','Planned / actual fuel added')+
        ' · '+fuel(r.visit.expected)+' / '+fuel(r.visit.actual));
    }
    const duel=globalThis.RaceTools?.pit(r,document.documentElement.lang);
    if(duel)parts.push('<strong>'+escape(duel)+'</strong>');
    if(r.action)parts.push('<strong>'+escape(r.action)+'</strong>');
    if(r.reason)parts.push(r.reason==='fuel'&&finite(r.rate)?'Не хватает топлива при текущем расходе':reasons[r.reason]||'Проверьте параметры');
    if(r.validation)parts.push('Ошибка прогноза на контрольном отрезке · '+amount(r.validation.error,' с')+
      ' · постоянный темп · '+amount(r.validation.baseline,' с'));
    if(r.complete===false)parts.push('Перебрана только часть вариантов.');
    if(!r.ranked)parts.push('Без рейтинга по времени.');
    if(r.window?.length===2)parts.push('Окно въезда · круги '+amount(r.window[0])+'–'+amount(r.window[1]));
    const band=(k,u)=>{
      const pair=r.observations?.[k];
      return pair?.length===2&&pair.every(finite)?' ('+amount(pair[0])+'–'+amount(pair[1],u)+')':'';
    };
    parts.push((r.samples>=3?'По телеметрии':'Ручная оценка')+' · расход '+fuel(r.rate)+band('rate',unit)+' за круг. Темп · '+amount(r.pace,' с')+band('pace',' с')+
      '. Измерений · '+amount(r.samples));
    if(r.save>0)parts.push('Без долива · максимум '+fuel(r.target)+' на круг. Снизить расход на '+fuel(r.save)+
      ' за круг. '+(r.achieved?'Такой расход уже наблюдался.':'Расчётная цель, достижимость не подтверждена.')+
      (r.no_stop_allowed===false?' По регламенту нужна остановка.':''));
    const plans=(r.plans||[]).slice(0,3).map((p,i)=>{
      const active=p===(selected||r.chosen);
      const schedule=p.stops.map(s=>'Круг '+amount(s.lap)+' · '+(s.compound==='unknown'?'сменить шины, состав не указан':names[s.compound]||'без смены шин')+
        '<br>Долить '+fuel(s.add)+' · до '+fuel(s.to)+'<br>Потеря · '+amount(s.loss,' с')).join('<hr>');
      return '<div class="plan'+(active?' active':'')+'"><strong>План '+'ABC'[i]+(active?' · выбран':'')+'</strong>'+
        '<div class="line">'+compare(p,r.plans[0],r.ranked)+'</div>'+
        (scenarios[p.scenario]||'Дистанция')+' · '+amount(p.laps)+' кр. · '+(confidence[p.confidence]||'доверие неизвестно')+
        '<div class="line">'+(schedule||'Без остановок')+'</div>Время · '+amount(p.seconds,' с')+' · потери '+amount(p.loss,' с')+
        (r.projection?'<div class="line">'+stat('Остановки','Зупинки','Stops')+' '+amount(p.stopCount)+
          ' · '+stat('на финише','на фініші','at finish')+' '+fuel(p.fuelAtFinish)+
          (p.timeRange?' · '+amount(p.timeRange[0])+'–'+amount(p.timeRange[1],stat(' с',' с',' s')):'')+'</div>':'')+
        costDetails(p.costs)+
        '<button type="button" data-plan="'+i+'">'+(p===selected?'Вернуть автовыбор':'Выбрать план '+'ABC'[i])+'</button></div>';
    });
    return parts.map(t=>'<div class="line">'+t+'</div>').join('')+plans.join('');
  }

  function create(raceView,openPanel){
    const root=document.createElement('section');
    root.id='strategyView';root.className='teamCard';
    root.innerHTML=`<style>
     #strategyView{margin:8px 0;padding:8px 0;border-bottom:1px solid #35434b}
     #strategyView label:not(.check){display:grid;gap:4px;min-width:0;margin:6px 0;font-size:14px}
     #strategyView input:not([type=checkbox]),#strategyView select{min-height:44px;width:100%;min-width:0;
       font-size:16px;color:white;background:#0e151c;border:1px solid #445260;border-radius:9px;padding:7px}
     #strategyView button,#strategyView summary,#strategyView label.check{min-height:44px;cursor:pointer}
     #strategyView .pairs{display:grid;grid-template-columns:1fr 1fr;align-items:end;gap:0 8px}
     #strategyView summary{font-weight:bold}
     #strategyView #strategyApply{margin:10px 0;width:100%;background:var(--lime);color:#0d1519}
     #strategyView #strategyNotice{color:#ffd88f}
    </style>${cardStyle}
    <h3 data-icon="track">Стратегия гонки</h3>
    <div id="strategyEconomy"></div>
    <label class="check"><input type="checkbox" id="strategyEnabled">Расширенная стратегия</label>
    ${planHelp}
    <div id="strategyBody" hidden>
     <div id="strategyOutput" class="plans"></div>
     <p id="strategyNotice" role="status"></p>
     <p>Параметры задаются вручную. Для нового события заново подтвердите правила. Пустое поле означает, что значение неизвестно.</p>
     <details><summary>Шаблоны событий</summary>
      <select id="strategyTemplates" aria-label="Шаблоны"></select><button type="button" id="strategyLoad">Загрузить</button>
      ${field('event','Событие','','text')+field('track','Трасса','','text')+field('car','Машина','','text')}
      <button type="button" id="strategySave">Сохранить шаблон</button>
     </details>
     ${select('mode','Финиш',{laps:'По кругам',time:'По времени'})}
     <div id="strategyDistance">${field('laps','Кругов')}</div>
     <div id="strategyClock" hidden>
      <div class="pairs">${field('duration','Всего, мин')+field('remaining','Осталось, мин')}</div>
      ${select('rule','После истечения времени',{line:'На линии финиша',extra:'Ещё один круг',leader:'Зависит от лидера · два сценария'})}
     </div>
     ${select('unit','Топливо и расход',{'%':'% полного бака',l:'Литры'})}
     <div class="pairs">${field('capacity','Ёмкость',100)+field('fuel','В начале',100)+field('reserve','Резерв',1)+field('rate','Расход на круг')}</div>
     ${field('pace','Темп круга, с')}
     ${check('pace_model','Учитывать темп по возрасту шин и цену экономии')}
     <p>Для прогноза нужны два отрезка на одном составе в активном профиле. Экономия сравнивается с одной дополнительной заправкой.</p>
     <details><summary>Пит-лейн и обслуживание</summary>
      ${check('refuel','Разрешена дозаправка',true)+field('flow','Подтверждённая скорость, л/с')}
      ${check('refuel_guide','Подсказать уровень и объём при въезде')}
      <p>Сигнал остановки заправки выключен. Скорость изменения уровня в GT7 не подтверждена.</p>
      <p>В режиме процентов время дозаправки без известной ёмкости в литрах недоступно.</p>
      ${field('pit','Проезд без обслуживания, с')+field('tyres','Смена шин, с')+check('parallel','Смена и заправка одновременно')}
      ${field('pitEntry','Въезд в боксы, % дистанции круга',80)}
     </details>
     <details><summary>Обязательные правила</summary>
      ${field('min_stops','Минимум остановок',0)+select('service','Что засчитывается',{entry:'Въезд',tyres:'Замена шин',change:'Смена состава',refuel:'Дозаправка'})}
      <div class="pairs">${field('open','С круга',1)+field('close','По круг')}</div>
      ${check('change','Обязательна смена состава')+compounds('allowed','Разрешённые составы')+compounds('required','Обязательные составы')}
      <p>Пустой список разрешённых составов не ограничивает выбор.</p>
     </details>
     <details><summary>Условия и шины</summary>
      ${select('weather','Покрытие',{dry:'Сухо',damp:'Сыро',wet:'Мокро',heavy:'Много воды'})}
      <div class="pairs">${select('front','Передняя ось',codes)+select('rear','Задняя ось',codes)+field('multiplier','Расход ×',1)+field('wear','Износ ×',1)}</div>
      <p>Множитель расхода применяется только к ручной оценке. На время круга износ влияет только при наличии модели.</p>
     </details>
     <button id="strategyApply" type="button">Применить и рассчитать</button>
    </div>`;
    document.getElementById('racePage').prepend(root);
    const q=k=>root.querySelector('#strategy'+k),fields=[...root.querySelectorAll('[name]')];
    const controls=Object.fromEntries(fields.map(el=>[el.name,el]));
    const snapshot=()=>Object.fromEntries(fields.map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));
    const notice=t=>{q('Notice').textContent=t};
    let config=null,result=null,selected=null,templates=[];
    const store='hc80.strategy.templates.v1';
    try{const data=JSON.parse(localStorage.getItem(store));if(Array.isArray(data))templates=data}catch{}
    const key=row=>[row.event,row.track,row.car].map(x=>String(x||'').trim()).join(' · ');
    function list(){
      const menu=q('Templates');
      menu.innerHTML=templates.map((row,i)=>'<option value="'+i+'">'+escape(key(row))+'</option>').join('');
      menu.disabled=q('Load').disabled=!templates.length;
    }
    function visibility(){
      q('Body').hidden=!q('Enabled').checked;
      q('Clock').hidden=controls.mode.value!=='time';
      q('Distance').hidden=!q('Clock').hidden;
      controls.capacity.disabled=controls.unit.value==='%';
      controls.flow.disabled=controls.refuel_guide.disabled=!controls.refuel.checked;
    }
    const popup=document.createElement('div');
    popup.innerHTML=cardStyle+'<div class="plans"></div>'+planHelp+'<button type="button">Настроить стратегию</button><div data-economy></div>';
    const extra=popup.querySelector('.plans');
    popup.querySelector('button').onclick=()=>{
      raceView.q('fuelDetail').close();openPanel();root.scrollIntoView({block:'start'});
    };
    raceView.q('fuelDetail').appendChild(popup);
    function update(next,note=''){
      result=next;
      if(next?.chosen&&selected)selected=next.chosen;
      const html=config?output(next,note,selected):'';
      extra.innerHTML=q('Output').innerHTML=html;
    }
    function reset(){
      config=selected=null;update(null);visibility();
      api.onchange?.();
    }
    function deactivate(){q('Enabled').checked=false;reset();notice('Подтвердите параметры нового заезда')}
    function serviced(lap){
      if(selected?.stops[0]?.lap===lap)selected={...selected,stops:selected.stops.slice(1)};
    }
    function pending(){
      if(!result)return update(null,'Пересчёт…');
      // Keep the buttons available during A → B → C, but retire the old call.
      const html=output({...result,action:null},'Пересчёт…',selected);
      extra.innerHTML=q('Output').innerHTML=html;
    }
    const api={config:()=>config,selected:()=>selected,update,deactivate,serviced,pending};
    api.selectPlan=(index,live)=>{
      // A repeated voice command must not toggle the selected plan back to auto.
      const plan=result?.plans?.[index];
      if(!config||!plan||!Number.isInteger(index)||index<0||index>2||
         live?.validity!=='valid'||result.sid!==live.sid||result.lap!==live.lap||
         result.revision!==live.revision||plan!==live.plans?.[index])return false;
      if(selected!==plan){selected=plan;api.onchange?.()}
      return true;
    };
    q('Enabled').onchange=reset;
    api.economyPanels=[q('Economy'),popup.querySelector('[data-economy]')];
    q('Output').onclick=extra.onclick=e=>{
      const plan=result?.plans?.[e.target.dataset.plan];
      if(!plan)return;
      selected=selected===plan?null:plan;
      api.onchange?.();
    };
    controls.mode.onchange=controls.refuel.onchange=visibility;
    controls.unit.onchange=()=>{
      const pct=controls.unit.value==='%';
      controls.capacity.value=pct?100:'';
      controls.fuel.value=controls.reserve.value=controls.rate.value='';
      visibility();
    };
    root.oninput=()=>notice('Изменения вступят в силу после применения.');
    function validate(){
      try{return parse(snapshot())}catch(e){
        const el=controls[e.field];
        if(el){
          const group=el.closest('details');if(group)group.open=true;
          el.focus();
        }
        notice((el?el.parentElement.firstChild.textContent+' · ':'')+e.message);q('Notice').scrollIntoView({block:'nearest'});
        return null;
      }
    }
    q('Apply').onclick=()=>{
      const next=validate();if(!next)return;
      config=next;selected=null;notice('Параметры подтверждены вручную.');
      update(null,'Расчёт…');api.onchange?.();q('Output').scrollIntoView({block:'start'});
    };
    q('Save').onclick=()=>{
      const raw=snapshot();
      if(![raw.event,raw.track,raw.car].every(v=>v.trim()))return notice('Укажите событие, трассу и машину');
      if(!validate())return;
      const next=[raw,...templates.filter(t=>key(t)!==key(raw))];
      try{localStorage.setItem(store,JSON.stringify(next));templates=next;list();notice('Шаблон сохранён на телефоне')}
      catch{notice('Не удалось сохранить шаблон на телефоне')}
    };
    q('Load').onclick=()=>{
      const row=templates[q('Templates').value];if(!row)return;
      for(const el of fields){
        if(el.type==='checkbox')el.checked=row[el.name]===true;
        else el.value=row[el.name]??'';
      }
      reset();notice('Загружен шаблон. Проверьте правила и нажмите «Применить и рассчитать».');
    };
    list();visibility();
    return api;
  }
  return {create};
})();

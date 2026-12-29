'use strict';
(()=>{
 const text=(ru,uk)=>document.documentElement.lang==='uk'?uk:document.documentElement.lang==='en'?HomecatLocale.translate(ru):ru;
 const seconds=ms=>document.documentElement.lang==='en'?(ms/1000).toFixed(3)+' s':(ms/1000).toFixed(3).replace('.',',')+' с';
 const api='/api/v1/exercise';
 const panels=new Set();
 function node(parent,tag,value){
  const el=document.createElement(tag);
  if(value)el.textContent=value;
  parent.append(el);
  return el;
 }
 function button(view,label,action){
  const el=node(view.box,'button',label);
  el.type='button';
  el.dataset.exercise=action;
  el.onclick=()=>{
   if(action==='history')return document.getElementById('panelHistory').click();
   if(action==='restart'&&!confirm(text('Сбросить прогресс для этой машины и трассы и начать план заново?',
    'Скинути прогрес для цієї машини й траси та почати план заново?')))return;
   request(view,action);
  };
 }
 function hint(box,waiting){
  const message={
   track:text('Жду эту машину и трассу.','Чекаю на цю машину й трасу.'),
   conditions:text('Жду сопоставимых условий заезда.','Чекаю на порівнянні умови заїзду.'),
   reference:text('Жду подходящий эталон.','Чекаю на відповідний еталон.'),
   coach:text('Включи тренера для голосовых подсказок.','Увімкни тренера для голосових підказок.')
  };
  node(box,'p',message[waiting]||text('Для голосовых подсказок включи тренера.','Для голосових підказок увімкни тренера.'));
 }
 function render(view){
  const {box,plan,session,goals,error}=view;
  box.replaceChildren();
  box.hidden=!!session&&!goals&&!plan&&!error;
  if(box.hidden)return;
  if(!plan){
   if(!session){
    node(box,'h3',text('Тренировка по плану','Тренування за планом'));
    node(box,'p',text('Включи тренера. В истории выбери завершённый заезд с целями и запусти план.',
     'Увімкни тренера. В історії вибери завершений заїзд із цілями й запусти план.'));
    button(view,text('Открыть историю кругов','Відкрити історію кіл'),'history');
   }else if(goals&&!error){
    hint(box);
    button(view,text('Начать тренировку по плану','Почати тренування за планом'),'start');
   }
  }else{
   const done=plan.status==='done',paused=plan.status==='paused',goal=plan.goals[plan.index];
   const heading=done?text('План выполнен','План виконано'):paused?text('Тренировка на паузе','Тренування на паузі'):
    text('Задание ','Завдання ')+(plan.index+1)+' / '+plan.goals.length;
   node(box,'h3',heading).setAttribute('role','status');
   if(!session){
    const car=plan.carName||text('Авто №','Авто №')+plan.car;
    const track=/^[a-f0-9]{32}$/.test(plan.trackId)?text('Сохранённая трасса','Збережена траса'):plan.trackId;
    node(box,'p',car+' · '+track);
   }
   if(session&&plan.sid!==session.id)node(box,'p',text('План сохранён из другого заезда на этой машине и трассе.',
    'План збережено з іншого заїзду на цій машині й трасі.'));
   if(!done){
    if(plan.waiting==='conditions'){
     const mode=plan.mode==='speed'?text('Скорость','Швидкість'):text('Стабильность','Стабільність');
     const names={dry:text('Сухо','Сухо'),damp:text('Влажно','Волого'),wet:text('Дождь','Дощ'),
      heavy:text('Ливень','Злива'),stick:text('Геймпад','Геймпад'),wheel:text('Руль','Кермо'),gyro:text('Гироскоп','Гіроскоп')};
     node(box,'p',[mode,names[plan.input],names[plan.surface],...(plan.tyres||[])].filter(x=>x&&x!=='unknown').join(' · '));
    }
    node(box,'strong',text('Поворот ','Поворот ')+goal.n+' · '+text('потеря ≤ ','втрата ≤ ')+seconds(goal.target_ms));
    const attempts=goal.attempts||[];
    node(box,'p',text('Чистые проезды','Чисті проїзди')+' · '+attempts.length+' / 3');
    const marks=node(box,'div');marks.className='plan-marks';
    for(let i=0;i<3;i++){
     const mark=node(marks,'span',Number.isFinite(attempts[i])?seconds(attempts[i]):'—');
     if(attempts[i]<=goal.target_ms)mark.className='met';
    }
    if(!paused&&plan.waiting!=='')hint(box,plan.waiting);
    button(view,paused?text('Продолжить тренировку','Продовжити тренування'):text('Поставить на паузу','Призупинити'),
     paused?'resume':'pause');
   }else{
    for(const g of plan.goals)node(box,'p',text('✓ Поворот ','✓ Поворот ')+g.n+' · '+
     (Number.isFinite(g.best_ms)?seconds(g.best_ms):text('цель достигнута','цілі досягнуто')));
   }
   if(goals&&(done||plan.sid!==session.id)){
    button(view,plan.sid!==session.id?text('Использовать цели этого заезда','Використати цілі цього заїзду'):text('Начать заново','Почати заново'),'restart');
   }
  }
  if(error){
   node(box,'p',text('Не удалось обновить план. Проверь связь и повтори.', 'Не вдалося оновити план. Перевір зв’язок і повтори.')).setAttribute('role','alert');
   button(view,text('Обновить план','Оновити план'),'refresh');
  }
 }
 function panel(parent,session,goals){
  const box=document.createElement('section');
  box.className='teamCard exercise-plan';
  box.translate=false;
  const view={box,session,goals,plan:null};
  if(session)parent.append(box);else parent.prepend(box);
  panels.add(view);
  return view;
 }
 function setPlan(view,plan){
  const prior=view.plan;
  if(view.busy||prior?.sid===plan?.sid&&prior?.revision>plan?.revision)return;
  if(prior?.sid===plan?.sid&&prior?.revision===plan?.revision&&prior?.waiting===plan?.waiting)return;
  view.plan=plan;
  view.error=false;
  render(view);
 }
 async function request(view,action){
  if(view.busy)return;
  view.busy=true;
  const {box,session,plan}=view;
  for(const b of box.querySelectorAll('button'))b.disabled=true;
  const get=action==='refresh';
  const sid=(action==='start'||action==='restart'?session.id:plan?.sid||session?.id);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  try{
   const options={credentials:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal};
   if(!get)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sid,action})});
   const response=await fetch(api+(get?'?sid='+encodeURIComponent(sid):''),options);
   if(!response.ok)throw Error('exercise');
   const data=await response.json();
   if(!data.sid&&(!get||Object.keys(data).length))throw Error('missing plan');
   view.plan=data.sid?data:null;
   view.error=false;
   if(!get)for(const other of panels){
    if(other!==view&&(!other.session||other.plan?.sid===sid||other.session.id===sid||
       (other.plan?.car===data.car&&other.plan?.trackId===data.trackId)))setPlan(other,data);
   }
  }catch{view.error=true}
  finally{clearTimeout(timer);view.busy=false;render(view)}
 }
 if(window.homecatRelay){window.trainingPlans={mount(){},live(){}};return}
 const coach=panel(document.getElementById('coachPage'));
 render(coach);
 const timing=node(document.getElementById('coachPage'),'section');
 timing.className='teamCard';
 timing.translate=false;
 coach.box.after(timing);
 const title=node(timing,'h3'),label=node(timing,'label'),caption=node(label,'span');
 const delay=node(label,'select');
 delay.id='holdSeconds';
 delay.disabled=true;
 const options=[0,5,10,15,20,30,45,60];
 for(const value of options)node(delay,'option').value=String(value);
 delay.value='10';
 const help=node(timing,'small'),notice=node(timing,'p');
 notice.setAttribute('role','status');
 let saved=10,saving=false;
 function language(){
  title.textContent=text('Разбор на остановке','Розбір на зупинці');
  caption.textContent=text('Удержание тормоза','Утримання гальма');
  for(const option of delay.options)option.textContent=option.value==='0'?text('Выкл.','Вимк.'):option.value+text(' с',' с');
  help.textContent=text('Остановись вне боксов и держи тормоз без паузы в игре. При движении тренер вернётся к подсказкам.',
   'Зупинися поза боксами й тримай гальмо без паузи у грі. Коли рушиш, тренер повернеться до підказок.');
 }
 language();
 delay.onchange=async()=>{
  const seconds=+delay.value;
  saving=delay.disabled=true;
  notice.textContent=text('Сохраняю…','Зберігаю…');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
  try{
   const response=await fetch('/api/v1/hold-time',{method:'POST',headers:{'Content-Type':'application/json'},
    signal:controller.signal,body:JSON.stringify({seconds})});
   if(!response.ok||(await response.json()).seconds!==seconds)throw Error();
   saved=seconds;
   notice.textContent=text('Сохранено на сервере','Збережено на сервері');
  }catch{
   delay.value=String(saved);
   notice.textContent=text('Не удалось сохранить. Проверь связь.','Не вдалося зберегти. Перевір зв’язок.');
  }finally{clearTimeout(timer);saving=delay.disabled=false}
 };
 document.getElementById('historyDialog').addEventListener('close',()=>{
  for(const view of panels)if(view.session)panels.delete(view);
 });
 new MutationObserver(()=>{language();for(const view of panels)if(!view.busy)render(view)})
  .observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 window.trainingPlans={
  mount(div,session,review){
   if(!session?.ended||!session.id)return;
   for(const view of panels)if(view.session&&!view.box.isConnected)panels.delete(view);
   const view=panel(div,session,!!review?.goals?.length);
   view.box.hidden=true;
   return request(view,'refresh');
  },
  live(plan,seconds){
   if(!saving&&options.includes(seconds)){
    delay.disabled=false;
    if(saved!==seconds){saved=seconds;delay.value=String(saved);notice.textContent=''}
   }
   setPlan(coach,plan||null);
   if(plan&&panels.size>1)for(const view of panels){
    if(view.session&&(view.plan?.sid===plan.sid||view.session.id===plan.sid))setPlan(view,plan);
   }
  }
 };
})();

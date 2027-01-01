'use strict';
function createTelemetry($,txt,api){
 const labels={waiting:'ожидание',ready:'приём',probing:'проверка',lost:'нет сигнала',
   unsupported:'не поддерживается',fallback:'возврат к A'};
 const reasons={unsupported:'формат недоступен',timeout:'время истекло',racing:'уже идёт заезд',lost:'потеря сигнала',
   size:'размер пакета',range:'значение вне диапазона',packet:'ошибка чтения',sequence:'порядок кадров',gap:'пропуск кадров'};
 let latest,active=false,busy=false,socket,paused=true,lastDraw=-Infinity,mode='',lastSeq,seqSession;
 const series={receive:[],api:[],queue:[]};
 const push=(list,n)=>{if(Number.isFinite(n)&&n>=0&&n<3600000){list.push(n);if(list.length>600)list.shift()}};
 const summary=list=>{
   if(!list.length)return null;
   const values=[...list].sort((a,b)=>a-b);
   return [50,95,99].map(p=>values[Math.ceil(values.length*p/100)-1]);
 };
 const format=values=>values?.map(v=>v.toFixed(2).replace('.',',')).join(' / ')||'—';
 const size=n=>(n/1048576).toFixed(2).replace('.',',')+' МиБ';
 function audio(e,start,wait){
   const at=performance.now(),timing={api_ms:at-start};
   push(series.api,timing.api_ms);
   if(e.receivedAt!=null||e.cue){
     timing.queue_ms=at-(e.receivedAt??start)+wait*1000;
     push(series.queue,timing.queue_ms);
   }
   return timing;
 }
 function controls(c,d){
   active=c.active;
   if(d.requested!==mode){mode=d.requested;$('formatMode').value=mode}
   txt('formatInfo','Запрошен '+mode+' · принят '+(d.actual||'—')+' · '+(labels[d.status]||'—')+
       (d.status==='probing'?' '+d.streak+'/10':'')+(d.reason?' · '+reasons[d.reason]:''));
   $('applyFormat').disabled=busy||active||['running','pause','stale'].includes(latest?.state);
   $('rawToggle').disabled=busy;
   txt('rawToggle',active?'Остановить':'Начать запись');
   txt('captureInfo',(active?'● Идёт запись':'Запись выключена')+' · '+c.count+' пак. · '+size(c.bytes)+Object.entries(c.formats||{}).map(([k,v])=>' · '+k+' '+v).join('')+
       '\nПереполнение '+c.overflow+(c.error?' · '+c.error:''));
 }
 function frame(m,clock,now){
   if(!m.capture||!m.format){$('telemetry').hidden=true;return}
   $('telemetry').hidden=false;
   latest=m;
   if(m.f&&clock&&Number.isFinite(m.sentMono)&&(m.f.seq!==lastSeq||m.f.sid!==seqSession)){
     lastSeq=m.f.seq;seqSession=m.f.sid;
     push(series.receive,Math.max(0,now-clock.offset-1000*m.sentMono));
   }
   if(now-lastDraw<500&&active===m.capture.active&&mode===m.format.requested)return;
   lastDraw=now;
   controls(m.capture,m.format);
   const l=m.latency||{},s=m.stats||{};
   txt('latencyInfo',[
    (m.hz||0)+' Гц · кадр '+(m.f?.seq??'—')+' · возраст '+(m.age==null?'—':m.age+' мс'),
    'Пропуски '+(s.missing||0)+' · дубли '+(s.duplicates||0)+' · поздние '+(s.late||0)+' · ошибки '+(s.invalid||0),
    'Обработка UDP   '+format(l.process),'До отправки   '+format(l.send),
    'До приёма телефоном¹   '+format(summary(series.receive)),
    'В очереди сервера   '+format(l.voice),'В очереди телефона²   '+format(summary(series.queue)),
    'До старта API   '+format(summary(series.api)),
    '¹ От отправки. '+(clock?'Оценка ±'+(clock.rtt/2).toFixed(1)+' мс (½ RTT).':'Нет синхронизации.'),
    '² До планового начала, включая ожидание команды.'
   ].join('\n'));
 }
 const notice=t=>txt('rawNotice',t);
 function button(label,action){
   const el=document.createElement('button');el.textContent=label;el.onclick=action;return el;
 }
 async function request(action,params={}){
   if(busy)return;
   busy=true;notice('');
   try{
     const r=await fetch(api+'captures',action?{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({action,...params})}:{cache:'no-store'});
     if(!r.ok){notice(r.status===409?'Завершите запись или заезд перед сменой формата.':'Не удалось выполнить команду. Проверьте соединение и версию игры.');return}
     const result=await r.json();
     busy=false;controls(result.capture,result.format);
     const files=$('rawFiles');files.replaceChildren();
     if(!result.files.length)notice('Нет завершённых записей');
     for(const file of result.files){
       const row=document.createElement('div'),name=document.createElement('small');
       name.textContent=new Date(file.created*1000).toLocaleString(document.documentElement?.lang==='en'?'en-GB':document.documentElement?.lang==='uk'?'uk-UA':'ru-RU')+' · '+file.mode+' · '+size(file.bytes);
       const actions=document.createElement('div');actions.className='teleRow';
       const remove=button('Удалить',()=>{
         actions.replaceChildren(button('Да, удалить',()=>{close();request('delete',{id:file.id})}),button('Отмена',()=>request()));
       });
       actions.append(button('Повтор',()=>open(file.id)),remove);
       row.append(name,actions);files.append(row);
     }
   }catch{notice('Нет связи с минисервером')}
   finally{busy=false;$('rawToggle').disabled=false}
 }
 function close(){
   if(socket){socket.onclose=socket.onmessage=null;socket.close();socket=null}
   $('rawPlayer').hidden=true;
 }
 function open(id){
   close();notice('');$('rawPlayer').hidden=false;
   txt('rawFrame','Открываю запись…');txt('rawEvent','');
   $('rawPlayer').scrollIntoView({block:'nearest'});
   socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+api+'replay/'+id+'/live');
   socket.onclose=()=>{notice('Повтор закрыт или недоступен');$('rawPlayer').hidden=true};
   socket.onmessage=msg=>{
     const p=JSON.parse(msg.data);
     if(p.error)notice(p.error);
     if(!p.stats)return;
     paused=p.paused;txt('rawPlay',p.ended?'Конец':paused?'Старт':'Пауза');
     $('rawSpeed').value=p.speed===.5?'.5':String(p.speed);
     $('rawPlay').disabled=$('rawStep').disabled=p.ended;
     const stale=['stale','offline'].includes(p.state);
     const f=stale?{}:p.f||{};
     txt('rawFrame',p.offset.toFixed(2)+' с · кадр '+(f.seq??'—')+' · круг '+(f.lap??'—')+
       '\n'+(f.speed==null?'—':Math.round(f.speed))+' км/ч · газ '+(f.gas??'—')+'% · тормоз '+(f.brake??'—')+
       '%\nПропуски '+(p.stats.missing||0)+' · ошибки '+(p.stats.invalid||0)+(stale?' · Потеря связи':p.state==='pause'?' · Пауза в игре':''));
     txt('rawEvent',!stale&&p.event?.text?'Последнее событие · '+p.event.text:'');
   };
 }
 const send=(action,value)=>{if(socket?.readyState===1){notice('');socket.send(JSON.stringify({action,value}))}};
 $('rawPlay').onclick=()=>send(paused?'play':'pause');
 $('rawStep').onclick=()=>send('step');
 $('rawSpeed').onchange=e=>send('speed',+e.target.value);
 $('rawSeek').onclick=()=>send('seek',+$('rawLap').value);
 $('rawClose').onclick=close;
 $('applyFormat').onclick=()=>request('format',{mode:$('formatMode').value});
 $('rawToggle').onclick=()=>request(active?'stop':'start',{game:$('gameBuild').value.trim().replace(',','.')||null});
 $('rawList').onclick=()=>request();
 function snapshot(){
   return {receive:summary(series.receive),queue:summary(series.queue),api:summary(series.api)};
 }
 return {frame,audio,close,summary:snapshot};
}

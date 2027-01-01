'use strict';
const $=id=>document.getElementById(id),txt=(id,v)=>HomecatLocale.write($(id),v);
const api='/api/v1/',get=async path=>{const r=await fetch(api+path,{cache:'no-store'});if(!r.ok)throw Error(r.status);return r.json()};
const fmt=ms=>ms>0?Math.floor(ms/60000)+':'+(ms%60000/1000).toFixed(3).padStart(6,'0'):'—';
let ws,retry=1,timer,last=0,state,generation,enabled=false,ctx,node,volume,epoch=0,testing=false,priority=0,seen='',path=[],lid;
const prefs={
 getItem(key){try{return localStorage.getItem(key)}catch{return null}},
 setItem(key,value){try{localStorage.setItem(key,value);return true}catch{return false}}
};
let cockpit,recordMix;
const telemetry=createTelemetry($,txt,api);
const selector=$('engineerVoice');
const rolePrefs=Object.fromEntries(['coachVoice','spotterVoice','engineerRole','spotterRole'].map(k=>[k,prefs.getItem(k)]));
let voiceCatalog={},coachPack='',lastRoles='';
function voiceRole(e){
 if(e?.kind==='grid'||e?.kind==='position')return 'spotter';
 if(e?.cue||e?.pulse||e?.kind==='coach_tip'||['coach','corner'].includes(e?.logKind))return 'coach';
 if(['test','system'].includes(e?.logKind))return 'system';
 return 'engineer';
}
function desiredVoice(role){
 const id=rolePrefs[role+'Voice'];
 return id&&Object.hasOwn(voiceCatalog,id)?id:selector.value;
}
const roleVoice=role=>role==='coach'&&coachPack?coachPack:desiredVoice(role);
const voiceQuery=(role='engineer')=>'?voice='+encodeURIComponent(roleVoice(role));
const voiceLabel=e=>(voiceCatalog[roleVoice(voiceRole(e))]||selector.selectedOptions[0].textContent).toUpperCase();
function roleAllowed(e){
 const role=voiceRole(e);
 return role==='coach'?!!trainer:rolePrefs[role+'Role']!=='off';
}
function syncRoles(force=false){
 const packet='roles:'+JSON.stringify(Object.fromEntries(['coach','spotter','engineer'].map(role=>
   [role,!window.discordRemote?.active()&&(role==='coach'?trainer||loading:rolePrefs[role+'Role']!=='off')?roleVoice(role):null])));
 if(force||packet!==lastRoles)send(packet);
 lastRoles=packet;
}
function clearRole(role){
 if(current&&voiceRole(current)===role)cancel(true,'change');
 for(const [k,r] of raceUpdates)if(voiceRole(r.event)===role)raceUpdates.delete(k);
 for(let i=adviceQueue.length-1;i>=0;i--)if(voiceRole(adviceQueue[i])===role)adviceQueue.splice(i,1);
 if(role==='engineer'){lapReport=null;alerts.length=0}
}
function refreshCoachVoice(){
 if(coachPack===desiredVoice('coach'))return;
 const restart=trainer||loading;
 if(restart&&state==='running'&&radioFrame?.speed>5)return;
 if(restart)disableCoach();
 coachPack='';clips={};duration={};
 if(restart)startCoach();
}
window.homecatRoleChange=(id,value)=>{
 if(id==='coachRole'){
  if((value==='on')!==!!(trainer||loading))return startCoach();
  return;
 }
 if(!Object.hasOwn(rolePrefs,id))return;
 rolePrefs[id]=value;prefs.setItem(id,value);
 if(id==='coachVoice')refreshCoachVoice();
 else clearRole(id.startsWith('spotter')?'spotter':'engineer');
 syncRoles();
};
function configureVoices(names,pairs={},ukVoices=Object.values(pairs),enVoices=[]){
 voiceCatalog=names;
 const saved=prefs.getItem('engineerVoice');
 const language=$('speechLanguage');
 const pair=Object.entries(pairs).filter(([ru,uk])=>names[ru]&&names[uk]);
 const lang=id=>enVoices.includes(id)?'en':ukVoices.includes(id)?'uk':'ru';
 const available=code=>Object.entries(names).filter(([id])=>lang(id)===code);
 const recent={};
 window.discordRemote?.voiceNames(names,ukVoices,enVoices);
 function populate(code,selected){
  selector.replaceChildren(...available(code).map(([key,name])=>new Option(name,key)));
  for(const option of selector.options){
   option.dataset.voiceName=names[option.value];
   if(document.documentElement.lang==='en')option.textContent=HomecatLocale.translate(names[option.value]);
  }
  if([...selector.options].some(o=>o.value===selected))selector.value=selected;
 }
 for(const option of language.options)option.hidden=option.disabled=!available(option.value).length;
 language.parentElement.hidden=[...language.options].filter(o=>!o.disabled).length<2;
 language.value=Object.hasOwn(names,saved)?lang(saved):lang(Object.keys(names)[0]);
 populate(language.value,saved);
 window.homecatRoleNames?.(names,ukVoices,enVoices);
 window.homecatShowEngineerVoice=id=>{
  if(!Object.hasOwn(names,id))return;
  language.value=lang(id);populate(language.value,id);
 };
 language.onchange=()=>{
  const code=language.value;
  if(!available(code).length)return;
  recent[lang(selector.value)]=selector.value;
  const current=pair.find(p=>p.includes(selector.value));
  populate(code,code==='en'?recent.en:current?.[code==='uk'?1:0]||recent[code]);selector.onchange();
 };
 $('directTest').href=api+'audio/test'+voiceQuery();
 txt('speaker','ИНЖЕНЕР　/　'+voiceLabel());
}
selector.onchange=()=>{
 if(window.discordRemote?.active())return window.discordRemote.selectVoice(selector.value);
 clearRole('engineer');
 if(!rolePrefs.spotterVoice||rolePrefs.spotterVoice==='inherit')clearRole('spotter');
 const saved=prefs.setItem('engineerVoice',selector.value);
 send('voice:'+selector.value);
 $('directTest').href=api+'audio/test'+voiceQuery();
 txt('speaker','ИНЖЕНЕР　/　'+voiceLabel());
 txt('voiceHelp',saved?'Выбор сохранён на этом устройстве.':'Применено до закрытия страницы.');
 refreshCoachVoice();syncRoles();
};
$('listenVoice').onclick=check;
const send=x=>{if(ws?.readyState===1)ws.send(x)};
for(const key of ['volume','rate','important']){
 const e=$(key),saved=prefs.getItem(key);
 if(saved!=null){if(key==='important')e.checked=saved==='true';else e.value=saved}
 e.oninput=()=>{prefs.setItem(key,key==='important'?e.checked:e.value);if(volume)volume.gain.value=+$('volume').value;showLevels()}
}
function showLevels(){
 txt('volumeLabel',Math.round(100*$('volume').value)+'%');
 txt('rateLabel',Number($('rate').value).toFixed(2).replace('.',document.documentElement.lang==='en'?'.':',')+'×');
}
showLevels();
const phases={queued:'В очереди',start:'Запуск',end:'Завершено',skip:'Пропуск',cancel:'Прервано',error:'Ошибка',resume:'Возобновление',ready:'Готово',off:'Выключено'};
const reasons={lift:'адаптация · сброс газа',stale:'задержка данных',late:'поздно',busy:'занят канал',off:'звук выключен',hidden:'в фоне',history:'история',important:'фильтр',duplicate:'повтор',quiet:'зона поворота',expired:'срок истёк',superseded:'другая команда',pause:'пауза',disconnect:'нет связи',device:'аудиоустройство',suspended:'звук приостановлен',blocked:'нужно касание',network:'сеть',decode:'формат звука',missing:'нет записи',timeout:'тайм-аут',car:'другая машина',finish:'финиш',profile:'нет профиля',loading:'загрузка',brake:'тормоз уже нажат',slip:'проскальзывание колёс',gas:'газ уже нажат',speed:'превышение скорости',short:'короткий интервал',sync:'синхронизация',locked:'на трассе',reverse:'обратное движение',lost:'поиск позиции',start:'включение',change:'смена голоса',muted:'нулевая громкость',session:'смена заезда',retry:'повтор'};
let current=null,serial=0;
const recent=[],outbox=[],sentLog=[];
let logTimer;
function flushLog(){
 clearTimeout(logTimer);
 const now=performance.now();
 while(sentLog.length&&now-sentLog[0]>1100)sentLog.shift();
 while(ws?.readyState===1&&outbox.length){
  if(sentLog.length>=16){logTimer=setTimeout(flushLog,200);return}
  ws.send(outbox.shift());sentLog.push(now);
 }
}
function logVoice(e,phase,reason,extra={}){
 const c=e.cue;
 const kind=e.logKind||(e.kind==="grid"?"position":e.kind==="coach_tip"?"coach":null)||(e.kind==='position'||e.kind==='fuel'||e.kind==='pit_stop'||e.kind==='pit_entry'||e.kind==='tyre_life'?e.kind:c?'coach':e.kind==='lap_result'?'lap':'engineer');
 const row={type:'voice-log',id:e.logId||e.id,kind,phase,reason,lap:c?.lap??e.lap,zone:c?.zone,key:c?.key,seq:e.seq,...extra};
 if(e.meta?.revision!=null){
  row.revision=e.meta.revision;
  row.plan_id=e.meta.plan_id;
  if((phase==='skip'||phase==='cancel')&&e.audioStart==null&&['stale','change','superseded','late'].includes(reason))e.meta.release();
 }
 if(e.parts){
  const {zone,timeMs,deltaMs,tip}=e.meta;
  Object.assign(row,{zone,parts:e.parts});
  if(e.parts&1)row.turn_ms=timeMs;
  if(e.parts&2)row.delta_ms=deltaMs;
  if(e.parts&4)row.tip=tip;
 }
 if(c)Object.assign(row,{age_ms:Math.round((e.age||0)*1000),lead_ms:Math.round(c.lead*1000),target_ms:Math.round(c.target*1000)});
 globalThis.RaceDirector?.log(row,performance.now());
 cockpit?.record(row);
 outbox.push(JSON.stringify(row));
 if(outbox.length>60)outbox.shift();
 flushLog();
 const line=document.createElement('li');
 const detail=(row.lap?' · К'+row.lap:'')+(c?' · П'+c.zone+' · '+row.lead_ms+' мс':'')+
  (extra.elapsed_ms!=null?' · '+extra.elapsed_ms+' мс':'');
 line.textContent=new Date().toTimeString().slice(0,8)+' · '+phases[phase]+' · '+e.text+detail+(reason?' · '+(reasons[reason]||reason):'');
 $('voiceLog').prepend(line);
 recent.push(line);
 if(recent.length>80)recent.shift().remove();
}
function systemLog(phase,reason,label='Голос'){
 logVoice({id:'system-'+Date.now()+'-'+(++serial),logKind:'system',text:label},phase,reason);
}
function bounded(promise,ms){
 let timeout;
 return Promise.race([promise,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('timeout')),ms)})]).finally(()=>clearTimeout(timeout));
}
async function audioBuffer(url,ms){
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),ms);
 try{
  const r=await fetch(url,{signal:abort.signal});
  if(!r.ok)throw Error('missing');
  return await bounded(ctx.decodeAudioData(await r.arrayBuffer()),ms);
 }finally{clearTimeout(timer)}
}
let recovering=false,blocked=false,wake=null,retryCoach=false;
async function keepAwake(){
 if(!enabled||document.hidden||window.mobileInBackground||!navigator.wakeLock||wake&&!wake.released)return;
 try{
  const lock=await navigator.wakeLock.request('screen');
  if(!enabled||document.hidden)await lock.release();else wake=lock;
 }catch{}
}
let voiceFilter=null,roleBus;
function roleMix(e){
 const role=e?.previewRole||voiceRole(e);
 const level=e?.previewRole?$(role+'Level')?.value:prefs.getItem(role+'Level');
 const radio=e?.previewRole?$(role+'Radio')?.checked:prefs.getItem(role+'Radio')!=='off';
 return {level:/^(?:100|[1-9]?\d)$/.test(level)?Number(level)/100:1,
         radio:radioEffect.checked&&radio!==false};
}
function mixMessage(text){
 if($('mixStatus'))$('mixStatus').textContent=HomecatLocale.translate(text);
}
function previewUnsafe(){
 return state==='running'&&radioFrame?.speed>5&&!radioFrame?.finished;
}
window.previewRole=async role=>{
 if(!['engineer','coach','spotter'].includes(role)||window.homecatRelay)return;
 if(previewUnsafe()||priority&&!testing||trainer?.quiet&&state==='running'){
  mixMessage('Прослушивание доступно на паузе или до старта.');return;
 }
 const selected=$(role+'Voice')?.value;
 const voice=Object.hasOwn(voiceCatalog,selected)?selected:selector.value;
 const e={id:({coach:'cue-brake',engineer:'test',spotter:'cue-spotcheck'})[role],
   previewRole:role,previewVoice:voice,text:voiceCatalog[voice],priority:9};
 if(!roleMix(e).level||!+$('volume').value){mixMessage('Увеличьте громкость.');return}
 mixMessage('Проверка на телефоне');
 await speak(e,true);
};
const radioEffect=$('radioEffect');
radioEffect.checked=prefs.getItem('hc80.radioEffect')!=='off';
const radioBeep=$('radioBeep');
radioBeep.checked=prefs.getItem('hc80.radioBeep')!=='off';
radioBeep.disabled=!radioEffect.checked;
radioBeep.onchange=()=>prefs.setItem('hc80.radioBeep',radioBeep.checked?'on':'off');
radioEffect.onchange=()=>{
 radioBeep.disabled=!radioEffect.checked;
 prefs.setItem('hc80.radioEffect',radioEffect.checked?'on':'off');
 voiceFilter?.set(roleMix(current).radio);
};
const backgroundVoice=$('backgroundVoice');
backgroundVoice.checked=prefs.getItem('hc80.backgroundVoice')!=='off';
let sleeping=false;
function audioHidden(){
 return sleeping||document.hidden&&!(enabled&&backgroundVoice.checked);
}
function radioStatus(state){
 txt('radioStatus',!backgroundVoice.checked?'Фоновый звук отключён.':
   state==='ready'?'Фоновый звук включён. Можно заблокировать экран.':
   state==='error'?'Фоновый звук недоступен. Оставьте экран включённым.':
   state==='paused'?'Звук на паузе. Нажмите «Вернуть звук».':'Включите голос перед блокировкой телефона.');
}
const radio=createRaceRadio({
 status:radioStatus,
 pause(){cancel(false,'suspended');audioStatus(true);radioStatus('paused')},
 resume(){if(enabled)recover(true)}
});
backgroundVoice.onchange=()=>{
 prefs.setItem('hc80.backgroundVoice',backgroundVoice.checked?'on':'off');
 if(!backgroundVoice.checked)radio.stop();
 radioStatus('off');
 if(enabled)recover(true);
};
radioStatus('off');
function audioStatus(value){
 if(blocked===value)return;
 blocked=value;
 syncRaceVoice();
 syncCoach();
 if(value)txt('line','Нажмите «Вернуть звук»');
}
async function resumeAudio(gesture=false){
 if(radio.paused&&!gesture)throw Error('blocked');
 if(!ctx||ctx.state==='closed'){
  radioFreeAt=0;lastSpeechEnd=-Infinity;
  ctx=new (window.AudioContext||window.webkitAudioContext)((window.homecatRelay||window.apexAndroid)?{sampleRate:48000,latencyHint:'interactive'}:undefined);
  volume=ctx.createGain();volume.gain.value=+$('volume').value;volume.connect(ctx.destination);
  if((window.homecatRelay||window.apexAndroid)&&window.createRaceRecorder)recordMix=createRaceRecorder(ctx,volume);
  roleBus=ctx.createGain();roleBus.connect(volume);
  try{voiceFilter=createRadioEffect(ctx,roleBus,radioEffect.checked)}
  catch{voiceFilter=null;radioEffect.checked=false;radioEffect.disabled=radioBeep.disabled=true}
  ctx.onstatechange=()=>{
   if(!enabled||audioHidden()||radio.paused)return;
   if(ctx.state==='running'){audioStatus(false);if(retryCoach&&!loading&&!trainer)startCoach();return}
   cancel(true,'suspended');
   recover();
  };
 }
 if(enabled&&backgroundVoice.checked)radio.start(ctx,volume,gesture);
 if(ctx.state!=='running')await bounded(ctx.resume(),1500);
 if(ctx.state!=='running'||radio.paused)throw Error('blocked');
 audioStatus(false);
}
async function recover(gesture=false){
 if(!enabled||audioHidden()||radio.paused&&!gesture||recovering&&!gesture)return;
 recovering=true;
 try{
  await resumeAudio(gesture);
  if(enabled&&!audioHidden()){
   keepAwake();systemLog('resume','device');
   if(retryCoach&&!trainer&&!loading)startCoach();
  }
 }catch{
  if(enabled&&!audioHidden()){audioStatus(true);systemLog('error','blocked')}
 }finally{recovering=false}
}
let lapReport=null,completedReport=null;
const raceUpdates=new Map();
let fuelVersion=null,tyreRevision=null;
function outdated(e){
 if(e?.kind==='tyre_life'&&e.tyreRevision!=null)return e.tyreRevision!==tyreRevision;
 return e?.kind==='fuel'&&(strategyLive.active()||('planVersion' in e&&e.planVersion!==fuelVersion))||e?.logKind==='strategy'&&!e.valid();
}
function serviceMessage(e){
 return e.meta?.finishFuel||e.serviceNotice||['fuel','pit_stop','tyre_life'].includes(e.kind)||
   e.kind==='straight'&&e.percent!=null||e.kind==='pit_entry'&&!!e.load||
   ['heat','strategy'].includes(e.logKind);
}
// Count only an audible start. A queued, stale or preempted download costs no slot.
let fuelSession=null;
const fuelLaps=new Set();
function fuelSummary(e){
 return e.kind==='fuel'||e.kind==='straight'&&e.percent!=null||e.fuelRange===true;
}
function fuelHeard(e){
 return e.sid===fuelSession&&fuelLaps.has(e.lap);
}
function markFuel(e){
 if(!fuelSummary(e)||!e.sid||!(e.lap>0))return;
 if(e.sid!==fuelSession){fuelSession=e.sid;fuelLaps.clear()}
 fuelLaps.add(e.lap);
}
function muteService(){
 for(const [kind,{event}] of raceUpdates)if(serviceMessage(event))raceUpdates.delete(kind);
 for(let i=adviceQueue.length-1;i>=0;i--)if(serviceMessage(adviceQueue[i]))adviceQueue.splice(i,1);
 for(let i=alerts.length-1;i>=0;i--)if(alerts[i].serviceNotice)alerts.splice(i,1);
 if(current&&serviceMessage(current))cancel(true,'important');
}
function queueUpdate(event){
 if(!roleAllowed(event))return;
 if(event.kind==='position'&&raceUpdates.has('grid')){
  logVoice(raceUpdates.get('grid').event,'skip','superseded');
  raceUpdates.delete('grid');
 }
 if(!cockpit.serviceVoice()&&serviceMessage(event))return;
 if(event.kind==='pit_entry'&&!event.load&&refuelGuide.handles(event))return;
 const old=raceUpdates.get(event.kind);
 if(old)logVoice(old.event,'skip','superseded');
 const r={event,expires:performance.now()+event.ttl*1000};
 raceUpdates.set(event.kind,r);
 prefetchRadio(r);
 logVoice(event,'queued');
}
// Reserve the approach, entry and exit for the coach. On an unknown track
// rely on the observed straight and cut radio as soon as conditions change.
let radioFrame=null,lastRadio=-Infinity;
const speechGap=.40;
let radioFreeAt=0,lastSpeechEnd=-Infinity;
function betweenCalls(){
 return !!ctx&&ctx.currentTime<radioFreeAt;
}
function fitsRadio(seconds){
 return !betweenCalls()&&(!trainer?.locked||trainer.radioRoom==null||
   seconds+speechGap<=trainer.radioRoom);
}
function clearStraight(f,seconds=2){
 return performance.now()-last<=180&&RadioRoad.open(f,trainer,seconds);
}
let studySince=null;
function studying(f){
 return !!(trainer&&f.lid&&!trainer.locked&&!trainer.anchor&&!trainer.before&&confirmed!==f.lid);
}
function radioUnsafe(f,age){
 if(current.studyLap===f.lid&&f.lid&&studying(f)&&current.sid===f.sid&&age<=180&&
    !f.offTrack&&!f.finished&&!f.pitActive&&!f.pitExit&&!trainer.quiet&&!trainer.reversed&&
    !trainer.wide&&!trainer.exiting&&f.speed>=30)return false;
 if(age>180||current.sid&&current.sid!==f.sid||f.brake>2||f.offTrack||f.pitActive||
    f.finished||trainer?.reversed||trainer?.wide||trainer?.exiting)return true;
 // A momentary loss of the guide should not chop a phrase already admitted
 // on a long straight. Never extend the window for a new call.
 if(trainer&&!trainer.locked&&f.gas>=80&&!f.pitExit){
  current.unlockedAt??=performance.now();
  if(performance.now()-current.unlockedAt<240)return false;
 }else current.unlockedAt=null;
 if(trainer?.quiet)return true;
 // A shift briefly cuts throttle even on a clear stretch. Never extend
 // the forecast through braking or an imminent pedal command.
 if(f.gas>=80)current.liftAt=null;
 else current.liftAt??=performance.now();
 // A gearshift also clears the raw straight flag. Protect only a finish
 // message already playing, while there is room before the next cue.
 if(current.meta?.finishCall&&current.lap===f.lap&&f.speed>=75&&!f.pitExit&&fitsRadio(.4)&&
    (current.liftAt==null||performance.now()-current.liftAt<=600))return false;
 // Permit a brief lift under power; a pedal command can always preempt.
 const protectedTail=trainer?.locked&&current.longRadio&&ctx&&current.audioEnd-ctx.currentTime<=1.4;
 const lift=current.liftAt!=null&&performance.now()-current.liftAt<=(protectedTail?900:170);
 return !clearStraight(lift?{...f,gas:80}:f,0);
}
function prefetchRadio(r){
 if(!r.event.audio)return;
 const event=r.event;
 r.loading=true;
 r.attempts=(r.attempts||0)+1;
 (event.load?event.load():audioBuffer(api+'audio/'+event.id+voiceQuery(voiceRole(event)),4500))
  .then(b=>{r.buffer=b}).catch(()=>{r.retryAt=performance.now()+300}).finally(()=>{r.loading=false});
}
function pausedResult(e){
 return state==='pause'&&e?.kind==='lap_result'&&!e.finished&&radioFrame?.sid===e.sid&&
   radioFrame?.lap===e.lap+1&&radioFrame.last===e.last_ms;
}
function finishAllowed(e){
 if(pausedResult(e))return true;
 return (e?.kind==='lap_result'||e?.paceFinish)&&e.finished&&(!radioFrame?.sid||radioFrame.sid===e.sid)&&
   (radioFrame?.finished||!radioFrame?.sid)&&['running','pause','menu','unconfirmed'].includes(state);
}
function playUpdate(f,onlyPit=false,onlyRank=false){
 for(const kind of ['grid','pit_entry','pit_stop','position','tyre_life','fuel','coach_tip','notice','straight']){
  if(onlyPit&&kind!=='pit_stop'||onlyRank&&kind!=='grid'&&kind!=='position')continue;
  const item=raceUpdates.get(kind);
  if(!item)continue;
  const {event,expires}=item,ttl=(expires-performance.now())/1000;
  // Never announce a rank from a delayed frame. A fresh sample can still
  // confirm it before expiry, so don't discard it solely because of age.
  const spotter=voiceRole(event)==='spotter',age=performance.now()-last;
  const stale=(fuelSummary(event)&&fuelHeard(event))||(kind==='fuel'&&event.priority<3&&f.capacity>0&&event.percent!=null&&Math.abs(event.percent-100*f.fuel/f.capacity)>3)||(kind==='straight'&&(event.percent!=null&&(!(f.capacity>0)||Math.abs(event.percent-100*f.fuel/f.capacity)>1.1)||
     event.speed!=null&&(Math.abs(f.speed-event.speed)>10||event.gear!==f.gear)))||outdated(event)||ttl<=0||!enabled||!roleAllowed(event)||event.voice!==roleVoice(voiceRole(event))||event.sid!==f.sid||
    (kind==='pit_entry'?!f.pitActive:kind==='pit_stop'?f.lap>event.lap+1:event.lap!==f.lap&&!(event.rankOnly&&event.lap+1===f.lap))||f.finished&&!event.finishNotice||(spotter&&age<=180&&!RadioRoad.spotCurrent(event,f,age));
  if(stale||event.load&&(!event.valid()||!item.loading&&!item.buffer)){
   logVoice(event,'skip',ttl<=0?'expired':'session');raceUpdates.delete(kind);continue;
  }
  if(spotter&&age>180)continue;
  if(spotter&&!item.loading&&!item.buffer&&!event.buffer){
   if(!event.audio||item.attempts>=2){
    raceUpdates.delete(kind);logVoice(event,'skip','missing');
   }else if(performance.now()>=item.retryAt){
    prefetchRadio(item);
   }
   continue;
  }
  if(item.loading||blocked||priority||testing||audioHidden()||$('historyDialog').open||state!=='running'||
     performance.now()-last>750||trainer?.quiet&&!event.rankOnly||(kind!=='grid'&&f.brake>15))continue;
  // Concurrent downloads can finish out of order at the timing line.
  // Keep a brief head start for the lap time, then the spotter. Never
  // reserve the channel for a slow connection or delay pedal commands.
  if(event.priority<3&&kind!=='pit_entry'&&kind!=='pit_stop'){
   const ahead=spotter?null:raceUpdates.get('position');
   if(lapReport?.loading&&performance.now()-lapReport.event.receivedAt<300||
      ahead?.loading&&performance.now()-ahead.event.receivedAt<300)continue;
  }
  const buffer=item.buffer||event.buffer;
  const seconds=buffer?(buffer.duration-(event.resumeAt||0))/(+$('rate').value):2;
  if(event.rankOnly){
   if(!buffer||betweenCalls()||!RadioRoad.rankWindow(event,f,trainer,seconds+speechGap))continue;
  }else if(voiceRole(event)==='spotter'&&(!buffer||!RadioRoad.spotRoom(event,f,trainer,seconds+speechGap)))continue;
  if(!event.resumeAt&&event.priority<3&&kind==='coach_tip'&&
     globalThis.RaceDirector?.quiet())continue;
  if(kind==='coach_tip'&&(!buffer||!trainer?.locked||!clearStraight(f,seconds+speechGap)))continue;
  if(kind==='notice'&&lapReport&&!event.finishNotice)continue;
  if(!event.rankOnly&&(f.pitActive||f.finished?betweenCalls():!fitsRadio(seconds)))continue;
  const longRadio=fuelSummary(event)||(!event.rankOnly&&event.priority<3&&(['tyre_life','straight','pit_stop'].includes(kind)||kind==='position'));
  const studyLap=longRadio&&studying(f)?f.lid:null;
  if(studyLap&&(!buffer||seconds>4||studySince==null||performance.now()-studySince<450))continue;
  if(longRadio&&!clearStraight(f,seconds+speechGap))continue;
  if(kind==='straight'&&!cockpit.frequency()){
   raceUpdates.delete(kind);logVoice(event,'skip','off');continue;
  }
  if(kind==='straight'&&(globalThis.RaceDirector?.quiet()||lapReport||raceUpdates.has('fuel')||!event.resumeAt&&performance.now()-lastRadio<cockpit.frequency()*1000))continue;
  if(kind==='pit_stop'&&trainer&&!trainer.locked)continue;
  raceUpdates.delete(kind);
  speak({...event,ttl,queued:true,expires,longRadio,studyLap,buffer});return;
 }
}
function braking(cue){return cue?.key==='brake'||cue?.key==='soft'}
// Resume at the nearest word break instead of in the middle of a vowel.
// Bound both the scan cost and the amount of speech that can repeat.
function speechBreak(buffer,offset){
 if(!buffer?.getChannelData||offset<.08)return offset;
 const pcm=buffer.getChannelData(0),hz=buffer.sampleRate;
 const end=Math.min(pcm.length,Math.floor(offset*hz));
 const limit=Math.max(0,end-Math.floor(.45*hz));
 let quiet=0;
 for(let i=end-1;i>=limit;i-=4){
  quiet=Math.abs(pcm[i])<.009?quiet+4:0;
  if(quiet>=hz*.035)return (i+quiet/2)/hz;
 }
 return offset;
}
function cancel(keepReport=false,reason='superseded'){
 // A delayed frame invalidates future cues. A syllable already playing is still valid.
 if(keepReport&&guideSound&&node&&current&&ctx.currentTime>=current.audioStart&&
    (reason==='lost'||reason==='stale')&&state==='running'&&
    (braking(current.cue)||performance.now()-last<750))return;
 if(keepReport&&reason==='superseded'&&current?.expires&&current.kind&&voiceRole(current)!=='spotter'&&
    current.expires>performance.now()&&!raceUpdates.has(current.kind)){
   const resumeAt=node?(current.resumeAt||0)+Math.max(0,ctx.currentTime-current.audioStart)*node.playbackRate.value:0;
   if(!node||resumeAt<node.buffer.duration-.04){
     const event={...current,resumeAt:speechBreak(node?.buffer,resumeAt),buffer:node?.buffer};
     raceUpdates.set(event.kind,{event,expires:current.expires});
   }
 }
 if(current)window.mobileFlush?.();
 voiceFilter?.clear();
 if(current){
  if(current.cue)raceView.cancelVisual(current.cue);
  logVoice(current,'cancel',reason,{elapsed_ms:Math.round(performance.now()-current.began)});
  current=null;
 }
 if(!keepReport){
  for(const item of raceUpdates.values())logVoice(item.event,'skip',reason);
  raceUpdates.clear();
  if(lapReport&&!lapReport.playing)logVoice(lapReport.event,'skip',reason);
  lapReport=null;
 }else if(lapReport?.playing){
  const r=lapReport;
  if(node)r.offset=speechBreak(node.buffer,r.offset+Math.max(0,ctx.currentTime-r.start)*node.playbackRate.value);
  r.playing=false;
 }
 raceView.clear();
 if(guideSound){send('coach-cancelled');if(trainer?.driver)trainer.driver.pending=null}
 guideSound=false;epoch++;testing=false;priority=0;
 if(node){node.onended=null;node.stop();node=null}
}
async function speak(e,test=false){
 if(window.discordRemote?.active()&&!e.previewRole)return;
 if(!test&&!roleMix(e).level){
  if(e.kind==='lap_result')lapReport=null;
  logVoice(e,'skip','muted');return;
 }
 if(!test&&!roleAllowed(e))return;
 if(!test&&((e.priority!==4&&pilotQuestions.quietLap?.())||
    (pilotQuestions.pedalsOnly?.()&&e.priority<3&&e.logKind!=='question'))){
  if(e.kind==='lap_result')lapReport=null;
  logVoice(e,'skip','important');return;
 }
 if(!test&&!cockpit.serviceVoice()&&serviceMessage(e))return;
 if(!test&&fuelSummary(e)&&(fuelHeard(e)||radioFrame?.sid!==e.sid||radioFrame.lap!==e.lap))return;
 const report=e.kind==='lap_result';
 // Priority four describes several pedals. Only an imminent brake can cut another pedal.
 const throttle=['quick','gas','full'].includes(e.cue?.key);
 const tail=throttle ? .07 : .035;
 if(current?.cue&&node&&priority===4&&e.priority===4&&ctx.currentTime<current.audioEnd&&
    current.audioEnd<=e.when+tail&&current.audioEnd-ctx.currentTime<=.09+tail){
   // Let the last syllable finish when the next pedal is scheduled in the future.
   const active=current,session=generation,revision=epoch,lap=trainer?.lid,queuedAt=performance.now();
   await new Promise(resolve=>{
    const source=node;
    const done=()=>{clearTimeout(limit);source.removeEventListener('ended',done);resolve()};
    const limit=setTimeout(done,Math.ceil(1000*(active.audioEnd-ctx.currentTime)));
    source.addEventListener('ended',done,{once:true});
   });
   if(epoch!==revision||(current&&current!==active)||session!==generation||!trainer||!trainer.locked||
      trainer.lid!==lap||performance.now()-last>180||ctx.currentTime-e.when>.08){logVoice(e,'skip','late');return}
   if(throttle){
     if(e.cue.key==='full'&&radioFrame?.tech?.noFull){logVoice(e,'skip','slip');return}
     if(radioFrame?.gas>=(e.cue.key==='full'?95:10)){logVoice(e,'skip','gas');return}
     if(radioFrame?.brake>=(e.cue.key==='full'?10:60)){logVoice(e,'skip','brake');return}
     if(trainer.driver?.enabled&&radioFrame&&trainer.driver.gripBlocked(radioFrame)){logVoice(e,'skip','slip');return}
   }
   e={...e,age:(e.age||0)+(performance.now()-queuedAt)/1000};
 }
 if(current?.cue&&node&&priority===4&&ctx.currentTime<current.audioEnd&&
    (!braking(e.cue)||braking(current.cue))){
   logVoice(e,'skip','busy');return
 }
 if(test)e={...e,logKind:'test',logId:'test-'+Date.now()};
 if(!test){
  const reason=$('historyDialog').open?'history':!enabled?'off':audioHidden()?'hidden':
   state!=='running'&&!finishAllowed(e)?'pause':blocked?'blocked':testing&&e.priority!==4?'busy':
   !report&&e.resumeAt==null&&e.id===seen?'duplicate':$('important').checked&&e.priority<2?'important':
   priority>=e.priority&&e.priority!==4&&!(e.cue&&e.priority===2&&priority<=2&&!current?.cue)?'busy':null;
  if(reason){logVoice(e,'skip',reason);return}
  seen=e.id;
 }
 cancel(true);
 if(report)lapReport.playing=true;
 testing=test;priority=e.priority;
 const token=epoch,start=performance.now();
 current={...e,began:start};
 if(!report&&!e.queued)logVoice(e,'queued');
 txt('line',e.text);
 try{
  if(ctx?.state!=='running')await resumeAudio();
  if(token!==epoch)return;
  if(e.audio===false)throw Error('missing');
  let buffer=report?lapReport.buffer:e.buffer;
  if(!buffer){
   const query=e.previewVoice?'?voice='+encodeURIComponent(e.previewVoice):voiceQuery(voiceRole(e));
   try{buffer=await audioBuffer(api+'audio/'+e.id+query,4500)}
   catch(err){
    if(!report||token!==epoch)throw err;
    logVoice(e,'resume','retry');
    buffer=await audioBuffer(api+'audio/'+e.id+voiceQuery(voiceRole(e)),4500);
   }
  }
  if(token!==epoch)return;
  if(!test&&((e.priority!==4&&pilotQuestions.quietLap?.())||(e.valid&&!e.valid())||(e.logKind==='strategy'&&performance.now()-last>180)||outdated(e)||performance.now()-start>e.ttl*1000||(state!=='running'&&!finishAllowed(e))||
     (e.cue&&(backlog>180||performance.now()-last>180||ctx.currentTime-(e.when??ctx.currentTime)>.08)))){
   cancel(!report,'late');return
  }
  const remaining=(buffer.duration-(report?lapReport.offset:e.resumeAt||0))/(+$('rate').value);
  if(!test&&fuelSummary(e)&&(fuelHeard(e)||radioFrame?.sid!==e.sid||radioFrame.lap!==e.lap||
     !clearStraight(radioFrame,remaining+speechGap)||!fitsRadio(remaining))){
   cancel(true,'superseded');return
  }
  if(e.exercise&&(!fitsRadio(remaining+.5)||!canCallBrief(radioFrame,remaining+.5))||
     e.rankOnly&&(!RadioRoad.spotCurrent(e,radioFrame,performance.now()-last)||betweenCalls()||!RadioRoad.rankWindow(e,radioFrame,trainer,remaining+speechGap))||
     e.lapTimeOnly&&!e.finished&&!pausedResult(e)&&!canCallBrief(radioFrame,remaining)||
     e.longRadio&&!clearStraight(radioFrame,remaining+speechGap)||
     e.queued&&!e.rankOnly&&!radioFrame?.pitActive&&!radioFrame?.finished&&!fitsRadio(remaining)){
   cancel(true,'superseded');return
  }
  node=ctx.createBufferSource();node.buffer=buffer;node.playbackRate.value=+$('rate').value;const speech=!e.pulse&&e.logKind!=='system';
  if(e.previewRole&&previewUnsafe()){cancel(true,'off');return}
  const mix=roleMix(e);
  roleBus.gain.value=mix.level;
  if(speech)voiceFilter?.set(mix.radio,true);
  node.connect(speech&&voiceFilter?voiceFilter.input:roleBus);
  node.onended=()=>{
   if(token!==epoch)return;
   // Web Audio time stops while suspended. Include the radio tail in the gap.
   if(speech)lastSpeechEnd=ctx.currentTime;
   if(e.debrief&&e.debrief===stoppedReview)e.debrief.index++;
   if(speech&&!test)radioFreeAt=ctx.currentTime+speechGap;
   logVoice(e,'end',undefined,{elapsed_ms:Math.round(performance.now()-current.began)});
   if(e.previewRole)mixMessage('Проверка завершена');
   current=null;
   if(report){completedReport=e.id;lapReport=null}
   if(report&&e.finished)window.PaceRadio?.afterFinish(e);
   guideSound=false;node=null;priority=0;testing=false;
   send(e.cue?'coach-played':'played');
   txt('speaker',enabled?'ИНЖЕНЕР　/　НА СВЯЗИ':'ПРОВЕРКА ЗАВЕРШЕНА');
  };
  guideSound=!!e.cue;
  const offset=report?lapReport.offset:e.resumeAt||0;
  // Omit the optional radio opener whenever it would take time from the driving plan.
  const beep=voiceFilter&&mix.radio&&radioBeep.checked&&speech&&!e.cue&&!offset&&
    (test||e.priority<3&&!e.rankOnly&&!e.lapTimeOnly&&e.logKind!=='corner'&&ctx.currentTime-lastSpeechEnd>=8&&
     fitsRadio(remaining+.09)&&(!e.longRadio||clearStraight(radioFrame,remaining+speechGap+.09)));
  const now=ctx.currentTime,wait=beep ? .09 : Math.max(0,(e.when||0)-now);
  current.audioStart=now+wait;
  if(report){lapReport.buffer=buffer;lapReport.start=current.audioStart}
  current.audioEnd=current.audioStart+(buffer.duration-offset)/node.playbackRate.value;
  pilotQuestions.stop();
  node.start(current.audioStart,offset);
  if(!test&&volume.gain.value>0)markFuel(e);
  if(speech&&!e.cue&&e.priority!==4)voiceFilter?.finish(current.audioEnd);
  if(beep)voiceFilter.beep(now);
  if(e.logKind==="question")e.meta?.started();
  if(e.meta?.finishCall){e.meta.started();lastRadio=performance.now()}
  if((e.kind==='straight'||e.meta?.rival||e.meta?.forecast)&&!offset)lastRadio=performance.now();
  const timing=telemetry.audio(e,start,wait);
  current.began=performance.now();
  if(!test&&speech&&volume.gain.value>0)globalThis.RaceDirector?.reserve(e,current.began,(current.audioEnd-now)*1000);
  if(e.cue){
   if(volume.gain.value>0)trainer?.driver?.heard(e.cue,e.mono+e.age+wait+(performance.now()-start)/1000+relayDelay(),radioFrame);
   const c=e.cue,ms=x=>Math.round(x*1000);
   send(['cue',c.key,c.lap,c.zone,e.seq,ms(c.target),ms(c.lead),ms(e.age),ms(wait)].join(':'));
  }
  logVoice(e,offset?'resume':'start',volume.gain.value===0?'muted':undefined,{...timing,wait_ms:Math.round(wait*1000),offset_ms:Math.round(offset*1000)});
  if(!test)raceView.cue(report?'Круг '+e.lap+' · '+fmt(e.last_ms):e.text,wait,e.priority,e.cue);
  txt('speaker','● ГОВОРИТ '+(e.previewVoice?voiceCatalog[e.previewVoice].toUpperCase():voiceLabel(e)));
 }catch(err){
  if(token!==epoch)return;
  const reason=ctx?.state!=='running'?'blocked':err.name==='AbortError'?'timeout':err.name==='EncodingError'?'decode':reasons[err.message]?err.message:'network';
  if(e.previewRole)mixMessage('Ошибка звука');
  logVoice(e,'error',reason);current=null;
  cancel(!report,reason);send('failed');
  txt('speaker','ОШИБКА ЗВУКА · '+reasons[reason]);
  if(reason==='blocked')recover();
 }
}
function check(){
 if(window.discordRemote?.active())return window.discordRemote.test();
 if(current?.cue||trainer?.quiet)return;
 if(window.homecatRelay&&(priority||trainer?.quiet||state==='running'&&radioFrame?.speed>5))return;
 return speak({text:'Связь проверена. Гоночный инженер на связи.',id:'test',priority:9},true)
}
$('check').onclick=check;
$('voice').onclick=()=>enabled&&blocked?recover(true):setVoice(!enabled);
function setVoice(on,preview=true){
 if(on&&window.discordRemote?.active())return window.discordRemote.open();
 enabled=on;
 $('voice').classList.toggle('on',enabled);
 send(enabled?'voice-on':'voice-off');
 if(enabled){
  systemLog('ready','start');
  if(preview&&ctx?.state==='running'&&backgroundVoice.checked)radio.start(ctx,volume,true);
  if(preview)check();
  keepAwake();
 }else{
  pilotQuestions.reset();if(loading)disableCoach();cancel(false,'off');blocked=false;
  radio.stop();
  wake?.release().catch(()=>{});wake=null;
  systemLog('off','off');txt('speaker','ГОЛОС ВЫКЛЮЧЕН');txt('line','Озвучивание остановлено');
 }
 syncRaceVoice();
}
function draw(f){
 if(lid!==f?.lid){lid=f?.lid;path=[];document.querySelector('canvas').getContext('2d').clearRect(0,0,380,190)}
 if(!f?.pos||!lid)return;
 const [x,,z]=f.pos,prev=path.at(-1);
 if(prev&&Math.hypot(x-prev[0],z-prev[1])<4)return;
 path.push([x,z]);if(path.length>5000)path.shift();
 paintTrack();
}
function paintTrack(){
 if(!path.length||window.mobileInBackground||document.hidden||!raceView.host.hidden)return;
 const [x,z]=path.at(-1),g=document.querySelector('canvas').getContext('2d');
 let xs=path.map(p=>p[0]),zs=path.map(p=>p[1]),a=Math.min(...xs),b=Math.min(...zs),w=Math.max(...xs)-a,h=Math.max(...zs)-b,k=Math.min(350/(w||1),160/(h||1));
 const xy=([u,v])=>[190+(u-a-w/2)*k,95+(v-b-h/2)*k];
 g.clearRect(0,0,380,190);g.beginPath();for(const p of path)g.lineTo(...xy(p));
 g.strokeStyle='#8896a3';g.lineWidth=5;g.stroke();g.beginPath();g.arc(...xy([x,z]),8,0,Math.PI*2);g.fillStyle='#c0fc45';g.fill()
}
const labels={running:'Заезд',pause:'Пауза',unconfirmed:'До старта / повтор',menu:'Меню GT7',stale:'Данные устарели',offline:'Нет данных от PS5',waiting:'Ожидание PS5'};
let fastestTransit=Infinity,backlog=0,guideSound=false;
function canCallBrief(f,seconds){
 return performance.now()-last<=180&&!betweenCalls()&&
   RadioRoad.lapWindow(f,trainer,seconds+speechGap);
}
function playLapReport(f){
 const r=lapReport;
 if(!r)return;
 // Once started, allow time for the next straight after a coach interruption.
 const ttl=(r.expires-performance.now())/1000+(r.offset>0?20:0);
 if((r.event.finished?!finishAllowed(r.event):f.sid!==r.event.sid||f.lap!==r.event.lap+1)||
     !enabled||r.event.voice!==selector.value||(!r.playing&&ttl<=0)){
  if(r.playing)cancel(false,"session");else logVoice(r.event,"skip",ttl<=0?"expired":"session");
  lapReport=null;return;
 }
 const parked=pausedResult(r.event);
 // At the finish or on pause there may be no next frame to drain the queue.
 if(betweenCalls()){
  if((parked||r.event.finished)&&!r.wake&&ctx.state==='running'){
   r.wake=setTimeout(()=>{
    r.wake=null;
    if(lapReport===r&&finishAllowed(r.event))playLapReport(radioFrame||{});
   },Math.ceil((radioFreeAt-ctx.currentTime)*1000)+15);
  }
  return;
 }
 if(r.playing||r.loading||blocked||priority||testing||audioHidden()||$('historyDialog').open||
    (!r.event.finished&&!parked&&(state!=='running'||performance.now()-last>750||(!r.event.lapTimeOnly&&trainer?.quiet))))return;
 const seconds=((r.buffer?.duration||2)-r.offset)/(+$('rate').value);
 const moving=!r.event.finished&&!parked;
 if(moving&&r.event.lapTimeOnly){
  if(!canCallBrief(f,seconds))return;
 }else if(moving&&(!fitsRadio(seconds)||!clearStraight(f,seconds+speechGap)))return;
 speak({...r.event,ttl,longRadio:moving&&!r.event.lapTimeOnly});
}
let identity=null,identityDue=0,identityBusy=false;
function displayNames(s){
 const car=HomecatLocale.alias(prefs.getItem('car-'+s.car))||s.carName||('Авто '+s.car);
 const track=HomecatLocale.alias(prefs.getItem('track-'+s.id))||s.trackName||'Трасса не определена';
 return {car,track};
}
function identifyRace(m){
 const f=m.f;
 if(m.source!=='live'||!f?.sid||!f.car||m.state!=='running')return;
 const id=f.sid;
 if(identity?.id!==id||identity.car!==f.car){
   identity={id,car:f.car};identityDue=0;
   $('trackAlias').value=prefs.getItem('track-'+id)||'';
   $('carAlias').value=prefs.getItem('car-'+f.car)||'';
 }
 if(!identityBusy&&performance.now()>=identityDue){
   identityBusy=true;identityDue=performance.now()+8000;
   get('sessions/'+encodeURIComponent(id)+'/identity').then(row=>{
     if(row.id!==identity?.id||row.car!==identity.car)return;
     identity=row;
     if(row.trackName)identityDue=Infinity;
   }).catch(()=>{}).finally(()=>identityBusy=false);
 }
 const names=displayNames(identity);
 m.trackName=names.track;m.carName=names.car;
 txt('identity',names.track+' · '+names.car);
 if(trainer&&guide.car===f.car&&confirmed===f.lid){
   guide.trackName=names.track;
   txt('profileName','Тренер · '+(names.track==='Трасса не определена'?'ищу трассу':names.track)+' · '+names.car);
 }
}
$('saveAlias').onclick=()=>{
 if(!identity)return;
 const a=prefs.setItem('car-'+identity.car,$('carAlias').value.trim());
 const b=prefs.setItem('track-'+identity.id,$('trackAlias').value.trim());
 txt('aliasInfo',a&&b?'Сохранено на этом телефоне':'Не удалось сохранить');
};
const pitPanel=createPitPanel($('pitPanel'),(stop,key)=>compounds.select(stop,key));
let raceSession='',raceCar=null;
function frame(m){
 window.trainingPlans?.live(m.exercise,m.holdSeconds);
 if(current?.exercise&&(!m.exercise||m.exercise.waiting||m.exercise.revision!==current.exercise))cancel(true,'change');
 const sid=m.f?.sid;
 const car=m.f?.car;
 const changedCar=sid&&raceCar&&car>0&&car!==raceCar&&m.source==='live'&&m.state==='running';
 // A time trial can return directly to the menu without a finish packet.
 // Drain only its last confirmed time, never carry it into a different race.
 if(m.source==='live'&&m.state==='menu'&&!sid&&raceSession&&
    lapReport?.event.lapTimeOnly&&lapReport.event.sid===raceSession&&
    radioFrame?.lap===lapReport.event.lap+1&&radioFrame.last===lapReport.event.last_ms&&
    performance.now()<lapReport.expires){
   lapReport.event.finished=true;
 }
 const finishSid=lapReport?.event.finished?lapReport.event.sid:current?.paceFinish?current.sid:null;
 const keepFinish=finishSid&&m.source==='live'&&(!sid||sid===finishSid&&m.f?.finished)&&
   ['running','pause','menu','unconfirmed'].includes(m.state);
 if(changedCar||(sid&&raceSession&&sid!==raceSession)||(raceSession&&m.state==='menu')){
   if(!testing&&!keepFinish)cancel(false,'session');
   identity=null;modeRevision++;fetching=false;activeLap=confirmed=learning='';
   if(reviewing&&(changedCar||sid&&sid!==reviewing.sid)){reviewing=null;cornerView.clear()}
   if(trainer)attachGuide({...baseGuide,lines:{...baseGuide.lines}});
   txt('identity','Трасса не определена');clearReference();
   raceSession='';raceCar=null;
 }
 if(sid)raceSession=sid;
 if(sid&&car>0&&m.source==='live'&&m.state==='running')raceCar=car;
 if(m.f?.mono){
  const transit=performance.now()-1000*m.f.mono;
  fastestTransit=Math.min(transit,fastestTransit);
  backlog=transit-fastestTransit;
 }else{fastestTransit=Infinity;backlog=0}
 if(guideSound&&(backlog>180||m.age>180||!m.f?.lid)&&!testing)cancel(true,'stale');

 if((state!==m.state||generation!==m.generation)&&!testing&&!keepFinish){
  const keepLap=!!sid&&sid===lapReport?.event.sid&&['running','pause'].includes(m.state)&&
    m.f.lap===lapReport.event.lap+1;
  cancel(keepLap,'session');
  if(keepLap)raceUpdates.clear();
 }
 state=m.state;generation=m.generation;
 if(current?.previewRole&&state==='running'&&m.f?.speed>5&&!m.f.finished)cancel(true,'off');
 if(coachPack&&['pause','menu'].includes(state)&&!window.discordRemote?.active())refreshCoachVoice();
 fuelVersion=m.plan?.version??null;
 tyreRevision=m.stint?.revision??null;
 if(outdated(current))cancel(true,'session');
 txt('link',(m.capture?.active?'● ЗАПИСЬ · ':'')+(m.source==='demo'?'ДЕМО · ':'')+labels[state]+' · '+m.hz+' Гц');
 const f=m.f||{};
 const now=performance.now();
 const clock=offsets.filter(p=>now-p.at<12000).sort((a,b)=>a.rtt-b.rtt)[0];
 const elapsed=clock&&f.mono?performance.now()-clock.offset-f.mono*1000:0;
 const age=Math.max(m.age||0,backlog,elapsed);
 telemetry.frame(m,clock,now);
 last=performance.now()-age;
 if(m.state==='running'&&age>180&&guideSound)cancel(true,'stale');
 if(window.homecatRelay&&f.sid&&f.sid===m.stint?.sid)weather.syncSurface(m.stint.surface);
 compounds.frame(m);pitPanel.frame(m);m.serviceSummary=pitPanel.summary();
 if(guideSound&&(m.pitStop?.active||f.finished||f.car!==guide?.car))cancel(true,'session');
 radioFrame=f;
 globalThis.RaceDirector?.sample(m,f,age,performance.now());
 window.PaceRadio?.observe(m,f,age);
 stopReview(m,f,age);
 recordMix?.(m.recording);
 // A fresh pedal sample can invalidate a scheduled Web Audio start.
 // Never cut a command once its first syllable has started.
 if(node&&current?.cue&&ctx.currentTime<current.audioStart&&
    ['gas','quick','full'].includes(current.cue.key)){
   const full=current.cue.key==='full';
   if(full&&f.tech?.noFull)cancel(true,'slip');
   else if(f.gas>=(full?95:10))cancel(true,'gas');
   else if(f.brake>=(full?10:60))cancel(true,'brake');
   else if(trainer?.driver?.enabled&&trainer.driver.gripBlocked(f))cancel(true,'slip');
 }
 updateCoach(m,f,clock&&f.mono?age/1000:Infinity);
 if(m.relayCue||relayBanner&&!relayBanner.hidden)showRelayCue(m,f,age);
 if((voiceRole(current)==='spotter'&&(!RadioRoad.spotCurrent(current,f,age)||f.brake>2&&f.speed>5||current.kind==='position'&&trainer&&!trainer.locked&&(!current.rankOnly||trainer.anchor||trainer.before)))||
    (current?.meta?.finishCall&&current.lap!==f.lap)||
    (current?.longRadio&&radioUnsafe(f,age))||
    (trainer?.quiet&&!current?.paceParked&&!current?.debrief&&!current?.exercise&&!current?.rankOnly&&!current?.lapTimeOnly&&!pausedResult(current)&&!current?.cue&&current?.priority<=2&&!testing))
   cancel(true,'superseded');
 identifyRace(m);
 syncRemoteReference(m,f);
 playWeather(m,f,age);
 m.reversed=!!trainer?.reversed;
 if(trainer?.locked&&trainer.before&&guide?.length>0)m.fraction=trainer.before.s/guide.length;
 drivePanel.frame(m,age,weather.surface,strategyView.config());
 strategyLive.frame(m,age,weather.surface);
 economyCoach.frame(m,age,strategyView.config());
 refuelGuide.frame(m,age,strategyView.config());
 if(current?.load&&current.kind==='pit_entry'&&(!f.pitActive||m.pitStop?.id!==current.stopId))
   cancel(true,'session');
 primeFuel();
 if(outdated(current))cancel(true,'session');
 reviewFrame(m,f,age);
 forecastFrame(m,f,age);
 if(reviewing?.lid===f.lid&&reviewing?.surface===weather.surface&&reviewing?.ref===guide?.reference)
  m.lossZone=reviewing?.lossZone;
 m.economy=economyCoach.snapshot();
 pilotQuestions.frame(m,age);
 if(m.radioIntent&&window.relaySink&&age<=180)pilotQuestions.remote?.(m.radioIntent,m,age);
 m.visualDrill=activeDrill(m,f);
 m.visualFocus=cornerView.enabled()?cornerView.focus():null;
 m.refuel=refuelGuide.snapshot();
 m.approach=approach.frame(m,cornerView.enabled()?trainer:null,age,m.visualFocus,m.visualDrill);
 cockpit?.frame(m,age);
 raceView.frame(m,trainer,guide,age);
 if(studying(f)&&age<=180&&clearStraight(f,0))studySince??=performance.now();
 else studySince=null;
 if(raceUpdates.has("pit_stop"))playUpdate(f,true);
 if(lapReport?.event.lapTimeOnly)playLapReport(f);
 if((!lapReport||lapReport.event.lapTimeOnly)&&(raceUpdates.has("position")||raceUpdates.has("grid")))playUpdate(f,false,true);
 playExercise(m.exercise,f,age);
 finishFrame(m,f,age);
 playAdvice(m,f,age);
 if(!lapReport?.event.lapTimeOnly)playLapReport(f);
 playUpdate(f);
 window.PaceRadio?.play(m,f,age);
 if(window.mobileInBackground){draw(m.f);return}
 $('dash').style.opacity=state==='stale'?.35:1;
 txt('lap',f.finished?'Финиш':f.lap>0?f.lap+(f.total?' / '+f.total:''): '—');txt('last',fmt(f.last));txt('speed',f.speed==null?'—':Math.round(f.speed));txt('gear',f.gear??'—');
 txt('lapsToFinish',FinishDistance.format(m));
 txt('delta',f.delta==null?'—':(f.delta>0?'+':'')+(f.delta/1000).toFixed(3));
 txt('rpm',f.rpm!=null?f.rpm+' об/мин':'—');
 txt('ref',trainer?.locked?(m.trackName||trackTitle(guide))+' · '+fmt(guide.times[0][1]):m.reference?'Эталон · зон '+m.zones:'Нет эталона');
 txt('tyres',f.tyres?f.tyres.map(v=>Number.isFinite(v)?Math.round(v):'—').join(' · ')+' °C':'');
 for(const [id,tag,v] of [['gas','ga',f.gas],['brake','br',f.brake],['fuel','fu',f.capacity>0?100*f.fuel/f.capacity:null]]){$(id).value=v??0;txt(tag,v==null?'—':Math.round(v)+'%')}
 txt('info',m.err||('Записано кадров '+m.recorded+' · '+m.free+' ГБ свободно'+(m.plan?' · Запас '+m.plan.range+' кр.':'')));
 txt('diag','Получено '+(m.stats.received||0)+' · Пропуски UDP '+(m.stats.missing||0)+' · Потери записи '+m.lost);
 $('candidate').hidden=!!trainer||!m.candidate||m.reference||state!=='running';$('choose').dataset.id=m.candidate||'';
 draw(m.f)
}
let lastSocketActivity=0;
function connect(){
 clearTimeout(timer);if(licenseState?.allowed===false||audioHidden()||ws?.readyState<=1)return;
 ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+api+'live'+voiceQuery());
 const socket=ws;
 lastSocketActivity=performance.now();
 offsets=[];fastestTransit=Infinity;
 ws.onopen=()=>{if(socket!==ws)return;lastSocketActivity=performance.now();send('voice:'+selector.value);syncRoles(true);ping();flushLog();if(enabled)recover()};
 ws.onmessage=msg=>{
  if(socket!==ws)return;
  lastSocketActivity=performance.now();
  retry=1;
  const m=JSON.parse(msg.data);
  if(m.type==='pong'){sync(m);return}
  if(m.type!=='event'){
   // Hidden tabs may throttle timers. Keep the clock fresh on live packets.
   if((document.hidden||window.mobileInBackground)&&performance.now()-lastPing>=2000)ping();
   if(window.apexAndroid)window.mobileReceived=m.stats?.received||0;
   frame(m);return
  }
  m.receivedAt=performance.now();
  if(m.voice&&m.voice!==roleVoice(voiceRole(m))){logVoice(m,'skip','change');return}

  if(m.kind==='position'||m.kind==='grid')raceView.position(m);
  if(m.visualOnly||!roleAllowed(m))return;
  if(m.kind==='coach_tip'){if(enabled)queueUpdate(m);return}
  if(enabled&&(m.kind==='straight'||m.kind==='grid'||m.kind==='position'||m.kind==='fuel'||m.kind==='pit_stop'||m.kind==='pit_entry'||m.kind==='tyre_life')){queueUpdate(m);return}
  if(m.kind==='lap_result')window.PaceRadio?.result(m);
  if(m.kind==='lap_result'&&enabled){
   if(m.id===lapReport?.event.id||m.id===completedReport){logVoice(m,'skip','duplicate');return}
   if(lapReport){
    if(!m.finished&&(lapReport.event.finished||lapReport.event.lap>=m.lap)){logVoice(m,'skip','stale');return}
    if(lapReport.playing)cancel(false,'superseded');else logVoice(lapReport.event,'skip','superseded');
   }
   logVoice(m,'queued');
   lapReport={event:m,expires:performance.now()+m.ttl*1000,offset:0,playing:false};
   prefetchRadio(lapReport);
   return
  }
  if(trainer&&m.priority<3&&(trainer.quiet||!trainer.locked||m.priority===1||m.text.includes('Скорость'))){logVoice(m,'skip','quiet');return}
  if(window.discordRemote?.active())return;
  if(enabled)queueUpdate({...m,kind:'notice',finishNotice:!!radioFrame?.finished,lap:radioFrame?.lap});else{logVoice(m,'skip','off');txt('line',m.text)}
 };
 ws.onclose=()=>disconnectSocket(socket);
}
function disconnectSocket(socket){
 if(socket!==ws)return;
 if(licenseState&&!audioHidden())refreshLicense();
 if(trainer){modeRevision++;fetching=false;activeLap=confirmed=learning='';nextAttempt=0}
 clearReference();
 pilotQuestions.reset();strategyLive.disconnect();economyCoach.disconnect();refuelGuide.disconnect();trainer?.reset();raceView.frame({state:'offline'});if(!testing)cancel(false,'disconnect');txt('link','Нет связи с сервером');timer=setTimeout(connect,retry*1000);retry=Math.min(15,retry*2);
}
setInterval(()=>{if(state==='running'&&performance.now()-last>(guideSound?250:750)){if(!testing)cancel(guideSound,'stale');$('dash').style.opacity=.35;txt('link','Данные устарели');if(performance.now()-last>3000)frame({state:'offline',stats:{},hz:0,err:'Проверьте соединение'})}},150);
// The server publishes snapshots even with GT7 closed. A silent TCP
// connection can stay OPEN when Android switches wireless networks.
function checkSocket(){
 if(audioHidden()||$('live').hidden||!ws||ws.readyState>1||
    performance.now()-lastSocketActivity<6000)return;
 const stalled=ws;
 disconnectSocket(stalled);
 ws=null;
 stalled.close();
 connect();
}
setInterval(checkSocket,500);
function returnToRace(){
 checkSocket();
 if(audioHidden())return;
 if(!ws||ws.readyState>1)connect();
 if(enabled){keepAwake();recover()}
}
document.onvisibilitychange=()=>{
 if(!document.hidden)paintTrack();
 if(document.hidden&&wake){wake.release().catch(()=>{});wake=null}
 if(audioHidden()){
  raceView.frame({state:'offline'});trainer?.reset();cancel(false,'hidden');
  ws?.close();
 }else if(!document.hidden&&!$('live').hidden)returnToRace();
};
function suspendPage(){
 window.mobileStopDiscord?.();
 sleeping=true;trainer?.reset();cancel(false,'hidden');ws?.close();
}
function resumePage(){
 sleeping=false;if(!$('live').hidden)returnToRace();
}
document.addEventListener('freeze',()=>{if(!window.mobileBackgroundEnabled?.())suspendPage()});
document.addEventListener('resume',resumePage);
window.addEventListener('pagehide',()=>{suspendPage();radio.stop()});
window.addEventListener('pageshow',e=>{if(e.persisted)resumePage()});
window.addEventListener('online',()=>{
 if(!$('live').hidden)returnToRace();
 else if(startTimer)start();
});
setInterval(()=>{
 if(enabled&&!audioHidden()&&!blocked&&ctx&&ctx.state!=='running')recover();
},2500);
HomecatLocale.add(`
Лицензия|Ліцензія
Код лицензии|Код ліцензії
Активировать|Активувати
Лицензия привязывается к серверу Apex Radio. Проверка выполняется каждые 3 часа.|Ліцензія прив’язується до сервера Apex Radio. Перевірка виконується кожні 3 години.
`);
let licenseState=null,licensePending=false,licenseCheck=0;
const serialText={
 ru:['Серийный номер сервера','Копировать','Скопировано','Выделите и скопируйте номер','Оставить отзыв о бета-версии','Загрузка…','Нет связи. Повторите через 30 секунд.','Повторить'],
 uk:['Серійний номер сервера','Копіювати','Скопійовано','Виділи та скопіюй номер','Залишити відгук про бета-версію','Завантаження…','Немає зв’язку. Повтори через 30 секунд.','Повторити'],
 en:['Server serial number','Copy','Copied','Select and copy the number','Give feedback on the beta','Loading…','Offline. Please retry in 30 seconds.','Retry']
};
let serialPanel=null;
function renderSerial(){
 if(!licenseState?.serial_available||window.homecatRelay){
  if(serialPanel)serialPanel.box.hidden=true;
  return;
 }
 if(!serialPanel){
  const card=$('licenseCard'),box=document.createElement('div');
  box.setAttribute('translate','no');
  box.style.cssText='display:grid;grid-template-columns:minmax(0,1fr);gap:9px;margin-top:18px';
  box.innerHTML='<label for="serverSerial"></label><input id="serverSerial" class="form-control w-100" dir="ltr" readonly autocomplete="off">'+
   '<button type="button" class="btn btn-secondary"></button><output role="status"></output><a target="_blank" rel="noopener noreferrer"></a>';
  const [label,input,button,message,link]=box.children;
  input.style.cssText='width:100%;min-width:0;background:#0c131a;color:white;min-height:44px;padding:6px;font:14px monospace';
  link.style.color='var(--lime)';
  card.append(box);
  let pending=false,state=0;
  const words=()=>serialText[document.documentElement.lang]||serialText.en;
  function draw(){
   const t=words();
   label.textContent=t[0];input.hidden=!input.value;
   button.disabled=pending;button.textContent=t[input.value?1:7];
   message.textContent=state?t[state]:'';
   link.textContent=t[4];link.hidden=!input.value;
   link.href='https://ap-radio.yoleotard.com/beta?lang='+(t===serialText.en?'en':'uk')+'#serial='+encodeURIComponent(input.value);
  }
  async function load(){
   if(pending||!card.open||box.hidden||window.homecatRelay)return;
   pending=true;state=5;draw();
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
   try{
    const r=await fetch(api+'license/serial',{method:'POST',cache:'no-store',redirect:'error',signal:controller.signal});
    if(r.status===401||r.status===403){location.reload();return}
    if(!r.ok)throw Error();
    const {serial}=await r.json();
    if(!/^AR(?:-[0-9A-F]{4}){5}$/.test(serial))throw Error();
    input.value=serial;state=0;
    refreshLicense();
   }catch{state=6}
   finally{pending=false;clearTimeout(timeout);draw()}
  }
  button.onclick=async()=>{
   if(!input.value)return load();
   try{
    if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(input.value);
    else{input.focus();input.select();if(!document.execCommand('copy'))throw Error()}
    state=2;
   }catch{input.focus();input.select();state=3}
   draw();
  };
  card.addEventListener('toggle',load);
  serialPanel={box,draw};
  if(card.open)load();
 }
 serialPanel.box.hidden=false;serialPanel.draw();
}
function renderLicense(){
 if(!licenseState)return;
 renderSerial();
 const {allowed,status,expires_at,failures}=licenseState;
 const uk=document.documentElement.lang==='uk';
 const labels=uk?{
  trial:'Пробний період · 30 днів',active:'Ліцензія активна',
  warning:'Ліцензію не підтверджено. Перевірте з’єднання.',
  expired:'Термін дії минув. Введіть код ліцензії.',
  unconfirmed:'Не вдалося підтвердити ліцензію тричі поспіль. Перевірте підключення або введіть новий код.'
 }:{
  trial:'Пробный период · 30 дней',active:'Лицензия активна',
  warning:'Лицензия не подтверждена. Проверьте соединение.',
  expired:'Срок действия истёк. Введите код лицензии.',
  unconfirmed:'Не удалось подтвердить лицензию три раза подряд. Проверьте соединение или введите новый код.'
 };
 const warn=status==='warning';
 $('licenseCard').classList.toggle('licenseWarning',!allowed||warn);
 $('licenseStatus').textContent=HomecatLocale.translate(labels[status]||labels.unconfirmed)+(warn?' ('+failures+'/3)':'');
 const expiry=expires_at?new Date(expires_at*1000).toLocaleString(document.documentElement.lang==='en'?'en-GB':uk?'uk-UA':'ru-RU',{dateStyle:'medium',timeStyle:'short'}):'';
 $('licenseTerm').textContent=expiry?HomecatLocale.choose('Окончание · ','Кінець дії · ')+expiry:'';
}
function applyLicense(info){
 if(!info||typeof info.allowed!=='boolean'||window.homecatRelay)return;
 const wasBlocked=licenseState?.allowed===false;
 licenseState=info;
 $('licenseCard').hidden=false;
 renderLicense();
 if(info.allowed){
  if(wasBlocked)location.reload();
  return;
 }
 if(wasBlocked)return;
 clearTimeout(timer);clearTimeout(startTimer);startTimer=0;
 const old=ws;ws=null;old?.close();
 if(enabled||testing)setVoice(false);
 closeRace();
 if(panel.open)dismissPanel();
 if($('historyDialog').open)$('historyDialog').close();
 $('pair').hidden=$('live').hidden=true;
 $('licenseScreen').hidden=false;
 $('licenseScreen').append($('licenseCard'));
 $('licenseCard').open=true;
 $('licenseCard').querySelector('summary').onclick=e=>e.preventDefault();
 txt('link','Лицензия');
}
async function refreshLicense(){
 // Read local status only. The server owns the three-hour check and retry count.
 if(!licenseState||licensePending)return;
 const id=++licenseCheck;
 try{
  const info=await bounded(get('license'),5000);
  if(id===licenseCheck)applyLicense(info);
 }catch(err){
  if(id===licenseCheck&&err.message==='401')location.reload();
 }
}
setInterval(()=>{if(!document.hidden)refreshLicense()},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshLicense()});
document.addEventListener('change',e=>{
 if(e.target.matches('[data-ui-language]')){
  renderLicense();showLevels();$('licenseResult').textContent='';
 }
});
$('licenseForm').onsubmit=async e=>{
 e.preventDefault();
 const field=$('licenseCode'),button=$('activateLicense'),result=$('licenseResult');
 const code=field.value.trim();
 if(!code||licensePending)return;
 ++licenseCheck;licensePending=button.disabled=field.disabled=true;
 field.value='';
 const label=(ru,uk)=>HomecatLocale.choose(ru,uk);
 result.textContent=label('Проверяем код…','Перевіряємо код…');
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
 try{
  const response=await fetch(api+'license',{method:'POST',cache:'no-store',redirect:'error',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({code}),signal:controller.signal});
  if(response.status===401||response.status===403){location.reload();return}
  if(response.status===429){result.textContent=label('Слишком много попыток. Повторите позже.','Забагато спроб. Повторіть пізніше.');return}
  if(!response.ok)throw Error('activation');
  const info=await response.json();
  if(info.success&&info.allowed){location.reload();return}
  applyLicense(info);
  const reasons=new Map([
   ['Неверный код лицензии.','Неправильний код ліцензії.'],
   ['Срок лицензии истёк.','Термін дії ліцензії минув.'],
   ['Лицензия отозвана.','Ліцензію відкликано.'],
   ['Код уже привязан к другой установке.','Код уже прив’язано до іншої установки.'],
   ['Сервер лицензий недоступен. Проверьте подключение и повторите попытку.','Сервер ліцензій недоступний. Перевірте з’єднання та спробуйте ще раз.']
  ]);
  result.textContent=reasons.has(info.message)?label(info.message,reasons.get(info.message)):
   label('Код не активирован. Проверьте код, срок действия и соединение.','Код не активовано. Перевірте код, термін дії та з’єднання.');
 }catch{
  result.textContent=label('Сервер недоступен. Повторите позже.','Сервер недоступний. Повторіть пізніше.');
 }finally{
  clearTimeout(timeout);licensePending=button.disabled=field.disabled=false;
 }
};
let launched=false,startTimer=0,startDelay=1000;
async function start(){
 clearTimeout(startTimer);startTimer=0;
 try{
  const status=await bounded(get('status'),6000);
  startDelay=1000;
  if(status.source!=='demo')applyLicense(status.license);
  if(licenseState?.allowed===false)return;
  configureVoices(status.voices||{denis:'Денис'},status.ukrainian,status.ukVoices,status.enVoices);loadGuide();$('pair').hidden=true;$('live').hidden=false;connect();
  if(!launched){
   launched=true;
   if(!window.homecatRelay)openRace.click();
  }
 }
 catch(err){
  closeRace();launched=false;
  const auth=['401','403'].includes(err.message);
  $('pair').hidden=!auth;$('live').hidden=true;
  txt('link',auth?'Сопряжение':'Сервер недоступен');
  if(!auth){
   startTimer=setTimeout(start,startDelay);
   startDelay=Math.min(15000,startDelay*2);
  }
 }
}
document.querySelector('form').onsubmit=async e=>{
 e.preventDefault();const r=await fetch(api+'pair',{method:'POST',body:$('pin').value});
 if(r.ok){$('pin').value='';start()}else txt('error',r.status===429?'Повторите через минуту':'Неверный или просроченный код')
};
$('settings').onclick=()=>{$('config').open=true;$('config').scrollIntoView({block:'start'})};
Analysis.create(get,(zone,lap,reference)=>{
 if(!trainer||!trainer.locked||guide?.car!==lap.car||guide?.reference!==reference||
    !cornerView.train(zone,reference))return false;
 $('historyDialog').close();
 if(panel.open)section('coachPage');else openPanel('coachPage');
 return true;
});
$('close').onclick=()=>$('historyDialog').close();
function driverSummary(r){
 const card=document.createElement('section');
 card.className='teamCard';card.translate=false;
 const t=(ru,uk)=>HomecatLocale.choose(ru,uk);
 function line(value,tag='p'){
  const el=document.createElement(tag);el.textContent=value;card.append(el);
 }
 const sec=ms=>document.documentElement.lang==='en'?(Math.abs(ms)/1000).toFixed(3)+' s':(Math.abs(ms)/1000).toFixed(3).replace('.',',')+' с';
 line(t('Разбор заезда','Розбір заїзду')+' · '+t('чистых кругов','чистих кіл')+' '+r.count,'h3');
 if(!r.count){
  line(t('Для сравнения нужен полный чистый круг.','Для порівняння потрібне повне чисте коло.'));
  return card;
 }
 line(t('Лучший','Найкраще')+' '+fmt(r.best_ms)+' · '+t('Медиана','Медіана')+' '+fmt(r.median_ms));
 if(r.change_ms!=null){
  line(t('Разброс','Розкид')+' '+sec(r.spread_ms));
  line(t('Последний круг относительно первого','Останнє коло відносно першого')+' · '+
   (r.change_ms===0?t('одинаковое время','однаковий час'):
   (r.change_ms<0?t('выиграл','виграв'):t('проиграл','програв'))+' '+sec(r.change_ms)));
 }
 line(t('План тренировки','План тренування'),'h4');
 if(!r.goals.length){
  line(r.compared<3?t('Сопоставимых разборов','Зіставних розборів')+' '+r.compared+'/3. '+
   (document.documentElement.lang==='en'?'For the plan, complete three clean laps with the coach enabled and the same reference. You can review saved laps separately.':
    t('Для плана нужны три чистых круга с тренером и одним эталоном. Сохранённые круги можно разобрать отдельно.',
      'Для плану потрібні три чисті кола з тренером і одним еталоном. Збережені кола можна розібрати окремо.')):
   t('Повторяющихся потерь не выявлено. Попробуй сократить разброс за три круга.','Повторюваних втрат не виявлено. Спробуй зменшити розкид за три кола.'));
 }else{
  line(t('По одной цели за раз. Сравни медиану потерь к эталону за следующие три чистых круга.',
   'По одній цілі за раз. Порівняй медіану втрат до еталона за наступні три чисті кола.'));
  for(const g of r.goals)line(t('Поворот ','Поворот ')+g.n+' · '+sec(g.loss_ms)+' → ≤ '+sec(g.target_ms));
 }
 return card;
}
$('history').onclick=async()=>{
 cancel();const box=$('list');box.replaceChildren();$('historyDialog').showModal();
 const rows=await get('sessions');if(!rows.length)box.textContent='Записанных заездов пока нет';
 for(const s of rows){
  const b=document.createElement('button'),div=document.createElement('div');
  const title=()=>{const {car,track}=displayNames(s);b.textContent=DriverProfile.localStart(s.started)+' · '+car+' · '+track};
  title();box.append(b,div);
  const observer=new IntersectionObserver(entries=>{
   if(!entries.some(e=>e.isIntersecting))return;
   observer.disconnect();
   get('sessions/'+s.id+'/identity').then(row=>{Object.assign(s,row);title()}).catch(()=>{});
  });
  observer.observe(b);
  $('historyDialog').addEventListener('close',()=>observer.disconnect(),{once:true});
  b.onclick=async()=>{
   div.replaceChildren();
   const laps=await get('sessions/'+s.id+'/laps');
   window.raceAudioControls?.(div,s,api);
   const review=laps[0]?.driver_review;
   if(review)div.append(driverSummary(review));
   window.trainingPlans?.mount(div,s,review);
   if(window.Pilot&&laps.some(l=>l.reason==='candidate')){
    const holder=document.createElement('div'),show=document.createElement('button');
    const tr=(ru,uk,en)=>document.documentElement.lang==='en'?en:document.documentElement.lang==='uk'?uk:ru;
    show.textContent=tr('Мой пилотаж · карта и цели','Мій пілотаж · мапа й цілі','My driving · map and goals');
    div.append(holder);holder.append(show);
    show.onclick=async()=>{
     show.disabled=true;
     show.textContent=tr('Сравниваю круги…','Порівнюю кола…','Comparing laps…');
     try{
      const data=await get('sessions/'+encodeURIComponent(s.id)+'/pilot');
      if(!data?.count){
       show.textContent=tr('Нужен полный круг без разрывов','Потрібне повне коло без розривів','Complete a lap without gaps');
       return;
      }
      const names=displayNames(s);
      window.Pilot.mount(holder,{...data,car:names.car,track:data.track||names.track},
        (a,b)=>get('sessions/'+encodeURIComponent(s.id)+'/pilot?'+new URLSearchParams({a,b})));
      show.remove();
     }catch(err){
      show.disabled=false;
      show.textContent=err.message==='409'?tr('Открой разбор после заезда','Відкрий розбір після заїзду','Open review after driving'):
       tr('Повторить разбор','Повторити розбір','Retry review');
     }
    };
   }
   let summary6;
   for(const lap of laps){if(lap.reason==='postfinish')continue;
    const p=document.createElement('button');p.onclick=()=>replayLap(lap.id);p.textContent='Круг '+lap.lap+' · '+(lap.ms?fmt(lap.ms):'≈ '+fmt(lap.estimate))+' · '+({candidate:'Не проверено игрой',surface:'Выезд с трассы',partial:'Неполный',open:'На трассе',postfinish:'После финиша',outside:'Выезд завершён',gap:'Разрыв',pause:'Пауза',pit:'Пит-лейн',interrupted:'Прерван'}[lap.reason]||lap.reason);div.append(p);
    if(raceView.apex6&&lap.ms&&lap.reason!=='open'){
     const show=document.createElement('button');
     show.textContent=HomecatLocale.choose('Разбор круга','Розбір кола')+' '+lap.lap+' ›';
     show.onclick=async()=>{
      show.disabled=true;
      try{
       if(!summary6)summary6=await get('sessions/'+encodeURIComponent(s.id)+'/dashboard');
       let data=summary6;
       while(data.before&&lap.lap<data.before)data=await get('sessions/'+encodeURIComponent(s.id)+'/dashboard?before='+data.before);
       const item=data.laps.find(x=>x.id===lap.id);
       if(!item||!show.isConnected||!$('historyDialog').open)throw Error();
       $('historyDialog').close();if(raceView.host.hidden)openRace.click();
       raceView.apex6.archive(data,item);
      }catch{show.textContent=HomecatLocale.choose('Повторить разбор','Повторити розбір')}
      finally{show.disabled=false}
     };
     div.append(show);
    }
    for(const c of lap.chains||[]){
     const note=document.createElement('p');
     note.textContent='Связка '+c.first+'–'+c.last+' · '+fmt(c.actual_ms)+' · Цель '+fmt(c.ms);
     div.append(note);
    }
    if(lap.training_plan){
     const note=document.createElement('p');
     note.textContent=CornerView.planText(lap.training_plan);div.append(note);
    }
    for(const item of lap.stops||[]){
     const panel=document.createElement('section');panel.className='serviceRecord';
     const record=createPitPanel(panel);record.frame(item);div.append(panel);
    }
   }
   for(const ext of ['csv','json']){const a=document.createElement('a');a.href=api+'sessions/'+s.id+'/export?format='+ext;a.download=s.id+'.'+ext;a.textContent=ext.toUpperCase();div.append(a)}
  }
 }
};

$('choose').onclick=async()=>{
 if(!confirm(HomecatLocale.translate('Круг чистый, трасса, шины и условия совпадают?')))return;
 const r=await fetch(api+'reference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:$('choose').dataset.id,litres:$('litres').checked,line:$('allowLine').checked})});
 if(!r.ok)txt('line','Эталон недоступен. Дождитесь следующего полного круга.')
};
let playback,records=[],playTime=0;
function showSample(){
 const idx=+$('cursor').value,p=records[idx];if(!p)return;
 txt('sample',fmt(p.t*1000)+' · '+Math.round(p.speed)+' км/ч · '+p.gear+' передача · газ '+p.gas+'% · тормоз '+p.brake+'%');
 const g=$('plot').getContext('2d');g.clearRect(0,0,560,120);
 for(const [key,color,scale] of [['speed','#fff',.35],['gas','#bdff36',1],['brake','#ff6950',1]]){
  g.beginPath();g.strokeStyle=color;
  for(let i=0;i<records.length;i+=Math.ceil(records.length/1400))g.lineTo(560*i/records.length,118-records[i][key]*scale);
  g.stroke()
 }
 g.fillStyle='#ffda60';g.fillRect(560*idx/records.length,0,2,120)
}
function stopReplay(){clearInterval(playback);playback=null}
async function replayLap(id){
 stopReplay();records=await get('laps/'+id+'/samples');if(!records.length)return;
 $('replay').hidden=false;$('cursor').max=records.length-1;$('cursor').value=0;showSample();$('replay').scrollIntoView()
}
$('cursor').oninput=()=>{stopReplay();showSample()};
$('pause').onclick=()=>{
 if(playback)return stopReplay();
 playTime=records[+$('cursor').value].t;playback=setInterval(()=>{
  let i=+$('cursor').value;playTime+=.05*Number($('pace').value);const until=playTime;
  while(i+1<records.length&&records[i+1].t<=until)i++;
  $('cursor').value=i;showSample();if(i===records.length-1)stopReplay()
 },50)
};
$('historyDialog').onclose=stopReplay;
let baseGuide=null,activeLap='',confirmed='',learning='',fetching=false,nextAttempt=0;
const alerts=[],weatherLines={
 rainsoon:'По твоей оценке скоро дождь. Проверь радар.',raincheck:'Время по радару вышло. Проверь влажность трассы.',
 dry:'Сухо. Используй разрешённые сухие шины.',damp:'Сыро. Готовь промежуточные шины.',
 wet:'Мокро. Рекомендую промежуточные шины.',heavy:'Много воды. Рекомендую дождевые шины.'
};
const weather=createWeather($('weather'),key=>{
 if(!enabled||!roleAllowed({kind:'weather'}))return;
 const serviceNotice=['dry','damp','wet','heavy'].includes(key);
 if(serviceNotice&&!cockpit.serviceVoice())return;
 const item={key,serviceNotice,sid:weatherSid,at:performance.now(),query:voiceQuery()};
 alerts.push(item);
 audioBuffer(api+'audio/cue-'+key+item.query,8000).then(b=>item.buffer=b).catch(()=>item.failed=true);
});
let weatherSid=null;
function playWeather(m,f,age){
 if(m.state==='menu'||f.finished||weatherSid!==f.sid&&f.sid)alerts.length=0;
 if(f.sid)weatherSid=f.sid;
 weather.frame(m,age);
 const item=alerts[0];
 if(!item)return;
 if(item.failed||!enabled||(item.key==='rainsoon'&&!weather.imminent)||item.query!==voiceQuery()||performance.now()-item.at>30000||
    (['dry','damp','wet','heavy'].includes(item.key)&&weather.surface!==item.key)){
   alerts.shift();return
 }
 if(!item.buffer||!fitsRadio(item.buffer.duration/(+$('rate').value))||m.state!=='running'||!f.sid||item.sid!==f.sid||age>180||priority||trainer?.quiet||
    f.brake>5||audioHidden()||blocked||$('historyDialog').open)return;
 alerts.shift();
 speak({id:'weather-'+Date.now(),logKind:'weather',serviceNotice:item.serviceNotice,priority:2,buffer:item.buffer,text:weatherLines[item.key],ttl:1});
}
const progressSwitch=$('coachProgress'),autoReaction=$('autoReaction');
let modeRevision=0;
let remoteReference=null;
function clearReference(label='Дождитесь начала заезда'){
 remoteReference=null;
 txt('profileName',label);txt('trainingState',label);
 txt('targets','');$('referenceHint').hidden=true;
 txt('ideal','Лучшие участки');txt('sectors','');$('idealPanel').hidden=true;
}
function showReference(zones,ideal){
 txt('targets',zones.map(z=>'Зона '+z.n+' · '+z.side+' · вход около '+z.v+' км/ч').join(' / '));
 $('referenceHint').hidden=false;
 $('idealPanel').hidden=!ideal?.sections?.length;
 if($('idealPanel').hidden){txt('ideal','Лучшие участки');txt('sectors','');return}
 txt('ideal','Цель '+fmt(ideal.total_ms)+' · резерв '+(ideal.gain_ms/1000).toFixed(3)+' с · кругов '+ideal.laps);
 const links=(ideal.chains||[]).map(c=>'Связка '+c.first+'–'+c.last+' · '+fmt(c.ms)+
   ' · резерв '+(c.gain_ms/1000).toFixed(3)+' с');
 txt('sectors',[...links,...ideal.sections.map(s=>'Участок '+s.n+' · '+fmt(s.ms)+' · круг '+s.lap+' ('+fmt(s.lap_ms)+') · резерв '+((s.reference_ms-s.ms)/1000).toFixed(3)+' с')].join(' / '));
}
// In Discord mode only the relay owns the coaching profile. Read its confirmed
// choice without pinning a comparison, fetching audio or starting another coach.
function syncRemoteReference(m,f){
 if(trainer||!window.discordRemote?.coach()){
  if(remoteReference)clearReference('Тренер выключен');
  return;
 }
 if(m.source!=='live'||!f.sid||!f.lid||!(f.car>0)||!['running','pause'].includes(m.state)){
  if(remoteReference)clearReference();
  return;
 }
 const {sid,lid,car}=f,mode=progressSwitch.checked?'speed':'stable';
 let view=remoteReference;
 if(!view||view.sid!==sid||view.lid!==lid||view.car!==car||view.mode!==mode){
  clearReference('Ищу трассу');
  view=remoteReference={sid,lid,car,mode,due:0};
 }
 if(view.data){
  m.remoteRefMs=view.data.ms;
  const current=identity?.id===sid&&identity.car===car?identity:null;
  const names=displayNames({id:sid,car,trackName:current?.trackName||view.data.trackName,carName:current?.carName||view.data.carName});
  txt('profileName','Мои ориентиры · '+names.track+' · '+names.car);
 }
 if(performance.now()<view.due)return;
 view.due=Infinity;
 bounded(get('training?view=1&lid='+encodeURIComponent(lid)+'&mode='+mode),5000).then(data=>{
  if(view!==remoteReference||trainer||!window.discordRemote?.coach())return;
  if(data.waiting||data.sid!==sid||data.lid!==lid||data.car!==car||!data.trackId||!data.reference||
     !(data.ms>0)||!Array.isArray(data.zones)){
   clearReference('Жду полный круг');
   view.data=null;view.due=performance.now()+1500;remoteReference=view;
   return;
  }
  view.data=data;
  txt('profileName','Мои ориентиры · '+(data.trackName||'Ищу трассу')+' · '+(data.carName||'Авто '+car));
  txt('trainingState','Эталон '+fmt(data.ms));
  showReference(data.zones,mode==='speed'&&data.ideal);
  if(data.pending)view.due=performance.now()+3000;
 }).catch(()=>{view.due=performance.now()+4000});
}
const legacyAdaptive=prefs.getItem('adaptive');
progressSwitch.checked=(prefs.getItem('coachProgress')??legacyAdaptive)!=='off';
const ghostSwitch=$('ghostVoice');
ghostSwitch.checked=prefs.getItem('ghostVoice')==='on';
ghostSwitch.onchange=()=>prefs.setItem('ghostVoice',ghostSwitch.checked?'on':'off');
autoReaction.checked=(prefs.getItem('autoReaction')??legacyAdaptive)!=='off';
autoReaction.onchange=()=>prefs.setItem('autoReaction',autoReaction.checked?'on':'off');
function renderMode(){
 const speed=progressSwitch.checked;
 txt('modeTitle',speed?'Тренировка скорости':'Тренировка стабильности');
 txt('modeHint',speed?'Сравниваю повороты с лучшим кругом. Корректирую торможение по времени участка и скорости на выходе.':
   'Повторяем лучший полный круг. Скорость входа и точки педалей фиксированы, даже при смене покрытия.');
 $('idealPanel').hidden=!speed||!$('sectors').textContent;
}
renderMode();
progressSwitch.onchange=()=>{
 const speed=progressSwitch.checked;
 prefs.setItem('coachProgress',speed?'on':'off');
 renderMode();
 // Ignore late responses from the other mode without restarting audio or rearming sent cues.
 modeRevision++;fetching=false;nextAttempt=0;
 clearReference('Ищу трассу');
 if(!trainer)return;
 const d=trainer.driver;
 d.progress=speed;d.plans={};d.ideal=null;d.clearTrials();
 confirmed='';
};
function attachGuide(profile){
 guide=profile;
 trainer=new TrackGuide(guide,true);
 trainer.driver.progress=progressSwitch.checked;
 trainer.onSkip=(cue,reason,f,age)=>logVoice({id:f.lid+cue.id,text:guide.lines[cue.key],cue,seq:f.seq,age},'skip',reason);
 clearReference('Ищу трассу');
}
async function refreshTraining(f){
 const token=job,revision=modeRevision,lap=f.lid,query=voiceQuery('coach');
 const speed=progressSwitch.checked;
 const valid=()=>token===job&&revision===modeRevision&&activeLap===lap&&
   raceSession===f.sid&&raceCar===f.car&&!!trainer;
 fetching=true;nextAttempt=performance.now()+1800;
 try{
  const data=await bounded(get('training?lid='+encodeURIComponent(lap)+'&mode='+(speed?'speed':'stable')+'&input='+cornerView.input()+'&surface='+weather.surface+'&reaction='+Number(autoReaction.checked)),10000);
  if(!valid())return;
  const early=f.t>=0&&f.t<3&&f.speed>50;
  if(data.waiting||data.lid!==lap||data.sid!=null&&data.sid!==f.sid||data.car!=null&&data.car!==f.car){
   if(early)nextAttempt=performance.now()+240;
   return;
  }
  if(data.learning){
   nextAttempt=performance.now()+(early?400:5000);
   if(confirmed===lap&&trainer.sid===f.sid&&guide.car===f.car)return;
   confirmed='';learning=lap;
   clearReference('Изучаю трассу');txt('targets','Нужен полный круг с торможением и разгоном.');return
  }
  const profile=data.guide||baseGuide;
  if(profile.car!==f.car||data.trackId!=null&&profile.trackId!=null&&data.trackId!==profile.trackId)return;
  const keys=Object.keys(data.variants);
  async function prepare(){
   while(keys.length&&valid()){
    const key=keys.shift();
    if(clips[key])continue;
    const b=await audioBuffer(api+'audio/cue-'+key+query,15000);
    if(!valid())return;
    clips[key]=b;duration[key]=b.duration;
   }
  }
  // Older servers identify the layout by the recorded reference lap.
  // Never use display names or aliases to decide whether two runs match.
  const trackId=data.trackId??profile.trackId??profile.reference;
  const samePair=guide.car===profile.car&&(guide.trackId??guide.reference)===trackId;
  const changed=!samePair||guide.reference!==profile.reference;
  // Activate pedals immediately. A missing speed clip only suppresses that introduction.
  if(profile.version==='learned1'){
    const needed=!speed||weather.surface==='dry'?0:weather.surface==='damp'?-3:-6;
    const primary=profile.zones.map(z=>(z.side==='Правый'?'r':'l')+(z.v+needed));
    keys.sort((a,b)=>Number(primary.includes(b))-Number(primary.includes(a)));
  }
  if((changed||learning)&&guideSound){nextAttempt=performance.now()+700;return}
  if(changed||learning){
    const previous=trainer;
    if(guideSound)cancel(true,'change');
    attachGuide({...profile,trackId,lines:{...profile.lines}});
    if(samePair&&previous.sid===f.sid){
      trainer.driver.reactions=previous.driver.reactions;
      trainer.driver.samples=previous.driver.samples;
      if(changed)trainer.adoptLap(previous,f);
    }
  }
  Object.assign(guide.lines,data.variants);
  showReference(guide.zones,speed&&data.ideal);
  confirmed=lap;learning='';
  if(speed&&data.ideal)trainer.driver.ideal=data.ideal;
  await Promise.all([prepare(),prepare()]);
  if(valid())nextAttempt=data.pending?performance.now()+5000:Infinity;
 }catch{if(valid())nextAttempt=performance.now()+4000}
 finally{if(token===job&&revision===modeRevision)fetching=false}
}
let trainer=null,guide=null,clips={},duration={},job=0,loading=false;
let offsets=[];
let lastPing=-Infinity;
const ping=()=>{lastPing=performance.now();send('ping:'+lastPing)};
setInterval(ping,2000);
function sync(m){
 const now=performance.now(),rtt=now-Number(m.stamp);
 if(rtt>=0&&rtt<240)offsets.push({at:now,rtt,offset:now-rtt/2-m.now*1000});
 offsets=offsets.filter(p=>now-p.at<12000);
}
async function loadGuide(){
 if(guide||typeof TrackGuide==='undefined')return;
 try{
  const profile=await bounded(get('guide'),6000);
  if(guide)return;
  if(profile.version!=='starter'&&(profile.version!=='sugo107376'||profile.car!==3659||profile.times?.[0]?.[1]!==107376||
     !trackTitle(profile)||!Array.isArray(profile.path)||!profile.path.length||
     !profile.path.every(p=>Array.isArray(p)&&p.length>=6&&p.slice(0,6).every(Number.isFinite))||
     !Array.isArray(profile.zones)||!profile.zones.length||!profile.lines||
     !profile.zones.every(z=>z.marks?.length===4&&z.marks.every(m=>Number.isFinite(m.s)&&Number.isFinite(m.t)))))return;
  guide=baseGuide=profile;

  syncCoach();
  $('training').hidden=false;$('noProfile').hidden=true;
  // The downloaded pedal pack is not evidence of the current track or car.
  if(!trainer&&!remoteReference&&!loading)clearReference();
 }catch{}
}
for(const key of ['Brake','Gas']){
 const e=$('trim'+key);
 e.value=prefs.getItem(e.id)||0;
 e.oninput=()=>{prefs.setItem(e.id,e.value);txt('ms'+key,(+e.value>0?'+':'')+e.value+' мс')};
 e.oninput();
}
function syncCoach(){
 const button=raceView.q('quickCoach');
 const active=window.discordRemote?.active()?window.discordRemote.coach():!!trainer||loading;
 if($('coachRole'))$('coachRole').checked=active;
 syncRoles();
 button.setAttribute('aria-pressed',String(active));
 button.setAttribute('aria-label',active?'Выключить тренера':'Включить тренера');
 button.textContent=loading?'… Тренер':active?'■ Тренер':'▶ Тренер';
 txt('coachStart',active?'Выключить тренера':'Включить тренера');
 button.dataset.status=blocked?'Вернуть звук':loading?'Загрузка…':coachStatus;
 raceView.refresh();
}
let coachStatus='';
function statusCoach(s){
 if(coachStatus===s)return;
 coachStatus=s;syncCoach();
}
function disableCoach(){
 retryCoach=false;
 if(trainer||loading)systemLog('off','off','Тренер');
 job++;trainer=null;loading=false;coachStatus='';
 clearRole('coach');
 raceView.clear();
 clearReference('Тренер выключен');syncCoach();
}
async function startCoach(){
 if(window.discordRemote?.active())return window.discordRemote.toggleCoach();
 if(trainer||loading){disableCoach();return}
 retryCoach=false;
 if(!enabled)setVoice(true,false);
 if(coachPack!==desiredVoice('coach')){clips={};duration={};coachPack=desiredVoice('coach')}
 const token=++job;
 loading=true;coachStatus='';syncCoach();
 txt('trainingState','Загрузка команд…');
 systemLog('queued','loading','Тренер');
 try{
  const audio=resumeAudio();
  await Promise.all([audio,guide?Promise.resolve():loadGuide()]);
  if(token!==job)return;
  if(!guide)throw Error('profile');
  const pedals=['brake','quick','full'];
  const secondary=['gas','soft','short','release','tiplong'];
  const extra=[...secondary,...Object.keys(baseGuide.lines).filter(k=>!pedals.includes(k)&&!secondary.includes(k))];
  const query=voiceQuery('coach');
  const valid=()=>token===job&&query===voiceQuery('coach');
  async function worker(keys,required){
   while(keys.length&&valid()){
    let key=keys.shift();
    if(clips[key])continue;
    let decoded;
    const url=api+'audio/cue-'+key+query;
    try{decoded=await audioBuffer(url,6000)}
    catch(err){
     if(!valid())return;
     if(!required)continue;
     // A longer throttle clip is usable only when the scheduler budgets
     // its true duration, even for short acceleration windows.
     if(key==='quick'){
      if(clips.gas)continue;
      key='gas';
     }
     decoded=await audioBuffer(api+'audio/cue-'+key+query,6000);
    }
    if(!valid())return;
    clips[key]=decoded;duration[key]=decoded.duration;
   }
  }
  await Promise.all(Array.from({length:5},()=>worker(pedals,true)));
  if(!valid())return;
  activeLap=confirmed=learning='';fetching=false;
  attachGuide({...baseGuide,lines:{...baseGuide.lines}});
  loading=false;
  txt('trainingState','Тренер · ищу трассу');
  systemLog('ready','start','Тренер');syncCoach();
  // Skip missing introductions and splits individually. Do not compete with
  // training profile downloads with more than two background requests.
  for(let i=0;i<2;i++)void worker(extra,false);
 }catch(err){
  if(token!==job)return;
  job++;loading=false;
  const reason=ctx?.state!=='running'?'blocked':err.message==='profile'?'profile':'network';
  if(reason==='blocked'){retryCoach=true;audioStatus(true)}
  systemLog('error',reason,'Тренер');
  coachStatus=reason==='profile'?'Нет профиля':'Повторите запуск';
  txt('trainingState','Ошибка · '+reasons[reason]);syncCoach();
 }
}
$('coachStart').onclick=startCoach;
function activeDrill(m,f){
 return trainer&&cornerView.practice(f,weather.surface,progressSwitch.checked?'speed':'stable',guide.reference,m.stint);
}
const practiceSounds=new WeakMap();
function pulseBuffer(step){
 let clips=practiceSounds.get(ctx);
 if(!clips)practiceSounds.set(ctx,clips=[]);
 if(clips[step])return clips[step];
 const hz=ctx.sampleRate,buffer=ctx.createBuffer(1,Math.round(hz*(step===3?.115:.075)),hz);
 const pcm=buffer.getChannelData(0);
 for(let i=0;i<pcm.length;i++){
  const fade=Math.min(1,i/(hz*.008),(pcm.length-i-1)/(hz*.014));
  pcm[i]=.32*fade*Math.sin(2*Math.PI*(step===3?1040:700)*i/hz);
 }
 return clips[step]=buffer;
}
// The phone's audio trim and driver reaction are independent of Discord transport.
if(window.homecatRelay){
 const compensate=RadioRoad.sync(window.homecatDelay);
 window.homecatSetDelay=(ms,auto,lagMs)=>{
  window.homecatSyncDelay=auto;
  return window.homecatDelay=compensate(ms,auto,lagMs);
 };
}
function relayDelay(){return window.apexAndroid?(Number(window.mobileDelay)||0)/1000:window.homecatRelay?Math.max(0,Math.min(450,Number(window.homecatDelay)||0))/1000:0}
function updateCoach(m,f,age){
 if(!trainer)return;
 if(activeLap&&m.state!=='pause'&&(!f.sid||!f.lid||f.car!==raceCar||m.source!=='live')){
   modeRevision++;fetching=false;activeLap=confirmed=learning='';nextAttempt=0;
   clearReference();
 }
 const drill=activeDrill(m,f);
 if(current?.pulse&&(drill?.mode!=='tones'||drill.n!==current.pulse.zone||
    current.lid!==f.lid||m.pitStop?.active||f.finished||!trainer.canPulse(f,age)))cancel(true,'change');
 if(f.lid&&m.source==='live'&&m.state==='running'&&!f.finished&&baseGuide.reference){
   if(activeLap!==f.lid){
     const continuous=confirmed===activeLap&&trainer.sid===f.sid&&trainer.lap+1===f.lap&&guide.car===f.car;
     // A slow response for the previous lap must not hold up this one.
     if(fetching){modeRevision++;fetching=false}
     activeLap=f.lid;nextAttempt=0;confirmed=continuous?activeLap:'';
   }
   if(!m.pitStop?.active&&!fetching&&performance.now()>=nextAttempt)refreshTraining(f);
 }
 const d=trainer.driver;
 if(m.pitStop?.done&&m.pitStop.id!==d.lastStop){
   d.lastStop=m.pitStop.id;d.samples=[];d.coldUntil=f.mono+30;
 }
 d.tyreChange(m.stint?.setId);
 if(m.pitStop?.active)d.clearTrials();
 d.setGrip(m.stint,f);
 if(d.surface!==weather.surface)d.clearTrials();
 d.surface=weather.surface;
 const correction=key=>autoReaction.checked?d.correction(key):0;
 const lead={autoGas:autoReaction.checked,brake:.48+$('trimBrake').value/1000+correction('brake'),gas:.55+$('trimGas').value/1000+correction('gas'),full:.55+$('trimGas').value/1000+correction('full')};
 for(const key of ['soft','release'])lead[key]=.48+$('trimBrake').value/1000+correction(key);
 const offset=pilotQuestions.timingOffset?.()||0;
 if(offset)for(const key of ['brake','soft','release','gas','full'])lead[key]+=offset;
 if(window.homecatRelay||window.apexAndroid){
   lead.transport=relayDelay();
   for(const key of ['brake','soft','release','gas','full'])lead[key]+=lead.transport;
 }
 const counts=['brake','soft','release','gas','full'].map(k=>d.reactions[k]?.length||0);
 txt('adaptiveStatus',weather.status+(autoReaction.checked?' · замеров реакции · тормоз / лёгкий / отпускание / газ / полный газ · '+counts.join(' / '):'')+(f.t<d.slipUntil&&d.gripBlocked(f)?' · скольжение':''));
 const summary=(d.progress?' · Скорость':' · Стабильность')+' · тормоз '+Math.round(lead.brake*1000)+' мс · газ '+Math.round(lead.gas*1000)+' мс · полный газ '+Math.round(lead.full*1000)+' мс';
 const waiting=f.finished?'Финиш':m.state!=='running'||!f.lid||m.source!=='live'?'Жду заезд':
  m.pitStop?.active?'Пит-стоп':learning===f.lid?'Жду полный круг':guide.car&&f.car!==guide.car?'Другая машина':
  baseGuide.reference&&confirmed!==f.lid?'Изучаю трассу':ctx.state!=='running'?'Вернуть звук':age>.18?'Синхронизация':'';
 const wasLocked=trainer.locked;
 if(waiting){
  if(guideSound)cancel(true,'stale');
  if(waiting==='Синхронизация')trainer.suspend();else trainer.reset();
  if(wasLocked)systemLog('off',f.finished?'finish':f.car!==guide.car?'car':'lost','Привязка');
  statusCoach(waiting);
  txt('trainingState',waiting+summary);return
 }
 const base=ctx.currentTime;
 if(m.pitStop?.exitLap===f.lap)f.pitExit=true;
 const channelFree=!priority&&!betweenCalls()&&!testing&&!blocked&&!audioHidden()&&
   !$('historyDialog').open&&ctx.state==='running';
 trainer.lapBrakeLead=Math.max(lead.brake,lead.soft)+.25;
 const cue=trainer.process(f,lead,duration,+$('rate').value,age,drill,channelFree,channelFree);
 if(trainer.locked&&trainer.entryRisk&&(!cornerView.enabled()||!cornerView.focus()||cornerView.focus()===trainer.entryRisk.zone))
   m.entryRisk=trainer.entryRisk;
 if(current?.pulse&&!trainer.canPulse(f,age))cancel(true,'change');
 if(trainer.locked!==wasLocked)systemLog(trainer.locked?'ready':'off',trainer.locked?'locked':'lost','Привязка');
 statusCoach(!trainer.locked&&m.pitStop?.exitLap===f.lap?'Выезд из боксов':'');
 if(trainer.reversed&&guideSound)cancel(true,'reverse');
 else if(!trainer.locked&&guideSound&&
   !RadioRoad.holdBrake(current,f,trainer,age*1000,current?.audioStart-ctx.currentTime))cancel(true,'lost');
 if(trainer.delta!==null)f.delta=Math.round(trainer.delta*1000);
 txt('trainingState',(trainer.locked?trackTitle(guide)+' · '+fmt(guide.times[0][1]):'Ищу позицию')+summary);
 let key=cue?.audio||cue?.key;
 if(key?.startsWith('in')&&guide.version==='learned1'){
   const z=guide.zones[cue.zone-1];key=(z.side==='Правый'?'r':'l')+z.v;
 }
 // Optional split feedback must not take the only exit window from a
 // pending lap result or pit report. Pedals and introductions bypass this.
 const task=m.exercise;
 if(cue?.priority===1&&task?.status==='active'&&!task.waiting&&
    task.goals[task.index]?.n!==cue.zone)return;
 if(cue?.priority===1&&globalThis.RaceDirector?.quiet())return;
 if(cue?.priority===1&&!fitsRadio(clips[key]?.duration/(+$('rate').value)))return;
 if(cue?.priority===1&&(lapReport||raceUpdates.has('pit_stop')||raceUpdates.has('position')||raceUpdates.has('grid'))&&clearStraight(f,1))return;
 if(cue&&cornerView.enabled()&&cornerView.focus()&&cue.zone!==cornerView.focus())return;
 if(cue&&drill?.n===cue.zone){
   if(drill.mode==='silent'||cue.priority===1&&drill.detail!=='detail'||
      cue.priority===2&&drill.detail==='minimal')return;
 }
 if(cue&&[2,4].includes(cue.priority))m.visualCue=cue;
 if(cue&&drill?.n===cue.zone){
   if(drill.mode==='tones'&&braking(cue)&&trainer.pulseReady(f,cue.zone,age)){
     const pulse={zone:cue.zone,step:3};
     speak({text:'Сигнал торможения',id:f.lid+cue.id,buffer:pulseBuffer(3),mono:f.mono,priority:4,ttl:.18,
       when:base+cue.wait,cue,age,pulse,lid:f.lid,seq:f.seq});
     return;
   }
 }
 const pulse=trainer.nextPulse;
 if(pulse&&(cue||priority))trainer.pulseRun=null;
 if(!cue&&pulse&&!priority){
   speak({text:'До торможения · '+(pulse.step===1?'1,2':'0,6')+' с',id:f.lid+pulse.id,
     priority:3,ttl:.12,when:base+pulse.wait,buffer:pulseBuffer(pulse.step),logKind:'coach',seq:f.seq,
     pulse,lid:f.lid,lap:f.lap,valid:()=>trainer?.locked&&trainer.lid===f.lid&&performance.now()-last<=180});
 }
 if(cue?.detailKey&&!$('important').checked){
   // Longer splits use the existing on-demand clips. Never wait for synthesis
   // in the telemetry loop or carry feedback into the next approach.
   const owner=trainer,keys=[cue.detailKey];
   const valid=()=>trainer===owner&&owner.locked&&!owner.wide&&!owner.exiting&&
     owner.before.time>=cue.target&&owner.before.time<=cue.target+2;
   enqueueAdvice(keys,'corner',guide.lines[key],f,valid,1500,null,
     {zone:cue.zone,deltaMs:cue.deltaMs,options:[{mask:2,keys}]});
   return;
 }
 if(cue&&clips[key])speak({text:key==='tiplong'?'Длинное торможение.':guide.lines[key],id:f.lid+cue.id,buffer:clips[key],mono:f.mono,priority:cue.priority,ttl:.18,
   when:base+cue.wait,cue,age,lid:f.lid,seq:f.seq});
}
navigator.mediaDevices?.addEventListener('devicechange',()=>{if(enabled){cancel(true,'device');recover()}});

const raceView=createRaceUI(false,()=>{if(guideSound)cancel(true,"stale");cornerView.update(null,trainer,"")},audioHidden);
let relayBanner,relayTimer;
function showRelayCue(m,f,age){
 const c=m.relayCue;
 const words={lift:['СБРОСЬ ГАЗ','СКИНЬ ГАЗ'],brake:['ТОРМОЗ','ГАЛЬМУЙ'],soft:['МЯГКО ТОРМОЗИ','ПЛАВНО ГАЛЬМУЙ'],
  release:['ОТПУСКАЙ ТОРМОЗ','ВІДПУСКАЙ ГАЛЬМО'],short:['ОТПУСКАЙ','ВІДПУСКАЙ'],
  gas:['ПЛАВНО ГАЗ','ПЛАВНО ГАЗ'],quick:['ГАЗ','ГАЗ'],full:['ПОЛНЫЙ ГАЗ','ПОВНИЙ ГАЗ']};
 if(!window.discordRemote?.coach()||!c||!Object.hasOwn(words,c.key)||m.state!=='running'||
    m.source!=='live'||f.lap!==c.lap||f.finished||m.pitStop?.active||f.pitActive||age>180){
   if(relayBanner)relayBanner.hidden=true;
   return;
 }
 if(!relayBanner){
   relayBanner=document.createElement('div');
   relayBanner.id='discordCue';
   relayBanner.style.cssText='position:absolute;top:19%;left:50%;transform:translateX(-50%);padding:.35em .8em;border-radius:.4em;background:#080b0ef5;font:bold min(6vw,6vh) Arial;white-space:nowrap;pointer-events:none;z-index:4';
   raceView.host.shadowRoot.append(relayBanner);
 }
 relayBanner.textContent=words[c.key][Number(document.documentElement.lang==='uk')];
 relayBanner.style.color=c.key==='lift'?'#ffb653':braking(c)?'#ff675e':'#bdff43';
 relayBanner.hidden=false;
 clearTimeout(relayTimer);
 relayTimer=setTimeout(()=>{relayBanner.hidden=true},190);
}
const drivePanel=DriverProfile.create(api,(f,valid)=>{
 if(!enabled||testing||blocked||priority||betweenCalls()||trainer?.quiet||audioHidden()||ctx?.state!=='running'||
    $('historyDialog').open||performance.now()-last>180)return false;
 const buffer=ctx.createBuffer(1,Math.floor(ctx.sampleRate*.075),ctx.sampleRate);
 const samples=buffer.getChannelData(0);
 for(let i=0;i<samples.length;i++)
  samples[i]=.25*Math.sin(2*Math.PI*1080*i/ctx.sampleRate)*Math.sin(Math.PI*i/samples.length);
 speak({id:'shift-'+f.seq,text:'Передача ↑',logKind:'system',priority:1,ttl:.12,
   sid:f.sid,lap:f.lap,seq:f.seq,buffer,valid});
 return true;
});
const strategyView=StrategyView.create(raceView,()=>openPanel('racePage'));
async function requestPlan(body){
 const response=await bounded(fetch(api+'strategy',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(body)}),5000);
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Расчёт занят');
 return data;
}
function announcePlan(key,f,valid,meta){
 const forecast=/^(fuelsoon|fuelnext)([0-9]*)$/.exec(key);
 if(forecast){
  const [,call,n]=forecast;
  const keys=n?['reach'+n,call]:[call];
  const label=(n?(Number(n)?'Запас кругов: '+n:'Запас меньше круга')+' · ':'')+
   (call==='fuelsoon'?'Заправка через два круга':'Заправка на следующем круге');
  return enqueueAdvice(keys,'strategy',label,f,valid,40000,undefined,
    {...meta,options:n?[{keys},{keys:[call],label:label.split(" · ").at(-1)}]:[{keys}]});
 }
 const label=key==='paceeco'?'По прогнозу экономить быстрее.':
   key==='pacepit'?'По прогнозу остановка быстрее.':
   key==='fuelcritical'?'Критический остаток топлива':
   key.startsWith('save')?'Экономия · '+(Number(key.slice(4))/10).toFixed(1)+' л/круг':
   'В боксы на этом круге'+(key==='box'?'':' · долить '+key.slice(3)+' л');
 return enqueueAdvice(key,'strategy',label,f,valid,20000,undefined,meta);
}
const strategyLive=StrategyLive.create(strategyView,requestPlan,announcePlan);
const cornerView=CornerView.create(raceView,()=>openPanel('coachPage'));
window.sendRadioIntent=code=>{
 if(!window.discordRemote?.active()||!radioFrame?.sid||ws?.readyState!==1||performance.now()-last>180)return false;
 send('intent:'+radioFrame.sid+':'+code);
 return true;
};
const pilotQuestions=createPilotQuestions();
const approach=Approach.create(enqueueAdvice);
document.addEventListener('cornerchange',()=>{
 if(trainer)trainer.pulseRun=null;
 if(current?.pulse||current?.logKind==='corner')cancel(true,'change');
 for(let i=adviceQueue.length-1;i>=0;i--)if(adviceQueue[i].logKind==='corner')adviceQueue.splice(i,1);
});
const economyCoach=createEconomyCoach([pitPanel.economy,...strategyView.economyPanels],
  (key,label,f,valid)=>enqueueAdvice(key,'strategy',label,f,valid,65000),
  (cfg,plan)=>strategyView.config()===cfg&&(!cfg||strategyLive.snapshot()?.revision===plan.revision));
window.addEventListener('offline',economyCoach.disconnect);
const fillSummary=document.createElement('p');
fillSummary.hidden=true;
raceView.q('fuelDetail').appendChild(fillSummary);
const refuelGuide=createRefuelGuide([pitPanel.refuel,fillSummary],call=>{
 if(!enabled||audioHidden()||testing)return;
 const {f,code,n,add,valid,revision,plan_id,id}=call,cfg=strategyView.config();
 const url=api+'audio/answer'+voiceQuery()+'&'+new URLSearchParams({sid:f.sid,code,n,add});
 queueUpdate({id:'fill-'+id,stopId:id,kind:'pit_entry',voice:selector.value,audio:true,
   seq:f.seq,sid:f.sid,lap:f.lap,priority:2,ttl:8,text:call.text,receivedAt:performance.now(),
   meta:{revision,plan_id,release(){}},load:()=>audioBuffer(url,5000),
   valid:()=>strategyView.config()===cfg&&performance.now()-last<=180&&valid()});
});
let projected=null,forecastLap=null,liveGap=null;
const updateRival=RaceTools.create();
// The estimate and the race clock are one observation. A shorter option may
// omit the clock, never the word "approximately" or the distance itself.
function finishCall(distance,serviceVoice,lang){
 if(!distance||![10,5,3,2,1].includes(distance.left))return null;
 const {left,timed,minutes,balance}=distance;
 const tr=(ru,uk,en)=>lang==='en'?en:lang==='uk'?uk:ru;
 const token=(timed?'estimate':'finish')+left;
 const label=!timed&&left===1?tr('Последний круг','Останнє коло','Final lap'):
   tr('До финиша','До фінішу','Laps to go')+' · '+(timed?'≈ ':'')+left;
 let keys=[token],text=label;
 if(timed&&Number.isInteger(minutes)&&minutes>0&&minutes<=1440){
  keys.unshift('timeleft'+minutes);
  text=minutes+tr(' мин',' хв',' min')+' · '+label;
 }else if(!timed&&serviceVoice&&left>=3){
  // Numeric range belongs to the combined fuel report.
  if(Number.isFinite(balance)&&!distance.uncertain){
   if(balance<0&&left===3){
    keys.push('finishsave');
    text+=' · '+tr('Экономь топливо','Заощаджуй пальне','Save fuel');
   }else if(balance>=0&&left===5){
    keys.push('finishok');
    text+=' · '+tr('Топлива хватит','Пального вистачить','Enough fuel');
   }
  }
 }
 const options=[{keys,label:text}];
 if(keys.length>1)options.push({keys:[token],label});
 return {keys,label:text,token,options};
}
let finishSession,finishPending,finishRetry=0;
const finishSpoken=new Set();
function finishFrame(m,f,age){
 finishPending=null;
 if(!enabled||testing||m.source!=='live'||state!=='running'||age>180||!f.sid||!(f.lap>0)||
    f.finished||f.pitActive||f.pitExit||f.offTrack||m.pitStop?.active||m.reversed||f.gear==='R'||
    audioHidden()||window.discordRemote?.active()||!roleAllowed({logKind:'engineer'}))return;
 if(f.sid!==finishSession){
  finishSession=f.sid;finishSpoken.clear();finishRetry=0;
 }
 const call=finishCall(FinishDistance.read(m),cockpit.serviceVoice(),document.documentElement.lang);
 if(!call)return;
 const lapKey='lap'+f.lap;
 if(f.nativeFinish){finishSpoken.add(lapKey);finishSpoken.add(call.token)}
 if(finishSpoken.has(lapKey)||finishSpoken.has(call.token))return;
 const stamp=finishPending=[f.sid,f.lap,call.keys.join('-')].join('/');
 if(adviceQueue.some(a=>a.meta?.finishCall)||current?.meta?.finishCall||
    performance.now()<finishRetry||!roleMix({logKind:'engineer'}).level)return;
 const valid=()=>finishPending===stamp&&radioFrame?.sid===f.sid&&radioFrame.lap===f.lap;
 // Without a learned profile the start/finish straight can end immediately after the line.
 const ready=seconds=>(trainer?.locked||(radioFrame?.t>=6&&radioFrame?.gas>=95&&seconds<=2.5))&&
   !lapReport&&!['grid','position','pit_entry','pit_stop','fuel','notice'].some(k=>raceUpdates.has(k))&&
   !adviceQueue.some(a=>a.urgent||a.logKind==='corner'||a.logKind==='question');
 const started=()=>{finishSpoken.add(call.token);finishSpoken.add(lapKey)};
 const meta={finishCall:true,finishFuel:!call.token.startsWith('estimate')&&call.keys.length>1,
   options:call.options,started};
 if(enqueueAdvice(call.keys,'engineer',call.label,f,valid,60000,ready,meta)!==false)
  finishRetry=performance.now()+1500;
}
function forecastFrame(m,f,age){
 const raw=m.source==='live'&&state==='running'?RadioRoad.forecast(f,trainer,age):null;
 const gap=liveGap=updateRival(m,trainer,raw,age);
 projected=trainer?gap?.ms:raw;
 if(!projected)return;
 const lang=({uk:1,en:2})[document.documentElement.lang]||0;
 const label=['Прогноз круга','Прогноз кола','Lap estimate'][lang]+' · '+fmt(Math.round(projected/100)*100).slice(0,-2);
 m.forecast=label;
 m.estimatedLap=projected;
 const rival=()=>!globalThis.RaceDirector?.quiet()&&ghostSwitch.checked&&!$('important').checked&&cockpit.frequency()>0&&weather.surface==='dry';
 if(gap?.best&&rival()){
  m.rivalGap=(gap.diff>0?'+':gap.diff<0?'−':'')+Math.abs(gap.diff/1000).toFixed(2);
  const owner=trainer;
  const valid=()=>rival()&&owner===trainer&&radioFrame?.lid===f.lid&&liveGap?.key===gap.key&&
    radioFrame.sid===f.sid&&!lapReport&&!raceUpdates.size&&performance.now()-last<=180;
  const ready=sec=>fitsRadio(sec+.6)&&clearStraight(radioFrame,sec+.6+speechGap);
  if(gap.available&&valid()&&!priority&&!adviceQueue.length&&
     performance.now()-lastRadio>=cockpit.frequency()*1000&&ready(1.5)){
   const title=['К эталону','До еталона','Reference gap'][lang]+' · '+m.rivalGap;
   if(enqueueAdvice(gap.key,'corner',title,f,valid,1300,ready,{rival:true})!==false)gap.mark();
  }
 }
 const allowed=()=>!globalThis.RaceDirector?.quiet()&&cockpit.frequency()>0&&!$('important').checked&&weather.surface==='dry';
 if(!gap?.stable||!trainer||forecastLap===f.lid||!allowed()||f.t<projected*.00055||lapReport||
    raceUpdates.size||adviceQueue.length||performance.now()-lastRadio<cockpit.frequency()*1000||
    !clearStraight(f,4))return;
 const n=Math.round(projected/100)/10,owner=trainer;
 const valid=()=>allowed()&&trainer===owner&&radioFrame?.lid===f.lid&&projected!=null&&
   Math.abs(projected-n*1000)<350&&!lapReport&&!raceUpdates.size;
 const url=api+'audio/answer'+voiceQuery()+'&'+new URLSearchParams({sid:f.sid,code:'forecast',n});
 if(enqueueAdvice('forecast','engineer',label,f,valid,5000,()=>clearStraight(radioFrame,4),
    {forecast:true,load:()=>audioBuffer(url,4500)})!==false)forecastLap=f.lid;
}
let reviewing=null;
function reviewFrame(m,f,age){
 const fresh=m.source==='live'&&state==='running'&&age<=180&&f.lid;
 cornerView.update(fresh&&trainer?.locked?f:null,trainer,trainer?trackTitle(guide):'');
 if(!trainer||!cornerView.enabled()){if(reviewing)cornerView.clear();reviewing=null;return}
 if(f.finished&&reviewing&&!reviewing.end&&f.lap===reviewing.lap+1){
   f={...f,sid:reviewing.sid,lid:'finish-'+reviewing.lid};
 }else if(f.finished)return;
 if(!fresh&&!f.finished)return;
 if(reviewing?.lid===f.lid)return;
 const prev=reviewing,lap=reviewing={end:f.finished,lid:f.lid,sid:f.sid,car:f.car,lap:f.lap,mode:progressSwitch.checked?'speed':'stable'};
 if(!prev||prev.sid!==f.sid||prev.car!==f.car||prev.lap+1!==f.lap){cornerView.clear();return}
 const valid=()=>reviewing===lap&&!!trainer&&cornerView.enabled();
 async function request(attempt){
   if(!valid())return;
   try{
     const r=await get('corners?lid='+encodeURIComponent(prev.lid)+'&mode='+prev.mode);
     if(!valid())return;
     if(r.waiting)throw Error();
     if(r.sid!==lap.sid||r.lid!==prev.lid||r.car!=null&&r.car!==lap.car)return;
     if(r.input!==cornerView.input())return;
     cornerView.show(r);
     pilotQuestions.review?.(r,lap);
     if(lap.end||r.surface!==weather.surface||r.mode!==lap.mode||r.reference!==guide.reference)return;
     const cost=row=>'chain_first' in row?(row.chain_loss_ms??0):(row.pair_loss_ms??row.loss_ms);
     const worst=r.rows?.filter(row=>row.kind==='corner'&&cost(row)>0&&!row.reason&&row.quality>=.6&&!r.reason&&r.quality>=.6&&row.ms>0&&row.ref_ms>0)
       .sort((a,b)=>cost(b)-cost(a))[0];
     Object.assign(lap,{lossZone:worst?.n,ref:r.reference,surface:r.surface});
     approach.load(r,lap,()=>valid()&&r.input===cornerView.input()&&r.surface===weather.surface&&guide.reference===r.reference);
   }catch{if(attempt<3)setTimeout(()=>request(attempt+1),1400)}
 }
 setTimeout(()=>request(0),1500);
}
// Non-urgent clips wait for a clear straight. Only the server can supply audio.
const adviceQueue=[];
let criticalClip;
function primeFuel(){
 if(!enabled||!strategyView.config()||criticalClip?.query===voiceQuery())return;
 const clip=criticalClip={query:voiceQuery()};
 clip.audio=audioBuffer(api+'audio/cue-fuelcritical'+clip.query,8000)
   .catch(()=>{if(criticalClip===clip)criticalClip=null;return null});
}
function joinAdvice(buffers){
 if(buffers.length===1)return buffers[0];
 const gap=Math.round(ctx.sampleRate*.045);
 const result=ctx.createBuffer(1,buffers.reduce((n,b)=>n+b.length+gap,-gap),ctx.sampleRate);
 let at=0;
 for(const b of buffers){
  result.copyToChannel(b.getChannelData(0),0,at);
  at+=b.length+gap;
 }
 return result;
}
function enqueueAdvice(key,kind,text,f,valid,life=15000,ready,meta){
 if(!enabled||!f?.sid||state!=='running'||audioHidden())return false;
 if(!roleAllowed({logKind:kind}))return false;
 if(!cockpit.serviceVoice()&&serviceMessage({logKind:kind}))return false;
 const keys=Array.isArray(key)?key:[key];
 if(!keys.length)return;
 const item={ready,meta,id:keys.join('-')+'-'+Date.now(),logKind:kind,text,seq:f.seq,lap:f.lap,sid:f.sid,
   generation,query:voiceQuery(voiceRole({logKind:kind})),valid,receivedAt:performance.now(),priority:2};
 if(!Number.isFinite(life)||life<=0)return false;
 item.deadline=item.receivedAt+life;
 // Pedals bypass this queue. Rank is independent of Web Audio interruption priority.
 item.urgent=key==='fuelcritical';
 if(item.urgent)item.priority=3;
 item.rank=item.urgent?1:kind==='corner'?2:kind==='question'?3:kind==='study'?5:4;
 item.event_id=[generation,f.sid,f.lap,kind,keys.join('/')].join(':');
 item.session_id=f.sid;item.zone=f.dynamics?.zone??null;
 item.created_at=item.receivedAt;item.expires_at=item.deadline;item.source=kind;
 for(let i=adviceQueue.length-1;i>=0;i--){
  const old=adviceQueue[i];
  if(old.deadline<=item.receivedAt||old.generation!==generation||old.sid!==f.sid||
     old.lap!==f.lap||old.failed||(old.event_id===item.event_id&&!old.valid())){
   adviceQueue.splice(i,1);logVoice(old,'skip','superseded');
  }else if(old.event_id===item.event_id)return false;
 }
 if(adviceQueue.length>=6){
  let index=adviceQueue.length-1;
  while(index>=0&&(adviceQueue[index].urgent||adviceQueue[index].rank<item.rank))index--;
  if(index<0)return false;
  const [old]=adviceQueue.splice(index,1);
  logVoice(old,'skip','superseded');
 }
 adviceQueue.push(item);
 adviceQueue.sort((a,b)=>a.rank-b.rank||a.receivedAt-b.receivedAt);
 const load=k=>meta?.load?meta.load():item.urgent&&criticalClip?.query===item.query?criticalClip.audio:
   clips[k]&&kind==='corner'?Promise.resolve(clips[k]):audioBuffer(api+'audio/cue-'+k+item.query,8000);
 const pieces=new Map();
 const choices=meta?.options||[{keys}];
 const readyOptions=()=>choices.filter(o=>o.keys.every(key=>pieces.has(key)))
   .map(o=>({...o,buffer:joinAdvice(o.keys.map(key=>pieces.get(key)))}));
 Promise.all(keys.map(async k=>{
  const b=await load(k).catch(()=>null);
  if(!b||!adviceQueue.includes(item)||item.query!==voiceQuery(voiceRole(item)))return;
  if(kind==='strategy'&&!valid())return;
  pieces.set(k,b);
  if(!meta?.finishCall)item.options=readyOptions();
 })).then(()=>{
  // Wait for the fuel/time fragment before considering the short fallback.
  if(meta?.finishCall&&adviceQueue.includes(item))item.options=readyOptions();
 }).catch(()=>{item.failed=true}).finally(()=>{
  if(!item.options?.length)item.failed=true;
 });
}
let stoppedReview=null;
function stopReview(m,f,age){
 const token=m.debrief;
 const allowed=token&&m.source==='live'&&state==='running'&&trainer&&enabled&&
   !window.discordRemote?.active()&&!f.finished&&!f.pitActive&&!m.pitStop?.active&&
   f.speed<=.5&&f.gas<=2&&f.sid&&f.lid;
 const key=allowed?[token,f.sid,f.lid,roleVoice('coach')].join('/'):null;
 if(stoppedReview?.key!==key){
  if(current?.debrief)cancel(true,'change');
  stoppedReview=key?{key,index:0,retry:0}:null;
 }
 const run=stoppedReview;
 if(!run||!roleMix({kind:'coach_tip'}).level||age>180||run.loading||performance.now()<run.retry||blocked||testing||
    audioHidden()||$('historyDialog').open||priority||betweenCalls())return;
 const path='audio/debrief'+voiceQuery('coach')+'&stop='+encodeURIComponent(token);
 const i=run.index;
 if(run.items&&i>=run.items.length)return;
 if(!run.items||run.loaded!==i){
  run.loading=true;
  const request=run.items?audioBuffer(api+path+'&part='+i,12000).then(buffer=>{
   run.buffer=buffer;run.loaded=i;
  }):get(path).then(items=>run.items=items);
  request.catch(()=>run.retry=performance.now()+1500).finally(()=>run.loading=false);
  return;
 }
 speak({id:'review-'+token+'-'+i,kind:'coach_tip',text:run.items[i],priority:2,
        sid:f.sid,lap:f.lap,ttl:1,buffer:run.buffer,debrief:run,resumeAt:0,
        valid:()=>run===stoppedReview&&performance.now()-last<=180});
}
let exerciseClip=null;
function playExercise(p,f,age){
 if(!p||p.waiting||p.status==='paused'||p.status==='done'&&p.completedSid!==f.sid||!trainer||!enabled||state!=='running'||f.finished||
    !roleMix({kind:'coach_tip'}).level||
    confirmed!==f.lid||!f.lid||guide.car!==p.car||p.car!==f.car||
    (guide.trackId||guide.reference)!==p.trackId||window.discordRemote?.active())return;
 const query=voiceQuery('coach'),key=[f.sid,p.revision,query].join('/');
 if(exerciseClip?.key!==key){
  exerciseClip={key,retry:0};
 }
 const clip=exerciseClip;
 if(clip.sent||clip.loading||performance.now()<clip.retry)return;
 if(!clip.buffer){
  clip.loading=true;
  audioBuffer(api+'audio/exercise'+query+'&revision='+p.revision,8000)
   .then(buffer=>clip.buffer=buffer).catch(()=>clip.retry=performance.now()+5000)
   .finally(()=>clip.loading=false);
  return;
 }
 if(age>180||!trainer.locked||priority||blocked||testing||audioHidden()||$('historyDialog').open||
    !fitsRadio(clip.buffer.duration/(+$('rate').value)+.5)||!canCallBrief(f,clip.buffer.duration/(+$('rate').value)+.5))return;
 clip.sent=true;
 const uk=document.documentElement.lang==='uk',goal=p.goals[p.index];
 const text=goal?'План · поворот '+goal.n:(uk?'План виконано':'План выполнен');
 speak({id:'plan-'+p.revision,kind:'coach_tip',exercise:p.revision,sid:f.sid,lap:f.lap,
        text,priority:2,buffer:clip.buffer,ttl:.6});
}
function playAdvice(m,f,age){
 for(let i=adviceQueue.length-1;i>=0;i--){
  const a=adviceQueue[i];
  if(a.failed||!enabled||state!=='running'||f.finished||a.sid!==f.sid||a.lap!==f.lap||
     f.pitActive||a.generation!==generation||!roleAllowed(a)||a.query!==voiceQuery(voiceRole(a))||
     performance.now()>a.deadline||((age>180||!a.valid())&&!a.meta?.keep?.())){
   adviceQueue.splice(i,1);
   logVoice(a,'skip',age>180?'stale':!a.valid()?'superseded':a.failed?'missing':'expired');
  }
 }
 if(age>180||priority||testing||blocked||trainer?.quiet||f.brake>5||audioHidden()||$('historyDialog').open)return;
 for(const a of adviceQueue){
  const corner=a.logKind==='corner';
  if(!a.urgent&&!a.meta?.finishCall&&(corner||a.meta?.forecast||a.logKind==='strategy')&&
     globalThis.RaceDirector?.quiet())continue;
  if(corner&&!trainer?.locked)continue;
  if(!a.urgent&&(f.gas<35||f.speed<35))continue;
  if(age>180||!a.valid())continue;
  for(const {buffer,mask,label,keys} of a.options||[]){
   const fuelRange=a.logKind==='strategy'&&keys?.some(k=>/^reach[0-9]+$/.test(k));
   if(fuelRange&&fuelHeard(a))continue;
   const seconds=buffer.duration/(+$('rate').value);

   const longRadio=!a.urgent&&(corner||a.meta?.forecast||a.meta?.finishCall||a.logKind==='question'||a.logKind==='strategy'||seconds>2);
   if(!fitsRadio(seconds)||longRadio&&!clearStraight(f,seconds+speechGap))continue;
   if(a.ready&&!a.ready(seconds,mask))continue;
   adviceQueue.splice(adviceQueue.indexOf(a),1);
   speak({...a,fuelRange,text:label||a.text,parts:mask,buffer,longRadio,ttl:(a.deadline-performance.now())/1000});
   return;
  }
 }
}
raceView.onHeat=(indices,f)=>{
 const mask=indices.reduce((bits,i)=>bits|(1<<i),0);
 const names=['передняя левая','передняя правая','задняя левая','задняя правая'];
 enqueueAdvice('heat'+mask,'heat','Перегрев · '+indices.map(i=>names[i]).join(', '),f,
   ()=>raceView.heatValid(indices));
};
const compounds=createCompoundControls(raceView.q('stint'));
$('weather').addEventListener('click',e=>{if(e.target.dataset.surface)compounds.surface(e.target.dataset.surface)});
const openRace=$('openRace');
let previousFocus,oldOverflow,oldBodyOverflow,wasFullscreen;
function closeRace(){
 if(raceView.host.hidden)return;
 if(panel.open)dismissPanel();
 raceView.host.hidden=true;
 paintTrack();
 document.documentElement.style.overflow=oldOverflow;
 document.body.style.overflow=oldBodyOverflow;
 for(const el of document.querySelectorAll('body > header,body > main,body > #installation'))el.inert=false;
 if(!wasFullscreen&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
 (previousFocus||openRace).focus({preventScroll:true});
}
const panel=$('raceSettings');
const tabs=[...panel.querySelectorAll('.panelTabs button')];
const moved=[];
let configOpen=false;
function section(id){

 for(const tab of tabs){
  const page=$(tab.getAttribute('aria-controls'));
  page.hidden=page.id!==id;
  tab.setAttribute('aria-pressed',String(!page.hidden));
 }
 $('panelBody').scrollTop=0;
}
for(const tab of tabs)tab.onclick=()=>section(tab.getAttribute('aria-controls'));
function moveControl(id,target){
 const control=$(id),slot=document.createComment(id);
 control.before(slot);$(target).append(control);
 moved.push([control,slot]);
}
function openPanel(id,selector){
 if(panel.open)return;
 configOpen=$('config').open;
 // Move the live controls, keeping their listeners, voice selection and timing.
 for(const [control,target] of [['config','audioPage'],['training','coachPage'],
     ['candidate','referenceSlot'],['info','diagnostics'],['diag','diagnostics'],['telemetry','diagnostics'],['voiceJournal','diagnostics'],['directTest','diagnostics']])
  moveControl(control,target);
 if(licenseState){
  moveControl('licenseCard','racePage');
  $('dataUsage').before($('licenseCard'));
 }
 $('coachPage').prepend($('training'));
 $('config').open=true;
 $('noProfile').hidden=!!guide;
 $('panelFull').hidden=!document.fullscreenEnabled;
 txt('panelFull',document.fullscreenElement?'Выйти из полного экрана':'Полный экран');
 TeamPanel.mount();
 ApexControls.open();
 syncRaceVoice();
 section(raceView.apex6?'racePage':id);
 panel.showModal();
 openVision();
 if(raceView.apex6)ApexControls.mobile(id,selector);
}
let vision=null;
function openVision(){
 if(!vision&&window.Vision)vision=Vision.create();
}
function restorePanel(){
 vision?.stop();
 telemetry.close();
 if(!moved.length)return;
 ApexControls.close();TeamPanel.restore();
 for(const [control,slot] of moved.reverse())slot.replaceWith(control);
 moved.length=0;
 $('config').open=configOpen;
}
function dismissPanel(){
 panel.close();
 restorePanel();
}
panel.oncancel=e=>{if(!e.defaultPrevented){e.preventDefault();dismissPanel()}};
panel.onclose=()=>{if(!panel.open)restorePanel()};
panel.onclick=e=>{
 if(e.target!==panel)return;
 const b=panel.getBoundingClientRect();
 if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dismissPanel();
};
$('dismissPanel').onclick=$('backToRace').onclick=dismissPanel;
$('panelVoice').onclick=()=>$('voice').onclick();
$('panelTyres').onclick=()=>raceView.q('detail').showModal();
$('panelHistory').onclick=()=>$('history').onclick();
$('panelFull').onclick=()=>{dismissPanel();raceView.q('full').click()};

raceView.q('quickCoach').onclick=startCoach;
raceView.q('toggle').onclick=()=>openPanel('audioPage');
raceView.q('menu').onclick=()=>openPanel('racePage');
raceView.q('ask31').onclick=()=>{
 openPanel('racePage');
 $('askPanel').open=true;
 $('askPanel').querySelector('summary').focus();
 $('askPanel').scrollIntoView({block:'center'});
};
raceView.q('waitAction31').onclick=()=>{
 if(raceView.q('wait31').dataset.finish==='yes')$('history').onclick();
 else openPanel('racePage');
};
openRace.onclick=()=>{
 if($('live').hidden||!raceView.host.hidden)return;
 previousFocus=$('live').contains(document.activeElement)?document.activeElement:openRace;
 oldOverflow=document.documentElement.style.overflow;
 oldBodyOverflow=document.body.style.overflow;
 wasFullscreen=!!document.fullscreenElement;
 document.documentElement.style.overflow=document.body.style.overflow='hidden';
 for(const el of document.querySelectorAll('body > header,body > main,body > #installation'))el.inert=true;
 raceView.host.hidden=false;
 raceView.refresh();
 if(raceView.apex6?.enabled())raceView.apex6.focus();else raceView.q('toggle').focus({preventScroll:true});
};

function syncRaceVoice(){
 if(window.discordRemote?.active()){
  for(const id of ['voice','panelVoice'])txt(id,'Discord · PS5');
  $('panelVoice').setAttribute('aria-pressed','true');
  raceView.q('restoreSound').hidden=true;
  const b=raceView.q('raceVoice');
  b.setAttribute('aria-pressed','true');b.setAttribute('aria-label','Discord · PS5');
  raceView.q('waves').setAttribute('d','M17 8Q21 12 17 16M20 5Q27 12 20 19');
  return;
 }
 txt('voice',blocked?'Вернуть звук':enabled?'■ Выключить голос':'▶ Включить голос');
 txt('panelVoice',blocked?'Вернуть звук':enabled?'Выключить голос':'Включить голос');
 $('panelVoice').setAttribute('aria-pressed',String(enabled));
 raceView.q('restoreSound').hidden=!blocked;
 const button=raceView.q('raceVoice');
 button.setAttribute('aria-pressed',String(enabled));
 button.setAttribute('aria-label',blocked?'Вернуть звук':enabled?'Выключить голос':'Включить голос');
 raceView.q('waves').setAttribute('d',enabled?'M17 8Q21 12 17 16M20 5Q27 12 20 19':'M17 9L23 15M23 9L17 15');
}
raceView.q('restoreSound').onclick=()=>recover(true);
raceView.q('raceVoice').onclick=()=>$('voice').onclick();
const versionLabel=document.createElement('small');
versionLabel.textContent='Apex Radio · v'+document.querySelector('meta[name="app-version"]').content;
raceView.q('tools').appendChild(versionLabel);
$('diagnostics').appendChild(versionLabel.cloneNode(true));
HomecatLocale.add('Вид пульта|Вигляд пульта\nПрежний вид|Попередній вигляд');
HomecatLocale.addEnglish('Вид пульта|Remote layout\nПрежний вид|Legacy view');
HomecatLocale.start(raceView.host.shadowRoot);
cockpit=Cockpit.create({
 view:raceView,telemetry,muteService,reasonNames:reasons,test:check,
 quiet:()=>{pilotQuestions.stop();disableCoach();if(enabled)setVoice(false)},
 state:()=>({online:ws?.readyState===1,
   running:['running','pause','stale'].includes(state)&&radioFrame?.lap>0&&!radioFrame.finished,
   audio:!enabled&&!testing?'off':blocked?'blocked':ctx?.state||'off'})
});
const refreshPresets=RacePresets.mount(()=>({identity,f:radioFrame,
 locked:['running','stale'].includes(state)&&!radioFrame?.finished}),prefs);
setInterval(()=>{if(panel.open&&$('presetBox').open)refreshPresets()},1000);
window.addEventListener('discord-state',()=>{renderMode();syncRaceVoice();syncCoach()});
if(window.Apex6)raceView.apex6=Apex6({
 view:raceView,get,prefs,identity:()=>identity,
 history:()=>$('history').click(),discord:()=>!!(window.discordRemote?.active()||window.mobileDelay>0),
 open:(page,selector)=>openPanel(page,selector)
});
start();

// Settings travel separately from server data. Never copy cookies or pairing.
const prefKey=/^(hc80\.(?:apex6\.page$|pairs\.v1|radioEffect|radioBeep|backgroundVoice|cockpit\.v1\.(?:active|training|engineer|endurance))|uiLanguage|engineerVoice|coachVoice|spotterVoice|engineerRole|spotterRole|(?:engineer|coach|spotter)(?:Level|Radio)|volume|rate|important|adaptive|coachProgress|autoReaction|ghostVoice|trimBrake|trimGas|car-\d+|track-[a-f0-9]+|hc80\.(?:tyre|heatVoice|showSlip|corners|vision\.profile|strategy\.templates)\.v1[\w.-]*)$/;
$('exportPrefs').onclick=()=>{
 const items=Object.fromEntries(Object.keys(localStorage).filter(k=>prefKey.test(k)).map(k=>[k,prefs.getItem(k)]));
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([JSON.stringify({format:'homecat-1',items})],{type:'application/json'}));
 link.download='homecat-settings.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
$('loadPrefs').onclick=()=>$('importPrefs').click();
$('importPrefs').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;
 e.target.value='';
 try{
   if(file.size>512000||state==='running')throw Error();
   const {format,items}=JSON.parse(await file.text());
   if(format!=='homecat-1'||!items||Array.isArray(items)||typeof items!=='object')throw Error();
   const entries=Object.entries(items);
   for(const [k,v] of entries){
     if(!prefKey.test(k)||typeof v!=='string')throw Error();
     if(k==='hc80.strategy.templates.v1'&&!Array.isArray(JSON.parse(v)))throw Error();
   }
   if(!confirm(HomecatLocale.translate('Заменить настройки из файла и перезапустить приложение?')))return;
   const prefix='hc80.cockpit.v1.';
   const active=items[prefix+'active']||prefs.getItem(prefix+'active')||'training';
   if(!['training','endurance','engineer'].includes(active))throw Error();
   const profileKey=prefix+active;
   // Older exports only carried the three global settings.
   if(!Object.hasOwn(items,profileKey)&&['uiLanguage','volume','important'].some(k=>Object.hasOwn(items,k))){
    let profile;
    try{profile=JSON.parse(prefs.getItem(profileKey))}catch{}
    if(!profile||typeof profile!=='object'||Array.isArray(profile))profile={};
    if(['uk','ru','en'].includes(items.uiLanguage))profile.language=items.uiLanguage;
    if(items.volume?.trim()&&+items.volume>=0&&+items.volume<=1)profile.volume=+items.volume;
    if(['true','false'].includes(items.important))profile.important=items.important==='true';
    entries.push([profileKey,JSON.stringify(profile)]);
   }
   for(const [k,v] of entries)localStorage.setItem(k,v);
   // Tab-local overrides must not mask the settings just restored.
   if(entries.some(([k])=>k.startsWith(prefix))){
    try{
     for(const key of ['active','training','engineer','endurance','language'])sessionStorage.removeItem(prefix+key);
    }catch{}
   }
   location.reload();
 }catch{txt('prefsNote','Импорт недоступен. Выйдите из заезда и проверьте файл.')}
};

HomecatDataUsage.mount($('dataUsage'), {recent, busy:()=>['running','pause','stale'].includes(state)});

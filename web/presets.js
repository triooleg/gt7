'use strict';
const RacePresets=(()=>{
 const modes={
  qualifying:[true,true,'0','minimal'],race:[false,false,'60','normal'],
  practice:[true,false,'35','detail'],endurance:[false,false,'120','detail']
 };
 const fields=['coachProgress','important','frequency29','detail29','autoReaction','serviceVoice','trimBrake','trimGas'];
 function preset(name){
  return Object.fromEntries(modes[name].map((v,i)=>[fields[i],v]));
 }
 function key(identity,f){
  return identity?.trackName&&f?.sid&&identity.id===f.sid&&identity.car===f.car&&f.car>0?
   JSON.stringify([f.car,identity.trackName]):null;
 }
 function valid(p){
  return p&&['coachProgress','important','autoReaction','serviceVoice'].every(k=>typeof p[k]==='boolean')&&
   ['0','35','60','120'].includes(p.frequency29)&&['normal','minimal','detail'].includes(p.detail29)&&
   ['trimBrake','trimGas'].every(k=>typeof p[k]==='string'&&String(+p[k])===p[k]&&+p[k]>=-200&&+p[k]<=350&&+p[k]%25===0);
 }
 function mount(context,store){
  const q=id=>document.getElementById(id),storage='hc80.pairs.v1';
  const text=(ru,uk)=>document.documentElement.lang==='uk'?uk:document.documentElement.lang==='en'?HomecatLocale.translate(ru):ru;
  let notice=['',''];
  function say(...args){
   notice=args;
   q('presetStatus').textContent=text(...notice);
  }
  let shownPair=null;
  function read(){
   try{const data=JSON.parse(store.getItem(storage));if(data&&typeof data==='object'&&!Array.isArray(data))return data}catch{}
   return {};
  }
  function refresh(){
   const {identity,f,locked}=context(),id=key(identity,f),saved=id&&valid(read()[id]);
   if(shownPair!==id)say('','');
   shownPair=id;
   q('presetPair').textContent=id?(identity.carName||'#'+f.car)+' · '+identity.trackName:
    text('Для сохранения нужна распознанная трасса и машина','Для збереження потрібні розпізнана траса та авто');
   q('presetSave').disabled=!id;
   q('presetRestore').disabled=!saved||locked;
   q('presetForget').disabled=!saved;
   q('presetUse').disabled=locked;
   q('presetLock').hidden=!locked;
   q('presetDiscord').hidden=!window.discordRemote?.active();
  }
  function apply(data){
   if(context().locked)return refresh();
   for(const k of fields){
    if(!Object.hasOwn(data,k))continue;
    const el=q(k),prop=el.type==='checkbox'?'checked':'value';
    if(el[prop]===data[k])continue;
    el[prop]=data[k];
    el.dispatchEvent(new Event(k.startsWith('trim')||k==='important'?'input':'change',{bubbles:true}));
   }
   say('Применено на телефоне','Застосовано на телефоні');
   refresh();
  }
  q('presetUse').onclick=()=>apply(preset(q('presetChoice').value));
  q('presetDiscord').onclick=()=>window.discordRemote.open();
  function update(action){
   const {identity,f}=context(),id=key(identity,f),all=read();
   // A new telemetry frame may arrive between rendering a name and the tap.
   if(!id||shownPair!==id){
    refresh();
    say('Заезд изменился. Проверь машину и трассу.','Заїзд змінився. Перевір авто й трасу.');
    return;
   }
   if(action==='restore')return valid(all[id])&&apply(all[id]);
   if(action==='save'){
    all[id]=Object.fromEntries(fields.map(k=>[k,q(k).type==='checkbox'?q(k).checked:q(k).value]));
   }else delete all[id];
   if(!store.setItem(storage,JSON.stringify(all)))say('Ошибка сохранения','Помилка збереження');
   else if(action==='save')say('Профиль сохранён','Профіль збережено');
   else say('Профиль удалён','Профіль видалено');
   refresh();
  }
  q('presetSave').onclick=()=>update('save');
  q('presetRestore').onclick=()=>update('restore');
  q('presetForget').onclick=()=>update('forget');
  q('presetBox').ontoggle=()=>{say('','');refresh()};
  window.addEventListener('discord-state',refresh);
  new MutationObserver(()=>{
   refresh();
   q('presetStatus').textContent=text(...notice);
  }).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  return refresh;
 }
 return {mount,key,preset,valid};
})();
if(typeof module!=='undefined')module.exports=RacePresets;

'use strict';
(()=>{
 const labels=`
Радио заезда|Радіо заїзду
Скачать MP3|Завантажити MP3
Записи нет|Запису немає
Идёт запись|Триває запис
Подготовка файла|Підготовка файлу
Удалить запись|Видалити запис
Удалить MP3 этого заезда с минисервера? Круги и телеметрия сохранятся.|Видалити MP3 цього заїзду з мінісервера? Кола й телеметрія збережуться.
Запись удалена|Запис видалено
Запись уже недоступна|Запис уже недоступний
Не удалось удалить запись. Попробуйте ещё раз.|Не вдалося видалити запис. Спробуйте ще раз.
`;
 function status(s){
  if(s.audioActive)return s.ended?'Подготовка файла':'Идёт запись';
  if(!s.ended||!Number.isSafeInteger(s.audioBytes)||s.audioBytes<=0)return 'Записи нет';
  return '';
 }
 async function remove(url,send=fetch){
  const result=await send(url,{method:'DELETE',cache:'no-store',credentials:'same-origin',redirect:'error'});
  if(result.status===404)return 'Запись уже недоступна';
  if(!result.ok||(await result.json()).ok!==true)throw Error('delete');
  return 'Запись удалена';
 }
 if(typeof module!=='undefined')module.exports={status,remove};
 if(typeof window==='undefined')return;
 window.HomecatLocale.add(labels);
 window.raceAudioControls=(div,s,api)=>{
  const panel=document.createElement('section');
  panel.className='race-audio';
  const title=document.createElement('h3'),message=document.createElement('p');
  title.textContent='Радио заезда';
  message.setAttribute('role','status');
  panel.append(title,message);
  div.append(panel);
  const state=status(s);
  if(state){
   message.textContent=state;
   if(s.ended&&!s.audioActive)return;
   // The session list may predate the final MP3 upload. Only poll this open card.
   const dialog=panel.closest('dialog');
   const visible=()=>panel.isConnected&&(!dialog||dialog.open);
   async function refresh(){
    if(!visible())return;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
    let retry=2500;
    try{
     const response=await fetch(api+'sessions?id='+encodeURIComponent(s.id),{
      cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal
     });
     if(!visible()||response.status===401||response.status===403)return;
     if(!response.ok)throw Error('session');
     const row=(await response.json()).find(x=>x.id===s.id);
     if(!visible())return;
     if(!row){message.textContent='Запись уже недоступна';return}
     Object.assign(s,{ended:row.ended,audioActive:row.audioActive,audioBytes:row.audioBytes});
     if(s.ended&&!s.audioActive){
      const holder=document.createDocumentFragment();
      window.raceAudioControls(holder,s,api);
      panel.replaceWith(holder);
      return;
     }
     message.textContent=status(s);
     if(!s.audioActive&&!s.audioBytes)return;
    }catch{retry=6000}
    finally{clearTimeout(timer)}
    if(visible())setTimeout(refresh,retry);
   }
   refresh();
   return;
  }
  const url=api+'sessions/'+encodeURIComponent(s.id)+'/audio';
  message.textContent=HomecatDataUsage.size(s.audioBytes);
  const link=document.createElement('a'),button=document.createElement('button');
  link.textContent='Скачать MP3';
  link.href=url;
  link.download='Apex-Radio-'+s.id+'.mp3';
  button.type='button';
  button.textContent='Удалить запись';
  panel.append(link,button);
  button.onclick=async()=>{
   if(button.disabled||!confirm(HomecatLocale.translate('Удалить MP3 этого заезда с минисервера? Круги и телеметрия сохранятся.')))return;
   button.disabled=true;
   panel.querySelector('[role=alert]')?.remove();
   try{
    const notice=await remove(url);
    s.audioBytes=0;
    link.remove();
    button.remove();
    message.textContent=notice;
   }catch{
    button.disabled=false;
    const warning=document.createElement('p');
    warning.setAttribute('role','alert');
    warning.textContent='Не удалось удалить запись. Попробуйте ещё раз.';
    panel.append(warning);
   }
  };
 };
})();

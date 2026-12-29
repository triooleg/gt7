'use strict';
window.Vision=(()=>{
  const regions={
    position:'Текущая позиция',gap:'Интервал',fuel_map:'Топливная карта',tcs:'TCS',bias:'Баланс тормозов',
    'tyre:FL':'Шина · передняя левая','tyre:FR':'Шина · передняя правая',
    'tyre:RL':'Шина · задняя левая','tyre:RR':'Шина · задняя правая',
    rain:'Радар осадков','radar:left':'Боковой радар · слева','radar:right':'Боковой радар · справа',
    leader_pit:'Статус пит-стопа лидера'
  };
  const storage='hc80.vision.profile.v1',maxBytes=512*1024;
  const valid=r=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite)&&r[0]>=0&&r[1]>=0&&
    r[2]>0&&r[3]>0&&r[0]+r[2]<=1&&r[1]+r[3]<=1&&r[2]*r[3]<=.2;
  function create(){
    const root=document.createElement('details');
    root.id='vision';
    root.innerHTML=`
    <style>
     #vision{margin:12px 0;line-height:1.4}
     #vision video,#vision canvas{display:block;width:100%;height:auto;max-height:none;background:#06090c}
     #vision canvas{touch-action:none;cursor:crosshair}
     #vision label:not(.check){display:grid;gap:4px;margin:8px 0;min-width:0}
     #vision input:not([type=checkbox]),#vision select{width:100%;min-width:0;background:#0b1015;
       border:1px solid #39434d;color:white;font:16px Arial;padding:8px;border-radius:9px}
     #vision summary,#vision input,#vision button,#vision select,#vision label{min-height:44px}
     #vision button{margin:4px 0;width:100%}
     #vision button:disabled{opacity:.55}
     #visionStage{position:relative}
     #visionBox{position:absolute;border:2px solid #bdff43;background:#bdff4326;pointer-events:none}
     #vision #visionStatus{color:#ffd18a}
    </style>
    <summary>GT7 Vision · прототип</summary>
    <p>Только локальная калибровка. Распознавание и голос отключены. Видео и кадры не отправляются на сервер.</p>
    <p>Выберите свою запись с видимым HUD без имён и чатов. Найдите нужный момент и зафиксируйте кадр.</p>
    <label>Локальное видео<input id="visionFile" type="file" accept="video/mp4,video/webm,video/ogg"></label>
    <video id="visionVideo" muted playsinline controls disablepictureinpicture disableremoteplayback hidden></video>
    <button id="visionFreeze" disabled>Контрольный кадр</button>
    <div id="visionEditor" hidden>
     <p id="visionSize"></p>
     <label>Язык HUD<select id="visionLanguage"><option value="ru">Русский</option><option value="uk">Украинский</option>
       <option value="en">Английский</option><option value="other">Другой</option></select></label>
     <label>Масштаб HUD, %<input id="visionScale" type="number" value="100" min="1" max="500"></label>
     <label>Компоновка HUD<select id="visionLayout"><option value="standard">Стандартная</option>
       <option value="compact">Компактная</option><option value="custom">Другая</option></select></label>
     <button id="visionLoad">Применить сохранённый профиль</button>
     <label class="check"><input type="checkbox" id="visionVisible">HUD виден, компоновка совпадает</label>
     <label>Область<select id="visionRegion">${Object.entries(regions).map(([key,name])=>
       '<option value="'+key+'">'+name+'</option>').join('')}</select></label>
     <p>Проведите от угла до угла выбранной области. Максимум 20% кадра. При скрытом HUD снимите отметку.</p>
     <div id="visionStage"><canvas id="visionCanvas"></canvas><div id="visionBox" hidden></div></div>
     <p id="visionSelection"></p>
     <button id="visionRemove">Убрать область</button>
     <button id="visionSave">Сохранить профиль на устройстве</button>
     <button id="visionExport">Скачать только область · PNG до 512 КиБ</button>
     <button id="visionBack">Вернуться к видео</button>
    </div>
    <p id="visionStatus" role="status"></p>
    <button id="visionStop">Остановить и очистить кадр</button>
    <button id="visionDelete">Удалить сохранённый профиль</button>`;
    document.getElementById('diagnostics').appendChild(root);
    const q=k=>root.querySelector('#vision'+k);
    const video=q('Video'),canvas=q('Canvas'),box=q('Box'),visible=q('Visible');
    let url=null,areas={},drag=null,generation=0;
    const status=text=>{q('Status').textContent=text};
    function active(){return !!url&&!q('Editor').hidden&&visible.checked&&!(document.hidden||window.mobileInBackground)}
    function render(){
      const rect=active()?areas[q('Region').value]:null;
      box.hidden=!valid(rect);
      if(!box.hidden){
        ['left','top','width','height'].forEach((key,i)=>box.style[key]=(rect[i]*100)+'%');
      }
      q('Selection').textContent=!active()?'Области отключены':box.hidden?'Выделите область':
        'Выбрано · '+Math.round(rect[2]*video.videoWidth)+' × '+Math.round(rect[3]*video.videoHeight)+' пикс.';
      q('Remove').disabled=q('Export').disabled=box.hidden;
      q('Save').disabled=!active()||!Object.keys(areas).length;
    }
    function release(){
      generation++;drag=null;visible.checked=false;
      canvas.width=canvas.height=0;
      q('Editor').hidden=true;video.hidden=q('Freeze').hidden=!url;
      render();
    }
    function stop(){
      video.pause();
      if(url){
        video.removeAttribute('src');video.load();
        URL.revokeObjectURL(url);url=null;
      }
      areas={};q('File').value='';q('Freeze').disabled=true;
      release();status('Источник выключен');
    }
    q('File').onchange=()=>{
      const file=q('File').files?.[0];
      stop();
      if(!file)return;
      if(!['video/mp4','video/webm','video/ogg'].includes(file.type))return status('Выберите файл MP4, WebM или Ogg');
      url=URL.createObjectURL(file);
      video.muted=true;video.src=url;video.hidden=q('Freeze').hidden=false;
      status('Выберите момент на записи');
    };
    video.onloadeddata=()=>{q('Freeze').disabled=!url};
    video.onerror=()=>{if(url){stop();status('Не удалось открыть видео. Проверьте формат и кодек.')}};
    q('Freeze').onclick=()=>{
      if(!url||video.readyState<2||video.seeking)return status('Дождитесь загрузки кадра');
      video.pause();
      const w=video.videoWidth,h=video.videoHeight;
      const ratio=Math.min(1,1920/Math.max(w,h));
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      q('Size').textContent=w+' × '+h+' · '+video.currentTime.toFixed(2)+' с';
      video.hidden=q('Freeze').hidden=true;q('Editor').hidden=false;
      status('Проверьте видимость HUD');render();
    };
    q('Back').onclick=()=>{release();status('Выберите другой момент')};
    function metadata(){
      const width=video.videoWidth,height=video.videoHeight;
      return {width,height,aspect:width/height,language:q('Language').value,
        layout:q('Layout').value,scale:Number(q('Scale').value)};
    }
    for(const key of ['Scale','Language','Layout'])q(key).oninput=()=>{
      areas={};visible.checked=false;drag=null;generation++;render();status('Компоновка изменена. Проверьте области заново.');
    };
    visible.onchange=q('Region').onchange=()=>{drag=null;generation++;render()};
    const point=e=>{
      const r=canvas.getBoundingClientRect(),clip=v=>Math.min(1,Math.max(0,v));
      return [clip((e.clientX-r.left)/r.width),clip((e.clientY-r.top)/r.height)];
    };
    canvas.onpointerdown=e=>{
      if(!active())return status('Сначала подтвердите видимость HUD');
      if(drag)return;
      canvas.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,start:point(e)};
    };
    canvas.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const [x,y]=point(e),[a,b]=drag.start;
      const r=[Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)];
      box.hidden=false;box.style.borderColor=valid(r)?'#bdff43':'#ff726b';
      ['left','top','width','height'].forEach((key,i)=>box.style[key]=(r[i]*100)+'%');
      drag.rect=r;
    };
    canvas.onpointerup=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      canvas.onpointermove(e);
      const r=drag.rect;
      if(active()&&valid(r)&&r[2]*canvas.width>=2&&r[3]*canvas.height>=2){
        areas[q('Region').value]=r;generation++;status('Область задана');
      }else status('Выделите от 2 × 2 пикселей до 20% кадра');
      canvas.onpointercancel();
    };
    canvas.onpointercancel=()=>{drag=null;box.style.borderColor='';render()};
    q('Remove').onclick=()=>{delete areas[q('Region').value];generation++;render()};
    q('Save').onclick=()=>{
      if(!active()||!Object.keys(areas).length)return;
      const meta=metadata();
      if(!(meta.scale>=1&&meta.scale<=500))return status('Масштаб должен быть от 1 до 500%');
      try{
        const profile=crypto.getRandomValues(new Uint32Array(4)).join('-');
        localStorage.setItem(storage,JSON.stringify({...meta,profile,regions:areas}));
        status('Сохранён профиль без видео и контрольного кадра');
      }catch{status('Не удалось сохранить профиль на устройстве')}
    };
    q('Load').onclick=()=>{
      let data;
      try{data=JSON.parse(localStorage.getItem(storage))}catch{}
      if(!data)return status('Сохранённого профиля нет');
      if(Object.entries(metadata()).some(([key,v])=>data[key]!==v))return status('Разрешение, язык, масштаб или компоновка не совпадают');
      areas=Object.fromEntries(Object.entries(data.regions||{}).filter(([key,v])=>Object.hasOwn(regions,key)&&valid(v)));
      visible.checked=false;generation++;render();status('Профиль загружен. Подтвердите совпадение HUD.');
    };
    q('Delete').onclick=()=>{
      try{localStorage.removeItem(storage);status('Сохранённый профиль удалён')}catch{status('Хранилище недоступно')}
    };
    q('Export').onclick=()=>{
      const key=q('Region').value,rect=areas[key];
      if(!active()||!valid(rect)||!confirm((window.HomecatLocale?.translate||String)('В выделении нет имён, чата или личных данных? Скачать только этот фрагмент?')))return;
      const epoch=generation,crop=document.createElement('canvas');
      const [x,y,w,h]=rect;
      const left=Math.ceil(x*canvas.width),top=Math.ceil(y*canvas.height);
      crop.width=Math.floor((x+w)*canvas.width)-left;crop.height=Math.floor((y+h)*canvas.height)-top;
      crop.getContext('2d').drawImage(canvas,-left,-top);
      crop.toBlob(blob=>{
        crop.width=crop.height=0;
        if(epoch!==generation||!active())return;
        if(!blob||blob.size>maxBytes)return status('Уменьшите область. Лимит файла 512 КиБ.');
        const link=document.createElement('a');
        link.download='hud-'+key.replace(':','-')+'.png';link.href=URL.createObjectURL(blob);link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      },'image/png');
    };
    q('Stop').onclick=stop;
    for(const node of [root,root.parentElement.closest('details')])node?.addEventListener('toggle',()=>{if(!node.open)stop()});
    document.getElementById('raceSettings').addEventListener('close',stop);
    const page=document.getElementById('racePage');
    new MutationObserver(()=>{if(page.hidden)stop()}).observe(page,{attributes:true,attributeFilter:['hidden']});
    document.addEventListener('visibilitychange',()=>{if((document.hidden||window.mobileInBackground))stop()});
    window.addEventListener('pagehide',stop);
    stop();
    return {stop};
  }
  return {create};
})();

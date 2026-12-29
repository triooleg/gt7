'use strict';
(()=>{
 const panel=document.getElementById('installation');
 const button=document.getElementById('installBtn');
 const help=document.getElementById('installHelp');
 const standalone=matchMedia('(display-mode: standalone)');
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 let promptEvent,installed=false,secureURL='';
 panel.setAttribute('translate','no');
 const racePage=document.getElementById('racePage');
 if(racePage)racePage.append(panel);
 function refresh(){
  const label=(ua,ru)=>document.documentElement.lang==='uk'?ua:document.documentElement.lang==='en'?HomecatLocale.translate(ru):ru;
  panel.hidden=installed||standalone.matches||navigator.standalone===true;
  button.textContent=promptEvent?label('Встановити Apex Radio','Установить Apex Radio'):
   label('Додати пульт на головний екран','Добавить пульт на главный экран');
  help.textContent=ios?label('У Safari натисни «Поділитися» → «На Початковий екран» → «Додати».',
    'В Safari нажми «Поделиться» → «На экран Домой» → «Добавить».'):
   isSecureContext?label('У Chrome натисни ⋮ → «Додати на головний екран» → «Установити».',
     'В Chrome нажми ⋮ → «Добавить на главный экран» → «Установить».'):
    label('Без сертифіката в Chrome натисни ⋮ → «Додати на головний екран» → «Створити ярлик». Для окремого застосунку потрібен довірений HTTPS.',
      'Без сертификата в Chrome нажми ⋮ → «Добавить на главный экран» → «Создать ярлык». Для отдельного приложения нужен доверенный HTTPS.');
  function link(url,title){
   const a=document.createElement('a');a.href=url;a.textContent=title;
   a.style.cssText='display:block;padding:10px 4px;color:inherit;text-decoration:underline';
   a.target='_blank';a.rel='noreferrer noopener';help.append(a);
  }
  link(document.documentElement.lang==='en'?'https://ap-radio.yoleotard.com/?lang=en#phone':'https://ap-radio.yoleotard.com/#phone',label('Інструкція для телефона','Инструкция для телефона'));
  if(secureURL)link(secureURL,label('Лише після перевірки сертифіката → ','Только после проверки сертификата → ')+secureURL);
 }
 button.onclick=async()=>{
  if(!promptEvent){
   help.hidden=!help.hidden;
   button.setAttribute('aria-expanded',String(!help.hidden));return;
  }
  const ev=promptEvent;promptEvent=null;
  try{
   await ev.prompt();
   installed=installed||(await ev.userChoice).outcome==='accepted';
  }catch{help.hidden=false;button.setAttribute('aria-expanded','true')}
  refresh();
 };
 window.addEventListener('beforeinstallprompt',ev=>{
  ev.preventDefault();promptEvent=ev;refresh();
 });
 window.addEventListener('appinstalled',()=>{installed=true;refresh()});
 standalone.addEventListener?.('change',refresh);
 new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 refresh();
 if(isSecureContext&&'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
 if(!isSecureContext&&location.protocol==='http:'&&location.port){
  fetch('/manifest.webmanifest',{method:'HEAD',cache:'no-store'}).then(response=>{
   const port=Number(response.headers.get('X-Apex-Https-Port'));
   if(!response.ok||port!==Number(location.port)+1||port>65535)return;
   const url=new URL('/',location.href);url.protocol='https:';url.port=String(port);
   secureURL=url.href;refresh();
  }).catch(()=>{});
 }
})();

'use strict';
(()=>{
 const panel=document.getElementById('installation');
 const button=document.getElementById('installBtn');
 const help=document.getElementById('installHelp');
 const standalone=matchMedia('(display-mode: standalone)');
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 if(location.protocol==='http:'&&!isSecureContext&&!ios&&location.port&&Number(location.port)<65535){
  const url=new URL('/',location.href);
  url.protocol='https:';
  url.port=String(Number(location.port)+1);
  const link=document.createElement('a');
  link.href=url.href;
  link.textContent='Открыть HTTPS для установки · '+url.port;
  link.style.cssText='display:block;padding:10px 4px;font-weight:600';
  button.textContent='Как установить на Android';
  help.textContent='Этот адрес открывает только сайт. Сначала установите свой сертификат Homecat 80. Затем откройте ссылку ниже в Chrome. Если появится предупреждение о сертификате, не продолжайте.';
  help.append(link);
  button.onclick=()=>{
   help.hidden=!help.hidden;
   button.setAttribute('aria-expanded',String(!help.hidden));
  };
  panel.hidden=standalone.matches;
  panel.style.margin='4px auto 8px';
  document.querySelector('header').after(panel);
  document.getElementById('voice').addEventListener('click',()=>{
   panel.hidden=document.getElementById('voice').classList.contains('on')||standalone.matches;
  });
  return;
 }
 let promptEvent;
 function refresh(){
  panel.hidden=standalone.matches||navigator.standalone===true;
  button.textContent=promptEvent?'Установить Apex Radio':'На экран «Домой»';
 }
 help.textContent=ios?'В Safari нажмите «Поделиться» → «На экран Домой». Включите «Открывать как веб-приложение», если этот переключатель есть, и нажмите «Добавить».':
 'В Chrome откройте меню ⋮ → «Добавить на главный экран» → «Установить». Если доступен только ярлык, он откроет сайт в браузере.';
 if(!isSecureContext&&!ios)help.textContent+=' Для установки приложения Chrome нужен HTTPS.';
 button.onclick=async()=>{
  if(!promptEvent){
   help.hidden=!help.hidden;
   button.setAttribute('aria-expanded',String(!help.hidden));
   return;
  }
  const ev=promptEvent;
  promptEvent=null;
  await ev.prompt();
  if((await ev.userChoice).outcome==='accepted')panel.hidden=true;
  else refresh();
 };
 window.addEventListener('beforeinstallprompt',e=>{
  e.preventDefault();promptEvent=e;refresh();
 });
 window.addEventListener('appinstalled',()=>{panel.hidden=true});
 standalone.addEventListener?.('change',refresh);
 refresh();
 if(isSecureContext&&'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
})();

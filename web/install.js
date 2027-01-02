'use strict';
(()=>{
 const panel=document.getElementById('installation'),button=document.getElementById('installBtn'),help=document.getElementById('installHelp');
 const standalone=matchMedia('(display-mode: standalone)');
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const android=/Android/i.test(navigator.userAgent);
 const native=!!window.apexAndroid||/ ApexRadioRemote\/1\b/.test(navigator.userAgent);
 const lan=/^(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(location.hostname);
 const app=android&&lan&&!native;
 const apk='https://github.com/triooleg/gt7/releases/download/v3.41.3/ApexRadio.apk';
 // Pass the server address only. Pairing credentials stay in their original browser.
 const address=location.protocol+'//'+location.hostname+':'+(location.port||(location.protocol==='https:'?'443':'80'));
 const intent='intent://remote?url='+encodeURIComponent(address)+'#Intent;scheme=apexradio;package=com.apexradio.gt7;S.browser_fallback_url='+encodeURIComponent(apk)+';end';
 let promptEvent,installed=false,busy=false,secureURL='',hasCA=false;
 const t=(ru,uk,en)=>({uk,en})[document.documentElement.lang]||ru;
 panel.setAttribute('translate','no');
 document.getElementById('racePage')?.append(panel);
 function expand(on){
  help.hidden=!on;button.setAttribute('aria-expanded',String(on));
 }
 function refresh(){
  const done=native||installed||standalone.matches||navigator.standalone===true;
  panel.hidden=false;
  button.disabled=done||busy;
  button.textContent=done?t('✓ Пульт установлен','✓ Пульт встановлено','✓ Remote installed'):
   busy?t('Установка…','Встановлення…','Installing…'):
   t('Установить пульт на главный экран','Встановити пульт на головний екран','Install remote on home screen');
  if(done){expand(false);return}
  help.textContent='';
  function note(text){const p=document.createElement('p');p.textContent=text;help.append(p)}
  function link(url,title,primary=false){
   const a=document.createElement('a');a.href=url;a.textContent=title;a.rel='noreferrer noopener';
   if(primary)a.className='installPrimary';
   if(url.startsWith('https:'))a.target='_blank';
   help.append(a);
  }
  if(app){
   note(t('Открой Apex Radio и подтверди адрес своего сервера. Если приложения нет, установи APK и вернись сюда.','Відкрий Apex Radio та підтвердь адресу свого сервера. Якщо застосунку немає, встанови APK і повернися сюди.','Open Apex Radio and confirm your server address. If needed, install the APK and return here.'));
   note(address);
   link(intent,t('Открыть в Apex Radio','Відкрити в Apex Radio','Open in Apex Radio'),true);
   link(apk,t('Скачать APK для Android','Завантажити APK для Android','Download Android APK'));
   note(t('В приложении закрепи пульт на главном экране. При первом подключении введи код с сервера. HTTP используй только в доверенной сети Wi-Fi.','У застосунку закріпи пульт на головному екрані. Під час першого підключення введи код із сервера. Використовуй HTTP лише в довіреній мережі Wi-Fi.','Pin the remote from the app. Enter the server pairing code on first use. Only use HTTP on trusted Wi-Fi.'));
  }
  if(ios)note(t('Safari → Поделиться → На экран «Домой».','Safari → Поділитися → На Початковий екран.','Safari → Share → Add to Home Screen.'));
  else if(isSecureContext)note(t('В Chrome открой ⋮ → «Добавить на главный экран» → «Установить», если доступно.','У Chrome відкрий ⋮ → «Додати на головний екран» → «Установити», якщо доступно.','In Chrome, choose ⋮ → Add to Home screen → Install if available.'));
  else note(t('Для установки через Chrome нужен доверенный HTTPS. По HTTP Chrome создаёт только ярлык.','Для встановлення через Chrome потрібен довірений HTTPS. Через HTTP Chrome створює лише ярлик.','Chrome requires trusted HTTPS to install a web app. HTTP supports browser shortcuts only.'));
  link('https://ap-radio.yoleotard.com/'+(document.documentElement.lang==='en'?'?lang=en':'')+'#phone',t('Инструкция для телефона','Інструкція для телефона','Phone setup guide'));
  if(hasCA&&android){
   note(t('Дополнительно для HTTPS. Установку центра сертификации подтверждаешь в настройках Android. Сначала сверь SHA-256 файла на сервере и телефоне. При сомнениях используй APK.','Додатково для HTTPS. Встановлення центру сертифікації підтвердь у налаштуваннях Android. Спочатку звір SHA-256 файла на сервері й телефоні. Якщо маєш сумніви, використовуй APK.','Optional HTTPS setup. Before trusting a CA in Android Settings, compare the file SHA-256 on your phone and server. If unsure, use the APK.'));
   link('/api/v1/installation/ca.crt',t('Скачать сертификат','Завантажити сертифікат','Download certificate')+' · Homecat80.crt');
  }
  if(secureURL)link(secureURL,t('После проверки сертификата → ','Після перевірки сертифіката → ','After verifying the certificate → ')+secureURL);
 }
 button.onclick=async()=>{
  if(button.disabled)return;
  if(!promptEvent){expand(help.hidden);return}
  const ev=promptEvent;promptEvent=null;busy=true;refresh();
  try{
   await ev.prompt();
   if((await ev.userChoice).outcome!=='accepted')expand(true);
  }catch{expand(true)}
  finally{busy=false;refresh()}
 };
 window.addEventListener('beforeinstallprompt',ev=>{
  if(native)return;
  ev.preventDefault();promptEvent=ev;installed=false;refresh();
 });
 window.addEventListener('appinstalled',()=>{installed=true;promptEvent=null;refresh()});
 standalone.addEventListener?.('change',refresh);
 new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 refresh();
 if(native)return;
 if(isSecureContext&&'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
 async function detect(){
  if(!isSecureContext||!navigator.getInstalledRelatedApps||promptEvent||installed)return;
  try{
   const related=await navigator.getInstalledRelatedApps();
   if(!promptEvent&&related.some(a=>a.platform==='webapp'&&a.url&&new URL(a.url,location.href).href===location.origin+'/manifest.webmanifest')){
    installed=true;refresh();
   }
  }catch{}
 }
 detect();
 window.addEventListener('pageshow',detect);
 if(!isSecureContext&&location.protocol==='http:'&&location.port&&lan){
  fetch('/manifest.webmanifest',{method:'HEAD',cache:'no-store'}).then(response=>{
   const port=Number(response.headers.get('X-Apex-Https-Port'));
   if(!response.ok||port!==Number(location.port)+1||port>65535)return;
   const url=new URL('/',location.href);url.protocol='https:';url.port=String(port);
   secureURL=url.href;hasCA=response.headers.get('X-Apex-CA-Available')==='1';refresh();
  }).catch(()=>{});
 }
})();

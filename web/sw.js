'use strict';
// No cache for sessions, telemetry, voice or application assets.
self.addEventListener('fetch',event=>{
  const r=event.request;
  if(r.mode!=='navigate'||new URL(r.url).pathname!=='/')return;
  event.respondWith(fetch(r).catch(()=>new Response(`<!doctype html><html lang="ru">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Apex Radio</title><body style="background:#101216;color:white;font:18px system-ui;padding:12vh 8vw">
    <h1>Apex Radio</h1><p>Нет связи с минисервером. Подключитесь к домашней сети Wi-Fi.</p>
    <a style="color:#c0fc45" href="/">Повторить подключение</a><script>
    let language;
    try{language=sessionStorage.getItem('hc80.cockpit.v1.language')}catch{}
    try{if(!language)language=localStorage.getItem('uiLanguage')}catch{}
    try{if(language==='en'){
      document.documentElement.lang='en';
      document.querySelector('p').textContent='Server disconnected. Connect to your home Wi-Fi network.';
      document.querySelector('a').textContent='Reconnect';
    }else if(language==='uk'){
      document.documentElement.lang='uk';
      document.querySelector('p').textContent='Немає зв’язку з мінісервером. Підключіться до домашньої мережі Wi-Fi.';
      document.querySelector('a').textContent='Підключитися ще раз';
    }}catch{}
    </script></body></html>`,
    {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});

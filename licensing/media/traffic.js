// No referrers, query strings, device or license data.
(()=>{
  const key='apex-site-day', off='apex-site-off', toggle=document.getElementById('tracking');
  const privateMode=navigator.globalPrivacyControl || navigator.doNotTrack==='1';
  let memory, viewed=false, enabled=false;
  function identity(){
    const day=Math.floor(Date.now()/86400000);
    let saved=memory;
    try{saved=JSON.parse(localStorage.getItem(key))||memory}catch{}
    if(saved?.day===day && /^[a-f0-9]{32}$/.test(saved.id))return saved.id;
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    memory={day,id:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')};
    try{localStorage.setItem(key,JSON.stringify(memory))}catch{}
    return memory.id;
  }
  function send(event){
    if(!enabled || document.hidden)return;
    const body=JSON.stringify({id:identity(),page:location.pathname==='/discord'?'/discord':'/',lang:document.documentElement.lang,event});
    fetch('/api/visit',{method:'POST',headers:{'Content-Type':'application/json'},body,
      credentials:'omit',keepalive:true,referrerPolicy:'no-referrer'}).catch(()=>{});
  }
  function pulse(){
    if(!enabled || document.hidden)return;
    send(viewed?'pulse':'view');viewed=true;
  }
  function apply(value){
    if(enabled && !value && viewed)send('leave');
    enabled=value&&!privateMode;
    toggle.checked=enabled;
    if(enabled)pulse();
    else{memory=null;try{localStorage.removeItem(key)}catch{}}
  }
  toggle.disabled=!!privateMode;
  let initial=true;
  try{initial=localStorage.getItem(off)!=='1'}catch{}
  apply(initial);
  toggle.onchange=()=>{
    try{localStorage.setItem(off,toggle.checked?'0':'1')}catch{}
    apply(toggle.checked);
  };
  window.addEventListener('storage',e=>{if(e.key===off){enabled=false;apply(e.newValue!=='1')}});
  document.addEventListener('visibilitychange',pulse);
  window.addEventListener('pageshow',e=>{if(e.persisted)pulse()});
  setInterval(pulse,20000);
  document.addEventListener('click',e=>{
    const a=e.target.closest('a[href]');
    if(!a)return;
    if((a.hostname==='github.com' && a.pathname.endsWith('/ApexRadioSetup.exe')) || (a.origin===location.origin && /^\/ApexRadioSetup-[0-9.]+-beta\.exe$/.test(a.pathname)))send('download');
    if(a.hostname==='t.me'||(a.origin===location.origin&&a.pathname==='/chat'))send('telegram');
  },true);
})();

// Optional GA4 is restricted to the production landing page and guides.
(()=>{
  const choice=document.getElementById('gaChoice'),notice=document.getElementById('gaNotice');
  if(!choice||!notice)return;
  const id='G-RBF5XC22NK',key='apex-ga4-consent-v1',off='ga-disable-'+id;
  const blocked=navigator.globalPrivacyControl||navigator.doNotTrack==='1'||
    location.origin!=='https://ap-radio.yoleotard.com'||!['/','/discord','/android','/windows','/telemetry','/voice-coach','/lap-analysis'].includes(location.pathname);
  const nonce=document.currentScript?.nonce;
  let loaded=false;
  const tag=function(){window.dataLayer.push(arguments)};
  function start(){
    window[off]=false;
    if(loaded)return;
    loaded=true;
    window.dataLayer=window.dataLayer||[];
    tag('consent','default',{analytics_storage:'granted',ad_storage:'denied',
      ad_user_data:'denied',ad_personalization:'denied'});
    let ref='';
    try{const u=new URL(document.referrer);if(/^https?:$/.test(u.protocol))ref=u.origin+'/'}catch{}
    const page=location.origin+location.pathname+'?lang='+document.documentElement.lang;
    tag('set','cookie_prefix','apex');
    tag('set','cookie_domain',location.hostname);
    tag('set','page_location',page);
    tag('set','page_referrer',ref);
    tag('set','allow_google_signals',false);
    tag('set','allow_ad_personalization_signals',false);
    tag('js',new Date());
    tag('config',id,{page_location:page,page_referrer:ref,page_title:document.title,
      send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,
      cookie_domain:location.hostname,cookie_prefix:'apex',cookie_expires:7776000});
    tag('event','page_view',{send_to:id,page_location:page,page_referrer:ref});
    const script=document.createElement('script');
    script.async=true;script.referrerPolicy='no-referrer';
    if(nonce)script.nonce=nonce;
    script.src='https://www.googletagmanager.com/gtag/js?id='+id;
    document.head.appendChild(script);
  }
  function update(value){
    const yes=value==='yes'&&!blocked;
    choice.disabled=!!blocked;choice.checked=yes;
    notice.hidden=!!blocked||value==='no'||yes;
    if(yes){start();return}
    window[off]=true;
    if(loaded)tag('consent','update',{analytics_storage:'denied'});
    for(const item of document.cookie.split(';')){
      const name=item.trim().split('=')[0];
      if(!/^apex_+ga(?:_|$)/.test(name))continue;
      document.cookie=name+'=; Max-Age=0; Path=/; Secure; Domain='+location.hostname;
    }
    if(loaded)location.reload();
  }
  function save(yes){
    const v=yes?'yes':'no';
    try{localStorage.setItem(key,v)}catch{}
    update(v);
  }
  choice.onchange=()=>save(choice.checked);
  document.getElementById('gaNo').onclick=()=>save(false);
  document.getElementById('gaYes').onclick=()=>save(true);
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null)update(e.newValue)});
  function read(){
    let saved=null;
    try{saved=localStorage.getItem(key)}catch{}
    update(saved);
  }
  window.addEventListener('pageshow',e=>{if(e.persisted)read()});
  read();
  document.addEventListener('click',e=>{
    if(!loaded||window[off])return;
    const a=e.target.closest('a[href]');
    if(!a)return;
    const local=a.origin===location.origin;
    let event;
    if(local&&/^\/ApexRadio(?:Setup)?-[0-9.]+-beta\.(apk|exe)$/.test(a.pathname))
      event=a.pathname.endsWith('.apk')?'download_android':'download_windows';
    else if(local&&a.pathname==='/beta')event='open_survey';
    else if(local&&a.pathname==='/discord'&&location.pathname==='/')event='open_discord_guide';
    else if(a.hostname==='t.me'||(local&&a.pathname==='/chat'))event='open_telegram';
    if(event)tag('event',event,{send_to:id});
  },true);
})();

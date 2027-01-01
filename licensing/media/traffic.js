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
    const body=JSON.stringify({id:identity(),page:location.pathname,lang:document.documentElement.lang,event});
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

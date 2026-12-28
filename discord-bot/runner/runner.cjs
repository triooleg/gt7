'use strict';
const fs=require('node:fs');
const {isDeepStrictEqual}=require('node:util');
const crypto=require('node:crypto');
const https=require('node:https');
const {chromium}=require('playwright-core');
const {WebSocket}=require('ws');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const read=name=>fs.readFileSync('/run/relay/'+name,'utf8').trim();

function config(){
  const origin=new URL(read('origin'));
  if(origin.protocol!=='https:'||origin.username||origin.password)throw Error('origin');
  const cert=new crypto.X509Certificate(read('server.pem'));
  const pin=crypto.createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64');
  return {origin:origin.origin,ca:read('root.pem'),pin,key:read('engineer'),secret:read('relay')};
}

function control(cfg,body){
  return new Promise((resolve,reject)=>{
    const req=https.request(cfg.origin+'/api/v1/discord',{
      ca:cfg.ca,method:body?'POST':'GET',signal:AbortSignal.timeout(2000),
      headers:{Cookie:'hc_relay='+cfg.key,Origin:cfg.origin,'Content-Type':'application/json'}
    },res=>{
      let data='';
      res.on('data',part=>{data+=part});
      res.on('error',reject);
      res.on('end',()=>{
        if(res.statusCode!==200)return reject(Error('control '+res.statusCode));
        try{resolve(JSON.parse(data))}catch{reject(Error('control response'))}
      });
    });
    req.on('error',reject);
    req.end(body?JSON.stringify(body):undefined);
  });
}

async function launch(cfg){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium-browser',
    headless:true,args:['--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling',
      '--disable-renderer-backgrounding','--ignore-certificate-errors-spki-list='+cfg.pin]});
  return browser;
}

async function openCoach(browser,cfg,c,onFrame){
  const context=await browser.newContext({serviceWorkers:'block',viewport:{width:960,height:720}});
  try{
    await context.route('**/*',route=>new URL(route.request().url()).origin===cfg.origin?route.continue():route.abort());
    await context.addCookies([{name:'hc_relay',value:cfg.key,url:cfg.origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
    const page=await context.newPage();
    let lastAudio=Date.now();
    await page.exposeFunction('serverPCM',(b64,stamp)=>{
      lastAudio=Date.now();
      if(b64&&lastAudio-stamp<80)onFrame(Buffer.from(b64,'base64'));
    });
    await page.addInitScript(({settings,delay,origin})=>{
      if(location.origin!==origin)return;
      window.homecatRelay=true;
      window.homecatDelay=delay;
      window.homecatSyncDelay=settings.syncDelay!=='off';
      for(const [key,val] of Object.entries(settings))localStorage.setItem(key,val);
      localStorage.setItem('hc80.backgroundVoice','off');
    },{settings:c.settings,delay:c.delay,origin:cfg.origin});
    await page.goto(cfg.origin+'/?race=0',{waitUntil:'domcontentloaded',timeout:12000});
    await page.waitForFunction(()=>typeof ws!=='undefined'&&ws?.readyState===1&&state!=null,null,{timeout:10000});
    await page.evaluate(async({tap,coach})=>{
      await resumeAudio();
      if(ctx.sampleRate!==48000)throw Error('sample rate');
      const url=URL.createObjectURL(new Blob([tap],{type:'application/javascript'}));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const sink=new AudioWorkletNode(ctx,'radio-tap',{channelCount:1,channelCountMode:'explicit'});
      let pending=0;
      sink.port.onmessage=({data})=>{
        if(ctx.currentTime-data.time>.08||pending>=4)return;
        const bytes=data.pcm?btoa(String.fromCharCode(...new Uint8Array(data.pcm.buffer))):null;
        pending++;
        window.serverPCM(bytes,Date.now()).finally(()=>pending--);
      };
      volume.connect(sink);
      sink.connect(ctx.destination);
      window.relaySink=sink;
      setVoice(true,false);
      if(coach){
        await startCoach();
        if(!trainer)throw Error('coach');
      }
    },{tap:fs.readFileSync(__dirname+'/tap.cjs','utf8'),coach:c.settings.coach==='1'});
    let roles=roleFlags(c.settings);
    return {
      context,page,
      async inspect(target=c,lagMs=null){
        if(Date.now()-lastAudio>4000)throw Error('audio stalled');
        const desired=roleFlags(target.settings);
        const changes=Object.entries(desired).filter(([id,value])=>roles[id]!==value);
        const result=await page.evaluate(({delay,auto,lagMs,changes,wantCoach})=>{
          const effective=window.homecatSetDelay(delay,auto,lagMs);
          for(const [id,value] of changes)window.homecatRoleChange(id,value);
          // Loading pedal clips must not block heartbeats or a subsequent off switch.
          if(!wantCoach)window.relayRetryAt=0;
          if(wantCoach!==!!(trainer||loading)&&!(window.relayRetryAt>performance.now())){
            if(wantCoach)window.relayRetryAt=performance.now()+5000;
            window.homecatRoleChange('coachRole',wantCoach?'on':'off');
          }
          return {
            voice:selector.value,actualDelay:Math.round(effective),
            ok:enabled&&!blocked&&ctx.state==='running'&&ws?.readyState===1&&
              Number.isFinite(effective)&&effective>=0&&effective<=450&&(state!=='running'||performance.now()-last<3000)
          };
        },{delay:target.delay,auto:target.settings.syncDelay!=='off',lagMs,changes,wantCoach:target.settings.coach==='1'});
        roles=desired;
        return result;
      },
      test:()=>page.evaluate(async()=>{await check()})
    };
  }catch(e){await context.close().catch(()=>{});throw e}
}

function link(secret,port=18099){
  const ws=new WebSocket('ws://127.0.0.1:'+port,{handshakeTimeout:3000,maxPayload:1024});
  let last=Date.now(),state=null,lagMs=null;
  const send=obj=>ws.send(JSON.stringify(obj));
  ws.on('open',()=>send({secret}));
  ws.on('error',()=>ws.terminate());
  ws.on('message',buf=>{
    try{
      const msg=JSON.parse(buf);
      state=msg.status;last=Date.now();
      lagMs=state==='live'&&Number.isFinite(msg.lagMs)?msg.lagMs:null;
    }catch{ws.terminate()}
  });
  return {
    status(){
      if(ws.readyState>=2||Date.now()-last>4000)throw Error('bot unavailable');
      return state;
    },
    // Bot reports once a second. Do not count the same measurement twice
    // when the settings loop polls the browser every 600 ms.
    lag(){
      const sample=Date.now()-last<1500?lagMs:null;
      lagMs=null;
      return sample;
    },
    send,close:()=>ws.terminate(),
    write(data){
      if(state==='live'&&ws.readyState===1&&ws.bufferedAmount<3840&&data.length===1920)ws.send(data);
    }
  };
}

// A voice change reloads the coach and its audio buffers. Keep the current
// coach through the lap, even if the phone locks after submitting the change.
function roleFlags(s){
  return {engineerRole:s.engineerRole??'on',spotterRole:s.spotterRole??'on'};
}
function sameVoices(a,b){
  return ['engineerVoice','coachVoice','spotterVoice'].every(key=>(a[key]||'inherit')===(b[key]||'inherit'));
}
function compatible(previous,next){
  if(!previous?.enabled||!next.enabled)return false;
  const live=['engineerVoice','coachVoice','spotterVoice','coach','engineerRole','spotterRole','syncDelay'];
  const fixed=s=>Object.fromEntries(Object.entries(s).filter(([key])=>!live.includes(key)));
  return isDeepStrictEqual(fixed(previous.settings),fixed(next.settings));
}
async function deferVoice(worker,previous,next){
  if(!worker||!compatible(previous,next)||sameVoices(previous.settings,next.settings))return false;
  return worker.page.evaluate(()=>{
    const parked=radioFrame?.lap===0&&radioFrame.total===0&&radioFrame.speed===0;
    return state==='stale'||(state==='running'&&!parked&&!radioFrame?.finished);
  });
}

// Delay changes are consumed on the next inspection, even while another
// voice is waiting for a pause. Keep comparing against the actual voice.
async function needsRestart(worker,previous,next){
  if(!compatible(previous,next))return true;
  if(sameVoices(previous.settings,next.settings))return false;
  return !await deferVoice(worker,previous,next);
}

async function run(cfg){
  const bot=link(cfg.secret,cfg.port);
  let worker,browser,active,revision,testId,ready=false,attempt=0,opening,reported,applied;
  let heartbeat=Date.now();
  const watchdog=setInterval(()=>{if(Date.now()-heartbeat>12000)process.exit(1)},2000);
  const close=async()=>{
    ready=false;
    const old=browser;
    browser=worker=null;
    if(old)await old.close().catch(()=>{});
  };
  try{
    while(!bot.status())await sleep(50);
    for(;;){
      heartbeat=Date.now();
      const c=await control(cfg);
      if((active!==c.enabled||revision!==c.revision)&&await needsRestart(worker,applied,c)){
        applied=c;
        active=c.enabled;revision=c.revision;testId=c.testId;
        bot.send({enabled:active});
        bot.send({flush:true});
        await close();
        attempt=0;
      }
      let status=active?bot.status():'off',voice='',actualDelay;
      if(status!=='live'){
        if(browser)await close();
        testId=c.testId;
      }else if(!worker){
        status=Date.now()<attempt?'error':'connecting';
        if(!opening&&Date.now()>=attempt){
          const generation=revision;
          opening=(async()=>{
            const instance=await launch(cfg);
            if(generation!==revision||!active||bot.status()!=='live'){await instance.close();return}
            browser=instance;
            const w=await openCoach(instance,cfg,c,b=>{if(ready&&browser===instance)bot.write(b)});
            if(browser===instance&&generation===revision)worker=w;
          })().catch(async()=>{
            if(generation===revision){attempt=Date.now()+5000;await close()}
          }).finally(()=>{opening=null});
        }
      }else{
        const check=await worker.inspect(c,bot.lag());
        if(!check.ok)throw Error('telemetry');
        ready=true;
        voice=check.voice;
        actualDelay=check.actualDelay;
        if(c.testId!==testId){testId=c.testId;await worker.test()}
      }
      if(status!==reported){console.log('Discord',status);reported=status}
      await control(cfg,{status,voice,actualDelay});
      await sleep(600);
    }
  }finally{bot.close();await close();clearInterval(watchdog)}
}

async function probe(cfg){
  const current=await control(cfg);
  if(current.enabled)throw Error('busy');
  const browser=await launch(cfg);
  let count=0;
  try{
    const w=await openCoach(browser,cfg,{delay:180,settings:{engineerVoice:'denis',coach:'1'}},
      b=>{if(b.length===1920&&b.some(v=>v))count++});
    const state=await w.inspect();
    if(!state.ok||state.voice!=='denis')throw Error('probe telemetry');
    await w.test();
    await sleep(4500);
    if(count<20)throw Error('probe audio');
    console.log('Coach ready, live socket, test PCM frames',count);
  }finally{await browser.close()}
}
if(require.main===module){
  const cfg=config();
  if(process.argv.includes('--probe'))probe(cfg).catch(e=>{console.error(e.name,e.message.split('\n')[0].slice(0,140));process.exitCode=1});
  else (async()=>{for(;;){
    try{await run(cfg)}catch{console.error('Relay reconnect');await sleep(2500)}
  }})();
}
module.exports={control,openCoach,launch,probe,link,deferVoice,needsRestart,run};

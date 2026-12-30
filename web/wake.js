'use strict';
// The audio never goes to the race server. Both native and browser recognition
// enter through the same gate. Only a final result may trigger a command.
const PilotWake=(()=>{
 const clean=s=>s.toLowerCase().replace(/[^a-zа-яёіїєґ0-9]+/gu,' ').trim();
 function gate(names=()=>['инженер','інженер','інженере','інженера','engineer']){
  let until=0,confirmed=false;
  const reset=()=>{until=0;confirmed=false};
  const armed=now=>until>now;
  function listen(text,partial,now){
   const s=clean(text);
   const word=names().find(name=>s===name||s.startsWith(name+' '));
   if(!armed(now))reset();
   if(!word&&(!armed(now)||!confirmed))return null;
   if(word&&!armed(now))until=now+8000;
   if(partial)return null;
   if(word)confirmed=true;
   const question=s.slice(word?.length||0).trim();
   if(!question)return null;
   reset();return question;
  }
  return {listen,reset,armed};
 }
 let port=null;
 const isNative=()=>!!port;
 function create(receive,speaking,notify){
  let run=null,lib,setup=null,sequence=0;
  const listen=gate(()=>setup.config().names);
  const reset=listen.reset;
  const send=msg=>{try{port.postMessage(JSON.stringify(msg));return true}catch{return false}};
  function signal(state,percent){
   if(run&&run.signal===state&&run.percent===percent)return;
   if(run){run.signal=state;run.percent=percent}
   setup.status(state,percent);
   notify(({hot:'busy',download:'loading',removed:'off',permission:'off',blocked:'off'})[state]||state);
  }
  function stop(why='off'){
   const x=run;run=null;reset();
   if(x){
    if(x.native)send({op:'stop'});
    x.cancelLoad?.();x.request?.abort();
    clearInterval(x.timer);
    x.stream?.getTracks().forEach(t=>t.stop());
    x.source?.disconnect();x.processor?.disconnect();
    x.context?.close().catch(()=>{});
    x.decoder?.remove();x.model?.terminate();
   }
   signal(why);
  }
  function mute(){
   const x=run;
   if(!x)return;
   const now=performance.now();
   reset();x.after=now+450;
   if(x.native){
    if(!x.ready||now-x.muted<300)return;
    x.muted=now;send({op:'mute',ms:800});
    signal('busy');
   }else if(x.decoder){
    x.decoder.remove();x.decoder=null;
    signal('busy');
   }
  }
  function patterns(enabled){
   if(!run?.native||!!run.patterns===enabled)return;
   run.patterns=enabled;
   send({op:'patterns',enabled});
  }
  function result(x,text,partial,confidence,pattern){
   if(x!==run||!x.ready||typeof text!=='string'||text.length>240||speaking()||
       (!x.native&&(document.hidden||window.mobileInBackground)))return;
   const now=performance.now();
   if(now<x.after)return;
   const {templates,names}=setup.config();
   const matched=x.native&&!partial&&x.patterns&&templates.length>=3&&
    typeof pattern==='string'&&globalThis.CallPattern.valid(pattern)&&globalThis.CallPattern.match(pattern,templates);
   if(setup.sample(text,partial,confidence,pattern,matched))return;
   const prefix=clean(text);
   if(matched&&(confidence<.60||!names.some(n=>prefix===n||prefix.startsWith(n+' ')))){
    // A template can open a second turn only; never dispatch the words
    // of a mismatched transcript as a command, even if already armed.
    reset();listen.listen(names[0],false,now);signal('armed');return;
   }
   if(Number.isFinite(confidence)&&confidence<.60){reset();return}
   const q=listen.listen(text,partial,now);
   if(q){
    signal('heard');receive(q,confidence);
   }else if(listen.armed(now))signal('armed');
  }
  function message(data){
   const x=run;
   if(!x&&['removed','error'].includes(data.state)){signal(data.state);return}
   if(!x?.native||data.sessionId!=null&&String(data.sessionId)!==x.id)return;
   switch(data.state){
    case 'ready':x.ready=true;x.held=false;signal('ready');break;
    case 'download':case 'loading':signal(data.state,data.percent);break;
    case 'hot':case 'busy':reset();x.held=true;signal(data.state);break;
    case 'off':case 'permission':case 'error':case 'removed':
     clearInterval(x.timer);run=null;reset();signal(data.state);break;
    default:if(!x.held)result(x,data.text??'',!!data.partial,data.confidence,data.pattern);
   }
  }
  window.addEventListener('message',event=>{
   if(event.data!=='apex-vosk'||!event.ports?.[0]||!window.apexAndroid||
      location.origin!=='http://127.0.0.1:18789'||(event.origin&&event.origin!==location.origin&&!(event.origin==='null'&&!event.source))||
      event.source&&event.source!==window)return;
   if(run)stop();
   port?.close();port=event.ports[0];
   port.onmessage=e=>{
    let data;try{data=JSON.parse(e.data)}catch{return}
    if(data&&typeof data==='object')message(data);
   };
   setup.render();
  });
  setup=VoiceSetup.mount({reset,patterns,native:isNative,refresh:()=>{if(run?.ready&&!run.held){run.signal=null;signal('ready')}},
    remove:()=>{stop();if(!send({op:'remove'}))signal('error')}});
  function decode(x){
   const rec=x.decoder=new x.model.KaldiRecognizer(x.context.sampleRate);
   rec.setWords?.(true);
   for(const type of ['result','partialresult']){
    rec.on(type,msg=>{
     if(x!==run||rec!==x.decoder)return;
     const words=msg.result.result;
     const confidence=words?.length?words.reduce((sum,w)=>sum+w.conf,0)/words.length:undefined;
     result(x,msg.result.text||msg.result.partial||'',type==='partialresult',confidence);
    });
   }
   x.ready=true;signal('ready');
  }
  async function prepare(x){
   const signalOptions={signal:x.request.signal,cache:'no-store'};
   const response=await fetch('/api/v1/wake/status?lang='+x.lang,signalOptions);
   if(!response.ok)throw Error();
   if((await response.json()).ready||x!==run)return;
   signal('download');
   const installed=await fetch('/api/v1/wake/install?lang='+x.lang,{...signalOptions,
    method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
   if(installed.status===409&&x===run)stop('blocked');
   if(!installed.ok)throw Error();
  }
  async function start(lang){
   stop();
   if(!['ru','uk','en'].includes(lang))return signal('error');
   const x=run={lang,after:0,muted:-Infinity,native:isNative(),id:String(++sequence),ready:false};
   signal('loading');
   try{
    if(x.native){
     if(!send({op:'start',lang,sessionId:x.id}))throw Error();
     setup.sync();
     x.timer=setInterval(()=>{
      if(x!==run)return;
      if(document.documentElement.lang!==lang)return stop();
      if(speaking())mute();
      else if(x.ready&&!x.held&&!listen.armed(performance.now())&&performance.now()>=x.after)signal('ready');
     },250);
     return;
    }
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||window.apexAndroid)throw Error();
    x.request=new AbortController();
    x.context=new AudioContext({sampleRate:16000});
    await x.context.resume();
    if(x!==run)return;
    await prepare(x);
    if(x!==run)return;
    if(!lib)lib=new Promise((ok,fail)=>{
     const js=document.createElement('script');
     js.src='/api/v1/audio/wake-lib';
     js.onload=ok;js.onerror=()=>{lib=null;fail(Error())};
     document.head.append(js);
    });
    await lib;
    if(x!==run)return;
    const url=location.origin+'/api/v1/audio/wake-'+lang+'?format=1';
    const model=x.model=new Vosk.Model(url,-1);
    await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error()),90000);
     x.cancelLoad=()=>{clearTimeout(timer);reject(Error())};
     model.on('load',m=>{clearTimeout(timer);m.result?resolve():reject(Error())});
     model.on('error',()=>{clearTimeout(timer);reject(Error())});
    });
    if(x!==run)return;
    await x.context.audioWorklet.addModule('/wake-input.js');
    if(x!==run)return;
    const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
    if(x!==run){stream.getTracks().forEach(t=>t.stop());return}
    x.stream=stream;
    stream.getTracks().forEach(t=>t.onended=()=>{if(x===run)stop('error')});
    x.source=x.context.createMediaStreamSource(stream);
    const node=x.processor=new AudioWorkletNode(x.context,'pilot-input',{numberOfOutputs:0});
    node.port.onmessage=e=>{
     if(x!==run)return;
     // Reject stale batches instead of decoding an accumulated backlog.
     if(speaking()||document.hidden||window.mobileInBackground||x.context.currentTime-e.data.time>.25){mute();return}
     if(performance.now()<x.after)return;
     if(!x.decoder)decode(x);
     x.decoder.acceptWaveformFloat(e.data.pcm||e.data,x.context.sampleRate);
    };
    x.timer=setInterval(()=>{
     if(document.hidden||window.mobileInBackground||document.documentElement.lang!==lang||x.context.state!=='running')stop();
     else if(x.decoder&&!listen.armed(performance.now()))signal('ready');
    },500);
    x.source.connect(node);
   }catch{if(x===run)stop('error')}
  }
  return {start,stop,mute,reset,active:()=>!!run,name:()=>setup.config().label};
 }
 return {gate,create,isNative};
})();
if(typeof module!=='undefined')module.exports=PilotWake;

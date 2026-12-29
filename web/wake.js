'use strict';
// The microphone stream stays on the phone. A worker decodes it locally.
// Only a completed question following a wake word reaches the intent parser.
const PilotWake=(()=>{
 function gate(){
  let until=0;
  const reset=()=>{until=0};
  const armed=now=>until>now;
  function listen(text,partial,now){
   const s=text.toLowerCase().replace(/[^a-zа-яёіїєґ0-9]+/gu,' ').trim();
   const word=/^(?:инженер|інженер[ае]?|engineer)(?: |$)/u.exec(s);
   if(!word&&!armed(now))return null;
   if(word&&!armed(now))until=now+8000;
   const question=s.slice(word?.[0].length||0);
   if(partial||!question)return null;
   reset();return question;
  }
  return {listen,reset,armed};
 }
 function create(receive,speaking,notify){
  const listen=gate();
  let run=null,lib;
  function stop(why='off'){
   const x=run;run=null;listen.reset();
   if(x){
    x.cancelLoad?.();
    clearInterval(x.timer);
    x.stream?.getTracks().forEach(t=>t.stop());
    x.source?.disconnect();x.processor?.disconnect();
    x.context?.close().catch(()=>{});
    x.decoder?.remove();x.model?.terminate();
   }
   notify(why);
  }
  function mute(){
   if(!run)return;
   run.after=performance.now()+400;
   if(run.decoder){
    run.decoder.remove();run.decoder=null;
    listen.reset();notify('busy');
   }
  }
  function decode(x){
   const rec=x.decoder=new x.model.KaldiRecognizer(x.context.sampleRate);
   for(const type of ['result','partialresult']){
    rec.on(type,msg=>{
     if(x!==run||rec!==x.decoder||speaking()||(document.hidden||window.mobileInBackground))return;
     const now=performance.now();
     const q=listen.listen(msg.result.text||msg.result.partial||'',type==='partialresult',now);
     if(q){
      notify('heard');receive(q);
     }else if(listen.armed(now))notify('armed');
    });
   }
   notify('ready');
  }
  async function start(lang){
   stop();
   const x=run={lang,after:0};
   notify('loading');
   try{
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error();
    x.context=new AudioContext({sampleRate:16000});
    await x.context.resume();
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
     if(speaking()||(document.hidden||window.mobileInBackground)){mute();return}
     if(performance.now()<x.after)return;
     if(!x.decoder)decode(x);
     x.decoder.acceptWaveformFloat(e.data,x.context.sampleRate);
    };
    x.timer=setInterval(()=>{
     if((document.hidden||window.mobileInBackground)||document.documentElement.lang!==lang||x.context.state!=='running')stop();
     else if(x.decoder&&!listen.armed(performance.now()))notify('ready');
    },500);
    x.source.connect(node);
   }catch{if(x===run)stop('error')}
  }
  return {start,stop,mute,active:()=>!!run};
 }
 return {gate,create};
})();
if(typeof module!=='undefined')module.exports=PilotWake;

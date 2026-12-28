'use strict';
// Chrome on Android uses a media element for audio focus and lock-screen controls.
// The silent bed is local. Pedals stay on the original low-latency Web Audio path.
function createRaceRadio({pause,resume,status}){
 let entry=null,paused=false;
 const session=navigator.mediaSession;
 function bed(){
  const n=8000*12,bytes=new Uint8Array(44+n),view=new DataView(bytes.buffer);
  const tag=(at,text)=>bytes.set(new TextEncoder().encode(text),at);
  const word=(at,x)=>view.setUint16(at,x,true),long=(at,x)=>view.setUint32(at,x,true);
  tag(0,'RIFF');long(4,n+36);tag(8,'WAVEfmt ');long(16,16);
  word(20,1);word(22,1);long(24,8000);long(28,8000);word(32,1);word(34,8);
  tag(36,'data');long(40,n);bytes.fill(128,44);
  return URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
 }
 function controls(state){
  if(!session)return;
  try{session.playbackState=state}catch{}
  for(const [key,action] of [['pause',hold],['play',play],['stop',hold]]){
   try{session.setActionHandler(key,state==='none'?null:action)}catch{}
  }
 }
 function hold(){
  if(!entry||paused)return;
  paused=true;entry.audio.pause();controls('paused');pause();
 }
 function play(){
  if(!entry)return;
  paused=false;resume();
 }
 function stop(){
  const old=entry;
  paused=false;entry=null;
  if(!old)return;
  old.audio.onpause=old.audio.onplaying=old.audio.onerror=null;
  old.audio.pause();old.source?.disconnect();
  old.audio.removeAttribute('src');old.audio.load();URL.revokeObjectURL(old.url);
  controls('none');
  if(session)try{session.metadata=null}catch{}
  status('off');
 }
 function start(ctx,gain,gesture=false){
  if(entry&&entry.ctx!==ctx)stop();
  if(gesture)paused=false;
  if(paused)return;
  try{
   if(!entry){
    const audio=new Audio(),url=bed(),item=entry={ctx,audio,url};
    audio.loop=true;audio.preload='auto';audio.src=url;
    item.source=ctx.createMediaElementSource(audio);item.source.connect(gain);
    audio.onpause=()=>{if(entry===item&&audio.paused&&item.started)hold()};
    audio.onplaying=()=>{
     if(entry!==item)return;
     item.started=true;
     if(paused){paused=false;resume()}
     controls('playing');status('ready');
    };
    audio.onerror=()=>{if(entry===item)status('error')};
    if(session&&window.MediaMetadata)try{
     session.metadata=new MediaMetadata({title:'Apex Radio',artist:'GT7',artwork:[{src:'/icon-192.png',sizes:'192x192',type:'image/png'}]});
    }catch{}
   }
   const item=entry;
   if(item.audio.paused)item.audio.play().catch(()=>{if(entry===item&&!paused)status('error')});
  }catch{stop();status('error')}
 }
 return {start,stop,get paused(){return paused},get active(){return !!entry?.started&&!entry.audio.paused}};
}

// Parallel dry and band-limited paths share the original start time.
// No compressor look-ahead or playback queue in the path of a pedal cue.
function createRadioEffect(ctx,output,enabled){
 const input=ctx.createGain(),dry=ctx.createGain(),wet=ctx.createGain();
 function filter(type,hz,q,boost=0){
  const f=ctx.createBiquadFilter();
  f.type=type;f.frequency.value=hz;f.Q.value=q;f.gain.value=boost;
  return f;
 }
 const lowCut=filter('highpass',390,-2),presence=filter('peaking',1760,.9,4.7);
 const shape=ctx.createWaveShaper(),curve=new Float32Array(2049);
 for(let i=0;i<curve.length;i++)curve[i]=.77*Math.tanh(2.3*(i/1024-1));
 shape.curve=curve;
 const highCut=filter('lowpass',3020,-2);
 input.connect(dry).connect(output);
 input.connect(lowCut).connect(presence).connect(shape).connect(highCut).connect(wet).connect(output);
 const burst=ctx.createBuffer(1,Math.round(ctx.sampleRate*.082),ctx.sampleRate);
 const pcm=burst.getChannelData(0);
 for(let i=0;i<pcm.length;i++){
  const t=i/pcm.length;
  pcm[i]=(Math.random()*2-1)*.24*Math.min(1,t*35)*Math.pow(1-t,1.3);
 }
 const band=filter('bandpass',2050,.8);
 band.connect(wet);
 const chirp=ctx.createBuffer(1,Math.round(ctx.sampleRate*.068),ctx.sampleRate);
 const tone=chirp.getChannelData(0);
 for(let i=0;i<tone.length;i++){
  const envelope=Math.min(1,i/(ctx.sampleRate*.005),(tone.length-1-i)/(ctx.sampleRate*.012));
  tone[i]=.15*Math.sin(2*Math.PI*1480*i/ctx.sampleRate)*envelope;
 }
 let tail=null,opening=null;
 function beep(at){
  if(!enabled||opening)return;
  const source=ctx.createBufferSource();source.buffer=chirp;
  source.connect(output);opening=source;
  source.onended=()=>{source.disconnect();if(opening===source)opening=null};
  source.start(at);
 }
 function clear(){
  if(opening){opening.onended=null;opening.stop();opening.disconnect();opening=null}
  if(tail){tail.onended=null;tail.stop();tail.disconnect();tail=null}
 }
 function set(on,initial=false){
  enabled=on;
  if(!on)clear();
  for(const [param,target] of [[dry.gain,on ? .07 : 1],[wet.gain,on ? .93 : 0]]){
   if(initial)param.value=target;
   else param.setTargetAtTime(target,ctx.currentTime,.004);
  }
 }
 function finish(at){
  clear();
  if(!enabled)return;
  const noise=ctx.createBufferSource();noise.buffer=burst;
  noise.connect(band);tail=noise;
  noise.onended=()=>{noise.disconnect();if(tail===noise)tail=null};
  noise.start(at);
 }
 set(enabled,true);
 return {input,set,finish,beep,clear};
}

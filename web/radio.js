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
     session.metadata=new MediaMetadata({title:'Homecat 80',artist:'GT7',artwork:[{src:'/icon-192.png',sizes:'192x192',type:'image/png'}]});
    }catch{}
   }
   const item=entry;
   if(item.audio.paused)item.audio.play().catch(()=>{if(entry===item&&!paused)status('error')});
  }catch{stop();status('error')}
 }
 return {start,stop,get paused(){return paused},get active(){return !!entry?.started&&!entry.audio.paused}};
}
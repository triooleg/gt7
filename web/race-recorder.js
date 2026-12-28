'use strict';
function createRaceRecorder(context,mix){
 let id=null,offset=0,tap,worker;
 async function init(){
  const response=await fetch('/pcm-worklet.js');
  if(!response.ok)throw Error('worklet');
  const url=URL.createObjectURL(await response.blob());
  try{await context.audioWorklet.addModule(url)}finally{URL.revokeObjectURL(url)}
  worker=new Worker('/mp3-worker.js');
  tap=new AudioWorkletNode(context,'race-mix',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
  tap.port.onmessage=({data})=>worker.postMessage(data,data.pcm?[data.pcm.buffer]:[]);
  mix.connect(tap);
  tap.connect(context.destination); // output is silent
  if(id)tap.port.postMessage({sid:id,offset});
 }
 if(context.sampleRate===48000)init().catch(()=>console.warn('Recording unavailable'));
 return info=>{
  const sid=info?.sid||null;
  offset=info?.offset||0;
  if(id===sid)return;
  id=sid;tap?.port.postMessage({sid,offset});
 };
}

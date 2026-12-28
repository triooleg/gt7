'use strict';
// Parallel tap on the final mono mix. Never wait for the encoder or the network here.
class RaceAudio extends AudioWorkletProcessor {
 constructor(){
  super();
  this.sid=null;
  this.port.onmessage=({data})=>{
   if(this.sid&&this.n)this.port.postMessage({pcm:this.pcm.slice(0,this.n)});
   this.port.postMessage(data);
   this.sid=data.sid;this.n=0;this.pcm=new Int16Array(11520);
  };
 }
 process([input],outputs){
  if(!this.sid)return true;
  const mono=input[0];
  for(let i=0;i<outputs[0][0].length;i++){
   this.pcm[this.n++]=Math.round(32767*Math.max(-1,Math.min(1,mono?.[i]||0)));
   if(this.n===this.pcm.length){
    this.port.postMessage({pcm:this.pcm},[this.pcm.buffer]);
    this.n=0;this.pcm=new Int16Array(11520);
   }
  }
  return true;
 }
}
registerProcessor('race-mix',RaceAudio);

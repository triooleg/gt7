'use strict';
// 100 ms frames go directly to a local model. No recording or network sink.
class PilotInput extends AudioWorkletProcessor{
 constructor(){
  super();
  this.batch=new Float32Array(Math.round(sampleRate/10));this.used=0;
 }
 process(inputs){
  const channel=inputs[0]?.[0];
  if(!channel)return true;
  for(let i=0;i<channel.length;i++){
   this.batch[this.used++]=channel[i];
   if(this.used===this.batch.length){
    this.port.postMessage({pcm:this.batch,time:currentTime},[this.batch.buffer]);
    this.batch=new Float32Array(this.used);this.used=0;
   }
  }
  return true;
 }
}
registerProcessor('pilot-input',PilotInput);

'use strict';
// Use shorter frames for push-to-talk so a release cannot clip the last word.
class PilotInput extends AudioWorkletProcessor{
 constructor(options){
  super();
  this.batch=new Float32Array(Math.round(sampleRate/(options?.processorOptions?.press?50:10)));this.used=0;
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

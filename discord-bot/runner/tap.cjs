'use strict';
// Exactly one Discord frame per message. Only the engineer mix enters this node.
class RadioTap extends AudioWorkletProcessor {
  constructor(){
    super();
    this.block=new Int16Array(960);
    this.n=0;
    this.alive=0;
    this.sound=false;
  }
  process([input]){
    const mono=input[0];
    if(!mono)return true;
    for(let i=0;i<mono.length;i++){
      const v=Math.round(Math.min(1,Math.max(-1,mono[i]))*32767);
      this.block[this.n++]=v;
      if(v)this.sound=true;
      if(this.n===960){
        if(this.sound||++this.alive>=25){
          this.port.postMessage({pcm:this.sound?this.block:null,time:currentTime});
          this.alive=0;
        }
        this.n=0;this.sound=false;
      }
    }
    return true;
  }
}
registerProcessor('radio-tap',RadioTap);

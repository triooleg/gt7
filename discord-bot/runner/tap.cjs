'use strict';
// Exactly one Discord frame per message. Only the engineer mix enters this node.
class RadioTap extends AudioWorkletProcessor {
  constructor(options){
    super();
    this.keepPauses=!!options?.processorOptions?.keepPauses;
    this.quiet=0;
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
        // Preserve short pauses on Android. Five zero frames complete the
        // Discord tail, then the idle worklet returns to two updates per second.
        if(this.sound&&this.keepPauses)this.quiet=5;
        const deliver=this.sound||this.quiet>0;
        if(!this.sound&&this.quiet)this.quiet--;
        if(deliver||++this.alive>=25){
          this.port.postMessage({pcm:deliver?this.block:null,time:currentTime});
          this.alive=0;
        }
        this.n=0;this.sound=false;
      }
    }
    return true;
  }
}
registerProcessor('radio-tap',RadioTap);

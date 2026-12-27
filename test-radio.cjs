'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const actions={},events=[];
let audio;
class Audio {
 constructor(){audio=this;this.paused=true}
 play(){this.paused=false;this.onplaying();return Promise.resolve()}
 pause(){this.paused=true;this.onpause?.()}
 removeAttribute(){}
 load(){}
}
const session={setActionHandler(key,fn){actions[key]=fn}};
const env={Audio,window:{},navigator:{mediaSession:session},URL,Blob,TextEncoder};
vm.runInNewContext(fs.readFileSync('web/radio.js','utf8'),env);
const gain={},ctx={createMediaElementSource(a){
 assert.equal(a,audio);
 return {connect(g){assert.equal(g,gain)},disconnect(){events.push('disconnected')}};
}};
const radio=env.createRaceRadio({status:v=>events.push(v),pause:()=>events.push('hold'),
 resume:()=>radio.start(ctx,gain,true)});
radio.start(ctx,gain);
const first=audio;
assert(radio.active&&audio.loop&&session.playbackState==='playing');
actions.pause();
assert(radio.paused&&!radio.active&&session.playbackState==='paused');
radio.start(ctx,gain);
assert(!radio.active);
actions.play();
assert(radio.active&&audio===first);
audio.pause();
assert(radio.paused);
radio.start(ctx,gain,true);
assert(radio.active);
radio.stop();
assert(!radio.active&&audio.paused&&!actions.play&&!actions.pause);
assert.equal(events.filter(x=>x==='hold').length,2);
assert.equal(session.playbackState,'none');
radio.start({},gain);
assert.equal(events.at(-1),'error');
assert(!radio.active);
console.log('Media controls, audio focus loss, manual return, stop and fallback PASS');

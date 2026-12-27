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

// A closing burst cannot hold the channel when a new pedal command arrives.
const links=[],tails=[];
function gainNode(){
 const gain={value:0,setTargetAtTime(v){this.value=v}};
 return {gain,connect(to){links.push(to);return to}};
}
const output=gainNode(),fx=env.createRadioEffect({
 sampleRate:48000,currentTime:0,createGain:gainNode,
 createBiquadFilter:()=>({...gainNode(),frequency:{},Q:{}}),
 createWaveShaper:gainNode,createBuffer:(_,n)=>({getChannelData:()=>new Float32Array(n)}),
 createBufferSource:()=>({...gainNode(),start(t){this.at=t;tails.push(this)},
  stop(){this.stopped=true},disconnect(){this.detached=true}})
},output,true);
assert.equal(links.filter(n=>n===output).length,2);
fx.finish(1.25);
assert.equal(tails[0].at,1.25);
fx.clear();
assert(tails[0].stopped&&tails[0].detached);
fx.finish(2);
fx.set(false);
assert(tails[1].stopped&&tails[1].detached);
fx.finish(3);
assert.equal(tails.length,2);
fx.set(true);
fx.finish(4);
tails[2].onended();
assert(tails[2].detached);
console.log('Radio effect, bypass, tail cancellation and cleanup PASS');

fx.finish(8);
fx.beep(6);
assert.equal(tails[4].at,6);
fx.clear();
assert(tails[3].stopped&&tails[4].stopped&&tails[4].detached);
fx.set(false);
fx.beep(9);
assert.equal(tails.length,5);

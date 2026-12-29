'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'mobile-panel.js'),'utf8');

async function panel(){
 const nodes={},events={},sockets=[];
 const element=()=>({style:{},append(){},closest(){},before(){},setAttribute(){},querySelector:element,
  set innerHTML(html){for(const [,id] of html.matchAll(/id="(\w+)"/g))nodes[id]=element()}});
 for(const name of ['discordControl','recordAudio','discordBadge'])nodes[name]=element();
 const c={location:{hostname:'127.0.0.1'},document:{getElementById:key=>nodes[key],documentElement:{lang:'en'},
  addEventListener:(key,fn)=>events[key]=fn,createElement:element},
  addEventListener:(key,fn)=>events[key]=fn,MutationObserver:class{observe(){}},
  RadioRoad:{sync:()=>()=>180},backgroundVoice:{checked:true,addEventListener(){}},
  now:0,performance:{now:()=>c.now},state:'menu',trainer:{},priority:0,sleeping:false,
  enabled:true,radio:{paused:false},checkSocket(){},audioHidden:()=>false,
  setInterval(){},setTimeout(){},clearTimeout(){},checks:0,check(){c.checks++},
  resumeAudio:async()=>{},mobileTapSource:'tap',URL,Blob,
  ctx:{state:'running',sampleRate:48000,currentTime:10,audioWorklet:{addModule:async()=>{}}},
  AudioWorkletNode:class{constructor(){c.tap=this;this.port={close(){}}}connect(){}disconnect(){}},
  WebSocket:class{constructor(){sockets.push(this);this.readyState=1;this.bufferedAmount=0}
   close(){this.readyState=3}send(data){this.last=data}}
 };
 c.volume={context:c.ctx,connect(){},disconnect(){}};
 c.window=c;
 vm.runInNewContext(script,c);
 await nodes.mobileConnect.onclick();
 await new Promise(resolve=>setImmediate(resolve));
 const ws=sockets[0];
 ws.onmessage({data:'{"status":"live"}'});
 c.document.hidden=true;
 return {c,nodes,events,ws,sockets};
}
test('hidden local coach sends fresh audio only, page unload closes relay',async()=>{
 const {c,events,ws}=await panel();
 events.visibilitychange();
 const pcm=new Int16Array(960).fill(100);
 c.tap.port.onmessage({data:{time:9,pcm}});
 assert.equal(ws.last,undefined);
 c.tap.port.onmessage({data:{time:10,pcm}});
 assert.equal(ws.last,pcm);
 assert.equal(c.mobileBackgroundTick(),'live running 0 1 1 1');
 events.pagehide();
 assert.equal(ws.readyState,3);
});
test('background opt-out stops relay',async()=>{
 const {c,events,ws}=await panel();
 c.backgroundVoice.checked=false;
 events.visibilitychange();
 assert.equal(ws.readyState,3);
});
test('delayed check is single-shot and never plays while driving or stale',async()=>{
 const {c,nodes}=await panel();
 for(const [delta,speed] of [[12000,0],[12000,100],[15000,0]]){
  c.state='running';c.radioFrame={speed:0};nodes.mobileLockTest.onclick();
  c.radioFrame.speed=speed;c.now+=delta;
  c.mobileBackgroundTick();c.mobileBackgroundTick();
  assert.equal(c.checks,1);
 }
});
test('transient disconnect reconnects once, manual disconnect cancels retry',async()=>{
 const {c,nodes,ws,sockets}=await panel();
 ws.onerror();c.now=2100;c.mobileBackgroundTick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sockets.length,2);
 sockets[1].onerror();nodes.mobileConnect.onclick();c.now=50000;c.mobileBackgroundTick();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sockets.length,2);
});

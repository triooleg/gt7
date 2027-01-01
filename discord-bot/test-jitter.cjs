'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter,once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {WebSocket}=require('ws');
const {AudioPump,startRelay}=require('./live.cjs');

const pcm=Buffer.alloc(1920);
for(let i=0;i<960;i++)pcm.writeInt16LE(Math.round(7500*Math.sin(i/19)),2*i);
function simulate(android){
  const pump=new AudioPump(android),packets=[];
  let now=0;
  const voice={
    playOpusPacket(packet){packets.push({at:now,silence:packet.equals(Buffer.from([248,255,254]))});return true},
    setSpeaking(){}
  };
  // The same 20 ms speech blocks arrive in pairs after periodic UI stalls.
  // At the other deadlines the timer fires before the callback for that block.
  const arrivals=Array.from({length:100},(_,i)=>20*i+(i%10===3?20:0));
  try{
    for(;now<2020;now++){
      if(now%5===0)pump.step(voice,now);
      while(arrivals[0]===now){
        arrivals.shift();
        pump.push(pcm,now);pump.step(voice,now);
      }
    }
    assert.equal(packets[0].at,android?20:0);
    const sound=packets.filter(p=>!p.silence);
    const holes=packets.filter(p=>p.silence&&p.at<sound.at(-1).at).length;
    return {holes,voice:sound.length,dropped:pump.dropped,stats:pump.stats};
  }finally{pump.close()}
}

test('coalesced WebView frames preserve onset and speech cadence',()=>{
  const desktop=simulate(false),mobile=simulate(true);
  assert.equal(desktop.holes,0);
  assert.equal(desktop.voice,100);
  assert.equal(desktop.dropped,0);
  assert.equal(mobile.holes,0);
  assert.equal(mobile.voice,100);
  assert.deepEqual(mobile.stats,{received:100,sent:100,dropped:0,gaps:0,flush:0,maxInterval:20});
});

test('late speech resumes without an extra silence or burst on either transport',()=>{
  for(const mobile of [false,true]){
    const p=new AudioPump(mobile),times=[];
    let t=0;
    const v={playOpusPacket(packet){assert.ok(packet.length>3);times.push(t);return true}};
    try{
      p.push(pcm,0);
      t=mobile?20:0;p.step(v,t);
      const due=t+20;
      for(t=due;t<due+23;t++)p.step(v,t);
      p.push(pcm,t);p.push(pcm,t);p.step(v,t);
      for(let i=0;i<16;i++)p.step(v,++t);
      assert.deepEqual(times,[due-20,due+23,due+39]);
      assert.equal(p.dropped,0);
    }finally{p.close()}
  }
});

test('burst has a fixed deadline, counters survive cancellation and reset',()=>{
  const voice={playOpusPacket:()=>true,setSpeaking(){}},pump=new AudioPump(true);
  try{
    for(let i=0;i<6;i++)pump.push(pcm,0);
    assert.equal(pump.queue.length,5);
    assert.equal(pump.stats.dropped,1);
    pump.step(voice,0);
    assert.equal(pump.stats.sent,0);
    for(let t=20;t<=80;t+=20)pump.step(voice,t);
    pump.step(voice,100);
    assert.equal(pump.stats.sent,4);
    pump.step(voice,129);
    assert.equal(pump.tail,5);
    pump.step(voice,130);
    assert.equal(pump.tail,4);
    pump.push(pcm,150);pump.step(voice,150);
    assert.equal(pump.stats.gaps,1);
    pump.push(pcm,151);pump.flush();pump.step(voice,200);
    pump.push(pcm,220);pump.step(voice,220);
    pump.push(pcm,221);pump.step(voice,302);
    pump.reset();
    assert.deepEqual(pump.stats,{received:10,sent:6,dropped:3,gaps:1,flush:1,maxInterval:70});
  }finally{pump.close()}
});

test('source silence cancels gap detection, including a delayed tail',()=>{
  const voice={playOpusPacket:()=>true,setSpeaking(){}},pump=new AudioPump(true);
  try{
    pump.push(pcm,0);pump.step(voice,0);
    pump.step(voice,50);
    pump.push(Buffer.alloc(1920),70);pump.step(voice,70);
    pump.push(pcm,90);pump.step(voice,90);
    assert.equal(pump.stats.gaps,0);
    assert.equal(pump.stats.sent,2);
  }finally{pump.close()}
});

test('only Android reports cumulative audio stats on relay heartbeat',{timeout:6000},async()=>{
  const client=new EventEmitter(),key=randomBytes(32).toString('hex');
  for(const android of [false,true]){
    const {server}=startRelay(client,'pilot','100000000000000001',key,()=>false,0,'127.0.0.1',android);
    await once(server,'listening');
    const ws=new WebSocket('ws://127.0.0.1:'+server.address().port);
    try{
      await once(ws,'open');
      ws.send(JSON.stringify({secret:key}));
      await once(ws,'message');
      const report=JSON.parse((await once(ws,'message'))[0]);
      assert.deepEqual(report.stats,android?{received:0,sent:0,dropped:0,gaps:0,flush:0,maxInterval:0}:undefined);
    }finally{ws.terminate();server.close()}
  }
});

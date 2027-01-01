'use strict';
const assert=require('node:assert/strict');
const {AudioPump}=require('./live.cjs');
const {sync}=require('../web/road.js');

// A single slow utterance followed by three silent heartbeats must not
// provide three votes to the transport median, regardless of polling rate.
for(const mobile of [false,true]){
  const pump=new AudioPump(mobile),adjust=sync(180);
  const connection={ping:{udp:60},playOpusPacket:()=>true};
  const pcm=Buffer.alloc(1920,1);
  const speak=(t,rtt,packets=6)=>{
    connection.ping.udp=rtt;
    for(let i=0;i<packets;i++){
      pump.push(pcm,t+20*i);
      pump.step(connection,t+20*i+(mobile?20:10));
    }
    return pump.takeLag(connection,t+150);
  };
  try{
    for(const t of [0,1000,2000])assert.equal(adjust(180,true,speak(t,60),t),180);
    assert.equal(adjust(180,true,speak(3000,200),3000),180);
    for(const t of [4000,5000,6000]){
      const ms=pump.takeLag(connection,t);
      assert.equal(ms,null);
      assert.equal(adjust(180,true,ms,t),180);
    }
    assert.equal(adjust(180,true,speak(7000,200),7000),180);
    assert.equal(adjust(180,true,speak(8000,200),8000),195);
    assert.equal(adjust(180,true,null,8600),195);
    assert.equal(adjust(180,true,speak(9000,200),9000),210);
    assert.equal(speak(10000,200,4),null);
    assert.equal(speak(13000,200,4),null);
    assert.equal(adjust(180,true,null,22000),195);
    assert.equal(adjust(180,true,null,23000),180);
  }finally{pump.close()}
}
console.log('Independent transport samples, silence, sustained changes and fallback OK');

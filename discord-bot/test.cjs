'use strict';
const assert=require('node:assert/strict');
const {ChannelType}=require('discord.js');
const {allowed,voices,command,clip}=require('./bot.cjs');
const {generateDependencyReport}=require('@discordjs/voice');
const ch={type:ChannelType.GuildVoice,permissionsFor:()=>({has:()=>true})};
const i={inCachedGuild:()=>true,user:{id:'owner'},member:{voice:{channel:ch}},guild:{members:{me:{}}}};
assert.equal(allowed(i,'owner'),ch);
assert(!allowed(i,'stranger'));
assert(!allowed({...i,inCachedGuild:()=>false},'owner'));
ch.permissionsFor=()=>({has:()=>false});
assert(!allowed(i,'owner'));
i.member.voice.channel=null;
assert(!allowed(i,'owner'));
assert.throws(()=>clip('../token'),/voice/);
assert.equal(command.toJSON().options[0].choices.length,12);
assert.match(generateDependencyReport(),/davey: [0-9]/);
console.log('Access, voice list, DAVE OK');
async function audio(){
  for(const name of Object.keys(voices)){
    const r=clip(name);
    let packets=0;
    for await(const packet of r.playStream){
      assert(packet.length>0);
      packets++;
    }
    assert(packets>100);
    console.log(name,packets,'Opus packets');
  }
}
if(process.argv.includes('--audio'))audio().catch(e=>{console.error(e);process.exitCode=1});

const {EventEmitter,once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {WebSocket}=require('ws');
const {VoiceConnectionStatus:V}=require('@discordjs/voice');
const {AudioPump,startRelay}=require('./live.cjs');

function sample(){
  const data=Buffer.alloc(1920);
  for(let n=0;n<960;n++)data.writeInt16LE(Math.round(8192*Math.sin(n/17)),2*n);
  return data;
}
function connection(){
  const v=new EventEmitter();
  v.state={status:V.Connecting};
  v.packets=[];
  v.setSpeaking=flag=>{v.speaking=flag};
  v.playOpusPacket=data=>{v.packets.push(data);return true};
  v.change=status=>{v.state={status};v.emit('stateChange')};
  v.destroy=()=>v.change(V.Destroyed);
  return v;
}
{
  const v=connection(),p=new AudioPump();
  assert.equal(p.lag(v,0),null);
  for(let i=0;i<6;i++){p.push(sample(),20*i);p.step(v,20*i+12)}
  assert.equal(p.lag({ping:{udp:60,ws:100}},150),42);
  assert.equal(p.lag({ping:{ws:100}},150),62);
  assert.equal(p.lag({ping:{udp:60}},15000),null);
  p.close();
}
{
  const v=connection(),p=new AudioPump();
  p.push(sample(),100);p.step(v,100);
  assert.equal(v.packets.length,1);
  assert(v.packets[0].length>3);
  for(let i=1;i<=12;i++)p.push(sample(),100+i);
  assert.equal(p.queue.length,4);
  assert.equal(p.queue[0].now,109);
  p.step(v,119);assert.equal(v.packets.length,1);
  p.step(v,120);assert.equal(v.packets.length,2);
  p.step(v,220);
  assert.equal(p.queue.length,0);
  for(let n=1;n<=5;n++)p.step(v,220+n*20);
  assert.equal(v.packets.length,7);
  assert.equal(v.speaking,false);
  assert.throws(()=>p.push(Buffer.alloc(1),400),/PCM/);
  p.close();
  console.log('Opus 20 ms, immediate onset, bounded queue, stale frames and silence OK');
}

{
  const v=connection(),p=new AudioPump(),pcm=sample();
  // The bot timer runs before the WebSocket delivery at the same deadline.
  // A 1–9 ms wobble must not insert a 20 ms hole or build up queued speech.
  const arrivals=Array.from({length:50},(_,i)=>i*20+[0,1,0,9,3][i%5]);
  for(let t=0;t<=990;t++){
    if(t%5===0)p.step(v,t);
    if(arrivals[0]===t){
      arrivals.shift();
      p.push(pcm,t);p.step(v,t);
    }
  }
  assert.equal(v.packets.length,50);
  assert(v.packets.every(b=>b.length>3));
  assert.equal(p.dropped,0);
  assert.equal(p.queue.length,0);
  const due=p.next;
  for(const ms of [0,5,9,15,20,24])p.step(v,due+ms);
  assert.equal(v.packets.length,50);
  for(let n=0;n<5;n++)p.step(v,due+25+20*n);
  assert.equal(v.packets.length,55);
  assert(v.packets.slice(50).every(b=>b.length===3));
  assert.equal(v.speaking,false);
  p.close();
  console.log('PCM jitter, no mid-word silence, bounded tail OK');
}

async function transport(){
  const client=new EventEmitter(),key=randomBytes(32).toString('hex');
  const id='100000000000000001',owner='pilot';
  const me={voice:{channelId:null}};
  const states=new Map(),guild={available:true,voiceStates:{cache:states},members:{me}};
  const channel={guild,id,type:ChannelType.GuildVoice,permissionsFor:()=>({has:()=>true})};
  client.channels={cache:new Map([[id,channel]])};
  client.isReady=()=>true;
  let busy=false;
  const {server,live}=startRelay(client,owner,id,key,()=>busy,0);
  let v;
  live.join=opts=>{
    assert(opts.selfDeaf&&opts.daveEncryption&&opts.channelId===id);
    v=connection();
    return v;
  };
  await once(server,'listening');
  const open=()=>new WebSocket('ws://127.0.0.1:'+server.address().port);
  const until=async condition=>{
    const end=performance.now()+3000;
    while(!condition()){
      if(performance.now()>end)throw Error('relay timeout');
      await new Promise(resolve=>setTimeout(resolve,10));
    }
  };
  const invalid=async data=>{
    const s=open();
    await once(s,'open');
    s.send(data);
    await once(s,'close');
  };
  const read=async ws=>JSON.parse((await once(ws,'message'))[0]).status;
  try{
    await invalid(JSON.stringify({secret:key+'!'}));
    await invalid(sample());
    const s=open();
    await once(s,'open');
    s.send(JSON.stringify({secret:key}));
    assert.equal(await read(s),'off');
    await invalid(JSON.stringify({secret:key}));
    s.send(JSON.stringify({enabled:true}));
    assert.equal(await read(s),'waiting');
    states.set(owner,{channelId:id});
    busy=true;
    live.check();
    assert(!v);
    busy=false;
    live.check();
    assert.equal(live.status,'connecting');
    me.voice.channelId=id;
    v.change(V.Ready);
    assert.equal(live.status,'live');
    s.send(sample());
    await until(()=>v.packets.length);
    assert(v.packets[0].length>3);
    me.voice.channelId='other';
    live.check();
    assert.equal(v.state.status,V.Destroyed);
    me.voice.channelId=id;
    live.retryAt=0;live.check();v.change(V.Ready);
    assert.equal(live.status,'live');
    states.clear();live.check();
    assert.equal(live.status,'waiting');
    assert.equal(v.state.status,V.Destroyed);
    s.send(JSON.stringify({enabled:false}));
    await until(()=>!live.enabled);
    assert.equal(live.status,'off');
    states.set(owner,{channelId:id});
    s.send(JSON.stringify({enabled:true}));
    await until(()=>live.status==='connecting');
    v.change(V.Ready);
    assert.equal(live.status,'live');
    s.send(Buffer.alloc(1921));
    await once(s,'close');
    await until(()=>!live.enabled);
    assert.equal(v.state.status,V.Destroyed);
    console.log('Relay authentication, owner gate, /radio exclusion, move, reconnect and shutdown OK');
  }finally{
    for(const socket of server.clients)socket.terminate();
    server.close();
  }
}
transport().catch(e=>{console.error(e);process.exitCode=1});

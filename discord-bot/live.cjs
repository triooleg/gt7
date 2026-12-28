'use strict';
const {WebSocketServer, WebSocket}=require('ws');
const {timingSafeEqual}=require('node:crypto');
const {Events,ChannelType,PermissionFlagsBits:P}=require('discord.js');
const {joinVoiceChannel,VoiceConnectionStatus:V}=require('@discordjs/voice');
const Opus=require('opusscript');
const silence=Buffer.from([0xf8,0xff,0xfe]);
const empty=Buffer.alloc(1920);

// One 20 ms mono frame per Discord packet. No stream prefetch or unbounded
// backpressure: missed deadlines must not become delayed instructions.
class AudioPump {
  constructor(){
    this.encoder=new Opus(48000,1,Opus.Application.VOIP);
    this.reset();
  }
  reset(){
    this.queue=[];this.next=0;this.tail=0;
    this.residence=[];
    this.sent=0;this.dropped=0;
  }
  lag(connection,now){
    // The receiving console buffer is not observable. Only estimate changes
    // on our leg of the voice connection, never the absolute time at the TV.
    const ping=connection?.ping;
    const rtt=Number.isFinite(ping?.udp)&&ping.udp>0?ping.udp:ping?.ws;
    const fresh=this.residence.filter(f=>now-f.at<12000).map(f=>f.ms).sort((a,b)=>a-b);
    if(fresh.length<5||!Number.isFinite(rtt)||rtt<0||rtt>1000)return null;
    return Math.round(rtt/2+fresh[fresh.length>>1]);
  }
  close(){this.reset();this.encoder.delete()}
  push(frame,now){
    if(frame.length!==1920)throw Error('PCM');
    if(this.queue.length===4){this.queue.shift();this.dropped++}
    this.queue.push({frame,now});
  }
  step(connection,now){
    if(now<this.next)return;
    while(this.queue.length&&now-this.queue[0].now>80){this.queue.shift();this.dropped++}
    // The 5 ms timer can beat a PCM delivery by a few milliseconds. Don't
    // insert a whole silent packet mid-word. Only wait for missing input at
    // the first tail deadline, never for a queued frame or a new utterance.
    if(!this.queue.length&&this.tail===5&&now-this.next<10)return;
    const chunk=this.queue.shift(),sample=chunk?.frame;
    if(sample&&!sample.equals(empty)){
      this.tail=5;
      if(!connection.playOpusPacket(this.encoder.encode(sample,960)))throw Error('voice');
      this.residence.push({at:now,ms:now-chunk.now});
      if(this.residence.length>51)this.residence.shift();
      this.sent++;
    }else if(this.tail){
      if(!connection.playOpusPacket(silence))throw Error('silence');
      if(!--this.tail){
        connection.setSpeaking(false);
        console.log('Opus sent',this.sent,'dropped',this.dropped);
        this.sent=this.dropped=0;
      }
    }else{
      this.next=0;
      return;
    }
    // Keep the clock phase during ordinary jitter, never burst after a stall.
    this.next=!this.next||now-this.next>20?now+20:Math.max(this.next+20,now+16);
  }
}

class Live {
  constructor(client,owner,channel,busy,notify,join=joinVoiceChannel){
    Object.assign(this,{client,owner,channel,busy,notify,join});
    this.status='off';this.enabled=false;this.retryAt=0;
  }
  statusTo(state){
    if(state===this.status)return;
    this.status=state;
    this.notify(state);
  }
  enable(value){
    if(this.enabled===value)return;
    this.enabled=value;
    this.retryAt=0;
    this.check();
  }
  stop(status){
    const connection=this.connection;
    this.connection=null;
    this.pump?.close();
    this.pump=null;
    if(connection&&connection.state.status!==V.Destroyed)connection.destroy();
    this.statusTo(status);
  }
  fail(){
    this.retryAt=performance.now()+5000;
    this.stop('error');
  }
  check(){
    if(!this.enabled)return this.stop('off');
    const client=this.client,ch=client.channels.cache.get(this.channel);
    if(this.busy()||!client.isReady()||ch?.type!==ChannelType.GuildVoice||!ch.guild.available||
       ch.guild.voiceStates.cache.get(this.owner)?.channelId!==this.channel)return this.stop('waiting');
    if(performance.now()<this.retryAt)return this.statusTo('error');
    const me=ch.guild.members.me;
    if(!me||!ch.permissionsFor(me)?.has([P.ViewChannel,P.Connect,P.Speak]))return this.fail();
    if(this.connection){
      const status=this.connection.state.status;
      const here=me.voice.channelId;
      if(here&&here!==ch.id||status===V.Destroyed||status===V.Disconnected)return this.fail();
      if(status===V.Ready&&here===ch.id){
        if(me.voice.serverMute||me.voice.suppress){
          this.pump.reset();
          this.connection.setSpeaking(false);
          return this.statusTo('waiting');
        }
        this.statusTo('live');
      }else{
        if(this.status==='live'||performance.now()>this.timeout)return this.fail();
        this.statusTo('connecting');
      }
      return;
    }
    this.statusTo('connecting');
    try{
      this.pump=new AudioPump();
      this.timeout=performance.now()+15000;
      const v=this.connection=this.join({guildId:ch.guild.id,channelId:ch.id,
        adapterCreator:ch.guild.voiceAdapterCreator,selfDeaf:true,selfMute:false,daveEncryption:true});
      v.on('error',()=>{if(this.connection===v)this.fail()});
      v.on('stateChange',()=>{if(this.connection===v)this.check()});
    }catch{this.fail()}
  }
  audio(frame){
    if(this.status!=='live')return;
    this.pump.push(frame,performance.now());
    this.tick();
  }
  tick(){
    if(this.status!=='live')return;
    try{this.pump.step(this.connection,performance.now())}catch{this.fail()}
  }
}

function startRelay(client,owner,channel,secret,busy,port=8099,host=undefined){
  if(!/^\d{15,22}$/.test(channel)||Buffer.byteLength(secret)<32)throw Error('relay configuration');
  const expected=Buffer.from(secret);
  const server=new WebSocketServer({port,host,maxPayload:2048,perMessageDeflate:false});
  let runner;
  function report(status){
    const lagMs=status==='live'?live.pump?.lag(live.connection,performance.now())??null:null;
    if(runner?.readyState===WebSocket.OPEN)runner.send(JSON.stringify({status,lagMs}));
  }
  const live=new Live(client,owner,channel,busy,report);
  const check=()=>live.check();
  const disconnect=()=>{if(live.enabled)live.stop('waiting')};
  client.on(Events.VoiceStateUpdate,check);
  client.on(Events.ShardDisconnect,disconnect);
  const clock=setInterval(()=>live.tick(),5);
  const heart=setInterval(()=>{
    if(!runner)return;
    if(performance.now()-runner.lastPong>5000){runner.terminate();return}
    runner.ping();
    check();
    report(live.status);
  },1000);
  server.on('connection',ws=>{
    const timeout=setTimeout(()=>ws.terminate(),3000);
    ws.on('error',()=>ws.terminate());
    ws.on('close',()=>{
      clearTimeout(timeout);
      if(runner===ws){runner=null;live.enable(false)}
    });
    ws.on('pong',()=>{ws.lastPong=performance.now()});
    ws.on('message',(data,binary)=>{
      if(ws.readyState!==WebSocket.OPEN)return;
      try{
        if(ws!==runner){
          if(binary||runner)return ws.terminate();
          const {secret}=JSON.parse(data);
          if(typeof secret!=='string'||Buffer.byteLength(secret)!==expected.length||
             !timingSafeEqual(Buffer.from(secret),expected))return ws.terminate();
          clearTimeout(timeout);
          runner=ws;
          ws.lastPong=performance.now();
          report('off');
        }else if(binary){
          if(data.length!==1920)return ws.terminate();
          live.audio(data);
        }else{
          const msg=JSON.parse(data);
          if(typeof msg.enabled==='boolean')live.enable(msg.enabled);
          else if(msg.flush===true){
            if(live.pump)live.pump.queue.length=0;
          }
          else ws.terminate();
        }
      }catch{ws.terminate()}
    });
  });
  server.on('close',()=>{
    clearInterval(clock);clearInterval(heart);
    client.off(Events.VoiceStateUpdate,check);
    client.off(Events.ShardDisconnect,disconnect);
    live.enable(false);
  });
  return {server,live};
}
module.exports={AudioPump,Live,startRelay};

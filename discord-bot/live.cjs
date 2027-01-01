'use strict';
const {WebSocketServer, WebSocket}=require('ws');
const {timingSafeEqual}=require('node:crypto');
const {Events,ChannelType,PermissionFlagsBits:P}=require('discord.js');
const {joinVoiceChannel,VoiceConnectionStatus:V}=require('@discordjs/voice');
const Opus=require('opusscript');
const silence=Buffer.from([0xf8,0xff,0xfe]);
const empty=Buffer.alloc(1920);
const counters=()=>({received:0,sent:0,dropped:0,gaps:0,flush:0,maxInterval:0});

// One 20 ms mono frame per Discord packet. No stream prefetch or unbounded
// backpressure: missed deadlines must not become delayed instructions.
class AudioPump {
  constructor(android=false,stats=android?counters():null){
    this.stats=stats;
    this.encoder=new Opus(48000,1,Opus.Application.VOIP);
    if(android){
      // Opus in-band FEC for voice receivers that can recover a lost packet.
      this.encoder.encoderCTL(4002,24000); // OPUS_SET_BITRATE
      this.encoder.encoderCTL(4012,1);     // OPUS_SET_INBAND_FEC
      this.encoder.encoderCTL(4014,10);    // OPUS_SET_PACKET_LOSS_PERC
    }
    this.reset();
  }
  reset(){
    if(this.stats&&this.queue)this.stats.dropped+=this.queue.length;
    this.queue=[];this.next=0;this.tail=0;
    this.gapPending=this.inSpeech=false;
    this.residence=[];
    this.sent=0;this.dropped=0;
  }
  lag(connection,now){
    // The receiving console buffer is not observable. Only estimate changes
    // on our leg of the voice connection, never the absolute time at the TV.
    const ping=connection?.ping;
    const rtt=Number.isFinite(ping?.udp)&&ping.udp>0?ping.udp:ping?.ws;
    const fresh=this.residence.filter(f=>now-f.at>=0&&now-f.at<2000).map(f=>f.ms).sort((a,b)=>a-b);
    if(fresh.length<5||!Number.isFinite(rtt)||rtt<0||rtt>1000)return null;
    return Math.round(rtt/2+fresh[fresh.length>>1]);
  }
  takeLag(connection,now){
    // A heartbeat during silence is not another observation. Require at
    // least five new voiced packets for each independent transport sample.
    const ms=this.lag(connection,now);
    if(ms!==null)this.residence.length=0;
    return ms;
  }
  close(){this.reset();this.encoder.delete()}
  flush(){
    this.queue.length=0;
    // A deliberate cancellation is not a mid-word gap or a transport drop.
    this.gapPending=this.inSpeech=false;
    if(this.stats)this.stats.flush++;
  }
  drop(){
    this.queue.shift();this.dropped++;
    if(this.stats)this.stats.dropped++;
  }
  push(frame,now){
    if(frame.length!==1920)throw Error('PCM');
    if(this.stats)this.stats.received++;
    // A coalesced Android delivery may include a frame due now and four
    // followers. The playback deadline below still discards PCM over 80 ms.
    if(this.queue.length===(this.stats?5:4))this.drop();
    // One packet of runway at the start of an Android talkspurt. The phone
    // advances its cue schedule by the same amount. Never wait per packet.
    if(this.stats&&!this.next&&!this.queue.length)this.next=now+20;
    this.queue.push({frame,now});
  }
  step(connection,now){
    if(now<this.next)return;
    while(this.queue.length&&now-this.queue[0].now>80)this.drop();
    // The 5 ms timer can beat a PCM delivery by a few milliseconds. Don't
    // insert a whole silent packet mid-word. Only wait for missing input at
    // the first tail deadline, never for a queued frame or a new utterance.
    // A late WebSocket callback can contain two 20 ms frames. Leave room
    // for the second callback plus a timer tick, only while input is absent.
    if(!this.queue.length&&this.tail===5&&now-this.next<(this.stats?30:25))return;
    const chunk=this.queue.shift(),sample=chunk?.frame;
    if(sample&&!sample.equals(empty)){
      this.tail=5;
      if(!connection.playOpusPacket(this.encoder.encode(sample,960)))throw Error('voice');
      if(this.stats){
        if(this.inSpeech)this.stats.maxInterval=Math.max(this.stats.maxInterval,Math.round(now-this.lastVoice));
        this.lastVoice=now;
        this.stats.sent++;
        if(this.gapPending)this.stats.gaps++;
        this.inSpeech=true;
        this.gapPending=false;
      }
      this.residence.push({at:now,ms:now-chunk.now});
      if(this.residence.length>51)this.residence.shift();
      this.sent++;
    }else if(this.tail){
      if(!connection.playOpusPacket(silence))throw Error('silence');
      if(this.stats){
        if(sample)this.gapPending=this.inSpeech=false; // source silence
        else if(this.inSpeech)this.gapPending=true;
      }
      if(!--this.tail){
        this.gapPending=this.inSpeech=false;
        connection.setSpeaking(false);
        if(!this.stats)console.log('Opus sent',this.sent,'dropped',this.dropped);
        this.sent=this.dropped=0;
      }
    }else{
      this.next=0;
      return;
    }
    // Keep the clock phase during ordinary jitter, never burst after a stall.
    // After an underrun, recover the phase in steps of at most 4 ms if
    // more speech is already waiting. Never burst or extend the 80 ms TTL.
    const backlog=sample&&this.queue.length>0&&this.next&&now-this.next>20;
    this.next=backlog?now+16:(!this.next||now-this.next>20?now+20:Math.max(this.next+20,now+16));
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
      this.pump=new AudioPump(!!this.stats,this.stats);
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

function startRelay(client,owner,channel,secret,busy,port=8099,host=undefined,android=false){
  if(!/^\d{15,22}$/.test(channel)||Buffer.byteLength(secret)<32)throw Error('relay configuration');
  const expected=Buffer.from(secret);
  const server=new WebSocketServer({port,host,maxPayload:2048,perMessageDeflate:false});
  let runner;
  function report(status){
    if(runner?.readyState!==WebSocket.OPEN)return;
    const lagMs=status==='live'?live.pump?.takeLag(live.connection,performance.now())??null:null;
    runner.send(JSON.stringify({status,lagMs,stats:live.stats}));
  }
  const live=new Live(client,owner,channel,busy,report);
  if(android)live.stats=counters();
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
            if(live.pump)live.pump.flush();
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

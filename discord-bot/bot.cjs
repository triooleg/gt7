'use strict';
const fs=require('node:fs');
const {startRelay}=require('./live.cjs');
const {Readable}=require('node:stream');
const {Client,Events,GatewayIntentBits,ChannelType,MessageFlags,SlashCommandBuilder,
  InteractionContextType,PermissionFlagsBits:P}=require('discord.js');
const {joinVoiceChannel,entersState,VoiceConnectionStatus,createAudioPlayer,
  createAudioResource,StreamType,AudioPlayerStatus}=require('@discordjs/voice');

const voices={denis:'Денис RU',irina:'Ирина RU',dmitri:'Дмитрий RU',denis_uk:'Денис UK',
  irina_uk:'Ірина UK',dmitri_uk:'Дмитро UK',mykyta:'Микита UK',lada:'Лада UK',tetiana:'Тетяна UK',
  alex:'Alex EN',sam:'Sam EN',jordan:'Jordan EN'};
const command=new SlashCommandBuilder().setName('radio').setDescription('Homecat 80 · проверка звука инженера')
  .setContexts(InteractionContextType.Guild)
  .addStringOption(o=>o.setName('voice').setDescription('Голос инженера')
    .addChoices(...Object.entries(voices).map(([value,name])=>({value,name}))));

function clip(name,audio='/audio'){
  if(!Object.hasOwn(voices,name))throw Error('voice');
  const pcm=fs.readFileSync(require('node:path').join(audio,name+'.pcm'));
  if(!pcm.length||pcm.length%3840||pcm.length>192000*20)throw Error('audio');
  return createAudioResource(Readable.from([pcm]),{inputType:StreamType.Raw});
}

function allowed(i,owner){
  if(!i.inCachedGuild()||i.user.id!==owner)return;
  const ch=i.member.voice.channel;
  if(ch?.type===ChannelType.GuildVoice&&ch.permissionsFor(i.guild.members.me)?.has(
    [P.ViewChannel,P.Connect,P.Speak]))return ch;
}

async function play(ch,resource,stillHere){
  const connection=joinVoiceChannel({guildId:ch.guild.id,channelId:ch.id,
    adapterCreator:ch.guild.voiceAdapterCreator,selfDeaf:true,selfMute:false,daveEncryption:true});
  const player=createAudioPlayer();
  let failed=false;
  const stop=()=>{
    failed=true;
    player.stop(true);
    if(connection.state.status!==VoiceConnectionStatus.Destroyed)connection.destroy();
  };
  connection.on('error',stop);
  player.on('error',stop);
  connection.on(VoiceConnectionStatus.Disconnected,stop);
  const check=setInterval(()=>{if(!stillHere())stop()},250);
  try{
    await entersState(connection,VoiceConnectionStatus.Ready,15000);
    if(!stillHere())throw Error('left');
    connection.subscribe(player);
    player.play(resource);
    await entersState(player,AudioPlayerStatus.Playing,5000);
    await entersState(player,AudioPlayerStatus.Idle,22000);
    if(failed)throw Error('interrupted');
  }finally{
    clearInterval(check);
    stop();
  }
}

async function main(native){
  const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildVoiceStates]});
  let busy=false,owner,relay;
  client.on(Events.Error,()=>console.error('Ошибка подключения Discord'));
  client.once(Events.ClientReady,async()=>{
    try{
      const app=await client.application.fetch();
      owner=app.owner?.id;
      if(!owner||app.owner.members)throw Error('personal application required');
      await app.commands.create(command.toJSON());
      console.log('Готов к /radio');
      if(native){
        relay=startRelay(client,owner,native.channel,native.secret,()=>busy,0,'127.0.0.1');
        relay.server.once('listening',()=>native.onReady(relay.server.address().port));
      }else if(fs.existsSync('/run/homecat/relay')&&fs.existsSync('/run/homecat/channel')){
        const read=key=>fs.readFileSync('/run/homecat/'+key,'utf8').trim();
        relay=startRelay(client,owner,read('channel'),read('relay'),()=>busy);
        console.log('Приём звука инженера включён');
      }
    }catch{console.error('Ошибка настройки. Нужен личный бот с поддержкой команд.');client.destroy()}
  });
  client.on(Events.InteractionCreate,async i=>{
    if(!i.isChatInputCommand()||i.commandName!=='radio')return;
    let acquired=false;
    try{
      const ch=allowed(i,owner);
      if(relay?.live.enabled){
        await i.reply({content:'Включена передача инженера. Используйте проверку звука в Homecat 80.',flags:MessageFlags.Ephemeral});
        return;
      }
      if(!ch||busy){
        await i.reply({content:busy?'Проверка уже идёт.':'Владелец бота должен войти в доступный голосовой канал. Проверь права подключения и речи.',flags:MessageFlags.Ephemeral});
        return;
      }
      busy=acquired=true;
      await i.deferReply({flags:MessageFlags.Ephemeral});
      await play(ch,clip(i.options.getString('voice')||'denis',native?.audio),()=>i.member.voice.channelId===ch.id&&
        (!i.guild.members.me.voice.channelId||i.guild.members.me.voice.channelId===ch.id));
      await i.editReply('Передача завершена. Проверь, слышен ли голос вместе с игрой.');
    }catch{
      if(i.deferred)await i.editReply('Передача не удалась. Проверь доступ к голосовому каналу и сеть.').catch(()=>{});
    }finally{if(acquired){busy=false;relay?.live.check()}}
  });
  if(native)return client.login(native.token);
  const secret='/run/homecat/token';
  if(!fs.existsSync(secret)){
    console.log('Ожидание настройки Discord');
    await new Promise(resolve=>{
      const watch=setInterval(()=>{if(fs.existsSync(secret)){clearInterval(watch);resolve()}},3000);
    });
  }
  await client.login(fs.readFileSync(secret,'utf8').trim());
}
if(require.main===module)main().catch(()=>{console.error('Не удалось подключить бота. Проверь настройки.');process.exitCode=1});
module.exports={allowed,voices,command,clip,main};

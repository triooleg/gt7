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
assert.equal(command.toJSON().options[0].choices.length,9);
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

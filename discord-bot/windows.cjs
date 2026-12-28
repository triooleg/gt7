'use strict';
// Private pipe from the launcher. Neither command lines nor the browser's
// environment should contain the bot token.
const fs=require('node:fs');
const crypto=require('node:crypto');
const bot=require('./bot.cjs');
const runner=require('./runner/runner.cjs');

function options(input){
  const origin=new URL(input.origin);
  if(origin.protocol!=='https:'||origin.origin!==input.origin)throw Error('origin');
  const cert=new crypto.X509Certificate(input.cert);
  const pin=crypto.createHash('sha256').update(cert.publicKey.export({type:'spki',format:'der'})).digest('base64');
  return {origin:origin.origin,pin,ca:input.ca,key:input.key,secret:crypto.randomBytes(32).toString('hex')};
}

async function start(input){
  const cfg=options(input);
  if(process.argv.includes('--probe'))return runner.probe(cfg);
  await bot.main({
    channel:input.channel,audio:input.audio,token:input.token,secret:cfg.secret,
    async onReady(port){
      // The real listener must already own the ephemeral loopback port before
      // the runner sends its one-process session key.
      for(;;){
        try{await runner.run({...cfg,port})}
        catch{await new Promise(resolve=>setTimeout(resolve,2500))}
      }
    }
  });
}

if(require.main===module){
  // Node's Windows stdin pipe can be non-blocking.
  let raw='';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data',chunk=>{raw+=chunk;if(raw.length>32768)process.exit(1)});
  process.stdin.once('end',async()=>{
    try{const input=JSON.parse(raw);raw='';await start(input)}
    catch{console.error('Discord startup failed');process.exit(1)}
  });
}
module.exports={options};

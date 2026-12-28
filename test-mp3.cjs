'use strict';
const assert=require('node:assert/strict');
async function run(){
 const browser=await require('playwright-core').chromium.launch();
 try{
  const page=await browser.newPage(),files=[];
  page.on('pageerror',console.error);
  await page.route('http://localhost/**',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.method()==='POST'){
    files.push([Number(url.searchParams.get('offset')),req.postDataBuffer()]);
    return route.fulfill({status:204});
   }
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<script src="/race-recorder.js"></script>'});
   if(/^\/(race-recorder|pcm-worklet|mp3-worker|lame)\.js$/.test(url.pathname))
    return route.fulfill({path:'web'+url.pathname,contentType:'application/javascript'});
   return route.abort();
  });
  await page.goto('http://localhost/');
  await page.evaluate(async()=>{
   const ctx=window.ctx=new AudioContext({sampleRate:48000});
   await ctx.resume();
   const mix=ctx.createGain();
   window.tap=createRaceRecorder(ctx,mix);
   tap({sid:'a'.repeat(32),offset:0});
   for(const start of [.6,2.2]){
    const tone=ctx.createOscillator();
    tone.connect(mix);
    tone.start(ctx.currentTime+start);tone.stop(ctx.currentTime+start+.4);
   }
   window.begin=ctx.currentTime;
  });
  await page.waitForFunction(()=>ctx.currentTime-begin>=3.2,null,{timeout:8000});
  assert(files.length>0,'no live MP3 upload');
  const before=files.length;
  await page.evaluate(()=>tap(null));
  for(let i=0;i<40&&files.length===before;i++)await new Promise(r=>setTimeout(r,50));
  assert(files.length>before);
  const audio=Buffer.concat(files.map(x=>x[1]));
  let offset=0;
  for(const [start,b] of files){
   assert.equal(start,offset);assert(b.length<=20000);offset+=b.length;
  }
  for(let i=0;i<audio.length;i+=288)assert.equal(audio.readUInt32BE(i),0xfffb74c4);
  const levels=await page.evaluate(async data=>{
   const b=await ctx.decodeAudioData(new Uint8Array(data).buffer);
   const peak=t=>Math.max(...b.getChannelData(0).slice(t*48000,t*48000+4800));
   return [b.duration,peak(.72),peak(1.4),peak(2.32)];
  },[...audio]);
  assert(levels[0]>3&&levels[1]>.5&&levels[2]<.01&&levels[3]>.5,JSON.stringify(levels));
  console.log('Live MP3 chunks, two tones and silence OK',audio.length,levels);
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))run().catch(e=>{console.error(e);process.exitCode=1});

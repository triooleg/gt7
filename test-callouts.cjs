'use strict';
const assert=require('node:assert/strict');
const road=require('./web/road.js');
const f={sid:'s',lid:'l',car:1,lap:2,last:85769,gas:99,brake:0,speed:180,straight:true,
 gridPosition:7,totalCars:16};
const g={car:1,duration:45,path:Array.from({length:181},(_,i)=>[i*12.5,0,0,i/4,i*12.5,180]),
 zones:[{marks:[10,11,12,13].map(t=>({t}))}]};
const t={sid:'s',lid:'l',locked:true,quiet:true,g,before:{time:3},index:12};
assert(road.lapWindow(f,t,3));
assert(!road.lapWindow(f,t,3.6));
for(const field of ['pitActive','offTrack','pitExit','finished','trafficConfirmed','brake']){
 assert(!road.lapWindow({...f,[field]:10},t,1));
}
assert(!road.lapWindow(f,{...t,locked:false},1));
assert(!road.lapWindow(f,{...t,index:52,before:{time:13}},1));
assert(!road.lapWindow(f,{...t,index:174,before:{time:43.5}},2));
assert(!road.lapWindow({...f,speed:280},t,2));
async function run(){
 const browser=await require('playwright-core').chromium.launch();
 try{
  const page=await browser.newPage();
  await require('./test-portrait.cjs').setupPortrait(page,true);
  await page.goto('http://localhost/');
  await page.waitForFunction(()=>!$('live').hidden&&ws.readyState===1);
  const results=await page.evaluate(async f=>{
   await resumeAudio(true);setVoice(true,false);cancel(false);
   state='running';radioFrame=f;raceSession=f.sid;trainer=null;last=performance.now();
   const buffer=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate);
   const event={kind:'position',rankOnly:true,position:7,totalCars:16,lap:1,sid:'s',voice:roleVoice('spotter'),
    id:'rank',priority:2,ttl:30,text:'Место 7.'};
   const result=[];
   for(const rank of [6,7]){
    raceUpdates.set('position',{event,expires:performance.now()+30000,buffer});
    playUpdate({...f,gridPosition:rank});
    result.push(current?.id||'-');
   }
   cancel(false);radioFreeAt=0;
   for(const menu of [false,true]){
    const id=menu?'menu':'time';
    lapReport={event:{id,kind:'lap_result',sid:'s',lap:1,voice:selector.value,
     last_ms:f.last,lapTimeOnly:true,priority:2,ttl:300,text:'Время круга'},
     expires:performance.now()+300000,buffer,offset:0,playing:false};
    if(menu)frame({source:'live',state:'menu',f:null,hz:60,age:0,stats:{},generation});
    else playLapReport(f);
    result.push(current?.id||'-');
    cancel(false);radioFreeAt=0;
   }
   return result;
  },f);
  assert.deepEqual(results,['-','rank','time','menu']);
  console.log('PASS compact position, lap and return to menu');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))run().catch(e=>{console.error(e);process.exitCode=1});

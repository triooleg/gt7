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
const rank={sid:'s',rankOnly:true,position:7,totalCars:16};
assert(road.spotCurrent(rank,{...f,total:14,totalCars:12},30));
assert(!road.spotCurrent(rank,{...f,gridPosition:8},30));
assert(!road.spotCurrent(rank,{...f,sid:'next'},30));
assert(road.rankWindow({kind:'grid'},{...f,lap:1,t:1,speed:0},null,2));
const rolling={...f,lap:1,t:2};
assert(!road.rankWindow({kind:'grid'},rolling,{locked:false},2));
assert(road.rankWindow({kind:'grid'},rolling,null,2));
assert(road.rankWindow({kind:'grid'},{...rolling,t:6},{locked:false},2));
assert(road.rankWindow({kind:'grid'},rolling,t,2));
const braking={cue:{key:'brake'},lid:'l'};
assert(road.holdBrake(braking,f,t,50,.003));
assert(!road.holdBrake(braking,f,t,180,.003));
assert(!road.holdBrake(braking,{...f,gear:'R'},t,50,.003));
assert(!road.holdBrake({...braking,cue:{key:'gas'}},f,t,50,.003));
assert(!road.holdBrake(braking,f,t,50,.2));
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
   const saved=trainer;
   trainer={locked:false,before:{time:1}};
   current={sid:'s',longRadio:true};
   if(radioUnsafe(f,20))throw Error('short loss of guide');
   current.unlockedAt=performance.now()-260;
   if(!radioUnsafe(f,20))throw Error('sustained loss of guide');
   trainer={locked:false};
   current={sid:f.sid,studyLap:'study',longRadio:true};
   const lifted={...f,lid:'study',straight:false,gas:0,brake:8};
   if(radioUnsafe(lifted,20)||!radioUnsafe({...lifted,pitActive:true},20)||
      !radioUnsafe({...lifted,offTrack:true},20)||!radioUnsafe(lifted,250))throw Error('learning radio');
   trainer.locked=true;
   if(!radioUnsafe(lifted,20))throw Error('normal brake guard');
   trainer=saved;current=null;
   lapReport={event:{receivedAt:performance.now()},loading:true};
   raceUpdates.set('position',{event:{...event,id:'waiting-rank'},expires:performance.now()+30000,buffer});
   playUpdate(f);
   if(current||!raceUpdates.has('position'))throw Error('spotter overtook lap while decoding');
   lapReport.event.receivedAt-=350;playUpdate(f);
   if(current?.id!=='waiting-rank')throw Error('slow lap download blocked spotter');
   cancel(false);
   last=performance.now()-230;
   raceUpdates.set('position',{event,expires:performance.now()+30000,buffer});
   playUpdate(f);
   if(current||!raceUpdates.has('position'))throw Error('late rank frame');
   last=performance.now();playUpdate(f);
   if(current?.id!=='rank')throw Error('fresh rank frame');
   cancel(false);
   const original=audioBuffer;
   let loads=0;
   try{
    audioBuffer=async()=>{if(++loads===1)throw Error('network');return buffer};
    queueUpdate({...event,id:'retry',audio:true});
    const item=raceUpdates.get('position');
    await new Promise(resolve=>setTimeout(resolve,0));
    if(item.loading||item.buffer||loads!==1)throw Error('first rank fetch');
    item.retryAt=0;last=performance.now();playUpdate(f);
    await new Promise(resolve=>setTimeout(resolve,0));
    last=performance.now();playUpdate(f);
    if(current?.id!=='retry'||loads!==2)throw Error('rank retry');
    cancel(false);
    audioBuffer=async()=>{throw Error('network')};
    queueUpdate({...event,id:'missing',audio:true});
    const missing=raceUpdates.get('position');
    await new Promise(resolve=>setTimeout(resolve,0));
    missing.retryAt=0;last=performance.now();playUpdate(f);
    await new Promise(resolve=>setTimeout(resolve,0));
    last=performance.now();playUpdate(f);
    if(current||missing.attempts!==2||raceUpdates.has('position'))throw Error('unbounded rank retry');
   }finally{audioBuffer=original}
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
   state='running';radioFrame=f;last=performance.now();
   const g={car:1,trackId:'east',duration:45,path:Array.from({length:181},(_,i)=>[i*12.5,0,0,i/4,i*12.5,180]),
    zones:[{marks:[20,21,22,23].map(t=>({t}))}]};
   trainer={sid:f.sid,lid:f.lid,locked:true,g,before:{time:3},index:12,radioRoom:10};
   confirmed=f.lid;guide=g;
   const plan={revision:12,status:'active',car:1,trackId:'east',goals:[{n:1}],index:0};
   exerciseClip={key:[f.sid,12,voiceQuery('coach')].join('/'),buffer};
   const level=prefs.getItem('coachLevel');
   prefs.setItem('coachLevel','0');playExercise(plan,f,20);
   if(current||exerciseClip.sent)throw Error('muted plan consumed');
   if(level==null)localStorage.removeItem('coachLevel');else prefs.setItem('coachLevel',level);
   playExercise(plan,f,220);
   playExercise({...plan,waiting:'conditions'},f,20);
   trainer.radioRoom=.1;playExercise(plan,f,20);
   if(current||exerciseClip.sent)throw Error('blocked plan');
   trainer.radioRoom=10;playExercise(plan,f,20);
   if(current?.exercise!==12||voiceRole(current)!=='coach')throw Error('plan playback');
   cancel(false);playExercise(plan,f,20);
   if(current)throw Error('repeated plan');
   const stopped={...f,speed:0,gas:0,brake:100},m={source:'live',debrief:'481'};
   stoppedReview={key:['481',f.sid,f.lid,roleVoice('coach')].join('/'),index:0,
    loaded:0,items:['Поворот один'],buffer};
   radioFrame=stopped;last=performance.now();radioFreeAt=0;
   stopReview(m,stopped,20);
   if(!current?.debrief)throw Error('review not started');
   stopReview(m,{...stopped,speed:1},20);
   if(current||priority||stoppedReview)throw Error('review survived movement');
   const fuel={kind:'fuel',sid:f.sid,lap:f.lap,id:'fuel-a',voice:roleVoice({kind:'fuel'}),
    priority:2,ttl:30,text:'Топливо. 40 процентов. Запас на 4 круга.'};
   async function checkFuel(frame,event,expected){
    radioFrame=frame;last=performance.now();radioFreeAt=0;
    raceUpdates.set(event.kind,{event,buffer,expires:last+30000});
    playUpdate(frame);
    await new Promise(resolve=>setTimeout(resolve,15));
    if((current?.id===event.id)!==expected)throw Error('fuel playback '+event.id+' '+current?.id);
    cancel(false);raceUpdates.clear();
   }
   const learned=trainer;trainer=null;
   await checkFuel({...f,straight:false},fuel,false);
   trainer={...learned,radioRoom:.7};
   await checkFuel(f,fuel,false);
   trainer=learned;
   await checkFuel(f,fuel,true);
   await checkFuel(f,{...fuel,id:'fuel-b',priority:3},false);
   await checkFuel({...f,fuel:40,capacity:100},{...fuel,kind:'straight',id:'stats',percent:40},false);
   await checkFuel({...f,lap:3},{...fuel,id:'next',lap:3},true);
   await checkFuel({...f,sid:'next'},{...fuel,id:'new-session',sid:'next'},true);
   return result;
  },f);
  assert.deepEqual(results,['-','rank','time','menu']);
  console.log('PASS compact position, lap and return to menu');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))run().catch(e=>{console.error(e);process.exitCode=1});

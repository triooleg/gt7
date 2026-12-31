const assert=require('node:assert/strict');
const A=require('./web/voice-commands.js').create();
const c={input:'wheel',mode:'speed',surface:'dry',reference:'a'};
const m={lossZone:3,f:{sid:'run',car:5}};
function lap(i){
 Object.assign(m.f,{lap:i,lid:'l'+i});
 A.review({...c,config:'track',car:5,sid:'run',lid:'l'+(i-1),quality:1,
  rows:[{n:3,source:'a',kind:'corner',quality:1,ms:5000+i*100,ref_ms:5000,
   confirmations:3,delta:{gas_m:i*2}}]}, {...m.f,mode:c.mode});
}
lap(2);
assert.equal(A.resolve('previousLoss',m,1,c),'missing');
lap(3);
assert.equal(A.resolve('loss',m,5,c),'loss');
assert.deepEqual(A.answer(A.resolve('previousLoss',m,10,c),m,c),['areaSlower',.2]);
assert.deepEqual(A.answer(A.resolve('whyLoss',m,12,c),m,c),['gasLater',4]);
assert.equal(A.resolve('previousLoss',m,14,{...c,surface:'wet'}),'missing');
assert.equal(A.resolve('previousLoss',m,20000,c),'missing');
A.reset();
assert.equal(A.resolve('previousLoss',m,15,c),'missing');
console.log('Bounded previous lap context OK');
const {localProvider,matchLocal}=require('./web/voice-commands.js');
const {registry}=require('./web/questions.js');
assert.equal(matchLocal({text:'please show remaining fuel amount',aliases:[['fuel',['remaining fuel amount']]]}),'fuel');
assert.equal(matchLocal({text:'disable remaining fuel amount',aliases:[['fuel',['remaining fuel amount']]]}),null);
(async()=>{
 const p=localProvider();
 const opts={version:1,memoryGB:4};
 for(const bad of [{hot:true},{memoryGB:1},{version:2}]){
  assert.equal(p.request('test','uk',registry,{...opts,...bad},()=>{}),false);
 }
 assert.equal(p.request('test','uk',{},opts,()=>{}),false);
 global.Worker=class{
  terminate(){}
  postMessage(){queueMicrotask(()=>this.onmessage({data:'enable'}))}
 };
 assert.equal(await new Promise(done=>p.request('test','uk',registry,opts,done)),null);
 global.Worker=class{terminate(){} postMessage(){}};
 assert.equal(await new Promise(done=>p.request('test','uk',registry,opts,done)),null);
 assert(p.request('test','uk',registry,opts,()=>assert.fail()));
 assert.equal(p.request('test','uk',registry,opts,()=>{}),false);
 p.cancel();
 console.log('Local provider resource, output, cancellation and timeout guards OK');
})().catch(e=>{console.error(e);process.exitCode=1});

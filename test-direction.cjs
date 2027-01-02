'use strict';
const assert=require('node:assert/strict');
const TrackGuide=require('./web/coach.js');
const straight=Array.from({length:150},(_,i)=>[2*i,0,0]);
const zone={n:1,start:2,entry:5,end:7,v:90,
  marks:['brake','release','gas','full'].map((key,i)=>({key,t:4+i,s:160+40*i}))};
function run(points=straight,zones=[]){
  let s=0,seq=0;
  const path=points.map((p,i)=>{
    if(i)s+=Math.hypot(...p.map((x,j)=>x-points[i-1][j]));
    return [...p,.05*i,s,144];
  });
  const guide=new TrackGuide({path,car:9,zones,length:s+2,duration:.05*path.length},true);
  const calls=[];
  function tick(pos,extra={}){
    const f={sid:'s',lid:'a',lap:1,car:9,seq,t:.05*seq,mono:.05*seq++,speed:144,brake:0,gas:0,pos,...extra};
    const cue=guide.process(f,{brake:.48,gas:.55},{in1:1,brake:.5,release:.4,gas:.3,full:.4},1,0);
    if(cue)calls.push(cue.key);
    return guide.locked;
  }
  return {guide,tick,calls};
}
// A short receive interval is credible only with matching console sequence,
// speed, distance and heading. An actual jump must still drop lock.
for(const [packets,meters,locked] of [[6,4,true],[2,4,false],[6,9,false]]){
  const {guide,tick}=run();
  guide.g.version='learned1';
  for(let i=0;i<=10;i++)tick(straight[i],{seq:3*i});
  assert(guide.locked);
  assert.equal(tick([20+meters,0,0],{seq:30+packets,t:.503,mono:.503}),locked);
}
{
  const {tick,calls}=run(straight,[zone]);
  for(let i=0;i<50;i++)assert.equal(tick([150-2*i,0,0]),false);
  assert.deepEqual(calls,[]);
}
{
  const {guide,tick,calls}=run(straight,[zone]);
  guide.driver.samples.push({a:8});
  for(const p of straight.slice(56,72))tick(p);
  assert(guide.locked);
  assert.deepEqual(calls.filter(k=>k==='brake'),['brake']);
  guide.driver.samples.push({a:4});
  guide.driver.heard({key:'brake'},.8);
  assert(!tick(straight[70]));
  assert(guide.reversed);
  assert.equal(guide.driver.pending,null);
  assert.deepEqual(guide.driver.samples,[{a:8}]);
  for(let i=69;i>=60;i--)assert(!tick(straight[i]));
  for(let i=61;i<=80;i++)tick(straight[i]);
  assert(guide.locked);
  assert.deepEqual(calls.filter(k=>k==='brake'),['brake']);
  assert(!tick(straight[81],{gear:'R'}));
  assert(guide.reversed);
}
{
  // The brake falls just before reacquisition. Its usual 80 ms lateness
  // tolerance must not replay an instruction missed while unlocked.
  const {tick,calls}=run(straight,[zone]);
  for(let i=66;i<=78;i++)tick(straight[i]);
  assert(!calls.includes('brake'));
}
{
  const {tick}=run();
  for(let i=0;i<20;i++)assert(!tick([42+i%2*.1,0,0]));
  for(let i=0;i<20;i++)assert(!tick([42,0,0]));
  for(let i=0;i<10;i++)tick(straight[i]);
  assert(tick(straight[12],{t:2.6}));
}
{
  const ring=Array.from({length:157},(_,i)=>[50*Math.cos(i*.04),0,50*Math.sin(i*.04)]);
  const {tick}=run(ring);
  for(const p of ring.slice(-12))tick(p);
  for(let i=0;i<10;i++)assert(tick(ring[i],{lid:'b',lap:2,t:i*.05}));
}
{
  const bend=Array.from({length:12},(_,i)=>[40+6*Math.sin((i+1)*.25),0,6-6*Math.cos((i+1)*.25)]);
  const path=[...straight.slice(0,21),...bend,...Array.from({length:21},(_,i)=>[40-2*i,0,12])];
  const {tick}=run(path);
  path.forEach((p,i)=>assert.equal(tick(p),i>=5));
}
{
  // A later branch can win or tie inside the same spatial cell. Returning
  // after a detour must not reuse a stale projection or a different cell.
  const {guide}=run([...straight,[298,0,4],[0,0,4]]);
  for(const x of [38,40,200,40]){
    const project=z=>guide.locate({pos:[x,0,z]});
    assert.equal(project(0).s,x);
    assert.equal(project(1.75),null);
    assert.equal(project(2.25),null);
    assert(project(2.26).s>298);
  }
}
{
  // Even before an entry clip is eligible, reserve the radio quiet window.
  const later={...zone,start:7,entry:10,end:12,
    marks:zone.marks.map(m=>({...m,t:m.t+5,s:m.s+200}))};
  const {tick,guide,calls}=run(Array.from({length:301},(_,i)=>[2*i,0,0]),[later]);
  for(const p of straight.slice(0,41))tick(p);
  assert(guide.quiet&&guide.radioRoom<0);
  assert.deepEqual(calls,[]);
}
for(const height of [0,6]){
  const path=[...straight,...Array.from({length:81},(_,i)=>[40,height,2*i-80])];
  const {tick}=run(path);
  for(let i=10;i<20;i++)tick(path[i]);
  assert.equal(tick(path[20]),height>0);
  for(let i=21;i<30;i++)tick(path[i]);
  assert(tick(path[30]));
}
console.log('FIX-02 direction, reversal, recovery, gap, seam, hairpin and bridge OK');

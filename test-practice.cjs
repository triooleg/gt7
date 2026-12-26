const assert=require('node:assert/strict');
const TrackGuide=require('./web/coach.js');
const f={lid:'one',lap:1,speed:175,gas:100,brake:0,gear:'4',mono:10,t:10};
const t=Object.assign(Object.create(TrackGuide.prototype),{
  locked:true,driver:{surface:'dry',gripLoss:0,coldUntil:0,slipUntil:0},sent:new Set()
});
const goal={n:2,mode:'tones'};
const pulse=(left,patch={})=>t.pulse(goal,{...f,...patch},2,left,.04);
assert.equal(pulse(1.25).step,1);
assert(!pulse(1.20));
assert(!pulse(.72));
assert.equal(pulse(.62,{mono:10.6}).step,2);
assert(t.pulseReady(f,2,.04));
assert(!pulse(.05));
assert(!pulse(1.24,{lap:2,brake:1}));
assert(!t.pulseReady(f,2,.04));
assert(!pulse(1.24,{lap:2,gear:'R'}));
assert(!pulse(1.24,{lap:2,pitActive:true}));
assert(!pulse(1.24,{lap:2,pitExit:true,t:5}));
t.driver.surface='wet';assert(!pulse(1.24,{lap:2}));t.driver.surface='dry';
t.locked=false;assert(!pulse(1.24,{lap:2}));t.locked=true;
assert(!t.pulse(goal,f,2,1.24,.2));
assert(!t.pulse({...goal,mode:'voice'},f,2,1.24,.02));
assert(!pulse(.4,{lap:3}));
assert(!pulse(.65,{lap:3}));
console.log('Practice pulses, stale frames, pit, wet and reversal PASS');

const zone={n:1,entry:6,v:90,start:2,end:9,side:'Правый',
  marks:['brake','release','gas','full'].map((key,i)=>({key,t:4+i,s:160+40*i,v:144}))};
const g={car:9,version:'learned1',length:440,duration:11,zones:[zone],
  path:Array.from({length:12},(_,i)=>[40*i,0,0,i,40*i,144])};
function simulate(mode,lead){
 const track=new TrackGuide(g,true),steps=[],cues=[];
 for(let i=0;i<=80;i++){
   const t=i/20;
   const frame={...f,t,mono:10+t,seq:3*i,car:9,sid:'race',total:1,speed:144,pos:[40*t,0,0]};
   const cue=track.process(frame,{brake:lead,gas:.55},{r90:1,brake:.4,release:.5,gas:.45},1,.04,{n:1,mode});
   if(track.nextPulse)steps.push(t+.04+track.nextPulse.wait);
   if(cue?.priority===4)cues.push([cue.key,t+.04+cue.wait]);
 }
 return {steps,cues};
}
for(const lead of [.48,.59]){
 const {steps,cues}=simulate('tones',lead);
 assert.equal(steps.length,2);
 assert.equal(cues[0][0],'brake');
 assert.deepEqual(cues,simulate('voice',lead).cues);
 for(const [i,offset] of [1.2,.6,0].entries())assert(Math.abs(([...steps,cues[0][1]][i])-(4-offset-lead))<.03);
}
console.log('Three pulse deadlines with reaction adjustment PASS');

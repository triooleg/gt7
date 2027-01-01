'use strict';
// Time is in seconds. Keep the entire approach call and the pedal lead clear.
const RadioRoad={
 sync(initial=0){
  // Only the change in transport time is observable. Keep the pilot's
  // calibrated base for the unmeasured receiver buffer and output path.
  let base=initial,value=initial,anchor=null,history=[],last=-Infinity;
  return (ms,auto,sample,now=performance.now())=>{
   const next=Number.isFinite(ms)?Math.max(0,Math.min(450,Math.round(ms))):base;
   if(!auto||next!==base||now-last>12000){
    history=[];anchor=null;last=-Infinity;
   }
   base=next;
   if(auto&&Number.isFinite(sample)&&sample>=0&&sample<=1000&&now-last>=400){
    history.push(sample);last=now;
    if(history.length>5)history.shift();
   }else if(auto&&history.length>=3){
    // Desktop polls faster than Android. Never drift another 15 ms
    // toward a previous observation just because the panel polled again.
    return value;
   }
   let correction=0;
   if(history.length>=3){
    const median=[...history].sort((a,b)=>a-b)[history.length>>1];
    anchor??=median;
    if(Math.abs(median-anchor)>=6)correction=Math.max(-90,Math.min(90,median-anchor));
   }
   const target=Math.max(0,Math.min(450,Math.round(base+correction)));
   value+=Math.max(-15,Math.min(15,target-value));
   return value;
  };
 },
 forecast(f,t,age){
  if(!f?.lid||age>180||f.pitActive||f.pitExit||f.finished||f.offTrack||f.trafficConfirmed)return null;
  if(!t)return f.projectedMs??null;
  if(!t.locked||t.quiet||t.reversed||t.wide||t.exiting||t.sid!==f.sid||t.fromStart!==f.lid||
    t.g.car!==f.car||!Number.isFinite(t.delta)||!(t.before?.time>=t.g.duration*.3))return null;
  const ms=t.g.times?.[0]?.[1]+Math.round(t.delta*1000);
  return Number.isFinite(ms)&&ms>f.t*1000?ms:null;
 },
 spotCurrent(e,f,age){
  return !!f&&(!e.sid||e.sid===f.sid)&&age<=180&&!f.finished&&!f.pitActive&&!f.pitExit&&!f.offTrack&&
    e.position===f.gridPosition&&(e.totalCars==null||e.totalCars===f.totalCars||
     (e.rankOnly&&f.total>0&&f.totalCars>=2&&e.position>=1&&e.position<=f.totalCars));
 },
 rankWindow(e,f,t,seconds){
  if(e.kind==='grid'&&f.lap===1&&f.t<=5&&f.speed<=5)return !t?.reversed;
  // A rolling start can look straight while the first brake is already due.
  // Wait for the profile or the end of the initial acquisition window.
  if(e.kind==='grid'&&f.lap===1&&f.t<=5&&t&&!t.locked)return false;
  return this.lapWindow(f,t,seconds);
 },
 holdBrake(c,f,t,age,until){
  return c?.cue?.key==='brake'&&until>=0&&until<=.09&&age<=100&&
    f?.lid&&f.lid===c.lid&&t?.g&&f.car===t.g.car&&!t.reversed&&!t.wide&&!t.exiting&&
    !f.finished&&!f.offTrack&&!f.pitActive&&!f.pitExit&&f.gear!=='R'&&f.speed>=40&&f.brake<10;
 },
 spotRoom(e,f,t,seconds){
  if(t?.quiet||t?.reversed||t?.wide||t?.locked&&t.radioRoom!=null&&t.radioRoom<seconds)return false;
  if(e.kind==='grid')return f.speed<=5||f.brake<=2&&f.lap===1&&f.t<5;
  return (!t||t.locked)&&RadioRoad.open(f,t,seconds);
 },
 // A single lap time can fit where a full commentary cannot. Reserve
 // the approach and the entire pedal sequence, including the next lap.
 lapWindow(f,trainer,seconds){
  if(!f||!Number.isFinite(seconds)||seconds<=0||f.pitActive||f.pitExit||f.finished||
     f.offTrack||f.trafficConfirmed||!(f.brake<=2&&f.gas>=80&&f.speed>=75))return false;
  if(!trainer?.locked){
   return !trainer?.before&&!trainer?.anchor&&!!f.straight&&seconds<=4;
  }
  if(trainer.reversed||trainer.wide||trainer.exiting||trainer.sid!==f.sid||trainer.lid!==f.lid)return false;
  const g=trainer.g,t=trainer.before?.time,i=trainer.index,a=g?.path?.[i];
  if(!a||!Number.isFinite(t)||!g.zones?.length||g.car!==f.car)return false;
  const ratio=Math.max(1,f.speed/Math.max(1,a[5]));
  const end=t+seconds*ratio;
  if(end>=g.duration-.12)return false;
  const reserve=Math.max(3.5, (trainer.lapBrakeLead||1)+2.35);
  for(const z of g.zones){
   if(t<=z.marks[3].t+.4&&end+reserve*ratio>=z.marks[0].t)return false;
  }
  if(end+reserve*ratio>=g.duration+g.zones[0].marks[0].t)return false;
  return this.straightPath(g,i,t,end,seconds);
 },
 open(f,trainer,seconds=2){
  if(!f||f.pitActive||f.finished||f.brake>2||!(f.gas>=80&&f.speed>=75))return false;
  if(!trainer)return !!f.straight;
  if(trainer.quiet||trainer.reversed||trainer.wide)return false;
  if(!trainer.locked)return !trainer.anchor&&!trainer.before&&!!f.straight;
  const g=trainer.g,t=trainer.before?.time,i=trainer.index;
  if(!g?.path?.[i]||!Number.isFinite(t))return false;
  const a=g.path[i],factor=Math.max(1,f.speed/Math.max(1,a[5]));
  const end=t+(seconds+.25)*factor;
  if(end>g.duration||g.zones.some(z=>t<=z.marks[3].t+.65&&
     end>=Math.min(z.start-1,z.marks[0].t-7.85*factor)))return false;
  if(g.zones.length&&g.zones[0].marks[0].t+g.duration-end<7.85*factor)return false;
  return this.straightPath(g,i,t,end,seconds);
 },
 straightPath(g,i,t,end,seconds){
  const a=g.path[i];
  // Compare headings over 10 m to suppress small steering corrections.
  // Require a straight behind the car too, except at the timing line.
  // A lift-only bend can be absent from the pedal markers. Require room
  // beyond the last syllable before the reference begins slowing down.
  if(seconds>0){
   let peak=a[5];
   for(let j=i+1;j<g.path.length&&g.path[j][3]<=end+.8;j++){
    const speed=g.path[j][5];
    peak=Math.max(peak,speed);
    if(peak-speed>4)return false;
   }
  }
  const headings=[];
  let start=i;
  while(start>0&&g.path[start][3]>t-.55)start--;
  let prev=g.path[start];
  for(let j=start+1;j<g.path.length;j++){
   const b=g.path[j],x=b[0]-prev[0],z=b[2]-prev[2];
   if(Math.hypot(x,z)<10)continue;
   // Reject sharp changes over a rolling window, including across a gear
   // change. A gradual sweep on a long acceleration can exceed 20° overall.
   while(headings.length&&b[3]-headings[0][2]>.85)headings.shift();
   for(const [dx,dz] of headings){
    const along=x*dx+z*dz;
    if(along<=0||Math.abs(x*dz-z*dx)>.25*along)return false;
   }
   headings.push([x,z,b[3]]);
   if(b[3]>=end)return true;
   prev=b;
  }
  return false;
 }
};
if(typeof module!=='undefined')module.exports=RadioRoad;

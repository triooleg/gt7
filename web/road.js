'use strict';
// Time is in seconds. Keep the entire approach call and the pedal lead clear.
const RadioRoad={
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

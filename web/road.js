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
     end>=Math.min(z.start-1,z.marks[0].t-6.6*factor)))return false;
  if(g.zones.length&&g.zones[0].marks[0].t+g.duration-end<6.6*factor)return false;
  // Compare headings over 10 m to suppress small steering corrections.
  // Require a straight behind the car too, except at the timing line.
  let axis=null,local=null;
  let start=i;
  while(start>0&&g.path[start][3]>t-.55)start--;
  let prev=g.path[start];
  for(let j=start+1;j<g.path.length;j++){
   const b=g.path[j],x=b[0]-prev[0],z=b[2]-prev[2];
   if(Math.hypot(x,z)<10)continue;
   if(!axis)axis=[x,z];
   if(!local)local=[x,z,prev[3]];
   // A flat-out gradual sweep is usable only while heading changes slowly.
   // Check both the local direction and total deflection through the window.
   const along=x*local[0]+z*local[1];
   if(along<=0||Math.abs(x*local[1]-z*local[0])>.155*along)return false;
   if(b[3]-local[2]>.8)local=[x,z,b[3]];
   const dot=x*axis[0]+z*axis[1];
   if(dot<=0||Math.abs(x*axis[1]-z*axis[0])>.36*dot)return false;
   if(b[3]>=end)return true;
   prev=b;
  }
  return false;
 }
};
if(typeof module!=='undefined')module.exports=RadioRoad;

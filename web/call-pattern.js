'use strict';
// Compare short, isolated call signs only. Never infer a command or a person's identity.
globalThis.CallPattern=(()=>{
 function decode(s){
  if(typeof s!=='string'||!/^[a-zA-Z0-9+/]{192}$/.test(s))return null;
  const raw=atob(s),v=new Float32Array(144);
  let changes=0;
  for(let t=0;t<144;t+=9){
   let mean=0,norm=0;
   for(let k=t;k<t+9;k++){
    mean+=raw.charCodeAt(k)/9;
    if(t)changes+=Math.abs(raw.charCodeAt(k)-raw.charCodeAt(k-9));
   }
   for(let k=t;k<t+9;k++){v[k]=raw.charCodeAt(k)-mean;norm+=v[k]*v[k]}
   const scale=Math.max(42,Math.sqrt(norm));
   for(let k=t;k<t+9;k++)v[k]/=scale;
  }
  if(changes<800)return null;
  // Remove timbre shared by different words from the same voice, then
  // compare the movement of the spectrum, keeping quiet bins bounded.
  for(let k=0;k<9;k++){
   let mean=0;
   for(let i=k;i<144;i+=9)mean+=v[i]/16;
   for(let i=k;i<144;i+=9)v[i]-=mean;
  }
  for(let t=0;t<144;t+=9){
   let norm=0;
   for(let i=t;i<t+9;i++)norm+=v[i]*v[i];
   norm=Math.max(.3,Math.sqrt(norm));
   for(let i=t;i<t+9;i++)v[i]/=norm;
  }
  return v;
 }
 function distance(a,b){
  if(!a||!b)return Infinity;
  // Constrain the path to two bins of timing variation.
  const d=new Float32Array(17*17).fill(Infinity);d[0]=0;
  for(let i=1;i<=16;i++)for(let j=Math.max(1,i-2);j<=Math.min(16,i+2);j++){
   let cost=0;
   for(let k=0;k<9;k++)cost+=(a[(i-1)*9+k]-b[(j-1)*9+k])**2;
   const z=i*17+j;
   d[z]=cost+Math.min(d[z-18],d[z-17]+.1,d[z-1]+.1);
  }
  return d[288]/16;
 }
 function match(pattern,templates){
  const a=decode(pattern);
  if(!a||!Array.isArray(templates)||templates.length<3||templates.length>5)return false;
  return templates.filter(t=>distance(a,decode(t))<.53).length>templates.length/2;
 }
 return {valid:s=>!!decode(s),similar:(a,b)=>distance(decode(a),decode(b))<.68,match};
})();
if(typeof module!=='undefined')module.exports=globalThis.CallPattern;

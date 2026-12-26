const TrackGuide=require('./web/coach.js'),assert=require('node:assert/strict'),fs=require('node:fs');
const dir='runtime/sugo107376/',g=JSON.parse(fs.readFileSync(dir+'guide.json','utf8'));
const voice=process.env.GT7_TEST_VOICE||'denis';
assert(['denis','irina','dmitri','mykyta','lada','tetiana','denis_uk','irina_uk','dmitri_uk'].includes(voice));
const pack=dir+(voice==='denis'?'':voice+'/');
const durations=Object.fromEntries(Object.keys(g.lines).map(k=>{
 const b=fs.readFileSync(pack+'cue-'+k+'.wav');
 return [k,(b.length-44)/b.readUInt32LE(28)];
}));
const data=JSON.parse(fs.readFileSync('runtime/seen-'+g.reference+'.json','utf8'));
let worst=0,count=0;
function replay(frames,lead,phase,latency,ref){
 const guide=new TrackGuide(g,process.env.GT7_ADAPTIVE==='1'),seen=new Set(),rows=[];
 let busy=0;
 for(let i=phase;i<frames.length;i+=3){
  const f=frames[i],age=latency+.01*Math.sin(i),c=guide.process(f,lead,durations,1,age);
  if(!c)continue;
  assert(!seen.has(c.id));seen.add(c.id);
  const start=f.t+age+c.wait;
  if(start<busy&&c.priority<4)continue;
  busy=start+durations[c.key];
  rows.push(c.zone+c.key);
  if(c.priority===4&&ref){
    const err=Math.abs(start+c.lead-c.target);
    worst=Math.max(worst,err);count++;
    assert(err<.08,String(err));
  }
 }
 if(ref){
  assert.equal(rows.filter(r=>/brake|soft/.test(r)).length,6,rows.join(' '));
  assert.equal(rows.filter(r=>/gas|quick/.test(r)).length,5,rows.join(' '));
  assert.equal(rows.filter(r=>/full/.test(r)).length,6,rows.join(' '));
 }
 return rows;
}
for(const profile of [[.4,.44],[.55,.6],[.72,.68]]){
 for(let phase=0;phase<3;phase++)for(const ms of [20,75,135]){
  const rows=replay(data,{brake:profile[0],gas:profile[1]},phase,ms/1000,true);
  if(!phase&&ms===20)console.log(profile,rows.join(' '));
 }
}
console.log({count,worst});
for(const file of process.argv.slice(2)){
 const frames=JSON.parse(fs.readFileSync(file,'utf8'));
 console.log(frames[0].lap,replay(frames,{brake:.48,gas:.55},0,.04,false).join(' '));
}
const guide=new TrackGuide(g);
for(const f of data.slice(0,500)){
 for(const [x,age] of [[f,.3],[{...f,car:1},.01],[{...f,pos:[0,0,0]},.01]])
  assert.equal(guide.process(x,{brake:.5,gas:.5},durations,1,age),undefined);
}

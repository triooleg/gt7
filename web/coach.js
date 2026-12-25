'use strict';
class TrackGuide {
  constructor(g){
    this.g=g;
    this.sent=new Set();
    this.reset();
  }
  reset(){
    this.index=null;
    this.good=0;
    this.before=null;
    this.split=null;
    this.locked=false;
    this.quiet=false;
    this.delta=null;
  }
  locate(f){
    const path=this.g.path;
    let i=this.index, min=Infinity, choice=-1;
    const distance=(p)=>Math.hypot(f.pos[0]-p[0],f.pos[1]-p[1],f.pos[2]-p[2]);
    const lo=i===null?0:Math.max(0,i-3),hi=i===null?path.length:Math.min(path.length,i+18);
    for(let j=lo;j<hi;j++){
      const d=distance(path[j]);
      if(d<min){min=d;choice=j}
    }
    if(min>9||choice<0)return null;
    const a=path[choice],b=path[Math.min(path.length-1,choice+1)];
    const c=path[Math.max(0,choice-1)];
    let best=min,time=a[3];
    for(const p of [c,b]){
      let dot=0,sq=0;
      for(let j=0;j<3;j++){let x=p[j]-a[j];dot+=(f.pos[j]-a[j])*x;sq+=x*x}
      const u=Math.max(0,Math.min(1,dot/(sq||1)));
      const d=distance(a.map((x,j)=>x+(p[j]-x)*u));
      if(d<best){time=a[3]+(p[3]-a[3])*u;best=d}
    }
    this.index=choice;
    return time;
  }

  process(f,lead,duration,rate,age){
    if(!f?.lid || f.car!==this.g.car || !Number.isFinite(f.t) || !f.pos ||
       f.speed<25 || !(age>=0 && age<=.18)){this.reset();return}
    if(f.lid!==this.lid){
      if(f.sid!==this.sid || f.lap!==this.lap+1)this.sent.clear();
      this.lid=f.lid;this.sid=f.sid;this.lap=f.lap;this.reset();
    }
    const prev=this.before;
    if(prev?.seq===f.seq)return;
    const t=this.locate(f);
    if(t===null){this.reset();return}
    if(prev){
      const dt=f.t-prev.elapsed;
      if(dt<=0 || dt>.25 || t-prev.time<-.08 || t-prev.time>dt*2.2+.12 ||
         Math.hypot(...f.pos.map((x,i)=>x-prev.pos[i]))>dt*f.speed/2+3){
        this.reset();return;
      }
    }
    this.before={time:t,elapsed:f.t,seq:f.seq,pos:f.pos};
    if(++this.good<6)return;
    this.locked=true;
    if(t<2&&f.t<2&&Math.abs(t-f.t)<.65)this.fromStart=f.lid;
    if(this.fromStart===f.lid)this.delta=f.t-t;
    const g=this.g,ratio=Math.min(1.35,Math.max(.65,g.path[this.index][5]/f.speed));
    const length=k=>duration[k]/rate;
    const eta=point=>(point-t)*ratio-age;
    const crossing=point=>prev.elapsed+(f.t-prev.elapsed)*(point-prev.time)/(t-prev.time);
    let preview,feedback;
    this.quiet=false;
    for(const z of g.zones){
      const [br,release,gas,full]=z.marks;
      const wrap=z.n===1 && t>g.duration-10 && (!f.total||f.lap<f.total);
      const lap=f.lap+Number(wrap),left=eta(br.t+(wrap?g.duration:0))-lead.brake;
      const intro='in'+z.n,id=lap+':'+intro;
      if(left>0&&left<7 || (t>=z.start-1&&t<full.t+.6))this.quiet=true;
      if((z.n!==4||t>g.zones[2].marks[3].t-lead.gas+length("full")+.08)&&!this.sent.has(id)&&left<=5.4&&left>length(intro)+.13&&f.brake<5&&f.speed>60){
        preview={id,key:intro,zone:z.n,lap,target:br.t,lead:lead.brake,wait:0,priority:2};
      }
      if(t<z.start-1.5 || t>z.end+2)continue;
      if(prev.time<z.start&&t>=z.start)this.split={n:z.n,start:crossing(z.start)};
      if(this.split?.n===z.n){
        if(prev.time<z.end&&t>=z.end)this.split.diff=crossing(z.end)-this.split.start-(z.end-z.start);
        if(t>z.end+.3&&Number.isFinite(this.split.diff)&&f.gas>55&&f.brake<4){
          const d=this.split.diff,n=Math.round(Math.abs(d)*10);
          const key=!n?'same':n>9?(d<0?'gain':'loss'):(d<0?'win':'lost')+n;
          feedback={key,id:f.lap+':out'+z.n,zone:z.n,lap:f.lap,target:z.end,lead:0,wait:0,priority:1};
          this.split=null;
        }
      }
      // Reserve space for pedal commands. Avoid queuing instructions past their stations.
      const gap=(gas.t-release.t)*ratio+lead.brake-lead.gas;
      const rk=length('release')+.05<gap?'release':'short';
      for(const m of z.marks){
        const advance=m===br||m===release?lead.brake:lead.gas;
        const wait=eta(m.t)-advance,tag=f.lap+':'+z.n+':'+m.key;
        if(wait>.09||this.sent.has(tag))continue;
        this.sent.add(tag);
        const skip=reason=>this.onSkip?.({key:m.key,id:tag,lap:f.lap,zone:z.n,target:m.t,lead:advance},reason,f,age);
        if(wait<-.08){skip('late');continue}
        let key=m.key;
        if(m===br&&f.brake>=10){skip('brake');continue}
        if(m===release){
          if(f.brake<10||length(rk)+.05>gap||(release.t-br.t)*ratio<length(br.key)+.05){skip('short');continue}
          key=rk;
        }
        if((m===gas||m===full)&&f.speed>g.path[this.index][5]+15){skip('speed');continue}
        if(m===gas){
          const room=(full.t-gas.t)*ratio;
          if(f.gas>25||room<length('quick')+.05){skip(f.gas>25?'gas':'short');continue}
          if(room<length(key)+.05)key='quick';
        }
        if(m===full&&(f.gas>=95||f.brake>(z.n===6?40:10))){skip(f.gas>=95?'gas':'busy');continue}
        return {key,id:tag,lap:f.lap,zone:z.n,target:m.t,lead:advance,wait:Math.max(0,wait),priority:4};
      }
    }
    const cue=preview||(!this.quiet&&feedback);
    if(cue)this.sent.add(cue.id);
    return cue;
  }
}
if(typeof module!=='undefined')module.exports=TrackGuide;

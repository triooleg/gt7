'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
class Driver {
  constructor(g){
    this.g=g;this.enabled=true;this.progress=true;this.surface='dry';
    this.reactions={brake:[],gas:[]};this.samples=[];this.reset();
  }
  reset(){
    this.pending=this.braking=null;this.hardAt=-Infinity;this.plans={};this.slip=0;this.slipUntil=0;
  }
  heard(c,when){
    const pedal=({soft:'brake',brake:'brake',quick:'gas',gas:'gas'})[c.key];
    if(this.enabled&&pedal&&Number.isFinite(when))this.pending={when,pedal};
  }
  correction(key){
    const a=this.reactions[key];
    if(!this.enabled||a.length<3)return 0;
    const median=[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
    return clamp(median-(key==='gas'?.55:.48),-.12,.12);
  }
  observe(f){
    if(!this.enabled){this.reset();return}
    if(this.pending){
      const {when,pedal}=this.pending,dt=f.mono-when;
      if(f[pedal]>=10||dt>1){
        const a=this.reactions[pedal];
        if(dt>=.15&&dt<=.95){a.push(dt);if(a.length>9)a.shift()}
        this.pending=null;
      }
    }
    const slip=f.speed>45&&f.wheelKmh?.some(v=>v>0&&
      ((f.brake>30&&v<f.speed*.82)||(f.gas>45&&v>f.speed*1.18)));
    this.slip=slip?this.slip+1:0;
    if(this.slip>=4)this.slipUntil=f.t+3;
    this.fuel=f.capacity>0?f.fuel/f.capacity:null;
    this.temp=f.tyres?.every(Number.isFinite)&&f.tyres.length===4?f.tyres.reduce((a,b)=>a+b)/4:null;
    if(f.brake>=75)this.hardAt=f.t;
    if(f.brake<75){this.braking=null;return}
    if(!this.braking)this.braking=f;
    const dt=f.t-this.braking.t;
    if(dt<.4)return;
    const a=(this.braking.speed-f.speed)/(3.6*dt);
    if(a>2&&a<25){
      this.samples.push({a,temp:this.temp,fuel:this.fuel,surface:this.surface});
      if(this.samples.length>30)this.samples.shift();
    }
    this.braking=f;
  }
  interpolate(x,i,j){
    const p=this.g.path;
    let lo=0,hi=p.length-1;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(p[mid][i]<x)lo=mid;else hi=mid}
    const a=p[lo],b=p[hi];
    return a[j]+(b[j]-a[j])*clamp((x-a[i])/(b[i]-a[i]||1),0,1);
  }
  plan(z,f,ref,t,duration,sent){
    const br=z.marks[0],last=this.plans[z.n];
    if(!this.progress||!this.enabled||!Number.isFinite(br.v)||!(z.entry>br.t)||br.t-t>10||t>z.end+2)return z;
    if(last&&last.lap===f.lap&&last.surface===this.surface&&(sent.has(f.lap+':'+z.n+':'+br.key)||f.brake>=10||t>=br.t))return last;
    const best=this.ideal?.sections[z.n-1];
    const wet=({dry:0,damp:1,wet:2,heavy:3})[this.surface]||0;
    const slip=f.t<this.slipUntil;
    // Allocate only observed gains. Never turn an overall deficit into a later brake.
    const gain=best?best.reference_ms-best.ms:0;
    const budget=this.ideal?.gain_ms||0;
    const eligible=gain>=40&&budget>=gain&&best.brake_m!=null&&
      Number.isFinite(best.entry_kmh)&&Math.abs(best.brake_m-br.s)<=16;
    const weight=eligible?clamp(.35+1.4*gain/budget,0,1):0;
    const diff=eligible?best.entry_kmh-z.v:0;
    let delta=wet||slip?(wet>=2?-6:-3):Math.abs(diff)<=6&&diff<=-2?-3:diff>=2&&diff<=6?3:0;
    if(delta>0&&(this.gripLoss>=4||f.speed>ref+1||this.coldUntil>f.mono))delta=0;
    if(last&&last.lap===f.lap&&sent.has(f.lap+':in'+z.n))delta=Math.min(delta,last.v-z.v);
    const v=clamp(z.v+delta,20,450),audio=(z.side==='Правый'?'r':'l')+v;
    const distance=this.interpolate(z.entry,3,4)-br.s;
    const a=clamp((br.v**2-z.v**2)/(25.92*Math.max(1,distance)),3,18);
    const similar=this.samples.filter(p=>p.surface===this.surface&&
      (p.temp==null||this.temp==null||Math.abs(p.temp-this.temp)<10)&&
      (p.fuel==null||this.fuel==null||Math.abs(p.fuel-this.fuel)<.15)).map(p=>p.a).sort((x,y)=>x-y);
    const grip=similar.length>=3&&br.key==='brake'?clamp(similar[Math.floor(similar.length/2)]/a,.8,1):1;
    const effective=a*Math.min(grip,1-clamp(this.gripLoss||0,0,15)/100)*(1-.08*wet)*(slip?.88:1);
    const faster=Math.max(0,f.speed-ref-1);
    const extra=((br.v+faster)**2-Math.min(v,z.v)**2)/effective-(br.v**2-z.v**2)/a;
    const canPush=weight>0&&!wet&&!slip&&!faster&&grip>=.95&&!(this.gripLoss>=4)&&
      !(this.coldUntil>f.mono)&&Math.abs(diff)<=10;
    const brakeOffset=weight?clamp((br.s-best.brake_m)*weight,canPush?-3:0,4):0;
    const delayLimit=Math.max(0,Math.min(3,z.marks[1].s-br.s-1,distance*.1));
    const shift=clamp(extra/25.92+brakeOffset,canPush?-delayLimit:0,Math.min(br.s,35,br.v*.22));
    const marks=z.marks.map((m,i)=>{
      let s=m.s;
      if(!i)s-=shift;
      if(i>=2){
        const opt=i===2?best?.gas_m:best?.full_m;
        const valid=weight&&opt!=null&&Math.abs(opt-s)<=14;
        const change=wet||slip?(wet+Number(slip))*(i===2?1.2:2):
          valid?clamp((opt-s)*weight,canPush?-3:0,3):0;
        s=clamp(s+change,i===2?z.marks[1].s+.1:z.marks[2].s+.1,i===2?z.marks[3].s-.1:this.g.length);
      }
      return s===m.s?m:{...m,s,t:this.interpolate(s,4,3)};
    });
    if(marks[3].s<=marks[2].s){
      marks[2]=z.marks[2];marks[3]=z.marks[3];
    }
    return this.plans[z.n]={...z,marks,v,shift,gain:weight?gain:0,lap:f.lap,surface:this.surface,audio:v===z.v?'in'+z.n:duration[audio]?audio:null};
  }
}
class TrackGuide {
  constructor(g,adaptive=false){
    this.g=g;
    if(adaptive)this.driver=new Driver(g);
    this.sent=new Set();
    this.reset();
  }
  reset(){
    this.driver?.reset();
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
    this.wide=min>9;
    if(choice<0||min>12)return null;
    if(this.wide){
      // On a wide straight a pass can move an already tracked car across the lane.
      // Keep only braking guidance while its direction still follows the approach.
      if(!this.locked||!this.before||f.pitActive||f.speed<100||this.g.version!=='learned1')return null;
      const prev=path[Math.max(0,choice-2)],next=path[Math.min(path.length-1,choice+2)];
      const dx=f.pos[0]-this.before.pos[0],dz=f.pos[2]-this.before.pos[2];
      const tx=next[0]-prev[0],tz=next[2]-prev[2];
      if(dx*tx+dz*tz<=.97*Math.hypot(dx,dz)*Math.hypot(tx,tz)||
         !this.g.zones.some(z=>z.marks[0].t>=path[choice][3]&&z.marks[0].t-path[choice][3]<5))return null;
    }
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
    if(!f?.lid || f.pitActive || f.car!==this.g.car || !Number.isFinite(f.t) || !f.pos ||
       f.speed<25 || !(age>=0 && age<=.18)){this.reset();return}
    if(f.lid!==this.lid){
      if(f.sid!==this.sid || f.lap!==this.lap+1)this.sent.clear();
      if(this.driver&&this.sid&&this.sid!==f.sid){
        this.driver.samples=[];this.driver.reactions={brake:[],gas:[]};
      }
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
    this.before={time:t,elapsed:f.t,seq:f.seq,pos:f.pos,brake:f.brake};
    if(++this.good<6)return;
    this.locked=true;
    this.driver?.observe(f);
    if(t<2&&f.t<2&&Math.abs(t-f.t)<.65)this.fromStart=f.lid;
    if(this.fromStart===f.lid||(this.g.version==='learned1'&&f.t<5&&Math.abs(f.t-t)<.65)){this.fromStart=f.lid;this.delta=f.t-t}
    const g=this.g,ratio=Math.min(1.35,Math.max(.65,g.path[this.index][5]/f.speed));
    const length=k=>duration[k]/rate;
    const eta=point=>(point-t)*ratio-age;
    const crossing=point=>prev.elapsed+(f.t-prev.elapsed)*(point-prev.time)/(t-prev.time);
    let preview,feedback;
    this.quiet=false;
    for(const original of g.zones){
      const wrap=original.n===1 && t>g.duration-10 && (!f.total||f.lap<f.total);
      const z=this.driver?.plan(original,wrap?{...f,lap:f.lap+1}:f,g.path[this.index][5],
        wrap?t-g.duration:t,duration,this.sent)||original;
      const [br,release,gas,full]=z.marks;
      const lap=f.lap+Number(wrap),left=eta(br.t+(wrap?g.duration:0))-lead.brake;
      const intro='in'+z.n,id=lap+':'+intro;
      const primary=g.version==='learned1'?(z.side==='Правый'?'r':'l')+original.v:intro;
      const audio=z.audio===undefined||z.audio===intro?primary:z.audio;
      if(left>0&&left<7 || (t>=z.start-1&&t<full.t+.6))this.quiet=true;
      const previous=g.zones[z.n-2];
      const roomForIntro=g.version!=='learned1'||!previous||t>previous.marks[3].t-lead.gas+length('full')+.08;
      if(roomForIntro&&audio&&(g.version!=='sugo107376'||z.n!==4||t>g.zones[2].marks[3].t-lead.gas+length("full")+.08)&&!this.sent.has(id)&&left<=5.4&&left>length(audio)+.13&&f.brake<5&&f.speed>60){
        preview={id,audio,key:intro,zone:z.n,lap,target:br.t,lead:lead.brake,wait:0,priority:2};
      }
      if(t<z.start-2.5 || t>z.end+2)continue;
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
        if(this.wide&&m!==br){skip('lost');continue}
        let key=m.key;
        if(m===br&&f.brake>=10){skip('brake');continue}
        if(m===release){
          if(f.brake<10||length(rk)+.05>gap||(release.t-br.t)*ratio<length(br.key)+.05){skip('short');continue}
          key=rk;
        }
        if((m===gas||m===full)&&f.speed>g.path[this.index][5]+15){skip('speed');continue}
        if(this.driver?.enabled&&(m===gas||m===full)&&
           (f.t<this.driver.slipUntil||(f.brake>=75&&t>release.t+.12)||(this.driver.surface!=='dry'&&t>=release.t&&f.brake>=10))){
          skip('busy');continue
        }
        if(m===gas){
          const room=(full.t-gas.t)*ratio;
          if(g.version==='learned1'&&room<length('quick')+.05&&f.gas<10&&
             f.brake>=10&&f.brake<60&&f.t-this.driver?.hardAt<1.1&&prev.brake>=f.brake-2&&this.driver.surface==='dry'){
            key='quick';
            this.sent.add(f.lap+':'+z.n+':full');
          }else if(f.gas>25||room<length('quick')+.05){skip(f.gas>25?'gas':'short');continue}
          if(room<length(key)+.05)key='quick';
        }
        if(m===full&&(f.gas>=95||f.brake>(g.version==='sugo107376'&&z.n===6?40:10))){skip(f.gas>=95?'gas':'busy');continue}
        return {key,id:tag,lap:f.lap,zone:z.n,target:m.t,lead:advance,wait:Math.max(0,wait),priority:4};
      }
    }
    const cue=preview||(!this.quiet&&feedback);
    if(cue)this.sent.add(cue.id);
    return cue;
  }
}
if(typeof module!=='undefined')module.exports=TrackGuide;

'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const emptyReactions=()=>({brake:[],soft:[],release:[],gas:[],full:[]});
// One guide, car and tyre set. Measurements use the original distance markers,
// never the timestamps of our own commands or the adaptive braking trial.
class CornerHabits {
  constructor(){
    this.runs=new Map();this.history=new Map();this.completed=new Map();
    this.goal=null;
    this.coasts=new Map();
  }
  sample(z,f,a,b,d){
    if(b.time<z.start||a.time>=z.end)return;
    const [br,release,gas]=z.marks;
    const step=b.elapsed-a.elapsed;
    if(!d.enabled||!d.progress||d.surface!=='dry'||d.coldUntil>f.mono||
       d.gripLoss>=4||d.rearLoss>=4||f.trafficConfirmed||f.offTrack||f.pitActive||f.pitExit||
       !(a.offset<=6&&b.offset<=6&&step>0&&step<=.15&&b.time>a.time&&b.time-a.time<=step*2+.1)||
       ![a.gas,a.brake,b.gas,b.brake].every(x=>x>=0&&x<=100)){
      this.runs.delete(z.n);return;
    }
    const at=(t,k)=>a[k]+(b[k]-a[k])*(t-a.time)/(b.time-a.time);
    if(a.time<z.start&&Math.abs(at(z.start,'speed')-d.interpolate(z.start,3,5))<=8)
      this.runs.set(z.n,{lap:f.lap,start:at(z.start,'elapsed'),high:0,lifts:0,
        approach:at(z.start,'speed'),power:a.gas,braked:a.brake>=3});
    const r=this.runs.get(z.n);
    if(!r||r.lap!==f.lap)return;
    // A zero brake reading alone can also mean a missed pedal. Require a
    // deliberate throttle drop into the turn and a clean drive out of it.
    if(b.brake>=3||d.slip||b.elapsed<d.slipUntil||f.tech?.noFull)r.braked=true;
    if(b.time<=z.entry)r.power=Math.max(r.power,b.gas);
    if(b.time<=gas.t&&r.power>=60&&b.gas<=r.power-35&&b.gas<=40){
      r.coastingSince??=b.elapsed;
      if(b.elapsed-r.coastingSince>=.20)r.lifted=true;
    }else r.coastingSince=null;
    if(b.time<z.entry&&a.brake<10&&b.brake>=10&&r.press==null)r.press=b.s-br.s;
    if(a.time<z.entry&&b.time>=z.entry)r.entry=at(z.entry,'speed')-z.v;
    if(b.time>=release.t&&b.brake<5){
      if(b.gas>=10&&r.throttle==null)r.throttle=b.s-gas.s;
      // Count a lift only after a distinct squeeze. A held low pedal counts once.
      if(r.high>=45&&r.high-b.gas>=30){r.lifts++;r.high=0}
      r.high=Math.max(r.high,b.gas);
    }
    // Distinguish sustained wheel divergence from one noisy sensor sample.
    // Never infer a compound, rain or a wear percentage from this signal.
    const wheels=f.wheelKmh;
    const valid=f.speed>=50&&wheels?.length===4&&wheels.every(v=>v>0&&v<f.speed*2);
    const spin=valid&&b.time>=release.t&&b.gas>=45&&b.brake<5&&wheels.some(v=>v>f.speed*1.18);
    const lock=valid&&b.time<z.entry&&b.brake>=45&&wheels.some(v=>v<f.speed*.82);
    for(const key of ['spin','lock']){
      const since=key+'Since';
      if(key==='spin'?spin:lock){
        r[since]??=b.elapsed;
        if(b.elapsed-r[since]>=.16)r[key]=true;
      }else r[since]=null;
    }
    if(b.time<z.end)return;
    this.runs.delete(z.n);
    r.loss=at(z.end,'elapsed')-r.start-(z.end-z.start);
    r.exit=at(z.end,'speed')-d.interpolate(z.end,3,5);
    const prior=this.coasts.get(z.n);
    if(r.lifted&&!r.braked&&!r.spin&&!r.lock&&b.gas>=55&&r.exit>=-2&&r.loss<=.03){
      if(prior?.lap!==f.lap)this.coasts.set(z.n,{lap:f.lap,
        confirmed:prior?.lap===f.lap-1,approach:r.approach});
    }else this.coasts.delete(z.n);
    this.record(z.n,r);
  }
  record(n,r){
    if(!Number.isFinite(r.exit)||!Number.isFinite(r.loss)||!Number.isInteger(r.lap))return;
    const rows=this.history.get(n)||[];
    if(rows.at(-1)?.lap===r.lap)return;
    if(rows.at(-1)?.lap!==r.lap-1)rows.length=0;
    r.style=r.lifts>=2?'corrections':r.spin||r.lock?null:r.press<=-5&&r.entry<=-2?'earlyBrake':
      r.throttle>=5&&r.exit<=-2?'lateGas':null;
    rows.push(r);if(rows.length>3)rows.shift();
    this.history.set(n,rows);
  }
  risk(n,lap,key){
    const rows=this.history.get(n);
    const prior=rows?.at(-1)?.lap===lap?-2:-1;
    return !!(rows?.at(prior)?.lap===lap-1&&rows.at(prior)[key]&&rows.at(prior-1)?.[key]);
  }
  // Freeze one objective at the first lock of a lap. No other turn can
  // displace it mid-lap. Require three successful, consecutive repeats.
  begin(lap){
    if(this.lap===lap)return;
    this.lap=lap;
    const goal=this.goal;
    if(goal){
      const row=this.history.get(goal.n)?.at(-1);
      if(row?.lap===lap-1){
        const better=row.loss<=goal.loss-.05&&row.exit>=goal.exit-1&&row.style!==goal.style;
        goal.streak=better?goal.streak+1:0;
        if(goal.streak>=3)this.completed.set(goal.n,lap-1);
        else if(row.style===goal.style||better)return;
      }
      this.goal=null;
    }
    for(const [n,rows] of this.history){
      if(rows.length!==3||rows.at(-1).lap!==lap-1||rows[0].lap<=this.completed.get(n))continue;
      const style=rows[0].style;
      if(!style||!rows.every(r=>r.style===style&&r.loss>=.15))continue;
      const middle=k=>rows.map(r=>r[k]).sort((a,b)=>a-b)[1];
      const loss=middle('loss');
      if(this.goal&&this.goal.loss>=loss)continue;
      // Only server analysis may explicitly advise later braking or earlier throttle.
      const tip={earlyBrake:'apex',lateGas:'exit_focus',corrections:'gas_smooth'}[style];
      this.goal={n,style,tip,loss,exit:middle('exit'),streak:0};
    }
  }
}
class Driver {
  constructor(g){
    this.g=g;this.enabled=true;this.progress=true;this.surface='dry';
    this.reactions=emptyReactions();this.samples=[];this.clearTrials();this.reset();
  }
  reset(){
    this.habits.runs.clear();
    this.turn=null;
    this.pending=this.braking=null;this.tapAt=this.hardAt=this.lastDrive=-Infinity;this.plans={};this.slip=0;this.slipUntil=0;
    this.spinUntil=0;this.rolling=null;
  }
  heard(c,when,frame){
    const pedal=({soft:'soft',brake:'brake',release:'release',short:'release',quick:'gas',gas:'gas',full:'full'})[c.key];
    // A cue inferred from throttle already being applied cannot measure
    // the driver's reaction to a normal full-throttle instruction.
    if(c.anticipated){this.pending=null;return}
    if(this.enabled&&pedal&&Number.isFinite(when))
      this.pending={when,pedal,peak:frame?.brake,zone:c.zone,lap:c.lap};
  }
  correction(key){
    const a=this.reactions[key];
    if(!this.enabled||!a||a.length<3)return 0;
    const median=[...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
    return clamp(median-(key==='gas'||key==='full'?.55:.48),-.12,.12);
  }
  // Only compare independent laps of this guide. A new guide can renumber
  // its turns, so unlike the global reaction this history is never transferred.
  rememberTurn(pending,dt,f){
    const {zone,lap,pedal}=pending;
    if(!Number.isInteger(zone)||zone<1||!Number.isInteger(lap)||lap!==f.lap||
       !['brake','soft','gas','full'].includes(pedal)||!this.canAdvance(f,{}))return;
    const key=zone+':'+pedal;
    const rows=this.turnReactions.get(key)||[];
    if(rows.at(-1)?.lap===lap)return;
    this.turnReactions.set(key,[...rows.slice(-4),{lap,dt}]);
  }
  turnAdjustment(zone,pedal){
    if(!this.turnReactions.size)return 0;
    const rows=this.turnReactions.get(zone+':'+pedal);
    if(!rows||rows.length<3)return 0;
    const times=rows.map(r=>r.dt).sort((a,b)=>a-b);
    const center=times[times.length>>1];
    if(times.filter(t=>Math.abs(t-center)<=.09).length<3)return 0;
    const local=clamp(center-(['gas','full'].includes(pedal)?.55:.48),-.12,.12);
    // Blend instead of summing two corrections for the same response.
    return clamp((local-this.correction(pedal))*.5,-.06,.06);
  }
  observe(f){
    if(!this.enabled){this.reset();return}
    if(this.pending){
      const {when,pedal}=this.pending,dt=f.mono-when;
      const throttle=pedal==='gas'||pedal==='full';
      const value=throttle?f.gas:f.brake;
      // Measure the onset of brake release, not the end of trail braking.
      // A release before the estimated audible instant isn't a reaction.
      if(pedal==='release')this.pending.peak=Math.max(this.pending.peak??0,value);
      const peak=this.pending.peak;
      const crossed=pedal==='release'?peak>=10&&peak-value>=Math.max(5,peak*.12):
        value>=(pedal==='full'?95:10);
      if(!Number.isFinite(dt)||!Number.isFinite(value)||value<0||value>100||
         f.pitActive||f.offTrack||f.trafficConfirmed||
         (this.pending.last!=null&&(f.mono-this.pending.last>.18||f.mono<=this.pending.last))){
        this.pending=null;
      }else if(throttle&&crossed&&dt<=.95&&(f.brake>=30||this.pending.blip!=null)){
        // A downshift blip must return below threshold before a new press
        // can count. A sustained overlap is not a measurable reaction.
        this.pending.blip??=f.mono;
        if(f.mono-this.pending.blip>.25)this.pending=null;
        else this.pending.last=f.mono;
      }else if(crossed||dt>.95){
        const a=this.reactions[pedal];
        if(dt>=.15&&dt<=.95&&!(throttle&&f.brake>=30)){
          a.push(dt);if(a.length>9)a.shift();
          this.rememberTurn(this.pending,dt,f);
        }
        this.pending=null;
      }else{
        this.pending.last=f.mono;
        if(throttle&&value<10)this.pending.blip=null;
      }
    }
    const spin=f.speed>45&&f.gas>45&&f.wheelKmh?.some(v=>v>f.speed*1.18);
    const slip=spin||f.speed>45&&f.brake>30&&f.wheelKmh?.some(v=>v>0&&v<f.speed*.82);
    if(spin)this.spinUntil=f.t+3;
    this.slip=slip?this.slip+1:0;
    if(this.slip>=4)this.slipUntil=f.t+3;
    // Only a braking lock-up can recover early. Keep the conservative grip
    // estimate for planning and require fresh evidence from all four wheels.
    if(f.t<this.slipUntil&&this.surface==='dry'&&f.wheelKmh?.length===4&&
       f.wheelKmh.every(v=>Number.isFinite(v)&&Math.abs(v-f.speed)<=f.speed*.10)){
      const r=this.rolling;
      if(!r||!(f.t>r.last&&f.t-r.last<=.12))this.rolling={start:f.t,last:f.t,count:1};
      else{r.last=f.t;r.count++}
    }else this.rolling=null;
    this.fuel=f.capacity>0?f.fuel/f.capacity:null;
    this.temp=f.tyres?.every(Number.isFinite)&&f.tyres.length===4?f.tyres.reduce((a,b)=>a+b)/4:null;
    if(f.gas>=40)this.lastDrive=f.t;
    if(f.brake>=10)this.tapAt=f.t;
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
  gripBlocked(f){
    if(this.slip)return true;
    if(f.t>=this.slipUntil)return false;
    return f.t<this.spinUntil||this.surface!=='dry'||this.gripLoss>=4||this.rearLoss>=4||this.coldUntil>f.mono||
      !(this.rolling?.count>=3&&f.t-this.rolling.start>=.09);
  }
  interpolate(x,i,j){
    const p=this.g.path;
    let lo=0,hi=p.length-1;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(p[mid][i]<x)lo=mid;else hi=mid}
    const a=p[lo],b=p[hi];
    return a[j]+(b[j]-a[j])*clamp((x-a[i])/(b[i]-a[i]||1),0,1);
  }
  // The flying lap brake marker can lie in the pit exit lane. Only move
  // it downstream when the car rejoins substantially below reference speed.
  exitBrake(z,f,s,lead){
    const br=z.marks[0];
    if(!this.progress||!this.enabled||this.g.version!=='learned1'||this.surface!=='dry'||this.gripLoss>=4||this.rearLoss>=4||
       f.t<this.slipUntil||br.key!=='brake'||z.n!==1||!(br.t<10)||
       !(f.speed>z.v+5&&f.speed<br.v*.8&&f.brake===0&&f.gas>=50))return;
    const entry=this.interpolate(z.entry,3,4),distance=entry-br.s;
    if(!(distance>0&&s<entry&&s>=br.s-35))return;
    // Reserve a quarter of the reference deceleration for cold tyres,
    // cap it at 11 m/s² and allow for acceleration through the reaction.
    const decel=Math.min(11,.75*(br.v**2-z.v**2)/(25.92*distance));
    const v=f.speed/3.6,accel=3.5;
    const peak=v+accel*(lead+.1);
    const target=Math.min(br.s+.6*distance,entry-2-(peak**2-(z.v/3.6)**2)/(2*decel));
    if(!(target>br.s&&target>s&&target<z.marks[1].s))return;
    return {t:this.interpolate(target,4,3),seconds:2*(target-s)/(v+Math.sqrt(v*v+2*accel*(target-s)))};
  }
  clearTrials(){
    this.habits=new CornerHabits();
    this.turnReactions??=new Map();this.turnReactions.clear();
    this.exits??=new Map();this.exits.clear();
    this.fullExits??=new Map();this.fullExits.clear();
    this.linked=new Map();
    this.turn=null;this.trials??=new Map();this.trials.clear();
  }
  canAdvance(f,lead,recovered=false){
    // Recovery applies only to sustained throttle after a brake lock-up.
    // Never shorten the wheelspin hold or the planning cooldown.
    const rolling=recovered&&this.rolling?.count>=8&&f.t-this.rolling.start>=.7&&!this.gripBlocked(f);
    return this.enabled&&this.progress&&lead.autoGas!==false&&this.surface==='dry'&&
      !(this.gripLoss>=4||this.rearLoss>=4||this.coldUntil>f.mono||f.t<this.slipUntil&&!rolling||this.slip||
        f.offTrack||f.trafficConfirmed||f.pitActive||f.pitExit);
  }
  liftOnly(z,f,lap,ref){
    const trial=this.habits.coasts.get(z.n);
    return trial?.confirmed&&trial.lap===lap-1&&f.brake<3&&this.canAdvance(f,{})&&
      !f.tech?.noFull&&f.speed<=ref+4&&f.speed<=trial.approach+5;
  }
  gasLead(z,f,prev,t,ratio,lead){
    const [,release,gas,full]=z.marks;
    const last=this.exits.get(z.n);
    // Measure the pedal against the reference, independently of speech latency.
    if(prev.gas<10&&f.gas>=10&&f.brake<30&&t>=release.t-.15&&t<=full.t&&
       last?.lap!==f.lap&&f.mono-prev.mono<=.18){
      const early=(gas.t-t)*ratio;
      this.exits.set(z.n,{lap:f.lap,extra:clamp(early-.08,0,lead.transport>0?.42:.26)});
    }
    const limit=lead.transport>0?.97:.85;
    return lead.gas+(last?.lap===f.lap-1?Math.min(last.extra,Math.max(0,limit+(lead.transport||0)-lead.gas)):0);
  }
  fullAdvance(z,f,prev,t,ratio,lead){
    // Full throttle and initial throttle need not move together. Learn only a
    // fresh, clean crossing; never chase the driver's pedal on the same lap.
    const [,release,,full]=z.marks,last=this.fullExits.get(z.n);
    if(prev.gas<95&&f.gas>=95&&f.brake<2&&t>=release.t&&t<=full.t+.35&&
       last?.lap!==f.lap&&f.mono>prev.mono&&f.mono-prev.mono<=.18){
      this.fullExits.set(z.n,{lap:f.lap,extra:clamp((full.t-t)*ratio-.08,0,.42)});
    }
    if(this.g.version==='learned1'&&last?.lap===f.lap-1&&f.brake<2&&f.gas>=10&&f.gas>=prev.gas)
      return Math.min(last.extra,Math.max(0,.97+(lead.transport||0)-(lead.full??lead.gas)));
    return 0;
  }
  setGrip(stint,f){
    const c=stint?.condition;
    // Do not treat a change of weather, a pit exit or a missing sensor as wear.
    const known=stint&&stint.sid===f.sid&&!stint.confirm&&!f.pitActive&&!f.pitExit;
    const usable=known&&c&&c.sid===f.sid&&c.lap===f.lap&&c.setId===stint.setId&&
      c.surface===stint.surface&&c.laps>=3&&c.zones>=3&&['medium','high'].includes(c.confidence);
    const loss=x=>usable&&Number.isFinite(x)&&x>=0&&x<=96?Math.min(12,100-x):0;
    const front=loss(c?.front),rear=loss(c?.rear);
    // The braking estimate already covers both axles. Avoid adding it twice.
    const braking=known&&Number.isFinite(stint.loss)?clamp(stint.loss,0,20):0;
    const grip=Math.max(braking,front,rear*.5);
    if((grip>=4||rear>=4)!==(this.gripLoss>=4||this.rearLoss>=4))this.clearTrials();
    this.gripLoss=grip;
    this.rearLoss=rear;
  }
  tyreChange(set){
    if(this.tyreSet!==set)this.clearTrials();
    this.tyreSet=set;
  }
  // Compare the same section of the reference line, including acceleration out.
  // An interrupted trace cannot establish an improvement.
  measure(z,f,prev,p){
    const br=z.marks[0];
    if(this.linked.get(z.n)?.lap===f.lap||br.key!=='brake'||p.time<z.start||prev.time>=z.end)return;
    if(!this.progress||!this.enabled||this.surface!=='dry'||this.gripLoss>=4||this.rearLoss>=4||
       this.coldUntil>f.mono||this.slip||f.t<this.slipUntil||f.offTrack||f.trafficConfirmed||
       f.pitActive||f.pitExit||p.offset>6||prev.offset>6||!(p.time>prev.time)||
       !(p.elapsed>prev.elapsed&&p.elapsed-prev.elapsed<=.15)||
       !Number.isFinite(f.mono)||!Number.isFinite(f.brake)){
      this.turn=null;return;
    }
    const at=(t,k)=>prev[k]+(p[k]-prev[k])*(t-prev.time)/(p.time-prev.time);
    if(prev.time<z.start){
      const approach=at(z.start,'speed')-this.interpolate(z.start,3,5);
      this.turn=Math.abs(approach)<=5&&prev.brake<10?
        {n:z.n,lap:f.lap,start:at(z.start,'elapsed'),approach}:null;
    }
    const run=this.turn;
    if(!run||run.n!==z.n||run.lap!==f.lap)return;
    if(!run.held&&p.brake<10)run.press=null;
    if(run.press==null&&prev.brake<10&&p.brake>=10&&p.time<z.entry){
      run.pressedAt=p.elapsed;
      run.press=prev.s+(p.s-prev.s)*(10-prev.brake)/(p.brake-prev.brake)-br.s;
    }
    if(run.press!=null&&p.brake>=10&&p.elapsed-run.pressedAt>=.09)run.held=true;
    if(prev.time<z.entry&&p.time>=z.entry)run.entry=at(z.entry,'speed')-z.v;
    if(p.time<z.end)return;
    this.turn=null;
    if(!run.held||!Number.isFinite(run.press)||Math.abs(run.press)>16||!Number.isFinite(run.entry))return;
    const loss=at(z.end,'elapsed')-run.start-(z.end-z.start);
    const exit=at(z.end,'speed')-this.interpolate(z.end,3,5);
    const plan=this.plans[z.n];
    if(plan?.lap!==f.lap||!Number.isFinite(loss)||!Number.isFinite(exit))return;
    const prior=this.trials.get(z.n);
    const used=plan.trial||0;
    let next=0;
    if(used&&prior?.lap===f.lap-1){
      // Retain a change only when it beats the preceding run without losing exit speed.
      const improved=loss<=prior.loss-.025;
      const holding=loss<0&&loss<=prior.loss+.015;
      if((improved||holding)&&exit>=prior.exit-1&&Math.abs(run.approach-prior.approach)<=4){
        next=used;
        if(loss>.04&&used>0&&run.entry<-3&&exit>=-2)next=Math.min(3,used+.75);
      }
    }else if(loss>.04){
      const step=clamp(br.v/3.6*.035,.75,2);
      if(run.entry<=-3&&run.press<-1&&exit>=-3)next=Math.min(step,-run.press);
      if(run.entry>=3&&run.press>0&&exit<=-2)next=-Math.min(step,run.press);
    }
    this.trials.set(z.n,{lap:f.lap,loss,exit,approach:run.approach,next});
  }
  // Pin the complete source pass at the first approach. A delayed analysis
  // must not replace only the second half of a combination already in use.
  source(z,lap,t){
    const fixed=this.linked.get(z.n);
    if(fixed?.lap===lap)return fixed;
    const ideal=this.ideal;
    const chain=ideal?.chains?.find(c=>c.first<=z.n&&z.n<=c.last);
    if(!chain)return {ideal};
    const first=this.g.zones[chain.first-1];
    const late=t>=first.marks[0].t;
    const block={lap,chain,ideal:late?null:ideal};
    if(t>=first.marks[0].t-8){
      for(let i=chain.first;i<=chain.last;i++)this.linked.set(i,block);
    }
    return block;
  }
  plan(z,f,ref,t,duration,sent){
    const br=z.marks[0],last=this.plans[z.n];
    if(!this.progress||!this.enabled||!Number.isFinite(br.v)||!(z.entry>br.t)||br.t-t>10||t>z.end+2)return z;
    if(last&&last.lap===f.lap&&last.surface===this.surface&&(sent.has(f.lap+':'+z.n+':'+br.key)||f.brake>=10||t>=br.t))return last;
    const {ideal,chain}=this.source(z,f.lap,t);
    const best=ideal?.sections[z.n-1];
    const wet=({dry:0,damp:1,wet:2,heavy:3})[this.surface]||0;
    const slip=f.t<this.slipUntil;
    // Allocate only observed gains. Never turn an overall deficit into a later brake.
    const gain=chain?chain.gain_ms:best?best.reference_ms-best.ms:0;
    const budget=ideal?.gain_ms||0;
    // A repeated problem protects this turn only. Use the larger existing
    // safety margin rather than accumulating penalties from related signals.
    const lock=this.habits.risk(z.n,f.lap,'lock');
    const spin=this.habits.risk(z.n,f.lap,'spin');
    const rear=Math.max(this.rearLoss>=4?this.rearLoss:0,spin?4:0);
    const safe=!rear&&!wet&&!slip&&!this.slip&&!(this.gripLoss>=4||this.coldUntil>f.mono||
      f.pitActive||f.pitExit||f.offTrack||f.trafficConfirmed);
    const eligible=!lock&&!rear&&(!chain||safe)&&gain>=40&&budget>=gain&&best.brake_m!=null&&
      Number.isFinite(best.entry_kmh)&&Math.abs(best.brake_m-br.s)<=16;
    const weight=eligible?clamp(.35+1.4*gain/budget,0,1):0;
    const diff=eligible?best.entry_kmh-z.v:0;
    let delta=wet||slip?(wet>=2?-6:-3):Math.abs(diff)<=6&&diff<=-2?-3:diff>=2&&diff<=6?3:0;
    // Multi-zone deceleration loss, not a wear percentage. Do not stack with rain.
    if(lock||this.gripLoss>=4)delta=Math.min(delta,this.gripLoss>=8?-6:-3);
    if(delta>0&&(this.gripLoss>=4||f.speed>ref+1||this.coldUntil>f.mono))delta=0;
    if(last&&last.lap===f.lap&&sent.has(f.lap+':entryPlan'+z.n))delta=Math.min(delta,last.v-z.v);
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
    const limit=Math.min(br.s,35,br.v*.22);
    const baseline=clamp(extra/25.92+brakeOffset,canPush?-delayLimit:0,limit);
    const result=this.trials.get(z.n);
    const comparable=!lock&&!rear&&!chain&&result?.lap===f.lap-1&&br.key==='brake'&&!wet&&!slip&&!this.slip&&
      !f.pitActive&&!f.pitExit&&!f.offTrack&&!f.trafficConfirmed&&!(this.coldUntil>f.mono)&&
      !(this.gripLoss>=4)&&grip>=.95;
    // A later trial may not offset extra braking distance or a faster section's earlier marker.
    const later=comparable&&result.next>0&&!faster&&extra<=0&&brakeOffset<=0&&
      Math.abs(f.speed-ref)<=5&&delta>=0;
    const trial=comparable&&(result.next<0||later)?result.next:0;
    const shift=clamp(baseline-trial,canPush||later?-delayLimit:0,limit);
    const marks=z.marks.map((m,i)=>{
      let s=m.s;
      if(!i)s-=shift;
      if(i>=2){
        const opt=i===2?best?.gas_m:best?.full_m;
        const valid=weight&&opt!=null&&Math.abs(opt-s)<=14;
        // Progressive throttle: delay the action target, never the voice
        // transport. Cap each step by local speed and leave the next brake free.
        const traction=rear?Math.min(i===2?2:5,(m.v||v)/3.6*rear*(i===2 ? .006 : .014)):0;
        const caution=Math.max(traction,(wet+Number(slip))*(i===2?1.2:2));
        const change=caution||(valid?clamp((opt-s)*weight,canPush?-3:0,3):0);
        const next=this.g.zones[z.n]?.marks[0];
        const limit=i===2?z.marks[3].s-.1:rear&&next?Math.max(s,next.s-4):this.g.length;
        s=clamp(s+change,i===2?z.marks[1].s+.1:z.marks[2].s+.1,limit);
      }
      return s===m.s?m:{...m,s,t:this.interpolate(s,4,3)};
    });
    if(marks[3].s<=marks[2].s){
      marks[2]=z.marks[2];marks[3]=z.marks[3];
    }
    // Forecast at the reference entry, using the distance already bought by
    // the brake correction. Never add a second grip penalty to the marker.
    const projected=Math.sqrt(Math.max(0,(br.v+faster)**2-25.92*effective*(distance+shift)));
    const entryRisk=br.key==='brake'&&distance>10&&faster>=5&&projected-v>=7&&
      f.gas>=50&&f.brake<3&&!f.offTrack&&!f.pitActive&&!f.pitExit&&!f.trafficConfirmed;
    const consistent=entryRisk&&last?.lap===f.lap&&last.surface===this.surface&&
      f.mono>last.seenAt&&f.mono-last.seenAt<=.12&&Number.isFinite(last.riskSince);
    const riskSince=entryRisk?(consistent?last.riskSince:f.mono):null;
    const overspeed=consistent&&f.mono-riskSince>=.15?Math.round(projected-v):0;
    return this.plans[z.n]={...z,marks,v,shift,overspeed,riskSince,seenAt:f.mono,chain,trial:baseline-shift,gain:weight&&!chain?gain:0,lap:f.lap,surface:this.surface,audio:v===z.v?'in'+z.n:duration[audio]?audio:null};
  }
}
// Metres, seconds and cosine of the angle to the tangent. See adaptive.matches.
const direction={offset:9,wide:12,branch:12,tie:.5,alignment:.4,wideAlignment:.97,
  confirm:1,frames:6,gap:.25,resume:.5};
class TrackGuide {
  constructor(g,adaptive=false){
    this.g=g;
    if(adaptive)this.driver=new Driver(g);
    this.sent=new Set();
    // Index the segments once. A second, equally close branch may be far
    // from the current index, especially where two roads cross.
    this.cells=new Map();
    const cell=x=>Math.floor(x/direction.wide);
    for(let i=1;i<g.path.length;i++){
      const a=g.path[i-1],b=g.path[i],v=a.slice(0,3).map((x,j)=>b[j]-x);
      const size=Math.hypot(...v);
      if(!size)continue;
      const segment={i,a,b,unit:v.map(x=>x/size),size};
      for(let x=cell(Math.min(a[0],b[0]));x<=cell(Math.max(a[0],b[0]));x++)
        for(let z=cell(Math.min(a[2],b[2]));z<=cell(Math.max(a[2],b[2]));z++){
          const key=x+','+z;
          if(!this.cells.has(key))this.cells.set(key,[]);
          this.cells.get(key).push(segment);
        }
    }
    const a=g.path[0],b=g.path.at(-1);
    this.loop=a&&b&&Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])<=direction.offset&&g.length;
    this.reset();
  }
  // A guide may arrive after a flying start. Reacquire the new geometry,
  // but do not re-arm a pedal or approach already heard on this lap.
  adoptLap(previous,f){
    // A replacement guide may arrive before the first lock on the new lap.
    // Carry only unambiguous braking sites, never a zone number on its own.
    if(this.driver&&previous.driver&&f.sid&&previous.sid===f.sid&&
       (previous.lap===f.lap-1||previous.lid===f.lid&&previous.lap===f.lap)&&
       this.g.car===f.car&&previous.g.car===f.car&&this.g.trackId&&
       this.g.trackId!=='unknown'&&this.g.trackId===previous.g.trackId){
      // A new guide has no session yet. Bind only the verified session so
      // process() preserves transferred evidence but still locks the new lap
      // from scratch. Keep absolute stint deadlines, not lap-local timers.
      this.sid=f.sid;
      for(const key of ['coldUntil','lastStop','tyreSet','surface','gripLoss','rearLoss'])
        this.driver[key]=previous.driver[key];
      const near=(a,b)=>a.side&&a.side===b.side&&Math.abs(a.marks[0].s-b.marks[0].s)<=30;
      for(const z of this.g.zones){
        const hits=previous.g.zones.filter(old=>near(old,z));
        if(hits.length!==1||this.g.zones.filter(other=>near(other,hits[0])).length!==1)continue;
        const trial=previous.driver.habits.coasts.get(hits[0].n);
        if(trial)this.driver.habits.coasts.set(z.n,{...trial});
      }
    }
    if(previous.sid!==f.sid||previous.lid!==f.lid||previous.lap!==f.lap||
       previous.g.car!==f.car||this.g.car!==f.car||this.g.trackId!==previous.g.trackId)return;
    this.sid=f.sid;this.lid=f.lid;this.lap=f.lap;
    this.startCandidate=this.g.version==='learned1'&&!f.pitExit;
    this.fromStart=previous.fromStart;
    this.gasEnd=previous.gasEnd;
    this.releaseEnd=previous.releaseEnd;
    this.lastPit=previous.lastPit;
    for(const key of ['coldUntil','lastStop','tyreSet','surface','slipUntil','spinUntil'])
      this.driver[key]=previous.driver[key];
    for(const z of this.g.zones){
      const distance=o=>Math.abs(o.marks[0].s-z.marks[0].s);
      const old=previous.g.zones.filter(o=>o.side===z.side&&distance(o)<60)
        .sort((a,b)=>distance(a)-distance(b))[0];
      if(!old)continue;
      for(const stem of ['in','entryPlan','long','lift','out'])
        if(previous.sent.has(f.lap+':'+stem+old.n))this.sent.add(f.lap+':'+stem+z.n);
      for(let i=0;i<z.marks.length;i++)
        if(previous.sent.has(f.lap+':'+old.n+':'+old.marks[i].key))
          this.sent.add(f.lap+':'+z.n+':'+z.marks[i].key);
    }
  }
  reset(keepGas=false){
    this.driver?.reset();
    // Losing position lock does not stop a playing gas clip. Its deadline
    // is absolute and only applies to a matching lap.
    if(!keepGas)this.gasEnd=null;
    this.releaseEnd=null;
    this.pulseRun=null;
    this.anchor=null;
    this.startCandidate=false;
    this.held??=new Map();
    this.held.clear();
    this.checkpoint=null;
    this.index=null;
    this.good=0;
    this.travel=0;
    this.reversed=false;
    this.before=null;
    this.split=null;
    this.locked=false;
    this.quiet=false;
    this.delta=null;
  }
  // A short interruption keeps only a geometric hypothesis, never a lock.
  // Restore confidence after two fresh forward steps on the same line.
  suspend(){
    const anchor=this.locked&&!this.wide?this.before:this.anchor;
    const checkpoint=this.checkpoint;
    const slipUntil=this.driver?.slipUntil,spinUntil=this.driver?.spinUntil;
    for(const tag of this.held.keys())this.sent.add(tag);
    this.reset(true);
    // Missing packets do not imply that grip is restored.
    if(this.driver){this.driver.slipUntil=slipUntil;this.driver.spinUntil=spinUntil}
    this.anchor=anchor;
    if(anchor)this.checkpoint=checkpoint;
  }
  follows(a,f,p){
    const dt=f.t-a.elapsed;
    if(!(dt>0&&dt<=direction.resume)||this.wide)return false;
    if(Number.isFinite(a.mono)&&Number.isFinite(f.mono)&&
       (f.mono<=a.mono||Math.abs(f.mono-a.mono-dt)>.1))return false;
    const expected=(a.speed+f.speed)*dt/7.2;
    const ds=this.deltaS(p.s-a.s);
    const move=f.pos.map((x,i)=>x-a.pos[i]),dist=Math.hypot(...move);
    return ds>0&&Math.abs(ds-expected)<=.28*expected+.6&&Math.abs(dist-expected)<=.25*expected+.6&&
      move.reduce((n,x,i)=>n+x*a.unit[i],0)>.85*dist&&
      move.reduce((n,x,i)=>n+x*p.unit[i],0)>.85*dist;
  }
  deltaS(ds){
    return this.loop?ds-Math.round(ds/this.loop)*this.loop:ds;
  }
  locate(f){
    const [x,y,z]=f.pos,cx=Math.floor(x/direction.wide),cz=Math.floor(z/direction.wide);
    // Most frames stay in the same cell. Keep just one neighbourhood.
    // A segment crossing several cells must retain its first scan position.
    if(cx!==this.cellX||cz!==this.cellZ){
      const nearby=new Set();
      for(let i=cx-1;i<=cx+1;i++)for(let j=cz-1;j<=cz+1;j++){
        const cell=this.cells.get(i+','+j);
        if(cell)for(const segment of cell)nearby.add(segment);
      }
      this.cellX=cx;this.cellZ=cz;this.nearby=[...nearby];
    }
    const candidates=[];
    let best;
    for(const {i:index,a,b,size,unit} of this.nearby){
      const dx=x-a[0],dy=y-a[1],dz=z-a[2];
      const m=clamp(dx*unit[0]+dy*unit[1]+dz*unit[2],0,size);
      const d=Math.hypot(dx-m*unit[0],dy-m*unit[1],dz-m*unit[2]);
      if(d>direction.wide+direction.tie||best&&d>best.d+direction.tie)continue;
      const u=m/size;
      const p={d,unit,index:index-Number(u<.5),s:a[4]+(b[4]-a[4])*u,t:a[3]+(b[3]-a[3])*u};
      candidates.push(p);
      if(!best||d<best.d)best=p;
    }
    if(!best||best.d>direction.wide||candidates.some(p=>
      p.d<=best.d+direction.tie&&Math.abs(this.deltaS(p.s-best.s))>direction.branch))return null;
    this.wide=best.d>direction.offset;
    if(this.wide&&(!this.locked&&!(this.exiting&&best.t<=this.g.zones[0]?.marks[0].t)||
      f.speed<100||this.g.version!=='learned1'||
      !this.g.zones.some(z=>z.marks[0].t>=best.t&&z.marks[0].t-best.t<5)))return null;
    this.index=best.index;
    return best;
  }
  // A tighter, parallel line travels less distance through a bend.
  // Integrate the signed offset times the remaining change in heading.
  insideTime(f,point,mark){
    const left=mark.s-point.s;
    if(!(left>0&&left<45&&point.d>3&&point.d<=direction.offset))return;
    const path=this.g.path,u=point.unit,q=path[this.index];
    const offset=u[0]*(f.pos[2]-q[2])-u[2]*(f.pos[0]-q[0]);
    let i=this.index;
    while(i+1<path.length&&path[i][4]<mark.s)i++;
    const a=path[i],b=path[i+1];
    if(!b)return;
    const dx=b[0]-a[0],dz=b[2]-a[2];
    const angle=Math.atan2(u[0]*dz-u[2]*dx,u[0]*dx+u[2]*dz);
    const shorter=angle*offset;
    if(shorter>=3&&Math.abs(angle)<2.5)return Math.max(left*.5,left-shorter)*3.6/f.speed;
  }
  reverse(){
    if(this.driver&&this.checkpoint){
      this.driver.habits=new CornerHabits();
      this.driver.samples=this.checkpoint.samples;
      this.driver.reactions=this.checkpoint.reactions;
      this.driver.turnReactions=this.checkpoint.turnReactions;
    }
    this.reset();
    this.reversed=true;
    this.fromStart=null;
  }
  canPulse(f,age){
    return this.locked&&!this.wide&&!this.reversed&&!this.exiting&&f.gear!=='R'&&!f.pitActive&&
      !(f.pitExit&&f.t<15)&&f.brake===0&&age>=0&&age<=.18&&this.driver?.surface==='dry'&&
      !(this.driver.gripLoss>=4||this.driver.rearLoss>=4||f.mono<this.driver.coldUntil||f.t<this.driver.slipUntil);
  }
  pulseReady(f,zone,age){
    const run=this.pulseRun;
    return this.canPulse(f,age)&&run?.zone===zone&&run.lid===f.lid&&run.step===2;
  }
  // Positive left is time until the reaction-compensated brake cue.
  // Mark missed pulses as consumed so a noisy ETA cannot replay them.
  pulse(goal,f,zone,left,age){
    if(goal?.mode!=='tones'||goal.n!==zone||!Number.isFinite(left))return;
    if(!this.canPulse(f,age)){this.pulseRun=null;return}
    for(const [step,offset] of [[1,1.2],[2,.6]]){
      const id=f.lap+':pulse:'+zone+':'+step,wait=left-offset;
      if(wait>.055||this.sent.has(id))continue;
      this.sent.add(id);
      if(wait<-.025||step===2&&!(this.pulseRun?.zone===zone&&this.pulseRun.lid===f.lid&&
           this.pulseRun.step===1&&f.mono-this.pulseRun.mono>=.3))continue;
      this.pulseRun={zone,step,lid:f.lid,mono:f.mono};
      return {id,zone,step,wait:Math.max(0,wait)};
    }
  }
  process(f,lead,duration,rate,age,practice,channelFree=false,introFree=true){
    this.entryRisk=null;
    this.nextPulse=null;
    if(practice?.mode!=='tones')this.pulseRun=null;
    this.reversed=false;
    if(f?.pitActive)this.lastPit={sid:f.sid,lid:f.lid,mono:f.mono};
    if(this.driver&&(this.sid!==f?.sid||f?.pitActive||!this.driver.progress||
       this.driver.surface!=='dry'||f?.finished))this.driver.clearTrials();
    const pit=this.lastPit;
    this.exiting=!!(f?.lid&&f.t<15&&(f.pitExit===true||
      pit&&pit.sid===f.sid&&pit.lid===f.lid&&f.mono>=pit.mono&&f.mono-pit.mono<12));
    if(!f?.lid || f.finished || f.pitActive || f.car!==this.g.car || !Number.isFinite(f.t) ||
       !Number.isFinite(f.speed) || (f.state&&f.state!=='running')){this.reset();return}
    let crossingLap=false;
    if(f.lid!==this.lid||f.sid!==this.sid){
      const next=f.sid===this.sid&&f.lap===this.lap+1;
      // The geometric seam can precede the official lap change by a frame.
      crossingLap=next&&this.locked&&this.loop&&f.t<1&&
        (this.before.time>this.g.duration-1||this.before.time<.25&&this.before.elapsed>this.g.duration*.5);
      if(!next)this.sent.clear();
      if(this.driver&&this.sid&&this.sid!==f.sid){
        this.driver.samples=[];this.driver.reactions=emptyReactions();this.driver.clearTrials();
      }
      this.checkpoint=null;
      this.lid=f.lid;this.sid=f.sid;this.lap=f.lap;
      if(!crossingLap){
        this.reset();
        this.startCandidate=this.g.version==='learned1'&&!!f.sid&&f.lap>0&&!this.exiting;
      }
      else{this.driver?.reset();this.held.clear();this.split=null;this.delta=null}
    }
    if(f.gear==='R'){this.reverse();return}
    if(!(f.speed>=25)){this.reset();return}
    if(!Array.isArray(f.pos)||f.pos.length!==3||!f.pos.every(Number.isFinite)||!(age>=0&&age<=.18)){
      if(crossingLap)this.reset();else this.suspend();
      return;
    }
    if(!crossingLap&&this.locked&&f.t-this.before.elapsed>direction.gap)this.suspend();
    const prev=this.before;
    if(prev&&prev.seq===f.seq)return;
    const point=this.locate(f);
    if(!point){this.reset(true);return}
    if(this.anchor&&(!this.follows(this.anchor,f,point)||prev&&!this.follows(prev,f,point)))this.anchor=null;
    const t=point.t;
    // At a flying start both clocks independently identify this short stretch.
    // A pit exit, stale frame or inconsistent motion requires normal acquisition.
    this.startCandidate&&=f.t>=0&&f.t<2.8&&Math.abs(t-f.t)<.25&&point.d<=6&&
      !this.exiting&&f.speed>80&&Number.isFinite(f.mono)&&Number.isFinite(f.seq)&&
      (!prev||Math.abs(f.speed-prev.speed)<12&&this.follows(prev,f,point));
    if(prev){
      const dt=crossingLap?f.mono-prev.mono:f.t-prev.elapsed;
      const ds=this.deltaS(point.s-prev.s);
      const move=f.pos.map((x,i)=>x-prev.pos[i]),dist=Math.hypot(...move);
      const dot=move.reduce((n,x,i)=>n+x*prev.unit[i],0);
      const elapsed=t-prev.time+(this.loop&&t-prev.time < -this.g.duration/2?this.g.duration:0);
      if(!(dt>0&&dt<=direction.gap)){this.reset(true);return}
      // A burst of UDP frames compresses receive time. Check both measured
      // distances and headings against the console cadence before keeping lock.
      const cadenceOK=()=>{
        const packets=f.seq-prev.seq,seconds=packets/60;
        return this.locked&&!crossingLap&&this.g.version==='learned1'&&
          Number.isInteger(packets)&&packets>=2&&packets<=10&&
          dt<seconds&&seconds-dt<=.12&&Math.abs(f.speed-prev.speed)<12&&
          f.mono>prev.mono&&Math.abs(f.mono-prev.mono-dt)<.01&&
          this.follows({...prev,elapsed:f.t-seconds,mono:f.mono-seconds},f,point);
      };
      if(dist>dt*f.speed/2+3&&!cadenceOK()){this.reset(true);return}
      if(!crossingLap&&this.locked&&dist<.001){this.suspend();return}
      // A single doubtful frame blocks cues. Only sustained backward travel
      // discards learning from this fragment and stops audio already playing.
      if(ds<0&&dot<0){
        this.travel=Math.min(0,this.travel)+ds;
        if(this.travel<=-direction.confirm){this.reverse();return}
      }else this.travel=Math.max(0,this.travel)+ds;
      const merging=!this.locked&&(this.wide||prev.offset>direction.offset);
      const alignment=this.wide||merging?direction.wideAlignment:direction.alignment;
      // Recorded timestamps occasionally jump even when measured distance,
      // tangents, speed and live clock agree. Never bypass a branch tie.
      const timeJump=elapsed>dt*2.2+.12;
      if(ds<=0||dot<alignment*dist||elapsed<0||
         (merging&&(point.d>=prev.offset||Math.abs(ds-dist)>.2*dist+.25))||
         (timeJump&&!(this.locked&&elapsed<=.35&&(this.follows(prev,f,point)||cadenceOK())))){
        this.pulseRun=null;this.driver?.reset();this.locked=false;this.good=0;this.split=this.delta=null;this.quiet=false;
        if(this.travel>0)this.travel=0;
      }
    }
    this.before={time:t,s:point.s,unit:point.unit,elapsed:f.t,mono:f.mono,seq:f.seq,pos:f.pos,brake:f.brake,gas:f.gas,speed:f.speed,offset:point.d};
    // A converging pit exit can establish heading, never a lock outside 9 m.
    const quickLock=this.startCandidate&&this.travel>=3;
    if(++this.good<(this.anchor||quickLock?3:direction.frames)||this.travel<direction.confirm||(!this.locked&&this.wide))return;
    const grace=this.locked ? .08 : this.anchor ? .05 : 0;
    if(this.anchor||quickLock)this.good=direction.frames;
    this.startCandidate=false;
    this.anchor=null;
    this.locked=true;
    if(this.driver&&!this.checkpoint){
      const {samples,reactions}=this.driver;
      this.checkpoint={samples:samples.slice(),turnReactions:new Map(this.driver.turnReactions),
        reactions:Object.fromEntries(Object.entries(reactions).map(([k,v])=>[k,v.slice()]))};
    }
    this.driver?.observe(f);
    this.driver?.habits.begin(f.lap);
    if(t<2&&f.t<2&&Math.abs(t-f.t)<.65)this.fromStart=f.lid;
    if(this.fromStart===f.lid||(this.g.version==='learned1'&&f.t<5&&Math.abs(f.t-t)<.65)){this.fromStart=f.lid;this.delta=f.t-t}
    const g=this.g,ratio=Math.min(1.35,Math.max(.65,g.path[this.index][5]/f.speed));
    // Keep the pedal marker and reaction history intact when only its
    // alternate recording is ready. Reserve exactly the clip we will play.
    const recording=k=>duration[k]?k:k==='soft'?'brake':k==='gas'?'quick':k==='quick'?'gas':k;
    const length=k=>duration[recording(k)]/rate;
    const baseFull=lead.full??lead.gas;
    const eta=point=>(point-t)*ratio-age;
    const crossing=point=>prev.elapsed+(f.t-prev.elapsed)*(point-prev.time)/(t-prev.time);
    // Short reports must finish before the same quiet window as long ones.
    this.radioRoom=Infinity;
    const previewLimit=5.4;
    let preview,warning,feedback;
    this.quiet=false;
    const predict=!this.wide&&!this.exiting&&!crossingLap&&this.driver?.canAdvance(f,lead);
    // Reserve up to one scheduling window for a 67–75% speed reduction
    // when approaching a heavy stop close to reference speed or faster.
    const brakeAdvance=(marker,n)=>{
      const base=marker.key==='soft'?(lead.soft??lead.brake):lead.brake;
      if(!predict)return base;
      const exitSpeed=g.zones[n-1]?.marks[3]?.v;
      const heavy=lead.transport>0&&g.version==='learned1'&&marker.key==='brake'&&
        marker.v>0&&exitSpeed>0&&f.speed>marker.v*.93;
      const reserve=heavy?clamp((.33-exitSpeed/marker.v)*1.125,0,.09):0;
      const floor=heavy&&marker.v>exitSpeed*2?base-this.driver.correction('brake'):0;
      // Coasting after a brake tap near reference speed can precede a
      // second press. Allow at most one reaction interval. Clamp at the
      // current frame so a new forecast never moves a deadline into the past.
      const adjusted=base+this.driver.turnAdjustment(n,marker.key);
      const sinceTap=f.t-this.driver.tapAt;
      const settled=heavy&&f.brake<2&&prev.brake<2&&f.gas<10&&prev.gas<10&&
        sinceTap>=.18&&sinceTap<.6&&f.t-this.driver.hardAt>1&&
        Math.abs(f.speed-marker.v)<=marker.v*.05;
      const margin=settled?clamp(eta(marker.t)-adjusted,0,clamp(base-lead.transport,0,.48)):0;
      return Math.max(floor,adjusted+Math.max(reserve,margin));
    };
    for(const original of g.zones){
      if(this.driver&&prev&&!crossingLap){
        this.driver.habits.sample(original,f,prev,this.before,this.driver);
        this.driver.measure(original,f,prev,this.before);
      }
      const wrap=original.n===1 && t>g.duration-10 && (!f.total||f.lap<f.total);
      const z=this.driver?.plan(original,wrap?{...f,lap:f.lap+1}:f,g.path[this.index][5],
        wrap?t-g.duration:t,duration,this.sent)||original;
      const [br,release,gas,full]=z.marks;
      const brakeLead=brakeAdvance(br,z.n);
      const lap=f.lap+Number(wrap),left=eta(br.t+(wrap?g.duration:0))-brakeLead;
      const liftOnly=!this.wide&&!this.exiting&&this.driver?.liftOnly(z,f,lap,g.path[this.index][5]);
      if(!wrap&&practice&&!liftOnly)this.nextPulse??=this.pulse(practice,f,z.n,left,age);
      if(left>0)this.radioRoom=Math.min(this.radioRoom,left-7);
      const untilZone=eta(z.start-1+(wrap?g.duration:0));
      if(untilZone>0)this.radioRoom=Math.min(this.radioRoom,untilZone);
      if(left>0&&left<7 || (t>=z.start-1&&t<full.t+.6))this.quiet=true;
      // Distant turns still reserve radio silence. Only build clip names
      // and check speech conflicts within the preview or pedal window.
      const outside=t<z.start-2.5 || t>z.end+2;
      if(outside&&(left<=0||left>previewLimit))continue;
      const intro='in'+z.n,id=lap+':'+intro;
      const primary=g.version==='learned1'?(z.side==='Правый'?'r':'l')+original.v:intro;
      const audio=z.audio===undefined||z.audio===intro?primary:z.audio;
      const previous=g.zones[z.n-2];
      // Work backwards from the spoken brake deadline, not the physical brake point.
      const previousLead=previous&&predict?baseFull+this.driver.turnAdjustment(previous.n,'full'):baseFull;
      const roomForIntro=!previous||t>previous.marks[3].t-previousLead+length('full')+.08;
      const longBrake=!liftOnly&&br.key==='brake'&&release.t-br.t>=1.7;
      const spoken=length('tiplong'), entry=length(audio);
      const tones=practice?.n===z.n&&practice.mode==='tones';
      const reserve=tones?1.2:longBrake&&spoken>0?Math.min(2.8,spoken+1):0;
      // Freeze upward revisions at the original planning point, even if speech
      // waits for a free channel. The audio schedule must not move a pedal.
      if(roomForIntro&&audio&&left<=previewLimit&&left>entry+.13&&f.brake<5&&f.speed>60)
        this.sent.add(lap+':entryPlan'+z.n);
      const introWindow=Math.min(previewLimit,Math.max(3,entry+(reserve?reserve+.55:1.15)));
      if(introFree&&roomForIntro&&audio&&!this.wide&&!this.sent.has(id)&&
         left<=introWindow&&left>=entry+(tones?1.6:.45)&&f.brake<5&&f.speed>60){
        preview={id,audio,key:intro,zone:z.n,lap,target:br.t,lead:brakeLead,wait:0,priority:2};
      }
      // left already includes frame age, the speed ratio and the driver's reaction lead.
      // Never queue a warning past the deadline or play it over the entry speed.
      const warnId=lap+':long'+z.n;
      if(channelFree&&!this.wide&&!this.exiting&&!f.pitActive&&f.brake<5&&f.speed>60&&
         longBrake&&(!previous||t>previous.marks[3].t)&&
         (!practice||practice.n===z.n&&practice.mode==='voice'&&practice.detail!=='minimal')&&
         !this.sent.has(warnId)&&!this.sent.has(lap+':lift'+z.n)&&!this.sent.has(lap+':'+z.n+':brake')&&
         spoken>0&&left<=Math.min(2.8,spoken+1)&&left>=spoken+.55){
        warning={id:warnId,key:'tiplong',zone:z.n,lap,target:br.t,lead:brakeLead+left,wait:0,priority:2};
      }
      // A lift is optional. Keep both the speed preview and the brake deadline.
      if(!wrap&&z.overspeed&&left>0&&left<=4.5&&roomForIntro&&!this.wide&&!this.exiting&&
         !f.offTrack&&!f.trafficConfirmed&&f.gas>=50&&f.brake<3&&age<=.18&&
         (!practice||practice.n===z.n&&practice.mode==='voice'&&practice.detail!=='minimal')){
        this.entryRisk={zone:z.n,excess:z.overspeed};
        const lift=lap+':lift'+z.n;
        if(channelFree&&!this.sent.has(warnId)&&!preview&&!warning&&this.sent.has(id)&&!this.sent.has(lift)&&
           !this.sent.has(lap+':'+z.n+':brake')&&length('lift')>0&&left<=1.95&&left>=length('lift')+.55)
          warning={id:lift,key:'lift',zone:z.n,lap,target:br.t,lead:brakeLead+left,wait:0,priority:2};
      }
      if(outside)continue;
      // Report the net result only at the last exit, so a deliberate
      // sacrifice in the first bend never triggers an isolated loss call.
      const chain=z.chain;
      if((!chain||chain.first===z.n)&&prev.time<z.start&&t>=z.start)
        this.split={n:chain?.last??z.n,from:z.start,start:crossing(z.start)};
      if(this.split?.n===z.n){
        if(prev.time<z.end&&t>=z.end)this.split.diff=crossing(z.end)-this.split.start-(z.end-this.split.from);
        // Keep the measured result briefly while the exit cue is playing.
        // The zone guard above expires it two seconds after the exit.
        const outId=f.lap+':out'+z.n;
        if(introFree&&!this.wide&&!this.exiting&&!this.sent.has(outId)&&
           t>z.end+.3&&Number.isFinite(this.split.diff)&&f.gas>55&&f.brake<4){
          const d=this.split.diff,n=Math.round(Math.abs(d)*10);
          const key=!n?'same':n>9?(d<0?'gain':'loss'):(d<0?'win':'lost')+n;
          feedback={key,id:outId,zone:z.n,lap:f.lap,target:z.end,lead:0,wait:0,priority:1};
          if(n>=10&&n<100){
            feedback.detailKey=(d<0?'minus':'plus')+n;
            feedback.deltaMs=Math.round(d*1000);
          }
        }
      }
      const fullLead=baseFull+(predict?this.driver.turnAdjustment(z.n,'full'):0);
      const releaseLead=lead.release??lead.brake;
      // Reserve space for pedal commands. Avoid queuing instructions past their stations.
      const baseGas=lead.gas+(predict?this.driver.turnAdjustment(z.n,'gas'):0);
      const plannedGasLead=predict?this.driver.gasLead(z,f,prev,t,ratio,baseGas===lead.gas?lead:{...lead,gas:baseGas}):lead.gas;
      const relay=lead.transport>0&&g.version==='learned1';
      // Aim at the beginning of throttle application, not a downshift blip.
      // A fast brake release may consume the normal advance before the next
      // frame. Move the cue up only as the brake is actually coming off.
      const rapid=predict&&g.version==='learned1'&&age>=.05&&f.t-this.driver.hardAt<.4&&
        prev.brake>35&&f.brake<=55&&prev.brake-f.brake>=10;
      const easing=(relay||rapid)&&predict&&f.brake>=5&&f.brake<60&&prev.brake-f.brake>=3&&
        f.mono>prev.mono&&f.mono-prev.mono<=.12&&f.gas<(relay?3:6);
      // A previously learned early exit is usable once the brake is coming
      // off and there is no outstanding release instruction.
      const released=!this.releaseEnd||this.releaseEnd.lid!==f.lid||this.releaseEnd.at+.01<=f.mono+age;
      const earlyExit=relay&&released&&predict&&plannedGasLead>=baseGas+.25&&full.t-gas.t<.65&&
        t>=release.t&&f.brake<20&&(f.brake<2||prev.brake>f.brake)&&f.gas<3&&f.speed<=g.path[this.index][5]+12;
      // On a long exit with a short release-to-gas transition, update
      // the deadline on confirmed pressure decay, not a fixed lap time.
      const trail=easing&&relay&&released&&prev.brake-f.brake>=6&&full.t-gas.t>1.5&&
        gas.t-release.t<.9&&f.speed<=g.path[this.index][5]+8;
      const compact=easing&&relay&&released&&full.t-gas.t<.3&&t>=release.t&&
        this.driver.surface==='dry'&&f.speed<=g.path[this.index][5]+8&&prev.brake-f.brake>=5;
      const slowRelay=relay&&predict&&lead.transport>=.25;
      // A coasting car on an early exit may have less than one relay
      // interval left when the next frame arrives. Use only released pedals.
      // With a shorter relay, require a sustained coast past the reference
      // release, preserving the next cue on short brake-to-gas transitions.
      const glide=relay&&predict&&(slowRelay||t-release.t>.5)&&released&&t>=release.t&&f.brake<2&&prev.brake<2&&
        f.gas<3&&prev.gas<3&&g.path[this.index][5]-f.speed>3&&f.t-this.driver.lastDrive>.25&&
        full.t-gas.t<1.5&&f.mono>prev.mono&&f.mono-prev.mono<=.12;
      const gasLead=glide?Math.max(plannedGasLead,baseGas+Math.min(.18,lead.transport*.5)):
        trail?Math.max(plannedGasLead,lead.transport+1.5):
        compact?Math.max(plannedGasLead,Math.min(baseGas+.28,lead.transport+.97)):
        earlyExit?Math.min(plannedGasLead+.36,1.25+lead.transport):
        easing?Math.max(plannedGasLead,Math.min(baseGas+.18,(lead.transport||0)+.97)):plannedGasLead;
      const inside=relay&&released&&predict&&t>=release.t&&f.brake<2&&prev.brake<2&&
        f.speed<=g.path[this.index][5]+15&&this.insideTime(f,point,full);
      const interval=(full.t-gas.t)*ratio+gasLead-fullLead;
      // Only use spare time after a complete gas cue, with the throttle opening.
      const free=!this.gasEnd||this.gasEnd.lid!==f.lid||this.gasEnd.at+.05<=f.mono+age;
      const learned=predict?this.driver.fullAdvance(z,f,prev,t,ratio,
        fullLead===baseFull?lead:{...lead,full:fullLead}):0;
      const opening=f.gas>=20&&f.gas>=prev.gas;
      // On a long exit, recognise the first squeeze even below the 10% trigger.
      // Do not advance full throttle while a gas cue still occupies the channel.
      const initial=relay&&t>release.t&&f.gas>0&&f.gas<10&&f.gas>=prev.gas&&prev.brake<2&&
        this.sent.has(f.lap+':'+z.n+':'+gas.key)&&gas.t<full.t-1;
      // A slower exit with the brake already released and positive throttle
      // can reach full pedal before the reference car does. Never bring this
      // cue forward on a lift, during a brake transition or before release.
      const deficit=g.path[this.index][5]-f.speed;
      const under=relay&&t>=release.t&&deficit>8&&prev.brake<2&&f.gas>=40&&opening;
      const extra=under?.30:opening?(f.gas>=40?.18:.10):initial?Math.min(.18,lead.transport*.5):0;
      // A sustained opening on a long exit needs more lead. On a short
      // exit with closed throttle, keep a reaction margin but wait longer.
      const rush=relay&&t>=release.t&&opening&&f.gas>=50&&f.gas<75&&prev.gas>=40&&full.t-gas.t>1.5&&f.brake<2&&prev.brake<2;
      const sustained=relay&&free&&t>=gas.t&&opening&&f.gas>=40&&prev.gas>=35&&
        f.brake<2&&prev.brake<2&&full.t-gas.t>1.5&&gas.t-release.t<.9&&
        f.speed<=full.v&&f.gas<90&&!this.wide&&!this.exiting&&!crossingLap&&this.driver?.canAdvance(f,lead,true);
      const extension=sustained?(f.gas>=70&&full.t-gas.t>3 ? .76 : .6):0;
      // On a clean, fast opening the first pedal movement may be the last
      // usable sample before the sound would arrive behind the driver.
      const clearExit=relay&&free&&released&&t>=release.t&&f.brake<2&&prev.brake<10&&
        this.sent.has(f.lap+':'+z.n+':'+gas.key)&&!this.wide&&!this.exiting&&!crossingLap;
      // After a lock-up, only restore a cue when all four wheels are
      // rolling again. The longer cooldown still applies to pace planning.
      const recovered=clearExit&&this.driver?.enabled&&this.driver.progress&&lead.autoGas!==false&&
        f.t<this.driver.slipUntil&&!this.driver.gripBlocked(f)&&
        !f.offTrack&&!f.trafficConfirmed&&!f.pitActive&&!f.pitExit&&f.speed<=full.v;
      const squeezeExit=clearExit&&f.gas<45&&f.gas>=prev.gas&&
        (f.gas>0||prev.brake>=2||f.t-this.driver?.hardAt<.65)&&
        (predict||recovered);
      // On a long exit a sustained partial opening can precede a short
      // sprint to full throttle. Keep the next braking reservation and
      // demand the normal grip checks even after a recovered lock-up.
      const building=squeezeExit&&t>=gas.t&&full.t-gas.t>=2&&prev.brake<2&&
        (deficit < -5||recovered)&&f.speed<=full.v&&prev.gas>=25&&
        f.gas>=30&&f.gas<40&&f.gas-prev.gas<=5&&this.driver.canAdvance(f,lead,true);
      // A very short reference ramp may not leave room for two clips.
      // On a released, stable exit allow the full cue to claim its normal
      // reaction budget, never beyond the reference speed or while busy.
      const shortExit=slowRelay&&clearExit&&prev.brake<2&&f.gas>=prev.gas&&
        f.speed<=full.v&&full.t-gas.t<1&&this.gasEnd?.lid===f.lid&&f.mono+age-this.gasEnd.at<=.18;
      const reaction=squeezeExit||shortExit?clamp(fullLead-lead.transport,0,.55):0;
      const reactionRoom=reaction+(building?Math.min(.26,lead.transport+age):0);
      const boost=(predict||sustained||squeezeExit)&&free&&f.brake<2?
        clamp(eta(full.t)-fullLead,0,Math.max(learned,extra,rush?.42:0,extension,reactionRoom)):0;
      // A downshift under pressure can precede the real exit. Recheck the
      // brake during the reaction part of the lead, never the transport part.
      const retryExit=relay&&predict&&released&&t>=br.t&&f.brake>=5&&full.t-gas.t>length('quick')+.1&&
        f.t-this.driver.hardAt<1.2&&f.speed<=g.path[this.index][5]+15;
      const room=interval-boost;
      const gap=(gas.t-release.t)*ratio+releaseLead-gasLead+Math.min(0,room);
      // A late frame and changing speed under braking can eat into this gap.
      const pedalGap=.20+Math.max(0,age-.05);
      const rk=length('release')+pedalGap<gap?'release':'short';
      for(const m of z.marks){
        let advance=m===br?brakeLead:m===release?releaseLead:m===full?fullLead+boost:
          f.brake>=60?baseGas:Math.min(gasLead,Math.max(baseGas,eta(gas.t)));
        if(relay&&predict&&m===full&&f.gas<20&&full.t-gas.t<.65&&!inside&&f.brake<2){
          const cautious=advance-(1-f.gas/20)*Math.min(.27,Math.max(0,advance-lead.transport-.24));
          const squeeze=f.gas>=2&&prev.gas>0&&f.gas>=prev.gas&&prev.brake<2&&t>=release.t&&this.driver.surface==='dry';
          advance=squeeze?clamp(eta(m.t),cautious,advance):cautious;
        }
        const exit=this.exiting&&m===br&&!this.wide&&this.driver?.exitBrake(z,f,point.s,advance);
        let wait=(exit?exit.seconds-age:eta(m.t))-advance;
        let arcTriggered=false;
        const arc=inside&&((m===gas&&f.gas<10)||(m===full&&opening&&free));
        if(arc&&wait>.09){
          const arrival=m===full?inside:this.insideTime(f,point,m);
          if(arrival&&arrival-age<=advance+.09&&arrival-age>=lead.transport+.15){
            advance=arrival-age;wait=0;arcTriggered=true;
          }
        }
        if(m===full&&!free&&wait>=-grace&&wait<=.09){
          const pause=this.gasEnd.at+.05-f.mono-age;
          if(pause>.09)continue;
          wait=Math.max(wait,pause);
        }
        const tag=f.lap+':'+z.n+':'+m.key;
        if(wait>.09||this.sent.has(tag))continue;
        this.sent.add(tag);
        const skip=reason=>this.onSkip?.({key:m.key,id:tag,lap:f.lap,zone:z.n,target:m.t,lead:advance},reason,f,age);
        if(liftOnly&&(m===br||m===release)){skip('lift');continue}
        // Confirmed surface / traction restriction from the current frame only.
        // Consume this station so a clear frame cannot replay an expired cue.
        if(m===full&&f.tech?.noFull===true){this.held.delete(tag);skip('slip');continue}
        const blocked=this.held.get(tag);
        // A falling brake that is still well above zero delays the physical
        // throttle point. Credit at most one scheduling window, and only
        // when measured pressure decay supports that much time.
        const releaseTime=m===gas&&retryExit&&prev.brake>f.brake&&f.brake>=30?
          clamp(f.brake*(f.mono-prev.mono)/(prev.brake-f.brake)-age,0,.09):0;
        if(m===gas&&retryExit&&eta(gas.t)+releaseTime>=lead.transport&&
           (f.brake>=60||f.brake>prev.brake+3||f.t-this.driver.lastDrive<Math.min(.25,lead.transport))){
          this.sent.delete(tag);this.held.set(tag,'release');continue;
        }
        if(blocked==='release'){
          if(!retryExit||f.brake>=60||prev.brake-f.brake<3||f.gas>=3||
             eta(gas.t)+releaseTime<lead.transport){
            this.held.delete(tag);skip('brake');continue;
          }
          advance=eta(gas.t)+releaseTime;wait=0;
        }
        this.held.delete(tag);
        if(blocked&&wait<0){skip(blocked);continue}
        if(!Number.isFinite(wait)||wait < (this.exiting&&m===br?0:-grace)){skip('late');continue}
        if(this.wide&&m!==br){skip('lost');continue}
        let key=m.key;
        if(this.exiting&&m===br&&z.n===1){
          if(f.brake!==0){skip('brake');continue}
          if(f.speed<=z.v+5){skip('speed');continue}
        }
        if(m===br&&f.brake>=10){skip('brake');continue}
        // A brief brush of the brake on the reference lap is not a stop.
        // Keep the warning on overspeed or when approaching on a lift.
        if(m===br&&relay&&predict&&br.key==='soft'&&release.t-br.t<.35&&
           f.speed<=br.v&&(f.speed<=z.v+6||f.gas>=20)){skip('speed');continue}
        if(m===release){
          if(!duration[rk]||f.brake<10||length(rk)+pedalGap>gap+Math.min(0,wait)||(release.t-br.t)*ratio+brakeLead-releaseLead<length(br.key)+.05){skip('short');continue}
          key=rk;
        }
        if((m===gas||m===full)&&f.speed>g.path[this.index][5]+15){skip('speed');continue}
        if(m===gas||m===full){
          const adaptive=this.driver?.enabled,slip=adaptive&&this.driver.gripBlocked(f);
          // A lift just before the brake point is not a request to accelerate.
          const lifting=relay&&m===gas&&adaptive&&(prev.gas>f.gas+3||t<br.t||
            br.key==='brake'&&f.t-this.driver.lastDrive<Math.min(.25,lead.transport));
          const braking=adaptive&&(lifting||(relay&&m===gas&&(f.brake>=60||f.brake>=5&&f.brake>prev.brake+3))||
            (f.brake>=75&&(predict||t>release.t+.12))||
            (f.brake>=10&&(f.t<this.driver.slipUntil||(this.driver.surface!=='dry'||this.driver.rearLoss>=4)&&t>=release.t)));
          if(slip||braking||(m===full&&f.brake>(g.version==='sugo107376'&&z.n===6?40:10))){
            // The 90 ms scheduling window may include one more fresh sample.
            // Never use the late tolerance to resurrect a blocked command.
            const reason=slip?'slip':'brake';
            if(wait>0){this.sent.delete(tag);this.held.set(tag,reason)}
            else skip(reason);
            continue
          }
        }
        // Predict where the throttle will be when the cue reaches the listener.
        // The relay delay is already in lead: use it only as a horizon here.
        const dt=f.mono-prev.mono;
        const horizon=Math.min(.35,age+Math.max(0,wait)+(lead.transport||0));
        const rising=dt>0&&dt<=.12&&f.gas>prev.gas;
        const projected=rising?f.gas+(f.gas-prev.gas)*horizon/Math.max(.016,dt):f.gas;
        if(m===gas){
          if(relay&&!released&&this.releaseEnd.at>f.mono+age+.07){skip('short');continue}
          // When trail braking ends below entry speed, the throttle can
          // already be down by the time a relay cue arrives.
          const lateRelease=slowRelay&&easing&&deficit>12&&f.speed<gas.v&&
            f.brake/(prev.brake-f.brake)*dt+.1<lead.transport+age;
          if(lateRelease){skip('gas');continue}
          if(trail&&f.speed<gas.v&&f.brake/(prev.brake-f.brake)*dt<=lead.transport){skip('gas');continue}
          if(lead.transport>0&&f.gas>=3&&projected>=10){skip('gas');continue}
          if(f.gas>=9.5||f.gas>=9&&prev.gas>=9){skip('gas');continue}
          if(arcTriggered&&inside-age-fullLead<length('quick')+.05){
            key='quick';
            this.sent.add(f.lap+':'+z.n+':full');
          }else if(g.version==='learned1'&&room<length('quick')+.05&&f.gas<10&&
             f.brake>=10&&f.brake<60&&f.t-this.driver?.hardAt<1.1&&prev.brake>=f.brake-2&&this.driver.surface==='dry'){
            key='quick';
            this.sent.add(f.lap+':'+z.n+':full');
          }else if(room<length('quick')+.05){skip('short');continue}
          // Leave room for full throttle when the gas call itself would
          // consume the relay margin on a short acceleration.
          const reserve=slowRelay&&full.t-gas.t<1?Math.min(.35,lead.transport):0;
          if(room<length(key)+pedalGap+reserve)key='quick';
        }
        // Suppress a redundant call if the pedal will already be down at playback.
        if(m===full&&relay&&rising&&f.gas>=10&&projected>=95&&f.brake<2&&prev.brake<2&&
           (predict||recovered||f.gas>=15&&f.gas<25&&prev.gas>=5)){skip('gas');continue}
        if(m===full&&relay&&rising&&f.gas>=25&&f.gas<40&&full.t-gas.t>1.5&&
           projected+(f.gas-prev.gas)*.15/Math.max(.016,dt)>=95){skip('gas');continue}
        if(m===full&&(f.gas>=95||g.version==='learned1'&&f.gas>=25&&projected>=95||predict&&f.gas>=50&&f.gas>prev.gas&&
           (f.gas>=85||f.gas+(f.gas-prev.gas)*Math.min(.15,age+Math.max(0,wait))/Math.max(.016,f.mono-prev.mono)>=95))){
          skip('gas');continue
        }
        // A late exit and an advanced next brake may share one frame.
        // Reserve the next brake before dispatching a lower-priority pedal.
        if(m!==br&&g.zones[z.n]){
          const next=g.zones[z.n],planned=this.driver?.plans[next.n];
          const marker=(planned?.lap===f.lap?planned:next).marks[0];
          const nextLead=brakeAdvance(marker,next.n);
          if(eta(marker.t)-nextLead<=Math.max(0,wait)+length(key)+.05){skip('short');continue}
        }
        // Independent reaction times can invert very closely spaced deadlines.
        if(m===full)this.sent.add(f.lap+':'+z.n+':'+gas.key);
        // Spend up to one scheduling window on relay transit instead of
        // queuing audio after we have evidence of an early exit.
        const earlyGas=m===gas&&f.gas<3&&f.brake<60&&prev.brake>=f.brake&&
          (easing||gasLead>baseGas+.15&&(f.gas>0||deficit>5));
        // A short throttle ramp after two fully released samples leaves
        // little time for another relay frame. Consume only the scheduled
        // wait (at most 90 ms), never move a marker through brake release.
        const coast=relay&&m===gas&&key==='quick'&&released&&t>=release.t&&
          f.brake<2&&prev.brake<2&&f.gas<3&&prev.gas<3&&deficit>=-2&&
          f.mono>prev.mono&&f.mono-prev.mono<=.12&&full.t-gas.t<.65;
        const earlyFull=m===full&&f.brake<2&&(opening&&boost>.15&&deficit>5||
          clearExit&&slowRelay&&f.gas>=5&&f.gas>=prev.gas&&prev.gas>0);
        // Once the pedal is opening on a clean exit, spend the remaining
        // scheduling window on transport. Keep the hard brake and slip guards.
        const movingExit=relay&&predict&&released&&t>=release.t&&f.brake<2&&prev.brake<2&&
          f.gas>=prev.gas&&f.speed<=g.path[this.index][5]+3&&f.mono>prev.mono&&f.mono-prev.mono<=.09;
        const urgent=movingExit&&prev.gas>=10&&m===full&&f.gas>=10&&f.speed<=full.v||
          m===full&&(sustained||squeezeExit||shortExit)||predict&&(earlyGas||coast||earlyFull||m===full&&rush||m===gas&&(earlyExit||glide));
        if(relay&&wait>0&&urgent&&(m!==full||free)){advance+=wait;wait=0}
        if(m===release)this.releaseEnd={lid:f.lid,at:f.mono+age+Math.max(0,wait)+length(key)};
        if(m===gas)this.gasEnd={lid:f.lid,at:f.mono+age+Math.max(0,wait)+length(key)};
        const anticipated=m===full&&building&&boost>Math.max(learned,extra,reaction);
        return {key,...(recording(key)!==key?{audio:recording(key)}:{}),id:tag,anticipated,lap:f.lap,zone:z.n,target:exit?.t??m.t,lead:advance,wait:Math.max(0,wait),priority:4};
      }
    }
    const cue=preview||warning||(!this.quiet&&feedback);
    if(feedback&&cue===feedback&&this.split?.n===feedback.zone)this.split=null;
    if(cue)this.sent.add(cue.id);
    return cue;
  }
}
if(typeof module!=='undefined')module.exports=TrackGuide;

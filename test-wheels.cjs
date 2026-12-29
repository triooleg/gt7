const vm=require('vm'),assert=require('assert'),fs=require('fs');
const el=()=>({dataset:{},style:{setProperty(){}},children:[],classList:{toggle(){}},appendChild(e){this.children.push(e);return e},set innerHTML(s){this.children=Array.from({length:4},()=>el())},setAttribute(k,v){this[k]=v},showModal(){this.open=true},close(){this.open=false},querySelector(){return el()},attachShadow(){return root}});
let ids={},root=el();root.querySelectorAll=()=>[...src.matchAll(/id="([\w-]+)"/g)].map(m=>ids[m[1]]=Object.assign(el(),{id:m[1]}));
const src=['race-model','race-context','finish-distance','race'].map(k=>fs.readFileSync('web/'+k+'.js','utf8')).join('\n');const ctx={window:{},document:{createElement:el,body:{append(){}}},performance,setTimeout,clearTimeout,setInterval(){}};vm.createContext(ctx);vm.runInContext(src,ctx);
const ui=ctx.createRaceUI(false);ui.host.hidden=false;let f={tyres:[82,85,79,81],speed:180,t:1,lid:'a',sid:'a'};let m={f,state:'running',age:0,source:'live'};
ui.frame({...m,f:{...f,lap:4,total:8}});assert.equal(ids.lapsToFinish.textContent,'5');
ui.frame({...m,f:{...f,lap:4},fraction:0,finishPlan:{seconds:480,pace:96}});assert.equal(ids.lapsToFinish.textContent,'≈5 · 8′');
ui.frame({...m,f:{...f,lap:4},finishPlan:{seconds:480}});assert.equal(ids.lapsToFinish.textContent,'8′');
ui.frame({...m,f:{...f,lap:4}});assert.equal(ids.lapsToFinish.textContent,'—');
ui.frame(m);let c=ids.wheelGrid.children.slice(-4);assert.deepEqual(c.map(e=>e.children[1].textContent),['82.0 °C','85.0 °C','79.0 °C','81.0 °C']);assert(c.every(e=>e.children[5].textContent==='✓ Прогрета'));assert.equal(c[0].children[2].textContent,'—');ids.wheels.onclick();assert(ids.detail.open);
f.wheelKmh=[175,180,185,181];ui.frame(m);assert.equal(c[2].children[3].textContent,'Δ +5 км/ч');assert.equal(c[0].children[3].textContent,'Δ -5 км/ч');ui.frame({state:'offline'});assert.equal(c[0].children[5].textContent,'— Нет данных');assert.equal(c[2].children[2].textContent,'—');ids.back.onclick();assert(!ids.detail.open);
assert.equal(ctx.trackTitle({name:'SUGO · Prius'}),'SUGO');assert.equal(ctx.trackTitle({trackName:'Spa'}),'Spa');console.log('wheel mapping, missing channels, deltas, loss of data, modal, track name PASS');
assert.deepEqual([69,70,95,96,null].map(t=>ctx.tyreHeat(t,70,95)[1]),['Холодная','Прогрета','Прогрета','Перегрев','Нет данных']);
f.tyres=[82,101,64,81];ui.frame(m);assert.deepEqual([0,1,2,3].map(i=>ids['w'+i].style.color),['#baff46','#ff655f','#59caff','#baff46']);
ids.low.value='60';ids.high.value='105';ids.limits.onsubmit({preventDefault(){}});assert([0,1,2,3].every(i=>ids['w'+i].style.color==='#baff46'));console.log('temperature thresholds and settings PASS')

ids.low.value='70';ids.high.value='95';ids.limits.onsubmit({preventDefault(){}});
f.tyres=[69.9,70,95,95.1];ui.frame(m);
assert.deepEqual([0,1,2,3].map(i=>ids['t'+i].fill),['#59caff','#baff46','#baff46','#ff655f']);
assert.equal(ids.w0.textContent,'69.9°');assert.equal(ids.w3.textContent,'95.1°');
ids.low.value='99';ids.high.value='95';ids.limits.onsubmit({preventDefault(){}});
assert.match(ids.notice.textContent,/границы/);
f.tyres=[null,70,95,95.1];ui.frame(m);assert.equal(ids.w0.style.color,'#87919c');assert.equal(ids.temp.textContent,'');
const coach={index:0,locked:true,lid:'a'};
const profile={version:'sugo107376',car:3659,name:'Track · Car',length:3551,duration:107,
 path:[[0,0,0,1,10,188]],zones:[{entry:5,v:103,n:1,side:'Правый',marks:[{key:'brake',t:3,s:60}]}]};
Object.assign(f,{lap:1,total:2,car:3659,speed:182,delta:-137,fuel:25,capacity:50});
m.plan={range:5.8,add:2.5};
const show=()=>ui.frame(m,coach,profile);
show();assert.equal(ids.range.textContent,'5,8 кр.');assert.equal(ids.distance.textContent,'≈ 50');
assert.equal(ids.distance.style.color,'#ffca66');assert.equal(ids.pace.textContent,'К эталону -6');
assert.equal(ids.delta.textContent,'−0.137');assert.equal(ids.entry.textContent,103);
m.litres=true;ui.cue('Тормози',0,4);show();
assert.equal(ids.range.textContent,'5,8 кр.');assert.equal(ids.cue.textContent,'Тормози');
assert.equal(ids.balance.textContent,'−2,5 л');
ui.clear();profile.path[0][3]=106;profile.path[0][4]=3541;show();
assert.equal(ids.distance.textContent,'≈ 70');f.total=1;show();assert.equal(ids.mark.textContent,'Запас');
f.car=1;show();assert.equal(ids.dir.d,'');assert.equal(ids.delta.textContent,'—');
f.car=3659;m.age=181;show();assert.equal(ids.dir.d,'');assert.equal(ids.km.textContent,182);
m.age=750;show();assert.equal(ids.km.textContent,'—');assert.equal(ids.w1.style.color,'#87919c');
m.age=0;f.finished=true;show();assert.equal(ids.dir.d,'');assert.equal(ids.cue.textContent,'Финиш');
console.log('threshold edges, confirmed fuel, station, lap wrap, stale, finish PASS');

f.finished=false;show();assert.match(ids.wearInfo.textContent,/нет данных/);
f.tyreWearPct=[0,20.5,null,101];show();
assert.deepEqual(c.map(e=>e.children[4].textContent),['Износ 0%','Износ 20.5%','Износ —','Износ —']);
m.age=181;show();assert(c.every(e=>e.children[4].hidden&&e.children[4].textContent===''));
m.age=0;delete f.tyreWearPct;m.raceContext={position:1,fieldSize:10,gapAheadMs:100,source:'unverified'};
show();assert(!ids.battle);assert(!ids.wearInfo.textContent.includes('%'));
console.log('wear requires valid direct data, unverified battle hidden PASS');

const fuel=(...expected)=>{show();assert.deepEqual(['fuel','range','balance'].map(k=>ids[k].textContent),expected)};
Object.assign(f,{fuel:24.8,capacity:50,total:8,mono:140});
m.plan={range:3.2,balance:-6.4,balance_pct:-12.8,add:3,stamp:125,pit_lap:5,fill:29.5,target:31,status:'pit'};
fuel('24,8 л','3,2 кр.','−6,4 л');
ids.fuelPanel.onclick();assert(ids.fuelDetail.open);
assert.doesNotMatch(ids.fuelPlan.textContent,/Проверить шины/);
m.plan.tyreCheck=true;show();assert.match(ids.fuelPlan.textContent,/Проверить шины при заправке/);
f.total=f.lap;show();assert.doesNotMatch(ids.fuelPlan.textContent,/Проверить шины/);
f.total=8;show();
assert.match(ids.fuelPlan.textContent,/круга 5\n.*\nДолить · 29,5 л\nПосле заправки · 31,0 л/);
m.litres=false;fuel('49,6%','3,2 кр.','−12,8%');
assert.match(ids.fuelPlan.textContent,/Долить · 59,0%\nПосле заправки · 62,0%/);
m.plan.balance_pct=8;fuel('49,6%','3,2 кр.','+8,0%');
m.litres=true;m.plan.balance=2;fuel('24,8 л','3,2 кр.','+2,0 л');
m.plan.balance=0;f.fuel=0;m.plan.range=0;fuel('0,0 л','0,0 кр.','0,0 л');
f.total=0;fuel('0,0 л','0,0 кр.','—');assert.match(ids.fuelInfo.textContent,/финиш/i);
f.total=8;m.plan.balance=null;fuel('0,0 л','0,0 кр.','—');
f.seq=123;
for(const binding of [{sid:'prev'},{lap:2},{seq:124}]) {
 m.plan={range:7,balance:9,...binding};fuel('0,0 л','—','—');
}
delete m.plan;fuel('0,0 л','—','—');
m.age=750;fuel('—','—','—');assert.match(ids.fuelInfo.textContent,/устарел/i);
m.age=0;ids.fuelBack.onclick();assert(!ids.fuelDetail.open);
ids.quickCoach.ariaPressed='true';m.trackName='Трасса не определена';show();
assert.equal(ids.name.textContent,'Тренер · ищу трассу');
m.trackName='Спа';show();assert.equal(ids.name.textContent,'Тренер · Спа');
delete m.trackName;coach.locked=false;show();assert.equal(ids.name.textContent,'Тренер · ищу трассу');
console.log('independent fuel, range, signed finish, details, stale and coach title PASS');

// Real heat module + wheel panel, with independent front and rear profiles.
vm.runInContext(fs.readFileSync('web/heat.js','utf8'),ctx);
const panel=ctx.createRaceUI(false);panel.host.hidden=false;
const wheel=ids.wheelGrid.children.slice(-4);
const snapshot={state:'running',source:'live',stint:{sid:'s',front:'RM',rear:'RH',setId:0},
 f:{speed:100,lap:1,seq:0,mono:0,sid:'s',tyres:[98,99,78,76],wheelKmh:[108,90,100,100]},
 grip:{slip:[8,-10,0,null],flags:['spin','lock','normal','unknown'],slipReason:'straight',
    observations:3,trend:'stable',recheck:2,brake_pct:2}};
function feed(){panel.frame(snapshot);snapshot.f.seq++;snapshot.f.mono+=.25}
const putLimits=(axis,lo,hi)=>{
 ids.axis.value=axis;ids.axis.onchange();ids.low.value=lo;ids.high.value=hi;
 ids.limits.onsubmit({preventDefault(){}});
};
const warnings=[];panel.onHeat=(indices)=>warnings.push([...indices]);
assert(!ids.heatVoice.checked);ids.heatVoice.checked=true;ids.heatVoice.onchange();
feed();
assert.equal(wheel[0].children[5].textContent,'— Нет профиля');
assert.match(wheel[0].children[7].textContent,/\+8%/);
assert.match(wheel[1].children[7].textContent,/−10%/);
assert.match(wheel[2].children[7].textContent,/ 0%/);
assert.match(wheel[3].children[7].textContent,/—/);
assert.match(ids.axles.textContent,/перед −1° · зад \+2°/);
assert.match(ids.gripInfo.textContent,/сопоставимых кругов 3/);
putLimits('front',70,95);putLimits('rear',60,80);
for(let i=0;i<40;i++)feed();
snapshot.f.tyres[0]=100;feed();
assert.deepEqual(warnings,[[0,1]]);assert(panel.heatValid([0,1]));
assert.match(wheel[0].children[6].textContent,/\+2°/);
assert.match(wheel[0].children[5].textContent,/Перегрев · 10 с/);
ids.heatVoice.checked=false;assert(!panel.heatValid([0,1]));
snapshot.grip.slipReason='turn';feed();assert.equal(wheel[1].children[8].textContent,'');
snapshot.grip.slipReason='straight';snapshot.f.speed=30;feed();assert.match(wheel[0].children[7].textContent,/—/);
snapshot.f.speed=100;snapshot.grip.sid='old';feed();assert.match(wheel[0].children[7].textContent,/—/);
snapshot.stint.front='RS';snapshot.stint.setId++;feed();
assert.equal(wheel[0].children[5].textContent,'— Нет профиля');
assert.equal(wheel[3].children[5].textContent,'✓ Прогрета');
assert.match(wheel[0].children[6].textContent,/—/);
snapshot.f.tyres[1]=null;feed();
assert.equal(wheel[1].children[5].textContent,'— Нет данных');
assert.match(ids.axles.textContent,/перед — · зад \+2°/);
console.log('heat profiles, service, valid alerts, signed slip and missing channels PASS');
snapshot.grip.sid='s';
const condition=snapshot.stint.condition={front:93.6,rear:87.8,confidence:'high',laps:4,
 zones:6,remaining:0,replace:true,paceLossMs:450};
feed();
assert.equal(ids.gripStrip42.textContent,'Сцепл. ≈ 94% / 88%');
assert.equal(ids.gripFront42.textContent,'94%');
assert.equal(ids.gripRear42.textContent,'88%');
assert.match(ids.gripStats42.textContent,/Высокая достоверность[\s\S]+0.450 с[\s\S]+≈ 0 кр\./);
assert.equal(ids.gripAction42.textContent,'Планируйте замену шин');
snapshot.f.total=1;snapshot.grip.replace=true;feed();
assert(ids.gripAction42.hidden);assert.doesNotMatch(ids.gripInfo.textContent,/замену/);
snapshot.f.total=5;snapshot.grip.replace=false;feed();
assert.match(ids.wearInfo.textContent,/нет данных/);
condition.confidence='medium';condition.rear=110;feed();
assert.equal(ids.gripRear42.textContent,'—');
assert.doesNotMatch(ids.gripStats42.textContent,/≈/);
assert(ids.gripAction42.hidden);
condition.confidence='high';condition.rear=88;
for(const extra of [{source:'demo'},{age:181},{pitStop:{active:true}},
 {stint:{...snapshot.stint,sid:'old'}},{stint:{...snapshot.stint,confirm:true}}]){
 panel.frame({...snapshot,...extra});
 assert.equal(ids.gripFront42.textContent,'—');
 assert(ids.gripStrip42.hidden&&ids.gripAction42.hidden);
 assert.doesNotMatch(ids.gripStats42.textContent,/0.450/);
}
feed();assert(!ids.gripStrip42.hidden);
console.log('Axle grip estimates, confidence, no direct wear and stale guards PASS');

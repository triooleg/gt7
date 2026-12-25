const vm=require('vm'),assert=require('assert'),fs=require('fs');
const el=()=>({dataset:{},style:{setProperty(){}},children:[],classList:{toggle(){}},appendChild(e){this.children.push(e);return e},set innerHTML(s){this.children=Array.from({length:4},()=>el())},setAttribute(k,v){this[k]=v},showModal(){this.open=true},close(){this.open=false},querySelector(){return el()},attachShadow(){return root}});
let ids={},root=el();root.querySelectorAll=()=>[...src.matchAll(/id="([\w-]+)"/g)].map(m=>ids[m[1]]=Object.assign(el(),{id:m[1]}));
const src=fs.readFileSync('web/race.js','utf8');const ctx={document:{createElement:el,body:{append(){}}},performance,setTimeout,clearTimeout,setInterval(){}};vm.createContext(ctx);vm.runInContext(src,ctx);
const ui=ctx.createRaceUI(false);ui.host.hidden=false;let f={tyres:[82,85,79,81],speed:180,t:1,lid:'a',sid:'a'};let m={f,state:'running',age:0,source:'live'};
ui.frame(m);let c=ids.wheelGrid.children.slice(-4);assert.deepEqual(c.map(e=>e.children[1].textContent),['82.0° Прогрета','85.0° Прогрета','79.0° Прогрета','81.0° Прогрета']);assert.equal(c[0].children[2].textContent,'—');ids.wheels.onclick();assert(ids.detail.open);
f.wheelKmh=[175,180,185,181];ui.frame(m);assert.equal(c[2].children[3].textContent,'Δ +5 км/ч');assert.equal(c[0].children[3].textContent,'Δ -5 км/ч');ui.frame({state:'offline'});assert.equal(c[0].children[1].textContent,'Нет данных');assert.equal(c[2].children[2].textContent,'—');ids.back.onclick();assert(!ids.detail.open);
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
show();assert.equal(ids.range.textContent,'5.8 кр.');assert.equal(ids.distance.textContent,'≈ 50');
assert.equal(ids.distance.style.color,'#ffca66');assert.equal(ids.pace.textContent,'К эталону -6');
assert.equal(ids.delta.textContent,'−0.137');assert.equal(ids.entry.textContent,103);
m.litres=true;ui.cue('Тормози',0,4);show();
assert.equal(ids.range.textContent,'−3 л');assert.equal(ids.cue.textContent,'Тормози');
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

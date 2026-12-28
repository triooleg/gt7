const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const controls={},elements={},prefs=new Map();
const element=()=>({style:{},dataset:{},firstElementChild:{},scrollIntoView(){},
  querySelector(id){return controls[id.slice('#corner'.length)]??=element()}});
const card={style:{},appendChild(button){elements.open=button}};
const doc={getElementById:()=>({prepend(root){elements.root=root}}),createElement:element,dispatchEvent(){}};
const ctx={document:doc,Event,window:{},localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)}};
vm.runInNewContext(fs.readFileSync('web/corner-view.js','utf8'),ctx);
const hud={zone:'Зона 1',mark:'До торможения',distance:'≈ 80',unit:'м',target:'Вход',entry:'117',units:'км/ч',delta:'+0,524'};
const view=ctx.window.CornerView.create({q:k=>({closest:()=>card,textContent:hud[k]})},()=>{elements.opened=true});
const trainer={lid:'b',locked:true,g:{zones:[{n:1,marks:[{}]},{n:2,marks:[{}]}]}};
const f={sid:'s',lid:'b'};
view.update(f,trainer,'Трасса');
assert.match(controls.Track.textContent,/Тренер · Трасса/);
assert.match(controls.Live.textContent,/Зона 1.*торможения.*80 м.*117 км.*0,524/);
const rows=[
 {n:1,loss_ms:-110,actual:{entry_kmh:135},ref:{entry_kmh:130},source:'<img onerror=bad>'},
 {n:null,kind:'straight',loss_ms:0},
 {n:2,loss_ms:324,advice:'Начни разгон чуть раньше',actual:{exit_kmh:110},ref:{exit_kmh:120}},
 {n:3,kind:'fast',loss_ms:30},
 {n:4,reason:'pit',loss_ms:10000,advice:'Не показывать'}
];
view.show({actual_ms:91244,total_ms:91000,loss_ms:244,rows,config:'A'});
assert.match(controls.Totals.textContent,/1:31,244.*\n.*1:31,000.*\n.*\+0,244 с.*\n.*\+0,354 с \(оценка по участкам\)/);
assert(!elements.open.hidden);elements.open.onclick();assert(elements.opened);
const sorted=controls.Rows.innerHTML;
assert(sorted.indexOf('+0,324 с')<sorted.indexOf('−0,110 с'));
assert.match(sorted,/Выход −10,0 км\/ч.*Начни разгон/);
assert.match(sorted,/Пит-стоп/);assert.doesNotMatch(sorted,/Не показывать|<img/);
assert.equal((sorted.match(/data-row=/g)||[]).length,2);
assert.equal(rows[0].n,1);
controls.Sort.value='track';controls.Sort.onchange();
assert(controls.Rows.innerHTML.indexOf('−0,110 с')<controls.Rows.innerHTML.indexOf('+0,324 с'));
const choose=row=>controls.Rows.onclick({target:{dataset:{row}}});
choose(1);assert.equal(view.focus(),null);
choose(2);assert.equal(view.focus(),2);
view.update(null,trainer,'');assert.equal(controls.Live.textContent,'Нет привязки');
controls.Reset.onclick();assert.equal(view.focus(),null);
choose(0);view.show({rows,config:'B'});assert.equal(view.focus(),null);
choose(0);view.update({...f,sid:'new'},trainer,'');
assert.equal(view.focus(),null);assert.equal(controls.Rows.innerHTML,'');
view.show({reason:'gap',rows:[]});assert.equal(controls.Totals.textContent,'Пропуск данных');
assert.equal(view.input(),'unknown');
assert.match(elements.root.innerHTML,/id="cornerSteering" disabled/);
assert.match(elements.root.innerHTML,/Угол колёс.*не подтверждены/);
for(const input of ['stick','gyro','wheel']){
  controls.Input.value=input;controls.Input.onchange();
  assert.equal(view.input(),input);
  assert.equal(prefs.get('hc80.corners.v1.input'),input);
}
const pad={trace:[[500,0,80],[512,20,20],[530,80,0]],release_ms:180,rise_ms:200,lifts:0,
  brake_m:500,gas_m:512,delay_ms:-15,overlap_ms:15,release_rate:-333.33,rise_rate:300};
const zone={n:2,start_m:500,end_m:530,loss_ms:324,confirmations:2,pad_diff:{rise_ms:-45},
  actual:{pad,exit_kmh:105},ref:{pad:{...pad,rise_ms:245,release_ms:null},exit_kmh:110}};
view.show({input:'wheel',rows:[zone]});
const html=controls.Rows.innerHTML;
assert.equal((html.match(/class="padPlot"/g)||[]).length,2);
assert.match(html,/Скорость выхода ниже на 5,0 км\/ч/);
assert.match(html,/Подтверждений подряд · 2/);
assert.match(html,/Тормоз 80 → 20%, мс<\/th><td>180<\/td><td>—<\/td><td>—/);
assert.match(html,/Газ 20 → 80%, мс<\/th><td>200<\/td><td>245<\/td><td>−45/);
assert.match(html,/Повторные сбросы<\/th><td>0<\/td>/);
assert.match(html,/stroke-dasharray/);
assert.doesNotMatch(html,/NaN|undefined|недостаточная поворачиваемость/);
controls.Input.value='stick';controls.Input.onchange();assert.equal(controls.Rows.innerHTML,'');
view.show({input:'wheel',rows:[zone]});assert.equal(controls.Rows.innerHTML,'');
view.show({input:'stick',rows:[{...zone,actual:{pad:{trace:[[500,0,10],null,[530,100,0]]}},ref:null}]});
assert.match(controls.Rows.innerHTML,/Нет непрерывных данных/);
console.log('Pedal comparison, profile isolation, graph gaps and unavailable steering PASS');
view.show({rows});choose(0);
controls.Enabled.checked=false;controls.Enabled.onchange();
assert(!view.enabled());assert.equal(view.focus(),null);assert(elements.open.hidden);
const restored=ctx.window.CornerView.create();
assert.equal(restored.enabled(),false);
assert.equal(restored.input(),'stick');
console.log('Corner report, HUD, focus, exclusion, ordering, settings and session reset PASS');

controls.Enabled.checked=true;controls.Enabled.onchange();
controls.Practice.checked=true;controls.Practice.onchange();
restored.update(f,trainer,'Трасса');
const goal={n:1,lid:'one',median_ms:300,spread_ms:10,before_ms:5300,pair_ms:10400,
  gear:3,speed:110,source:'base',code:'brake_earlier',advice:'Начни тормозить чуть раньше.'};
const show=(lid,a=5300,b=5100)=>restored.show({lid,sid:'s',reference:'r',surface:'dry',mode:'stable',config:'a',practice:goal,
  rows:[{kind:'corner',quality:1,n:1,source:'base',ms:a,pair_ms:a+b,pair_loss_ms:a+b-10400,
    delta:{brake_m:6,gas_m:-2,exit_kmh:-3}},{ms:b,quality:1,kind:'straight'}]});
show('one');
assert.match(controls.Rows.innerHTML,/Торможение позже на 6,0 м.*Газ раньше на 2,0 м.*Выход −3,0/);
assert.match(controls.Result.textContent,/0.*3/);
assert.equal(restored.practice({sid:'s'},'wet','stable','r')?.n,undefined);
assert.equal(restored.practice({sid:'s'},'dry','stable','r').n,1);
show('two',5000,5500);show('two',5000,5500);
assert.match(controls.Result.textContent,/1.*3/);
show('three',5000,5500);show('four',5000,5500);
assert.match(controls.Result.textContent,/Компенсировано|потерян/);
assert(!restored.practice({sid:'s'},'dry','stable','r'));
assert(!controls.Repeat.hidden);
controls.Repeat.onclick();
assert.match(controls.Result.textContent,/0.*3/);
restored.clear();assert(!restored.practice({sid:'s'},'dry','stable','r'));
console.log('Three attempts, duplicates, wet, linked exit and reset PASS');

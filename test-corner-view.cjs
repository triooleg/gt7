const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const controls={},elements={},prefs=new Map();
const element=()=>({style:{},dataset:{},firstElementChild:{},scrollIntoView(){},
  querySelector(id){return controls[id.slice('#corner'.length)]??=element()}});
const card={style:{},appendChild(button){elements.open=button}};
const doc={getElementById:()=>({prepend(){}}),createElement:element,dispatchEvent(){}};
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
view.show({rows});choose(0);
controls.Enabled.checked=false;controls.Enabled.onchange();
assert(!view.enabled());assert.equal(view.focus(),null);assert(elements.open.hidden);
assert.equal(ctx.window.CornerView.create().enabled(),false);
console.log('Corner report, HUD, focus, exclusion, ordering, settings and session reset PASS');

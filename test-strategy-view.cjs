const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ui={},storage=new Map(),fields={};
const element=()=>({
  querySelector(id){return ui[id]??=element()},
  querySelectorAll(){
    for(const [,attrs,key] of this.innerHTML.matchAll(/<(?:input|select) ([^>]*?name="([^"]+)"[^>]*)>/g)){
      fields[key]={name:key,type:attrs.match(/type="([^"]+)"/)?.[1]||'select',
        value:attrs.match(/value="([^"]+)"/)?.[1]||'',checked:attrs.includes(' checked')};
    }
    return Object.values(fields);
  },
  scrollIntoView(){},prepend(){},appendChild(){}
});
const ctx={window:{},document:{createElement:element,getElementById:element},
  localStorage:{getItem:key=>storage.get(key),setItem:(key,val)=>storage.set(key,val)}};
vm.runInNewContext(fs.readFileSync('web/strategy-view.js','utf8'),ctx);
const view=ctx.window.StrategyView.create({q:element},()=>{});
const el=k=>ui['#strategy'+k],apply=()=>el('Apply').onclick();
const fill=data=>{for(const [key,v] of Object.entries(data))fields[key].value=String(v)};
let changes=0;
view.onchange=()=>changes++;
assert.equal(view.config(),null);
el('Enabled').checked=true;el('Enabled').onchange();
fill({mode:'laps',laps:5,unit:'l',capacity:50,fuel:24.5,rate:5,rule:'line',service:'entry',front:'unknown',
  rear:'unknown',weather:'dry',event:'<Test>',car:'A',track:'B'});
apply();
assert.equal(view.config().pitEntry,.8);
assert.equal(view.config().fuel,24.5);
assert.equal(view.config().flow,null);
assert.equal(view.config().close,4);
assert.equal(view.config().refuel,true);
el('Save').onclick();assert.match(el('Templates').innerHTML,/&lt;Test&gt;/);
fill({mode:'time',duration:40,remaining:30,rule:'leader',unit:'%',fuel:90});
apply();assert.equal(view.config().duration,2400);assert.equal(view.config().remaining,1800);
assert.equal(view.config().capacity,100);assert(!('laps' in view.config()));
fields.min_stops.value='1';fields.refuel.checked=false;fields.service.value='refuel';apply();
assert.match(el('Notice').textContent,/разрешите дозаправку/);
fields.service.value='entry';fields.allowed_RH.checked=true;fields.required_IM.checked=true;apply();
assert.match(el('Notice').textContent,/разрешённых/);
el('Templates').value='0';el('Load').onclick();
assert.equal(view.config(),null);apply();assert.equal(view.config().laps,5);
const stop={lap:3,add:8,to:12,compound:'RH',loss:37};
const plan={scenario:'laps',laps:5,seconds:537,loss:37,stops:[stop],confidence:'estimate'};
const report={plans:[plan],unit:'l',target:4.7,save:.3,rate:5,samples:0,ranked:true,chosen:plan};
view.update({...report,plans:[plan,{...plan,scenario:'extra',laps:6},{...plan,seconds:538.5,stops:[{...stop,lap:4}]}]});
assert.match(el('Output').innerHTML,/План A · выбран.*План B.*Другой сценарий финиша.*План C.*Первый пит позже.*Разница с A · [++]1,5 с/);
assert.equal(el('Output').innerHTML.match(/Разница с A/g).length,1);
view.update(report);
const output=el('Output');
assert.match(output.innerHTML,/4,7 л.*0,3 л/);
assert.match(output.innerHTML,/Долить 8 л · до 12 л.*37 с/);
assert.equal(output.innerHTML,ui['.plans'].innerHTML);
output.onclick({target:{dataset:{plan:'0'}}});assert.equal(view.selected(),plan);
view.update({...report,plans:[{...plan,seconds:null,loss:null,stops:[{...stop,loss:null,compound:'unknown'}]}],unit:'%',
  ranked:false,window:[2,4],complete:false,chosen:null});
assert.match(output.innerHTML,/часть вариантов.*Без рейтинга.*2–4.*Долить 8%.*Потеря · —/);
assert.match(output.innerHTML,/сменить шины, состав не указан/);
assert.doesNotMatch(output.innerHTML,/undefined|NaN/);
view.update({...report,plans:[{...plan,costs:{model:'observed',base:500,drift:4,
  interval:[535,542],close:true,threshold:2,gain:12,saving:8}}]});
assert.match(output.innerHTML,/Поправка темпа.*4 с.*535–542 с.*Близкие планы/);
assert.match(output.innerHTML,/Порог.*2 с.*12 с/);
const spoken={...report,validity:'valid',revision:3,lap:2,sid:'live',plans:[plan,{...plan,seconds:540}]};
view.update(spoken);
assert(!view.selectPlan(2,spoken));
assert(!view.selectPlan(1,{...spoken,revision:2}));
assert(!view.selectPlan(1,{...spoken,sid:'old'}));
assert(view.selectPlan(1,spoken));
const selectedCount=changes;
assert(view.selectPlan(1,spoken));
assert.equal(changes,selectedCount);
assert.equal(view.selected(),spoken.plans[1]);
view.deactivate();assert.equal(view.config(),null);assert.equal(view.selected(),null);
assert.equal(output.innerHTML,'');assert(changes>=5);
console.log('Strategy input, templates, timing, validation, estimates, plan choice and reset PASS');

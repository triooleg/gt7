const assert=require('node:assert/strict');
const Q=require('./web/questions.js');
for(const [code,...texts] of [
 ['earlier','говори раньше','говори раніше','speak earlier'],
 ['later','говори позже','говори пізніше','call later'],
 ['quietLap','молчи один круг','мовчи одне коло','Quiet for one lap.'],
 ['planA','переключи на стратегию А','обери план А','select plan A'],
 ['planB','переключи на стратегию Б','перемкни на стратегію Б','switch to strategy B'],
 ['planC','выбери план С','перемкни на стратегію С','choose plan C'],
 [null,'не говори раньше','не вибери план А','switch to strategy D','please quiet for one lap and later',
  'молчи','план А','почему выбери план А','do not switch to strategy B']
])for(const text of texts)assert.equal(Q.controlCode(text),code,text);
assert.equal(Q.lapTime(107.4),'1:47.4');
assert.equal(Q.lapTime(65),'1:05.0');
const s=Q.sessionControls(),inputs=[{value:'0'},{value:'25'}];
assert(s.mute({f:{lap:2},fraction:.5}));
s.frame({f:{lap:3,t:.1},fraction:.99});assert(s.silent());
s.frame({f:{lap:3,t:1},fraction:.1});assert(s.silent());
s.frame({f:{lap:3,t:60},fraction:.51});assert(!s.silent());
s.mute({f:{lap:4}});s.frame({f:{lap:5}});assert(!s.silent());
assert(s.trim('later',0,inputs));assert.equal(s.offset(),-.025);
assert(!s.trim('later',100,inputs));
for(let i=1;i<=3;i++)assert(s.trim('later',3000*i,inputs));
assert(!s.trim('later',12000,inputs));assert.equal(s.offset(),-.1);
s.reset();assert.equal(s.offset(),0);
assert(!s.trim('earlier',0,[{value:350}]));
assert(!s.trim('later',0,[{value:-200}]));
const {setupPortrait}=require('./test-portrait.cjs');
const {chromium,webkit}=require('playwright-core');
async function check(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await setupPortrait(page,true);
  await page.goto('http://localhost/');
  await page.waitForFunction(()=>typeof pilotQuestions!=='undefined');
  const result=await page.evaluate(()=>{
   const submit=text=>{$('question').value=text;$('askForm').requestSubmit()};
   const p=pilotQuestions,m={state:'running',source:'live',f:{sid:'s',lid:'l',lap:3,car:2,last:107400}};
   $('queries').click();
   p.frame(m,0);submit('Последний круг');
   const last=$('answer').textContent;
   window.PaceRadio={stats:()=>({pace:103})};
   m.f.gridPosition=7;m.fuelMetrics={range:{value:3.4}};
   p.frame(m,0);submit('Дай полную сводку');
   const summary=$('answer').textContent;
   submit('Мовчи одне коло');const silent=p.quietLap();
   submit('Верни подсказки');const resumed=!p.quietLap();
   const codes=[];
   window.discordRemote.active=()=>true;
   window.sendRadioIntent=k=>{codes.push(k);return true};
   submit('Говори раньше');submit('Speak later');
   window.discordRemote.active=()=>false;
   window.relaySink=true;
   p.reset();p.frame(m,0);p.remote('quietLap',m,181);const stale=p.quietLap();
   p.remote('quietLap',m,0);const relay=p.quietLap();
   p.frame({...m,f:{...m.f,sid:'new'}},0);
   return {last,summary,silent,resumed,codes,stale,relay,reset:!p.quietLap()};
  });
  assert.match(result.last,/1:47[.,]4/);
  assert.match(result.summary,/7.*1:43[.,]0.*3[.,]4/);
  assert(result.silent&&result.resumed&&!result.stale&&result.relay&&result.reset);
  assert.deepEqual(result.codes,['earlier','later']);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'session controls, quiet lap, relay and display OK');
 }finally{await browser.close()}
}
(async()=>{for(const engine of [chromium,webkit])await check(engine)})().catch(e=>{console.error(e);process.exitCode=1});

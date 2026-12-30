'use strict';
const assert=require('node:assert/strict');
const Commands=require('./web/voice-commands.js');
const Q=require('./web/questions.js');
const {setupPortrait}=require('./test-portrait.cjs');
const {chromium,webkit}=require('playwright-core');

for(const [k,...examples] of [
 ['coachOn','Включи тренера','Увімкни тренера','Enable coach'],
 ['spotterOff','Выключи споттера','Вимкни споттера','Turn off the spotter'],
 ['engineerOn','Включи инженера','Увімкни інженера','Engineer on'],
 ['pedals','Только тормоз и газ','Тільки гальмо і газ','Pedals only'],
 ['restore','Верни все подсказки','Поверни всі підказки','Restore all calls'],
 ['quieter','Говори тише','Говори тихіше','Quieter'],
 ['speed','Режим скорости','Режим швидкості','Speed mode'],
 ['recordOn','Начни запись','Почни запис','Start recording'],
 ['recordOff','Останови запись','Зупини запис','Stop recording'],
 ['enough','Хватит бензина до финиша?','Чи вистачить пального до фінішу?','Enough fuel to finish?'],
 ['compare','Сравни последний круг','Порівняй останнє коло','Compare laps'],
 ['pace','Как мой темп','Який мій темп?','How is my pace?'],
 ['entry4','Скорость входа в поворот четыре','Швидкість входу у четвертий поворот','Entry speed in turn four'],
 ['gap7','Разница в седьмом повороте','Різниця в сьомому повороті','Gap in turn seven'],
 ['train4','Тренируй четвертый поворот','Тренуй поворот чотири','Practice turn four'],
 ['helpHere','Помоги мне там','Допоможи мені там','Help me there'],
 ['train21','Тренируй поворот двадцать один','Тренуй поворот двадцять один','Practice turn twenty one']
])for(const q of examples)assert.equal(Commands.classify(q),k,q);
for(const q of ['Не выключай тренера','Включи тренера и радио','запись','dont stop recording','не вимкни тренера',
 'Тренируй поворот 123','delete recordings','начни запись пин','start recording and stop','a'.repeat(2048)])
 assert.equal(Commands.classify(q),null,q);
const d=Commands.create(),m={lossZone:4,f:{sid:'s',car:3,lap:3,lid:'l3',last:104500,best:104100}};
const c={ready:true,input:'wheel',surface:'dry',reference:'ref',mode:'speed',distance:{balance:-.5}};
function report(lap,ms,quality=.9){
 m.f.lap=lap;m.f.lid='l'+lap;
 const r={...c,sid:'s',car:3,config:'A',lid:'l'+(lap-1),quality,
  rows:[{kind:'corner',n:4,ms,ref_ms:9000,quality,source:'ref',ref:{entry_kmh:96},
   delta:{gas_m:7},confirmations:3}]};
 return d.review(r,{...m.f,mode:c.mode});
}
report(3,9500);
assert.equal(d.resolve(Q.parse('Де втрачаю час?'),m,0,c),'loss');
assert.equal(d.resolve('whyLoss',m,3000,c),'reason4');
assert.deepEqual(d.answer('reason4',m,c),['gasLater',7]);
assert.deepEqual(d.answer('entry4',m,c),['entry',96]);
assert.deepEqual(d.answer('enough',m,c),['needFuel']);
assert.deepEqual(d.answer('compare',m,c),['lapSlower',.4]);
assert.equal(d.resolve('helpHere',m,4000,c),'train4');
assert.equal(d.resolve('repeat',m,5000,c),'train4');
assert.equal(d.resolve('whyLoss',m,30000,c),null);
assert.equal(d.resolve('helpHere',{f:{...m.f,car:7}},6000,c),null);
assert.deepEqual(d.answer('reason4',m,{...c,surface:'wet'}),['missing']);
report(4,9000);report(4,9000);report(5,8800,.3);report(6,9300);
assert.deepEqual(d.answer('result',m,c),['taskLeft',1]);
assert.equal(report(7,9200),true);
assert.deepEqual(d.answer('result',m,c),['taskFaster',.3]);
d.reset();
assert.deepEqual(d.answer('result',m,c),['missing']);

async function panel(engine){
 const browser=await engine.launch(),errors=[];
 try{
  const page=await browser.newPage();
  page.on('pageerror',err=>errors.push(err.message));
  await setupPortrait(page,true);
  await page.goto('http://localhost/');
  await page.waitForFunction(()=>typeof pilotQuestions!=='undefined');
  const v=await page.evaluate(()=>{
   const submit=text=>{$('question').value=text;$('askForm').requestSubmit()};
   const pilot=pilotQuestions;
   const f={sid:'s',lid:'l',lap:3,car:2,last:100000,best:99000};
   const m={state:'running',source:'live',f};
   $('queries').click();
   // Local controls are available before live data arrives.
   $('volume').value='0.8';submit('Тихіше');
   const before=$('volume').value;
   submit('Вимкни споттера');
   const spotter=rolePrefs.spotterRole;
   submit('Увімкни споттера');
   const after=rolePrefs.spotterRole;
   submit('режим стабильности');
   const stable=!$('coachProgress').checked;
   pilot.frame(m,0);
   submit('Порівняй кола');
   const comparison=$('answer').textContent;
   pilot.frame(m,200);submit('how is my pace');
   const stale=$('answer').textContent;
   const sent=[];
   window.discordRemote.active=()=>true;
   window.sendRadioIntent=k=>{sent.push(k);return true};
   pilot.frame(m,10);
   submit('Сколько топлива?');submit('Сколько топлива?');submit('Louder');
   window.discordRemote.active=()=>false;
   window.relaySink=true;
   $('queries').click();
   pilot.frame(m,0);pilot.remote('quieter',m,0);
   pilot.remote('louder',m,250);
   return {before,spotter,after,stable,comparison,stale,sent,volume:$('volume').value};
  });
  assert.equal(v.before,'0.7');
  assert.equal(v.spotter,'off');assert.equal(v.after,'on');assert(v.stable);
  assert.match(v.comparison,/1/);assert.doesNotMatch(v.stale,/1/);
  assert.deepEqual(v.sent,['fuel','louder']);
  assert.equal(v.volume,'0.6');
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'voice controls, stale data, relay, three-pass exercise OK');
 }finally{await browser.close()}
}
(async()=>{for(const e of [chromium,webkit])await panel(e)})().catch(err=>{console.error(err);process.exitCode=1});

'use strict';
const assert=require('node:assert/strict'),Q=require('./web/questions.js');
const samples={
 fuel:['остаток топлива','залишок пального'],range:['на сколько кругов хватит','на скільки кіл вистачить'],
 finish:['сколько осталось кругов','скільки кіл залишилось'],
 target:['цель экономии','ціль економії'],pit:['пит окно','піт вікно'],add:['долить ещё','долити ще'],
 to:['заправить до','заправити до'],why:['почему план б','чому план б'],position:['моя позиция','моя позиція'],
 last:['предыдущий круг','попереднє коло'],best:['лучший круг','найкраще коло'],delta:['дельта','різниця з еталоном'],
 heat:['температура шин','температура гуми'],loss:['главная потеря','головна втрата']
};
let count=0;
for(const [intent,pair] of Object.entries(samples))pair.forEach((q,i)=>{
 for(const prefix of (i?['','Підкажи','Назви','Інженере,','Можна дізнатись']:['','Подскажи','Назови','Инженер,','Можно узнать'])){
  assert.equal(Q.parse(prefix+' '+q+'?'),intent);count++;
 }
});
for(const phrase of ['выключи звук','зміни план','купить шины','поставь музыку','какая погода','привет','новини','час доби','позвони','тормози'])
 for(const suffix of ['',' сейчас',' будь ласка'])assert.equal(Q.parse(phrase+suffix),null);
const m={f:{sid:'s',lap:2,fuel:12,capacity:100},strategy:{sid:'s',lap:2,validity:'valid',unit:'l',chosen:{stops:[{to:35,add:23,lap:4}]}}};
assert.deepEqual(Q.answer('to',m),['toL',35]);
assert.deepEqual(Q.answer('add',m),['addL',23]);
m.strategy.sid='other';
assert.equal(Q.answer('to',m)[0],'missing');
assert.equal(Q.answer('best',m)[0],'clean');
assert.equal(Q.answer('range',m)[0],'clean');
assert.equal(Q.answer('fuel',{f:{}})[0],'missing');
assert.equal(Q.parse('Сколько осталось?'),'clarify');
assert.equal(Q.parse('Скільки залишилося?'),'clarify');
console.log(count,'text questions, 30 unrelated, session and quantities OK');

const independent=[
 ['fuel','Сколько бензина?','Що в баку?'],['range','Хватит до финиша?','На скільки вистачить пального?'],
 ['target','Лимит на круг','Яка ціль?'],['pit','Когда в боксы','Коли зупинка'],
 ['add','Сколько добавить','Скільки додати'],['to','До скольки залить','До якого рівня заправити'],
 ['why','Зачем такая стратегия','Чому ця стратегія'],['position','На каком месте','На якому місці'],
 ['last','Скажи прошлый круг','Яке останнє коло'],['best','Мой рекорд','Рекорд траси'],
 ['delta','Сколько отставание','Яке відставання'],['heat','Сколько градусов на резине','Скільки градусів'],
 ['loss','Где проигрываю','Де програю']
];
for(const [k,ru,uk] of independent)for(const phrase of [ru,uk])assert.equal(Q.parse(phrase),k,phrase);
const ask=Q.dialogue();
ask('сколько осталось','a',0);
assert.equal(ask('кругов','a',7999),'finish');
ask('сколько осталось','a',9000);
assert.equal(ask('кругов','a',17001),null);
ask('сколько осталось','a',18000);
assert.equal(ask('кругов','b',18001),null);
for(const q of ['сколько кругов осталось','Скільки залишилось кіл?','скільки ще кіл','сколько до финиша','How many laps to go?','Laps remaining'])assert.equal(Q.parse(q),'finish',q);
for(const q of ['Сколько кругов осталось на баке?','Скільки кіл пального?','How many laps of fuel left?','How many laps can I drive?','Enough fuel to finish?'])assert.equal(Q.parse(q),'range',q);
global.FinishDistance={read:m=>m.remaining};
assert.deepEqual(Q.answer('finish',{remaining:{left:5}}),['finish',5]);
assert.deepEqual(Q.answer('finish',{remaining:{timed:true,minutes:8,left:5}}),['estimate',5]);
assert.deepEqual(Q.answer('finish',{remaining:{timed:true,minutes:8,left:null}}),['timeleft',8]);
assert.deepEqual(Q.answer('finish',{fuelMetrics:{range:{value:6}}}),['missing']);
delete global.FinishDistance;

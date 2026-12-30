'use strict';
const assert=require('node:assert/strict');
const V=require('./web/voice-commands.js');
for(const [intent,...examples] of [
 ['delta','Сколько я выиграл на этом круге?','Скільки я виграв на цьому колі?','How much did I gain this lap?'],
 ['loss','Где я могу улучшиться?','Де я можу покращитися?','Where can I improve?'],
 ['potential','На сколько могу улучшить круг?','На скільки можу покращити коло?','How much faster can I go?'],
 ['ideal','Какой мой теоретический лучший круг?','Яке моє теоретичне найкраще коло?','What is my ideal lap?'],
 ['nextBrake','Когда тормозить в следующем повороте?','Коли гальмувати в наступному повороті?','When should I brake for the next corner?'],
 ['nextGear','Какая передача в следующем повороте?','Яка передача в наступному повороті?','Which gear for the next turn?'],
 ['nextGas','Когда открывать газ?','Коли відкривати газ?','When do I get on the throttle?'],
 ['nextTurn','Как пройти следующий поворот?','Як пройти наступний поворот?','How do I take the next turn?'],
 ['wear','Насколько изношены шины?','Який знос гуми?','How worn are the tires?'],
 ['tyreLife','На сколько кругов хватит шин?','На скільки кіл вистачить шин?','How many laps will the tyres last?'],
 ['paceWhy','Почему падает темп?','Чому падає темп?','Why am I slowing down?'],
 ['strategy','Какую стратегию рекомендуешь?','Яку стратегію порадиш?','What strategy do you recommend?'],
 ['summary','Дай полную сводку','Дай повне зведення','Full summary']
])for(const q of examples)assert.equal(V.classify(q),intent,q);
const d=V.create(),f={sid:1,lid:8,lap:5,car:4,gridPosition:3},m={f,lossZone:1};
const guide={car:4,path:[[0,0,0,0,0],[0,0,0,10,200]],zones:[
 {n:1,v:87,entry:5,marks:[{key:'brake',t:3,s:60},{key:'gas',t:6,s:120}]}]};
const trainer={sid:1,lid:8,locked:true,g:guide,index:0,driver:{ideal:{gain_ms:620,total_ms:105342,laps:3}}};
const c={guide,trainer,mode:'speed',surface:'dry',reference:4,stats:{pace:108,trend:'runslower'}};
d.review({quality:1,sid:1,car:4,mode:'speed',reference:4,surface:'dry',rows:[{n:1,kind:'corner',quality:1,
 ms:7200,ref_ms:6900,confirmations:3,delta:{gas_m:7},ref:{entry_gear:3}}]}, {...f,mode:'speed'});
function expect(key,...result){assert.deepEqual(d.answer(key,m,c),result,key)}
expect('ideal','ideal',105.3);
expect('potential','potential',.6);
expect('nextBrake','nextBrake',40);
expect('nextGear','nextGear',3);
expect('nextGas','nextGas',20);
expect('nextTurn','entry',87);
expect('paceWhy','gasLater',7);
trainer.before={time:3};
expect('nextTurn','missing');
trainer.lid=7;
expect('ideal','missing');
trainer.lid=8;
expect('summary','position',3);
m.strategy={sid:1,lap:5,validity:'valid',ranked:true,range:4.52,plans:[{stops:[{}]},{stops:[]}]};
expect('strategy','stops',1);
expect('summary','summary',3,108,4.5);
m.strategy.ranked=false;
expect('strategy','missing');
m.strategy.lap=4;
expect('summary','position',3);
f.tyres=[70,90,80,85];
expect('wear','missing');
f.tyreWearPct=[5,8,3,7];
expect('wear','wear',8);
delete f.tyreWearPct;
m.stint={sid:1,setId:10,condition:{sid:1,setId:10,lap:5,surface:'dry',laps:4,zones:3,
 confidence:'high',remaining:2.8,front:91,rear:94}};
expect('wear','grip',91);
expect('tyreLife','tyreLife',2);
m.stint.setId=11;
expect('tyreLife','missing');
expect('wear','missing');
console.log('39 multilingual questions, reference distances, timing, strategy and tyre safeguards OK');

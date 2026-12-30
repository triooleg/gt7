'use strict';
const assert=require('node:assert/strict');
const commands=require('./web/voice-commands.js');
const {gate}=require('./web/wake.js');
const cases=[
 ['nextBrake','Когда на тормоз?','Коли на гальма?','when should i break','when do i break','when to break'],
 ['nextGas','Когда открывать гас','Коли додати газу','When can I accelerate?'],
 ['summary','Дай сводку по гонке','Аз повне видання','Дай повне видання','For summary'],
 ['paceWhy','Почему падает тент','Чому впав темп','Why am I losing time?'],
 ['nextGear','Передача на входе','Передача на вході','Gear on entry'],
 ['fuel','Сколько горючего','Скільки пального','Fuel level']
];
for(const [key,...forms] of cases)for(const phrase of forms){
 const g=gate(()=>['coach']);
 assert.equal(g.listen(phrase,false,1),null);
 assert.equal(g.listen('coach',false,2),null);
 assert.equal(g.listen(phrase,true,3),null);
 const q=g.listen(phrase,false,4);
 assert.equal(commands.classify(q),key,phrase);
 assert(!commands.controls.has(key));
 assert.equal(g.listen(phrase,false,5),null);
}
for(const text of ['break','take a break','когда на работу','издание','повне видання книги',
 'why take a break','never when to break','включи тренера потом','увімкни запис сьогодні']){
 assert.equal(commands.classify(text),null,text);
}
console.log('Read-only RU/UK/EN race vocabulary, wake gate and negatives OK');

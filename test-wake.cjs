'use strict';
const assert=require('node:assert/strict');
const gate=require('./web/wake.js').gate;
const g=gate();
assert.equal(g.listen('сколько топлива',false,0),null);
assert.equal(g.listen('наш инженер',false,0),null);
assert.equal(g.listen('инженерный',false,0),null);
assert.equal(g.listen('Инженер!',true,10),null);
assert(g.armed(400));
assert.equal(g.listen('инженер сколько топлива',false,800),'сколько топлива');
assert(!g.armed(900));
assert.equal(g.listen('яка позиція',false,1000),null);
g.listen('інженере',false,1200);
assert.equal(g.listen('яка позиція',false,1800),'яка позиція');
assert.equal(g.listen('Інженер, скільки пального?',false,2400),'скільки пального');
g.listen('Инженер',false,3000);g.reset();
assert.equal(g.listen('остаток',false,3100),null);
g.listen('Инженер',false,4000);
assert.equal(g.listen('остаток',false,13000),null);
console.log('Wake gate RU/UK, combined, two-step, timeout, reset OK');
// A late result from a cancelled microphone request cannot open a new question.
const h=gate();
h.listen('инженер',true,0);
assert.equal(h.listen('Сколько топлива?',false,8010),null);
assert.equal(h.listen('Штурман, какой круг?',false,8020),null);
const {parse}=require('./web/questions.js');
for(const sentence of ['инженер сколько топлива','інженера оскільки пального']){
 assert.equal(parse(gate().listen(sentence,false,0)),'fuel');
}

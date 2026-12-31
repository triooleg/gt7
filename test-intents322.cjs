'use strict';
const assert=require('node:assert/strict');
const Q=require('./web/questions.js');
const V=require('./web/voice-commands.js');
let total=0;
for(const [key,rule] of Object.entries(Q.registry)){
 for(const language of ['ru','uk','en']){
  const aliases=rule.aliases[language];
  assert(new Set(aliases).size>=3);
  for(const text of aliases){
   assert.equal(Q.controlCode(text)||Q.exactQuestion(text)||V.classify(text)||Q.parse(text),key,text);
   assert.equal(Q.exactQuestion('not '+text),null);
   total++;
  }
 }
 assert.equal(Q.intent(key).priority,3);
 assert(Q.intent(key).ttlMs>0);
}
assert.equal(Q.intent('reason99').id,'reason');
assert.equal(Q.intent('reason100'),null);
assert.equal(Q.intent('previousLoss42'),null);
assert.equal(Q.intent('constructor'),null);
assert.deepEqual(Q.answer('gear',{f:{gear:'R'}}),['missing']);
assert.deepEqual(Q.answer('gear',{f:{gear:'5'}}),['gear',5]);
assert.deepEqual(Q.answer('sensors',{f:{tyres:[1,2,3,null]}}),['missing']);
assert.deepEqual(Q.answer('sensors',{f:{tyres:[0,2,3,4]}}),['temperaturesReady']);
console.log(total,'exact intents, negative and availability checks OK');

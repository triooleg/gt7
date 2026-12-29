const assert=require('node:assert/strict'),R=require('./web/race-tools.js');
const update=R.create(),f={lid:7,sid:'a',car:2,mono:0,t:41,best:90000},m={f};
const t={locked:true,g:{car:2,times:[[1,90000]]},sid:'a',fromStart:7};
function tick(ms=89700){f.mono+=.1;return update(m,t,ms,50)}
function run(ms){return Array.from({length:11},()=>tick(ms)).at(-1)}
let gap=run();
assert.equal(gap.key,'win3');assert.ok(gap.available);gap.mark();
assert.equal(tick().available,false);
assert.equal(tick(91000),null);
f.best=89000;assert.equal(run().best,false);
f.best=90000;f.lid=t.fromStart=8;assert.equal(tick(),null);
assert.equal(run(91200).key,'plus12');
f.pitActive=true;assert.equal(tick(),null);f.pitActive=false;
assert.equal(tick(),null);run();assert.equal(update(m,t,89700,181),null);
t.g.car=1;assert.equal(run(),null);
const p=(seconds,lap)=>({seconds,laps:10,scenario:'laps',stops:lap?[{lap}]:[]});
const r={complete:true,ranked:true,plans:[p(430,5),p(428),p(420,6)]};
assert.match(R.pit(r,'en'),/Pit on lap 6.*No stop.*8.0 s/);
r.plans[2].costs={interval:[410,429]};r.plans[1].costs={interval:[427,430]};
assert.match(R.pit(r,'uk'),/похибки/);
r.complete=false;assert.equal(R.pit(r),'');
r.complete=true;r.plans[1].laps=11;r.plans[0].scenario='extra';assert.equal(R.pit(r),'');
console.log('Rival, forecast continuity and pit alternatives OK');

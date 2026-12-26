const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const elements={},q=k=>elements[k]??={value:'',hidden:true,dataset:{},scrollIntoView(){},querySelectorAll(){return []},setAttribute(k,v){this[k]=v}};
const dialog={querySelector:()=>({before(){}}),addEventListener(type,fn){this[type]=fn}};
const document={getElementById:()=>dialog,createElement:()=>({querySelector:key=>q(key.slice('#analysis'.length))})};
const ctx={document,window:{},URLSearchParams,TextEncoder,crypto:require('node:crypto').webcrypto};
vm.runInNewContext(fs.readFileSync('web/analysis.js','utf8'),ctx);
const a={lid:'a',valid:true,ms:90000,lap:1,track:'<bad>',config:'cfg',direction:'f',car:1};
const b={...a,lid:'b',ms:92000,lap:2};
const points=[0,1,2,3,4].map(i=>{
  const v={x:i*10,z:i*10,speed:100+i,gas:20,brake:0};
  return {s:i*50,a:i===2?null:v,b:v,delta_ms:i===2?null:0};
});
const page={items:[b,a],total:26,page:1,limit:25,stats:{count:5,best_ms:90000,best_lid:'a',avg5_ms:92000,
  std_ms:1414,sectors:[{n:1,ms:42500,lid:'b'}],zones:[{n:1,median_ms:123,errors:2,count:4}]}};
const calls=[];
let fail=false;
ctx.window.Analysis.create(async url=>{
  calls.push(url);
  if(url.startsWith('analysis?'))return page;
  if(fail)throw Error('409');
  return {points,warnings:['Разные шины','Разные условия покрытия']};
});
(async()=>{
  const lib=ctx.window.Analysis.library;
  const lap={...a,ms:10000,weather:'dry',front:'RH',rear:'RH',events:[{voice:'private'}],
    samples:Array.from({length:101},(_,i)=>({s:2*i,pos:[Math.abs(i-50),0,0],seq:i,t:i/10,speed:72,gas:80,brake:0}))};
  const pack=await lib.pack(lap),raw=JSON.stringify(pack);
  assert(!raw.includes('private'));
  assert.notEqual(pack.source_id,lap.lid);
  const safe=JSON.stringify(lib.report({points:[{s:1,local_ms:'=private'}]},{runs:[{best_ms:'token'}]}));
  assert(!safe.includes('private')&&!safe.includes('token'));
  assert.equal((await lib.preview(raw,lap)).checksum,pack.checksum);
  const other={...lap,ms:10400};
  const compared=lib.align(other,pack);
  assert.equal(compared.points.reduce((tot,r)=>tot+r.local_ms,0),400);
  assert.equal(compared.points[3].a.gear,null);
  assert(!JSON.stringify(lib.report(compared)).includes('source_id'));
  const db=new Map();lib.insert(db,pack);lib.insert(db,pack);assert.equal(db.size,1);
  for(const patch of [{direction:'reverse'},{config:'wrong'},{weather:'wet'},{car:2}]){
    await assert.rejects(lib.preview(raw,{...lap,...patch}));
  }
  await assert.rejects(lib.preview(raw.replace('10000','10001'),lap));
  await assert.rejects(lib.preview(' '.repeat(6*1024*1024+1),lap));
  const poisoned={...pack,secret:'out-of-schema'};
  await assert.rejects(lib.preview(JSON.stringify(poisoned),lap));
  const unrelated=structuredClone(lap);
  for(const p of unrelated.samples)p.pos[0]+=900;
  await assert.rejects(lib.preview(raw,unrelated));
  const stale={...lap,car:3};
  assert.throws(()=>lib.align(stale,pack));
  await assert.rejects(lib.preview(raw.replace('10000','NaN'),lap));
  for(const patch of [{s:0,t:0},{s:100,t:-1},{pos:[450,0,0]},{speed:undefined}]){
    const invalid=structuredClone(lap);Object.assign(invalid.samples[50],patch);
    await assert.rejects(async()=>lib.preview(JSON.stringify(await lib.pack(invalid)),lap));
  }
  q('Period').value='7';
  assert.equal(calls.length,0);
  await q('Open').onclick();
  assert.match(calls[0],/tz=.*period=7.*page=1/);assert(!calls[0].includes('all=1'));
  assert.match(q('Stats').innerHTML,/1:30,000.*1:32,000.*1,414 с/);
  assert.match(q('Stats').innerHTML,/analysis\/b.json/);
  assert.match(q('CSV').href,/analysis.csv\?.*period=7/);
  assert(!q('Rows').innerHTML.includes('<bad>'));
  const choose=(slot,index)=>q('Rows').onclick({target:{dataset:{slot,index}}});
  choose('a',1);choose('b',0);
  const line=q('line'),dot=q('dot'),output=q('output');
  dot.dataset.dot='a';output.dataset.field='delta_ms';
  q('Charts').querySelectorAll=s=>({'[data-guide]':[line],'[data-dot]':[dot],'[data-field]':[output]})[s]||[];
  await q('Compare').onclick();
  assert.equal(calls.at(-1),'overlay?a=a&b=b');
  assert.match(q('Warning').textContent,/Разные шины/);
  assert.match(q('Charts').innerHTML,/M77\.00 11\.00L118\.50 52\.50M201\.50 135\.50L243\.00 177\.00/);
  assert.doesNotMatch(q('Charts').innerHTML,/NaN|undefined/);
  assert.equal(output.textContent,'0,000 с');assert.equal(dot.visibility,'visible');
  q('Cursor').value=2;q('Cursor').oninput();
  assert.equal(line.x1,160);assert.equal(dot.visibility,'hidden');assert.equal(output.textContent,'—');
  b.direction='reverse';await q('Compare').onclick();
  assert.match(q('Warning').textContent,/направления/);assert(q('Plot').hidden);
  b.direction='f';fail=true;await q('Compare').onclick();assert.match(q('Warning').textContent,/несовместимы/);
  await q('Next').onclick();assert.match(calls.at(-1),/page=2/);
  q('Period').value='range';q('From').value='2026-01-02';q('To').value='2026-01-01';
  await q('Apply').onclick();assert.match(q('Status').textContent,/даты/);
  q('To').value='2026-01-03';q('-car').value='1';q('All').checked=true;
  await q('Apply').onclick();
  assert.match(calls.at(-1),/from=2026-01-02&to=2026-01-03&car=1&all=1/);
  assert(q('Compare').disabled);
  dialog.close();assert(q('Body').hidden);assert.equal(q('Cursor').oninput,null);
  console.log('Analysis filtering, links, summary, gaps, equal axes, cursor, incompatibility and cleanup PASS');
})().catch(error=>{console.error(error);process.exitCode=1});

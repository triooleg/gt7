'use strict';
const {chromium,webkit}=require('playwright-core');
const assert=require('node:assert/strict');
const {setupPortrait}=require('./test-portrait.cjs');
const {parse,dialogue}=require('./web/questions.js');
const {gate}=require('./web/wake.js');
for(const [q,key] of Object.entries({'How much fuel do I have':'fuel','How many laps left':'finish','How many laps of fuel left':'range','What is my position':'position',
 'Last lap':'last','Best lap time':'best','Tyre temperature':'heat','Where am I losing time':'loss','What is my delta':'delta',
 'When should I pit':'pit','How much should I add':'add','Fill to what level':'to','Why this plan':'why','Fuel target':'target'}))
 assert.equal(parse(q),key,q);
assert.equal(parse('change fuel target'),null);
const listen=gate(),ask=dialogue();
assert.equal(listen.listen('engineer',false,0),null);
assert.equal(ask(listen.listen('how much is left',false,40),'s',40),'clarify');
assert.equal(ask('laps','s',80),'finish');
async function run(engine){
 const browser=await engine.launch();
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  p.setDefaultTimeout(7500);
  await setupPortrait(p,true);
  let paired=false;
  const state={enabled:false,online:true,status:'off',delay:180,settings:{}};
  await p.route('**/api/v1/discord',route=>route.fulfill({json:state}));
  await p.route('**/api/v1/status',route=>route.fulfill({status:paired?200:401,json:{
    license:{status:'trial',allowed:true,expires_at:Math.floor(Date.now()/1000+86400*30)},
    voices:{denis:'Денис',denis_uk:'Денис',alex:'Alex',sam:'Sam',jordan:'Jordan'},
    ukrainian:{denis:'denis_uk'},ukVoices:['denis_uk'],enVoices:['alex','sam','jordan']}}));
  await p.goto('http://localhost/');
  await p.selectOption('#pairLanguage','en');
  assert.equal(await p.textContent('#pair h1'),'Race engineer');
  assert.equal(await p.getAttribute('#pin','aria-label'),'Pairing code');
  paired=true;
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('#coachVoice option[value=sam]'));
  assert.equal(await p.textContent('#engineerVoice option[value=denis]'),'Denis');
  await p.evaluate(()=>{
    const choose=(id,value)=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}))};
    choose('speechLanguage','en');choose('engineerVoice','alex');choose('coachVoice','sam');choose('spotterVoice','jordan');
  });
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('#coachVoice option[value=sam]'));
  assert.equal(await p.getAttribute('html','lang'),'en');
  assert.equal(await p.textContent('#licenseStatus'),'Trial · 30 days');
  assert.match(await p.textContent('#licenseTerm'),/^Expires/);
  assert.equal(await p.getAttribute('#installHelp a','href'),'https://ap-radio.yoleotard.com/?lang=en#phone');
  assert.deepEqual(await p.evaluate(()=>['speechLanguage','engineerVoice','coachVoice','spotterVoice'].map(id=>document.getElementById(id).value)),['en','alex','sam','jordan']);
  assert.deepEqual(await p.evaluate(()=>['engineer','coach','spotter'].map(role=>voiceQuery(role))),['?voice=alex','?voice=sam','?voice=jordan']);
  assert.match(await p.textContent('#spotterVoice option[value=jordan]'),/Jordan · EN/);
  await p.route('**/api/v1/data-usage*',route=>route.fulfill({status:503}));
  await p.evaluate(()=>{document.getElementById('dataUsage').open=true});
  await p.waitForFunction(()=>document.querySelector('#dataUsage [role=status]').textContent==='Server data unavailable.');
  for(const lang of ['uk','ru','en']){
    await p.evaluate(lang=>{const el=document.querySelector('#uiLanguage');el.value=lang;el.dispatchEvent(new Event('change',{bubbles:true}))},lang);
    assert.equal(await p.getAttribute('html','lang'),lang);
    assert.match(await p.textContent('#coachVoice option[value=denis]'),lang==='en'?/Denis/:/Денис/);
    assert.equal(await p.inputValue('#engineerVoice'),'alex');
    assert.equal(await p.textContent('#presetPair'),{
      en:'Identify track and car before saving',uk:'Для збереження потрібні розпізнана траса та авто',
      ru:'Для сохранения нужна распознанная трасса и машина'}[lang]);
    assert.equal(await p.textContent('#dataUsage [role=status]'),{
      en:'Server data unavailable.',uk:'Дані сервера недоступні.',ru:'Данные сервера недоступны.'}[lang]);
  }
  await p.evaluate(()=>{
   document.getElementById('raceSettings').showModal();
   document.getElementById('dataUsage').open=true;
   window.sample={state:'running',source:'live',hz:60,age:0,stats:{},capture:{active:false,count:60,bytes:19920,overflow:0},
    format:{actual:'A',requested:'A',status:'ready'},latency:{process:[.1,.2,.3],send:[3,4,5],voice:[0,1,3]},f:{car:3659,lap:4,total:8,sid:'s',lid:'l',t:33.517,
    speed:182,rpm:6079,gear:5,gas:96,brake:0,fuel:31,capacity:50,tyres:[82,101,64,81],wheelKmh:[181,180,186,182],last:108042,delta:-137}};
   sockets.at(-1).onmessage({data:JSON.stringify(sample)});
  });
  await p.waitForTimeout(400);
  const leftovers=await p.evaluate(()=>{
    const items=[],scan=root=>{
     const tree=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
     while(tree.nextNode()){
      const n=tree.currentNode;
      if(n.shadowRoot)scan(n.shadowRoot);
      const el=n.nodeType===3?n.parentElement:n;
      if(!el||el.closest('script,style,[data-ui-language],#speechLanguage'))continue;
      for(const value of n.nodeType===3?[n.data]:['title','aria-label','placeholder'].map(k=>n.getAttribute(k))){
       if(/[а-яёієґї]/i.test(value))items.push([el.id||el.parentElement?.id||el.tagName,value.trim().slice(0,135)]);
      }
     }
    };scan(document);return items;
  });
  assert.deepEqual(leftovers,[]);
  assert.match(await p.textContent('#roleTitle'),/Team voices/);
  await p.evaluate(()=>{document.getElementById('raceSettings').close()});
  await p.setViewportSize({width:844,height:390});
  await p.waitForTimeout(150);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  Object.assign(state,{enabled:true,status:'live',voice:'sam',settings:{engineerVoice:'sam',coachVoice:'jordan',spotterVoice:'alex',coach:'1'}});
  await p.reload();
  await p.waitForFunction(()=>document.getElementById('engineerVoice').value==='sam');
  assert.match(await p.textContent('#discordStatus'),/Sam · EN/);
  assert.deepEqual(await p.evaluate(()=>['speechLanguage','coachVoice','spotterVoice'].map(id=>document.getElementById(id).value)),['en','jordan','alex']);
  console.log(engine.name(),'English cockpit, persisted roles, Discord routing, live labels and language switching OK');
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});

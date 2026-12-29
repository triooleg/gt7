'use strict';
const assert=require('node:assert/strict');
const session={id:'historical',car:1,ended:'finished'};
const initial={
 sid:session.id,car:1,trackId:7,index:0,status:'active',waiting:'track',revision:1,completed:0,
 goals:[4,2].map(n=>({n,loss_ms:358,target_ms:268,attempts:[],best_ms:null}))
};
async function check(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[],writes=[];
  let plan={},fail=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('http://localhost/**',route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:`
    <!doctype html><html lang="ru"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <div id="raceSettings"><div id="panelBody"><section id="coachPage"></section></div></div>
    <button id="panelHistory" onclick="document.querySelector('dialog').showModal()">history</button>
    <dialog id="historyDialog"><div id="list"><div></div></div></dialog>`});
   if(u.pathname==='/api/v1/hold-time')return route.fulfill({json:req.postDataJSON()});
   if(u.pathname!=='/api/v1/exercise')return route.abort();
   if(req.method()==='POST'){
    const data=req.postDataJSON();writes.push(data);
    if(fail)return route.fulfill({status:409});
    plan={...initial,status:data.action==='pause'?'paused':'active',revision:(plan.revision||0)+1};
   }else if(u.searchParams.get('sid')!==session.id)return route.fulfill({status:404});
   return route.fulfill({json:plan});
  });
  await page.goto('http://localhost/');
  // Keep standards mode and the style cascade identical to the shipped panel.
  const shell=require('node:fs').readFileSync('web/index.html','utf8');
  const styles=[...shell.matchAll(/rel="stylesheet" href="\/([\w.-]+\.css)/g)];
  assert(styles.some(([,file])=>file==='plan.css'));
  for(const [,file] of styles)await page.addStyleTag({path:'web/'+file});
  await page.addScriptTag({path:'web/plan.js'});
  assert.equal(await page.inputValue('#holdSeconds'),'5');
  await page.evaluate(()=>trainingPlans.live(null,10));
  assert.equal(await page.inputValue('#holdSeconds'),'10');
  await page.selectOption('#holdSeconds','20');
  await page.waitForFunction(()=>!document.querySelector('#holdSeconds').disabled);
  assert.equal(await page.inputValue('#holdSeconds'),'20');
  const coach=page.locator('#coachPage .exercise-plan'),history=page.locator('#list .exercise-plan');
  await page.locator('[data-exercise=history]').click();
  await page.evaluate(async s=>{
   const div=document.querySelector('#list div');
   await trainingPlans.mount(div,{...s,ended:null},{goals:[{}]});
   if(div.childElementCount)throw Error('unfinished');
   await trainingPlans.mount(div,s,{goals:[]});
   if(!div.firstChild.hidden)throw Error('no goals');
   div.replaceChildren();
   await trainingPlans.mount(div,s,{goals:[{}]});
  },session);
  const start=history.locator('[data-exercise=start]');
  assert.equal(await start.innerText(),'Начать тренировку по плану');
  await page.evaluate(()=>document.documentElement.lang='uk');
  assert.equal(await start.innerText(),'Почати тренування за планом');
  await start.click();
  await history.locator('[data-exercise=pause]').waitFor();
  assert.match(await history.innerText(),/Завдання 1 \/ 2/);
  assert.match(await coach.innerText(),/0,268 с/);
  fail=true;
  await history.locator('[data-exercise=pause]').click();
  await history.locator('[role=alert]').waitFor();
  fail=false;
  await history.locator('[data-exercise=refresh]').click();
  await history.locator('[role=alert]').waitFor({state:'detached'});
  await history.locator('[data-exercise=pause]').click();
  await history.locator('[data-exercise=resume]').click();
  await history.locator('[data-exercise=pause]').waitFor();
  assert.deepEqual(writes.map(x=>x.action),['start','pause','pause','resume']);
  assert(writes.every(x=>x.sid===session.id));
  const progress={...plan,revision:4,waiting:'',goals:[{...plan.goals[0],attempts:[315,256]},plan.goals[1]]};
  await page.evaluate(p=>{trainingPlans.live(p);trainingPlans.live({...p,revision:3,index:1})},progress);
  assert.match(await history.innerText(),/2 \/ 3/);
  assert.match(await coach.innerText(),/0,256 с/);
  for(const [width,height] of [[390,844],[844,390],[320,620]]){
   await page.setViewportSize({width,height});
   await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   });
   for(const card of [history,coach]){
    assert.equal(await card.locator('strong').first().evaluate(el=>getComputedStyle(el).whiteSpace),'normal');
    const bounds=await card.evaluate(el=>({content:el.scrollWidth,box:el.clientWidth,
     items:[...el.querySelectorAll('*')].filter(n=>n.scrollWidth>n.clientWidth+1)
       .map(n=>[n.tagName,n.className,n.scrollWidth,n.clientWidth])}));
    assert(bounds.content<=bounds.box+1,JSON.stringify({width,height,card:String(card),bounds}));
    assert((await card.locator('button').first().boundingBox()).height>=44);
   }
  }
  await page.evaluate(p=>trainingPlans.live({...p,revision:5,index:1,completed:1}),progress);
  assert.match(await history.innerText(),/Завдання 2 \/ 2/);
  await page.evaluate(p=>trainingPlans.live({...p,revision:6,index:2,status:'done',completed:2}),progress);
  assert.match(await coach.innerText(),/План виконано/);
  page.once('dialog',d=>d.dismiss());
  await history.locator('[data-exercise=restart]').click();
  assert.equal(writes.length,4);
  page.once('dialog',d=>d.accept());
  await history.locator('[data-exercise=restart]').click();
  await history.locator('[data-exercise=pause]').waitFor();
  assert.equal(writes.at(-1).action,'restart');
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'exercise mobile controls PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser')){
 const {chromium,webkit}=require('playwright-core');
 (async()=>{for(const engine of [chromium,webkit])await check(engine)})().catch(e=>{console.error(e);process.exitCode=1});
}

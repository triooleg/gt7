// Run from the repository root with playwright-core and its Chromium/WebKit binaries.
const { chromium, webkit }=require('playwright-core');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sizes=[[360,720],[390,844],[430,932],[360,560],[844,390]];
const capture=process.env.PORTRAIT_SHOTS;
const demo=pathToFileURL(path.resolve('portrait.html')).href;
const profile={
 version:'sugo107376',car:3659,times:[[4,107376]],length:3551,duration:107,
 name:'SUGO · Prius',lines:{brake:'Тормози',gas:'Плавно газ'},
 path:[[0,0,0,3,100,188]],
 zones:[{n:1,side:'Правый',entry:5,v:103,marks:['brake','release','gas','full'].map((key,i)=>({key,s:150+i*50,t:4+i}))}]
};
async function run(engine){
 const browser=await engine.launch();
 try{
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  for(const hash of ['brake','battle']){
   await p.goto(demo+'#'+hash);await p.reload();
   assert.equal(await p.locator('#wheels').isVisible(),true);
   assert.equal(await p.getByText('Впереди',{exact:true}).isVisible(),hash==='battle');
   assert.equal(await p.locator('#temp').innerText(),'Δ 37°');
   if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-'+hash+'.png')});
  }
  await p.addInitScript(()=>{
   window.sockets=[];
   window.WebSocket=class {
    constructor(){this.readyState=1;sockets.push(this);setTimeout(()=>this.onopen(),0)}
    close(){this.readyState=3;this.onclose()}
    send(){}
   };
   window.confirm=()=>true;
  });
  let paired=false;
  await p.route('http://localhost/**',async route=>{
   const url=new URL(route.request().url()),file=url.pathname.slice(1)||'index.html';
   if(file==='api/v1/status')return route.fulfill({status:paired?200:401,json:{voices:{denis:'Денис',irina:'Ирина',dmitri:'Дмитрий'}}});
   if(file==='api/v1/pair'){paired=true;return route.fulfill({json:{ok:true}})}
   if(file==='api/v1/sessions')return route.fulfill({json:[]});
   if(file==='api/v1/guide')return route.fulfill({json:profile});
   if(file.startsWith('api/v1/audio/'))return route.fulfill({path:'audio/0.wav',contentType:'audio/wav'});
   if(!/^[\w.-]+$/.test(file)||!fs.existsSync('web/'+file))return route.abort();
   return route.fulfill({path:'web/'+file});
  });
  await p.goto('http://localhost/');
  await p.waitForSelector('#pair');
  assert.equal(await p.locator('#openRace').isVisible(),false);
  await p.fill('#pin','123456');await p.locator('form button').first().click();
  await p.waitForSelector('#training');
  await p.locator('#toggle').waitFor();
  await p.evaluate(()=>{
   window.sample={state:'running',source:'live',hz:60,age:0,stats:{},f:{car:3659,lap:4,total:8,sid:'s',lid:'l',t:33.517,
    speed:182,rpm:6079,gear:5,gas:96,brake:0,fuel:31,capacity:50,tyres:[82,101,64,81],wheelKmh:[181,180,186,182],last:108042,delta:-137}};
   window.push=()=>sockets.at(-1).onmessage({data:JSON.stringify(sample)});
   push();window.pump=setInterval(push,50)
  });
  const audio=await p.evaluate(()=>!!(window.AudioContext||window.webkitAudioContext));
  await p.click('#quickCoach');
  await p.waitForSelector('#quickIntro');
  assert(await p.evaluate(()=>!enabled&&!trainer&&panel.classList.contains('quick')));
  await p.click('#dismissPanel');
  if(audio){
   for(const finish of [false,true]){
    await p.click('#quickCoach');
    await p.click('#coachStart');
    await p.waitForFunction(()=>!!trial);
    assert(await p.evaluate(()=>enabled&&sockets.length===1&&!node));
    if(!finish){
     await p.click('#dismissPanel');
     assert(await p.evaluate(()=>!trial&&!loading&&!trainer));
     continue;
    }
    if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-quick.png')});
    await p.evaluate(()=>{
     for(let i=0;i<6;i++){trial.start=ctx.currentTime-.45;tap(trial.key)}
    });
    assert(await p.evaluate(()=>!!trainer&&!panel.open&&enabled&&sockets.length===1));
    await p.waitForSelector('#quickCoach[aria-pressed=true]');
    await p.click('#quickCoach');
    assert(await p.evaluate(()=>!trainer&&enabled&&!panel.open));
    await p.click('#raceVoice');
   }
   // Wait for the first corner, then let a pedal command interrupt the lap report.
   await p.click('#raceVoice');
   await p.evaluate(()=>{
    cancel();
    clearInterval(pump);
    trainer={locked:true,quiet:true};
    window.report={type:'event',kind:'lap_result',id:'result',voice:selector.value,
     sid:'s',lap:3,last_ms:107376,priority:2,ttl:25,text:'Это твой лучший круг'};
    ws.onmessage({data:JSON.stringify(report)});
    playLapReport(sample.f);
   });
   assert(await p.evaluate(()=>lapReport&&!lapReport.playing&&!node));
   await p.evaluate(async()=>{
    trainer=null;
    last=performance.now();
    window.pump=setInterval(push,50);
    await speak({id:'status',priority:1,ttl:4,text:'Круг 4',buffer:ctx.createBuffer(1,ctx.sampleRate/5,ctx.sampleRate)});
   });
   assert(await p.evaluate(()=>lapReport&&!lapReport.playing&&priority===1));
   await p.waitForFunction(()=>lapReport?.playing&&!!node&&ctx.currentTime-lapReport.start>.06);
   await p.evaluate(async()=>{
    await speak({id:'pedal',text:'Тормози',priority:4,buffer:ctx.createBuffer(1,ctx.sampleRate/3,ctx.sampleRate),ttl:.18,
      cue:{key:'brake',lap:4,zone:1,target:3,lead:.4},age:0,seq:1});
   });
   assert(await p.evaluate(()=>priority===4&&lapReport.offset>0&&!lapReport.playing));
   // On SUGO the second corner can end just after the initial 25 s deadline.
   await p.evaluate(()=>{lapReport.expires=performance.now()-1500});
   await p.waitForFunction(()=>lapReport?.playing&&!!node&&priority===2);
   await p.click('#raceVoice');
   assert(await p.evaluate(()=>!lapReport&&!node));
   await p.getByRole('button',{name:'Включить голос',exact:true}).click();
   await p.waitForFunction(()=>!!node);
  }else console.log(engine.name(),'Web Audio unavailable, layout only');
  await p.evaluate(()=>{window.sourceBefore=node});
  await p.locator('#toggle').click();
  await p.waitForSelector('#raceSettings[open]');
  await p.click('#backToRace');
  assert(await p.evaluate(()=>node===sourceBefore&&sockets.length===1&&document.body.style.overflow==='hidden'));
  assert.equal(await p.evaluate(()=>raceView.q('delta').textContent),'—');
  await p.locator('#toggle').click();
  assert(await p.evaluate(()=>document.body.style.overflow==='hidden'&&sockets.length===1));
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-sound.png')});
  for(const [width,height] of sizes){
   await p.setViewportSize({width,height});
   assert(await p.evaluate(()=>{
    const el=document.getElementById('raceSettings'),r=el.getBoundingClientRect();
    return r.top>=0&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1&&
      document.getElementById('panelBody').scrollWidth<=document.getElementById('panelBody').clientWidth+1;
   }),engine.name()+' settings '+width+'x'+height);
  }
  await p.setViewportSize({width:390,height:844});
  await p.click('[aria-controls=coachPage]');
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-coach.png')});
  if(audio){
   await p.click('#coachStart');
   await p.waitForFunction(()=>!!trial);
   // Synthetic taps at known offsets, without waiting for each random pre-roll.
   await p.evaluate(()=>{
    for(let i=0;i<6;i++){trial.start=ctx.currentTime-.45;tap(trial.key)}
    window.activeCoach=trainer;
    window.calibrated=measured;
   });
   await p.click('#backToRace');
   await p.locator('#toggle').click();
   assert(await p.evaluate(()=>!!trainer&&trainer===activeCoach&&measured===calibrated&&sockets.length===1));
   await p.waitForSelector('#audioPage');
   await p.selectOption('#engineerVoice','dmitri');
   assert(await p.evaluate(()=>!trainer&&!trial&&Object.keys(clips).length===0));
   await p.click('#listenVoice');
   await p.waitForFunction(()=>!!node);
   assert(await p.evaluate(()=>document.getElementById('speaker').textContent.includes('ДМИТРИЙ')));
  }
  await p.click('[aria-controls=racePage]');
  await p.click('#panelTyres');
  await p.click('#back');
  await p.click('#panelHistory');
  await p.waitForSelector('#historyDialog[open]');
  await p.locator('#historyDialog #close').click();
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-race-menu.png')});
  await p.click('#panelClassic');
  assert(await p.evaluate(()=>document.activeElement.id==='openRace'&&document.body.style.overflow===''));
  await p.click('#openRace');
  await p.evaluate(()=>{
   clearInterval(pump);
   window.view=(m=sample,age=0)=>{last=performance.now();raceView.frame(m,{locked:true,index:0,lid:'l'},guide,age)};
   guide.trackName='Длинное название трассы для проверки переноса текста в шапке';
   window.runView=()=>{view();raceView.cue('Отпускай тормоз',0,4,{zone:1,priority:4});view()};
   runView();window.renderTimer=setInterval(()=>view(),45)
  });
  for(const [width,height] of sizes){
   await p.setViewportSize({width,height});
   await p.evaluate(()=>runView());
   const geometry=await p.evaluate(()=>{
    const q=raceView.q,box=k=>q(k).getBoundingClientRect();
    const main=q('km').closest('main');
    const clipped=[...main.querySelectorAll('article,header,footer,.times,.car,.target')].filter(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2);
    return [main.scrollWidth<=main.clientWidth+1,box('name').right<=box('lap').left,box('cue').right<=innerWidth,
     q('cue').textContent,q('pace').textContent,q('delta').textContent,clipped.map(e=>e.className||e.tagName)]
   });
   assert.deepEqual(geometry,[true,true,true,'Отпускай тормоз','К эталону -6','−0.137',[]],engine.name()+' '+width+' '+JSON.stringify(geometry));
   if(capture)await p.screenshot({path:path.join(capture,engine.name()+width+'x'+height+'.png')});
  }
  await p.setViewportSize({width:390,height:844});
  await p.getByLabel('Данные четырёх колёс').click();
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-tyres.png')});
  await p.fill('#low','60');await p.fill('#high','105');await p.getByText('Сохранить',{exact:true}).click();
  assert(await p.evaluate(()=>[0,1,2,3].every(i=>raceView.q('w'+i).dataset.state==='Прогрета')));
  await p.evaluate(()=>{clearInterval(renderTimer);view({...sample,state:'pause'})});
  assert(await p.evaluate(()=>raceView.q('w0').textContent==='—'&&raceView.q('wheelGrid').textContent.includes('Нет данных')));
  await p.locator('#back').click();
  assert(await p.evaluate(()=>{
   view();raceView.cue('Тормози',.08,4);view();
   window.cuePump=setInterval(()=>view(),45);
   return raceView.q('cue').textContent!=='Тормози';
  }));
  await p.waitForFunction(()=>raceView.q('cue').textContent==='Тормози',null,{timeout:900});
  await p.evaluate(()=>clearInterval(cuePump));
  await p.waitForTimeout(235);
  assert(await p.evaluate(()=>!raceView.q('dir').getAttribute('d')&&raceView.q('delta').textContent==='—'&&raceView.q('cue').textContent!=='Тормози'));
  await p.waitForTimeout(630);
  assert(await p.evaluate(()=>raceView.q('km').textContent==='—'&&raceView.q('fuel').textContent==='—'));
  await p.evaluate(()=>{view();sockets[0].close()});
  assert(await p.evaluate(()=>raceView.q('km').textContent==='—'));
  await p.waitForFunction(()=>sockets.length===2);
  await p.evaluate(()=>push());
  assert(await p.evaluate(()=>raceView.q('km').textContent==='182'&&sockets.filter(s=>s.readyState===1).length===1));
  await p.locator('#toggle').click();
  await p.waitForSelector('#audioPage');
  await p.selectOption('#engineerVoice','irina');
  await p.reload();
  await p.waitForSelector('#training');
  assert.equal(await p.locator('#engineerVoice').inputValue(),'irina');
  await p.locator('#menu').click();
  await p.waitForSelector('#racePage');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#raceSettings',{state:'hidden'});
  assert(await p.evaluate(()=>!raceView.host.hidden&&document.getElementById('live').contains(selector)));
  await p.route('http://localhost/api/v1/guide',route=>route.fulfill({status:404,body:'missing'}));
  await p.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}}));
  await p.reload();await p.locator('#toggle').waitFor();
  assert(await p.evaluate(()=>!guide&&document.getElementById('training').hidden));
  await p.getByLabel('Данные четырёх колёс').click();
  await p.getByText('Сохранить',{exact:true}).click();
  assert.match(await p.locator('#notice').innerText(),/закрытия/);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'PASS',sizes);
 } finally{await browser.close()}
}
(async()=>{for(const engine of [webkit,chromium])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});

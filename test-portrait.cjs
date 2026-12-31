// Run from the repository root with playwright-core and its Chromium/WebKit binaries.
const { chromium, webkit }=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sizes=[[360,740],[360,720],[390,844],[430,932],[360,560],[844,390]];
const capture=process.env.PORTRAIT_SHOTS;
const demo='http://fixture.invalid/';
const profile={
 version:'sugo107376',reference:'personal',car:3659,times:[[4,107376]],length:3551,duration:107,
 name:'SUGO · Prius',lines:{brake:'Тормози',gas:'Плавно газ'},
 path:[[0,0,0,3,100,188]],
 zones:[{n:1,side:'Правый',entry:5,v:103,marks:['brake','release','gas','full'].map((key,i)=>({key,s:150+i*50,t:4+i}))}]
};
async function setupPortrait(p,initialPair=false,modern=true,{dashboard=false}={}){
  await p.context().addInitScript(()=>{
   window.sockets=[];window.logs=[];
   window.WebSocket=class {
    constructor(){this.readyState=1;sockets.push(this);setTimeout(()=>this.onopen(),0)}
    close(){this.readyState=3;this.onclose()}
    send(x){
     if(x.startsWith('{'))logs.push(JSON.parse(x));
     if(window.simulatePong&&x.startsWith('ping:'))this.onmessage({data:JSON.stringify({type:'pong',stamp:x.slice(5),now:performance.now()/1000})});
    }
   };
   window.confirm=()=>{throw Error('Unexpected confirmation')};
  });
  let paired=initialPair;
  await p.context().route('http://localhost/**',async route=>{
   const url=new URL(route.request().url()),file=url.pathname.slice(1)||'index.html';
   // Isolate the underlying telemetry controls for component tests. The full
   // remote tests (modern=true) always receive unmodified production assets.
   if(!modern&&file==='apex6.js')return route.fulfill({contentType:'application/javascript',body:''});
   if(!modern&&dashboard&&file==='index.html'){
    const controls='<select hidden id="panelMode31"><option value="adaptive"></option><option value="classic" selected></option></select><input hidden type="checkbox" id="auto31" checked>';
    const html=fs.readFileSync('web/index.html','utf8').replace('<main id="live"',controls+'<main id="live"');
    return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
   }
   if(file==='api/v1/status')return route.fulfill({status:paired?200:401,json:{voices:{denis:'Денис',irina:'Ирина',dmitri:'Дмитрий',
     denis_uk:'Денис',irina_uk:'Ірина',dmitri_uk:'Дмитро',mykyta:'Микита',lada:'Лада',tetiana:'Тетяна'},
     ukrainian:{denis:'denis_uk',irina:'irina_uk',dmitri:'dmitri_uk'},
     ukVoices:['denis_uk','irina_uk','dmitri_uk','mykyta','lada','tetiana']}});
   if(file==='api/v1/captures'){
    return route.fulfill({json:{capture:{active:false,count:60,bytes:19920,overflow:0},
     format:{actual:'A',requested:'A',status:'ready'},files:[{id:'a',mode:'A',created:Date.UTC(2026,11,26,10,0)/1000,bytes:19920}]}});
   }
   if(file==='api/v1/tyres'){
    const data=route.request().postDataJSON();
    return route.fulfill({json:{...data,laps:0,remaining:null,loss:null}});
   }
   if(file==='api/v1/pair'){paired=true;return route.fulfill({json:{ok:true}})}
   if(file==='api/v1/sessions/s/identity')return route.fulfill({json:{id:'s',car:3659,carName:'Toyota Prius Z Plug-in Hybrid',trackName:'SUGO International Racing Course'}});
   if(file==='api/v1/analysis')return route.fulfill({json:{items:[1,2].map(i=>({lid:'lap'+i,day:'2026-01-01',lap:i,ms:107376+i,valid:true,track:'SUGO',car:3659})),
     total:2,page:1,limit:25,stats:{count:2,best_ms:107377,avg5_ms:107377.5,std_ms:.5,sectors:[],zones:[]}}});
   if(file==='api/v1/analysis/lap1.json')return route.fulfill({json:{valid:true,ms:10000,lid:'lap1',
    config:'SUGO',direction:'forward',car:3659,weather:'dry',report:{reference:'personal',rows:[
      {kind:'corner',n:1,start_m:90,end_m:140,source:'base',advice:'Сверь скорость'}]},
    samples:Array.from({length:101},(_,i)=>({s:2*i,pos:[i,0,0],seq:i,t:i/10,speed:72,gas:80,brake:0,gear:'3'}))}});
   if(file==='api/v1/overlay')return route.fulfill({json:{points:Array.from({length:100},(_,i)=>{
     const a={x:Math.cos(i/16),z:Math.sin(i/16),speed:130+45*Math.sin(i/7),gas:i%100,brake:0};
     return {s:i*10,a,b:{...a,speed:a.speed+5},delta_ms:i}})}});
   if(file==='api/v1/sessions')return route.fulfill({json:[]});
   if(file==='api/v1/training'){
    const lid=url.searchParams.get('lid');
    const other=lid==='other'||lid==='other-pit';
    const guide=other?{...profile,car:99,reference:'auto',version:'learned1',name:'Мой круг',
      zones:[{...profile.zones[0],v:87}]}:null;
    if(other)return route.fulfill({json:{lid,sid:'s',trackId:'sugo',car:99,guide,variants:{r87:'Правый 87'}}});
    if(lid==='wrong-car')return route.fulfill({json:{lid,sid:'s',trackId:'sugo',car:99,guide:null,variants:{}}});
    if(lid==='wrong-sid')return route.fulfill({json:{lid,sid:'old',trackId:'sugo',car:3659,guide:null,variants:{}}});
    return route.fulfill({json:{lid,guide,variants:{},learning:lid==='new'}});
   }
   if(file==='api/v1/guide')return route.fulfill({json:profile});
   if(file.startsWith('api/v1/audio/'))return route.fulfill({path:'audio/0.wav',contentType:'audio/wav'});
   if(!/^[\w.-]+$/.test(file)||!fs.existsSync('web/'+file))return route.abort();
   return route.fulfill({path:'web/'+file});
  });
}
async function run(engine){
 const browser=await engine.launch();
 try{
  const p=await (await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844}})).newPage();
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  await p.route(demo+'**',route=>{
   const file=new URL(route.request().url()).pathname;
   if(file==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:fs.readFileSync('tests/fixtures/race-model.txt')});
   if(/^\/web\/[a-z-]+\.js$/.test(file))return route.fulfill({path:file.slice(1)});
   return route.abort();
  });
  for(const hash of ['brake','battle']){
   await p.goto(demo+'#'+hash);await p.reload();
   assert.equal(await p.locator('#wheels').isVisible(),true);
   assert.equal(await p.getByText('Впереди',{exact:true}).isVisible(),hash==='battle');
   assert.equal(await p.locator('#temp').innerText(),'Δ 37°');
   if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-'+hash+'.png')});
  }
  await setupPortrait(p,false,false);
  await p.context().addInitScript(()=>{
   // Keep periodic relay reads synchronous with the fixture. WebKit can
   // cancel a routed fetch during reload before Playwright fulfils it.
   // Transport and failed requests are exercised in test-discord-control.
   const network=window.fetch.bind(window);
   window.fetch=(input,init)=>{
    const u=new URL(input.url||input,location.href);
    if(u.origin===location.origin&&u.pathname==='/api/v1/discord'&&
       (init?.method||input.method||'GET')==='GET'){
     const state={enabled:false,delay:180,settings:{},online:true,status:'off'};
     return Promise.resolve(new Response(JSON.stringify(state),{headers:{'Content-Type':'application/json'}}));
    }
    return network(input,init);
   };
  });
  // The real service keeps reporting even during pauses in the UI tests.
  await p.addInitScript(()=>{window.simulatePong=true});
  await p.goto('http://localhost/');
  await p.waitForSelector('#pair');
  assert.equal(await p.locator('#openRace').isVisible(),false);
  await p.selectOption('#pairLanguage','uk');
  assert.equal(await p.textContent('#pair h1'),'Гоночний інженер');
  assert.equal(await p.getAttribute('#pin','aria-label'),'Код підключення');
  await p.reload();
  await p.waitForSelector('#pair');
  assert.equal(await p.inputValue('#pairLanguage'),'uk');
  assert.equal(await p.getAttribute('html','lang'),'uk');
  await p.selectOption('#pairLanguage','ru');
  assert.equal(await p.textContent('#pair h1'),'Гоночный инженер');
  await p.fill('#pin','123456');await p.locator('form button').first().click();
  await p.waitForSelector('#training');
  await p.locator('#toggle').waitFor();
  await p.evaluate(()=>{
   window.sample={state:'running',source:'live',hz:60,age:0,stats:{},
    capture:{active:false,count:0,bytes:0,overflow:0},format:{actual:'A',requested:'A',status:'ready'},
    latency:{process:[.1,.2,.3],send:[3,4,5],voice:[0,1,3]},f:{car:3659,lap:4,total:8,sid:'s',lid:'l',t:33.517,
    speed:182,rpm:6079,gear:5,gas:96,brake:0,fuel:31,capacity:50,tyres:[82,101,64,81],wheelKmh:[181,180,186,182],last:108042,delta:-137}};
   window.push=()=>sockets.at(-1).onmessage({data:JSON.stringify(sample)});
   push();window.pump=setInterval(push,50)
  });
  await p.evaluate(()=>{
   $('queries').click();push();
   $('keyword').click();
   if($('keyword').checked||!$('micStatus').textContent.includes('включите голос')||$('askMic').disabled)throw Error('wake without voice');
   $('question').value='Температура шин';
   $('askForm').requestSubmit();
   if(!$('answer').textContent.includes('101'))throw Error('question snapshot');
   let aborted=0;
   const fake=class{start(){} abort(){aborted++}};
   Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:fake});
   $('askMic').click();
   if(!aborted)throw Error('cloud permission');
   $('askNetwork').click();$('askMic').click();
   pilotQuestions.stop();
   if(aborted!==2)throw Error('self listening');
   delete window.SpeechRecognition;
   $('queries').click();$('askNetwork').click();
  });
  const audio=await p.evaluate(()=>!!(window.AudioContext||window.webkitAudioContext));
  assert.equal(await p.locator('#calibration,#tapGas,#tapBrake').count(),0);
  if(audio){
   await p.click('#quickCoach');
   await p.waitForFunction(()=>!!trainer&&!loading&&confirmed===sample.f.lid);
   assert(await p.evaluate(()=>enabled&&!panel.open&&sockets.length===1&&!node&&ctx.state==='running'));
   await p.waitForFunction(()=>radio.active,{},{timeout:5000});
   assert(await p.evaluate(()=>voiceFilter&&radioEffect.checked&&!radioEffect.disabled));
   await p.waitForSelector('#quickCoach[aria-pressed=true]');
   await p.evaluate(()=>{
    window.runningCoach=trainer;
    const pcm=pulseBuffer(3).getChannelData(0);
    if(Math.max(...pcm)<.2||pcm[0]!==0||pcm[pcm.length-1]!==0)throw Error('brake pulse');
   });
   await p.click('#toggle');
   await p.selectOption('#uiLanguage','uk');
   assert(await p.evaluate(()=>trainer===runningCoach&&ctx.state==='running'&&enabled&&sockets.length===1));
   assert.equal(await p.getAttribute('#quickCoach','aria-label'),'Вимкнути тренера');
   assert.match(await p.locator('label:has(#radioEffect)').innerText(),/Ефект рації/);
   assert.match(await p.locator('label:has(#radioBeep)').innerText(),/Сигнал виходу/);
   await p.uncheck('#radioBeep');
   assert(await p.evaluate(()=>prefs.getItem('hc80.radioBeep')==='off'));
   await p.check('#radioBeep');
   await p.uncheck('#radioEffect');
   assert(await p.isDisabled('#radioBeep'));
   assert(await p.evaluate(()=>prefs.getItem('hc80.radioEffect')==='off'&&trainer===runningCoach));
   await p.check('#radioEffect');
   assert.equal(await p.textContent('#cornerMode option[value=tones]'),'Три сигнали');
   await p.selectOption('#uiLanguage','ru');
   await p.click('#backToRace');
   assert(await p.evaluate(()=>raceView.q('cue').textContent!=='Заезд без тренера'));
   if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-quick.png')});
   await p.evaluate(async()=>{await ctx.suspend()});
   await p.waitForFunction(()=>ctx.state==='running'&&!!trainer);
   await p.evaluate(()=>{
    clearInterval(pump);
    const f=sample.f;
    window.initialWS=ws;
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
    if(ws!==initialWS||ws.readyState!==1||audioHidden())throw Error('lost background stream');
    guide.path=Array.from({length:150},(_,i)=>[2*i,0,0,i*.05,2*i,144]);
    attachGuide(guide);
    for(let i=0;i<8;i++){
     const now=performance.now();
     offsets=[{at:now,rtt:2,offset:0}];
     Object.assign(f,{seq:i+1,speed:144,t:3.15+i*.05,pos:[126+2*i,0,0],mono:(now-15)/1000});
     push();
    }
   });
   assert(await p.evaluate(()=>trainer.locked&&logs.some(e=>e.key==='brake'&&e.lead_ms===480&&e.phase==='start')));
   await p.evaluate(()=>{
    if(!guideSound||!document.hidden||!radio.active)throw Error('no brake on lock screen');
    Object.defineProperty(document,'hidden',{configurable:true,value:false});
    document.dispatchEvent(new Event('visibilitychange'));
    if(ws!==initialWS||!guideSound)throw Error('unlock interrupted voice');
    Object.assign(sample.f,{t:3.55,pos:[138,0,0],seq:9,mono:(performance.now()-15)/1000});push();
    if(!trainer.reversed||trainer.locked||guideSound||!logs.some(e=>e.reason==='reverse'))throw Error('reverse');
    sample.f.speed=182;sample.f.delta=-137;
    delete sample.f.pos;delete sample.f.mono;
    window.pump=setInterval(push,50);
    sample.f.car=99;push()
   });
   assert(await p.evaluate(()=>!!trainer&&!trainer.locked&&coachStatus==='Другая машина'));
   await p.evaluate(()=>{
    sample.f.car=3659;
    sample.pitStop={active:true,done:false,id:'stop',lap:4,added:0,capacity:50};
    push();
   });
   assert(await p.evaluate(()=>coachStatus==='Пит-стоп'&&!trainer.locked));
   await p.evaluate(()=>{delete sample.pitStop;sample.f.car=99;sample.f.lid='new';push()});
   await p.waitForFunction(()=>coachStatus==='Жду полный круг');
   await p.evaluate(()=>{sample.f.lid='other';push()});
   await p.waitForFunction(()=>guide.version==='learned1'&&!!clips.r87);
   assert(await p.evaluate(()=>{
    if(guide.car!==99||guide.zones[0].v!==87||guide.trackId!=='sugo')return false;
    window.otherTrainer=trainer;
    trainer.driver.reactions.brake.push(.5);
    sample.pitStop={active:true,done:false,id:'stop2',lap:4};
    sample.f.lid='other-pit';push();
    delete sample.pitStop;push();
    return trainer===otherTrainer;
   }));
   await p.waitForFunction(()=>confirmed==='other-pit'&&!fetching);
   assert(await p.evaluate(()=>trainer===otherTrainer&&trainer.driver.reactions.brake.length===1));
   for(const lid of ['wrong-car','wrong-sid']){
    await p.evaluate(lid=>{sample.f.car=3659;sample.f.lid=lid;push()},lid);
    await p.waitForFunction(()=>!fetching);
    assert(await p.evaluate(()=>!confirmed&&!trainer.locked&&trainer.driver.reactions.brake.length===0));
   }
   await p.evaluate(()=>{sample.f.car=3659;sample.f.lid='l';push()});
   await p.waitForFunction(()=>guide.reference==='personal'&&confirmed==='l'&&guide.zones[0].v===103);
   assert(await p.evaluate(()=>{
    Object.assign(sample.f,{sid:'second',lid:'new'});push();
    const reset=!confirmed&&!trainer.locked&&raceView.q('name').textContent==='Тренер · ищу трассу'&&!$('targets').textContent;
    Object.assign(sample.f,{sid:'s',lid:'l'});push();return reset;
   }));
   await p.click('#quickCoach');
   assert(await p.evaluate(()=>!trainer&&enabled&&!panel.open));
   await p.click('#raceVoice');
   assert(await p.evaluate(()=>logs.some(e=>e.phase==='ready')&&logs.some(e=>e.phase==='off')));
   // Synthetic playback audit for one controlling tab and reordered responses.
   await p.click('#raceVoice');
   await p.evaluate(async()=>{
    cancel();
    const original=strategyView.onchange,queued=[];
    const driver=StrategyLive.create(strategyView,()=>new Promise(resolve=>queued.push(resolve)),announcePlan);
    const options={unit:'l',plans:['RH','RM','RS'].map((compound,i)=>({scenario:'laps',laps:8,
     stops:[{lap:4,compound,add:4+i,to:16},{lap:6,compound:'RH',add:8,to:20}]}))};
    const tick=seq=>driver.frame({state:'running',source:'live',f:{...sample.f,seq,mono:seq},fraction:.2},0,'dry');
    $('strategyEnabled').click();
    for(const [k,v] of Object.entries({unit:'l',laps:8,rate:5,pace:100}))
      document.querySelector('#strategyView [name="'+k+'"]').value=v;
    tick(10);$('strategyApply').click();
    queued.at(-1)(options);await Promise.resolve();
    tick(11);
    for(const i of [0,1,2])$('strategyOutput').querySelector('[data-plan="'+i+'"]').click();
    const [a,b,c]=queued.slice(-3);
    c(options);a(options);b(options);await Promise.resolve();
    sample.f.straight=true;
    tick(12);
    window.audit={driver,original,expected:driver.snapshot(),events:[],log:logVoice};
    logVoice=(e,phase,reason,extra)=>{
     if(e.logKind==='strategy')audit.events.push({phase,reason,at:performance.now(),seq:e.seq,
      revision:e.meta.revision,plan:e.meta.plan_id,card:$('strategyOutput').querySelector('.active')?.innerText,
      key:e.id.split('-')[0]});
     audit.log(e,phase,reason,extra);
    };
   });
   await p.waitForFunction(()=>audit.events.some(e=>e.phase==='start'));
   await p.evaluate(()=>node?.stop());
   await p.waitForFunction(()=>audit.events.some(e=>e.phase==='end'));
   const auditLog=await p.evaluate(()=>{
    const {events,expected,original,log}=audit;
    logVoice=log;
    $('strategyEnabled').click();strategyView.onchange=original;
    return {events,expected};
   });
   const starts=auditLog.events.filter(e=>e.phase==='start');
   assert.equal(starts.length,1);
   assert(auditLog.events.some(e=>e.plan==='A'&&e.phase==='skip'&&e.reason==='superseded'));
   assert(auditLog.events.some(e=>e.plan==='C'&&e.phase==='end'&&e.at>=starts[0].at));
   assert.equal(starts[0].revision,auditLog.expected.revision);
   assert.equal(starts[0].plan,'C');
   assert.equal(starts[0].key,'box6');
   assert.match(starts[0].card,/План C[\s\S]*Долить 6/);
   await p.evaluate(()=>{
    clearInterval(pump);cancel();
    const config={refuel_guide:true,refuel:true,unit:'l',capacity:50};
    window.beforeFill=strategyView.config;
    strategyView.config=()=>config;
    const f={...sample.f,sid:'s',lap:4,pitActive:true,fuel:12,capacity:50,brake:0};
    const pitStop={id:'example',sid:'s',lap:4,active:true,capacity:50,added:0};
    const refuelIntent={sid:'s',lap:4,revision:7,plan_id:'C',target:35,unit:'l'};
    window.fillFrame={f,pitStop,refuelIntent,state:'running',source:'live'};
    refuelGuide.frame(fillFrame,0,config);
   });
   await p.waitForFunction(()=>!!raceUpdates.get('pit_entry')?.buffer&&!betweenCalls());
   assert(await p.evaluate(()=>{
    last=performance.now();playUpdate(fillFrame.f);
    return current?.id==='fill-example'&&current.meta.plan_id==='C'&&current.text.includes('35 л · добавить 23 л');
   }));
   await p.evaluate(()=>{
    cancel();refuelGuide.disconnect();strategyView.config=beforeFill;
    window.pump=setInterval(push,50);push();
   });
   await p.click('#raceVoice');
   // Engine-only mode. A position change and a fuel estimate survive a lap report.
   await p.click('#raceVoice');
   await p.evaluate(()=>{
    cancel();
    sample.plan={version:2};
    queueUpdate({kind:'fuel',id:'old',sid:'s',lap:4,planVersion:1,ttl:18,voice:selector.value});
    push();
    if(raceUpdates.has('fuel')||current?.id==='old')throw Error('stale plan');
    delete sample.plan;
    homecatRoleChange('spotterVoice','irina');
    homecatRoleChange('coachVoice','denis_uk');
    if(voiceQuery('coach')!=='?voice=denis_uk'||roleVoice('spotter')!=='irina')throw Error('role routing');
    homecatRoleChange('spotterRole','off');
    queueUpdate({kind:'position',id:'muted'});
    if(raceUpdates.has('position'))throw Error('muted spotter');
    homecatRoleChange('spotterRole','on');
    homecatRoleChange('coachVoice','inherit');
    sample.f.gridPosition=3;
    sample.f.straight=true;
    const road=Array.from({length:41},(_,i)=>[10*i,0,0,i/5,10*i,180]);
    trainer={locked:true,index:0,before:{time:0},g:{duration:8,path:road,zones:[]}};
    if(!clearStraight(sample.f))throw Error('straight');
    road[12][5]=173;
    if(clearStraight(sample.f,2))throw Error('lift ahead');
    road[12][5]=180;
    if(clearStraight(sample.f,8))throw Error('whole phrase exceeds forecast');
    const pcm=new Float32Array(1000).fill(.2);
    pcm.fill(0,400,460);
    const restart=speechBreak({getChannelData:()=>pcm,sampleRate:1000},.63);
    if(restart<.4||restart>.46)throw Error('word break');
    const prior=current;
    current={};
    if(radioUnsafe({...sample.f,gas:0},40))throw Error('shift');
    current.liftAt=performance.now()-190;
    if(!radioUnsafe({...sample.f,gas:0},40)||!radioUnsafe({...sample.f,brake:10},40))throw Error('lift');
    current=prior;
    trainer.g.zones=[{start:5,marks:[{t:6},{},{},{t:8}]}];
    if(clearStraight(sample.f))throw Error('braking ahead');
    trainer.radioRoom=1.5;
    if(fitsRadio(1.2))throw Error('missing gap before turn');
    trainer.g.zones=[];road[4][2]=8;
    if(clearStraight(sample.f))throw Error('bend');
    trainer=null;
    for(const [kind,id] of [['lap_result','lap-test'],['fuel','fuel-test'],['position','pass-test']]){
     ws.onmessage({data:JSON.stringify({kind,id,type:'event',text:id,priority:2,ttl:18,sid:'s',
      position:3,audio:true,voice:roleVoice(voiceRole({kind})),lap:kind==='lap_result'?3:4,last_ms:107376})});
    }
    push();
   });
   await p.waitForFunction(()=>current?.id==='lap-test'&&!!node);
   await p.evaluate(()=>{window.lapEnd=current.audioEnd});
   await p.waitForFunction(()=>current?.id==='pass-test'&&!!node,null,{timeout:9000});
   const passGap=await p.evaluate(()=>{window.passEnd=current.audioEnd;if(current.voice!=='irina')throw Error('wrong spotter');return current.audioStart-lapEnd});
   await p.waitForFunction(()=>current?.id==='fuel-test'&&!!node,null,{timeout:9000});
   const fuelGap=await p.evaluate(()=>current.audioStart-passEnd);
   console.log('Speech gaps (s)',passGap,fuelGap);
   assert(passGap>=.38&&fuelGap>=.38);
   await p.evaluate(()=>node.stop());
   await p.waitForFunction(()=>!node&&raceUpdates.size===0&&outbox.length===0);
   assert(await p.evaluate(()=>['lap-test','pass-test','fuel-test'].every(id=>logs.some(e=>e.id===id&&e.phase==='end'))));
   await p.click('#raceVoice');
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
    trainer={locked:true};
    await speak({id:'pedal',text:'Тормози',priority:4,buffer:ctx.createBuffer(1,ctx.sampleRate/3,ctx.sampleRate),ttl:.18,
      cue:{key:'brake',lap:4,zone:1,target:3,lead:.4},age:0,seq:1});
    trainer=null;
   });
   assert(await p.evaluate(()=>priority===4&&lapReport.offset>0&&!lapReport.playing));
   await p.waitForFunction(()=>current?.id==='pedal'&&ctx.currentTime>current.audioStart+.015);
   assert(await p.evaluate(async()=>{
     const source=node;
     cancel(true,'stale');cancel(true,'lost');
     trainer={locked:true};
     await speak({id:'release-too-soon',text:'Отпускай',priority:4,ttl:.18,buffer:clips.short,
       cue:{key:'short',lap:4,zone:1,target:3.2,lead:.4},age:0,seq:2});
     trainer=null;
     return node===source&&current.id==='pedal';
   }));
   // A paused report gets a grace period near its deadline.
   await p.evaluate(()=>{lapReport.expires=performance.now()-1500});
   await p.waitForFunction(()=>lapReport?.playing&&!!node&&priority===2);
   await p.evaluate(async()=>{
    const b=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate);
    trainer={locked:true};
    await speak({id:'before-turn',text:'Вход',cue:{key:'in4',zone:4,lap:4,target:38,lead:.6},priority:2,ttl:1,buffer:b});
    if(current.id!=='before-turn')throw Error('blocked introduction');
    homecatRoleChange('spotterVoice','inherit');
    homecatRoleChange('engineerRole','off');
    if(current?.id!=='before-turn'||roleAllowed({kind:'fuel'}))throw Error('role isolation');
    homecatRoleChange('engineerRole','on');
    cancel();
    await speak({id:'pass-call',text:'Позиция',kind:'position',priority:2,ttl:4,buffer:b});
    await speak({id:'before-turn-2',text:'Вход',cue:{key:'in4',zone:4,lap:4,target:38,lead:.6},priority:2,ttl:1,buffer:b});
    trainer=null;
    if(current.id!=='before-turn-2')throw Error('position blocked introduction');
    cancel();
    clearInterval(pump);
    window.parked={...report,id:'parked',last_ms:sample.f.last};
    ws.onmessage({data:JSON.stringify(parked)});
    frame({...sample,state:'pause',generation:7,f:{...sample.f,frozen:true}});
   });
   await p.waitForFunction(()=>!!node&&current?.id==='parked');
   await p.evaluate(()=>node.stop());
   await p.waitForFunction(()=>!node&&!lapReport);
   await p.evaluate(()=>{
    push();
    ws.onmessage({data:JSON.stringify(parked)});
    if(lapReport)throw Error('repeated lap after reconnect');
    sample.f.finished=true;
    const result={...report,finished:true,priority:3,id:'final-lap',lap:4,ttl:30};
    ws.onmessage({data:JSON.stringify(result)});
    push();
   });
   await p.waitForFunction(()=>!!node&&current?.id==='final-lap');
   await p.evaluate(()=>{
    const source=node;
    frame({...sample,state:'menu',f:null,generation:2});
    if(node!==source||!lapReport?.playing)throw Error('finish interrupted');
    node.stop();
   });
   await p.waitForFunction(()=>!node&&!lapReport);
   await p.evaluate(()=>{
    delete sample.f.finished;
    push();window.pump=setInterval(push,50);
   });
   await p.click('#raceVoice');
   await p.waitForFunction(()=>outbox.length===0);
   assert(await p.evaluate(()=>!lapReport&&!node&&logs.some(e=>e.id==='final-lap'&&e.phase==='end')&&
    logs.some(e=>e.id==='pedal'&&e.phase==='end')&&
    logs.some(e=>e.id==='result'&&e.phase==='resume')));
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
  await p.evaluate(()=>{window.originalCoach=trainer;window.originalVoice=selector.value});
  await p.selectOption('#uiLanguage','uk');
  assert.equal(await p.innerText('#settingsTitle'),'Налаштування гонки');
  assert.equal(await p.innerText('.panelHead .apexBrand small'),'Голосовий тренер GT7');
  assert.equal(await p.isVisible('#config>summary'),false);
  assert.equal(await p.locator('.teamRole select.form-select').count(),3);
  await p.click('#findSettings');
  await p.keyboard.press('Escape');
  assert(await p.isVisible('#raceSettings'));
  assert(!await p.isVisible('#searchSettings'));
  await p.click('#findSettings');
  await p.fill('#searchField','поворот');
  await p.locator('#matches button').filter({hasText:'Робота над поворотами'}).first().click();
  assert(await p.isVisible('#coachPage'));
  assert(!await p.isVisible('#searchSettings'));
  await p.click('[aria-controls=audioPage]');
  assert.equal(await p.getAttribute('#dismissPanel','aria-label'),'Закрити налаштування');
  assert.equal(await p.inputValue('#speechLanguage'),'ru');
  assert(await p.evaluate(()=>selector.value===originalVoice&&trainer===originalCoach&&sockets.length===1));
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-uk-settings.png')});
  await p.click('[aria-controls=coachPage]');
  assert.equal(await p.textContent('#modeTitle'),'Тренування швидкості');
  await p.click('[aria-controls=racePage]');
  assert.match(await p.innerText('#strategyView'),/стратегія/);
  assert.equal(await p.innerText('#strategyEconomy button'),'Тренувати економію');
  await p.click('#strategyEconomy button');
  assert.equal(await p.getAttribute('#pitPanel [data-economy] button','aria-pressed'),'true');
  assert.equal(await p.innerText('#strategyEconomy button'),'Вимкнути економію');
  await p.click('#strategyEconomy button');
  assert.equal(await p.getAttribute('#strategyEconomy button','aria-pressed'),'false');
  await p.click('#strategyView .strategyHelp summary');
  assert.match(await p.innerText('#strategyView .strategyHelp'),/базовий план[\s\S]*другий варіант[\s\S]*третій варіант/);
  await p.click('#strategyView .strategyHelp summary');
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-uk-race.png')});
  await p.click('[aria-controls=audioPage]');
  await p.click('#backToRace');
  await p.waitForFunction(()=>raceView.q('target').textContent==='Найкраще коло');
  assert(await p.evaluate(()=>raceView.q('wheels').getAttribute('aria-label').includes('коліс')));
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-uk-dash.png')});
  await p.click('#toggle');
  await p.selectOption('#uiLanguage','ru');
  assert.equal(await p.innerText('#settingsTitle'),'Настройки гонки');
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
  await p.selectOption('#speechLanguage','uk');
  assert.equal(await p.inputValue('#engineerVoice'),'denis_uk');
  assert.equal(await p.locator('#engineerVoice option').count(),6);
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-uk.png')});
  await p.selectOption('#speechLanguage','ru');
  assert.equal(await p.inputValue('#engineerVoice'),'denis');
  await p.click('[aria-controls=coachPage]');
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-coach.png')});
  assert(await p.isChecked('#cornerEnabled'));
  assert.equal(await p.inputValue('#cornerInput'),'unknown');
  await p.selectOption('#cornerInput','gyro');
  assert.equal(await p.evaluate(()=>cornerView.input()),'gyro');
  assert(await p.isDisabled('#cornerSteering'));
  await p.evaluate(()=>cornerView.show({actual_ms:107700,total_ms:107376,rows:[
   {n:1,start_m:0,end_m:100,loss_ms:324,ms:8324,ref_ms:8000,quality:1,actual:{exit_kmh:134,pad:{trace:[[0,0,90],[50,20,10],[100,100,0]],release_ms:310,rise_ms:180}},ref:{exit_kmh:139,pad:{trace:[[0,0,100],[50,15,0],[100,95,0]],release_ms:460,rise_ms:300}},advice:'Начни тормозить чуть раньше.'}]}));
  await p.click('#cornerRows summary');
  assert.equal(await p.locator('#cornerRows .padPlot svg').count(),2);
  assert.match(await p.innerText('#cornerRows'),/0,324/);
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-corners.png')});
  await p.evaluate(()=>cornerView.clear());
  assert(await p.isChecked('#coachProgress'));
  await p.click('#coachProgress');
  assert.equal(await p.textContent('#modeTitle'),'Тренировка стабильности');
  assert.equal(await p.isVisible('#idealPanel'),false);
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-stable.png')});
  if(audio){
   await p.click('#coachStart');
   await p.waitForFunction(()=>!!trainer);
   await p.evaluate(()=>{window.activeCoach=trainer});
   assert(await p.evaluate(()=>!trainer.driver.progress));
   await p.click('#coachProgress');
   assert(await p.evaluate(()=>trainer===activeCoach&&trainer.driver.progress));
   await p.click('#coachProgress');
   assert(await p.evaluate(()=>trainer===activeCoach&&!trainer.driver.progress));
   await p.click('#backToRace');
   await p.locator('#toggle').click();
   assert(await p.evaluate(()=>!!trainer&&trainer===activeCoach&&sockets.length===1));
   await p.waitForSelector('#audioPage');
   await p.selectOption('#engineerVoice','dmitri');
   assert(await p.evaluate(()=>trainer===activeCoach&&coachPack!=='dmitri'));
   await p.evaluate(()=>frame({...sample,state:'pause',f:{...sample.f,frozen:true}}));
   await p.waitForFunction(()=>!!trainer&&!loading&&trainer!==activeCoach&&!!clips.brake);
   await p.click('#listenVoice');
   await p.waitForFunction(()=>!!node);
   assert(await p.evaluate(()=>document.getElementById('speaker').textContent.includes('ДМИТРИЙ')));
  }
  await p.click('[aria-controls=racePage]');
  assert.equal(await p.innerText('#strategyEconomy button'),'Тренировать экономию');
  assert.equal(await p.isChecked('#strategyEnabled'),false);
  await p.click('#strategyEnabled');
  assert(await p.isVisible('#strategyApply'));
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-strategy.png')});
  await p.click('#strategyEnabled');
  await p.locator('summary').filter({hasText:'Диагностика'}).last().click();
  await p.click('#vision > summary');
  assert(await p.isVisible('#visionFile'));
  await p.click('#vision > summary');
  await p.click('#rawList');
  await p.waitForSelector('#rawFiles button');
  await p.setViewportSize({width:360,height:740});
  await p.evaluate(()=>$('telemetry').scrollIntoView());
  assert(await p.evaluate(()=>$('panelBody').scrollWidth<=$('panelBody').clientWidth+1&&$('applyFormat').disabled));
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-telemetry.png')});
  await p.setViewportSize({width:390,height:844});
  await p.click('#panelTyres');
  await p.click('#back');
  await p.click('#panelHistory');
  await p.waitForSelector('#historyDialog[open]');
  await p.click('#analysisOpen');
  await p.click('#analysisRows [data-slot=a][data-index="0"]');
  await p.click('#analysisRows [data-slot=b][data-index="1"]');
  await p.click('#analysisCompare');
  await p.waitForSelector('#analysisCursor');
  await p.click('#analysisLibrary summary');
  await p.click('#analysisSave');
  await p.click('#analysisConfirm');
  await p.waitForFunction(()=>document.querySelectorAll('#analysisRefs option').length===1);
  await p.click('#analysisUse');
  await p.click('#analysisZones [data-zone="0"]');
  assert.equal(await p.inputValue('#analysisCursor'),'45');
  await p.locator('#analysisCharts [data-station="57"]').dispatchEvent('click');
  assert.equal(await p.inputValue('#analysisCursor'),'57');
  assert.match(await p.textContent('#analysisTip'),/base/);
  await p.click('#analysisUndo');
  await p.click('#analysisDelete');
  await p.waitForFunction(()=>document.querySelectorAll('#analysisRefs option').length===0);
  await p.click('#analysisLibrary summary');
  await p.click('#analysisCompare');
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-analysis.png')});
  await p.locator('#historyDialog #close').click();
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-race-menu.png')});
  assert.equal(await p.locator('#panelClassic,#layoutV6,#panelMode31,#auto31').count(),0);
  await p.click('#panelHelp');
  assert.equal(await p.locator('#displayGuide dt:visible').count(),4);
  await p.click('#dismissPanel');
  assert(await p.evaluate(()=>!raceView.host.hidden&&document.body.style.overflow==='hidden'));
  await p.evaluate(()=>{
   clearInterval(pump);
   window.view=(m=sample,age=0)=>{last=performance.now();raceView.frame(m,{locked:true,index:0,lid:'l'},guide,age)};
   sample.litres=true;sample.f.fuel=24.8;
   sample.plan={range:3.2,balance:-6.4,fill:6.4,target:9,status:'pit',pit_lap:5,source:'line'};
   const style=raceView.q('km').getRootNode().querySelector('style');
   style.textContent=style.textContent.replaceAll('env(safe-area-inset-top)','24px').replaceAll('env(safe-area-inset-bottom)','18px');
   guide.trackName='Длинное название трассы для проверки переноса текста в шапке';
   window.runView=()=>{view();raceView.cue('Отпускай тормоз',0,4,{zone:1,priority:4});view()};
   runView();window.renderTimer=setInterval(()=>view(),45)
  });
  for(const [width,height] of sizes){
   await p.setViewportSize({width,height});
   await p.evaluate(()=>{
    raceView.clear();
    view({...sample,turnTime:'≈ 12,971 с · Δ −1,189 с',approach:'Начни тормозить чуть раньше.'});
    const zone=raceView.q('zone');
    if(!zone.textContent.includes('1,189')||zone.scrollWidth>zone.clientWidth+2)throw Error('corner time clipped');
    runView();
   });
   const geometry=await p.evaluate(()=>{
    const q=raceView.q,box=k=>q(k).getBoundingClientRect();
    const main=q('km').closest('main');
    const clipped=[...main.querySelectorAll('article,header,footer,.times,.car,.target,#fuelPanel')].filter(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2);
    if(innerHeight>=740){
     for(const id of ['quickCoach','fuelPanel','toggle','menu','raceVoice','wheels']){
      const r=box(id);
      if(r.width&&(r.width<44||r.height<44))throw Error(id+' too small');
     }
    }
    return [main.scrollWidth<=main.clientWidth+1,box('name').right<=box('lap').left,box('cue').right<=innerWidth,
     q('cue').textContent,q('pace').textContent,q('delta').textContent,clipped.map(e=>e.className||e.tagName)]
   });
   assert.deepEqual(geometry,[true,true,true,'Отпускай тормоз','К эталону -6','−0.137',[]],engine.name()+' '+width+' '+JSON.stringify(geometry));
   if(capture)await p.screenshot({path:path.join(capture,engine.name()+width+'x'+height+'.png')});
  }
  await p.setViewportSize({width:390,height:844});
  assert.deepEqual(await p.evaluate(()=>['fuel','range','balance'].map(k=>raceView.q(k).textContent)),['24,8 л','3,2 кр.','−6,4 л']);
  await p.locator('#fuelPanel').click();
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-fuel.png')});
  await p.locator('#fuelBack').click();
  await p.getByLabel('Данные четырёх колёс').click();
  await p.evaluate(()=>{
   sample.grip={slip:[8,-10,0,1],flags:['normal','normal','normal','normal'],observations:2,slipReason:'straight',recheck:2};
   sample.stint={sid:'s',front:'RM',rear:'RH',stop:null,laps:4,loss:6,remaining:2};
   compounds.frame(sample);view();
  });
  assert.equal(await p.isChecked('#heatVoice'),false);
  await p.waitForFunction(()=>raceView.q('wheelGrid').textContent.includes('Скольжение'));
  for(const [width,height] of [[360,740],[390,844],[430,932]]){
   await p.setViewportSize({width,height});
   assert(await p.evaluate(()=>{const el=raceView.q('detail');return el.scrollWidth<=el.clientWidth+1}));
  }
  await p.setViewportSize({width:390,height:844});
  assert.match(await p.locator('#stint output').textContent(),/RM \/ RH.*2 кр/);
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-tyres.png')});
  await p.click('#stint summary');
  await p.locator('#stint select').first().selectOption('RS');
  assert.equal(await p.locator('#stint select').last().inputValue(),'RS');
  await p.click('#stint button');
  await p.waitForFunction(()=>raceView.q('stint').textContent.includes('Комплект принят'));
  await p.click('#stint summary');
  await p.fill('#low','60');await p.fill('#high','105');await p.getByText('Сохранить',{exact:true}).click();
  assert(await p.evaluate(()=>[0,1,2,3].every(i=>raceView.q('w'+i).dataset.state==='Прогрета')));
  await p.evaluate(()=>{
   clearInterval(renderTimer);
   const seen=[],callback=raceView.onHeat;
   raceView.onHeat=indices=>seen.push(indices);
   raceView.q('heatVoice').checked=true;
   for(let i=0;i<=110;i++){
    const f={...sample.f,seq:i,mono:100+i/10,tyres:[110,111,82,83]};
    view({...sample,f});
   }
   if(JSON.stringify(seen)!=='[[0,1]]'||!raceView.heatValid([0,1]))throw Error('Heat group '+JSON.stringify(seen));
   raceView.onHeat=callback;
   raceView.q('heatVoice').checked=false;
   raceView.q('detail').scrollTop=0;
  });
  if(capture)await p.screenshot({path:path.join(capture,engine.name()+'-hot.png')});
  await p.evaluate(()=>view({...sample,state:'pause'}));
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
  // Reloading during the voice switch aborts the in-flight WebKit audio requests.
  if(audio)await p.waitForFunction(()=>!!trainer&&!loading&&!!clips.gas&&!!clips.brake);
  await p.selectOption('#speechLanguage','uk');
  if(audio)await p.waitForFunction(()=>!!trainer&&!loading&&!!clips.gas&&!!clips.brake);
  await p.reload();
  await p.waitForSelector('#training');
  assert.equal(await p.locator('#engineerVoice').inputValue(),'irina_uk');
  assert.equal(await p.inputValue('#speechLanguage'),'uk');
  assert.equal(await p.isChecked('#coachProgress'),false);
  await p.locator('#menu').click();
  await p.waitForSelector('#racePage');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#raceSettings',{state:'hidden'});
  assert(await p.evaluate(()=>!raceView.host.hidden&&document.getElementById('live').contains(selector)));
  if(audio){
   await p.click('#quickCoach');
   await p.waitForFunction(()=>!!trainer);
   await p.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    const connection=ws,driver=trainer;
    document.onvisibilitychange();
    if(ws.readyState!==1||audioHidden()||trainer!==driver)throw Error('lost driver');
    ws.close();
    returnToRace();
    if(ws===connection||ws.readyState!==1)throw Error('no reconnect while hidden');
    backgroundVoice.click();
    document.onvisibilitychange();
    if(ws.readyState===1||radio.active)throw Error('background opt-out');
    Object.defineProperty(document,'hidden',{configurable:true,value:false});
    backgroundVoice.click();
    document.onvisibilitychange();
   });
   await p.waitForFunction(()=>ws.readyState===1&&!!trainer&&ctx.state==='running'&&enabled);
   await p.evaluate(async()=>{
    window.resumeFn=ctx.resume.bind(ctx);
    ctx.resume=()=>Promise.reject(Error('blocked'));
    await ctx.suspend();
   });
   await p.waitForSelector('#restoreSound');
   await p.evaluate(()=>{ctx.resume=resumeFn});
   await p.click('#restoreSound');
   await p.waitForFunction(()=>!blocked&&!!trainer&&ctx.state==='running');
   // Muting the speaker keeps the visual coach active, including after device changes.
   await p.evaluate(()=>{window.mutedCoach=trainer});
   await p.click('#raceVoice');
   await p.evaluate(()=>navigator.mediaDevices?.dispatchEvent(new Event('devicechange')));
   assert(await p.evaluate(()=>!enabled&&trainer===mutedCoach&&!node));
   await p.click('#quickCoach');
   assert(await p.evaluate(()=>!enabled&&!trainer));
  }
  // Registered viewer and driver tabs share cookies but never mutate each other's UI.
  const spectator=await p.context().newPage();
  spectator.on('pageerror',err=>errors.push(err.message));
  await spectator.goto('http://localhost/?race=1');
  await spectator.click('#toggle');await spectator.click('#cockpit summary');
  await spectator.selectOption('#layout29','engineer');
  await spectator.selectOption('#uiLanguage','uk');
  assert(await spectator.evaluate(()=>!enabled&&!trainer));
  await spectator.selectOption('#frequency29','120');
  await spectator.reload();
  await spectator.waitForSelector('#toggle');
  assert(await spectator.evaluate(()=>$('layout29').value==='engineer'&&document.documentElement.lang==='uk'&&
    $('frequency29').value==='120'&&!enabled&&!trainer));
  await p.click('#toggle');await p.click('#cockpit summary');
  for(const profile of ['training','endurance','engineer']){
   await p.selectOption('#layout29',profile);
   for(const lang of ['uk','ru']){
    await p.selectOption('#uiLanguage',lang);
    for(const [width,height] of sizes){
     await p.setViewportSize({width,height});
     assert(await p.evaluate(([profile,lang])=>{
      const shell=$('cockpit');
      return $('layout29').value===profile&&document.documentElement.lang===lang&&
       shell.scrollWidth<=shell.clientWidth+2&&!enabled;
     },[profile,lang]));
    }
   }
  }
  assert(await spectator.evaluate(()=>document.documentElement.lang==='uk'&&!enabled&&$('frequency29').value==='120'));
  await spectator.close();
  await p.setViewportSize({width:390,height:844});
  await p.selectOption('#layout29','training');
  // Saved profiles still have card preferences. Their handlers should keep
  // working even though users cannot open the previous controls or demo.
  assert.equal(await p.locator('#cards29:visible,#reset29:visible,#demo29:visible').count(),0);
  await p.evaluate(()=>$('cards29').querySelectorAll('input')[2].click());
  assert(!await p.isChecked('#serviceVoice'));
  assert(await p.evaluate(()=>{
   for(const e of [{kind:'fuel',priority:3},{kind:'straight',percent:0},{kind:'pit_stop'},
       {kind:'pit_entry',load:()=>{}},{kind:'tyre_life'}])queueUpdate(e);
   return !raceUpdates.size&&serviceMessage({logKind:'strategy'})&&serviceMessage({logKind:'heat'})&&
    ['coach','question','corner','lap_result','position','grid'].every(kind=>!serviceMessage({kind,logKind:kind}));
  }));
  await p.check('#serviceVoice');
  await p.evaluate(()=>queueUpdate({kind:'fuel',ttl:60}));
  assert(await p.evaluate(()=>raceUpdates.has('fuel')));
  await p.uncheck('#serviceVoice');
  assert(await p.evaluate(()=>!raceUpdates.has('fuel')));
  await p.evaluate(()=>{
   $('cards29').querySelectorAll('button')[1].click();
   $('cards29').querySelectorAll('input')[1].click();
   $('reset29').click();
  });
  const coaching=await p.evaluate(()=>logs.filter(e=>e.kind==='coach'&&e.phase==='start').length);
  await p.evaluate(()=>$('demo29').click());
  await p.waitForSelector('#showcase29[open]');
  assert(await p.evaluate(previous=>!enabled&&!strategyLive.active()&&sockets.filter(s=>s.readyState===1).length===1&&
     logs.filter(e=>e.kind==='coach'&&e.phase==='start').length===previous,coaching));
  await p.click('#leave29');await p.waitForSelector('#showcase29',{state:'hidden'});
  await p.evaluate(()=>ws.onmessage({data:JSON.stringify({source:'live',state:'menu',hz:60,stats:{}})}));
  assert(await p.evaluate(()=>!$('showcase29').open&&!enabled&&!strategyLive.active()&&
   !raceView.host.hidden&&sockets.filter(s=>s.readyState===1).length===1));
  await p.route('http://localhost/api/v1/guide',route=>route.fulfill({status:404,body:'missing'}));
  await p.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}}));
  await p.reload();await p.locator('#toggle').waitFor();
  assert.equal(await p.locator('#layoutV6').count(),0);
  assert(await p.evaluate(()=>!guide&&document.getElementById('training').hidden));
  await p.click('#toggle');await p.click('#cockpit summary');
  await p.selectOption('#layout29','endurance');
  assert(await p.evaluate(()=>$('note29').textContent.length>0));
  await p.click('#backToRace');
  await p.getByLabel('Данные четырёх колёс').click();
  await p.getByText('Сохранить',{exact:true}).click();
  assert.match(await p.locator('#notice').innerText(),/закрытия/);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'PASS',sizes);
 } finally{await browser.close()}
}
module.exports={setupPortrait,profile};
if(require.main===module)(async()=>{for(const engine of [webkit,chromium])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});

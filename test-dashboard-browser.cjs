'use strict';
// Browser regression for the live WebSocket handler. All telemetry and HTTP responses are fixtures.
const {chromium,webkit}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const {setupPortrait}=require('./test-portrait.cjs');
const sizes=[[320,568],[360,800],[390,844],[430,932],[844,390],[932,430],[768,1024],[1366,768]];
const shots=process.env.DASHBOARD_SHOTS;

function fixture(){
 const q=raceView.q,root=raceView.host.shadowRoot;
 const dash=window.dash={main:root.querySelector('main'),q};
 const course='SUGO International Racing Course',car='Toyota Prius Z Plug-in Hybrid';
 const frame={state:'running',source:'live',hz:60,age:0,stats:{},trackName:course,carName:car,litres:true};
 const instruments={car:3659,lap:4,total:8,sid:'s',lid:'l',t:33.517,speed:182,rpm:6079,gear:5,
  gas:96,brake:0,fuel:31,capacity:50,tyres:[82,101,64,81],wheelKmh:[181,180,186,182],
  last:108042,best:107376,gridPosition:5,totalCars:16};
 let seq=0;
 dash.send=(extra={},values={})=>{
  const now=performance.now();
  const f={...instruments,seq:++seq,mono:100+seq/20,...values};
  offsets=[{at:now,rtt:2,offset:now-f.mono*1000}];
  fastestTransit=Infinity;
  ws.onmessage({data:JSON.stringify({...frame,f,...extra})});
 };
 dash.run=(extra,values)=>{
  dash.stop();dash.send(extra,values);
  dash.timer=setInterval(()=>dash.send(extra,values),50);
 };
 dash.stop=()=>clearInterval(dash.timer);
 dash.mode=value=>{
  const control=$('panelMode31');
  control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));
 };
 dash.lang=value=>{
  $('uiLanguage').value=value;$('uiLanguage').dispatchEvent(new Event('change',{bubbles:true}));
 };
 dash.position=()=>['gear','km','delta'].map(id=>{
  const rect=q(id).getBoundingClientRect();
  return [rect.left+rect.width/2,rect.top+rect.height/2];
 }).flat();
 dash.stopData={id:'stop1',sid:'s',lap:4,capacity:50,active:true,done:false,added:0};
 dash.pit=(change={},values={})=>dash.run({pitStop:{...dash.stopData,...change}},
  {pitActive:true,speed:58,rpm:3290,gear:2,fuel:23.4,gas:12,...values});
 dash.drive=(from,to)=>{
  dash.stop();
  for(let i=from;i<=to;i++)dash.send({},{speed:144,t:i*.05,pos:[i*2,0,0]});
 };
 dash.run({stint:{sid:'s',setId:1,setLap:1,front:'RM',rear:'RH',condition:{
   front:100,rear:94,confidence:'high',paceLossMs:275,remaining:3.4,zones:6,laps:3,replace:false
 }}});
}
async function run(engine){
 const browser=await engine.launch();
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  p.setDefaultTimeout(8000);
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  await setupPortrait(p,true,false,{dashboard:true});
  await p.route('http://localhost/api/v1/strategy',r=>r.fulfill({json:{unit:'l',rate:5,
   plans:[{scenario:'laps',laps:8,seconds:900,stops:[{lap:4,to:35,add:11.6,compound:'RH'}]}]}}));
  const open=async()=>{
   await p.goto('http://localhost/?race=1');
   await p.locator('#toggle').waitFor();
   await p.waitForFunction(()=>!!guide&&ws?.readyState===1);
   await p.evaluate(fixture);
  };
  const expectScreen=async(screen,phase)=>{
   try{
    await p.waitForFunction(([s,ph])=>dash.main.dataset.screen===s&&(!ph||dash.main.dataset.phase===ph),[screen,phase]);
   }catch(err){
    console.error(engine.name(),screen,phase,errors,await p.evaluate(()=>[dash.main.dataset.screen,dash.main.dataset.phase,dash.q('cue').textContent]));
    throw err;
   }
  };
  const shot=async(name)=>{
   if(shots&&engine===chromium){
    const lang=await p.getAttribute('html','lang');
    await p.screenshot({path:path.join(shots,lang+'-'+name+'.png'),animations:'disabled'});
   }
  };
  const paint=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await open();
  for(const mode of ['classic','adaptive']){
   await p.evaluate(m=>dash.mode(m),mode);
   for(const lang of ['ru','uk']){
    await p.evaluate(l=>dash.lang(l),lang);
    assert.equal(await p.getAttribute('html','lang'),lang);
    for(const [width,height] of sizes){
     await p.setViewportSize({width,height});
     await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h&&matchMedia('(orientation:landscape)').matches===(w>h),[width,height]);
     // WebKit can retain the old dynamic viewport height while rotating.
     if(mode==='adaptive')await p.waitForFunction(()=>{
      const columns=innerWidth>innerHeight&&innerHeight<=570?6:innerWidth>=720?3:2;
      return Math.abs(dash.main.getBoundingClientRect().height-innerHeight)<2&&
       getComputedStyle(dash.main).gridTemplateColumns.split(' ').length===columns;
     });
     await p.waitForFunction(()=>!dash.q('gripStrip42').hidden);
     await paint();
     const failures=await p.evaluate(()=>{
      const {q}=dash,issues=[];
      const inside=(el,vertical=false)=>{
       const {left,top,right,bottom,width,height}=el.getBoundingClientRect();
       return width&&height&&left>=-1&&right<=innerWidth+1&&(!vertical||(top>=-1&&bottom<=innerHeight+1));
      };
      const host=raceView.host;
      if(document.documentElement.scrollWidth>innerWidth+1||host.scrollWidth>host.clientWidth+1)issues.push('overflow');
      for(const id of ['km','gear','quickCoach','raceVoice','toggle','menu','fuelPanel','wheels']){
       if(!inside(q(id),['km','gear'].includes(id)))issues.push(id);
      }
      if(q('km').textContent!=='182'||q('gear').textContent!=='5')issues.push('instruments');
      if(q('lapsToFinish').textContent!=='5'||!inside(q('lapsToFinish'),true))issues.push('distance');
      const strip=q('gripStrip42'),tyres=q('wheels').closest('article').getBoundingClientRect();
      const bounds=strip.getBoundingClientRect(),uk=document.documentElement.lang==='uk';
      if(!inside(strip,true)||bounds.left<tyres.left||bounds.right>tyres.right||
         bounds.bottom>tyres.bottom||bounds.top<q('w3').getBoundingClientRect().bottom-1)
         issues.push(['grip-strip',bounds.top,bounds.bottom,tyres.bottom,q('w3').getBoundingClientRect().bottom,bounds.left,bounds.right,tyres.left,tyres.right]);
      if(strip.textContent!==(uk?'Зчепл.':'Сцепл.')+' ≈ 100% / 94%')issues.push('grip-language');
      if(!q('gripStats42').textContent.includes(uk?'Втрата темпу за коло':'Потеря темпа за круг'))issues.push('grip-details');
      for(const [id,back] of [['fuelPanel','fuelBack'],['wheels','back'],['menu','dismissPanel']]){
       q(id).click();
       const close=id==='menu'?$(back):q(back),dialog=close.closest('dialog');
       if(!dialog.open||!inside(close)||dialog.scrollWidth>dialog.clientWidth+2)issues.push(id+'-modal');
       close.click();
       if(dialog.open)issues.push(id+'-close');
      }
      if(sockets.length!==1)issues.push('socket');
      return issues;
     });
     assert.deepEqual(failures,[],[engine.name(),lang,mode,width,height,failures].join(' '));
     if(mode==='adaptive'){
      await shot(width+'x'+height);
      const safe=await p.evaluate(()=>{
       const root=dash.main.getRootNode();
       // Keep the active shadow stylesheet intact across viewport rotations.
       const css=[...root.querySelectorAll('style')].find(s=>s.textContent.includes('main[data-screen]')).textContent;
       const style=document.createElement('style');
       style.textContent=css.replaceAll('env(safe-area-inset-top)','24px').replaceAll('env(safe-area-inset-bottom)','18px')
        .replaceAll('env(safe-area-inset-right)','14px').replaceAll('env(safe-area-inset-left)','14px');
       root.append(style);
       const visible=['gear','km','cue'].every(id=>{
        const r=dash.q(id).getBoundingClientRect();
        return r.width&&r.height&&r.left>=14&&r.right<=innerWidth-14&&r.top>=24&&r.bottom<=innerHeight-18;
       });
       style.remove();
       return visible;
      });
      assert(safe,'safe area '+[lang,width,height]);
     }
    }
   }
  }
  await p.setViewportSize({width:390,height:844});
  await p.evaluate(()=>{dash.lang('ru');dash.run({state:'menu',f:null})});
  await expectScreen('waiting');
  await p.evaluate(()=>dash.run({state:'waiting',f:null}));await expectScreen('waiting');
  await p.evaluate(()=>dash.run({}, {lap:1,speed:0,brake:100,gas:0}));
  await expectScreen('race');
  await p.evaluate(()=>{
   dash.q('wheels').click();dash.q('low').value='63';
   dash.pit();
  });
  await expectScreen('pit');
  assert(await p.evaluate(()=>dash.q('detail').open&&dash.q('low').value==='63'));
  await p.evaluate(()=>{dash.q('back').click();$('auto31').click()});
  await expectScreen('race');
  assert(await p.evaluate(()=>dash.q('cue').textContent==='Пит-лейн'));
  await p.evaluate(()=>$('auto31').click());
  await expectScreen('pit');
  await p.evaluate(()=>dash.run());
  await expectScreen('race');
  await p.click('#ask31');
  assert(await p.evaluate(()=>$('raceSettings').open&&$('askPanel').open));
  await p.evaluate(()=>{
   if(!$('queries').checked)$('queries').click();
   $('question').value='Сколько топлива?';
   dash.run({state:'pause'});
  });
  await expectScreen('pause');
  assert(await p.evaluate(()=>$('raceSettings').open&&$('question').value==='Сколько топлива?'));
  await p.evaluate(()=>{dash.run();$('queries').click();$('dismissPanel').click()});
  await expectScreen('race');
  await p.evaluate(()=>{dash.run({trackName:'Очень длинное название трассы '.repeat(5),carName:'Автомобиль '.repeat(10)},
    {rpm:null,gear:null,speed:null,gas:null,brake:null,fuel:null,capacity:null,tyres:[]})});
  await paint();
  assert(await p.evaluate(()=>!/(NaN|Infinity)/.test(dash.main.innerText)&&dash.q('km').textContent==='—'));
  await p.evaluate(()=>dash.run());await paint();
  for(const lang of ['ru','uk']){
   await p.evaluate(l=>dash.lang(l),lang);
   for(const [screen,meta,f] of [
    ['waiting',{state:'menu',f:null}],['race',{}],['pause',{state:'pause'}],['finish',{}, {finished:true}],
    ['delay',{age:240}],['stale',{age:850}],['offline',{state:'offline',f:null}]]){
    await p.evaluate(([m,f])=>dash.run(m,f),[meta,f]);
    await expectScreen(screen);await shot(screen);
   }
  }
  await p.evaluate(()=>{dash.stop();dash.send()});
  await expectScreen('race');await expectScreen('delay');await expectScreen('stale');
  assert(await p.evaluate(()=>dash.q('km').textContent!=='182'));
  await p.evaluate(()=>{dash.lang('ru');dash.run({}, {fuel:23.4})});
  await expectScreen('race');
  await p.evaluate(()=>{
   const config={laps:8,unit:'l',capacity:50,fuel:23.4,pace:107,reserve:1,rate:5,front:'RH',rear:'RH',
    pitEntry:.8,refuel:true,refuel_guide:true};
   dash.config=strategyView.config;
   strategyView.config=()=>config;
   strategyView.onchange();
  });
  await p.waitForFunction(()=>strategyLive.snapshot()?.validity==='valid');
  for(const lang of ['ru','uk']){
   await p.evaluate(l=>{dash.lang(l);dash.run({}, {fuel:23.4})},lang);
   await p.waitForFunction(()=>strategyLive.snapshot()?.validity==='valid');
   await expectScreen('race');
   const position=await p.evaluate(()=>dash.position());
   await p.evaluate(l=>{dash.stopData.id='stop-'+l;dash.pit()},lang);
   await expectScreen('pit','ENTRY');
   assert(await p.evaluate(()=>refuelGuide.snapshot()?.add===11.6));
   assert(await p.evaluate(()=>dash.q('distance').textContent==='35'&&dash.q('entry').textContent==='11,6'));
   await shot('pit-entry');
   const delta=await p.evaluate(prev=>Math.max(...dash.position().map((v,i)=>Math.abs(v-prev[i]))),position);
   assert(delta<=2,'Instrument shift '+delta);
   await p.evaluate(()=>dash.pit({added:2},{speed:0,gear:'N',fuel:25.4,gas:0}));
   await expectScreen('pit','SERVICE');
   assert(await p.evaluate(()=>refuelGuide.snapshot()?.add==null));
   assert(await p.evaluate(()=>dash.q('entry').textContent!=='11,6'));
   await shot('pit-service');
   await p.evaluate(()=>dash.pit({active:false,done:true,added:11.6,finalLevel:35},{fuel:35}));
   await expectScreen('pit','DONE');await shot('pit-done');
   await p.evaluate(()=>dash.pit({active:false,done:true,added:11.6,finalLevel:35},{pitActive:false,fuel:35}));
   await expectScreen('race');
  }
  await p.evaluate(()=>{strategyView.config=dash.config;strategyView.onchange();dash.lang('ru');dash.run()});
  await expectScreen('race');
  if(engine===chromium){
   await p.click('#quickCoach');
   await p.waitForFunction(()=>!!trainer&&!loading&&confirmed==='l');
  }
  assert(await p.evaluate(()=>{
   const before=trainer,connection=ws,count=sockets.length,events=logs.length;
   for(let i=0;i<100;i++)dash.mode(i%2?'adaptive':'classic');
   return trainer===before&&ws===connection&&sockets.length===count&&logs.length===events&&
    dash.q('km').textContent==='182'&&$('panelMode31').value==='adaptive';
  }));
  if(engine===chromium){
   for(const lang of ['ru','uk']){
    await p.evaluate(l=>{
     dash.stop();dash.lang(l);
     guide.path=Array.from({length:170},(_,i)=>[2*i,0,0,i*.05,2*i,144]);
     attachGuide(guide);
     dash.drive(35,45);
    },lang);
    await expectScreen('corner','APPROACH');await shot('corner-approach');
    await p.evaluate(()=>{dash.drive(46,70)});
    await expectScreen('corner','ACTION');await shot('corner-action');
    await p.evaluate(()=>{attachGuide(guide);dash.drive(85,90)});
    await expectScreen('corner','EXIT');await shot('corner-exit');
    await p.evaluate(()=>dash.pit());
    await expectScreen('pit');
    await p.evaluate(()=>dash.run());await expectScreen('race');
   }
  }
  await p.evaluate(()=>{dash.stop();ws.close()});
  await expectScreen('offline');
  await p.waitForFunction(()=>sockets.length===2&&ws.readyState===1);
  await expectScreen('offline');
  await p.evaluate(()=>dash.run({},{sid:'other',lid:'next'}));
  await expectScreen('race');
  await open();
  await expectScreen('race');
  assert(await p.evaluate(()=>$('panelMode31').value==='adaptive'&&$('auto31').checked));
  await p.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}}));
  await open();
  await p.evaluate(()=>dash.mode('adaptive'));
  await expectScreen('race');
  await p.evaluate(()=>dash.mode('classic'));
  await paint();
  assert(await p.evaluate(()=>!dash.main.dataset.screen&&dash.q('km').textContent==='182'&&sockets.length===1));
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'dashboard PASS',sizes.length*4,'layouts, 100 switches, replayed WebSocket fixtures');
 }finally{await browser.close()}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});

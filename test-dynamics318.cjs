'use strict';
const {chromium,webkit}=require('playwright-core');
const {setupPortrait}=require('./test-portrait.cjs');
const assert=require('node:assert/strict');
(async()=>{
 for(const engine of [chromium,webkit]){
  const b=await engine.launch();
  try{
   const p=await b.newPage({viewport:{width:390,height:844}});
   p.setDefaultTimeout(5000);
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await setupPortrait(p,true,true);
   await p.goto('http://localhost/');
   const ui=p.locator('#apex6');
   await ui.locator('[data-action="page1"]').click();
   await p.evaluate(()=>{
    window.dyn={longG:-.6,rightG:.5,peakLongG:.8,peakRightG:.7,source:'derived',quality:'unverified',
     surface:[{code:'asphalt'},{code:'kerb'},null,{code:1,seconds:.1,metres:2}]};
    window.sample={car:3659,lap:2,total:5,t:31,speed:152,gear:4,rpm:4900,gas:0,brake:30,tyres:[80,81,80,80],fuel:32,capacity:50,pos:[0,0,0]};
    window.tick=()=>sockets.at(-1).onmessage({data:JSON.stringify({state:'running',source:'live',hz:60,age:0,stats:{},f:{...sample,dynamics:dyn}})});
    window.pump=setInterval(tick,50);
   });
   const panel=ui.locator('#dynamicPanel');
   await panel.waitFor();
   for(const [lang,title] of [['ru','Перегрузки'],['en','G-forces'],['uk','Перевантаження']]){
    await p.evaluate(l=>{const el=document.querySelector('#uiLanguage');el.value=l;el.dispatchEvent(new Event('change',{bubbles:true}))},lang);
    await panel.getByText(title,{exact:true}).waitFor();
    assert.equal(await ui.locator('#gDot').getAttribute('cx'),'12');
    assert(Math.abs(Number(await ui.locator('#gDot').getAttribute('cy'))-14.4)<.001);
    assert.notEqual(await ui.locator('#roadWheel1').textContent(),'—');
    assert.equal(await ui.locator('#roadWheel2').textContent(),'—');
    assert.equal(await ui.locator('#roadWheel3').textContent(),'—');
    for(const [width,height] of [[390,844],[844,390]]){
     await p.setViewportSize({width,height});
     await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     assert(await ui.locator('#scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     await p.screenshot({path:'runtime/dynamics-'+engine.name()+'-'+lang+'-'+width+'.png'});
    }
   }
   await p.evaluate(()=>{dyn=null});
   await panel.waitFor({state:'hidden'});
   await p.evaluate(()=>clearInterval(pump));
   const phases=await p.evaluate(()=>{
    const root=raceView.host.shadowRoot.querySelector('#apex6').shadowRoot;
    return [{},{z:{n:1},eta:2},{z:{n:1},entered:true},{z:{n:1},entered:true,pit:true},
     {pit:true,ok:false,fresh:false},{}].map((state,i)=>{
      const f={...sample,lid:'phase'+i,dynamics:{source:'derived',quality:'unverified'}};
      raceView.apex6.frame({f,state:'running',source:'live'},{f,ok:true,fresh:true,...state},null,false);
      return root.querySelector('#cueBox').dataset.phase;
     });
   });
   assert.deepEqual(phases,['race','approach','corner','pit','offline','race']);
   assert.deepEqual(errors,[]);
   console.log(engine.name(),'dynamics OK');
  }finally{await b.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});

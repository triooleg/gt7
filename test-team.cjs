'use strict';
const assert=require('node:assert/strict');
async function run(){
 const {setupPortrait}=require('./test-portrait.cjs');
 const browser=await require('playwright-core').chromium.launch();
 try{
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:800}});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('/audio/'))requests.push(r.url())});
  await setupPortrait(page,true);
  await page.route('http://localhost/api/v1/discord',r=>r.fulfill({json:{enabled:false,online:true,delay:180,status:'off',settings:{}}}));
  await page.goto('http://localhost/');
  await page.click('#toggle');
  await page.waitForSelector('#coachVoice');
  const result=await page.evaluate(async()=>{
   const levels=[];
   for(const [role,value,voice] of [['engineer',91,'irina'],['coach',65,'lada'],['spotter',30,'dmitri']]){
    $(role+'Level').value=value;
    $(role+'Radio').checked=role!=='spotter';
    $(role+'Voice').value=voice;
    await previewRole(role);
    levels.push([Math.round(roleBus.gain.value*100),roleMix(current).radio,current?.previewRole]);
    cancel(true,'change');
   }
   const atRest=node;
   state='running';radioFrame={speed:150};
   await previewRole('coach');
   return {levels,guard:node===atRest};
  });
  assert.deepEqual(result,{levels:[[91,true,'engineer'],[65,true,'coach'],[30,false,'spotter']],guard:true});
  for(const part of ['test?voice=irina','cue-brake?voice=lada','cue-spotcheck?voice=dmitri'])
   assert(requests.some(x=>x.endsWith(part)),part);
  assert.deepEqual(errors,[]);
  console.log('Audio graph, role previews, level and in-race block PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser'))run().catch(e=>{console.error(e);process.exitCode=1});

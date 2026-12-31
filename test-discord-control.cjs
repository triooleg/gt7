'use strict';
const assert=require('node:assert/strict');
const {collect}=require('./web/discord.js');
const values={engineerVoice:'irina_uk',coachVoice:'denis',spotterVoice:'',volume:'0.75',rate:'1.15',trimBrake:'100',trimGas:'-50',
  frequency29:'60',detail29:'minimal',cornerInput:'wheel',coachLevel:'72'};
const checked=new Set(['autoReaction','radioEffect','important','cornerEnabled','discordSyncDelay','spotterRole']);
const control=id=>({value:values[id],checked:checked.has(id)});
checked.add('spotterRadio');
const store={'hc80.tyre.v1':'[40,100]','hc80.tyre.v1.front.RS':'[45,98]',
 'hc80.tyre.v1.rear.RS':'[50,10]','hc80.tyre.v1.private':'sensitive',
 'hc80.cockpit.v1.training':'sensitive','hc80.vision.profile.v1':'sensitive',pin:'sensitive',getItem(k){return this[k]}};
const picks=collect(control,true,store,true);
assert.equal(picks.coach,'1');
assert.equal(picks.coachLevel,'72');
assert.equal(picks.engineerLevel,'100');
assert.equal(picks.spotterRadio,'on');
assert.equal(picks.engineerRadio,'off');
assert.equal(picks.engineerVoice,'irina_uk');
assert.equal(picks.coachVoice,'denis');
assert.equal(picks.spotterVoice,'inherit');
assert.equal(picks.spotterRole,'on');
assert.equal(picks.engineerRole,'off');
assert.equal(picks['hc80.heatVoice.v1'],'true');
assert.equal(picks['hc80.radioBeep'],'off');
assert.equal(picks.coachProgress,'off');
assert.equal(picks.syncDelay,'on');
assert.equal(picks.trimGas,'-50');
assert.equal(picks['hc80.tyre.v1.front.RS'],'[45,98]');
assert(!('hc80.tyre.v1.rear.RS' in picks));
assert(!JSON.stringify(picks).includes('sensitive'));
assert(Object.values(picks).every(s=>typeof s==='string'));
assert.deepEqual(JSON.parse(picks['hc80.cockpit.v1.training']),
 {serviceVoice:false,frequency:60,detail:'minimal',important:true,volume:.75});
assert.equal(collect(control,false,null,false).coach,'0');
console.log('Discord control · voice, trainer, cockpit, tyre bounds and storage isolation OK');

async function run(engine){
 const browser=await engine.launch();
 try{
  const {setupPortrait}=require('./test-portrait.cjs');
  const p=await (await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:390,height:844}})).newPage();
  p.setDefaultTimeout(5500);
  const writes=[],errors=[],reads=[];
  p.on('pageerror',e=>errors.push(e.message));
  await setupPortrait(p,false,false);
  let state={enabled:false,delay:180,settings:{},online:true,status:'off'},fail=false;
  await p.route('http://localhost/api/v1/discord',async r=>{
   const req=r.request();
   if(req.method()==='POST'){
    if(fail)return r.fulfill({status:503});
    const edit=req.postDataJSON();
    writes.push(edit);
    if('recordAudio' in edit)state={...state,recordAudio:edit.recordAudio};
    else if(edit.engineerVoice)state={...state,settings:{...state.settings,...edit},voice:state.settings.engineerVoice};
    else if('enabled' in edit)state={...state,...edit,status:edit.enabled?'live':'off',actualDelay:edit.delay};
    else if(!edit.test){
     if('delay' in edit)state.delay=edit.delay;
     const {delay,...fields}=edit;
     state.settings={...state.settings,...fields};
     state.actualDelay=Math.min(450,state.delay+(state.settings.syncDelay==='on'?7:0));
     await new Promise(resolve=>setTimeout(resolve,80));
    }
   }else reads.push(req.method());
   return r.fulfill({json:state});
  });
  await p.goto('http://localhost/');
  await p.waitForSelector('#pair');
  assert.equal(reads.length,0);
  await p.fill('#pin','000000');
  await p.click('#pair form button');
  await p.click('#toggle');
  await p.click('#discordControl summary');
  await p.waitForSelector('#discordApply:enabled');
  assert(reads.includes('GET'));
  assert.equal(writes.length,0);
  await p.selectOption('#uiLanguage','uk');
  await p.waitForFunction(()=>document.getElementById('discordApply').textContent==='Увімкнути Discord');
  await p.selectOption('#speechLanguage','uk');
  await p.selectOption('#engineerVoice','lada');
  assert.equal(await p.textContent('#coachVoice option:first-child'),'Як в інженера');
  assert.equal(await p.textContent('#spotterVoice option[value=denis]'),'Денис · RU');
  assert.equal(await p.textContent('#coachVoice option[value=lada]'),'Лада · UK');
  await p.selectOption('#coachVoice','irina');
  assert(await p.isChecked('#engineerRole'));
  assert(await p.isChecked('#spotterRole'));
  await p.uncheck('#spotterRole');
  await p.click('#mixTitle');
  assert.equal(await p.textContent('#mixTitle'),'Налаштувати звук ролей');
  assert.equal(await p.inputValue('#spotterLevel'),'100');
  assert(await p.isChecked('#coachRadio'));
  await p.uncheck('#coachRadio');
  await p.evaluate(()=>{
   $('coachLevel').value='72';$('coachLevel').dispatchEvent(new Event('input'));
   window.previewRole=role=>$('mixStatus').textContent=role;
  });
  await p.click('#coachPreview');
  assert.equal(await p.textContent('#mixStatus'),'coach');
  for(const [width,height] of [[360,800],[844,390],[390,844]]){
   await p.setViewportSize({width,height});
   assert(await p.evaluate(()=>$('roleMix').scrollWidth<=$('roleMix').clientWidth+1));
  }
  await p.evaluate(()=>{
   $('discordDelay').value='230';$('discordDelay').dispatchEvent(new Event('input'));
   $('serviceVoice').checked=false;
   localStorage.setItem('test-only-private','sensitive');
  });
  await p.click('#discordApply');
  await p.waitForSelector('#discordTest:enabled');
  // The packaged Prius/SUGO guide cannot identify a remote race.
  await p.waitForFunction(()=>!!baseGuide);
  await p.evaluate(async()=>{
   const native=window.fetch;
   const f={car:99,lap:1,sid:'car99',lid:'first'};
   const sync=()=>syncRemoteReference({state:'running',source:'live'},f);
   const next=()=>new Promise(resolve=>setTimeout(resolve,10));
   const visible=()=>['trainingState','profileName','targets','sectors'].map(id=>$(id).textContent).join(' ');
   const clean=()=>{
    if(/SUGO|Prius|1:47\.376|Gr.4|2:23\.210/.test(visible())||$('targets').textContent||
       $('sectors').textContent||!$('idealPanel').hidden||!$('referenceHint').hidden)throw Error('stale profile');
   };
   let complete;
   window.fetch=async(path,init)=>{
    const q=new URL(path,location.href).searchParams;
    if(!path.includes('/training?'))return native(path,init);
    if(q.get('view')!=='1'||init.cache!=='no-store')throw Error('mutable profile lookup');
    const data={...f,trackId:'track',trackName:'Ring',reference:'ref',ms:143210,
      carName:'Gr.4',zones:[{n:1,side:'Правый',v:91}],
      ideal:{total_ms:138000,gain_ms:5210,laps:3,sections:[{n:1,ms:4000,lap:3,lap_ms:143210,reference_ms:4600}]}};
    if(q.get('lid')==='stale')await new Promise(resolve=>{complete=resolve});
    if(q.get('lid')==='mismatch')data.car=3659;
    return new Response(JSON.stringify(data));
   };
   try{
    clean();sync();await next();
    if(!visible().includes('2:23.210')||!visible().includes('Gr.4')||!visible().includes('91')||
       $('idealPanel').hidden||!$('sectors').textContent||trainer)throw Error('missing relay profile');
    f.lid='stale';sync();clean();
    f.sid='other';f.lid='mismatch';sync();await next();complete();await next();clean();
    f.lid='next';progressSwitch.checked=false;sync();await next();
    if(!$('idealPanel').hidden||$('sectors').textContent||!visible().includes('91'))throw Error('stable profile');
    syncRemoteReference({state:'menu',source:'live'},{});clean();
   }finally{window.fetch=native;progressSwitch.checked=true}
  });
  assert.equal(writes[0].settings.engineerVoice,'lada');
  assert.equal(writes[0].settings.coachVoice,'irina');
  assert.equal(writes[0].settings.coachLevel,'72');
  assert.equal(writes[0].settings.coachRadio,'off');
  assert.equal(writes[0].settings.spotterRole,'off');
  assert.equal(writes[0].settings.spotterVoice,'inherit');
  assert.equal(writes[0].settings.coach,'1');
  assert.equal(writes[0].delay,230);
  assert.equal(writes[0].settings.syncDelay,'on');
  assert.equal(await p.textContent('#discordSyncLabel'),'Автокорекція затримки');
  assert.equal(await p.textContent('#discordEarlier'),'Раніше +30 мс');
  assert.equal(JSON.parse(writes[0].settings['hc80.cockpit.v1.training']).serviceVoice,false);
  assert(!JSON.stringify(writes).includes('sensitive'));
  await p.check('#coachRadio');
  await p.evaluate(()=>{
   $('coachLevel').value='0';$('coachLevel').dispatchEvent(new Event('input'));
  });
  await p.evaluate(()=>{
   $('engineerRole').click();
   $('spotterRole').click();
   $('spotterVoice').value='denis_uk';$('spotterVoice').dispatchEvent(new Event('change'));
   $('coachVoice').value='';$('coachVoice').dispatchEvent(new Event('change'));
  });
  await p.waitForFunction(()=>!$('discordApply').disabled&&$('spotterRole').checked);
  assert.equal(state.settings.spotterVoice,'denis_uk');
  assert.equal(await p.inputValue('#coachLevel'),'0');
  assert.equal(state.settings.coachLevel,'72');
  await p.click('#discordApply');
  await p.waitForFunction(()=>!$('discordApply').disabled);
  assert.equal(state.settings.coachLevel,'0');
  assert.equal(state.settings.coachRadio,'on');
  assert.equal(await p.evaluate(()=>localStorage.getItem('coachLevel')),'72');
  assert.equal(state.settings.coachVoice,'inherit');
  assert.equal(state.settings.engineerRole,'off');
  assert.equal(state.settings.spotterRole,'on');
  assert.deepEqual(await p.evaluate(()=>['spotterRole','coachVoice'].map(id=>localStorage.getItem(id))),['off','irina']);
  await p.uncheck('#coachRole');
  await p.waitForFunction(()=>!discordRemote.coach());
  assert(!await p.isChecked('#discordCoach'));
  await p.check('#coachRole');
  await p.waitForFunction(()=>discordRemote.coach());
  await p.click('#discordEarlier');
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 267 мс');
  assert.deepEqual(writes.at(-1),{delay:260});
  await p.uncheck('#discordSyncDelay');
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 260 мс');
  assert.deepEqual(writes.at(-1),{syncDelay:'off'});
  await p.evaluate(()=>{
   $('discordEarlier').click();$('discordEarlier').click();$('discordLater').click();
  });
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 290 мс');
  assert.deepEqual(writes.at(-1),{delay:290});
  assert.equal(state.settings.syncDelay,'off');
  await p.evaluate(()=>{
   for(const value of [250,200,0]){$('discordDelay').value=value;$('discordDelay').dispatchEvent(new Event('input'))}
  });
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 0 мс');
  assert(await p.isDisabled('#discordLater'));
  assert.deepEqual(writes.at(-1),{delay:0});
  await p.evaluate(()=>{
   $('discordDelay').value=450;$('discordDelay').dispatchEvent(new Event('input'));
   $('discordSyncDelay').click();
  });
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 450 мс');
  assert(await p.isDisabled('#discordEarlier'));
  assert.deepEqual(writes.at(-1),{delay:450,syncDelay:'on'});
  await p.click('#discordTest');
  await p.waitForSelector('#discordTest:enabled');
  assert.deepEqual(writes.at(-1),{test:true});
  // Voice and delay can race each other while the previous POST is in flight.
  await p.evaluate(()=>{
   $('discordLater').click();
   $('speechLanguage').value='ru';$('speechLanguage').dispatchEvent(new Event('change'));
  });
  await p.waitForFunction(()=>$('discordStatus').textContent.includes('Денис · RU'));
  assert.deepEqual(writes.at(-2),{delay:420});
  assert.deepEqual(writes.at(-1),{engineerVoice:'denis'});
  assert(await p.isDisabled('#discordTest'));
  await p.evaluate(()=>{
   $('discordDelay').value=230;$('discordDelay').dispatchEvent(new Event('input'));
  });
  await p.waitForFunction(()=>$('discordEffective').textContent==='Застосовано 237 мс');
  assert.deepEqual(writes.at(-1),{delay:230});
  assert.equal(state.settings.engineerVoice,'denis');
  assert(await p.isDisabled('#discordTest'));
  state.voice='denis';
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.waitForSelector('#discordTest:enabled');
  await p.selectOption('#speechLanguage','uk');
  await p.waitForFunction(()=>$('discordStatus').textContent.includes('Денис · UK'));
  assert.deepEqual(writes.at(-1),{engineerVoice:'denis_uk'});
  await p.selectOption('#engineerVoice','lada');
  await p.waitForFunction(()=>$('discordStatus').textContent.includes('Лада · UK'));
  assert.deepEqual(writes.at(-1),{engineerVoice:'lada'});
  state.voice='lada';
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await p.waitForSelector('#discordTest:enabled');
  await p.click('#backToRace');
  // Another phone changed the level since this page's last poll.
  state.settings.coachLevel='67';
  await p.evaluate(()=>{
   $('discordEarlier').click();
   raceView.q('quickCoach').click();
  });
  await p.waitForFunction(()=>!discordRemote.coach());
  assert.deepEqual(writes.at(-2),{delay:260});
  assert.deepEqual(writes.at(-1),{coach:'0'});
  assert.equal(state.settings.coachLevel,'67');
  await p.evaluate(()=>{
   raceView.q('quickCoach').click();
   raceView.q('quickCoach').click();
   $('discordLater').click();
  });
  await p.waitForFunction(()=>!$('discordApply').disabled&&!discordRemote.coach());
  assert.deepEqual(writes.at(-2),{coach:'1'});
  assert.deepEqual(writes.at(-1),{coach:'0',delay:230});
  assert(!await p.evaluate(()=>enabled||trainer||loading));
  Object.assign(state.settings,{trimBrake:'300',trimGas:'300',autoReaction:'off',coachProgress:'off',
    'hc80.corners.v1.input':'wheel','hc80.tyre.v1.front.RM':'[65,90]',
    'hc80.cockpit.v1.training':JSON.stringify({serviceVoice:false,frequency:120,detail:'normal',volume:.75,important:false})});
  const count=writes.length;
  await p.reload();
  await p.waitForFunction(()=>window.discordRemote?.active());
  assert.equal(writes.length,count);
  assert.equal(await p.inputValue('#discordDelay'),'230');
  assert.equal(await p.inputValue('#spotterVoice'),'denis_uk');
  assert.equal(await p.inputValue('#coachVoice'),'');
  assert(!await p.isChecked('#engineerRole'));
  assert(!await p.isChecked('#coachRole'));
  await p.click('#raceVoice');
  await p.waitForSelector('#discordStop');
  const saved=state;
  for(const status of ['waiting','connecting','error','live']){
   state={...saved,status};
   await p.evaluate(()=>window.dispatchEvent(new Event('online')));
   await p.waitForFunction(key=>document.getElementById('discordControl').dataset.state===key,status);
   assert.equal(await p.isDisabled('#discordTest'),status!=='live');
  }
  assert.equal(writes.length,count);
  assert.equal(await p.inputValue('#trimBrake'),'300');
  assert.equal(await p.inputValue('#frequency29'),'120');
  assert(!await p.isChecked('#serviceVoice'));
  await p.evaluate(()=>$('discordApply').click());
  await p.waitForFunction(()=>!$('discordApply').disabled);
  const retained=writes.at(-1).settings;
  assert.equal(retained.trimGas,'300');
  assert.equal(retained.autoReaction,'off');
  assert.equal(retained.coachProgress,'off');
  assert.equal(retained['hc80.corners.v1.input'],'wheel');
  assert.equal(retained['hc80.tyre.v1.front.RM'],'[65,90]');
  assert.equal(JSON.parse(retained['hc80.cockpit.v1.training']).serviceVoice,false);
  for(const [width,height] of [[390,844],[360,560],[844,390]]){
   await p.setViewportSize({width,height});
   assert(await p.evaluate(()=>$('panelBody').scrollWidth<=$('panelBody').clientWidth+1));
  }
  assert(!await p.isChecked('#recordAudio'));
  for(const enabled of [true,false]){
   await p.click('#recordAudio');
   await p.waitForFunction(()=>!$('recordAudio').disabled);
   assert.equal(await p.isChecked('#recordAudio'),enabled);
   assert.deepEqual(writes.at(-1),{recordAudio:enabled});
  }
  fail=true;
  // Exercise the 503 rollback independently of WebKit's landscape scroll animation.
  const [rejectedDelay]=await Promise.all([
   p.waitForResponse(r=>r.url().endsWith('/api/v1/discord')&&r.request().method()==='POST'),
   p.locator('#discordEarlier').evaluate(button=>button.click())
  ]);
  assert.equal(rejectedDelay.status(),503);
  assert.equal(rejectedDelay.request().postDataJSON().delay,260);
  await p.waitForSelector('#discordNotice[data-error=yes]');
  assert.equal(await p.inputValue('#discordDelay'),'230');
  // A fast 503 can restore the value before Playwright's check/uncheck
  // postcondition. Verify the attempted change and its rollback separately.
  async function rejectedToggle(id,key,expected){
   const [response]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith('/api/v1/discord')&&r.request().method()==='POST'),
    p.click('#'+id)
   ]);
   assert.equal(response.status(),503);
   assert.equal(response.request().postDataJSON()[key],expected);
   await p.waitForSelector('#discordNotice[data-error=yes]');
   assert.equal(await p.isChecked('#'+id),expected==='off');
  }
  await rejectedToggle('discordSyncDelay','syncDelay','off');
  await rejectedToggle('engineerRole','engineerRole','on');
  await p.click('#discordStop');
  await p.waitForSelector('#discordNotice[data-error=yes]');
  assert(await p.evaluate(()=>discordRemote.active()));
  fail=false;
  await p.click('#discordStop');
  await p.waitForFunction(()=>!discordRemote.active());
  assert.deepEqual(writes.at(-1),{enabled:false});
  assert.equal(await p.inputValue('#spotterVoice'),'');
  assert.equal(await p.inputValue('#coachVoice'),'irina');
  assert(await p.isChecked('#engineerRole'));
  assert(!await p.isChecked('#spotterRole'));
  const workerWrites=writes.length,workerReads=reads.length;
  assert.equal(await p.inputValue('#coachLevel'),'72');
  assert(!await p.isChecked('#coachRadio'));
  await p.addInitScript(()=>{window.homecatRelay=true});
  await p.reload();
  await p.waitForFunction(()=>sockets.length===1&&ws?.readyState===1);
  assert(await p.evaluate(()=>raceView.host.hidden));
  assert(await p.evaluate(()=>!window.discordRemote&&document.getElementById('discordControl').hidden));
  assert.equal(writes.length,workerWrites);
  assert.equal(reads.length,workerReads);
  assert.deepEqual(errors,[]);
  console.log(engine.name(),'Discord control PASS');
 }finally{await browser.close()}
}
if(process.argv.includes('--browser')){
 const {chromium,webkit}=require('playwright-core');
 (async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});
}

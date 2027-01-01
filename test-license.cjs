'use strict';
// Local synthetic licensing checks only. Never contact the public issuer.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const html=readFileSync(__dirname+'/web/index.html','utf8');
const app=readFileSync(__dirname+'/web/app.js','utf8');
for(const id of ['licenseScreen','licenseCard','licenseCode','licenseStatus','activateLicense']){
  assert.equal(html.split('id="'+id+'"').length,2,'One control: '+id);
}
assert.match(html,/<input id="licenseCode" type="password"[^>]*autocomplete="off"/);
assert.match(app,/fetch\(api\+'license',\{method:'POST',cache:'no-store',redirect:'error'/);
// The survey is a user-followed link. Activation and serial requests stay local.
assert.match(app,/link\.href='https:\/\/ap-radio\.yoleotard\.com\/beta\?lang='/);
assert(!app.replace("link.href='https://ap-radio.yoleotard.com/beta?lang='","").includes('ap-radio.yoleotard.com'));
assert.match(app,/fetch\(api\+'license\/serial'/);
console.log('Local license activation endpoint and controls OK');

async function run(engine){
  const {setupPortrait}=require('./test-portrait.cjs');
  const browser=await engine.launch();
  try{
    const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    p.setDefaultTimeout(5000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await setupPortrait(p,true);
    let license={allowed:true,status:'trial',expires_at:Math.floor(Date.now()/1000+86400*31),failures:0,success:true};
    let reads=0,posted=0,source='live';
    const fake='AR-'+Array(6).fill('TEST2').join('-');
    await p.route('http://localhost/api/v1/status',r=>r.fulfill({json:{license,source,voices:{denis:'Денис'}}}));
    await p.route('http://localhost/api/v1/license',r=>{
      if(r.request().method()==='POST'){
        ++posted;
        assert.equal(r.request().postDataJSON().code,fake);
        if(posted===2)license={...license,status:'active',allowed:true,success:true,failures:0};
        return r.fulfill({json:{...license,success:posted===2,message:'Неверный код лицензии.'}});
      }
      reads++;return r.fulfill({json:license});
    });
    await p.route('http://localhost/api/v1/discord',r=>r.fulfill({json:{enabled:false,online:true,status:'off',settings:{}}}));
    await p.goto('http://localhost/');
    await p.waitForFunction(()=>sockets.length===1);
    await p.evaluate(()=>openPanel('systemPage','#installBtn'));
    await p.waitForSelector('#racePage #installBtn');
    await p.click('#installBtn');
    assert(await p.isVisible('#installHelp'));
    assert.equal(await p.getAttribute('#installHelp a','href'),'https://ap-radio.yoleotard.com/#phone');
    await p.evaluate(()=>{
      const install=new Event('beforeinstallprompt',{cancelable:true});
      install.prompt=async()=>{window.installCount=(window.installCount||0)+1};
      install.userChoice=Promise.resolve({outcome:'accepted'});
      dispatchEvent(install);
    });
    assert.equal(await p.evaluate(()=>window.installCount),undefined);
    await p.click('#installBtn');
    await p.evaluate(()=>dispatchEvent(new Event('appinstalled')));
    await p.waitForSelector('#installation #installBtn:disabled');
    assert.equal(await p.evaluate(()=>window.installCount),1);
    assert(await p.evaluate(()=>ApexControls.reveal('#licenseCard')));
    await p.waitForSelector('#licenseCode');
    assert.match(await p.textContent('#licenseStatus'),/30 (дней|днів)/);
    assert.equal(await p.evaluate(()=>$('licenseCard').scrollWidth<=$('licenseCard').clientWidth),true);
    await p.evaluate(()=>{const l=$('uiLanguage');l.value='uk';l.dispatchEvent(new Event('change',{bubbles:true}))});
    assert.match(await p.textContent('#licenseStatus'),/Пробний період · 30 днів/);
    license={...license,status:'warning',failures:2};
    await p.evaluate(()=>refreshLicense());
    assert.match(await p.textContent('#licenseStatus'),/2\/3/);
    assert.equal(await p.evaluate(()=>ws.readyState),1);
    license={...license,status:'unconfirmed',allowed:false,failures:3};
    await p.evaluate(()=>ws.close());
    await p.waitForSelector('#licenseScreen #licenseCode');
    await p.waitForTimeout(1400);
    assert.equal(await p.evaluate(()=>sockets.length),1);
    assert.equal(reads,2);
    assert.match(await p.textContent('#licenseStatus'),/тричі/);
    await p.setViewportSize({width:844,height:390});
    await p.fill('#licenseCode',fake);await p.click('#activateLicense');
    await p.waitForFunction(()=>$('licenseResult').textContent.includes('Неправильний код'));
    assert.equal(await p.inputValue('#licenseCode'),'');
    assert.equal(await p.evaluate(key=>JSON.stringify(localStorage).includes(key),fake),false);
    license={...license,status:'expired'};
    await p.reload();await p.waitForSelector('#licenseScreen #licenseCode');
    assert.match(await p.textContent('#licenseStatus'),/Термін/);
    assert.equal(await p.evaluate(()=>sockets.length),0);
    await p.setViewportSize({width:320,height:568});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=320),true);
    await p.fill('#licenseCode',fake);await p.click('#activateLicense');
    await p.waitForFunction(()=>sockets.length===1);
    assert.equal(posted,2);
    assert.match(await p.textContent('#licenseStatus'),/активна/);
    source='demo';license={...license,status:'expired',allowed:false};
    await p.reload();await p.waitForFunction(()=>sockets.length===1);
    assert.equal(await p.evaluate(()=>$('licenseCard').hidden),true);
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'license panel, localization, expiry, retry, activation, reload and demo OK');
  }finally{await browser.close()}
}
if(process.argv.includes('--browser')){
  const {chromium,webkit}=require('playwright-core');
  (async()=>{for(const engine of [chromium,webkit])await run(engine)})().catch(e=>{console.error(e);process.exitCode=1});
}

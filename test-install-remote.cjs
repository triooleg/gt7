'use strict';
const {chromium,webkit}=require('playwright-core');
const {setupPortrait}=require('./test-portrait.cjs');
const assert=require('node:assert/strict');
const test=require('node:test');
const ua='Mozilla/5.0 (Linux; Android 14) Chrome/128 Mobile';
for(const engine of [chromium,webkit])test(engine.name()+' · remote installation',async()=>{
 const browser=await engine.launch();
 try{
  const p=await browser.newPage({userAgent:ua,viewport:{width:360,height:720}});
  p.setDefaultTimeout(5000);
  await setupPortrait(p,true);
  await p.goto('http://localhost/');
  const action=id=>p.locator('#apex6 [data-action="'+id+'"]');
  await action('quick').click();
  await action('install').click();
  await p.locator('#installHelp').waitFor();
  await p.evaluate(()=>dispatchEvent(new Event('appinstalled')));
  assert(await p.isDisabled('#installBtn'));
  assert(await p.isVisible('#installBtn'));
  for(const native of [false,true]){
   const page=await browser.newPage({userAgent:ua+(native?' ApexRadioRemote/1':''),viewport:{width:360,height:720}});
   await page.route('**/*',r=>{
    const pathname=new URL(r.request().url()).pathname;
    if(pathname==='/manifest.webmanifest')return r.fulfill({headers:{'X-Apex-Https-Port':'8788','X-Apex-CA-Available':'1'},body:''});
    if(pathname==='/install.js')return r.fulfill({path:'web/install.js'});
    return r.fulfill({contentType:'text/html',body:'<html lang="uk"><body><aside id="installation" hidden><button id="installBtn"></button><div id="installHelp" hidden></div></aside><script src="/install.js"></script></body></html>'});
   });
   await page.goto('http://192.168.1.50:8787/?private=ignore#session');
   assert.equal(await page.isDisabled('#installBtn'),native);
   if(native)continue;
   await page.click('#installBtn');
   const link=await page.getAttribute('a.installPrimary','href');
   assert(link.startsWith('intent://remote?url=http%3A%2F%2F192.168.1.50%3A8787#Intent;scheme=apexradio;package=com.apexradio.gt7;'));
   assert(!/private|session/.test(link));
   await page.waitForSelector('a[href="/api/v1/installation/ca.crt"]');
   assert.equal(await page.getAttribute('a[href^="https://192."]','href'),'https://192.168.1.50:8788/');
   for(const lang of ['ru','en','uk']){
    await page.evaluate(l=>document.documentElement.lang=l,lang);
    assert((await page.textContent('#installBtn')).length>10);
   }
  }
 }finally{await browser.close()}
});

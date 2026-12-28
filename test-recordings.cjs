'use strict';
const assert=require('node:assert/strict');
const {status,remove}=require('./web/recordings.js');
const track={id:'race-12',ended:'done',audioBytes:5*1024**2};
const api='/api/v1/',file=api+'sessions/'+track.id+'/audio';
async function check(){
 assert.equal(status(track),'');
 assert.equal(status({...track,ended:null,audioActive:true}),'Идёт запись');
 assert.equal(status({...track,audioActive:true}),'Подготовка файла');
 for(const audioBytes of [0,null,-1,undefined])assert.equal(status({...track,audioBytes}),'Записи нет');
 assert(status({...track,ended:null}));
 assert.equal(await remove(file,async(url,opts)=>{
  assert.equal(url,file);
  assert.deepEqual(opts,{method:'DELETE',cache:'no-store',credentials:'same-origin',redirect:'error'});
  return {ok:true,json:async()=>({ok:true})};
 }),'Запись удалена');
 assert.equal(await remove(file,async()=>({status:404})),'Запись уже недоступна');
 for(const result of [{ok:false,status:403},{ok:false,status:409},{ok:true,json:async()=>({ok:false})}]){
  await assert.rejects(remove(file,async()=>result));
 }
}
async function browser(){
 const {chromium}=require('playwright-core');
 const engine=await chromium.launch();
 const calls=[];
 let polls=0;
 const server=require('node:http').createServer((req,res)=>{
  if(req.url===api+'sessions?id='+track.id){
   res.writeHead(200,{'Content-Type':'application/json'});
   return res.end(JSON.stringify([{...track,audioActive:++polls===1}]));
  }
  if(req.url===file){
   calls.push(req.method);
   if(req.method==='GET'){
    res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Disposition':'attachment; filename="race.mp3"'});
    return res.end('ID3');
   }
   res.writeHead(calls.length===2?409:200,{'Content-Type':'application/json'});
   return res.end('{"ok":true}');
  }
  res.writeHead(200,{'Content-Type':'text/html'});
  res.end('<meta name="viewport" content="width=device-width"><dialog id="historyDialog"><div id="list"><div></div></div></dialog>');
 });
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const page=await engine.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  for(const sheet of ['style','remote','recordings'])await page.addStyleTag({path:'web/'+sheet+'.css'});
  for(const script of ['locale','uk','data-usage','recordings'])await page.addScriptTag({path:'web/'+script+'.js'});
  await page.evaluate(({track,api})=>{
   localStorage.setItem('uiLanguage','uk');
   HomecatLocale.start(document.createDocumentFragment());
   document.querySelector('dialog').showModal();
   raceAudioControls(document.querySelector('#list div'),{...track,audioActive:true,audioBytes:0},api);
  },{track,api});
  const panel=page.locator('.race-audio'),link=panel.locator('a'),button=panel.locator('button');
  assert.equal(await panel.locator('[role=status]').textContent(),'Підготовка файлу');
  await link.waitFor({timeout:8000});
  assert.equal(polls,2);
  assert.equal(await link.textContent(),'Завантажити MP3');
  assert.equal(await panel.locator('[role=status]').textContent(),'5 МіБ');
  for(const [width,height] of [[390,844],[844,390],[320,620]]){
   await page.setViewportSize({width,height});
   assert(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth&&p.getBoundingClientRect().right<=innerWidth));
   for(const control of [link,button])assert((await control.boundingBox()).height>=44);
  }
  const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
  assert(download.suggestedFilename().endsWith('.mp3'));
  assert.equal(await download.failure(),null);
  page.once('dialog',d=>d.dismiss());
  await button.click();
  assert.deepEqual(calls,['GET']);
  page.on('dialog',d=>d.accept());
  await button.click();
  await panel.locator('[role=alert]').waitFor();
  assert(await button.isEnabled());
  await button.click();
  await button.waitFor({state:'detached'});
  assert.equal(await link.count(),0);
  assert.equal(await panel.locator('[role=status]').textContent(),'Запис видалено');
  assert.deepEqual(calls,['GET','DELETE','DELETE']);
 }finally{server.close();await engine.close()}
}
(async()=>{
 await check();
 if(process.argv.includes('--browser'))await browser();
 console.log('MP3 recording controls PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

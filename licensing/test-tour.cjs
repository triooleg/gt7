const {chromium,webkit}=require('playwright-core'),fs=require('fs'),assert=require('assert/strict');
(async()=>{
 for(const engine of [chromium,webkit]){
 const b=await engine.launch();
 try{
 for(const lang of ['uk','en']){
 const p=await b.newPage({viewport:{width:1360,height:960},reducedMotion:'reduce'});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.message.slice(0,80))});
 p.setDefaultTimeout(4000);
 const loc=x=>p.locator(x),txt=JSON.parse(fs.readFileSync('licensing/strings.json'));
 const html=fs.readFileSync('licensing/public.html','utf8').replace('<!--PHOTO_VIEW-->',fs.readFileSync('licensing/lightbox.html','utf8')).replace(/\{\{(\w+)\}\}/g,(_,k)=>txt[k][lang]);
 await p.route('**/*',r=>{
 const path=new URL(r.request().url()).pathname;
 if(path==='/')return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
 if(path.startsWith('/media/')&&fs.existsSync('licensing'+path))return r.fulfill({path:'licensing'+path});
 return r.fulfill({json:{}});
 });
 await p.goto('http://localhost/#remote-tour');
 await loc('#remote-tour').scrollIntoViewIfNeeded();
 const pause=loc('#tourPlay');
 await p.waitForFunction(()=>document.querySelector('.tourData text')?.textContent);
 assert((await pause.innerText()).includes('▶'));
 const auto=loc('#tourAuto');
 assert.equal(await auto.getAttribute('aria-pressed'),'false');
 assert(await p.evaluate(()=>getComputedStyle(document.querySelector('#tour-title')).fontSize===
  getComputedStyle(document.querySelector('#team h2')).fontSize));
 await auto.click();
 assert.equal(await auto.getAttribute('aria-pressed'),'true');
 const moving=await loc('#demo-track .tourData').innerHTML();
 await p.waitForTimeout(250);
 assert.notEqual(await loc('#demo-track .tourData').innerHTML(),moving);
 await p.mouse.move(1,1);
 const started=Date.now();
 await loc('#demo-driver').waitFor({state:'visible',timeout:5500});
 assert(Date.now()-started>=2600);
 await pause.click();
 await loc('.tourBar [data-view]').first().click();
 assert.equal(await auto.getAttribute('aria-pressed'),'false');
 for(let i=0;i<4;i++){
  await loc('.tourBar [data-view]').nth(i).click();
  await p.waitForFunction(()=>document.querySelector('.tourScene:not([hidden]) img').naturalWidth>0);
  assert.equal(await loc('.tourScene:visible .tourLine').count(),4);
  await loc('.tourScene:visible .tourLine').nth(1).click();
  assert.equal(await loc('.tourScene:visible .lit').getAttribute('data-point'),'2');

 }
 await loc('.tourBar [data-view]').nth(1).click();
 await pause.click();await p.mouse.move(1,1);const hud=loc('.tourScene:visible .tourData');
 const start=await hud.innerHTML();await p.waitForFunction(initial=>document.querySelector('#demo-driver .tourData').innerHTML!==initial,start);
 await pause.click();const end=await hud.innerHTML();await p.waitForTimeout(200);assert.equal(await hud.innerHTML(),end);
 await loc('.tourScene:visible img').click();await loc('#photo-view[open]').waitFor();await p.keyboard.press('Escape');
 for(const width of [320,390,820]){
 await p.setViewportSize({width,height:844});
 assert(!await pause.isVisible());
 assert.equal(await loc('.tourBar [data-view]').first().evaluate(e=>getComputedStyle(e).fontSize),'0px');
 await loc('.tourBar [data-view]').nth(2).click();
 await loc('.demoLap').click();await loc('#demo-review').waitFor();
 assert(await loc('#remote-tour').evaluate(e=>e.scrollWidth<=e.clientWidth+1));

 }
 const swipe=async(dx,dy)=>loc('.tourScene:visible').evaluate((el,[dx,dy])=>{
  for(const type of ['touchstart','touchend']){
   const event=new Event(type,{bubbles:true});
   event.touches=[{clientX:150,clientY:200}];
   event.changedTouches=[{clientX:150+dx,clientY:200+dy}];
   el.dispatchEvent(event);
  }
 },[dx,dy]);
 await p.emulateMedia({reducedMotion:'no-preference'});
 await p.waitForFunction(()=>document.querySelector('#tourAuto').getAttribute('aria-pressed')==='true');
 await swipe(-100,8);assert(await loc('#demo-track').isVisible());
 const track=loc('#demo-track .tourData');
 const first=await track.innerHTML();
 await p.waitForFunction(previous=>document.querySelector('#demo-track .tourData').innerHTML!==previous,first);
 assert.equal(await auto.getAttribute('aria-pressed'),'false');
 assert(await loc('#demo-track .tourScreen svg').isVisible());
 assert(await loc('#demo-track figure + .tourBar').isVisible());
 await swipe(-20,120);assert(await loc('#demo-track').isVisible());
 await swipe(100,5);assert(await loc('#demo-review').isVisible());
 assert(!await loc('#photo-view').isVisible());
 assert.deepEqual(errors,[]);console.log(engine.name(),lang,'OK');
 }
 }finally{await b.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});

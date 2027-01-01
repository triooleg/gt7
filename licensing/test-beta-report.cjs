const {chromium,webkit}=require('playwright-core'),fs=require('fs'),assert=require('node:assert/strict');
(async()=>{
 const strings=JSON.parse(fs.readFileSync('licensing/strings.json'));
 for(const engine of [chromium,webkit]){
  const b=await engine.launch();
  try{for(const lang of ['uk','en']){
   const p=await b.newPage({viewport:{width:390,height:850}});
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   const rows=Array.from({length:23},(_,i)=>({serial:'private-'+i,submitted:1700000000,platform:i<20?'windows':'android',lang,expiry:1800000000,license_id:i,answers:['2','2','3','1','1','2',i<20?'1':'4','<img onerror=alert()> Feedback '+i,'v2']}));
   const html=fs.readFileSync('licensing/admin.html','utf8').replace(/\{\{(\w+)\}\}/g,(_,k)=>strings[k][lang]);
   await p.route('http://localhost/**',r=>{
    const u=new URL(r.request().url()),n=Number(u.searchParams.get('page'));
    return u.pathname==='/api/beta'?r.fulfill({json:{total:rows.length,rows:rows.slice(n*20,n*20+20)}}):r.fulfill({body:html,contentType:'text/html'});
   });
   await p.goto('http://localhost/');
   await p.evaluate(()=>{document.getElementById('desk').hidden=false;token='test'});
   await p.click('#betaTitle',{timeout:3000});
   await p.waitForSelector('#betaSummary progress',{timeout:3000});
   assert.equal(await p.locator('#betaSummary progress').count(),36);
   assert.match(await p.innerText('#betaSummary'),/20 \/ 23/);
   await p.selectOption('#betaPlatform','android');
   await p.waitForSelector('#betaSave:visible',{timeout:3000});
   assert.match(await p.innerText('#betaSummary'),/0 \/ 3/);
   assert.equal(await p.locator('#betaSummary img').count(),0);
   const [d]=await Promise.all([p.waitForEvent('download',{timeout:4000}),p.click('#betaSave')]);
   const txt=fs.readFileSync(await d.path(),'utf8');
   assert(txt.includes('Feedback 22')&&!txt.includes('private-')&&!txt.includes('Feedback 18'));
   assert.deepEqual(errors,[]);await p.close();console.log(engine.name(),lang,'OK')
  }}finally{await b.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1})

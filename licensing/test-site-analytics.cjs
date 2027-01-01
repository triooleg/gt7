// Offline checks. Intercept every request, including the Google tag.
const {chromium,webkit}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
  const base='https://ap-radio.yoleotard.com/';
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch();
    try{
      const page=await browser.newPage({viewport:{width:360,height:760}});
      const tags=[];
      await page.route('**/*',route=>{
        const u=new URL(route.request().url());
        if(u.hostname==='www.googletagmanager.com'){
          tags.push(u.pathname);
          return route.fulfill({contentType:'text/javascript',body:''});
        }
        if(u.pathname==='/media/traffic.js')return route.fulfill({path:'licensing/media/traffic.js'});
        if(u.pathname==='/'){
          const html=fs.readFileSync('licensing/public.html','utf8').replace(/\{\{(\w+)\}\}/g,(_,k)=>strings[k].uk);
          return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
        }
        return route.fulfill({json:{}});
      });
      const strings=JSON.parse(fs.readFileSync('licensing/strings.json','utf8'));
      await page.goto(base+'?lang=uk&private=neverSend#serial=neverSend');
      assert(await page.locator('#gaNotice').isVisible());
      assert.equal(tags.length,0);
      await page.click('#gaNo');
      await page.reload();
      assert(await page.locator('#gaNotice').isHidden());
      assert.equal(tags.length,0);
      await page.locator('#gaChoice').check();
      await page.waitForFunction(()=>window.dataLayer?.length>=4);
      await page.evaluate(()=>{
        document.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()},true);
        for(const x of ['.apk','.exe'])document.querySelector('a[href$="'+x+'"]').click();
      });
      const calls=await page.evaluate(()=>window.dataLayer.map(x=>Array.from(x)));
      assert(!JSON.stringify(calls).includes('neverSend'));
      const beforeInit=calls.slice(0,calls.findIndex(c=>c[0]==='js'));
      for(const [key,value] of Object.entries({cookie_prefix:'apex',cookie_domain:'ap-radio.yoleotard.com',page_location:base+'?lang=uk'})){
        assert(beforeInit.some(c=>c[0]==='set'&&c[1]===key&&c[2]===value));
      }
      assert.deepEqual(calls.filter(c=>c[0]==='event').map(c=>c[1]),['page_view','download_android','download_windows']);
      assert.deepEqual(tags,['/gtag/js']);
      await page.locator('#gaChoice').click();
      await page.waitForFunction(()=>!window.dataLayer);
      assert.equal(tags.length,1);
      console.log(engine.name(),'consent, refusal, redaction and download events OK');
    }finally{await browser.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1});

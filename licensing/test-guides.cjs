// Run after python -B licensing/hosting/build.py. All browser requests stay local.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {chromium, webkit} = require('playwright-core');

const base = 'https://ap-radio.yoleotard.com';
const slugs = ['android', 'windows', 'telemetry', 'voice-coach', 'lap-analysis'];
const languages = ['uk', 'en'];
const php = fs.readFileSync(path.join(__dirname, '../runtime/hostpack/index.php'), 'utf8');
const pages = new Map();
for (const [, key, gzip] of php.matchAll(/'(\/[a-z-]+(?:uk|en))'=>'([A-Za-z0-9+/=]+)'/g)) {
  const html = zlib.gunzipSync(Buffer.from(gzip, 'base64')).toString('utf8');
  pages.set(key, html.replaceAll('__NONCE__', 'offlineGuideTest'));
}
for (const slug of slugs) for (const lang of languages) {
  assert(pages.has('/' + slug + lang), 'Rebuild the PHP host pack for ' + slug + ' ' + lang);
}

async function run(browser, viewport) {
  const context = await browser.newContext({viewport, reducedMotion:'reduce', serviceWorkers:'block'});
  const errors = [];
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = url.pathname;
      if (url.origin === base) {
        const body = pages.get(file + url.searchParams.get('lang'));
        if (body) return route.fulfill({body, contentType:'text/html; charset=utf-8'});
        if (file === '/api/visit') return route.fulfill({status:204});
        if (file === '/icon-192.png' || /^\/media\/[a-z0-9-]+\.(png|jpg|webp|js|wav)$/.test(file)) {
          const source = path.join(__dirname, file);
          if (fs.existsSync(source)) return route.fulfill({path:source});
        }
      }
      errors.push('Unexpected request before consent: ' + url.origin + file);
      return route.abort();
    });
    const p = await context.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', error => errors.push(error.message));
    for (const slug of slugs) {
      await p.goto(base + '/' + slug + '?lang=uk');
      for (const lang of languages) {
        const url = base + '/' + slug + '?lang=' + lang;
        const next = base + '/' + slug + '?lang=' + (lang === 'uk' ? 'en' : 'uk');
        const loc = selector => p.locator(selector);
        assert.equal(p.url().split('#')[0], url);
        assert.equal(await loc('html').getAttribute('lang'), lang);
        assert.equal(await loc('h1').count(), 1);
        assert.equal(await loc('link[rel=canonical]').getAttribute('href'), url);
        assert.equal(await loc('meta[property="og:url"]').getAttribute('content'), url);
        assert.equal(await loc('link[rel="alternate"][hreflang]').count(), 3);
        assert((await loc('meta[name=description]').getAttribute('content')).trim());
        assert((await p.title()).includes('GT7') || (await p.title()).includes('Gran Turismo'));
        const schema = JSON.parse(await loc('script[type="application/ld+json"]').first().textContent());
        assert.equal(schema['@context'], 'https://schema.org');
        assert.equal(await loc('#locale').evaluate(a => a.href.split('#')[0]), next);
        assert.equal(await loc('main details').count(), 3);
        if (await loc('#gaNotice').isVisible()) await loc('#gaNo').click();
        if(process.env.GUIDE_PREVIEW && lang==='uk' && slug==='voice-coach' && browser.browserType().name()==='chromium')
          await p.screenshot({path:'runtime/guide-preview-'+viewport.width+'.png'});
        const figure = loc('main figure img').first();
        await figure.scrollIntoViewIfNeeded();
        await p.waitForFunction(() => {
          const images = Array.from(document.querySelectorAll('main figure img'));
          return images.length > 0 && images.every(i => i.complete && i.naturalWidth > 0);
        });
        await figure.click();
        await loc('#photo-view[open]').waitFor();
        await p.waitForFunction(() => document.querySelector('#photo-view img').naturalWidth > 0);
        assert((await loc('#photo-caption').innerText()).trim());
        await loc('#photo-view button').click();
        await loc('#photo-view').waitFor({state:'hidden'});
        for (const summary of await loc('main details summary').all()) await summary.click();
        assert.equal(await loc('main details[open]').count(), 3);
        const width = await p.evaluate(() => document.documentElement.scrollWidth);
        assert(width <= viewport.width + 1, url + ' overflow: ' + width + ' / ' + viewport.width);
        assert.deepEqual(errors, [], url);
        if (lang === 'uk') {
          await loc('#locale').click();
          await p.waitForURL(u => u.href.split('#')[0] === next);
          await p.waitForLoadState('load');
        }
      }
      console.log(browser.browserType().name(), viewport.width, slug, 'uk/en OK');
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const viewport of [{width:390,height:844}, {width:1440,height:960}]) {
        await run(browser, viewport);
      }
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

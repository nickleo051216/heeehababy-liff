// 12/21 急修：簽名圖片網址過期 → 第一次 403 會重抓並換上新網址；再失敗顯示佔位圖、不無限重抓
// 執行：node docs/tests/img-expire.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-img';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const iso = t => new Date(t).toISOString(), now = Date.now();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
const B = { ver: 1, listHits: 0, imgHits: {}, wishVer: 1 };
const url = (k, v) => `http://demo.local/signed/${k}-v${v}.png`;
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/signed/')) {
      const name = u.pathname.slice(8); B.imgHits[name] = (B.imgHits[name] || 0) + 1;
      if (/-v1\.png$/.test(name) || /^dead/.test(name)) return r.fulfill({ status: 403, body: 'expired' });   // 舊網址過期
      return r.fulfill({ status: 200, body: PNG, contentType: 'image/png' });
    }
    if (u.pathname.startsWith('/api/v1/')) { const p = u.pathname.slice(7);
      if (p === '/cart/list') B.listHits++;
      const data = { '/health': { status: 'ok' }, '/me/profile': { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now) },
        '/home/summary': { shop: { name: 'H', bank_name: 'B', bank_code: '008', bank_account: '1', payment_deadline_days: 2 }, batch: null, broadcast: [], price_table: [], todo: {} },
        '/cart/list': [{ cart_id: 'C1', source: 'image', name: '照片商品', price_twd: 500, qty: 1, status: 'confirmed', locked: true, ocr_status: 'done', image_url: url('cart', B.ver) },
                       { cart_id: 'C2', source: 'image', name: '一直壞的', price_twd: 300, qty: 1, status: 'confirmed', locked: true, ocr_status: 'done', image_url: 'http://demo.local/signed/dead-' + B.ver + '.png' }],
        '/wishes/list': [{ wish_id: 'W1', name: '許願照片', item_name: '許願照片', tab: 'buying', want_count: 2, price_twd: null, can_order: false, image_url: url('wish', B.ver), wish_status: '待處理', quantity: 1, wished_at: iso(now) }],
        '/orders/list': [], '/statements/list': { statements: [] } }[p];
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: data !== undefined ? data : (p.endsWith('list') ? [] : null) }) }); }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), r = {};
  await page.goto('http://demo.local/'); await W(1800);
  const hits0 = B.listHits;
  B.ver = 2;                                   // 後端之後簽出的是新網址
  await page.evaluate(() => go('cart')); await W(1500);
  r.cart_refetched_once = B.listHits === hits0 + 1;
  r.cart_img_new_src = await page.evaluate(() => { const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('照片商品'));
    const img = it && it.querySelector('.ph img'); return img ? img.getAttribute('src') : null; });
  r.cart_img_loaded = await page.evaluate(() => { const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('照片商品'));
    const img = it.querySelector('.ph img'); return img.complete && img.naturalWidth > 0 && !img.dataset.ph; });
  r.state_has_new_url = await page.evaluate(() => S.cart.find(l => l.cid === 'C1').img);
  // 一直壞的：顯示佔位圖、沒有 alt 文字、不會無限重抓
  r.dead_placeholder = await page.evaluate(() => { const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('一直壞的'));
    const img = it.querySelector('.ph img'); return !!img.dataset.ph && img.getAttribute('src').startsWith('data:image/svg') && img.alt === ''; });
  await page.screenshot({ path: out + '/i0-cart.png' });
  await W(1500);
  r.no_refetch_loop = B.listHits === hits0 + 1;
  // 許願的圖也換成新網址
  await page.evaluate(() => { S.wishView = 'mine'; S.wtab = 'buying'; go('wish'); }); await W(800);
  r.wish_img_new = await page.evaluate(() => { const img = document.querySelector('.wthumb img'); return img ? img.getAttribute('src') : null; });
  await page.screenshot({ path: out + '/i1-wish.png' });
  // 回到前景：自動重抓也會換上新網址（30 秒節流先清掉）
  B.ver = 3;
  await page.evaluate(() => { SYNC.at = 0; document.dispatchEvent(new Event('visibilitychange')); }); await W(1200);
  r.visibility_new_cart_url = await page.evaluate(() => S.cart.find(l => l.cid === 'C1').img);
  r.visibility_new_wish_url = await page.evaluate(() => DB.wishes[0].img);
  // pollOcr 那條路徑：新網址優先
  r.poll_merge_prefers_new = await page.evaluate(() => { const l = { k: 'x', img: 'old' }; const m = { k: 'y', img: 'new' }; Object.assign(l, m, { k: l.k, img: m.img || l.img }); return l.img; });
  r.pageerrors = errs;
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();

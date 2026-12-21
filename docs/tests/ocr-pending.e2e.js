// 12/21 實刷 bug：辨識中的照片不能確認、全部確認會跳過、取消審核中不能結帳、409 OCR_PENDING／CANCEL_PENDING
// 執行：node docs/tests/ocr-pending.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-ocr';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const iso = t => new Date(t).toISOString(), now = Date.now(), wait = ms => new Promise(r => setTimeout(r, ms));
const B = {
  cart: [
    { cart_id: 'P1', source: 'image', name: 'IMG_6740.jpeg', price_twd: null, qty: 1, status: 'pending', ocr_status: 'pending', ocr_message: 'AI 辨識中，通常 1～2 分鐘', ocr_done: false },
    { cart_id: 'P2', source: 'image', name: '辨識好的照片', price_twd: 350, qty: 1, status: 'pending', ocr_status: 'done', ocr_done: true },
    { cart_id: 'T1', source: 'text', name: '文字品項', price_twd: 500, qty: 1, status: 'pending' },
    { cart_id: 'L1', source: 'image', name: '已確認品項', price_twd: 600, qty: 1, status: 'confirmed', locked: true, ocr_status: 'done', image_url: 'data:image/svg+xml;utf8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22%3E%3Crect width=%2240%22 height=%2240%22 fill=%22%23F5D075%22/%3E%3C/svg%3E' },
    { cart_id: 'L2', source: 'text', name: '取消審核中品項', price_twd: 900, qty: 1, status: 'confirmed', locked: true, cancel_status: 'requested' }],
  confirmBodies: [], checkoutBodies: [], mode: 'ok'
};
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7); let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const send = (st, env) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(env) });
      const ok = d => send(200, { ok: true, data: d });
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok({ line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now), phone: '0912345678', home_addr: '台北市', cvs_brand: '7-11', cvs_store_name: '測試', cvs_addr: '台北市', carrier: '/ABC1234' });
        case '/home/summary': return ok({ shop: { name: 'H', bank_name: 'B', bank_code: '008', bank_account: '1', payment_deadline_days: 2, ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, payways_enabled: ['bank'] }, batch: null, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(B.cart);
        case '/wishes/list': case '/orders/list': return ok([]);
        case '/statements/list': return ok({ statements: [] });
        case '/cart/confirm': {
          B.confirmBodies.push(body);
          if (B.mode === 'ocr409') return send(409, { ok: false, error: { code: 'OCR_PENDING', message: '照片還在辨識，辨識完成後才能確認' } });
          body.cart_ids.forEach(id => { const c = B.cart.find(x => x.cart_id === id); if (c) { c.status = 'confirmed'; c.locked = true; } });
          return ok({ confirmed: body.cart_ids, skipped: B.mode === 'skip' ? ['P1'] : [] });
        }
        case '/orders/checkout': {
          B.checkoutBodies.push(body); await wait(200);
          B.cart.find(x => x.cart_id === 'L1').cancel_status = 'requested';   // 例如客人在另一台手機剛申請取消
          return send(409, { ok: false, error: { code: 'CANCEL_PENDING', message: '有品項正在申請取消，暫時不能結帳', details: { cart_ids: ['L1'] } } });
        }
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), txt = async s => (await page.textContent(s) || '').replace(/\s+/g, ' '), r = {};
  await page.goto('http://demo.local/'); await W(2000);
  await page.evaluate(() => go('cart')); await W(400);
  // 辨識中不能確認
  r.ocr_confirm_disabled = await page.evaluate(() => { const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('AI 辨識中'));
    const b = it && it.querySelector('[data-ocr-lock]'); return !!b && b.disabled && it.textContent.includes('辨識完成後才能確認'); });
  r.done_photo_confirmable = await page.evaluate(() => { const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('辨識好的照片'));
    return !!it && !!it.querySelector('button.link[onclick^="confirmLine"]'); });
  r.confirm_all_text = (await page.textContent('#confirmAllBtn')).trim();
  await page.evaluate(() => confirmLine('SP1')); await W(300);
  r.confirmLine_blocked = B.confirmBodies.length === 0 && (await page.evaluate(() => S.cart.find(l => l.cid === 'P1').st)) === 'pending';
  await page.screenshot({ path: out + '/o1-cart-ocr.png', fullPage: true });
  // 全部確認跳過辨識中
  await page.click('#confirmAllBtn'); await W(800);
  r.confirm_all_skips_ocr = JSON.stringify(B.confirmBodies[0] && B.confirmBodies[0].cart_ids.slice().sort()) === JSON.stringify(['P2', 'T1']);
  r.ocr_still_pending = await page.evaluate(() => S.cart.find(l => l.cid === 'P1').st === 'pending');
  // 後端回 skipped
  B.mode = 'skip'; B.cart.find(x => x.cart_id === 'P1').ocr_status = 'done'; B.cart.find(x => x.cart_id === 'P1').price_twd = 400;
  await page.evaluate(() => refreshCart()); await W(500);
  await page.click('#confirmAllBtn'); await W(500);
  r.skipped_toast = await page.textContent('#toast');
  // 409 OCR_PENDING → 訊息＋重抓
  B.mode = 'ocr409'; B.cart.push({ cart_id: 'P3', source: 'image', name: '另一張', price_twd: 300, qty: 1, status: 'pending', ocr_status: 'done' });
  await page.evaluate(() => refreshCart()); await W(500);
  const hits0 = B.confirmBodies.length;
  await page.evaluate(() => confirmLine('SP3')); await W(900);
  r.ocr409_toast = await page.textContent('#toast');
  r.ocr409_reverted = B.confirmBodies.length === hits0 + 1 && await page.evaluate(() => S.cart.find(l => l.cid === 'P3').st === 'pending');
  // 取消審核中不能結帳、小計不算
  const sumTxt = await txt('#view');
  r.cancel_marked = sumTxt.includes('取消審核中，暫不能結帳');
  await page.evaluate(() => reviewOrder()); await W(800);
  const sheet = await txt('#sheet');
  r.review_excludes_cancel = !sheet.includes('取消審核中品項') && sheet.includes('已確認品項');
  r.review_shows_photo = await page.evaluate(() => { const it = [...document.querySelectorAll('#sheet .item')].find(x => x.textContent.includes('已確認品項'));
    const img = it && it.querySelector('.ph img'); return !!img && img.getAttribute('src').startsWith('data:image') && img.naturalWidth > 0; });
  r.review_emoji_fallback = await page.evaluate(() => [...document.querySelectorAll('#sheet .item .ph')].some(x => !x.querySelector('img') && x.textContent.trim().length > 0));
  await page.screenshot({ path: out + '/o2-review.png' });
  await page.click('.shfoot .btn.primary'); await W(900);
  r.checkout_excludes_cancel = B.checkoutBodies[0] && B.checkoutBodies[0].cart_ids.indexOf('L2') < 0;
  r.cancel409_toast = await page.textContent('#toast');
  r.cancel409_marks_line = await page.evaluate(() => S.tab === 'cart' && S.cart.find(l => l.cid === 'L1').cancel === 'requested');
  // 上傳照片說明
  await page.evaluate(() => orderPhoto()); await W(200);
  r.photo_text = (await txt('#sheet')).includes('台幣標價或日幣税込價');
  r.pageerrors = errs;
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();

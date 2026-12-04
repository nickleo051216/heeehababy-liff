// 正式模式（CFG.mock=false）對假後端的端對端測試：假 LIFF SDK ＋ 可變的後端狀態
const { chromium, devices } = require('playwright'); const fs = require('fs');
const root = '/home/user/heeehababy-liff', out = process.argv[2] || '/tmp/heeehababy-real';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"測試",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const ST = {
  shop: { name: 'HEEEHABABY', bank_name: '華南銀行', bank_code: '008', bank_account: '111122223333', bank_holder: '店家',
    payment_deadline_days: null, ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, show_trip_card: true,
    statement_days: '1,16', next_statement_date: null, bulky_add_min: null, bulky_add_max: null },
  batch: { batch: 'T-1', name: '12/10 東京採買', region: '', close_at: iso(now + 3 * 864e5), buy_at: '', back_at: '', ship_at: '' },
  broadcast: [
    { send_id: 'A1', name: '連線商品一', price_twd: 300, quantity: 5, remaining: 3, open: true, deadline_at: iso(now + 5 * 36e5), listed_at: iso(now) },
    { send_id: 'A2', name: '連線商品二', price_twd: 500, quantity: 5, remaining: 2, open: true, deadline_at: iso(now + 2 * 36e5), listed_at: iso(now) }],
  price_table: [{ jpy_taxed_max: 1000, twd: 400 }, { jpy_taxed_max: 3000, twd: 900 }],
  cart: [], orders: [],
  statements: [{ statement_id: 'S-1', order_ids: ['O-1'], total_amount: 1200, payment_status: '待付款', created_at: iso(now) }],
  failUpdate: false, hits: {}
};
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const path = u.pathname.slice(7); ST.hits[path] = (ST.hits[path] || 0) + 1;
      const ok = d => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: d }) });
      const body = r.request().postDataJSON ? (() => { try { return r.request().postDataJSON(); } catch (_) { return null; } })() : null;
      switch (path) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok({ line_user_id: 'U1', nickname: '周周', display_name: '周', status: '已綁定', created_at: iso(now) });
        case '/home/summary': return ok({ shop: ST.shop, batch: ST.batch, broadcast: ST.broadcast, price_table: ST.price_table, todo: { inbox_unread: 0 } });
        case '/cart/list': return ok(ST.cart);
        case '/wishes/list': return ok([]);
        case '/orders/list': return ok(ST.orders);
        case '/statements/list': return ok({ statements: ST.statements });
        case '/cart/add-text': { const c = { cart_id: 'C-' + Date.now(), source: 'text', name: body.name, jpy_taxed: body.jpy_taxed, price_twd: 999, qty: body.qty, status: 'pending', note: body.note || '' };
          ST.cart.push(c); return ok(c); }
        case '/cart/update': if (ST.failUpdate) return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: '壞了' } }) });
          return ok({ cart_id: body.cart_id, price_twd: 777 });
        case '/cart/confirm': return ok({});
        default: return ok(path.endsWith('list') ? [] : null);
      }
    }
    const p = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + p;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: p.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), txt = async s => (await page.textContent(s) || '').replace(/\s+/g, ' ');
  const res = {};
  await page.goto('http://demo.local/'); await W(2000);
  const home = await txt('#view');
  res.home_live_title = home.includes('現在可以喊單') && !home.includes('心齋橋');
  res.home_soonest = /最近 .* 截止/.test(home);
  res.home_no_joined = !home.includes('人已下單');
  res.home_no_null = !home.includes('null');
  res.trip_no_region_dot = !home.includes('・實體店面') ;
  await page.screenshot({ path: out + '/r1-home.png' });
  // 1) 店家改設定 → 回到前景就更新
  ST.shop = { ...ST.shop, ship_free: { cvs: 1800, home: 3000 }, payment_deadline_days: 3, statement_days: '15,月底' };
  const h0 = ST.hits['/home/summary'];
  await page.evaluate(() => { SYNC.at = 0; document.dispatchEvent(new Event('visibilitychange')); }); await W(800);
  res.visibility_refetch = ST.hits['/home/summary'] === h0 + 1;
  res.ship_free_updated = await page.evaluate(() => SHIP_FREE.cvs === 1800 && SHOP.payDeadlineDays === 3);
  // 2) 節流：30 秒內切分頁不重抓
  const h1 = ST.hits['/home/summary'];
  await page.evaluate(() => go('orders')); await W(300); await page.evaluate(() => go('home')); await W(300);
  res.throttled = ST.hits['/home/summary'] === h1;
  await page.evaluate(() => { SYNC.at = 0; go('live'); }); await W(600);
  res.tab_refetch = ST.hits['/home/summary'] === h1 + 1;
  // 3) 付款畫面前一定重抓（不看節流）
  ST.shop = { ...ST.shop, bank_account: '999988887777' };
  const h2 = ST.hits['/home/summary'];
  await page.evaluate(() => { S.oFilter = 'stmt'; go('orders'); }); await W(400);
  await page.evaluate(() => payStmt('S-1')); await W(800);
  await page.evaluate(() => setPayway('bank')); await W(300);
  res.pay_refetch = ST.hits['/home/summary'] >= h2 + 1;
  ST.shop = { ...ST.shop, bank_account: '555566667777' };   // 停在付款畫面時店家又改了帳號
  await page.click('.shfoot .btn.primary'); await W(1000);
  res.pay_new_account = (await txt('#sheet')).includes('555566667777');
  res.pay_deadline_text = (await txt('#sheet')).includes('收到後 3 天內');
  await page.screenshot({ path: out + '/r2-pay.png' });
  await page.evaluate(() => closeSheet());
  // 4) 文字下單用後端單價
  await page.evaluate(() => { openText && openText(); }).catch(() => {});
  await page.evaluate(async () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="tmpf" style="display:none"><input id="tn" value="測試品"><input id="tj" value="500"><input id="tq" value="1"><input id="tnote" value=""></div>');
    submitText(); document.getElementById('tmpf').remove(); });
  await W(800);
  res.text_price_from_backend = await page.evaluate(() => { const l = S.cart.find(x => x.n === '測試品'); return l ? [l.p, !!l.cid] : null; });
  // 5) 修改失敗要還原
  ST.failUpdate = true;
  await page.evaluate(() => { const l = S.cart.find(x => x.n === '測試品'); editLine(l.k); }); await W(300);
  await page.fill('#en', '改壞的名字'); await page.click('.shfoot .btn.primary');
  await W(3500);
  res.saveLine_restored = await page.evaluate(() => !!S.cart.find(x => x.n === '測試品') && !S.cart.find(x => x.n === '改壞的名字'));
  res.saveLine_toast = await page.textContent('#toast');
  // 6) 結帳確認視窗前重抓
  const h3 = ST.hits['/home/summary'];
  await page.evaluate(() => { S.cart.forEach(l => l.st = 'confirmed'); reviewOrder(); }); await W(800);
  res.review_refetch = ST.hits['/home/summary'] === h3 + 1;
  await page.evaluate(() => closeSheet());
  // 7) 後端掛掉時背景重抓不跳錯、不擋畫面
  await page.unroute('**/*');
  await page.route('**/api/v1/**', r => r.abort());
  await page.evaluate(() => { SYNC.at = 0; document.dispatchEvent(new Event('visibilitychange')); }); await W(1500);
  res.quiet_fail_view_ok = (await txt('#view')).length > 50;
  await page.evaluate(() => go('orders')); await W(300);
  await page.screenshot({ path: out + '/r3-orders.png' });
  console.log(JSON.stringify(res, null, 1));
  console.log('pageerrors', JSON.stringify(errs));
  await b.close();
})();

// 第 2 輪（12/20）驗收：待結帳區、鎖定＋申請取消、許願池改版
// 正式模式（CFG.mock=false）＋ LIFF stub ＋ 假後端；最後再跑一次示範模式
// 執行：node docs/tests/cart-wishpool.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-r2';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString(), wait = ms => new Promise(r => setTimeout(r, ms));
const IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#F5D075"/></svg>');

const B = {
  profile: { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now), phone: '0912345678', home_addr: '台北市',
    cvs_brand: '7-11', cvs_store_name: '測試門市', cvs_addr: '台北市測試路', carrier: '/ABC1234' },
  shop: { name: 'HEEEHABABY', bank_name: '華南銀行', bank_code: '008', bank_account: '1', payment_deadline_days: 2,
    ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, show_trip_card: false, payways_enabled: ['bank'] },
  cart: [
    { cart_id: 'C1', source: 'text', name: '貝親奶瓶', price_twd: 500, qty: 1, status: 'confirmed', locked: true, cancel_status: null, image_url: IMG },
    { cart_id: 'C2', source: 'text', name: '包屁衣', price_twd: 300, qty: 2, status: 'confirmed', locked: true, cancel_status: 'requested' },
    { cart_id: 'C3', source: 'text', name: '口水巾', price_twd: 350, qty: 1, status: 'confirmed', locked: true, cancel_status: 'rejected' },
    { cart_id: 'C4', source: 'image', name: '還沒確認的照片', price_twd: null, qty: 1, status: 'pending', locked: false }],
  orders: [],
  wishes: [
    { wish_id: 'W1', name: '防踢被', item_name: '防踢被', tab: 'opened', want_count: 12, price_twd: 450, can_order: true, image_url: IMG, wish_status: '已報價', quantity: 1, wished_at: iso(now - 3 * 864e5) },
    { wish_id: 'W2', name: '吸管水壺', item_name: '吸管水壺', tab: 'opened', want_count: 7, price_twd: 280, can_order: true, wish_status: '已報價', quantity: 1, wished_at: iso(now - 864e5) },
    { wish_id: 'W3', name: '推車掛勾', item_name: '推車掛勾', tab: 'buying', want_count: 3, price_twd: null, can_order: false, wish_status: '待處理', quantity: 1, wished_at: iso(now) },
    { wish_id: 'W4', name: '嬰兒襪禮盒', item_name: '嬰兒襪禮盒', tab: 'unavailable', want_count: 2, price_twd: null, can_order: false, wish_status: '現場缺貨', quantity: 3, wished_at: iso(now - 9 * 864e5) }],
  created: {}, keys: {}, bodies: {}, lockedNext: false
};
async function realRun() {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7), m = r.request().method(), key = r.request().headers()['idempotency-key'];
      let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const send = (st, env) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(env) });
      const ok = d => send(200, { ok: true, data: d });
      if (m === 'POST' && key && B.keys[key]) { await wait(100); return send(B.keys[key].st, B.keys[key].env); }
      const remember = (st, env) => { if (key) B.keys[key] = { st, env }; if (st === 200) B.created[p] = (B.created[p] || 0) + 1; (B.bodies[p] = B.bodies[p] || []).push(body); return send(st, env); };
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok(B.profile);
        case '/home/summary': return ok({ shop: B.shop, batch: null, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(B.cart);
        case '/wishes/list': return ok(B.wishes);
        case '/orders/list': return ok(B.orders);
        case '/statements/list': return ok({ statements: [] });
        case '/cart/cancel-request': {
          await wait(400);
          if (B.lockedNext) return remember(409, { ok: false, error: { code: 'CART_LOCKED', message: '這筆已經出貨，不能取消了' } });
          const c = B.cart.find(x => x.cart_id === body.cart_id); c.cancel_status = 'requested';
          return remember(200, { ok: true, data: c });
        }
        case '/cart/remove': return remember(409, { ok: false, error: { code: 'CART_LOCKED', message: '已送採買，不能移除' } });
        case '/wishes/to-cart': {
          await wait(400);
          const w = B.wishes.find(x => x.wish_id === body.wish_id);
          const c = { cart_id: 'CW' + (Object.keys(B.keys).length + 1), source: 'wish', ref: w.wish_id, name: w.name, price_twd: w.price_twd, qty: body.qty, status: 'confirmed', locked: false };
          B.cart.push(c); return remember(200, { ok: true, data: { cart_item: c } });
        }
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), txt = async s => (await page.textContent(s) || '').replace(/\s+/g, ' ');
  const r = {};
  await page.goto('http://demo.local/'); await W(2000);

  // ---- F1 待結帳區 ----
  await page.evaluate(() => go('orders')); await W(400);
  const ord = await txt('#view');
  r.pend_section = ord.includes('已送採買・待結帳 4 件');           // 1+2+1，未確認的 C4 不算
  r.pend_rows = await page.$$eval('#pendCheckout .prow', a => a.length);
  r.pend_shows_status = ord.includes('取消申請審核中') && ord.includes('店家未同意取消');
  r.live_count_not_zero_only = ord.includes('＋4 件待結帳');
  r.no_empty_state = !ord.includes('目前沒有進行中的訂單');
  await page.screenshot({ path: out + '/r1-orders-pending.png' });
  await page.click('#pendCheckout .btn.primary'); await W(300);
  r.go_checkout = await page.evaluate(() => S.tab === 'cart');

  // ---- F2 鎖定＋申請取消 ----
  const lockInfo = await page.$$eval('#view .item', items => items.map(it => ({
    title: (it.querySelector('[data-title]') || {}).textContent,
    rm: !!it.querySelector('.linkred[onclick^="rmK"]'), edit: !!it.querySelector('[onclick^="editLine"]'),
    qtyBtn: !!it.querySelector('.qty'), cancel: (it.querySelector('[data-cancel]') || {}).textContent || null })));
  r.locked_no_remove_edit_qty = lockInfo.filter(x => ['貝親奶瓶', '包屁衣', '口水巾'].includes(x.title)).every(x => !x.rm && !x.edit && !x.qtyBtn);
  r.unlocked_still_editable = lockInfo.filter(x => x.title !== '貝親奶瓶' && x.title !== '包屁衣' && x.title !== '口水巾').every(x => x.rm && x.edit);
  r.three_cancel_states = lockInfo.map(x => x.cancel).filter(Boolean).join('|');
  await page.screenshot({ path: out + '/r2-cart-locked.png', fullPage: true });
  // 申請取消：連點只送一次
  await page.evaluate(() => cancelAsk('SC1')); await W(300);
  await page.fill('#cxr', '買錯尺寸');
  await page.screenshot({ path: out + '/r3-cancel-ask.png' });
  await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.danger'); b.click(); b.click(); }); await W(150);
  r.cancel_busy = await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.danger'); return b ? b.textContent.trim() + '|' + b.disabled : 'closed'; });
  await W(900);
  r.cancel_once = B.created['/cart/cancel-request'] === 1 && B.bodies['/cart/cancel-request'][0].reason === '買錯尺寸';
  r.cancel_state_requested = await page.evaluate(() => S.cart.find(l => l.cid === 'C1').cancel === 'requested');
  // 409 CART_LOCKED：顯示訊息並重新抓購物車
  B.lockedNext = true; B.cart.find(x => x.cart_id === 'C3').cancel_status = null;
  await page.evaluate(() => { S.cart.find(l => l.cid === 'C3').cancel = null; render(); cancelAsk('SC3'); }); await W(300);
  B.cart = B.cart.filter(x => x.cart_id !== 'C3');                         // 後端那邊已經處理掉了
  await page.click('.shfoot .btn.danger'); await W(400);
  r.locked409_toast = await page.textContent('#toast');
  await W(900);
  r.locked409_refetched = await page.evaluate(() => !S.cart.some(l => l.cid === 'C3'));
  // 鎖定品項不能從程式路徑移除
  await page.evaluate(() => rmK('SC1')); await W(200);
  r.rm_blocked_locally = await page.evaluate(() => S.cart.some(l => l.cid === 'C1'));

  // ---- F3 許願池 ----
  await page.evaluate(() => { S.wishView = 'mine'; go('wish'); }); await W(400);
  r.wish_title = (await txt('#view')).includes('我的許願（4）');
  r.tab_counts = await page.$$eval('#wtabs button', a => a.map(x => x.textContent.trim()).join('|'));
  r.opened_rows = await page.$$eval('#wlistwrap .wrow', a => a.map(x => x.querySelector('.winfo b').textContent + ':' + x.querySelector('.wwant b').textContent + ':' + !!x.querySelector('.wgo')).join('|'));
  await page.screenshot({ path: out + '/r4-wishpool.png' });
  await page.evaluate(() => setWTab('buying')); await W(200);
  r.buying_rows = await page.$$eval('#wlistwrap .wrow', a => a.map(x => x.querySelector('.winfo').textContent.replace(/\s+/g, '') + ':' + !!x.querySelector('.wgo')).join('|'));
  await page.evaluate(() => setWTab('unavailable')); await W(200);
  r.unavailable_rows = await page.$$eval('#wlistwrap .wrow', a => a.map(x => x.querySelector('.winfo b').textContent).join('|'));
  // 排序：最新
  await page.evaluate(() => setWTab('opened')); await page.selectOption('.wtools select', 'new'); await W(200);
  r.sort_new = await page.$$eval('#wlistwrap .wrow .winfo b', a => a.map(x => x.textContent).join('|'));
  // 搜尋（輸入時不會失焦）
  await page.click('#wq'); await page.keyboard.type('水壺'); await W(200);
  r.search = await page.$$eval('#wlistwrap .wrow .winfo b', a => a.map(x => x.textContent).join('|'));
  r.search_keeps_focus = await page.evaluate(() => document.activeElement && document.activeElement.id === 'wq');
  await page.fill('#wq', ''); await page.evaluate(() => wishSearch('')); await page.selectOption('.wtools select', 'want'); await W(200);
  // 許願商品視窗：數量、小計、上下限
  await page.evaluate(() => wishItem('W1')); await W(300);
  for (let i = 0; i < 3; i++) await page.click('[aria-label="增加"]');
  r.qty_sub = (await page.textContent('#wqv')) + '|' + (await page.textContent('#wsub'));
  for (let i = 0; i < 10; i++) await page.click('[aria-label="減少"]');
  r.qty_min = await page.textContent('#wqv');
  await page.evaluate(() => { for (let i = 0; i < 120; i++) wishQty(1); }); r.qty_max = await page.textContent('#wqv');
  await page.evaluate(() => { S._wq = 1; wishQty(1); }); r.qty_after_reset = (await page.textContent('#wqv')) + '|' + (await page.textContent('#wsub'));
  await page.screenshot({ path: out + '/r5-wish-item.png' });
  const badge0 = await page.textContent('#cartBadge');
  await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); b.click(); b.click(); }); await W(1200);
  r.tocart_once = B.created['/wishes/to-cart'] === 1 && B.bodies['/wishes/to-cart'][0].qty === 2;
  r.tocart_badge = badge0 + '→' + (await page.textContent('#cartBadge'));
  r.tocart_line = await page.evaluate(() => { const l = S.cart.find(x => x.src === 'wish'); return l ? l.n + '×' + l.q : null; });
  // 不能下單的沒有「去下單」，打開後沒有加入購物車
  await page.evaluate(() => wishItem('W3')); await W(300);
  r.no_order_sheet = !(await txt('#sheet')).includes('加入購物車') && (await txt('#sheet')).includes('等報價');
  r.pageerrors = errs;
  await b.close();
  return r;
}
async function mockRun() {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url()); if (u.hostname !== 'demo.local') return r.abort();
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (fp === '/index.html') body = body.toString().replace('mock   : false', 'mock   : true');
    r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), r = {};
  await page.goto('http://demo.local/'); await W(1500);
  for (const t of ['home', 'live', 'wish', 'cart', 'orders', 'me']) { await page.evaluate(t => go(t), t); await W(150); }
  await page.evaluate(() => go('orders')); await W(200);
  r.mock_pend = (await page.textContent('#view')).includes('已送採買・待結帳');
  await page.evaluate(() => { go('cart'); cancelAsk('S-M1'); }); await W(200);
  await page.click('.shfoot .btn.danger'); await W(400);
  r.mock_cancel = await page.evaluate(() => S.cart.find(l => l.k === 'S-M1').cancel);
  await page.evaluate(() => { S.wishView = 'mine'; go('wish'); wishItem('W-108'); }); await W(300);
  await page.click('.shfoot .btn.primary'); await W(400);
  r.mock_tocart = await page.evaluate(() => !!S.cart.find(l => l.src === 'wish' && l.ref === 'W-108'));
  await page.evaluate(() => { S.wishView = 'wall'; go('wish'); }); await W(400);
  r.mock_wall_ok = (await page.textContent('#view')).includes('許願');
  r.pageerrors = errs;
  await b.close(); return r;
}
(async () => {
  console.log('==== 正式模式\n' + JSON.stringify(await realRun(), null, 1));
  console.log('==== 示範模式\n' + JSON.stringify(await mockRun(), null, 1));
})();

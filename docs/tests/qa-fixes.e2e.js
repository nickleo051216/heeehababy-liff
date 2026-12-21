// 12/21 全流程 QA（前台部分）F1～F15
// 執行：node docs/tests/qa-fixes.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-qa';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const ORD = (id, status, extra) => Object.assign({ order_id: id, status, payment_status: '待付款', created_at: iso(now), total_twd: 500, ship_fee_twd: 0, statement_id: null,
  pickup: '7-11 大安門市', items: [{ name: id + ' 品項', qty: 1, unit_price_twd: 500, item_status: '採買中', source: 'text' }] }, extra || {});

function baseState() {
  return {
    shop: { name: 'H', bank_name: '華南銀行', bank_code: '008', bank_account: '1234567', payment_deadline_days: 2, payways_enabled: ['bank', 'credit'],
      ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, show_trip_card: true },
    batch: { batch: 'T-9', name: '12/28 大阪採買', region: '大阪', close_at: iso(now + 2 * 864e5), joined: 3 },
    profile: { line_user_id: 'U1', nickname: '周', display_name: '周小姐', status: '已綁定', created_at: iso(now), phone: '0912345678', home_addr: '台北市大安區測試路 1 號', recipient_name: null, carrier: '/ABC1234' },
    cart: [{ cart_id: 'C1', source: 'text', name: '貝親奶瓶', price_twd: 500, qty: 1, status: 'confirmed', locked: true }],
    orders: [], statements: [], updates: [], checkoutErr: null, shoutResp: null
  };
}
async function run(label, mut, steps) {
  const ST = baseState(); mut && mut(ST);
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7); let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const ok = d => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: d }) });
      const err = (st, e) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify({ ok: false, error: e }) });
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok(ST.profile);
        case '/home/summary': return ok({ shop: ST.shop, batch: ST.batch, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(ST.cart);
        case '/orders/list': return ok(ST.orders);
        case '/statements/list': return ok({ statements: ST.statements });
        case '/cart/update': ST.updates.push(body); { const c = ST.cart.find(x => x.cart_id === body.cart_id) || {}; return ok(Object.assign({}, c, body.price_twd !== undefined ? { price_twd: body.price_twd } : {})); }
        case '/orders/checkout': ST.checkoutHits = (ST.checkoutHits || 0) + 1;
          if (ST.checkoutErr) { const e = ST.checkoutErr; if (ST.onCheckoutErr) ST.onCheckoutErr(ST); return err(ST.checkoutErrStatus || 400, e); }
          return ok(ORD('O-NEW', '待確認'));
        case '/broadcast/shout': return ok(ST.shoutResp);
        case '/cart/add-text': return ok({ cart_id: 'CT' + Date.now(), name: body.name, qty: body.qty, status: 'pending', source: 'text', price_twd: null });
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(2000);
  const W = ms => page.waitForTimeout(ms);
  const txt = async s => ((await page.textContent(s).catch(() => '')) || '').replace(/\s+/g, ' ');
  const r = await steps(page, ST, W, txt);
  r.pageerrors = errs;
  console.log('==== ' + label + '\n' + JSON.stringify(r, null, 1));
  await b.close();
}

(async () => {
  // F1 宅配：後端 PICKUP_INCOMPLETE（#74：missing 統一成 store／phone／addr）→ 表單要標紅字，不可靜默跳回
  await run('F1 PICKUP_INCOMPLETE', ST => { ST.checkoutErr = { code: 'PICKUP_INCOMPLETE', message: '宅配地址無法使用，請重新填寫', details: { missing: ['addr'] } }; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.pick = 'home'; go('cart'); reviewOrder(); }); await W(700);
    await page.click('.shfoot .btn.primary'); await W(1900);
    r.addr_sheet_open = await page.isVisible('#an');
    r.addr_red = await page.evaluate(() => { const b = document.querySelector('#ad').closest('.field').querySelector('.errmsg'); return !!b && b.textContent === '請填收件地址' && document.querySelector('#ad').classList.contains('err'); });
    r.reason_on_top = (await txt('#addrSrvErr')).includes('宅配地址無法使用，請重新填寫');
    r.recipient_optional = await page.evaluate(() => document.querySelector('#an').closest('.field').querySelector('label').textContent.includes('選填，沒填就用 LINE 名稱') && !document.querySelector('#an').classList.contains('err'));
    await page.screenshot({ path: out + '/f1-addr.png' });
    // phone
    await page.evaluate(() => { closeSheet(); handleInfoErr(new ApiErr('PICKUP_INCOMPLETE', '缺手機', { details: { missing: ['phone'] } }), 'home'); }); await W(1500);
    r.phone_red = await page.evaluate(() => { const b = document.querySelector('#ap').closest('.field').querySelector('.errmsg'); return !!b && b.textContent.includes('請填手機'); });
    // store → 開門市選擇
    await page.evaluate(() => { closeSheet(); window.__ps = 0; const o = pickStore; pickStore = function () { window.__ps++; }; handleInfoErr(new ApiErr('PICKUP_INCOMPLETE', '還沒有取貨門市', { details: { missing: ['store'] } }), 'cvs'); }); await W(1500);
    r.store_opens_picker = await page.evaluate(() => window.__ps === 1);
    // 收件人留空也可以存（後端用 LINE 名稱補上）
    await page.evaluate(() => { DB.me.recipient = null; editAddr(true); }); await W(300);
    r.blank_recipient_ok = await page.evaluate(() => addrErrs() === true);
    // missing 對不到欄位時，把後端原因寫在表單上方
    await page.evaluate(() => { closeSheet(); handleInfoErr(new ApiErr('PICKUP_INCOMPLETE', '宅配地址無法配送', { details: { missing: ['zipcode'] } }), 'home'); }); await W(1500);
    r.unmapped_shows_reason = (await txt('#addrSrvErr')).includes('宅配地址無法配送');
    return r;
  });

  // #74 409 CART_ALREADY_ORDERED：提示、重抓購物車和訂單、帶到我的訂單
  await run('CART_ALREADY_ORDERED', ST => { ST.checkoutErrStatus = 409; ST.checkoutErr = { code: 'CART_ALREADY_ORDERED', message: 'cart items already ordered' };
    ST.onCheckoutErr = S2 => { S2.cart = []; S2.orders = [ORD('O-DUP', '待確認')]; }; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.pick = 'cvs'; DB.me.pickup = '7-11 大安門市'; DB.me.pickupAddr = '台北市'; go('cart'); reviewOrder(); }); await W(700);
    await page.click('.shfoot .btn.primary'); await W(1200);
    r.toast = (await txt('#toast')).includes('這些商品已經結帳過了') && !(await txt('#toast')).includes('already');
    r.on_orders = await page.evaluate(() => S.tab === 'orders' && S.oFilter === 'live');
    r.cart_refetched = await page.evaluate(() => S.cart.length === 0);
    r.orders_refetched = await page.evaluate(() => DB.orders.some(o => o.id === 'O-DUP'));
    r.sheet_closed = await page.evaluate(() => !document.querySelector('#sheet').classList.contains('show'));
    r.sent_once = ST.checkoutHits === 1;
    return r;
  });

  // F2 修改只改數量 → 價格不能被清掉；只送有改的欄位；F11 辨識中不能修改
  await run('F2/F11 修改品項', ST => { ST.cart = [
    { cart_id: 'C2', source: 'image', name: '照片商品', price_twd: 800, qty: 1, status: 'pending', locked: false, ai_confidence: 'high', ocr_status: 'done' },
    { cart_id: 'C3', source: 'image', name: '辨識中', price_twd: null, qty: 1, status: 'pending', locked: false, ocr_status: 'pending' }]; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { go('cart'); editLine('SC2'); }); await W(400);
    r.twd_field_prefilled = (await page.inputValue('#et')) === '800';
    await page.fill('#eq', '2'); await page.click('.shfoot .btn.primary'); await W(800);
    r.only_qty_sent = JSON.stringify(ST.updates[0]) === JSON.stringify({ cart_id: 'C2', qty: 2 });
    r.price_kept = await page.evaluate(() => S.cart.find(l => l.cid === 'C2').p === 800);
    // 再改一次台幣
    await page.evaluate(() => { const l = S.cart.find(x => x.cid === 'C2'); l.st = 'pending'; editLine(l.k); }); await W(300);
    await page.fill('#et', '900'); await page.click('.shfoot .btn.primary'); await W(800);
    r.twd_sent = JSON.stringify(ST.updates[1]) === JSON.stringify({ cart_id: 'C2', price_twd: 900 });
    r.price_900 = await page.evaluate(() => S.cart.find(l => l.cid === 'C2').p === 900);
    // F11
    r.edit_locked_while_ocr = await page.evaluate(() => { go('cart'); const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('辨識中')); return !!it && !!it.querySelector('[data-edit-lock]'); });
    await page.evaluate(() => editLine('SC3')); await W(300);
    r.no_edit_sheet = await page.evaluate(() => !document.querySelector('#sheet').classList.contains('show'));
    r.ocr_toast = (await txt('#toast')).includes('辨識完成後再修改');
    return r;
  });

  // F3／F5／F6／F12／F13／F14／F15 訂單、對帳單
  await run('訂單與對帳單', ST => {
    ST.cart = [{ cart_id: 'C9', source: 'text', name: '申請取消中', price_twd: 300, qty: 1, status: 'confirmed', locked: true, cancel_status: 'requested' }];
    ST.orders = [
      ORD('O-PAID', '已報價', { payment_status: '已核對' }),                                // F3 後台已單張收款
      ORD('O-Q', '已報價', { invoice: { type: 'tax', tax_id: '12345678', company: '測試公司' } }),
      ORD('O-C', '已報價', { invoice: { type: 'carrier', carrier: '/XYZ9876' }, statement_id: 'S-2' }),
      ORD('O-D', '已報價', { invoice: { type: 'tax', tax_id: '12345678', company: '測試公司' }, statement_id: 'S-2' }),
      ORD('O-HOME', '已出貨', { pickup: '宅配到府', shipments: [{ status: 'shipped', tracking_no: null }] }),      // F6 宅配、沒物流商
      ORD('O-711', '已出貨', { shipments: [{ carrier: '7-11', status: 'shipped', tracking_no: 'A123' }] }),
      ORD('O-TXTINV', '已報價', { invoice: '手機載具 /AB12+3C' }),
      ORD('O-ARR', '已送達', { shipments: [{ carrier: '7-11', tracking_no: 'B456' }] }),
      ORD('O-BARE', '待確認', { pickup: '', invoice: null })];                                 // F15
    ST.statements = [{ statement_id: 'S-2', order_ids: ['O-C', 'O-D'], total_amount: 1000, payment_status: '待付款', created_at: iso(now) },
      { statement_id: 'S-R', order_ids: ['O-X'], total_amount: 700, payment_status: '待官方確認', last_five_matched: '31007', created_at: iso(now) }];
  }, async (page, ST, W, txt) => {
    const r = {};
    // F3
    r.f3_unbilled = await page.evaluate(() => { const ids = unbilledOrders().map(o => o.id); return ids.includes('O-Q') && !ids.includes('O-PAID'); });
    await page.evaluate(() => { S.oFilter = 'live'; go('orders'); DB.orders.forEach(o => S.open.add(o.id)); render(); }); await W(300);
    r.f3_no_btn_on_paid = await page.evaluate(() => !document.querySelector('[data-early="O-PAID"]'));
    r.f3_card_sum = await page.evaluate(() => document.querySelector('#earlyCard').textContent.includes(unbilledOrders().length + ' 筆') && !unbilledOrders().some(o => o.id === 'O-PAID'));
    // F14 只剩取消審核中 → 沒有「去結帳」
    r.f14_no_checkout_btn = await page.evaluate(() => { const p = document.querySelector('#pendCheckout'); return !!p && !/去結帳/.test(p.textContent) && !!p.querySelector('[data-pend-allcancel]'); });
    // F15
    r.f15_no_blank_rows = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details.order')].find(x => x.textContent.includes('O-BARE')); return !!d && !/取貨：|發票：/.test(d.textContent); });
    r.f15_inv_text = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details.order')].find(x => x.textContent.includes('O-TXTINV')); return !!d && d.textContent.includes('發票：手機載具 /AB12+3C'); });
    r.f15_inv_object_text = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details.order')].find(x => x.textContent.includes('O-Q')); return !!d && d.textContent.includes('發票：統編 12345678 測試公司') && !d.textContent.includes('[object Object]'); });
    // F6
    r.f6_home_label = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details.order')].find(x => x.textContent.includes('O-HOME')); const l = d && d.querySelector('[data-shipline]'); return !!l && l.textContent.includes('物流待更新') && !d.textContent.includes('7-11 交貨便'); });
    r.f6_steps = await page.evaluate(() => ['O-HOME', 'O-711', 'O-ARR'].map(id => DB.orders.find(o => o.id === id).splits[0].step).join(',')) === '3,3,4';
    await page.evaluate(() => tracking('O-HOME', 0)); await W(300);
    r.f6_home_sheet = (await txt('[data-carrier]')) === '物流待更新' && !(await page.$('[data-pickup-remind]'));
    await page.evaluate(() => { closeSheet(); tracking('O-711', 0); }); await W(300);
    r.f6_just_shipped_no_remind = !(await page.$('[data-pickup-remind]')) && (await txt('[data-carrier]')) === '7-11 交貨便';
    await page.evaluate(() => { closeSheet(); tracking('O-ARR', 0); }); await W(300);
    r.f6_arrived_remind = !!(await page.$('[data-pickup-remind]'));
    await page.evaluate(() => closeSheet());
    r.f6_home_no_pickup_todo = await page.evaluate(() => { go('home'); return !/有包裹可以取貨了/.test(document.querySelector('#view').textContent) || DB.orders.filter(o => o.st === 3).every(o => o.id !== 'O-ARR'); });
    // F5 付款畫面的發票
    await page.evaluate(() => payStmtView('S-2')); await W(300);
    const sh = await txt('#sheet');
    r.f5_lists_each = sh.includes('手機載具 /XYZ9876') && sh.includes('統編 12345678 測試公司') && !sh.includes('/ABC1234');
    r.f5_wording = sh.includes('發票依下單時的設定開立') && !sh.includes('到購物車調整');
    await page.screenshot({ path: out + '/f5-pay.png' });
    // F12 已回報的對帳單
    await page.evaluate(() => { closeSheet(); S.oFilter = 'stmt'; go('orders'); }); await W(300);
    r.f12_card = await page.evaluate(() => { const c = [...document.querySelectorAll('#view .order')].find(x => x.textContent.includes('S-R')); return !!c && !!c.querySelector('[data-reported]') && !/前往付款/.test(c.textContent) && /改用信用卡/.test(c.textContent); });
    await page.locator('#view .order', { hasText: 'S-R' }).first().screenshot({ path: out + '/f12-stmt.png' });
    await page.evaluate(() => payStmtView('S-R')); await W(300);
    r.f12_sheet = (await page.isVisible('#stmtReported')) && !(await txt('#sheet')).includes('銀行轉帳');
    await page.evaluate(() => closeSheet());
    // F13
    r.f13_text = await page.evaluate(() => document.querySelector('#view').textContent.includes('轉帳後回報帳號後五碼，店家核對後會通知你') && !document.body.innerHTML.includes('系統自動核對</p>') && PAYWAY.bank.d.includes('店家核對後會通知你'));
    // F4 回報後 order_ids 空陣列不覆蓋
    r.f4_merge = await page.evaluate(() => { const t = DB.stmts.find(x => x.id === 'S-2'); mergeStmt(t, { statement_id: 'S-2', order_ids: [], payment_status: '待官方確認', last_five_matched: '12345' }); return t.orders.length === 2 && t.pay === '待官方確認'; });
    return r;
  });

  // F7 payways_enabled=[]
  await run('F7 沒開放線上付款', ST => { ST.shop.payways_enabled = []; ST.orders = [ORD('O-1', '已報價', { statement_id: 'S-1' })];
    ST.statements = [{ statement_id: 'S-1', order_ids: ['O-1'], total_amount: 500, payment_status: '待付款', created_at: iso(now) }]; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.oFilter = 'stmt'; go('orders'); }); await W(300);
    r.card_notice = (await txt('#view')).includes('目前店家尚未開放線上付款') && !(await txt('#view')).includes('支援信用卡');
    r.card_no_pay_btn = await page.evaluate(() => !/前往付款/.test(document.querySelector('#view').textContent));
    r.oa_link = await page.evaluate(() => !!document.querySelector('#payNone a[href*="line.me"]'));
    await page.locator('#view .order', { hasText: 'S-1' }).first().screenshot({ path: out + '/f7-none.png' });
    await page.evaluate(() => payStmtView('S-1')); await W(300);
    r.sheet_notice = await page.isVisible('#sheet #payNone');
    r.sheet_no_pay_btn = !(await page.$('.shfoot .btn.primary'));
    return r;
  });
  await run('F7 只開銀行轉帳', ST => { ST.shop.payways_enabled = ['bank']; ST.statements = [{ statement_id: 'S-1', order_ids: [], total_amount: 500, payment_status: '待付款', created_at: iso(now) }]; }, async (page) => {
    await page.evaluate(() => { S.oFilter = 'stmt'; go('orders'); }); await page.waitForTimeout(300);
    return { card_text: await page.evaluate(() => (document.querySelector('[data-payways]') || {}).textContent.includes('支援銀行轉帳') && !document.querySelector('[data-payways]').textContent.includes('信用卡')) };
  });

  // F8 團別截止
  await run('F8 沒有開團', ST => { ST.batch = null; }, async (page, ST, W, txt) => {
    await page.evaluate(() => go('cart')); await W(300);
    const t = await txt('[data-cart-trip]');
    return { no_trip: t.includes('目前沒有開放中的團，新的訂單會併入下一團') && !t.includes('收單剩') };
  });
  await run('F8 已截止', ST => { ST.batch.close_at = iso(now - 3600e3); }, async (page, ST, W, txt) => {
    await page.evaluate(() => go('cart')); await W(300);
    const t = await txt('[data-cart-trip]');
    await page.screenshot({ path: out + '/f8-closed.png' });
    return { closed: t.includes('本團已截止，新的訂單會併入下一團') && !t.includes('收單剩 已截止') };
  });
  await run('F8 沒設截止時間', ST => { delete ST.batch.close_at; }, async (page, ST, W, txt) => {
    await page.evaluate(() => go('cart')); await W(300);
    const t = await txt('[data-cart-trip]');
    await page.evaluate(() => go('home')); await W(300);
    return { no_countdown: t.includes('併入 12/28 大阪採買') && !t.includes('收單剩'), home_no_zero_count: !!(await page.$('[data-trip-nocount]')) };
  });
  await run('F8 正常倒數', null, async (page, ST, W, txt) => {
    await page.evaluate(() => go('cart')); await W(300);
    return { countdown: /收單剩 \d+ 天/.test(await txt('[data-cart-trip]')) };
  });

  // F9 名次用 rank；F10 驗證失敗可以馬上再按
  await run('F9/F10', ST => { ST.shoutResp = { granted: 1, remaining: 3, rank: 7, cart_item: { cart_id: 'CB1' } }; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => shoutSend({ n: '喊單測試', e: '🛍️', p: 100, jpy: 300, qty: 10, left: 4, note: '' }, 'B1', 1, null)); await W(300);
    r.f9_rank = (await txt('#toast')).includes('你是第 7 位');
    ST.shoutResp = { granted: 1, remaining: 2, cart_item: { cart_id: 'CB2' } };
    await page.evaluate(() => shoutSend({ n: '喊單測試2', e: '🛍️', p: 100, jpy: 300, qty: 10, left: 3, note: '' }, 'B2', 1, null)); await W(300);
    r.f9_no_rank_no_guess = !(await txt('#toast')).includes('你是第');
    await page.evaluate(() => orderText()); await W(300);
    await page.click('.shfoot .btn.primary'); await W(100);
    r.f10_blocked = (await txt('#toast')).includes('請輸入商品名稱');
    await page.fill('#tn', '補填的商品'); await page.click('.shfoot .btn.primary'); await W(400);
    r.f10_second_click_works = await page.evaluate(() => S.cart.some(l => l.n === '補填的商品'));
    return r;
  });
})();

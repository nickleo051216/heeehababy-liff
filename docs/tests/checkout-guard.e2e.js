// 正式模式（CFG.mock=false）對假後端：結帳金額保護 409 PRICE_CHANGED、收件人、團卡 stage/joined、payways_enabled、BAD_NOTE
// 執行：node docs/tests/checkout-guard.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-guard';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"測試",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const ST = {
  shop: { name: 'HEEEHABABY', bank_name: '華南銀行', bank_code: '008', bank_account: '111122223333', payment_deadline_days: 2,
    ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, show_trip_card: true, statement_days: '1,16',
    next_statement_date: '2026-12-16', payways_enabled: ['bank'] },
  batch: { batch: 'T-2', name: '12/10 東京採買', region: '東京・橫濱', close_at: iso(now + 3 * 864e5), buy_at: '12/10–12/12', back_at: '12/16', ship_at: '12/18', joined: 7, stage: 1 },
  profile: { line_user_id: 'U1', nickname: '周周', display_name: '周小姐', status: '已綁定', created_at: iso(now), phone: '0912-345-678', home_addr: '台北市大安區測試路 1 號', recipient_name: null, carrier: '/ABC1234' },
  cart: [{ cart_id: 'C1', source: 'text', name: '貝親奶瓶', price_twd: 500, qty: 2, status: 'confirmed' },
         { cart_id: 'C2', source: 'text', name: '西松屋包屁衣', price_twd: 300, qty: 1, status: 'confirmed' }],
  serverPrice: { C1: 550, C2: 300 }, checkouts: [], meUpdates: [],
  shipReqs: [{ request_id: 'SR-1', kind: 'split', kind_zh: '拆單', status: 'pending', status_zh: '審核中', order_ids: ['O-9'], created_at: iso(now),
    pickup: { type: 'home', recipient: '周媽媽' }, pickup_text: '宅配到府 台北市大安區測試路 1 號' }]
};
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7), m = r.request().method();
      let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const ok = d => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: d }) });
      const err = (st, e) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify({ ok: false, error: e }) });
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok(ST.profile);
        case '/me/update': ST.meUpdates.push(body); if ('recipient_name' in body) ST.profile.recipient_name = body.recipient_name || null; return ok(ST.profile);
        case '/home/summary': return ok({ shop: ST.shop, batch: ST.batch, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(ST.cart);
        case '/wishes/list': case '/orders/list': return ok([]);
        case '/statements/list': return ok({ statements: [{ statement_id: 'S-1', order_ids: [], total_amount: 900, payment_status: '待付款', created_at: iso(now) }] });
        case '/ship-requests/list': return ok(ST.shipReqs);
        case '/me/checkout-prefs':
          if (m === 'POST') { if (body.note && body.note.length > 200) return err(400, { code: 'BAD_NOTE', message: '備註最多 200 字' }); return ok({ payway: body.payway, pickup: body.pickup, invoice: body.invoice, note: body.note }); }
          return ok(null);
        case '/orders/checkout': {
          ST.checkouts.push(body);
          const items = body.cart_ids.map(id => { const c = ST.cart.find(x => x.cart_id === id); return { cart_id: id, name: c.name, qty: c.qty, unit_price_twd: ST.serverPrice[id] }; });
          const subtotal = items.reduce((a, i) => a + i.unit_price_twd * i.qty, 0), ship_fee = subtotal >= 2500 ? 0 : 70, total = subtotal + ship_fee;
          if (body.expected_total !== total) return err(409, { code: 'PRICE_CHANGED', message: '店家剛更新了貝親奶瓶的價格，請確認新金額', details: { expected_total: body.expected_total, subtotal, ship_fee, total, items } });
          ST.cart = ST.cart.filter(c => body.cart_ids.indexOf(c.cart_id) < 0);
          return ok({ order_id: 'O-100', status: '待確認', payment_status: '待付款', created_at: iso(now), total_twd: total, ship_fee_twd: ship_fee,
            items: items.map(i => ({ name: i.name, qty: i.qty, unit_price_twd: i.unit_price_twd, item_status: '待採買', source: 'text' })),
            pickup: '宅配到府', pickup_addr: ST.profile.home_addr, recipient_name: body.recipient_name || ST.profile.display_name });
        }
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const p = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + p;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: p.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), txt = async s => (await page.textContent(s) || '').replace(/\s+/g, ' ');
  const res = {};
  await page.goto('http://demo.local/'); await W(2000);
  // 團卡
  await page.evaluate(() => fold('sched', true)); await page.evaluate(() => render()); await W(300);
  await page.evaluate(() => { const d = document.querySelector('section.trip details'); if (d) d.open = true; });
  const home = await txt('#view');
  res.trip_joined = home.includes('7') && home.includes('人已下單');
  res.trip_region = home.includes('東京・橫濱・實體店面');
  res.trip_dates = home.includes('12/10–12/12 採買') && home.includes('12/16 回台') && home.includes('12/18 起出貨');
  res.trip_stage_now = await page.evaluate(() => { const n = document.querySelector('section.trip .step.now em'); return n && n.textContent; });
  await page.screenshot({ path: out + '/g1-home-trip.png' });
  // 付款方式只剩 bank
  res.payways_bank_only = await page.evaluate(() => JSON.stringify(payways().map(x => x[0])));
  await page.evaluate(() => payStmt('S-1')); await W(800);
  res.pay_sheet_no_credit = !(await txt('#sheet')).includes('信用卡');
  await page.evaluate(() => closeSheet());
  // 收件人：預設顯示 LINE 名稱但不送
  await page.evaluate(() => go('me')); await W(300);
  res.me_default_recipient = (await txt('#view')).includes('周小姐');
  await page.evaluate(() => editAddr()); await W(300);
  res.recipient_input_empty = await page.inputValue('#an') === '';
  await page.click('.shfoot .btn.primary'); await W(500);
  res.recipient_not_sent_when_blank = ST.meUpdates.length === 1 && !('recipient_name' in ST.meUpdates[0]);
  await page.evaluate(() => editAddr()); await W(300);
  await page.fill('#an', '周媽媽'); await page.click('.shfoot .btn.primary'); await W(500);
  res.recipient_sent = ST.meUpdates[1] && ST.meUpdates[1].recipient_name === '周媽媽';
  res.display_name_untouched = await page.evaluate(() => DB.me.name === '周小姐' && DB.me.recipient === '周媽媽');
  // 結帳：第一次 409 PRICE_CHANGED
  await page.evaluate(() => { S.pick = 'home'; go('cart'); }); await W(400);
  await page.evaluate(() => reviewOrder()); await W(800);
  res.review_total_before = (await txt('#sheet')).includes('NT$1,420');   // 500×2＋300＋宅配 120
  await page.click('.shfoot .btn.primary'); await W(1000);
  res.first_expected = ST.checkouts[0] && ST.checkouts[0].expected_total;
  res.first_recipient = ST.checkouts[0] && ST.checkouts[0].recipient_name;
  const sh = await txt('#sheet');
  res.changed_alert = sh.includes('金額有更新') && sh.includes('店家剛更新了貝親奶瓶的價格');
  res.changed_total = sh.includes('NT$1,470') && sh.includes('用新金額送出');
  res.cart_price_synced = await page.evaluate(() => S.cart.find(l => l.cid === 'C1').p);
  res.no_order_yet = await page.evaluate(() => DB.orders.length === 0);
  await page.screenshot({ path: out + '/g2-price-changed.png' });
  // 第二次用新金額
  await page.click('.shfoot .btn.primary'); await W(1000);
  res.second_expected = ST.checkouts[1] && ST.checkouts[1].expected_total;
  res.order_created = await page.evaluate(() => DB.orders.length === 1 && DB.orders[0].id === 'O-100' && S.tab === 'orders');
  await page.evaluate(() => { S.open.add('O-100'); render(); }); await W(300);
  res.order_recipient_shown = (await txt('#view')).includes('收件人：周媽媽');
  // 我的寄送申請顯示 pickup.recipient
  res.shipreq_recipient = await page.evaluate(() => { const r = document.querySelector('[data-req="SR-1"]'); return !!r && r.textContent.includes('收件人：周媽媽'); });
  await page.screenshot({ path: out + '/g3-order.png' });
  // 結帳偏好備註太長
  await page.evaluate(() => prefsSheet()); await W(300);
  res.prefs_no_credit = !(await txt('#sheet')).includes('信用卡');
  await page.evaluate(() => { document.getElementById('pfnote').removeAttribute('maxlength'); document.getElementById('pfnote').value = 'x'.repeat(201); });
  await page.evaluate(() => savePrefs()); await W(800);
  res.bad_note_inline = await page.evaluate(() => { const m = document.querySelector('#sheet .errmsg'); return m && m.textContent; });
  console.log(JSON.stringify(res, null, 1));
  console.log('pageerrors', JSON.stringify(errs));
  await b.close();
})();

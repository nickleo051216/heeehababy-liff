// 上線前必修（12/7 第 1 輪）驗收：正式模式（CFG.mock=false）＋ LIFF stub ＋ 可變假後端
// 執行：node docs/tests/prelaunch.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-prelaunch';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const wait = ms => new Promise(r => setTimeout(r, ms));

function makeBackend(profile) {
  const B = {
    profile,
    shop: { name: 'HEEEHABABY', bank_name: '華南銀行', bank_code: '008', bank_account: '111122223333', payment_deadline_days: 2,
      ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 }, show_trip_card: true, statement_days: '1,16', payways_enabled: ['bank'] },
    batch: { batch: 'T-3', name: '12/12 大阪採買', region: '大阪', close_at: iso(now + 3 * 864e5), buy_at: '12/12', back_at: '12/14', ship_at: '12/16 起', joined: 3, stage: 0 },
    broadcast: [{ send_id: 'BC-1207-001', name: '連線奶瓶', price_twd: 400, quantity: 5, remaining: 5, open: true, deadline_at: iso(now + 5 * 36e5), listed_at: iso(now) }],
    board: [{ wish_id: 'W-9', item_name: '牆上的願望', votes: 2, wants: 3, voted: false, mine: false }],
    cart: [{ cart_id: 'C1', source: 'text', name: '貝親奶瓶', price_twd: 500, qty: 1, status: 'confirmed' }],
    orders: [{ order_id: 'O-1', status: '已出貨', payment_status: '待付款', created_at: iso(now), total_twd: 570, ship_fee_twd: 70, statement_id: 'S-1',
      items: [{ name: '貝親奶瓶', qty: 1, unit_price_twd: 500, item_status: '已到貨', source: 'text' }], pickup: '7-11 測試門市',
      shipments: [{ carrier: '7-11', tracking_no: null }] },
      { order_id: 'O-2', status: '已報價', payment_status: '待付款', created_at: iso(now), total_twd: 300, ship_fee_twd: 0,
      items: [{ item_id: 'I-1', name: 'A', qty: 1, unit_price_twd: 300, item_status: '已到貨', source: 'text' }, { item_id: 'I-2', name: 'B', qty: 1, unit_price_twd: 100, item_status: '採買中', source: 'text' }], pickup: '7-11 測試門市' }],
    statements: [{ statement_id: 'S-1', order_ids: ['O-1', 'O-2'], total_amount: 870, payment_status: '待付款', created_at: iso(now) }],
    keys: {}, created: {}, hits: []
  };
  return B;
}
async function run(B, title, steps) {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] }); const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7), m = r.request().method(), key = r.request().headers()['idempotency-key'];
      let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const send = (st, env) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(env) });
      const ok = d => send(200, { ok: true, data: d }), err = (st, e) => send(st, { ok: false, error: e });
      if (m === 'POST') {
        B.hits.push(p);
        if (key && B.keys[key]) { await wait(150); return send(B.keys[key].st, B.keys[key].env); }   // 同一把 key 回第一次的結果
      }
      const remember = (st, env) => { if (key) B.keys[key] = { st, env }; B.created[p] = (B.created[p] || 0) + (st === 200 ? 1 : 0); return send(st, env); };
      const slow = async () => wait(400);   // 模擬網路慢，讓連點有機會發生
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok(B.profile);
        case '/me/update': Object.assign(B.profile, body); return ok(B.profile);
        case '/home/summary': return ok({ shop: B.shop, batch: B.batch, broadcast: B.broadcast, price_table: [], todo: {} });
        case '/cart/list': return ok(B.cart);
        case '/wishes/list': return ok([]);
        case '/wishes/board': return ok(B.board);
        case '/orders/list': return ok(B.orders);
        case '/statements/list': return ok({ statements: B.statements });
        case '/ship-requests/list': return ok([]);
        case '/orders/checkout': {
          await slow();
          if (body.pickup.type === 'cvs' && !B.profile.cvs_store_name) return remember(400, { ok: false, error: { code: 'PICKUP_INCOMPLETE', message: '還沒有取貨門市，請先設定' } });
          if (body.invoice.type === 'carrier' && !/^\/[0-9A-Z.+-]{7}$|^[A-Z]{2}\d{14}$/.test(body.invoice.carrier || '')) return remember(400, { ok: false, error: { code: 'INVOICE_INCOMPLETE', message: 'invoice incomplete' } });
          const n = (B.created[p] || 0) + 1;
          return remember(200, { ok: true, data: { order_id: 'O-10' + n, status: '待確認', payment_status: '待付款', created_at: iso(now), total_twd: body.expected_total, ship_fee_twd: 70,
            items: [{ name: '貝親奶瓶', qty: 1, unit_price_twd: 500, item_status: '待採買', source: 'text' }], pickup: '超商' } });
        }
        case '/wishes/plus': { await slow(); const w = B.board[0]; w.voted = body.on; w.votes += body.on ? 1 : -1; w.wants = w.votes + 1;
          return remember(200, { ok: true, data: { wish_id: w.wish_id, voted: w.voted, votes: w.votes, wants: w.wants } }); }
        case '/broadcast/shout': { await slow(); const it = B.broadcast[0]; it.remaining -= body.qty;
          return remember(200, { ok: true, data: { granted: body.qty, remaining: it.remaining, cart_item: { cart_id: 'CB' + it.remaining } } }); }
        case '/wishes/create': await slow(); return remember(200, { ok: true, data: { wish_id: 'W-' + Date.now(), item_name: body.item_name || '許願' } });
        case '/ship-requests/create': await slow(); return remember(200, { ok: true, data: { request_id: 'SR-' + Date.now(), kind: body.kind, kind_zh: '拆單', status: 'pending', status_zh: '審核中', order_ids: [body.order_id || 'O-2'], created_at: iso(now) } });
        case '/statements/report-transfer': await slow(); return remember(200, { ok: true, data: { statement_id: body.statement_id, payment_status: '待官方確認', last_five_matched: body.last5 } });
        case '/statements/early': await slow(); return remember(200, { ok: true, data: { statement_id: 'S-9', order_ids: ['O-2'], total_amount: 300, payment_status: '待付款', created_at: iso(now) } });
        case '/me/checkout-prefs': if (m === 'POST') return ok(body); return ok(null);
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(2000);
  const res = await steps(page);
  res.pageerrors = errs;
  console.log('==== ' + title + '\n' + JSON.stringify(res, null, 1));
  await b.close();
  return res;
}
const W = (page, ms) => page.waitForTimeout(ms);
const txt = async (page, s) => (await page.textContent(s) || '').replace(/\s+/g, ' ');

(async () => {
  // ---------- 1. 新會員第一次進來：沒有示範門市、沒有地址、沒有載具 ----------
  const NEW = makeBackend({ line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now) });
  await run(NEW, '新會員', async page => {
    const r = {};
    await page.evaluate(() => go('me')); await W(page, 300);
    const me = await txt(page, '#view');
    r.no_demo_store = !me.includes('板橋') && me.includes('尚未設定取貨門市');
    r.no_demo_addr = !me.includes('文化路') && me.includes('尚未設定宅配收件資訊');
    r.no_demo_carrier = !me.includes('/AB12');
    await page.screenshot({ path: out + '/p1-new-member-me.png' });
    // 沒門市結帳被擋
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await W(page, 400);
    r.cart_shows_missing_store = (await txt(page, '#view')).includes('尚未設定取貨門市');
    await page.screenshot({ path: out + '/p2-cart-no-store.png', fullPage: true });
    await page.evaluate(() => reviewOrder()); await W(page, 800);
    r.checkout_blocked_store = (await txt(page, '#sheet')).includes('設定取貨門市') && NEW.hits.indexOf('/orders/checkout') < 0;
    r.store_form_manual = await page.evaluate(() => !!document.querySelector('#sn') && !!document.querySelector('#sbrand') && !document.querySelector('.store'));
    r.official_links = await page.evaluate(() => [...document.querySelectorAll('#sheet a')].map(a => a.href).join(' '));
    await page.screenshot({ path: out + '/p3-store-form.png' });
    // 門市表單驗證：沒填名稱、地址
    await page.click('.shfoot .btn.primary'); await W(page, 300);
    r.store_form_errors = await page.evaluate(() => [...document.querySelectorAll('#sheet .errmsg')].map(x => x.textContent).join('|'));
    await page.fill('#sn', '大安和平門市'); await page.fill('#sa', '台北市大安區和平東路 1 號');
    await page.click('.shfoot .btn.primary'); await W(page, 600);
    r.store_saved = NEW.profile.cvs_store_name === '大安和平門市' && NEW.profile.cvs_brand === '7-11';
    // 宅配缺欄位被擋
    await page.evaluate(() => { S.pick = 'home'; go('cart'); }); await W(page, 300);
    await page.evaluate(() => reviewOrder()); await W(page, 800);
    r.checkout_blocked_home = await page.evaluate(() => [...document.querySelectorAll('#sheet .errmsg')].map(x => x.textContent).join('|'));
    await page.screenshot({ path: out + '/p4-home-missing.png' });
    await page.fill('#ap', '0912-34'); await page.click('.shfoot .btn.primary'); await W(page, 300);
    r.bad_phone_still_blocked = (await page.evaluate(() => document.querySelector('#ap').classList.contains('err'))) && !NEW.profile.phone;
    await page.fill('#ap', '0912-345-678'); await page.fill('#ad', '台北市大安區測試路 1 號'); await page.click('.shfoot .btn.primary'); await W(page, 600);
    r.home_saved_phone_normalized = NEW.profile.phone === '0912345678';
    // 錯誤載具被擋
    await page.evaluate(() => { S.inv = 'carrier'; reviewOrder(); }); await W(page, 800);
    r.carrier_blocked = (await page.evaluate(() => !!document.querySelector('#cr'))) && NEW.hits.indexOf('/orders/checkout') < 0;
    await page.fill('#cr', '/ab12'); await page.click('.shfoot .btn.primary'); await W(page, 300);
    r.bad_carrier_error = await page.evaluate(() => (document.querySelector('#sheet .errmsg') || {}).textContent || '');
    await page.fill('#cr', 'ab12345678901234'); await page.click('.shfoot .btn.primary'); await W(page, 600);
    r.citizen_cert_ok_uppercased = NEW.profile.carrier === 'AB12345678901234';
    // 快速點兩次結帳只成立一筆
    await page.evaluate(() => { S.pick = 'cvs'; reviewOrder(); }); await W(page, 800);
    await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); b.click(); b.click(); });
    await W(page, 200);
    r.checkout_btn_busy = await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); return b ? b.textContent + '|' + b.disabled : 'closed'; });
    await W(page, 1200);
    r.checkout_once = NEW.created['/orders/checkout'] === 1 && (await page.evaluate(() => DB.orders.filter(o => /^O-10/.test(o.id)).length)) === 1;
    return r;
  });

  // ---------- 2. 同名會員（後端加尾碼）＋連點、F4 ----------
  const DUP = makeBackend({ line_user_id: 'U2', nickname: '周_2', display_name: '周', status: '已綁定', created_at: iso(now), phone: '0912345678',
    home_addr: '台北市', cvs_brand: '全家', cvs_store_name: '測試店', cvs_addr: '台北市測試路', carrier: '/ABC1234' });
  await run(DUP, '同名會員＋連點＋順手修', async page => {
    const r = {};
    await page.evaluate(() => go('me')); await W(page, 300);
    r.same_name_ok = (await txt(page, '#view')).includes('@周_2');
    // 首頁：12/16 起 起出貨、BC- 代碼
    await page.evaluate(() => { go('home'); const d = document.querySelector('section.trip details'); if (d) d.open = true; }); await W(page, 300);
    const home = await txt(page, '#view');
    r.no_double_qi = home.includes('12/16 起出貨') && !home.includes('起 起出貨');
    r.no_bc_code_home = !home.includes('BC-');
    // 連線 +1 連點兩下只送一次
    await page.evaluate(() => { DB.me.shoutAck = true; go('live'); }); await W(page, 300);
    await page.evaluate(() => { shout('BC-1207-001', 1); shout('BC-1207-001', 1); }); await W(page, 150);
    r.shout_busy_btn = (await txt(page, '#view')).includes('送出中…');
    await W(page, 900);
    r.shout_once = DUP.created['/broadcast/shout'] === 1 && (await page.evaluate(() => S.cart.filter(l => l.src === 'broadcast').reduce((a, l) => a + l.q, 0))) === 1;
    r.no_bc_code_live = !(await txt(page, '#view')).includes('BC-');
    // 許願牆 +1 連點：只送一次，數字以後端為準
    await page.evaluate(() => { S.wishView = 'wall'; go('wish'); loadBoard(true); }); await W(page, 600);
    await page.evaluate(() => { wishPlus('W-9'); wishPlus('W-9'); }); await W(page, 150);
    r.plus_busy = (await txt(page, '#view')).includes('送出中…');
    await W(page, 900);
    r.plus_once = DUP.created['/wishes/plus'] === 1 && (await page.evaluate(() => DB.board[0].votes)) === 3;
    // 許願送出連點
    await page.evaluate(() => wishQuick('text')); await W(page, 300);
    await page.fill('#wsrc_text', '連點測試');
    await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); b.click(); b.click(); }); await W(page, 1200);
    r.wish_once = DUP.created['/wishes/create'] === 1;
    // 拆單申請連點
    await page.evaluate(() => { go('orders'); S.shipSel = new Set(['O-2']); shipStart('split'); }); await W(page, 400);
    await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); if (b) { b.click(); b.click(); } }); await W(page, 1200);
    r.ship_once = DUP.created['/ship-requests/create'] === 1;
    // 出貨追蹤沒有單號
    await page.evaluate(() => { S.oFilter = 'live'; S.open.add('O-1'); render(); }); await W(page, 300);
    const ord = await txt(page, '#view');
    r.tracking_no_null = !ord.includes('null') && ord.includes('單號待更新');
    await page.screenshot({ path: out + '/p5-tracking.png', fullPage: true });
    // 匯款回報：連點只送一次，之後不會變「共 0 筆訂單」
    await page.evaluate(() => { S.oFilter = 'stmt'; render(); payStmtView('S-1'); doPay('S-1'); }); await W(page, 800);
    await page.fill('#l5', '12345');
    await page.evaluate(() => { const b = [...document.querySelectorAll('#sheet .btn.primary')].find(x => /後五碼/.test(x.textContent)); b.click(); }); await W(page, 50);
    await page.evaluate(() => submitFive('S-1')); await W(page, 1000);
    r.report_once = DUP.created['/statements/report-transfer'] === 1;
    r.stmt_count_kept = (await txt(page, '#view')).includes('共 2 筆訂單');
    await page.screenshot({ path: out + '/p6-stmt-after-report.png' });
    // 提前結帳連點
    await page.evaluate(() => earlyAsk()); await W(page, 300);
    await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); b.click(); b.click(); }); await W(page, 1200);
    r.early_once = DUP.created['/statements/early'] === 1;
    // 同一次操作同一把 key：重送同 key 時後端回第一次的結果
    r.idem_keys_unique_per_op = Object.keys(DUP.keys).length === Object.values(DUP.created).reduce((a, b) => a + b, 0);
    return r;
  });

  // ---------- 3. 後端回 PICKUP_INCOMPLETE／INVOICE_INCOMPLETE ----------
  const ERR = makeBackend({ line_user_id: 'U3', nickname: '林', display_name: '林', status: '已綁定', created_at: iso(now), phone: '0912345678',
    home_addr: '台北市', cvs_brand: '7-11', cvs_store_name: '', cvs_addr: '', carrier: '/ABC1234' });
  await run(ERR, '後端擋下的錯誤', async page => {
    const r = {};
    // 前台以為有門市（例如別的裝置剛刪掉），後端回 PICKUP_INCOMPLETE → 帶到設定門市
    await page.evaluate(() => { Object.assign(DB.me, { pickup: '7-11 舊門市', pickupAddr: '舊地址' }); S.pick = 'cvs'; S.inv = 'carrier'; reviewOrder(); }); await W(page, 800);
    await page.evaluate(() => document.querySelector('.shfoot .btn.primary').click()); await W(page, 2200);
    r.pickup_incomplete_to_form = await page.evaluate(() => !!document.querySelector('#sn'));
    // 載具在後端被判定格式錯 → 「發票載具格式不正確」
    ERR.profile.cvs_store_name = '有了'; await page.evaluate(() => { DB.me.carrier = '/ABC1234'; closeSheet(); reviewOrder(); }); await W(page, 800);
    await page.route('**/api/v1/orders/checkout', rr => rr.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'INVOICE_INCOMPLETE', message: 'x' } }) }));
    await page.evaluate(() => document.querySelector('.shfoot .btn.primary').click()); await W(page, 500);
    r.invoice_toast = await page.textContent('#toast');
    await W(page, 1500);
    r.invoice_to_form = await page.evaluate(() => !!document.querySelector('#cr'));
    return r;
  });
})();

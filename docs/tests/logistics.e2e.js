// 第 4 輪：綠界物流（電子地圖選門市）
// 驗證：整頁跳到綠界地圖再回來，畫面狀態保留、門市更新；失敗也能回來；出貨申請也能選；取件人姓名檢查；
//       logistics_enabled=false 走舊流程；訂單進度「已到門市／已取件／退回」
// 執行：node docs/tests/logistics.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-logi';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const ORD = (id, status, extra) => Object.assign({ order_id: id, status, payment_status: '已核對', created_at: iso(now), total_twd: 500, ship_fee_twd: 0, statement_id: 'S-1',
  pickup: '7-11 富翊門市', items: [{ name: id + ' 品項', qty: 1, unit_price_twd: 500, item_status: '已到貨', source: 'text', item_id: id + '-1' }] }, extra || {});

function baseState() {
  return {
    shop: { name: 'H', bank_name: '華南銀行', bank_code: '008', bank_account: '1', payment_deadline_days: 2, payways_enabled: ['bank'], ship_fee: { cvs: 70, home: 120 }, logistics_enabled: true },
    profile: { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now), phone: '0912345678', home_addr: '台北市大安區測試路 1 號', recipient_name: '周小美', carrier: '/ABC1234' },
    cart: [{ cart_id: 'C1', source: 'text', name: '貝親奶瓶', price_twd: 500, qty: 1, status: 'confirmed', locked: true }],
    orders: [], shipReqs: [], mapReqs: [], meUpdates: [], ecpayHits: 0, mapResp: 'form', result: 'ok', back: 'cart'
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
    // 假的綠界電子地圖：客人選了門市 → 綠界通知後端（這裡直接改會員資料）→ 導回前台
    if (u.pathname === '/fake-ecpay') {
      ST.ecpayHits++; ST.ecpayMethod = r.request().method(); ST.ecpayBody = r.request().postData() || '';
      if (ST.result === 'ok') Object.assign(ST.profile, { cvs_brand: '7-11', cvs_store_id: '235711', cvs_store_name: '富翊門市', cvs_addr: '新北市板橋區文化路一段 266 號' });
      const q = ST.result === 'ok' ? 'cvs=ok' : 'cvs=fail&cvs_msg=' + encodeURIComponent('門市資料沒有回傳，請再選一次');
      return r.fulfill({ status: 200, contentType: 'text/html', body: `<html><body>綠界地圖<script>setTimeout(()=>location.replace('/?path=${ST.back}&${q}'),150)</script></body></html>` });
    }
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7); let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const ok = d => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: d }) });
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok(ST.profile);
        case '/me/update': ST.meUpdates.push(body); Object.assign(ST.profile, body); return ok(ST.profile);
        case '/home/summary': return ok({ shop: ST.shop, batch: null, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(ST.cart);
        case '/orders/list': return ok(ST.orders);
        case '/statements/list': return ok({ statements: [] });
        case '/ship-requests/list': return ok(ST.shipReqs);
        case '/orders/checkout': if (ST.checkoutErr) return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ ok: false, error: ST.checkoutErr }) });
          return ok(ORD('O-NEW', '待確認'));
        case '/logistics/cvs-map': ST.mapReqs.push(body);
          return ok(ST.mapResp === 'form' ? { action: 'http://demo.local/fake-ecpay', method: 'POST', fields: { MerchantID: '2000132', LogisticsType: 'CVS', LogisticsSubType: { '7-11': 'UNIMARTC2C', '全家': 'FAMIC2C', '萊爾富': 'HILIFEC2C', 'OK': 'OKMARTC2C' }[body.brand], IsCollection: 'N', ServerReplyURL: 'https://api.example/logistics/cvs-reply', ExtraData: 'x' } } : { url: 'http://demo.local/fake-ecpay?brand=' + encodeURIComponent(body.brand) });
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(1800);
  const W = ms => page.waitForTimeout(ms);
  const txt = async s => ((await page.textContent(s).catch(() => '')) || '').replace(/\s+/g, ' ');
  const r = await steps(page, ST, W, txt);
  r.pageerrors = errs;
  console.log('==== ' + label + '\n' + JSON.stringify(r, null, 1));
  await b.close();
}

(async () => {
  // 1. 結帳：用地圖選門市 → 整頁跳到綠界 → 回來門市更新、剛剛填的備註和發票都還在
  await run('結帳選門市（跳轉）', null, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await W(300);
    r.map_button = await page.isVisible('[data-mapbtn]') && (await txt('[data-logi-store]')).includes('7-11・全家・萊爾富 都可以選') && !(await txt('[data-logi-store]')).includes('OK');
    await page.locator('[data-logi-store]').screenshot({ path: out + '/l1-before.png' });
    await page.evaluate(() => { S.note = '請包好一點'; S.inv = 'donate'; S.donate = '919'; });
    await page.click('[data-mapbtn]'); await W(300);
    // OK 超商 C2C 已於 2026-07-01 停止服務：預設只列三家
    r.brand_sheet = (await page.$$eval('#sheet [data-brand]', a => a.map(x => x.dataset.brand).join(','))) === '7-11,全家,萊爾富';
    await page.screenshot({ path: out + '/l2-brands.png' });
    await Promise.all([page.waitForURL(/fake-ecpay/), page.click('[data-brand="7-11"]')]);
    r.left_to_ecpay = ST.ecpayHits === 1 && ST.ecpayMethod === 'POST' && ST.ecpayBody.includes('LogisticsSubType=UNIMARTC2C') && ST.ecpayBody.includes('IsCollection=N');
    r.map_req = ST.mapReqs[0] && ST.mapReqs[0].brand === '7-11' && /liff\.line\.me\/.+\?path=cart/.test(ST.mapReqs[0].return_url);
    await page.waitForURL(/demo\.local\/\?path=cart/); await W(2200);
    r.store_after = await page.evaluate(() => DB.me.pickup + '|' + DB.me.pickupId + '|' + DB.me.pickupAddr) === '7-11 富翊門市|235711|新北市板橋區文化路一段 266 號';
    r.state_restored = await page.evaluate(() => [S.tab, S.pick, S.note, S.inv, S.donate].join('|')) === 'cart|cvs|請包好一點|donate|919';
    r.store_block = (await txt('[data-logi-store]')).includes('✓ 7-11 富翊門市') && (await txt('[data-logi-store]')).includes('店號 235711') && (await txt('[data-logi-store]')).includes('換一間門市');
    r.toast = (await txt('#toast')).includes('已選好門市：7-11 富翊門市');
    r.url_cleaned = await page.evaluate(() => !/cvs=/.test(location.search));
    r.saved_cleared = await page.evaluate(() => !sessionStorage.getItem('logi_ctx') && !localStorage.getItem('logi_ctx'));
    await page.locator('[data-logi-store]').screenshot({ path: out + '/l3-after.png' });
    return r;
  });

  // 2. 綠界回失敗：提示原因、狀態一樣保留
  await run('回來失敗', ST => { ST.result = 'fail'; }, async (page, ST, W, txt) => {
    await page.evaluate(() => { S.pick = 'cvs'; S.note = '週末再寄'; go('cart'); }); await W(300);
    await page.click('[data-mapbtn]'); await W(200);
    await Promise.all([page.waitForURL(/fake-ecpay/), page.click('[data-brand="全家"]')]);
    await page.waitForURL(/demo\.local\/\?path=cart/); await W(2200);
    return { fail_toast: (await txt('#toast')).includes('門市資料沒有回傳，請再選一次'), note_kept: await page.evaluate(() => S.note === '週末再寄' && S.tab === 'cart'),
      still_no_store: await page.isVisible('[data-mapbtn]') };
  });

  // 2b. 回來時網址參數不見（例如 ID Token 過期重新登入過）：門市有變就當作選好了
  await run('回來時沒有參數', ST => { ST.noParam = true; }, async (page, ST, W, txt) => {
    await page.evaluate(() => { S.pick = 'cvs'; S.note = '保留我'; go('cart'); }); await W(300);
    await page.click('[data-mapbtn]'); await W(200);
    await page.route('**/fake-ecpay*', r => { Object.assign(ST.profile, { cvs_brand: '全家', cvs_store_id: '9', cvs_store_name: '板橋府中店', cvs_addr: '新北市' });
      r.fulfill({ status: 200, contentType: 'text/html', body: "<script>setTimeout(()=>location.replace('/?path=cart'),150)</script>" }); });
    await Promise.all([page.waitForURL(/fake-ecpay/), page.click('[data-brand="全家"]')]);
    await page.waitForURL(/demo\.local\/\?path=cart/); await W(2200);
    return { ok_toast: (await txt('#toast')).includes('已選好門市：全家 板橋府中店'), note_kept: await page.evaluate(() => S.note === '保留我') };
  });

  // 3. 出貨申請（併單改超商）：用地圖選門市，回來時申請視窗、勾選、備註都還在；這次後端回 form POST
  await run('出貨申請選門市（form POST）', ST => { ST.mapResp = 'form'; ST.back = 'orders';
    ST.orders = [ORD('O-1', '已報價', { pickup: '宅配到府', payment_status: '待付款', statement_id: null }), ORD('O-2', '已到貨', { pickup: '宅配到府', payment_status: '待付款', statement_id: null })]; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.shipSel = new Set(['O-1', 'O-2']); S.oFilter = 'live'; go('orders'); shipStart('merge'); }); await W(300);
    await page.click('[data-way="cvs"]'); await W(100);
    r.ship_map_btn = await page.isVisible('[data-shipmap]');
    await page.fill('#shipnote', '兩張一起寄');
    await page.click('[data-shipmap]'); await W(300);
    await Promise.all([page.waitForURL(/fake-ecpay/), page.click('[data-brand="7-11"]')]);
    r.form_post = ST.ecpayMethod === 'POST' && ST.ecpayBody.includes('LogisticsSubType=UNIMARTC2C');
    r.return_to_orders = /\?path=orders/.test(ST.mapReqs[0].return_url);
    await page.waitForURL(/demo\.local\/\?path=orders/); await W(2400);
    r.sheet_back = await page.isVisible('#shipnote');
    r.note_back = (await page.inputValue('#shipnote').catch(() => '')) === '兩張一起寄';
    r.way_cvs = (await page.inputValue('#shipway').catch(() => '')) === 'cvs';
    r.sel_back = await page.evaluate(() => [...S.shipSel].sort().join(',') === 'O-1,O-2');
    r.hint_store = (await txt('#shipwayhint')).includes('7-11 富翊門市');
    await page.screenshot({ path: out + '/l4-ship.png' });
    return r;
  });

  // 4. 取件人姓名：綠界規定中文 2～5 字或英文 4～10 字
  await run('取件人姓名檢查', ST => { ST.profile.recipient_name = null; Object.assign(ST.profile, { cvs_brand: '7-11', cvs_store_id: '1', cvs_store_name: '富翊門市', cvs_addr: '新北市' }); }, async (page, ST, W, txt) => {
    const r = {};
    r.rules = await page.evaluate(() => ['周小美', '歐陽娜娜娜', '周', '歐陽娜娜娜娜', 'Mary', 'MaryChenLin', 'Mary Chen', '周2', 'Amy', '周美Amy'].map(n => ecpayNameErr(n) ? 'x' : 'o').join(''));
    r.rules_ok = r.rules === 'ooxxoxxxxx';
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await W(300);
    r.cart_warns = (await txt('[data-rcp]')).includes('中文姓名要 2～5 個字');
    await page.evaluate(() => reviewOrder()); await W(500);
    r.blocked_before_review = await page.isVisible('#rcpn') && (await txt('#toast')).includes('中文姓名要 2～5 個字');
    await page.screenshot({ path: out + '/l5-name.png' });
    await page.fill('#rcpn', 'Mary Chen'); await page.click('.shfoot .btn.primary'); await W(200);
    r.space_rejected = (await txt('#rcpn ~ .errmsg, .field .errmsg')).includes('不能有數字、空白或符號') && ST.meUpdates.length === 0;
    await page.fill('#rcpn', '周小美'); await page.click('.shfoot .btn.primary'); await W(900);
    r.saved = ST.meUpdates.length === 1 && ST.meUpdates[0].recipient_name === '周小美';
    r.review_opened = (await txt('#sheet')).includes('確認訂單');
    // 宅配不檢查
    r.home_not_checked = await page.evaluate(() => !needEcpayName('home'));
    return r;
  });

  // 4b. 後台只開放部分品牌（shop.logistics_brands）
  await run('只開放部分品牌', ST => { ST.shop.logistics_brands = ['7-11', '全家']; }, async (page, ST, W, txt) => {
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await W(300);
    const r = { brand_text: (await txt('[data-brandlist]')).includes('7-11・全家 都可以選') && !(await txt('[data-brandlist]')).includes('萊爾富') };
    await page.click('[data-mapbtn]'); await W(300);
    r.only_two = (await page.$$eval('#sheet [data-brand]', a => a.map(x => x.dataset.brand).join(','))) === '7-11,全家';
    return r;
  });

  // 4c. 前台看起來沒問題，但後端結帳回 BAD_RECIPIENT_NAME → 跳出「取件人姓名」視窗
  await run('結帳 BAD_RECIPIENT_NAME', ST => { Object.assign(ST.profile, { cvs_brand: '7-11', cvs_store_id: '1', cvs_store_name: '富翊門市', cvs_addr: '新北市' });
    ST.checkoutErr = { code: 'BAD_RECIPIENT_NAME', message: '取件人姓名不符合超商規定，請填證件上的姓名' }; }, async (page, ST, W, txt) => {
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); reviewOrder(); }); await W(600);
    await page.click('.shfoot .btn.primary'); await W(1000);
    return { name_sheet: await page.isVisible('#rcpn'), reason: (await txt('#rcpWhy')).includes('取件人姓名不符合超商規定') };
  });

  // 5. logistics_enabled=false：完全維持手動輸入門市，也不檢查綠界姓名
  await run('開關關閉走舊流程', ST => { ST.shop.logistics_enabled = false; ST.profile.recipient_name = null; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await W(300);
    r.no_map_btn = !(await page.$('[data-mapbtn]')) && !(await page.$('[data-logi-store]'));
    r.old_missing_block = await page.isVisible('[data-missing="cvs"]');
    await page.evaluate(() => pickStore()); await W(300);
    r.manual_form = await page.isVisible('#sn') && await page.isVisible('#sa');
    await page.fill('#sn', '富翊門市'); await page.fill('#sa', '新北市板橋區'); await page.click('.shfoot .btn.primary'); await W(500);
    await page.evaluate(() => reviewOrder()); await W(500);
    r.no_name_check = (await txt('#sheet')).includes('確認訂單') && !(await page.$('#rcpn'));
    r.no_map_call = ST.mapReqs.length === 0;
    return r;
  });

  // 6. 訂單進度：已到門市（醒目、期限、查件單號、到超商查件）、已取件、退回
  await run('訂單物流進度', ST => { ST.orders = [
    ORD('O-ARR', '已出貨', { logistics: { brand: '7-11' }, shipments: [{ carrier: '7-ELEVEN 交貨便', tracking_no: 'F8820045123', status: 'arrived_store', store_name: '7-11 富翊門市', pickup_deadline: iso(now + 6 * 864e5), arrived_at: iso(now - 3600e3) }] }),
    ORD('O-PICK', '已送達', { pickup: '全家 板橋府中店', logistics: { brand: '全家' }, shipments: [{ carrier: '全家店到店', tracking_no: '21880099456', status: 'picked_up', store_name: '全家 板橋府中店', arrived_at: iso(now - 2 * 864e5), picked_up_at: iso(now - 864e5) }] }),
    ORD('O-RET', '已出貨', { logistics: { brand: '萊爾富' }, shipments: [{ carrier: '萊爾富店到店', tracking_no: 'H123', status: 'returned', store_name: '萊爾富 板橋店' }] }),
    ORD('O-NODL', '已出貨', { logistics: { brand: 'UNIMART' }, shipments: [{ carrier: '7-ELEVEN 交貨便', tracking_no: 'N1', status: 'arrived_store', store_name: '7-11 板橋店', pickup_deadline: null }] }),
    ORD('O-SHIP', '已出貨', { logistics: { brand: 'FAMI' }, shipments: [{ carrier: '全家店到店', tracking_no: 'K777', status: 'shipped' }] })]; }, async (page, ST, W, txt) => {
    const r = {};
    await page.evaluate(() => { S.oFilter = 'live'; go('orders'); ['O-ARR', 'O-RET', 'O-SHIP'].forEach(id => { S.open.add(id); S.open.add(id + '-tl'); }); render(); }); await W(300);
    const card = id => page.locator('details.order', { hasText: id }).first();
    r.arr_tag = (await card('O-ARR').locator('[data-tag="arrived"]').count()) === 1;
    const pb = ((await card('O-ARR').locator('[data-pickbox]').first().textContent()) || '').replace(/\s+/g, ' ');
    r.arr_box = /已到門市，請在 \d+\/\d+ 前取貨/.test(pb) && pb.includes('7-11 富翊門市') && pb.includes('F8820045123');
    r.carrier_name_shown = (await card('O-ARR').locator('[data-shipline]').first().textContent()).includes('7-ELEVEN 交貨便');
    r.arr_track_url = await card('O-ARR').locator('[data-trackurl]').first().getAttribute('href') === 'https://eservice.7-11.com.tw/e-tracking/search.aspx';
    r.arr_timeline = await card('O-ARR').evaluate(d => d.querySelector('[data-cvsflow]').dataset.step === '4' && d.textContent.includes('目前：已到門市'));
    r.no_got_button = !(await card('O-ARR').textContent()).includes('我已收到');
    await card('O-ARR').screenshot({ path: out + '/l6-arrived.png' });
    // pickup_deadline 是 null：照綠界預設，寫「請盡快取貨」，前台不自己算天數
    await page.evaluate(() => { S.open.add('O-NODL'); S.open.add('O-NODL-tl'); render(); }); await W(200);
    const nb = ((await card('O-NODL').locator('[data-pickbox]').first().textContent()) || '').replace(/\s+/g, ' ');
    r.no_deadline_box = nb.includes('已到門市，請盡快取貨') && !/\d+ 日內|請在 .* 前取貨/.test(nb);
    r.no_deadline_tl = (await card('O-NODL').textContent()).includes('請盡快到 7-11 板橋店 取貨') && !(await card('O-NODL').textContent()).includes('7 日內');
    await page.evaluate(() => tracking('O-NODL', 0)); await W(200);
    r.no_deadline_tracking = (await txt('[data-pickup-remind]')).includes('已到門市，請盡快') && !(await txt('#sheet')).includes('7 日內');
    await page.evaluate(() => closeSheet());
    r.ret_notice = (await card('O-RET').textContent()).includes('包裹已退回');
    r.ship_step3 = await card('O-SHIP').evaluate(d => d.querySelector('[data-cvsflow]').dataset.step === '3' && d.textContent.includes('已寄出，到門市時會通知你') && d.textContent.includes('K777'));
    r.ship_track_ok = (await card('O-SHIP').locator('[data-trackurl]').first().getAttribute('href')).includes('famiport');
    r.no_ok_carrier = await page.evaluate(() => !CARRIER.cvsok && !CARRIER_CODE.OK && !CARRIER_CODE.OKMARTC2C && CVS_BRANDS.indexOf('OK') < 0);
    await page.evaluate(() => { S.oFilter = 'done'; render(); S.open.add('O-PICK'); S.open.add('O-PICK-tl'); render(); }); await W(300);
    r.picked = await card('O-PICK').evaluate(d => d.querySelector('[data-tag="picked"]') && d.querySelector('[data-cvsflow]').dataset.step === '5' && d.textContent.includes('已取件，謝謝你'));
    await page.evaluate(() => go('home')); await W(300);
    r.home_todo_deadline = /有包裹可以取貨了.*請在 \d+\/\d+ 前取件/.test(await txt('#view'));
    return r;
  });
})();

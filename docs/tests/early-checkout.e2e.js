// 12/21：「現在就結帳」搬到「進行中」— 卡片出現、點了開出對帳單並跳到付款畫面、沒有未結算訂單時不顯示、連點只送一次
// 執行：node docs/tests/early-checkout.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-early';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const iso = t => new Date(t).toISOString(), now = Date.now(), wait = ms => new Promise(r => setTimeout(r, ms));
function backend(orders) {
  return { orders, statements: [], earlyHits: 0, keys: {} };
}
const ORD = (id, status, total, stmt) => ({ order_id: id, status, payment_status: '待付款', created_at: iso(now), total_twd: total, ship_fee_twd: 0, statement_id: stmt || null, pickup: '7-11 測試',
  items: [{ name: id + ' 品項', qty: 1, unit_price_twd: total, item_status: '採買中', source: 'text' }] });
async function run(B, label, steps) {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7), key = r.request().headers()['idempotency-key'];
      const send = (st, env) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(env) });
      const ok = d => send(200, { ok: true, data: d });
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok({ line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now), carrier: '/ABC1234' });
        case '/home/summary': return ok({ shop: { name: 'H', bank_name: '華南銀行', bank_code: '008', bank_account: '123456789', payment_deadline_days: 2, payways_enabled: ['bank'] }, batch: null, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': case '/wishes/list': return ok([]);
        case '/orders/list': return ok(B.orders);
        case '/statements/list': return ok({ statements: B.statements });
        case '/statements/early': {
          if (key && B.keys[key]) { await wait(100); return send(200, B.keys[key]); }
          await wait(400); B.earlyHits++;
          const os = B.orders.filter(o => o.status !== '待確認' && !o.statement_id);
          if (!os.length) return send(409, { ok: false, error: { code: 'NOTHING_TO_BILL', message: '目前沒有可以結的訂單' } });
          const t = { statement_id: 'S-EARLY-1', order_ids: os.map(o => o.order_id), total_amount: os.reduce((a, o) => a + o.total_twd, 0), payment_status: '待付款', created_at: iso(now) };
          os.forEach(o => o.statement_id = t.statement_id); B.statements.unshift(t);
          const env = { ok: true, data: t }; if (key) B.keys[key] = env; return send(200, env);
        }
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (B.mock && fp === '/index.html') body = body.toString().replace('mock   : false', 'mock   : true');
    r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(2000);
  const res = await steps(page); res.pageerrors = errs;
  console.log('==== ' + label + '\n' + JSON.stringify(res, null, 1));
  await b.close();
}
const txt = async (page, s) => (await page.textContent(s) || '').replace(/\s+/g, ' ');
(async () => {
  // 正式模式：2 筆已報價未結算、1 筆待確認、1 筆已在對帳單
  const B = backend([ORD('O-1', '已報價', 500), ORD('O-2', '已到貨', 300), ORD('O-3', '待確認', 200), ORD('O-4', '已報價', 900, 'S-OLD')]);
  B.statements.push({ statement_id: 'S-OLD', order_ids: ['O-4'], total_amount: 900, payment_status: '待付款', created_at: iso(now) });
  await run(B, '正式模式', async page => {
    const r = {};
    await page.evaluate(() => { S.oFilter = 'live'; go('orders'); }); await page.waitForTimeout(400);
    r.card = (await page.isVisible('#earlyCard')) && (await txt(page, '#earlyCard')).includes('店家已報價 2 筆・NT$800，可以現在結帳付款');
    r.card_after_pend_before_head = await page.evaluate(() => { const c = document.querySelector('#earlyCard'), h = document.querySelector('#view .phead'); return !!c && !!h && (c.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) > 0; });
    r.order_btns = await page.$$eval('[data-early]', a => a.map(x => x.dataset.early).sort().join(','));
    r.order_btn_note = await page.evaluate(() => (document.querySelector('[data-early] .tiny') || {}).textContent || '');
    await page.evaluate(() => { DB.orders.forEach(o => S.open.add(o.id)); render(); }); await page.waitForTimeout(200);
    await page.screenshot({ path: out + '/e1-live-card.png' });
    // 同一張訂單卡最多一顆結帳按鈕：已報價的放在時間軸、已到貨的放在卡片上方
    r.one_btn_per_card = await page.evaluate(() => [...document.querySelectorAll('#view details.order')].every(d => d.querySelectorAll('[onclick^="earlyAsk"]').length <= 1));
    r.quoted_btn_on_timeline = await page.evaluate(() => { const d = [...document.querySelectorAll('#view details.order')].find(x => x.textContent.includes('O-1')); return !!d && !d.querySelector('[data-early]') && !!d.querySelector('.tl [onclick^="earlyAsk"]'); });
    // 點卡片 → 確認視窗 → 開對帳單（連點只送一次）→ 直接到付款畫面
    await page.click('#earlyCard .btn.primary'); await page.waitForTimeout(300);
    r.ask_sheet = (await txt(page, '#sheet')).includes('2 筆訂單');
    await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); b.click(); b.click(); }); await page.waitForTimeout(150);
    r.busy = await page.evaluate(() => { const b = document.querySelector('.shfoot .btn.primary'); return b ? b.textContent.trim() : ''; });
    await page.waitForTimeout(1200);
    r.early_once = B.earlyHits === 1;
    const sheet = await txt(page, '#sheet');
    r.pay_sheet_opened = sheet.includes('付款 S-EARLY-1') && sheet.includes('NT$800') && sheet.includes('選擇付款方式');
    await page.screenshot({ path: out + '/e2-pay-sheet.png' });
    await page.evaluate(() => closeSheet()); await page.waitForTimeout(200);
    r.card_gone_after = !(await page.isVisible('#earlyCard').catch(() => false)) && (await page.$$('[data-early]')).length === 0;
    r.stmt_tab_kept = await page.evaluate(() => { S.oFilter = 'stmt'; render(); return document.querySelector('#view').textContent.includes('S-EARLY-1'); });
    return r;
  });
  // 正式模式：沒有未結算訂單 → 不顯示
  const B2 = backend([ORD('O-9', '待確認', 200), ORD('O-8', '已報價', 900, 'S-X')]);
  await run(B2, '沒有未結算訂單', async page => {
    await page.evaluate(() => { S.oFilter = 'live'; DB.orders.forEach(o => S.open.add(o.id)); go('orders'); }); await page.waitForTimeout(300);
    return { no_card: !(await page.$('#earlyCard')), no_order_btn: (await page.$$('[data-early]')).length === 0 };
  });
  // NOTHING_TO_BILL：顯示訊息、留在原地
  const B3 = backend([ORD('O-7', '已報價', 400)]);
  await run(B3, 'NOTHING_TO_BILL', async page => {
    await page.evaluate(() => { S.oFilter = 'live'; go('orders'); }); await page.waitForTimeout(300);
    B3.orders[0].statement_id = 'S-ELSEWHERE';          // 另一台裝置剛開過對帳單
    await page.click('#earlyCard .btn.primary'); await page.waitForTimeout(200);
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(900);
    await page.waitForTimeout(400);
    return { card_refreshed_away: !(await page.$('#earlyCard')), toast: await page.textContent('#toast'), stayed: await page.evaluate(() => S.tab === 'orders' && S.oFilter === 'live' && !document.querySelector('#sheet.show')) };
  });
  // 示範模式
  await run({ mock: true }, '示範模式', async page => {
    const r = {};
    await page.evaluate(() => { DB.orders.forEach(o => { if (o.st >= 1 && !o.exception) o.stmt = null; }); S.oFilter = 'live'; go('orders'); }); await page.waitForTimeout(300);
    r.mock_card = await page.isVisible('#earlyCard');
    await page.click('#earlyCard .btn.primary'); await page.waitForTimeout(200);
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(600);
    r.mock_pay_sheet = (await txt(page, '#sheet')).includes('選擇付款方式');
    return r;
  });
})();

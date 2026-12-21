// 12/21 小修驗收：沒有日幣的品項不顯示「¥」；付款頁、對帳單不出現「付款完成後開立」
// 執行：node docs/tests/yen-invoice.e2e.js
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..');
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const iso = t => new Date(t).toISOString(), now = Date.now();
const API = {
  '/health': { status: 'ok' },
  '/me/profile': { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now), carrier: '/ABC1234' },
  '/home/summary': { shop: { name: 'H', bank_name: '華南銀行', bank_code: '008', bank_account: '1', payment_deadline_days: 2, payways_enabled: ['bank'] }, batch: null, broadcast: [], price_table: [], todo: {} },
  '/cart/list': [], '/wishes/list': [],
  '/orders/list': [{ order_id: 'O-1', status: '已報價', payment_status: '待付款', created_at: iso(now), total_twd: 1550, ship_fee_twd: 0, statement_id: 'S-1', pickup: '7-11 測試',
    items: [{ name: '文字單品項', qty: 1, unit_price_twd: 500, jpy_taxed: null, item_status: '採買中', source: 'text' },
            { name: '台幣標照片單', qty: 1, unit_price_twd: 350, jpy_taxed: 0, item_status: '採買中', source: 'image' },
            { name: '日幣品項', qty: 1, unit_price_twd: 700, jpy_taxed: 1309, item_status: '採買中', source: 'image' }] }],
  '/statements/list': { statements: [{ statement_id: 'S-1', order_ids: ['O-1'], total_amount: 1550, payment_status: '待付款', created_at: iso(now) }] }
};
async function run(mock) {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) { const p = u.pathname.slice(7);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: p in API ? API[p] : (p.endsWith('list') ? [] : null) }) }); }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (mock && fp === '/index.html') body = body.toString().replace('mock   : false', 'mock   : true');
    r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  const W = ms => page.waitForTimeout(ms), txt = async s => (await page.textContent(s) || '').replace(/\s+/g, ' '), r = {};
  await page.goto('http://demo.local/'); await W(2000);
  // 訂單品項：展開全部訂單
  await page.evaluate(() => { S.oFilter = 'live'; DB.orders.forEach(o => S.open.add(o.id)); go('orders'); }); await W(400);
  const rows = await page.$$eval('#view details.order .obody .row .tiny.dim', a => a.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  r.no_yen_zero = !rows.some(t => /¥0(?!\d)/.test(t));
  r.no_yen_without_jpy = mock ? true : rows.filter(t => !/1,309/.test(t)).every(t => !t.includes('¥'));
  r.yen_kept_when_jpy = mock ? true : rows.some(t => t.includes('税込 ¥1,309'));
  r.no_yen_null = !(await txt('#view')).includes('¥null') && !(await txt('#view')).includes('¥undefined');
  // 對帳單、付款頁
  await page.evaluate(() => { S.oFilter = 'stmt'; render(); }); await W(300);
  const st = await txt('#view');
  r.stmt_no_auto_invoice = !st.includes('付款完成後開立');
  r.stmt_says_shop_issues = st.includes('發票由店家另行開立') || !(await page.evaluate(() => DB.stmts.some(t => t.pay !== '已核對')));
  const sid = await page.evaluate(() => (DB.stmts.find(t => t.pay !== '已核對') || DB.stmts[0]).id);
  await page.evaluate(id => payStmtView(id), sid); await W(300);
  const pay = await txt('#sheet');
  r.pay_no_auto_invoice = !pay.includes('付款完成後開立');
  r.pay_when_shop = pay.includes('由店家開立');
  await page.evaluate(() => { closeSheet(); invoiceList(); }); await W(200);
  r.invoice_list_no_auto = !(await txt('#sheet')).includes('付款完成、發票開立後');
  r.pageerrors = errs;
  await b.close(); return r;
}
(async () => {
  console.log('==== 正式模式\n' + JSON.stringify(await run(false), null, 1));
  console.log('==== 示範模式\n' + JSON.stringify(await run(true), null, 1));
})();

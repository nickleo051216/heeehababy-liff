// 第 3 輪（12/21）：訂單五段進度（待確認→已購買→已到貨→已出貨→已送達）、已報價停在待確認並顯示付款、未到的步驟是灰色、進行中包含已購買、不認得的狀態不壞
// 執行：node docs/tests/order-5steps.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-5steps';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const iso = t => new Date(t).toISOString(), now = Date.now();
const ORD = (id, status, extra) => Object.assign({ order_id: id, status, payment_status: '待付款', created_at: iso(now), total_twd: 1000, ship_fee_twd: 0, pickup: '7-11 測試',
  items: [{ name: id + ' 品項', qty: 1, unit_price_twd: 1000, item_status: '採買中', source: 'text' }],
  status_log: [{ to_status: '待確認', ts: iso(now - 5 * 864e5) }] }, extra || {});
const ORDERS = [
  ORD('O-0', '待確認'),
  ORD('O-1', '已報價'),
  ORD('O-1S', '已報價', { statement_id: 'S-1' }),
  ORD('O-B', '已購買', { status_log: [{ to_status: '待確認', ts: iso(now - 5 * 864e5) }, { to_status: '已報價', ts: iso(now - 4 * 864e5) }, { to_status: '已購買', ts: iso(now - 2 * 864e5) }] }),
  ORD('O-2', '已到貨'),
  ORD('O-3', '已出貨', { shipments: [{ carrier: '7-11', tracking_no: null }] }),
  ORD('O-4', '已送達'),
  ORD('O-X', '缺貨'),
  ORD('O-U', '海關查驗中')];
(async () => {
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) { const p = u.pathname.slice(7);
      const data = { '/health': { status: 'ok' }, '/me/profile': { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(now) },
        '/home/summary': { shop: { name: 'H', bank_name: 'B', bank_code: '008', bank_account: '1', payment_deadline_days: 2, payways_enabled: ['bank'] }, batch: null, broadcast: [], price_table: [], todo: {} },
        '/orders/list': ORDERS, '/ship-requests/list': [],
        '/inbox/list': { items: [
          { notif_id: 'N-B', kind: 'bought', title: null, body: '你的訂單已經在日本買到', order_id: 'O-B', path: null, created_at: iso(now), read: false },
          { notif_id: 'N-A', kind: 'arrived', body: '商品已經到台灣', order_id: 'O-2', created_at: iso(now), read: false }], next_before: null }, '/statements/list': { statements: [{ statement_id: 'S-1', order_ids: ['O-1S'], total_amount: 1000, payment_status: '待付款', created_at: iso(now) }] } }[p];
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: data !== undefined ? data : (p.endsWith('list') ? [] : null) }) }); }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (process.env.MOCK && fp === '/index.html') body = body.toString().replace('mock   : false', 'mock   : true');
    r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(2000);
  const r = {};
  await page.evaluate(() => { S.oFilter = 'live'; DB.orders.forEach(o => { S.open.add(o.id); S.open.add(o.id + '-tl'); }); go('orders'); }); await page.waitForTimeout(400);
  // 進行中包含已購買、不認得的狀態留在進行中
  r.live_ids = await page.$$eval('#view details.order .oid', a => a.map(x => x.textContent.trim()).join(','));
  // 每一張的五段狀態
  const info = await page.evaluate(() => DB.orders.map(o => { const card = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === o.id);
    if (!card) return o.id + ':hidden';
    const tl = card.querySelector('.tl'); const rows = [...tl.querySelectorAll('.tlrow')];
    return o.id + ':' + tl.dataset.step + ':' + rows.map(x => x.classList.contains('later') ? 'L' : x.classList.contains('now') ? 'N' : 'D').join('') + ':' + card.querySelector('summary .pill').textContent.trim(); }));
  r.steps = info.join(' | ');
  // 已報價停在待確認＋付款
  const q = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-1');
    const n = c.querySelector('[data-quoted]'); const btn = n && n.parentNode.querySelector('button'); return (n ? n.textContent : '') + '|' + (btn ? btn.textContent.trim() + '|' + btn.getAttribute('onclick') : ''); });
  r.quoted = q;
  r.quoted_in_stmt_pay = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-1S');
    const b = c.querySelector('[data-quoted]').parentNode.querySelector('button'); return b ? b.textContent.trim() + '|' + b.getAttribute('onclick') : ''; });
  r.bought_note = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-B');
    return c.querySelector('.tlrow.now').textContent.replace(/\s+/g, ' ').trim(); });
  // 未到的步驟是灰色小圓點（不是紅色色塊）
  r.later_gray = await page.evaluate(() => { const rows = [...document.querySelectorAll('.tl .tlrow.later')]; if (!rows.length) return 'none';
    return rows.every(x => { const cs = getComputedStyle(x), d = getComputedStyle(x.querySelector('.tldot'));
      return (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent') && parseFloat(d.width) <= 9 && getComputedStyle(x.querySelector('b')).fontWeight < 600; }); });
  r.pill_colors_differ = await page.evaluate(() => { const bg = t => { const p = [...document.querySelectorAll('summary .pill')].find(x => x.textContent.trim() === t); return p && getComputedStyle(p).backgroundColor; };
    const a = bg('已報價'), b = bg('已購買'), c = bg('已到貨'); return !!a && !!b && !!c && a !== b && b !== c && a !== c; });
  r.unknown_raw = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-U');
    return c.querySelector('summary .pill').textContent.trim() + '|' + c.querySelector('.sumnote').textContent.trim(); });
  // 不再有「已收到」按鈕；已出貨說明；沒有單號顯示「單號待更新」
  r.no_received_btn = await page.evaluate(() => ![...document.querySelectorAll('#view button')].some(b => /收到/.test(b.textContent)) && typeof confirmGot === 'undefined' && !('received' in API));
  r.shipped_note = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-3');
    return c.querySelector('[data-shipped]').textContent.trim() + '|' + c.textContent.includes('單號待更新'); });
  // 截圖：已報價、已購買
  for (const id of ['O-1', 'O-B', 'O-3']) {
    await page.evaluate(id => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === id); c.querySelector('.tl').scrollIntoView({ block: 'center' }); }, id);
    await page.waitForTimeout(200); await page.screenshot({ path: `${out}/s-${id}.png` });
  }
  // 已購買：可以併單、不能拆單
  r.bought_merge_ok_split_no = await page.evaluate(() => { const o = DB.orders.find(x => x.id === 'O-B'); return canMerge(o) + '|' + canSplit(o); });
  r.bought_alert = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-B');
    return c.textContent.includes('商品回台後才能拆單先寄'); });
  await page.evaluate(() => { S.shipSel = new Set(['O-B']); render(); }); await page.waitForTimeout(200);
  r.split_card_hint = await page.evaluate(() => { const h = document.querySelector('[data-split-hint]'); return h ? h.textContent + '|' + h.closest('button').getAttribute('aria-disabled') : 'none'; });
  await page.evaluate(() => shipStart('split')); await page.waitForTimeout(200);
  r.split_blocked_toast = await page.textContent('#toast');
  r.split_sheet_not_opened = await page.evaluate(() => !document.querySelector('#sheet.show'));
  await page.evaluate(() => { S.shipSel = new Set(); render(); });
  // 站內通知：bought、arrived 的標題與連結
  await page.evaluate(() => openInbox()); await page.waitForTimeout(800);
  r.inbox_titles = await page.$$eval('.inrow b', a => a.map(x => x.textContent).join('|'));
  r.inbox_clickable = await page.$$eval('.inrow .tiny', a => a.every(x => x.textContent.includes('點一下查看')));
  await page.click('.inrow[data-nid="N-B"]'); await page.waitForTimeout(300);
  r.inbox_to_order = await page.evaluate(() => S.tab === 'orders' && S.oFilter === 'live' && S.open.has('O-B'));
  // 「已完成」分頁有已送達、缺貨，沒有已購買
  await page.evaluate(() => setOF('done')); await page.waitForTimeout(200);
  r.done_ids = await page.$$eval('#view details.order .oid', a => a.map(x => x.textContent.trim()).join(','));
  await page.evaluate(() => { S.open.add('O-4'); S.open.add('O-4-tl'); render(); }); await page.waitForTimeout(200);
  r.delivered_readonly = await page.evaluate(() => { const c = [...document.querySelectorAll('details.order')].find(d => d.querySelector('.oid').textContent.trim() === 'O-4');
    return c.querySelector('.tl').dataset.step + '|' + ![...c.querySelectorAll('button')].some(b => /收到|送達/.test(b.textContent)); });
  // 合併 #33 後：已報價但後台已收款的訂單，時間軸寫「已付款」且沒有結帳按鈕；宅配的已出貨說明不叫客人取貨
  r.paid_quoted_note = await page.evaluate(() => { const o = M.order({ order_id: 'O-PQ', status: '已報價', payment_status: '已核對', created_at: new Date().toISOString(), total_twd: 600, items: [] });
    const h = progress5(o); return h.includes('已付款') && !h.includes('可以先付款') && !h.includes('現在就結帳') && !h.includes('去付款'); });
  r.home_shipped_note = await page.evaluate(() => { const o = M.order({ order_id: 'O-HS', status: '已出貨', payment_status: '已核對', created_at: new Date().toISOString(), total_twd: 600, pickup: '宅配到府', items: [] });
    const h = progress5(o); return h.includes('宅配會直接送到府上') && !h.includes('請留意取貨通知'); });
  r.pageerrors = errs;
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();

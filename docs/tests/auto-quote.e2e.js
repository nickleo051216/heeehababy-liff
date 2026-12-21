// 第 3 輪：照片有價格就自動報價
// 全部品項都有可信價格 → 確認視窗說明「金額就確定了」、送出後回「已報價」就提示並可「現在就結帳」
// 有 AI 信心 low 的品項 → 照舊「由小幫手現場確認」，該品項標「金額待店家確認」
// 執行：node docs/tests/auto-quote.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-aq';
fs.mkdirSync(out, { recursive: true });
const FAKE_LIFF = `window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
  isLoggedIn:()=>true,getIDToken:()=>"tok",isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
  getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),state:"",ready:Promise.resolve(),permission:{query:async()=>({state:"granted"})}};`;
const now = Date.now(), iso = t => new Date(t).toISOString();
const C = (id, name, price, extra) => Object.assign({ cart_id: id, source: 'text', name, price_twd: price, qty: 1, status: 'confirmed', locked: true }, extra || {});

async function run(label, opt, steps) {
  const B = { cart: opt.cart, orders: [], statements: [], checkouts: [], autoQuote: opt.autoQuote };
  const b = await chromium.launch(); const page = await (await b.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') return r.fulfill({ status: 200, body: FAKE_LIFF, contentType: 'application/javascript' });
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/api/v1/')) {
      const p = u.pathname.slice(7); let body = null; try { body = r.request().postDataJSON(); } catch (_) {}
      const ok = d => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: d }) });
      const shop = { name: 'H', bank_name: '華南銀行', bank_code: '008', bank_account: '1', payment_deadline_days: 2, payways_enabled: ['bank'], ship_fee: { cvs: 70, home: 120 }, ship_free: { cvs: 2500, home: 4500 } };
      if (B.autoQuote !== undefined) shop.auto_quote = B.autoQuote;
      switch (p) {
        case '/health': return ok({ status: 'ok' });
        case '/me/profile': return ok({ line_user_id: 'U1', nickname: '周', display_name: '周小姐', status: '已綁定', created_at: iso(now), phone: '0912-345-678', home_addr: '台北市大安區測試路 1 號', carrier: '/ABC1234' });
        case '/home/summary': return ok({ shop, batch: null, broadcast: [], price_table: [], todo: {} });
        case '/cart/list': return ok(B.cart);
        case '/orders/list': return ok(B.orders);
        case '/statements/list': return ok({ statements: B.statements });
        case '/orders/checkout': {
          B.checkouts.push(body);
          const items = B.cart.filter(c => body.cart_ids.indexOf(c.cart_id) >= 0);
          // 後端規則：全部有價格、而且可信（不是 low，或後端標 price_trusted）→ 已報價
          const trusted = c => c.price_twd > 0 && (typeof c.price_trusted === 'boolean' ? c.price_trusted : c.ai_confidence !== 'low');
          const quoted = B.autoQuote !== false && items.every(trusted);
          const sub = items.reduce((a, c) => a + (c.price_twd || 0) * c.qty, 0), ship = sub >= 4500 ? 0 : 120;
          const o = { order_id: 'O-200', status: quoted ? '已報價' : '待確認', payment_status: '待付款', created_at: iso(now), total_twd: sub + ship, ship_fee_twd: ship, statement_id: null,
            items: items.map(c => ({ name: c.name, qty: c.qty, unit_price_twd: c.price_twd, item_status: '待採買', source: c.source })), pickup: '宅配到府' };
          B.cart = B.cart.filter(c => body.cart_ids.indexOf(c.cart_id) < 0); B.orders.unshift(o);
          return ok(o);
        }
        case '/statements/early': {
          const os = B.orders.filter(o => o.status !== '待確認' && !o.statement_id);
          const t = { statement_id: 'S-AQ-1', order_ids: os.map(o => o.order_id), total_amount: os.reduce((a, o) => a + o.total_twd, 0), payment_status: '待付款', created_at: iso(now) };
          os.forEach(o => o.statement_id = t.statement_id); B.statements.unshift(t); return ok(t);
        }
        default: return ok(p.endsWith('list') ? [] : null);
      }
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (opt.mock && fp === '/index.html') body = body.toString().replace('mock   : false', 'mock   : true');
    r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(2000);
  const txt = async s => ((await page.textContent(s).catch(() => '')) || '').replace(/\s+/g, ' ');
  const r = await steps(page, B, txt);
  r.pageerrors = errs;
  console.log('==== ' + label + '\n' + JSON.stringify(r, null, 1));
  await b.close();
}
const review = async page => { await page.evaluate(() => { S.pick = 'home'; go('cart'); }); await page.waitForTimeout(300); await page.evaluate(() => reviewOrder()); await page.waitForTimeout(700); };

(async () => {
  // 1. 全部有可信價格：文字下單、照片 high、照片 medium、喊單
  await run('全部有價格', { cart: [C('C1', '貝親奶瓶', 500), C('C2', '照片 high', 300, { source: 'image', ai_confidence: 'high' }),
    C('C3', '照片 medium', 200, { source: 'image', ai_confidence: 'medium' }), C('C4', '喊單商品', 400, { source: 'broadcast', ref: 'B1' })] }, async (page, B, txt) => {
    const r = {};
    await review(page);
    r.note_auto = await page.evaluate(() => { const n = document.querySelector('#quoteNote'); return n && n.dataset.auto === '1' && n.textContent.includes('送出後金額就確定了，可以直接結帳付款'); });
    r.no_unquoted_tag = (await page.$$('#sheet [data-unquoted]')).length === 0;
    await page.screenshot({ path: out + '/q1-review-auto.png' });
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(900);
    r.checkout_sent = B.checkouts.length === 1;
    r.placed_sheet = (await page.isVisible('#placedQuoted')) && (await txt('#placedQuoted')).includes('訂單 O-200 成立，金額 NT$1,520');
    r.no_toast_over_button = !(await txt('#toast')).includes('O-200');
    await page.screenshot({ path: out + '/q2-placed.png' });
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(400);           // 現在就結帳 → earlyAsk
    r.early_ask = (await txt('#sheet')).includes('1 筆訂單');
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(900);           // 開對帳單 → 付款畫面
    const sh = await txt('#sheet');
    r.pay_view = sh.includes('付款 S-AQ-1') && sh.includes('NT$1,520');
    return r;
  });

  // 2. 有一項 AI 信心 low：照舊待確認，該品項標「金額待店家確認」，送出後是舊提示
  await run('有 low 品項', { cart: [C('C1', '貝親奶瓶', 500), C('C2', '照片 low', 300, { source: 'image', ai_confidence: 'low' })] }, async (page, B, txt) => {
    const r = {};
    r.cart_low_pill = await page.evaluate(() => { go('cart'); const it = [...document.querySelectorAll('#view .item')].find(x => x.textContent.includes('照片 low')); return !!it && !!it.querySelector('[data-unquoted]') && it.textContent.includes('金額待店家確認'); });
    await review(page);
    r.note_manual = await page.evaluate(() => { const n = document.querySelector('#quoteNote'); return n && n.dataset.auto === '0' && n.textContent.includes('送出後由小幫手現場確認') && n.textContent.includes('標示「金額待店家確認」的品項確認後才會報價'); });
    r.low_line_tagged = await page.evaluate(() => { const t = [...document.querySelectorAll('#sheet .item')].map(x => [x.textContent.includes('照片 low'), !!x.querySelector('[data-unquoted]')]); return JSON.stringify(t) === JSON.stringify([[false, false], [true, true]]); });
    await page.screenshot({ path: out + '/q3-review-low.png' });
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(900);
    r.no_placed_sheet = !(await page.isVisible('#placedQuoted'));
    r.toast_old = (await txt('#toast')).includes('小幫手確認後計入對帳單');
    return r;
  });

  // 3. 後端 price_trusted=false 時以後端為準；auto_quote 關掉時一律照舊、不標待確認
  await run('price_trusted=false', { cart: [C('C1', '後端說不可信', 500, { source: 'image', ai_confidence: 'high', price_trusted: false })] }, async (page) => {
    await review(page);
    return { note_manual: await page.evaluate(() => document.querySelector('#quoteNote').dataset.auto === '0'), tagged: (await page.$$('#sheet [data-unquoted]')).length === 1 };
  });
  await run('auto_quote 關閉', { autoQuote: false, cart: [C('C1', '貝親奶瓶', 500), C('C2', '照片 low', 300, { source: 'image', ai_confidence: 'low' })] }, async (page) => {
    await review(page);
    return { note_manual: await page.evaluate(() => { const n = document.querySelector('#quoteNote'); return n.dataset.auto === '0' && !n.textContent.includes('金額待店家確認'); }),
      no_tags: (await page.$$('#sheet [data-unquoted]')).length === 0 };
  });

  // 4. 待確認的 low 品項：提醒可以修改
  await run('待確認 low 提醒', { cart: [C('C9', '照片待確認', 300, { source: 'image', ai_confidence: 'low', status: 'pending', locked: false, ocr_status: 'done' })] }, async (page) => {
    await page.evaluate(() => go('cart')); await page.waitForTimeout(300);
    return { low_hint: await page.evaluate(() => { const h = document.querySelector('#view [data-lowhint]'); return !!h && h.textContent.includes('可以按「修改」'); }) };
  });

  // 5. 示範模式：示範購物車都是文字下單 → 自動報價
  await run('示範模式', { mock: true, cart: [] }, async (page, B, txt) => {
    const r = {};
    await page.evaluate(() => { S.pick = 'cvs'; go('cart'); }); await page.waitForTimeout(300);
    await page.evaluate(() => reviewOrder()); await page.waitForTimeout(600);
    r.note_auto = await page.evaluate(() => (document.querySelector('#quoteNote') || {}).dataset.auto === '1');
    await page.click('.shfoot .btn.primary'); await page.waitForTimeout(800);
    r.placed_sheet = await page.isVisible('#placedQuoted');
    r.order_quoted = await page.evaluate(() => DB.orders[0].st === 1);
    return r;
  });
})();

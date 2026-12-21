// 12/21 最急：LIFF 的 ID Token 過期 → 前台整個沒資料
// 驗證：送出前就檢查 exp；過期就 logout + login 拿新 token；後端 401 expired 也走同一套；連續失敗只試 2 次就停下來給提示
// 執行：node docs/tests/idtoken-expire.e2e.js [截圖資料夾]
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '../..'), out = process.argv[2] || '/tmp/heeehababy-tok';
fs.mkdirSync(out, { recursive: true });
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (expSec, tag) => b64u({ alg: 'HS256', typ: 'JWT' }) + '.' + b64u({ iss: 'https://access.line.me', sub: 'U1', exp: expSec, tag }) + '.sig';
const nowS = () => Math.floor(Date.now() / 1000);
const iso = t => new Date(t).toISOString();

async function scenario(name, opt, fn) {
  // B.loggedOut：客人被 logout 過之後，下一次 liff.init 會拿到新的 token（模擬 LINE 自動重新登入）
  const B = { loads: 0, logout: 0, login: 0, loggedOut: false, api: 0, apiExpired: 0, served401: 0, force401: opt.force401 || 0 };
  const tokenFor = () => (opt.alwaysExpired || (!B.loggedOut && opt.startExpired)) ? jwt(nowS() - 600, 'old') : jwt(nowS() + 3600, 'new' + B.loads);
  const br = await chromium.launch(); const page = await (await br.newContext({ ...devices['iPhone 13'] })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'static.line-scdn.net') {
      B.loads++; const tok = tokenFor(); B.loggedOut = false;
      const sdk = `(function(){var tok=${JSON.stringify(tok)};
        function ping(p){try{var x=new XMLHttpRequest();x.open("GET","http://demo.local/__log/"+p,false);x.send();}catch(e){}}
        window.__setTok=function(t){tok=t;};
        window.liff={init:async()=>{},isInClient:()=>true,getOS:()=>"ios",getVersion:()=>"2",getLanguage:()=>"zh-TW",
          isLoggedIn:()=>true,getIDToken:()=>tok,isApiAvailable:()=>false,getFriendship:async()=>({friendFlag:true}),
          getProfile:async()=>({displayName:"周",userId:"U1"}),getContext:()=>({}),closeWindow:()=>ping("close"),
          logout:()=>{ping("logout");tok=null;},login:()=>{ping("login");},permission:{query:async()=>({state:"granted"})}};})();`;
      return r.fulfill({ status: 200, body: sdk, contentType: 'application/javascript' });
    }
    if (u.hostname !== 'demo.local') return r.abort();
    if (u.pathname.startsWith('/__log/')) { const k = u.pathname.slice(7); B[k] = (B[k] || 0) + 1; if (k === 'logout') B.loggedOut = true; return r.fulfill({ status: 204, body: '' }); }
    if (u.pathname.startsWith('/api/v1/')) {
      B.api++;
      const auth = r.request().headers()['authorization'] || '', tok = auth.replace(/^Bearer /, '');
      let exp = null; try { exp = JSON.parse(Buffer.from(tok.split('.')[1], 'base64').toString()).exp; } catch (_) {}
      const p = u.pathname.slice(7);
      if (p !== '/health' && ((exp && exp * 1000 < Date.now()) || B.force401 > 0)) {
        if (exp && exp * 1000 < Date.now()) B.apiExpired++; else B.force401--;
        B.served401++;
        return r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'UNAUTHENTICATED', message: 'LINE 登入已失效，請重新開啟（IdToken expired.）' } }) });
      }
      const data = { '/health': { status: 'ok' }, '/me/profile': { line_user_id: 'U1', nickname: '周', display_name: '周', status: '已綁定', created_at: iso(Date.now()) },
        '/home/summary': { shop: { name: 'H', bank_name: 'B', bank_code: '008', bank_account: '1', payment_deadline_days: 2 }, batch: null, broadcast: [], price_table: [], todo: {} },
        '/cart/list': [{ cart_id: 'C1', source: 'text', name: '測試商品', price_twd: 500, qty: 1, status: 'confirmed', locked: true }],
        '/wishes/list': [], '/orders/list': [], '/statements/list': { statements: [] } }[p];
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: data !== undefined ? data : (p.endsWith('list') ? [] : null) }) });
    }
    const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
  });
  await page.goto('http://demo.local/'); await page.waitForTimeout(opt.wait || 3500);
  const r = await fn(page, B);
  r.pageerrors = errs;
  console.log('==== ' + name + '\n' + JSON.stringify(r, null, 1));
  await br.close();
}
const loaded = page => page.evaluate(() => AUTH.ready && S.cart.some(l => l.cid === 'C1'));
const counter = page => page.evaluate(() => sessionStorage.getItem('relogin_n'));

(async () => {
  // 1. 一開就是過期的 token：init 階段就處理，不送任何必然失敗的請求
  await scenario('開機時 token 已過期', { startExpired: true }, async (page, B) => ({
    logout_once: B.logout === 1, login_once: B.login === 1,
    no_request_with_expired: B.apiExpired === 0,
    reloaded_once: B.loads === 2,
    data_loaded_after: await loaded(page),
    counter_cleared: (await counter(page)) === null,
  }));

  // 2. 開著用到一半 token 過期（回到前景）：送出前發現過期 → 重新登入 → 拿到新 token
  await scenario('使用中 token 過期', {}, async (page, B) => {
    const r = { loaded_first: await loaded(page) };
    const api0 = B.api;
    await page.evaluate(t => { window.__setTok(t); AUTH.idToken = t; SYNC.at = 0; document.dispatchEvent(new Event('visibilitychange')); }, jwt(nowS() - 10, 'stale'));
    await page.waitForTimeout(3500);
    r.no_request_with_expired = B.apiExpired === 0;
    r.logout_login = B.logout === 1 && B.login === 1;
    r.reloaded = B.loads === 2;
    r.data_loaded_after = await loaded(page);
    r.new_token_in_use = await page.evaluate(() => /"tag":"new/.test(atob(AUTH.idToken.split('.')[1])));
    r.api_called_again = B.api > api0;
    // 剩不到 60 秒也要換
    r.fresh_rule = await page.evaluate(() => [tokenFresh('x.' + btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 30 })) + '.s'), tokenFresh('x.' + btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })) + '.s'), tokenFresh('not-a-jwt')].join(','));
    return r;
  });

  // 3. 前台看起來沒過期（時鐘誤差），但後端回 401 IdToken expired → 同一套重新登入
  await scenario('後端回 401 expired', { force401: 6 }, async (page, B) => ({
    got_401: B.served401 >= 1,
    logout_login: B.logout === 1 && B.login === 1,
    reloaded: B.loads === 2,
    data_loaded_after: await loaded(page),
    no_error_toast: await page.evaluate(() => !/登入已失效/.test((document.querySelector('#toast') || {}).textContent || '')),
  }));

  // 4. 一直拿到過期 token：最多試 2 次，之後顯示「請關閉後重新開啟」，不會無限重整
  await scenario('連續失敗', { alwaysExpired: true, wait: 6000 }, async (page, B) => {
    const loads = B.loads;
    await page.waitForTimeout(3000);
    const r = {
      tried_twice: B.logout === 2 && B.login === 2,
      loads_capped: B.loads === 3 && B.loads === loads,
      no_request_with_expired: B.apiExpired === 0,
      shows_hint: await page.isVisible('#reloginFailed'),
      hint_text: ((await page.textContent('#reloginFailed').catch(() => '')) || '').includes('請關閉這個頁面後重新開啟'),
    };
    await page.screenshot({ path: out + '/t4-failed.png' });
    // 客人按「再試一次」才重新計數
    await page.click('#reloginFailed .btn.quiet'); await page.waitForTimeout(800);
    r.retry_user_initiated = B.logout === 3;
    return r;
  });

  // 5. 示範模式不受影響
  {
    const br = await chromium.launch(); const page = await (await br.newContext({ ...devices['iPhone 13'] })).newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.route('**/*', r => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'demo.local') return r.abort();
      const fp = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname), f = root + fp;
      if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(f); if (fp.endsWith('.html')) body = body.toString().replace('mock   : false', 'mock   : true');
      r.fulfill({ status: 200, body, contentType: fp.endsWith('.html') ? 'text/html' : 'image/png' });
    });
    await page.goto('http://demo.local/'); await page.waitForTimeout(1500);
    console.log('==== 示範模式\n' + JSON.stringify({ rendered: await page.evaluate(() => !!document.querySelector('#view .wrap, #view section')), relogin_noop: await page.evaluate(() => relogin('x') === false), pageerrors: errs }, null, 1));
    await br.close();
  }
})();

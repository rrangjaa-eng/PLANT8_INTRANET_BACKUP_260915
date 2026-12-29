const { chromium } = require('playwright');
const B = process.env.MANUAL_URL || 'http://localhost:3000';
async function open(id, opts = {}) {
  const browser = await chromium.launch({ args: ['--lang=ko-KR'], env: { ...process.env, LANG: 'ko_KR.UTF-8', LC_ALL: 'ko_KR.UTF-8', LANGUAGE: 'ko' } });
  const ctx = await browser.newContext({ viewport: { width: opts.w || 1440, height: opts.h || 900 }, deviceScaleFactor: opts.dsf || 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: opts.mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' : undefined });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  await page.goto(B + '/login');
  await page.fill('#id', id); await page.fill('#pass', 'plant8test');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login')), page.click('button[type=submit]')]);
  return { browser, page, B };
}
async function dump(page) {
  return page.evaluate(() => {
    const f = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,main a,.content a')].map(e => `${e.tagName}${e.name ? ' name=' + e.name : ''}${e.type ? ' type=' + e.type : ''}${e.id ? ' #' + e.id : ''} "${(e.innerText || e.value || '').slice(0, 30).replace(/\n/g,' ')}"${e.tagName==='SELECT' ? ' opts=' + [...e.options].map(o=>o.value+':'+o.text).slice(0,8).join('|') : ''}`);
    return location.pathname + location.search + '\n' + f.join('\n');
  });
}
module.exports = { open, dump, B };
async function request(page, pro, line, { tax, date, reason, remark, intent = '저장하고 승인요청' }) {
  await page.goto(B + `/payments/request?pro_num=${pro}&line=${line}`); await page.waitForLoadState('networkidle');
  if (!(await page.locator('[name=tax]').count())) console.log('REQ-BLOCKED', page.url(), (await page.evaluate(() => document.querySelector('main, .main')?.innerText || '')).slice(0, 400));
  if (tax) await page.selectOption('[name=tax]', tax);
  if (date) { await page.fill('[name=pay_date]', date); await page.waitForTimeout(200); await page.selectOption('[name=date_reason_pick]', reason || '업체 요청'); }
  await page.fill('[name=pay_remark]', remark);
  await sub(page, `button:has-text("${intent}")`);
}
module.exports.request = request;
async function sub(page, loc) { const l = typeof loc === 'string' ? page.locator(loc) : loc; await Promise.all([page.waitForResponse(r => r.request().method() === 'POST', { timeout: 20000 }), l.click()]); await page.waitForLoadState('networkidle'); await page.waitForTimeout(150); }
async function go(page, p) { await page.goto(B + p); await page.waitForLoadState('networkidle'); }
async function newProject(page, v) {
  await go(page, '/projects/new');
  await page.selectOption('[name=client]', v.client); await page.fill('[name=client_name]', v.contact);
  if (v.common) await page.selectOption('[name=common_project]', 'common');
  await page.fill('[name=projectname]', v.name); await page.fill('[name=start_date]', v.from); await page.fill('[name=end_date]', v.to || v.from);
  await page.fill('[name=place]', v.place); await page.fill('[name=targetsize]', v.target); await page.fill('[name=quotation]', String(v.pre));
  if (v.po) { await page.selectOption('[name=po_gbn]', 'Y'); await page.fill('[name=po_number]', v.po); }
  await sub(page, 'form.form-grid .actions button[type=submit]');
}
// lines: [cate1, cate2, price, qty, days, remark, execute, company]
async function quote(page, pro, lines) {
  await go(page, `/projects/${pro}/quotation`);
  for (let i = 0; i < lines.length; i++) {
    const [c1, c2, pr, q, d, rm] = lines[i];
    await page.selectOption(`#q${i}-1`, String(c1)); await page.waitForTimeout(250);
    const opts = await page.$$eval(`#q${i}-2 option`, os => os.map(o => [o.value, o.text]));
    const m = opts.find(o => o[1] === c2);
    if (m) await page.selectOption(`#q${i}-2`, m[0]); else await page.fill(`#q${i}-2t`, c2);
    const row = page.locator(`#q${i}-1`).locator('xpath=ancestor::tr');
    await row.locator('[name=price]').fill(String(pr)); await row.locator('[name=qty]').fill(String(q)); await row.locator('[name=days]').fill(String(d)); await row.locator('[name=remark]').fill(rm || '');
  }
  await sub(page, 'button:has-text("입력한 항목 모두 등록")');
}
async function execs(page, pro, lines) {
  await go(page, `/projects/${pro}/lines`);
  const nums = (await page.$$eval('input[name=l_num]', es => es.map(e => +e.value))).sort((a, b) => a - b);
  for (let i = 0; i < lines.length; i++) {
    const row = page.locator(`input[name=l_num][value="${nums[i]}"]`).locator('xpath=ancestor::tr');
    await row.locator('[name=l_execute]').fill(String(lines[i][6])); await row.locator('[name=l_company]').fill(lines[i][7] || '');
  }
  await sub(page, 'button:has-text("일괄 저장")');
  return nums;
}
function payRow(page, num) { return page.locator('tbody tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp('^\\s*' + num + '\\s*$') }) }); }
async function payApprove(page, num, due) {
  await go(page, '/payments?gyear=all');
  const row = payRow(page, num);
  if (due) await row.locator('input[name=due_date]').fill(due);
  await sub(page, row.locator('button:is(.approve,.primary,.ok)'));
}
async function payReject(page, num, reason) {
  await go(page, '/payments?gyear=all');
  const row = payRow(page, num);
  await row.locator('details.reject summary').click();
  await row.locator('[name=reason_pick]').selectOption(reason);
  await sub(page, row.locator('details.reject button[type=submit]'));
}
async function flash(page) { return page.evaluate(() => [...document.querySelectorAll('.flash')].map(e => e.innerText).filter(t => !t.startsWith('시험 기간')).join(' / ')); }
Object.assign(module.exports, { sub, go, newProject, quote, execs, payRow, payApprove, payReject, flash });
async function as(id, fn, opts) { const { browser, page } = await open(id, opts); try { return await fn(page); } finally { await browser.close(); } }
async function projAct(page, code, year = 2026) {
  await go(page, `/projects?gyear=${year}`);
  const row = page.locator('tbody tr').filter({ hasText: `[${code}]` });
  await sub(page, row.locator('button:is(.approve,.primary,.ok)').first());
  return flash(page);
}
async function invoice(page, pro, rows) {
  await go(page, `/projects/${pro}/edit`);
  for (let i = 0; i < rows.length; i++) { await page.locator('[name=invoice_money]').nth(i).fill(rows[i][0]); await page.locator('[name=invoice_date]').nth(i).fill(rows[i][1]); }
  await sub(page, 'form.form-grid .actions button[type=submit]');
  return flash(page);
}
Object.assign(module.exports, { as, projAct, invoice });
// 법인카드 양식 채우기. rows: [업체, 금액, 사용 내용, 사용일, 사용자]
async function fillCard(p, v) {
  await go(p, '/cards/new');
  await p.selectOption('[name=gubun]', v.gubun || ''); await p.waitForTimeout(200);
  if (v.event) { await p.selectOption('[name=event_num]', String(v.event)); await p.selectOption('#cat-1', String(v.c1)); await p.waitForTimeout(250); await p.fill('#cat-2t', v.c2); }
  await p.locator('[name=card_gbn]').nth(v.card).check();
  for (let i = 0; i < v.rows.length; i++) {
    if (i) { await p.click('button:has-text("항목 추가")'); await p.waitForTimeout(150); }
    const [shop, money, memo, date, user] = v.rows[i];
    await p.locator('[name=used_date]').nth(i).fill(date); await p.locator('select[name=used_name]').nth(i).selectOption(user);
    await p.locator('[name=used_reason]').nth(i).fill(shop); await p.locator('[name=used_money]').nth(i).fill(money); await p.locator('[name=used_remark]').nth(i).fill(memo);
  }
  await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.waitForTimeout(200);
}
async function card(p, v) { await fillCard(p, v); await sub(p, 'form:has([name=used_money]) button[type=submit]:has-text("등록")'); return flash(p); }
Object.assign(module.exports, { fillCard, card });

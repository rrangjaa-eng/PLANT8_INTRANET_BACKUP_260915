const { chromium } = require('playwright');
const B = process.env.MANUAL_URL || 'http://localhost:3000';
async function open(id, opts = {}) {
  const browser = await chromium.launch({ args: ['--lang=ko-KR'], env: { ...process.env, LANG: 'ko_KR.UTF-8', LC_ALL: 'ko_KR.UTF-8', LANGUAGE: 'ko' } });
  const ctx = await browser.newContext({ viewport: { width: opts.w || 1440, height: opts.h || 900 }, deviceScaleFactor: opts.dsf || 1, isMobile: !!opts.mobile, hasTouch: !!opts.mobile, locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: opts.mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' : undefined });
  // 설명서 그림은 메뉴를 펼친 모습으로 찍는다(고른 적이 없으면 1280px 이하에서 접힌다)
  if (opts.rail !== false) await ctx.addCookies([{ name: 'rail', value: 'wide', url: B }]);
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  await yes(ctx);
  await page.goto(B + '/login');
  await page.fill('#id', id); await page.fill('#pass', 'plant8test');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login')), page.click('button[type=submit]')]);
  return { browser, page, B };
}
// 인트라넷의 확인 창(src/components/Sure.tsx)도 브라우저 창처럼 저절로 「예」로 답한다. 창의 그림을 찍거나 글을 볼 때는 window.noYes = true 로 멈춘다.
// 물은 글은 window.asked 에 남는다
async function yes(ctx) {
  await ctx.addInitScript(() => {
    window.asked = [];
    const done = new WeakSet();
    new MutationObserver(() => {
      const b = document.querySelector('dialog[open] [data-yes]');
      if (!b || window.noYes || done.has(b)) return;
      done.add(b); window.asked.push(b.closest('dialog').innerText); setTimeout(() => b.click(), 0);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  });
}
async function dump(page) {
  return page.evaluate(() => {
    const f = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,main a,.content a')].map(e => `${e.tagName}${e.name ? ' name=' + e.name : ''}${e.type ? ' type=' + e.type : ''}${e.id ? ' #' + e.id : ''} "${(e.innerText || e.value || '').slice(0, 30).replace(/\n/g,' ')}"${e.tagName==='SELECT' ? ' opts=' + [...e.options].map(o=>o.value+':'+o.text).slice(0,8).join('|') : ''}`);
    return location.pathname + location.search + '\n' + f.join('\n');
  });
}
module.exports = { open, dump, B };
// hold: 칸만 채우고 누르지 않는다(press/press.js 가 두 번 누르기를 시험한다). newProject 의 hold 도 같다
async function request(page, pro, line, { tax, date, reason, remark, intent = '저장하고 승인요청', files, hold }) {
  await page.goto(B + `/payments/request?pro_num=${pro}&line=${line}`); await page.waitForLoadState('networkidle');
  if (!(await page.locator('[name=tax]').count())) console.log('REQ-BLOCKED', page.url(), (await page.evaluate(() => document.querySelector('main, .main')?.innerText || '')).slice(0, 400));
  if (tax) await page.selectOption('[name=tax]', tax);
  if (date) { await page.fill('[name=pay_date]', date); await page.waitForTimeout(200); await page.selectOption('[name=date_reason_pick]', reason || '업체 요청'); }
  await page.fill('[name=pay_remark]', remark);
  if (files) await attach(page, files);
  if (!hold) await sub(page, `button:has-text("${intent}")`);
}
module.exports.request = request;
// 증빙으로 붙일 가짜 파일. 상호·번호·금액은 지어낸 것이다. .png 는 스캔한 모습의 그림, .pdf 는 PDF
const PAPER = (title, rows) => `<meta charset="utf-8"><style>body{margin:0;padding:56px 60px;font:19px "Noto Sans KR","Noto Sans CJK KR",sans-serif;color:#222;background:#fff}h1{text-align:center;letter-spacing:.5em;font-size:34px;margin:0 0 36px}table{width:100%;border-collapse:collapse}td{border:1px solid #888;padding:13px 14px}td:first-child{background:#f1f1f1;width:32%}p{text-align:center;margin-top:44px;color:#777}</style><h1>${title}</h1><table>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table><p>설명용으로 만든 가짜 문서입니다</p>`;
async function paper(name, title, rows) {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 760, height: 960 } });
  await page.setContent(PAPER(title, rows));
  const pdf = name.endsWith('.pdf'); const buffer = pdf ? await page.pdf({ format: 'A4', printBackground: true }) : await page.screenshot();
  await browser.close(); return { name, mimeType: pdf ? 'application/pdf' : 'image/png', buffer };
}
async function attach(page, files) {
  const n = await page.locator('.pf-list .pf-thumb').count();
  await page.setInputFiles('input[aria-label="증빙 파일"]', files);
  await page.waitForFunction(c => document.querySelectorAll('.pf-list button.pf-thumb').length === c && !document.querySelector('.pf-list li.up, .pf-list li.bad'), n + files.length, { timeout: 30000 });
}
Object.assign(module.exports, { paper, attach });
async function sub(page, loc) { const l = typeof loc === 'string' ? page.locator(loc) : loc; await Promise.all([page.waitForResponse(r => r.request().method() === 'POST', { timeout: 20000 }), l.click()]); await page.waitForLoadState('networkidle'); await page.waitForTimeout(150); }
async function go(page, p) { await page.goto(B + p); await page.waitForLoadState('networkidle'); }
async function newProject(page, v) {
  await go(page, '/projects/new');
  await page.selectOption('[name=client]', v.client); await page.fill('[name=client_name]', v.contact);
  if (v.common) await page.selectOption('[name=common_project]', 'common');
  await page.fill('[name=projectname]', v.name); await page.fill('[name=start_date]', v.from); await page.fill('[name=end_date]', v.to || v.from);
  if (v.time) { await page.fill('[name=start_time]', v.time[0]); await page.fill('[name=end_time]', v.time[1]); }
  await page.fill('[name=place]', v.place); await page.fill('[name=targetsize]', v.target); await page.fill('[name=quotation]', String(v.pre));
  // PO 번호는 입력하거나 「없음」에 체크해야 저장된다
  if (v.po) await page.locator('[name=po_number]').first().fill(v.po); else await page.check('[name=po_gbn]');
  // 등록하면 그 프로젝트의 견적 화면으로 넘어간다. 부르는 쪽이 주소에서 번호를 읽으므로 넘어갈 때까지 기다린다
  if (!v.hold) { await sub(page, 'form.form-grid .actions button[type=submit]'); await page.waitForURL(u => u.pathname !== '/projects/new'); await page.waitForLoadState('networkidle'); }
}
// 참여 직원은 캘린더의 행사 창에서만 넣는다(PR 146)
async function members(page, pro, ids) {
  await go(page, `/inbox?tab=cal&ym=2026-12&pro=${pro}`);
  for (const m of ids) await page.selectOption('dialog[open] .mpick select', m);
  await sub(page, 'dialog[open] button.primary');
}
Object.assign(module.exports, { members });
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
  // PO 번호가 없는 프로젝트의 「요청」은 사유 창이 열린다
  const ask = row.locator('details.reject', { has: page.locator('summary:text-is("요청"):visible') }).first(); // 상태 칸과 결재 칸에 같은 단추가 있다
  if (await ask.count()) { await ask.locator('summary').click(); await ask.locator('[name=po_reason_pick]').selectOption('클라이언트가 발행하지 않음'); await sub(page, ask.locator('button:has-text("승인요청")')); return flash(page); }
  // 승인요청 단추는 다음에 할 일이면 .go 로 강조되고(ProjectApprove), PC 에서 숨는 단계 칸에도 같은 단추가 있어 보이는 것만 누른다
  await sub(page, row.locator('button:is(.go,.approve,.primary,.ok):visible').first());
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
async function card(p, v) { await fillCard(p, v); await sub(p, 'form:has([name=used_money]) .btn.primary'); return flash(p); }
Object.assign(module.exports, { fillCard, card });

// 찍기 전 준비: 입력칸에서 빠져나오고, 창 뒤의 어두운 바탕을 흰색으로 바꾼다(창만 찍으면 둥근 모서리에 바탕색이 남는다)
async function calm(p) {
  await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); const s = new CSSStyleSheet(); s.replaceSync('dialog::backdrop{background:#fff!important}'); document.adoptedStyleSheets = [s]; });
  await p.waitForTimeout(250);
}
Object.assign(module.exports, { calm });

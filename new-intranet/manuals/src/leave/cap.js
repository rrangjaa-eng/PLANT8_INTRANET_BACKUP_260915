// 연차 그림 찍기: 「신규기능 > 연차」 안내의 img/ 9장과 사용설명서 세 권이 함께 쓰는 ../cap/shots/leave-*.png. 차례는 ../README.md.
// 막 채운 가짜 자료(seed-fake.ts) 위에서 한 번만 돈다. 이름·날짜·일수는 index.html 의 예시와 같아야 한다. 바꾸면 두 곳을 함께 고친다.
// 앱은 ../cap/clock.js 로 켠다(MANUAL_CLOCK 파일에 오늘을 적는다). 신청은 2027년 2월, 사용촉진은 7월의 일이다.
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const L = require('../cap/lib.js');
const PC = { w: 1300, h: 900, dsf: 2 };
const IMG = n => path.join(__dirname, 'img', n + '.png'), SHOT = n => path.join(__dirname, '../cap/shots', n + '.png');
const day = d => { fs.writeFileSync(process.env.MANUAL_CLOCK, d); return new Promise(r => setTimeout(r, 400)); };
const sql = q => execFileSync('mysql', ['--default-character-set=utf8mb4', '-h', process.env.DB_HOST, '-P', process.env.DB_PORT || '3306', '-u', process.env.DB_USER, process.env.DB_NAME, '-e', q], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD } });
const save = (from, to) => fs.copyFileSync(from, to);
async function ok(p) { const bad = await p.locator('.error:visible, .flash.error').allInnerTexts(); if (bad.length) throw new Error(bad.join(' / ')); }
async function shot(p, file, sel = '.box') { await L.calm(p); await p.locator(sel).first().screenshot({ path: file }); }
const DLG = 'dialog[open]';
async function fill(p, kind, from, to, time) {
  await L.go(p, '/leave?new=1'); await p.waitForSelector(DLG + ' [name=start_date]');
  await p.selectOption('[name=kind]', kind); await p.fill('[name=start_date]', from); if (to) await p.fill('[name=end_date]', to);
  if (time) await p.selectOption('[name=start_time]', time);
  await p.waitForSelector(DLG + ' button.primary:not([disabled])', { timeout: 5000 }).catch(async () => { throw new Error([kind, from, await p.locator(DLG).innerText()].join(' / ')); });
}
async function ask(p, ...v) { await fill(p, ...v); await L.sub(p, DLG + ' button.primary'); await ok(p); }
// 「결재 대기」의 연차·휴가를 이름(과 기간)으로 찾아 승인한다
async function approve(id, texts) { await L.as(id, async p => { for (const t of texts) { await L.go(p, '/inbox'); const r = p.locator('section[aria-labelledby=inbox-leave] tbody tr').filter({ hasText: t }).first(); await L.sub(p, r.locator('button:text-is("승인")')); await ok(p); } }, PC); }
async function person(p, name) { await L.go(p, '/leave/members'); await L.go(p, await p.locator('tbody tr', { hasText: name }).locator('a').first().getAttribute('href')); }
async function calendar(p, ym, file, rows) {
  await L.go(p, `/inbox?tab=cal&ym=${ym}`);
  await shot(p, file, rows || '.box');
}
(async () => {
  if (!process.env.MANUAL_CLOCK) throw new Error('MANUAL_CLOCK 이 없습니다(../cap/clock.js)');
  sql("UPDATE fone_member SET neo_name='이예시' WHERE neo_id='staff1'; UPDATE fone_member SET neo_name='박샘플' WHERE neo_id='staff2'");
  // 부여 단추가 보이는 직원(한팀장)을 한 명 남긴다. 기준일은 그해 1월 1일부터만 받으므로 지난해 마지막 날에 입력해 둔다
  await day('2026-12-31');
  await L.as('manage', async p => {
    await L.go(p, '/settings#leave'); await L.sub(p, '#leave button:has-text("메뉴 열기")');
    await person(p, '한팀장'); await p.fill('[name=hire_date]', '2021-01-04'); await L.sub(p, 'form:has([name=hire_date]) button[type=submit]'); await ok(p);
    for (const [k, v] of Object.entries({ start_date: '2026-12-31', left_days: '0', left_to: '2026-12-31' })) await p.fill(`[name=${k}]`, v);
    await L.sub(p, 'form:has([name=left_days]) button[type=submit]'); await ok(p);
  }, PC);
  await day('2027-02-10');
  await L.as('manage', async p => {
    for (const [name, hire] of [['이예시', '2025-01-02'], ['박샘플', '2025-01-02'], ['이팀장', '2022-01-03'], ['오사원', '2025-01-02'], ['박관리', '2020-01-02']]) {
      await person(p, name); await p.fill('[name=hire_date]', hire); await L.sub(p, 'form:has([name=hire_date]) button[type=submit]'); await ok(p);
      await L.sub(p, p.locator('button:has-text("일 부여")').first()); await ok(p);
    }
    // 병가(무급) 예시: 남은 연차 1일
    await person(p, '오사원'); await p.click('a:text-is("공제")'); await p.waitForSelector(DLG + ' [name=days]');
    await p.fill('[name=days]', '14'); await p.fill('[name=reason]', '설명용 자료'); await L.sub(p, DLG + ' button.primary'); await ok(p);
  }, PC);
  await L.as('staff2', async p => { await L.newProject(p, { client: 'EXE', contact: '박과장', name: '가나다전자 신제품 발표', from: '2027-03-02', place: '예시호텔', target: '기자 100명', pre: 30000000, po: 'EXE-0302' }); await ok(p); }, PC);
  await L.as('staff1', async p => { await ask(p, '연차', '2027-01-20'); await ask(p, '오전 반차', '2027-02-05'); await ask(p, '반반차', '2027-02-04', null, '16:00'); }, PC);
  await L.as('staff2', async p => { await ask(p, '연차', '2027-03-02'); await ask(p, '재택', '2027-02-24'); }, PC);
  await approve('lead1', ['이예시', '이예시', '이예시', '박샘플', '박샘플']);
  await approve('ceo', ['이예시', '이예시', '박샘플']);
  await L.as('staff1', async p => {
    await fill(p, '연차', '2027-02-26', '2027-03-02'); await shot(p, IMG('ask-day'), DLG); save(IMG('ask-day'), SHOT('leave-ask'));
    await L.sub(p, DLG + ' button.primary'); await ok(p);
    await L.go(p, '/leave'); await shot(p, IMG('my')); save(IMG('my'), SHOT('leave-my'));
    await calendar(p, '2027-03', IMG('cal-wait'));
    await fill(p, '반반차', '2027-02-19', null, '16:00'); await shot(p, IMG('ask-quarter'), DLG);
  }, PC);
  await L.as('staff3', async p => { await fill(p, '병가', '2027-03-16', '2027-03-18'); await shot(p, IMG('ask-sick'), DLG); }, PC);
  await L.as('lead1', async p => { await L.go(p, '/inbox'); await shot(p, IMG('approve'), 'section[aria-labelledby=inbox-leave]'); save(IMG('approve'), SHOT('inbox-leave')); }, PC);
  await L.as('manage', async p => {
    await L.go(p, '/leave/members'); await shot(p, SHOT('leave-members-admin'));
    await person(p, '이예시'); await shot(p, SHOT('leave-member'));
  }, PC);
  await L.as('ceo', async p => { await L.go(p, '/leave/members'); await shot(p, SHOT('leave-members')); await L.go(p, '/leave/all'); await shot(p, IMG('all')); save(IMG('all'), SHOT('leave-all')); }, PC);
  await approve('lead1', ['이예시']); await approve('ceo', ['이예시']);
  await L.as('staff1', p => calendar(p, '2027-03', IMG('cal-done')), PC);
  // 사용촉진 1차와 사용계획서
  await day('2027-07-05');
  await L.as('manage', async p => {
    await L.go(p, '/leave/promo');
    for (const c of await p.locator('input[name=pick]:not([disabled])').all()) if (!(await c.getAttribute('aria-label')).startsWith('이예시')) await c.uncheck();
    await L.sub(p, 'button:has-text("1차 발송")'); await ok(p);
    sql("UPDATE app_leave_paper SET mail='sent'"); // 로컬에는 메일 서버가 없다
  }, PC);
  await L.as('staff1', async p => {
    await L.go(p, '/leave'); await L.go(p, await p.locator('a[href^="/leave/papers/"]').first().getAttribute('href'));
    await L.sub(p, 'button:has-text("받음 확인")'); await ok(p);
    await L.go(p, p.url().replace(L.B, '').split('?')[0] + '?doc=plan');
    await p.locator('[name=from]').first().fill('2027-08-02'); await p.locator('[name=to]').first().fill('2027-08-04');
    await L.sub(p, 'button:text-is("제출")'); await ok(p);
    await calendar(p, '2027-08', IMG('plan-cal'));
  }, PC);
  await L.as('manage', async p => { await L.go(p, '/leave/promo'); await shot(p, SHOT('leave-promo')); }, PC);
  console.log('연차 그림', fs.readdirSync(path.dirname(IMG('x'))).length, '장');
})().catch(e => { console.error(e); process.exit(1); });

// 「신규기능_리저브」 그림 세 장 다시 찍기. 차례는 ../README.md. 막 채운 가짜 자료(seed-fake.ts) 위에서 한 번만 돈다.
// 금액·이름·PO 번호는 index.html 의 예시와 같아야 한다. 바꾸면 두 곳을 함께 고친다.
const path = require('path');
const L = require('../cap/lib.js');
const W = { w: 1000, h: 900, dsf: 2 };
const PROJECTS = [
  ['staff1', { client: 'GND', contact: '김담당', name: '가나다모터스 가을 전시', from: '2026-10-15', to: '2026-10-16', place: '예시호텔', target: '고객 200명', pre: 30000000, po: 'GND-2026-019' }],
  ['staff1', { client: 'GND', contact: '김담당', name: '가나다모터스 신차 시승 행사', from: '2026-12-18', place: '예시호텔', target: '고객 200명', pre: 18000000, po: 'GND-2026-031' }],
  ['staff3', { client: 'GND', contact: '김담당', name: '가나다모터스 딜러 세미나', from: '2026-12-29', place: '예시호텔', target: '딜러 80명', pre: 12000000, po: 'GND-2026-040' }],
  ['staff1', { client: 'EXE', contact: '박과장', name: '예시전자 송년 행사', from: '2026-12-22', place: '예시호텔', target: '임직원 100명', pre: 15000000, po: 'EXE-1222' }],
];
// 이름에 그 글자가 든 항목을 고른다. 없으면 멈춘다(엉뚱한 그림이 남지 않게)
async function pick(sel, text) {
  const v = await sel.evaluate((e, t) => [...e.options].find(o => o.text.includes(t))?.value, text);
  if (v === undefined) throw new Error(`고를 항목이 없습니다: ${text}`);
  await sel.selectOption(v);
}
async function done(p) { const bad = await p.locator('.error').allInnerTexts(); if (bad.length) throw new Error(bad.join(' / ')); }
async function bill(p, client, total, date, po, amount) {
  await L.go(p, '/reserve/new'); await pick(p.locator('select[name=client_num]'), client);
  for (const [k, v] of Object.entries({ issue_date: date, total, po_no: po, amount })) await p.fill(`[name=${k}]`, v);
  await L.sub(p, 'form.panel button[type=submit]:has-text("등록")'); await done(p);
}
async function openPo(p, no) { await L.go(p, '/reserve?tab=each'); await p.locator(`main a:has-text("${no}")`).first().click(); await p.waitForSelector('[name=use_amount]'); await p.waitForLoadState('networkidle'); }
async function use(p, kind, won, basis, code, state) {
  await p.selectOption('[name=kind]', kind); await p.fill('[name=use_amount]', won);
  if (code) { await pick(p.locator('select[name=pro_num]').last(), code); await p.selectOption('select[name=state]', state); }
  await p.fill('[name=basis]', basis); await L.sub(p, 'form:has([name=use_amount]) button:has-text("등록")'); await done(p);
}
// 화면 제목부터 표 끝까지만 찍는다
async function shot(p, tab, name) {
  await L.go(p, `/reserve${tab}`);
  const clip = await p.evaluate(() => {
    const h = document.querySelector('main h1'), m = h.closest('main'), r = m.getBoundingClientRect(), top = h.getBoundingClientRect().top - 14;
    const end = Math.max(...[...m.querySelectorAll('.panel, table')].map(e => e.getBoundingClientRect().bottom)) + 22;
    return { x: r.left + scrollX, y: top + scrollY, width: r.width, height: end - top };
  });
  await p.screenshot({ path: path.join(__dirname, 'img', `${name}.png`), fullPage: true, clip });
}
(async () => {
  for (const [by, v] of PROJECTS) await L.as(by, p => L.newProject(p, v));
  await L.as('manage', async p => {
    await L.go(p, '/settings#reserve');
    if (await p.locator('#reserve button:has-text("메뉴 열기")').count()) await L.sub(p, '#reserve button:has-text("메뉴 열기")');
    await bill(p, '가나다모터스', '15000000', '2026-12-05', 'PO-2026-0101', '10000000');
    await p.fill('[name=po_no]', 'PO-2026-0102'); await p.fill('[name=amount]', '5000000'); await pick(p.locator('select[name=from_pro_num]').last(), '[26001]');
    await L.sub(p, 'button:has-text("PO별 리저브 등록")'); await done(p);
    await openPo(p, 'PO-2026-0101');
    await use(p, '사용', '6500000', '클라이언트 메일 2026.12.10', '[26002]', '확정');
    await use(p, '사용', '1000000', '클라이언트 메일 2026.12.22', '[26003]', '예정');
    await bill(p, '예시전자', '3000000', '2026-11-20', 'PO-2026-0201', '3000000');
    await openPo(p, 'PO-2026-0201');
    await use(p, '사용', '2600000', '클라이언트 메일 2026.12.15', '[26004]', '확정');
    await use(p, '환불', '400000', '잔액 환불 요청 메일 2026.12.28');
  }, W);
  await L.as('staff1', p => shot(p, '?tab=each', 'each'), W);
  await L.as('ceo', async p => { await shot(p, '', 'client'); await shot(p, '?tab=project', 'project'); }, W);
  console.log('그림 3장');
})().catch(e => { console.error(e); process.exit(1); });

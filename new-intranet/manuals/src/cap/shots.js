// 그림 찍기. build1~3 이 만든 자료에서 시작하고, 차례대로 결재·이월·잠금을 만들어 가며 찍는다(그래서 순서를 바꾸지 않는다).
// 묶음 이름을 주면 그 묶음만 돈다: node shots.js staff phoneStaff
const L = require('./lib');
const { execFileSync } = require('child_process');
const OUT = __dirname + '/shots/';
const PC = { dsf: 2 }, PH = { w: 390, h: 800, dsf: 2, mobile: true };
const T = '세금계산서, 현금영수증';
const log = (...a) => console.log(...a);
// 화면으로는 만들 수 없는 모습(업체 계좌가 뒤에 바뀜, 팀장이 빠짐)만 자료를 바로 고친다.
const sql = q => execFileSync('mysql', ['--default-character-set=utf8mb4', '-h', process.env.DB_HOST, '-P', process.env.DB_PORT || '3306', '-u', process.env.DB_USER, process.env.DB_NAME, '-e', q], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD } });
async function shot(p, name, o = {}) {
  if (o.view || o.full) { await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.waitForTimeout(250); return p.screenshot({ path: OUT + name + '.png', fullPage: !!o.full }); }
  await L.calm(p);
  const loc = typeof o.sel === 'object' ? o.sel : p.locator(o.sel || '.box').first();
  await loc.screenshot({ path: OUT + name + '.png' });
}
async function clipU(p, sels, name, pad = 14) {
  await p.waitForTimeout(200);
  const rs = [];
  for (const s of sels) rs.push(await p.locator(s).first().evaluate(e => { const q = (e.closest('label') || e).getBoundingClientRect(); return { x: q.left + scrollX, y: q.top + scrollY, r: q.right + scrollX, b: q.bottom + scrollY }; }));
  const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y)), r = Math.max(...rs.map(r => r.r)), b = Math.max(...rs.map(r => r.b));
  await p.screenshot({ path: OUT + name + '.png', fullPage: true, clip: { x: Math.max(0, x - pad), y: Math.max(0, y - pad), width: r - x + pad * 2, height: b - y + pad * 2 } });
}
const money4 = ['[name=supply]', '[name=tax]', '[name=tax_amount]', '[name=pay_money]'];
// 그해 프로젝트는 대조표에 이미 있다: 그 줄의 칸을 채우고 「저장」을 누른다
async function ledger(p, year, name, sales, cost, memo) {
  await L.go(p, `/ledger?year=${year}`);
  const row = p.locator('.ledger-tbl tbody tr').filter({ hasText: name });
  await row.locator('[name^=sales_]').fill(sales); await row.locator('[name^=cost_]').fill(cost); await row.locator('[name^=memo_]').fill(memo);
  await L.sub(p, 'button[form=ledger-all]'); return L.flash(p);
}
// 다른 연도 프로젝트는 찾아서 추가한다. pic 을 주면 등록하기 전에 찍는다
async function ledgerAdd(p, year, find, sales, cost, pic) {
  await L.go(p, `/ledger?year=${year}&find=${encodeURIComponent(find)}`);
  await p.fill('[name=sales]', sales); await p.fill('[name=cost]', cost); if (pic) await shot(p, pic);
  await L.sub(p, 'tr:has([name=sales]) button[type=submit]'); return L.flash(p);
}
async function addRow(p, i, v) {
  await p.locator('button:has-text("항목 추가")').first().click(); await p.waitForTimeout(300);
  const row = p.locator('[name=n_execute]').nth(i).locator('xpath=ancestor::tr');
  await row.locator('[name=n_cate1]').selectOption({ index: 1 });
  await row.locator('[name=n_cate2_text]').fill(v.c2);
  await row.locator('[name=n_price]').fill(String(v.price || 0));
  if (v.days) await row.locator('[name=n_days]').fill(String(v.days));
  await row.locator('[name=n_execute]').fill(String(v.exe));
  if (v.company) await row.locator('[name=n_company]').fill(v.company);
  if (v.adj) await row.locator('.adjust-pick input[type=checkbox]').check();
  if (v.remark) await row.locator('[name=n_remark]').fill(v.remark);
  await p.keyboard.press('Tab'); await p.waitForTimeout(200);
}
const pick = async (s, text) => s.selectOption(await s.evaluate((e, t) => [...e.options].find(o => o.text.includes(t)).value, text));

// 한 사람의 휴대폰 그림 네 장. down 이면 결재할 첫 건의 카드가 위 띠 바로 아래에 오게 내린다(내리는 길이를 숫자로 적어 두면 화면이 바뀔 때 카드가 잘린다)
const phone = (id, down = false) => L.as(id, async p => {
  await L.go(p, '/inbox');
  if (down) { await p.evaluate(() => { const card = [...document.querySelectorAll('tbody tr')].find(r => [...r.querySelectorAll('button')].some(b => b.textContent.trim() === '승인')); const bar = Math.max(0, ...[...document.querySelectorAll('header, .top, .band, .note-band')].filter(e => ['sticky', 'fixed'].includes(getComputedStyle(e).position) && e.getBoundingClientRect().top < 200).map(e => e.getBoundingClientRect().height)); window.scrollTo(0, card.getBoundingClientRect().top + scrollY - bar - 12); }); await p.waitForTimeout(300); }
  await shot(p, `m-${id}-home`, { view: 1 });
  await L.go(p, '/projects?gyear=2026'); await shot(p, `m-${id}-projects`, { view: 1 });
  await L.go(p, '/payments?gyear=2026'); await shot(p, `m-${id}-payments`, { view: 1 });
  await p.locator('button:has-text("전체"):visible').last().click(); await p.waitForTimeout(400); await shot(p, `m-${id}-menu`, { view: 1 });
}, PH);

// 캘린더에 등록하고(add), 보는 사람마다 찍는다(see)
const add = async (p, v, kind, members = []) => {
  await L.go(p, '/inbox?tab=cal&ym=2026-12&add=1'); if (kind) await p.check(`dialog[open] input[value="${kind}"]`);
  for (const [k, x] of Object.entries(v)) await p.fill(`dialog[open] [name=${k}]`, x);
  for (const m of members) await p.selectOption('dialog[open] .mpick select', m);
  await L.sub(p, 'dialog[open] button.primary'); log(await L.flash(p));
};
const see = async (p, aud) => {
  await L.go(p, '/inbox?tab=cal&ym=2026-12'); await shot(p, 'calendar-' + aud);
  await L.go(p, '/inbox?tab=cal&view=week&d=2026-12-22'); await shot(p, 'calendar-week-' + aud);
  await L.go(p, '/inbox?tab=cal&ym=2026-12&add=1'); await p.waitForSelector('dialog[open] [name=title]'); await shot(p, 'calendar-add-' + aud, { sel: 'dialog[open]' });
  await L.go(p, '/inbox?tab=cal&ym=2026-12&pro=1'); await p.waitForSelector('dialog[open]'); await shot(p, 'calendar-event-' + aud, { sel: 'dialog[open]' });
};

const STEP = {
  staff: () => L.as('staff1', async p => {
    await L.go(p, '/projects?gyear=2026'); await shot(p, 'staff-home', { view: 1 }); await shot(p, 'staff-projects');
    await p.locator('tbody tr').filter({ hasText: '[26002]' }).locator('button:has-text("복사"), a:has-text("복사")').first().click(); await p.waitForTimeout(400); await shot(p, 'project-copy', { sel: 'dialog[open]' });
    await L.go(p, '/projects/new');
    await p.selectOption('[name=client]', 'SPF');
    for (const [k, v] of Object.entries({ client_name: '정부장', projectname: '샘플금융 신년 VIP 간담회', start_date: '2027-01-22', end_date: '2027-01-22', start_time: '18:00', end_time: '21:00', place: '예시호텔 연회장', targetsize: 'VIP 고객 60명', quotation: '15000000', po_number: 'SPF-2027-008' })) await p.fill(`[name=${k}]`, v);
    await shot(p, 'project-new');
    await L.go(p, '/projects/1/quotation'); await shot(p, 'quotation');
    await L.go(p, '/projects/1/lines'); await shot(p, 'lines');
    await addRow(p, 0, { c2: '통역 장비', price: 1500000, days: 2, exe: 2400000, company: '샘플영상' }); await shot(p, 'lines-new');
    // 저장하지 않은 항목의 초록 선과 「일괄 저장 n건」
    await L.go(p, '/projects/1/lines'); for (const [i, v] of [[1, '현수막 4장'], [2, '기획료']]) await p.locator('[name=l_remark]').nth(i).fill(v).catch(e => log('unsaved', i, e.message.slice(0, 80)));
    await shot(p, 'lines-unsaved');
    await L.go(p, '/payments/request?num=11');
    await p.fill('[name=pay_date]', '2026-12-31'); await p.waitForTimeout(200); await p.selectOption('[name=date_reason_pick]', '계약서에 정한 지급일');
    await shot(p, 'request');
    await L.go(p, '/payments/request?num=11'); await p.selectOption('[name=tax]', '사업소득'); await clipU(p, money4, 'request-tax-biz');
    await p.selectOption('[name=tax]', T); await clipU(p, money4, 'request-tax-vat');
    await L.go(p, '/payments/request?num=8'); await shot(p, 'request-files', { sel: 'section.pf' });
    await L.go(p, '/payments/request?num=10'); await shot(p, 'request-rejected');
    await L.go(p, '/payments?gyear=2026'); await shot(p, 'payments-staff');
    await L.go(p, '/projects/2/preview'); await shot(p, 'report');
    await L.fillCard(p, { event: 1, c1: 38, c2: '현장 진행비', card: 1, rows: [['예시편의점', '32000', '현장 생수·간식', '2026-12-10', '최기획'], ['예시식당', '96000', '스태프 점심 8명', '2026-12-10', '정사원']] }); await shot(p, 'card-new');
    await L.go(p, '/partners?new=1');
    for (const [k, v] of Object.entries({ company: '예시렌탈', biz_no: '000-00-00000' })) await p.fill(`[name=${k}]`, v).catch(e => log('partner', k, e.message.slice(0, 80)));
    await shot(p, 'partners');
    await L.go(p, '/search?q=' + encodeURIComponent('예시')); await shot(p, 'search');
  }, PC),
  lead: () => L.as('lead1', async p => {
    await L.go(p, '/inbox'); await shot(p, 'inbox-lead2');
    await p.locator('button.fv-open').first().click(); await p.waitForSelector('dialog.fv[open] .fv-side dl'); await p.waitForTimeout(800); await shot(p, 'file-viewer', { sel: 'dialog.fv[open]' });
    await L.go(p, '/payments?gyear=2026'); await L.payRow(p, 8).locator('details.reject summary').click(); await L.payRow(p, 8).locator('[name=reason_pick]').selectOption('금액이 견적·계약과 다름'); await shot(p, 'payments-lead-reject');
    await L.go(p, '/projects?gyear=2026'); await shot(p, 'projects-lead');
  }, PC),
  narrow: () => L.as('lead1', async p => { await L.go(p, '/projects?gyear=2026'); await shot(p, 'projects-narrow', { view: 1 }); }, { w: 1200, h: 760, dsf: 2 }),
  phoneStaff: async () => { await phone('staff1'); await phone('lead1', true); },
  // 업체 계좌가 바뀐 뒤의 표시(「등록 계좌와 다름」)가 관리팀 그림마다 같게 먼저 바꾼다
  partnerAccount: async () => {
    // 앱의 savePartnerAccount 처럼 두 곳(나눈 값·옛 한 칸)을 함께 바꾼다.
    sql("UPDATE app_partner_account a JOIN fone_partners p ON p.num = a.partner_num SET a.account_no='220-000-009999', a.raw=CONCAT(a.bank,' 220-000-009999 ',a.holder), p.account_number=CONCAT(a.bank,' 220-000-009999 ',a.holder) WHERE p.company='샘플영상'");
  },
  manage: () => L.as('manage', async p => {
    await L.go(p, '/projects?gyear=2026'); await shot(p, 'manage-home', { view: 1 }); await shot(p, 'projects-manage');
    await L.go(p, '/payments?gyear=2026'); await shot(p, 'payments-manage');
    await L.go(p, '/payments/request?num=12'); await shot(p, 'request-manage');
    await L.go(p, '/search?q=' + encodeURIComponent('예시')); await shot(p, 'search-manage');
    await L.go(p, '/projects/4/edit'); await shot(p, 'project-edit-invoice-pre');
    await L.go(p, '/projects/carry?year=2026'); await shot(p, 'carry-pre');
  }, PC),
  // 휴대폰 그림은 같은 사람의 PC 그림과 같은 시점에 찍는다. 뒤로 미루면 건수와 합계가 서로 달라진다
  phoneManage: () => phone('manage'),
  approve: async () => log(await L.as('manage', p => L.projAct(p, 26003))),
  admin: () => L.as('manage', async p => {
    await L.go(p, '/projects/carry?year=2026');
    await L.sub(p, p.locator('tbody tr').filter({ hasText: '[26004]' }).locator('button:has-text("이월 확정")')); log(await L.flash(p));
    await L.go(p, '/projects/carry?year=2026&state=all'); await shot(p, 'carry-post');
    await L.go(p, '/projects?gyear=2027'); await shot(p, 'projects-2027');
    await L.go(p, '/projects/4/edit'); await shot(p, 'project-edit-carried');
    log(await ledger(p, 2026, '발표회', '59000000', '43100000', '퀵·주차비 현금 지출 300,000'));
    log(await ledger(p, 2026, '대리점', '17000000', '10200000', ''));
    // 내년 행사와 2027년으로 이월한 프로젝트라 2026년 대조표에는 찾아서 추가한다
    log(await ledgerAdd(p, 2026, '킥오프', '10000000', '0', 'ledger-find')); log(await ledgerAdd(p, 2026, '샘플금융', '30000000', '0'));
    await L.go(p, '/ledger?year=2026'); await shot(p, 'ledger');
    await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: 1123, height: 794 }); await shot(p, 'ledger-print', { full: 1 }); await p.emulateMedia({ media: 'screen' }); await p.setViewportSize({ width: 1440, height: 900 });
    await L.go(p, '/ledger?tab=basis&year=2026'); await shot(p, 'ledger-basis');
    await L.go(p, '/members'); await shot(p, 'members');
    await L.go(p, await p.locator('tr', { hasText: 'lead1' }).locator('a', { hasText: '수정' }).first().getAttribute('href')); await shot(p, 'member-edit');
    await L.go(p, '/settings'); for (const i of ['notice', 'years', 'teams', 'payment', 'mail', 'login', 'screen', 'leave']) await shot(p, 'settings-' + i, { sel: '#' + i }).catch(e => log('settings', i, e.message.slice(0, 80)));
    await L.go(p, '/settings/sync'); await shot(p, 'sync', { full: 1 });
    await L.go(p, '/profile'); await shot(p, 'profile');
    // 카드·비용 분류 「사용 중지」
    await L.go(p, '/cards/master?new=1'); await p.fill('[name=card_name]', '법인카드 4 (예전 카드)'); await p.fill('[name=card_num]', '6666'); await L.sub(p, 'form:has([name=card_num]) button:has-text("등록")'); log(await L.flash(p));
    await L.go(p, '/cards/master'); await L.sub(p, p.locator('tbody tr').filter({ hasText: '6666' }).locator('button:has-text("사용 중지")')); log(await L.flash(p));
    await L.go(p, '/cards/master'); await shot(p, 'cards-master-manage');
    await L.go(p, '/settings/categories'); await L.sub(p, p.locator('tr', { has: p.locator('td:text-is("FOLLOW UP")') }).locator('button:has-text("사용 중지")')); log(await L.flash(p));
    await L.go(p, '/settings/categories?c1=31'); await L.sub(p, p.locator('#detail tr', { has: p.locator('input[value="Leaflet"]') }).locator('button:has-text("사용 중지")')); log(await L.flash(p));
    await L.go(p, '/settings/categories'); await shot(p, 'categories', { full: 1 });
    await L.go(p, '/settings/categories?c1=31'); await shot(p, 'categories-sub', { sel: '#detail' });
  }, PC),
  ledgerCeo: () => L.as('ceo', async p => { await L.go(p, '/ledger?year=2026'); await shot(p, 'ledger-ceo'); await L.go(p, '/ledger?tab=basis&year=2026'); await shot(p, 'ledger-basis-ceo'); }, PC),
  // 캘린더: 일정·공지·휴일을 화면에서 등록한다. 대표 그림은 대표 목록과 같은 시점이어야 행사가 서로 맞는다
  calendar: async () => {
    await L.as('staff3', async p => { await add(p, { title: '대리점 세미나 정산 회의', start_date: '2026-12-22', start_time: '14:00' }, null, ['staff1']); }, PC);
    await L.as('manage', async p => {
      await add(p, { title: '연말정산 서류 제출', start_date: '2026-12-21', end_date: '2026-12-23' }, '공지');
      await add(p, { title: '창립기념일', start_date: '2026-12-24' }, '휴일');
      await see(p, 'admin');
    }, PC);
    await L.as('staff1', p => add(p, { title: '행사장 사전 답사', start_date: '2026-12-15', start_time: '10:00', end_time: '12:00', memo: '예시호텔 로비에서 만남' }), PC);
    await L.as('ceo', p => see(p, 'ceo'), PC);
  },
  // 대표는 이월과 대조표 입력이 끝난 뒤에 찍는다. 먼저 찍으면 목록과 「두 기준 매출」의 프로젝트가 서로 다르다
  ceo: () => L.as('ceo', async p => {
    await L.go(p, '/projects?gyear=2026'); await shot(p, 'ceo-home', { view: 1 }); await shot(p, 'projects-ceo');
    await L.go(p, '/inbox'); await shot(p, 'inbox-ceo');
    await L.go(p, '/payments?gyear=2026'); await shot(p, 'payments-ceo');
    await L.go(p, '/payments/request?num=9'); await shot(p, 'request-ceo');
    await L.go(p, '/search?q=' + encodeURIComponent('예시')); await shot(p, 'search-ceo');
  }, PC),
  phoneCeo: () => phone('ceo'),
  // 팀장 승인 뒤 수정, 팀장이 없어 멈춘 건
  stuck: async () => {
    log(await L.as('staff1', p => L.projAct(p, 26001)), await L.as('lead1', p => L.projAct(p, 26001)));
    await L.as('staff1', async p => {
      await L.go(p, '/projects/1/edit'); await p.fill('[name=place]', '예시호텔 그랜드볼룸 A홀');
      await L.sub(p, 'form.form-grid .actions button[type=submit]'); log(await L.flash(p));
      await shot(p, 'reopen-flash', { sel: p.locator('.flash').filter({ hasText: '팀장 승인' }) });
    }, PC);
    await L.as('staff3', async p => {
      await L.newProject(p, { client: 'GND', contact: '김담당', name: '가나다모터스 연말 워크숍', from: '2026-12-22', place: '예시호텔 세미나실', target: '임직원 40명', pre: 9000000, po: 'GND-2026-044' }); log(await L.flash(p));
      await L.go(p, '/projects/7/lines'); await addRow(p, 0, { c2: '워크숍 진행 키트', price: 800000, exe: 800000, company: '가나다인쇄' });
      await L.sub(p, 'button:has-text("일괄 저장")'); log(await L.flash(p));
      const n = await p.$$eval('input[name=l_num]', es => Math.max(...es.map(e => +e.value)));
      await L.request(p, 7, n, { tax: T, remark: '워크숍 진행 키트 제작' }); log(await L.flash(p));
      log(await L.projAct(p, 26006));
    });
    sql("UPDATE fone_member SET neo_manager='' WHERE neo_id='lead2'");
  },
  stuckShots: async () => {
    await L.as('manage', async p => {
      await L.go(p, '/inbox'); await shot(p, 'inbox-manage2');
      // 한 건을 두 표에 두지 않으므로, 관리팀이 먼저 승인한 뒤에야 보류 표로 옮겨진다
      await L.payApprove(p, 13, '2027-01-15'); log(await L.flash(p));
      await L.go(p, '/inbox'); await shot(p, 'inbox-stuck-pay', { sel: 'section[aria-labelledby=inbox-stuck-pay]' });
      await L.go(p, '/payments/request?num=7'); await shot(p, 'request-accdiff');
      await L.go(p, '/projects?gyear=2026'); await shot(p, 'projects-stuck');
      await L.go(p, '/projects/2/lines'); await p.locator('button:has-text("조정 항목 추가")').first().click(); await p.waitForTimeout(300); await shot(p, 'lines-adjust-locked');
    }, PC);
  },
  adjust: () => L.as('staff1', async p => {
    await L.go(p, '/projects/6/lines');
    await addRow(p, 0, { c2: '음향 장비 환불', exe: -50000, remark: '업체 환불(무선 마이크 2대 미사용)' });
    await addRow(p, 1, { c2: '현수막 추가분', exe: 30000, adj: true, remark: '실행가 적게 입력, 출금은 맞게 나감' });
    await L.sub(p, 'button:has-text("일괄 저장")'); log(await L.flash(p));
    await L.go(p, '/projects/6/lines'); await addRow(p, 0, { c2: '케이터링 할인', exe: -20000 }); await shot(p, 'lines-adjust');
  }, PC),
  reserve: () => L.as('manage', async p => {
    await L.go(p, '/settings#reserve'); await L.sub(p, '#reserve button:has-text("메뉴 열기")');
    await L.go(p, '/reserve/new');
    await pick(p.locator('select[name=client_num]'), '가나다모터스');
    for (const [k, v] of Object.entries({ issue_date: '2026-12-05', total: '15000000', bill_memo: '2027년 상반기 행사용 선결제', po_no: 'PO-2026-0101', amount: '10000000' })) await p.fill(`[name=${k}]`, v);
    await shot(p, 'reserve-new', { sel: 'form.panel' });
    await L.sub(p, 'form.panel button[type=submit]:has-text("등록")'); log(await L.flash(p));
    await L.go(p, '/reserve?tab=each'); const bill = await p.locator('tbody a[href^="/reserve/bill/"]').first().getAttribute('href');
    await L.go(p, bill); await p.fill('[name=po_no]', 'PO-2026-0102'); await p.fill('[name=amount]', '5000000'); await pick(p.locator('select[name=from_pro_num]').last(), '[26001]');
    await L.sub(p, 'button:has-text("PO별 리저브 등록")'); await L.go(p, bill); await shot(p, 'reserve-bill', { full: 1 });
    await L.go(p, '/reserve?tab=each'); await p.locator('tbody a:has-text("PO-2026-0101")').click(); await p.waitForLoadState('networkidle');
    const use = async (won, code, basis) => { await p.selectOption('[name=kind]', '사용'); await p.fill('[name=use_amount]', won); await pick(p.locator('select[name=pro_num]').last(), `[${code}]`); await p.fill('[name=basis]', basis); await L.sub(p, 'form:has([name=use_amount]) button:has-text("등록")'); };
    await use('6500000', 26001, '클라이언트 메일 2026.12.20'); await L.sub(p, 'tbody button:has-text("확정")'); await use('1000000', 26006, '클라이언트 메일 2026.12.22');
    await shot(p, 'reserve-po', { full: 1 });
    for (const [q, n] of [['', 'clients'], ['?tab=each', 'each'], ['?tab=project', 'project']]) { await L.go(p, '/reserve' + q); await shot(p, 'reserve-' + n); }
    await L.go(p, '/settings#reserve'); await shot(p, 'reserve-settings', { sel: '#reserve' });
  }, PC),
  // 다른 팀 행사(26006)가 있어야 흐린 모양이 찍힌다
  calendarPlan: () => L.as('staff1', p => see(p, 'plan'), PC),
  // 여러 작업을 한 뒤라 기록이 가장 많다. 계좌 열람 기록이 보이게 업체 화면을 먼저 연다.
  audit: () => L.as('manage', async p => { await L.go(p, '/partners'); await L.go(p, '/settings/audit'); await shot(p, 'audit', { full: 1 }); }),
};
(async () => {
  const want = process.argv.slice(2);
  for (const [k, f] of Object.entries(STEP)) if (!want.length || want.includes(k)) { log('---', k); await f(); }
})().catch(e => { console.error(e); process.exit(1); });

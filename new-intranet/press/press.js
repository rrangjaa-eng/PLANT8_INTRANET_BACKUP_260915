// 브라우저로 실제로 눌러 보는 시험. run.sh 가 가짜 자료를 채우고 앱을 켠 뒤 부른다.
// 누르는 일은 사용설명서 그림을 찍는 함수(manuals/src/cap/lib.js)를 그대로 쓴다. 어긋나면 까닭을 적고 화면 사진을 out/ 에 남긴다.
const fs = require('fs'), path = require('path');
const L = require('../manuals/src/cap/lib.js');
const OUT = path.join(__dirname, 'out');
const SIZES = { PC: { w: 1440, h: 900, rail: false }, 휴대폰: { w: 390, h: 844, mobile: true, rail: false } };
const TAX = '세금계산서, 현금영수증';
const LINES = [[28, 'Rental Charge', 12000000, 1, 1, '', 9000000, '예시호텔'], [31, '무대 설치', 15000000, 1, 1, '', 11500000, '예시무대']];
const project = (name, more) => ({ client: 'EXE', contact: '박과장', name, from: '2026-12-10', to: '2026-12-11', place: '예시호텔 세미나실', target: '고객 50명', pre: 20000000, po: 'PO-PRESS', ...more });

function check(ok, why) { if (!ok) throw new Error(why); }
/** 화면이 바뀌기를 기다린다. 끝내 바뀌지 않으면 why 로 알린다 */
const wait = (promise, why) => promise.catch(e => { throw new Error(`${why} (${e.message.split('\n')[0]})`); });
const see = (loc, why) => wait(loc.waitFor({ timeout: 10000 }), why);

/** 로그인해서 fn 을 하고 닫는다. 그동안 브라우저 콘솔 오류나 서버 오류가 하나라도 나면 어긋난 것이다 */
let photo = 0;
async function as(id, size, fn) {
  const { browser, page } = await wait(L.open(id, SIZES[size]), `${id} 로그인이 되지 않습니다`);
  const bad = [];
  page.setDefaultTimeout(15000);
  const all = page.context(); // 작은 새 창(페이먼트)까지 함께 본다
  all.on('page', q => q.on('dialog', d => d.accept())); // 첫 창의 확인 창은 lib.js 의 open 이 받는다
  all.on('weberror', e => bad.push(`화면 오류: ${e.error().message}`));
  all.on('console', m => { if (m.type() === 'error' && !(page.cut && m.text().includes('ERR_CONNECTION_RESET'))) bad.push(`콘솔 오류: ${m.text()}`); });
  all.on('response', r => { if (r.status() >= 500) bad.push(`서버 오류 ${r.status()}: ${r.url()}`); });
  try {
    const out = await fn(page);
    check(!bad.length, bad.join('\n'));
    return out;
  } catch (e) {
    const shots = [];
    for (const q of all.pages()) {
      const file = `${++photo}-${size === 'PC' ? 'pc' : 'phone'}-${id}.png`;
      shots.push(`${id} 의 화면 ${decodeURIComponent(q.url())}, 사진 press/out/${file}`);
      await q.screenshot({ path: path.join(OUT, file), fullPage: true }).catch(() => {});
    }
    throw new Error([e.message, ...bad.filter(b => !e.message.includes(b)), ...shots].join('\n'));
  } finally { await browser.close(); }
}

/** 지금 화면이 제대로 열렸는가: 오류 화면이 아니고 가로로 넘치지 않는다 */
async function opened(page, size, what) {
  await see(page.locator('h1:visible').first(), `${what}: 제목이 보이지 않습니다`);
  check(!(await page.locator('[data-oops], .oops').count()), `${what}: 오류 화면이 열렸습니다`);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check(wide <= SIZES[size].w, `${what}: 화면이 가로로 넘칩니다(화면 폭 ${SIZES[size].w}, 내용 폭 ${wide})`);
}
const rowsOf = (page, text) => page.locator('tbody tr').filter({ hasText: text });

/** 프로젝트를 등록하고 견적과 실행가까지 적는다. 프로젝트 번호와 견적 항목 번호를 돌려준다 */
async function makeProject(page, name) {
  await L.newProject(page, project(name));
  await L.go(page, '/projects');
  const row = rowsOf(page, name);
  await see(row, `등록한 프로젝트 「${name}」이 목록에 없습니다`);
  const pro = (await row.locator('a[href$="/edit"]').getAttribute('href')).split('/')[2];
  await L.quote(page, pro, LINES);
  const nums = await L.execs(page, pro, LINES);
  check(nums.length === LINES.length, `「${name}」 견적 항목이 ${LINES.length}건이어야 하는데 ${nums.length}건입니다`);
  return { pro, nums };
}
/** 무대 항목을 페이먼트로 올려 승인요청까지 하고 페이먼트 번호를 돌려준다 */
async function makePayment(page, name) {
  const { pro, nums } = await makeProject(page, name);
  await L.request(page, pro, nums[1], { tax: TAX, remark: '무대 설치 1일' });
  return payNum(page, name);
}
async function payNum(page, name) {
  await wait(page.waitForURL(u => u.searchParams.has('num')), `「${name}」 페이먼트 승인요청이 되지 않았습니다`);
  return new URL(page.url()).searchParams.get('num');
}
/** 목록의 그 페이먼트 줄에서 한 단계(팀장·관리팀·대표) 칸이 이 상태인가 */
async function stepIs(page, num, step, state) {
  await L.go(page, '/payments');
  await see(L.payRow(page, num).locator(`td[data-l="${step}"] .chip:text-is("${state}")`), `페이먼트 ${num}번의 ${step} 칸이 「${state}」가 아닙니다`);
}

/* ① 프로젝트 등록부터 대표 승인까지 */
async function approveAll(size) {
  const name = `승인까지 ${size}`;
  const num = await as('staff1', size, p => makePayment(p, name));
  for (const [id, step, due] of [['lead1', '팀장'], ['manage', '관리팀', '2027-01-08'], ['ceo', '대표']])
    await as(id, size, async p => { await L.payApprove(p, num, due); await stepIs(p, num, step, '승인'); });
  await as('staff1', size, async p => {
    for (const step of ['팀장', '관리팀', '대표']) await stepIs(p, num, step, '승인');
    check((await L.payRow(p, num).innerText()).includes(name), `목록의 페이먼트 ${num}번 줄에 행사명 「${name}」이 없습니다`);
  });
}

/* ② 반려 → 사유를 보고 다시 요청 → 팀장 승인 */
async function rejectAndAgain(size) {
  const why = '세부사항 보완 필요';
  const num = await as('staff1', size, p => makePayment(p, `반려 뒤 다시 ${size}`));
  await as('lead1', size, async p => { await L.payReject(p, num, why); await stepIs(p, num, '팀장', '반려'); });
  await as('staff1', size, async p => {
    await L.go(p, '/inbox');
    const link = p.locator(`main a[href*="/payments/request?num=${num}"]:visible`).first();
    // PC 는 작은 새 창으로, 휴대폰은 같은 창에서 열린다
    const [q] = size === 'PC' ? await Promise.all([p.waitForEvent('popup'), link.click()]) : [p, await link.click()];
    await q.waitForLoadState('networkidle');
    await see(q.locator('.flash.error', { hasText: `사유: ${why}` }), `반려된 페이먼트 ${num}번에 사유 「${why}」가 보이지 않습니다`);
    await q.fill('[name=pay_remark]', '무대 설치 1일, 인력 4명');
    await L.sub(q, 'button:has-text("저장하고 승인요청")');
    await stepIs(p, num, '팀장', '대기');
  });
  await as('lead1', size, async p => { await L.payApprove(p, num); await stepIs(p, num, '팀장', '승인'); });
}

/* ③ 두 번 눌러도, 뒤로 가서 다시 보내도 한 건 */
async function once(size) {
  const name = `한 번만 ${size}`, v = project(name, { hold: true });
  await as('staff1', size, async p => {
    const one = async when => {
      const n = await rowsOf(p, name).count();
      check(n === 1, `${when} 프로젝트가 1건이어야 하는데 ${n}건입니다`);
    };
    const save = p.locator('form.form-grid .actions button[type=submit]');
    await L.newProject(p, v);
    const token = await p.inputValue('[name=_once]');
    await save.dblclick();
    await wait(p.waitForURL(u => /^\/projects\/\d+\/quotation$/.test(u.pathname)), '프로젝트 등록 뒤 견적서로 가지 않습니다');
    await p.waitForLoadState('networkidle');
    await L.go(p, '/projects');
    await one('등록을 두 번 눌렀을 때');
    // 뒤로 가면 빈 양식이다: 그대로 눌러도 등록되지 않는다
    await p.goBack();
    await p.waitForLoadState('networkidle'); // 견적서가 다 그려진 다음 한 번 더. 그리는 중에 또 가면 Next 가 그리던 화면의 주소를 되돌려 놓는다
    await p.goBack();
    await wait(p.waitForURL('**/projects/new'), '뒤로 가기로 프로젝트 등록 화면에 돌아가지 않습니다');
    await p.waitForLoadState('networkidle');
    check(!(await p.inputValue('[name=projectname]')), '뒤로 갔을 때 이미 등록한 내용이 등록 양식에 그대로 남아 있습니다');
    await save.click();
    await L.go(p, '/projects');
    await one('뒤로 가서 다시 눌렀을 때');
    // 브라우저가 보냈던 양식을 되살려 그대로 다시 보낸 것: 같은 한 번용 표라 서버가 알아본다
    await L.newProject(p, v);
    await p.evaluate(t => { document.querySelector('[name=_once]').value = t; }, token);
    await L.sub(p, save);
    await see(p.locator('.flash', { hasText: '저장이 두 번 전송되어' }), '보냈던 등록 양식을 다시 보냈을 때 이미 등록되었다는 안내가 없습니다');
    await L.go(p, '/projects');
    await one('보냈던 등록 양식을 다시 보냈을 때');
  });
  await as('staff1', size, async p => {
    const payName = `페이먼트 한 번만 ${size}`, { pro, nums } = await makeProject(p, payName);
    const one = async when => {
      await L.go(list, '/payments');
      const n = await rowsOf(list, payName).count();
      check(n === 1, `${when} 페이먼트가 1건이어야 하는데 ${n}건입니다`);
    };
    const want = { tax: TAX, remark: '무대 설치 1일', hold: true }, send = page => page.locator('button:has-text("저장하고 승인요청")');
    // 등록하기 전에 같은 양식을 하나 더 채워 둔다: 옛 화면이 그대로 되살아난 것과 같다
    const old = await p.context().newPage(), list = await p.context().newPage();
    await L.request(old, pro, nums[1], want);
    await L.request(p, pro, nums[1], want);
    await send(p).dblclick();
    await payNum(p, payName);
    await one('승인요청을 두 번 눌렀을 때');
    await p.goBack();
    await wait(p.waitForURL(u => u.pathname === '/payments/request' && !u.searchParams.has('num')), '뒤로 가기로 페이먼트 등록 화면에 돌아가지 않습니다');
    await p.waitForLoadState('networkidle');
    check(!(await send(p).count()), '뒤로 갔을 때 이미 올린 항목을 다시 승인요청할 수 있습니다');
    await L.sub(old, send(old));
    await one('올리기 전에 열어 둔 화면에서 다시 보냈을 때');
  });
}

/* ④ 역할마다 첫 화면과 메뉴. 메뉴의 규칙은 src/app/(app)/layout.tsx 의 items 이다(연차·리저브 메뉴는 아직 열지 않은 상태) */
const MENU = {
  '결재·일정': '/inbox', 프로젝트: '/projects', 페이먼트: '/payments', 법인카드: '/cards', '이월 후보': '/projects/carry', '회계 원장 대조표': '/ledger', '보유 법인카드': '/cards/master', 연차: '/leave/members',
  '클라이언트 등록': '/clients', '업체 등록': '/partners', '직원 현황': '/members', '시스템 설정': '/settings', '변경 기록': '/settings/audit', '내 정보': '/profile', '통합 검색': '/search',
};
// 목록의 제목이 메뉴 이름과 다른 화면
const TITLE = { '클라이언트 등록': /^클라이언트$/, '업체 등록': /^업체$/ };
const ADMIN = ['이월 후보', '연차', '직원 현황', '시스템 설정', '변경 기록'], MGMT = ['회계 원장 대조표', '보유 법인카드'];
const HIDDEN = { staff1: [...ADMIN, ...MGMT], lead1: [...ADMIN, ...MGMT], manage: [], ceo: ADMIN };
async function menus(size, id) {
  await as(id, size, async p => {
    const phone = size === '휴대폰';
    check(new URL(p.url()).pathname === '/projects', `${id} 로그인 뒤 첫 화면이 프로젝트 목록이 아닙니다`);
    await opened(p, size, `${id} 첫 화면`);
    const want = Object.keys(MENU).filter(m => !HIDDEN[id].includes(m) && (phone || m !== '통합 검색')); // 통합 검색은 휴대폰에만 메뉴로 있다
    const all = p.locator('.tabbar button'), links = p.locator(phone ? '.tabbar a, .tab-sheet li a:not([target])' : 'nav.nav .menu a');
    if (phone) { await all.click(); await see(p.locator('.tab-sheet[open]'), '「전체」 메뉴가 열리지 않습니다'); }
    const have = await links.evaluateAll(as => as.filter(a => a.checkVisibility()).map(a => (a.querySelector(':scope > span:not([class]), .label') ?? a).textContent.trim()));
    const over = have.filter(m => !want.includes(m)), less = want.filter(m => !have.includes(m));
    check(!over.length && !less.length, `${id} 의 메뉴가 다릅니다. 보이면 안 되는 것: ${over.join(', ') || '없음'} / 있어야 하는데 없는 것: ${less.join(', ') || '없음'}`);
    if (phone) await p.keyboard.press('Escape');
    for (const m of want) {
      const link = links.and(p.locator(`[href="${MENU[m]}"]`));
      if (phone && !(await link.isVisible())) await all.click();
      await link.click();
      await wait(p.waitForURL(u => u.pathname === MENU[m]), `${id} 가 「${m}」을 눌렀는데 ${MENU[m]} 화면이 열리지 않습니다`);
      await see(p.locator('h1:visible', { hasText: TITLE[m] ?? m }).first(), `${id} 의 「${m}」 화면에 그 제목이 없습니다`);
      // 눌러서 넘어간 화면과 새로 읽은 화면은 그리는 길이 다르다. 콘솔 오류는 새로 읽을 때 잘 드러난다
      await L.go(p, MENU[m]);
      await opened(p, size, `${id} 「${m}」`);
    }
  });
}

/* ⑥ 일정 창: 밤을 넘기면 종료일을 채우고, 저장이 거절돼 창이 다시 서도 네 칸이 적은 그대로 돌아온다 */
const eventWin = size => as('staff1', size, async p => {
  await L.go(p, '/inbox?tab=cal&add=1');
  const cell = n => p.locator(`.cal-dialog [name="${n}"]`), now = async () => (await Promise.all(['start_date', 'end_date', 'start_time', 'end_time'].map(n => cell(n).inputValue()))).join(' ');
  const same = async (want, when) => { for (let i = 0; i < 20 && (await now()) !== want; i++) await p.waitForTimeout(100); check((await now()) === want, `${when}: 「${want}」여야 하는데 「${await now()}」입니다`); };
  const title = `밤샘 철수 ${size}`;
  await cell('title').fill(title);
  await cell('start_date').fill('2026-12-22'); await cell('start_time').fill('22:00'); await cell('end_time').fill('02:00');
  await same('2026-12-22 2026-12-23 22:00 02:00', '밤을 넘겼을 때');
  await cell('end_date').fill('2026-12-15');
  await p.locator('.cal-dialog .actions button.primary').click();
  await see(p.getByText('종료일이 시작일보다 빠릅니다').first(), '거꾸로 된 기간이 거절되지 않았습니다');
  await same('2026-12-22 2026-12-15 22:00 02:00', '저장이 거절된 뒤');
  await cell('end_date').fill(''); await cell('title').focus();
  await same('2026-12-22 2026-12-23 22:00 02:00', '종료일을 비우고 떠났을 때');
  await cell('end_time').fill('23:00');
  await same('2026-12-22  22:00 23:00', '밤을 넘기지 않게 고쳤을 때');
  await cell('end_time').fill('02:00');
  await p.locator('.cal-dialog .actions button.primary').click();
  await see(p.getByText(title).locator('visible=true').first(), '등록한 일정이 캘린더에 없습니다');
});

/* ⑧ 표 밖의 승인요청·반려 창도 떠 있는 창이고 화면 안에 다 보인다. 저장하지 않은 항목이 있으면 「요청」은 막힌 단추다 */
async function floats(page, box, what) {
  await box.locator('summary').click();
  await page.waitForTimeout(500); // 올라오는 움직임
  const at = await box.locator('form').evaluate(f => { const r = f.getBoundingClientRect(); return { pos: getComputedStyle(f).position, in: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, seen: [r.left + 4, r.right - 4].every(x => f.contains(document.elementFromPoint(x, (r.top + r.bottom) / 2))) }; }); // seen: 메뉴 같은 것에 가리지 않았다
  check(at.pos === 'fixed' && at.in && at.seen, `${what}: 화면 안에 다 보이는 떠 있는 창이 아닙니다(${JSON.stringify(at)})`);
}
async function windows(size) {
  const name = `창 모양 ${size}`;
  const pro = await as('staff1', size, async p => {
    await L.newProject(p, project(name, { po: '' }));
    const id = new URL(p.url()).pathname.split('/')[2];
    await L.quote(p, id, LINES);
    await L.execs(p, id, LINES);
    const box = p.locator('.request-bar details.reject'), off = p.locator('.request-bar button:text-is("요청")');
    for (const at of ['quotation', 'lines']) {
      await L.go(p, `/projects/${id}/${at}`);
      await floats(p, box, `${at} 화면의 「요청」`);
    }
    await box.locator('select').selectOption({ index: 1 });
    const cell = p.locator('.lines-tbl tbody td.exe input').first(), old = await cell.inputValue();
    await p.keyboard.press('Escape');
    await cell.fill('1000'); await cell.press('Tab');
    await see(off, '저장하지 않은 항목이 있는데 「요청」이 막힌 단추가 아닙니다');
    check(await off.isDisabled() && !(await box.isVisible()), '저장하지 않은 항목이 있는데 「요청」이 눌립니다');
    await cell.fill(old); await cell.press('Tab');
    await see(box, '고치던 값을 되돌렸는데 「요청」이 돌아오지 않습니다');
    check(!(await box.evaluate(d => d.open)) && await box.locator('select').evaluate(s => s.selectedIndex === 1), '돌아온 「요청」은 닫혀 있고 고른 사유가 남아 있어야 합니다');
    await box.locator('summary').click();
    await L.sub(p, box.locator('button[type=submit]'));
    return id;
  });
  await as('lead1', size, async p => {
    await L.go(p, `/projects/${pro}/preview`);
    await floats(p, p.locator('.row-actions details.reject'), '완료보고서의 반려');
  });
}

/* ⑤ 해가 바뀐 첫날 */
const LAST = '지난해 끝나지 않은 행사';
async function newYear(size) {
  await as('staff1', size, async p => {
    for (const [to, what] of [['/projects', '프로젝트'], ['/payments', '페이먼트']]) {
      await L.go(p, to);
      await opened(p, size, `새해 ${what} 목록`);
      await see(rowsOf(p, LAST), `2027-01-01 의 ${what} 목록 첫 화면에 지난해의 끝나지 않은 건이 보이지 않습니다`);
    }
    for (const [to, what, text] of [['/cards', '법인카드', '법인카드'], ['/leave', '연차', '연차'], ['/inbox?tab=cal', '캘린더', '결재·일정']]) {
      await L.go(p, to);
      await opened(p, size, `새해 ${what}`);
      await see(p.locator('h1:visible', { hasText: text }).first(), `2027-01-01 에 ${what} 화면이 열리지 않습니다`);
    }
    await see(p.locator('main').getByText('2027.01', { exact: true }).first(), '2027-01-01 의 캘린더가 2027년 1월을 열지 않습니다');
  });
  await as('manage', size, async p => {
    await L.go(p, '/ledger');
    await opened(p, size, '새해 회계 원장 대조표');
    const year = await p.locator('main select[name=year]').inputValue();
    check(year === '2026', `2027-01-01 의 회계 원장 대조표는 2026년을 열어야 하는데 ${year}년이 열렸습니다`);
  });
}

/* ⑦ 입력과 저장: 0 이 든 금액 칸, 저장 뒤 보는 자리와 초점, 답이 끊긴 등록 */
async function keep(size) {
  const name = `자리와 표 ${size}`;
  const num = await as('staff1', size, async p => {
    const { pro, nums } = await makeProject(p, name);
    const made = [];
    for (const n of nums) { await L.request(p, pro, n, { tax: TAX, remark: '1일' }); made.push(await payNum(p, name)); }
    await L.go(p, `/projects/${pro}/quotation`);
    const price = p.locator('[name=price]').first();
    await price.fill('0');
    await p.locator('h1:visible').first().click();
    await price.click();
    await p.keyboard.type('5000');
    check(await price.inputValue() === '5,000', `「0」이 든 금액 칸을 눌러 5000 을 적었는데 ${await price.inputValue()} 이 되었습니다`);
    return made[0];
  });
  await as('lead1', size, async p => {
    await p.setViewportSize({ width: SIZES[size].w, height: 500 });
    await L.go(p, `/payments/request?num=${num}`);
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    check(await p.evaluate(() => scrollY) > 0, '페이먼트 화면이 내려가지 않아 자리를 볼 수 없습니다');
    await p.locator('button:text-is("승인"):visible, button:has-text("팀장 승인"):visible').first().click();
    await wait(p.waitForURL(u => u.searchParams.has('num') && u.searchParams.get('num') !== num), '승인한 뒤 다음 결재 건이 열리지 않습니다');
    await p.waitForLoadState('networkidle');
    await wait(p.waitForFunction(() => scrollY === 0, null, { timeout: 3000 }), '다음 건이 맨 위에서 열리지 않습니다');
  });
  await as('manage', size, async p => {
    await L.go(p, `/settings/categories?c1=${size === 'PC' ? 28 : 31}`); // 둘이 함께 돌므로 다른 대분류
    const downs = p.locator('button[name=down]:visible'), b = downs.nth(await downs.count() - 2);
    const say = await b.getAttribute('aria-label'), up = say.replace('아래로', '위로');
    await b.focus();
    await Promise.all([p.waitForResponse(r => r.request().method() === 'POST'), p.keyboard.press('Enter')]);
    const on = (label, why) => wait(p.waitForFunction(l => document.activeElement?.getAttribute('aria-label') === l, label, { timeout: 5000 }), why);
    await on(up, `「${say}」를 눌러 끝에 닿았는데 초점이 「${up}」로 가지 않습니다`);
    await Promise.all([p.waitForResponse(r => r.request().method() === 'POST'), p.keyboard.press('Enter')]);
    await on(up, `「${up}」를 누른 뒤 초점이 그 단추로 돌아오지 않습니다`);
  });
  await as('staff1', size, async p => {
    const asked = [], send = p.locator('button[type=submit]:text-is("등록"):visible');
    p.on('dialog', d => asked.push(d.type()));
    await L.go(p, '/cards/new');
    if (size === 'PC') check(await p.evaluate(() => document.activeElement.name) === 'gubun', '법인카드 사용 등록을 열었을 때 커서가 첫 칸에 없습니다');
    const user = await p.locator('select[name=used_name] option[value]:not([value=""])').first().getAttribute('value');
    const row = (shop, money) => [`${shop} ${size}`, money, '회의', '2026-12-20', user];
    await L.fillCard(p, { gubun: '일반관리비', card: 0, rows: [row('끊긴 가게', '1000')] });
    // 서버는 저장했는데 답만 끊긴 것
    p.cut = true;
    let sent = false;
    await p.route('**/*', async r => {
      if (r.request().method() !== 'POST' || sent) return r.fallback();
      sent = true;
      await r.fetch({ maxRedirects: 0 });
      await r.abort('connectionreset');
    });
    await send.click();
    await see(p.getByText('응답을 받지 못했습니다').first(), '답이 끊겼는데 안내가 없습니다');
    await p.unrouteAll({ behavior: 'wait' });
    p.cut = false;
    await p.reload();
    await p.waitForLoadState('networkidle');
    check(asked.includes('beforeunload'), '저장됐는지 모르는 채로 화면을 떠나는데 묻지 않습니다');
    await wait(p.waitForFunction(() => document.querySelector('[name=used_reason]')?.value, null, { timeout: 5000 }), '답이 끊긴 등록의 내용이 새로고침 뒤 다시 채워지지 않습니다');
    await p.click('button:has-text("항목 추가")');
    const [shop, money, memo, date] = row('더한 가게', '2000');
    for (const [k, v] of Object.entries({ used_date: date, used_reason: shop, used_money: money, used_remark: memo })) await p.locator(`[name=${k}]`).nth(1).fill(v);
    await p.locator('select[name=used_name]').nth(1).selectOption(user);
    await L.sub(p, send);
    await wait(p.waitForURL(u => u.pathname === '/cards'), '줄을 더해 다시 보낸 법인카드 등록이 끝나지 않습니다');
    for (const t of ['끊긴 가게', '더한 가게']) {
      const n = await rowsOf(p, `${t} ${size}`).count();
      check(n === 1, `답이 끊긴 뒤 줄을 더해 다시 보냈을 때 「${t}」가 1건이어야 하는데 ${n}건입니다`);
    }
  });
}

/** 앱의 오늘을 바꾸고, 앱이 그날로 보는 것을 캘린더의 달로 확인한다(시계 파일은 잠깐 뒤에 읽힌다) */
async function setDay(day) {
  fs.writeFileSync(process.env.MANUAL_CLOCK, day);
  await as('manage', 'PC', async p => {
    for (let i = 0; i < 20; i++) {
      await L.go(p, '/inbox?tab=cal');
      if (await p.locator('main').getByText(day.slice(0, 7).replace('-', '.'), { exact: true }).count()) return;
    }
    throw new Error(`앱의 오늘이 ${day} 로 바뀌지 않습니다(manuals/src/cap/clock.js)`);
  });
}

/* 한꺼번에 네 개까지 돌린다. 하나가 어긋나도 나머지를 끝까지 돌려 한 번에 다 보인다 */
const failed = [];
async function pool(jobs) {
  const left = [...jobs];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job; (job = left.shift());) {
      const [name, fn] = job, t = Date.now(), sec = () => `${((Date.now() - t) / 1000).toFixed(1)}초`;
      try { await fn(); console.log(`통과 ${name} ${sec()}`); }
      catch (e) { failed.push(name); console.log(`실패 ${name} ${sec()}\n  ${e.message.replace(/\n/g, '\n  ')}`); }
    }
  }));
}
(async () => {
  const t = Date.now(), sizes = Object.keys(SIZES), both = (name, fn) => sizes.map(s => [`${name} (${s})`, () => fn(s)]);
  await pool([
    ...both('① 등록부터 대표 승인까지', approveAll),
    ...both('② 반려 뒤 다시 요청', rejectAndAgain),
    ...both('③ 두 번 눌러도 한 건', once),
    ...Object.keys(HIDDEN).flatMap(id => both(`④ ${id} 첫 화면과 메뉴`, s => menus(s, id))),
    ...both('⑥ 일정 창의 종료일', eventWin),
    ...both('⑦ 입력과 저장', keep),
    ...both('⑧ 표 밖의 승인요청·반려 창', windows),
    ['⑤ 준비: 지난해의 끝나지 않은 건', () => as('staff1', 'PC', p => makePayment(p, LAST))],
  ]);
  await pool([['⑤ 준비: 연차 메뉴 열고 2027-01-01 로', async () => {
    await as('manage', 'PC', async p => { await L.go(p, '/settings'); await L.sub(p, '#leave button:has-text("메뉴 열기")'); });
    await setDay('2027-01-01');
  }]]);
  await pool(both('⑤ 해가 바뀐 첫 화면', newYear));
  console.log(failed.length ? `\n실패 ${failed.length}건: ${failed.join(', ')}` : `\n모두 통과`, `(${((Date.now() - t) / 1000).toFixed(0)}초)`);
  process.exit(failed.length ? 1 : 0);
})();

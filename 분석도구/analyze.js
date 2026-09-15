// Analyze parsed intranet dump + reconcile with scraped JSONL. No PII printed.
const fs = require('fs');
const path = require('path');
const J = process.argv[2];           // json dir
const K = process.argv[3];           // 인트라넷-보관 dir
const OUT = process.argv[4];         // output dir for csv/json
fs.mkdirSync(OUT, { recursive: true });
const load = (k) => JSON.parse(fs.readFileSync(path.join(J, k + '.json'), 'utf8')).rows;
const jsonl = (f) => { const p = path.join(K, f); if (!fs.existsSync(p)) return []; return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); };
const cnt = (arr, fn) => { const m = new Map(); for (const x of arr) { const k = fn(x); m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const sum = (arr, fn) => arr.reduce((s, x) => s + (Number(fn(x)) || 0), 0);
const num = (v) => { if (v == null) return 0; if (typeof v === 'number') return v; const s = String(v).replace(/[^0-9.-]/g, ''); return s === '' || s === '-' ? 0 : Number(s); };
const minmax = (arr, fn) => { const v = arr.map(fn).filter(x => x && !String(x).startsWith('0000')).sort(); return v.length ? [v[0], v[v.length - 1]] : [null, null]; };
const H = (t) => console.log('\n## ' + t);
const T = (rows) => console.log(rows.map(r => r.join(' | ')).join('\n'));
const csv = (name, header, rows) => fs.writeFileSync(path.join(OUT, name), '﻿' + [header, ...rows].map(r => r.map(v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n'), 'utf8');
const summary = {};

const P = load('PLANT8_INTRANET.fone_project');
const L = load('PLANT8_INTRANET.QUOTATION_LINE');
const Q = load('PLANT8_INTRANET.QUOTATION_PAYMENT');
const C = load('PLANT8_INTRANET.CARD_USED');
const V = load('PLANT8_INTRANET.fone_partners');
const CL = load('PLANT8_INTRANET.fone_client');
const M = load('PLANT8_INTRANET.fone_member');
const CARD = load('PLANT8_INTRANET.fone_card');
const C1 = load('PLANT8_INTRANET.REPORT_CATEGORY1');
const C2 = load('PLANT8_INTRANET.REPORT_CATEGORY2');
const S = load('PLANT8_INTRANET.ci_sessions');

// ---------- Projects ----------
const codeOf = (name) => { const m = String(name || '').match(/\[\s*(\d{3,5})(?:-(\d))?\s*\]/); return m ? { code: m[1], branch: m[2] || null } : null; };
const yearOfCode = (c) => c ? (c.length === 5 ? 2000 + Number(c.slice(0, 2)) : (c.length === 3 ? '3자리' : '?')) : '없음';
const pmap = new Map(P.map(p => [p.pro_num, p]));
H('프로젝트 fone_project');
console.log('건수', P.length, '| pro_num 범위', Math.min(...P.map(p => p.pro_num)), '~', Math.max(...P.map(p => p.pro_num)));
console.log('project_appdate 범위', minmax(P, p => p.project_appdate));
const pc = P.map(p => ({ p, c: codeOf(p.project_name) }));
console.log('사내번호 파싱: 있음', pc.filter(x => x.c).length, '없음', pc.filter(x => !x.c).length);
console.log('사내번호 연도 분포:', cnt(pc, x => yearOfCode(x.c && x.c.code)).map(([k, v]) => k + '=' + v).join(', '));
console.log('가지번호(26029-2 꼴):', pc.filter(x => x.c && x.c.branch).map(x => x.c.code + '-' + x.c.branch).join(', ') || '없음');
const dupCodes = cnt(pc.filter(x => x.c), x => x.c.code).filter(([k, v]) => v > 1);
console.log('사내번호 겹침:', dupCodes.map(([k, v]) => k + '×' + v).join(', ') || '없음');
console.log('사내번호 없는 프로젝트 pro_num:', pc.filter(x => !x.c).map(x => x.p.pro_num + '「' + String(x.p.project_name).slice(0, 25) + '」').join(', '));
const edYear = (p) => String(p.project_edate || '').slice(0, 4);
console.log('project_edate 연도 분포:', cnt(P, edYear).map(([k, v]) => k + '=' + v).join(', '));
const yearMismatch = pc.filter(x => x.c && yearOfCode(x.c.code) !== '3자리' && edYear(x.p) !== '0000' && String(yearOfCode(x.c.code)) !== edYear(x.p));
console.log('사내번호 연도 ≠ project_edate 연도:', yearMismatch.length, '건 →', yearMismatch.map(x => x.c.code + '(' + edYear(x.p) + ')').join(', '));
console.log('project_date 형식 분포:', cnt(P, p => { const d = String(p.project_date || ''); if (!d) return '빈값'; if (/^\d{4}\.\d{2}\.\d{2}-\d{4}\.\d{2}\.\d{2}$/.test(d)) return '시작-종료'; if (/^\d{4}\.\d{2}\.\d{2}$/.test(d)) return '시작만'; return '기타:' + d.slice(0, 12); }).map(([k, v]) => k + '=' + v).join(', '));
console.log('결재 플래그 조합 (manager,kuckjang,admin,ceo):', cnt(P, p => [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].join('')).map(([k, v]) => k + '=' + v).join(', '));
console.log('common_project:', cnt(P, p => p.common_project).map(([k, v]) => k + '=' + v).join(', '), '| po_gbn:', cnt(P, p => p.po_gbn).map(([k, v]) => k + '=' + v).join(', '), '| po_number 있음:', P.filter(p => p.po_number).length);
console.log('team/subteam:', cnt(P, p => p.team + '/' + p.subteam).map(([k, v]) => k + '=' + v).join(', '), '| 등록자(writeid) 수:', new Set(P.map(p => p.writeid)).size);
console.log('client 코드 분포:', cnt(P, p => p.client).map(([k, v]) => k + '=' + v).join(', '));
console.log('client 코드 중 fone_client.partner_id 에 없는 것:', [...new Set(P.map(p => p.client))].filter(c => !CL.some(x => x.partner_id === c)).join(', ') || '없음');
console.log('project_quotation(사전견적) 합계:', sum(P, p => p.project_quotation).toLocaleString(), '| 0인 건:', P.filter(p => !num(p.project_quotation)).length);
// invoices
let invCount = 0, invSum = 0, invProjects = 0, invBad = 0, invDateBad = 0;
const invRows = [];
for (const p of P) {
  let money = [], dates = [];
  try { money = JSON.parse(p.invoice_money || '[]'); } catch { invBad++; }
  try { dates = JSON.parse(p.invoice_date || '[]'); } catch { invBad++; }
  const items = money.map((m, i) => ({ m: num(m), d: dates[i] || '' })).filter(x => x.m);
  if (items.length) invProjects++;
  for (const it of items) { invCount++; invSum += it.m; if (!/^\d{4}\.\d{2}\.\d{2}$/.test(it.d)) invDateBad++; invRows.push([p.pro_num, (codeOf(p.project_name) || {}).code || '', it.d, it.m]); }
}
console.log('계산서: 프로젝트', invProjects, '건 · 계산서', invCount, '장 · 합계', invSum.toLocaleString(), '| invoice_price 합계', sum(P, p => p.invoice_price).toLocaleString(), '| JSON 파싱실패', invBad, '| 발행일 형식이상', invDateBad);
csv('계산서_풀어쓴목록.csv', ['pro_num', '사내번호', '발행일', '금액'], invRows);
summary.projects = { count: P.length, invoices: invCount, invoiceSum: invSum, quotationSum: sum(P, p => p.project_quotation) };

// ---------- Quotation lines ----------
H('견적 줄 QUOTATION_LINE');
const cmap = new Map(C.map(c => [c.num, c]));
const lmap = new Map(L.map(l => [l.num, l]));
console.log('건수', L.length, '| num 범위', Math.min(...L.map(l => l.num)), '~', Math.max(...L.map(l => l.num)));
console.log('pay_status 분포:', cnt(L, l => l.pay_status).map(([k, v]) => k + '=' + v).join(', '));
const orphanL = L.filter(l => !pmap.has(l.pro_num));
console.log('프로젝트 없는 고아 줄:', orphanL.length, '건 · pro_num:', [...new Set(orphanL.map(l => l.pro_num))].join(', ') || '없음');
const cardL = L.filter(l => l.pay_status === '법카사용');
console.log('법카 줄:', cardL.length, '| card_num 있음:', L.filter(l => l.card_num != null).length, '| CARD_USED 와 짝:', cardL.filter(l => cmap.has(l.card_num)).length, '| 짝 없는 법카 줄:', cardL.filter(l => !cmap.has(l.card_num)).length);
console.log('CARD_USED 중 견적 줄 없는 것:', C.filter(c => !L.some(l => l.card_num === c.num)).length);
console.log('줄 있는 프로젝트 수:', new Set(L.map(l => l.pro_num)).size, '/', P.length, '| 줄 없는 프로젝트:', P.filter(p => !L.some(l => l.pro_num === p.pro_num)).map(p => (codeOf(p.project_name) || {}).code || p.pro_num).join(', '));
const c1name = new Map(C1.map(c => [c.cate_num, c.cate_title]));
console.log('대분류 분포:', cnt(L, l => (c1name.get(l.cate1_num) || '(' + l.cate1_num + ')')).map(([k, v]) => k + '=' + v).join(', '));
console.log('대분류 기타(43):', L.filter(l => l.cate1_num === 43).length, '| 소분류 미선택/기타(0,107,1000):', L.filter(l => [0, 107, 1000].includes(l.cate2_num)).length, '| cate1_name 빈값:', L.filter(l => !l.cate1_name).length, '| cate2_name 빈값:', L.filter(l => !l.cate2_name).length);
console.log('cate1_num 중 REPORT_CATEGORY1 에 없는 값:', [...new Set(L.map(l => l.cate1_num))].filter(n => !c1name.has(n)).join(', ') || '없음');
const nonCard = L.filter(l => l.pay_status !== '법카사용');
const calcBad = nonCard.filter(l => num(l.quo_price) * num(l.quo_soo) * num(l.quo_day) !== num(l.quo_expect) && num(l.quo_expect) !== 0);
console.log('견적가 ≠ 단가×수량×일수 (견적가>0):', calcBad.length, '건');
const benBad = L.filter(l => num(l.quo_expect) - num(l.quo_execute) !== num(l.quo_benefit));
console.log('차익 ≠ 견적가−실행가:', benBad.length, '건');
console.log('quo_day 분포:', cnt(nonCard, l => l.quo_day).map(([k, v]) => k + '=' + v).join(', '), '| quo_soo=0 이면서 견적가>0:', nonCard.filter(l => !num(l.quo_soo) && num(l.quo_expect) > 0).length);
console.log('합계: 견적가', sum(L, l => l.quo_expect).toLocaleString(), '| 실행가', sum(L, l => l.quo_execute).toLocaleString(), '| 실행가(법카분)', sum(cardL, l => l.quo_execute).toLocaleString(), '| 차익', sum(L, l => l.quo_benefit).toLocaleString());
const kind = (l) => l.pay_status === '법카사용' ? '법카' : (num(l.quo_expect) > 0 && num(l.quo_execute) > 0) ? '양쪽' : num(l.quo_execute) === 0 ? '청구' : '내부';
console.log('ERP 갈래 자동분류(견적가>0·실행가>0=양쪽 / 실행가0=청구 / 견적가0=내부):', cnt(L, kind).map(([k, v]) => k + '=' + v).join(', '));
const vnames = new Set(V.map(v => (v.company || '').trim()));
const comp = nonCard.map(l => (l.quo_company || '').trim());
console.log('업체명(비법카 줄): 빈값', comp.filter(c => !c).length, '| fone_partners 와 정확히 일치', comp.filter(c => c && vnames.has(c)).length, '| 불일치', comp.filter(c => c && !vnames.has(c)).length, '| 불일치 고유값 수', new Set(comp.filter(c => c && !vnames.has(c))).size);
console.log('불일치 업체명 예(최대 15):', [...new Set(comp.filter(c => c && !vnames.has(c)))].slice(0, 15).join(' / '));
console.log('writeID 수:', new Set(L.map(l => l.writeID)).size, '| app_date 채움:', L.filter(l => l.app_date).length);
// per project-year sums
const yearOfP = (pn) => { const p = pmap.get(pn); const c = p && codeOf(p.project_name); return c ? String(yearOfCode(c.code)) : '?'; };
const byYear = {};
for (const l of L) { const y = yearOfP(l.pro_num); byYear[y] = byYear[y] || { lines: 0, expect: 0, execute: 0 }; byYear[y].lines++; byYear[y].expect += num(l.quo_expect); byYear[y].execute += num(l.quo_execute); }
console.log('연도별(사내번호 기준) 줄·견적가·실행가:', Object.entries(byYear).map(([y, v]) => `${y}: ${v.lines}줄 / ${v.expect.toLocaleString()} / ${v.execute.toLocaleString()}`).join(' ; '));
summary.lines = { count: L.length, card: cardL.length, expect: sum(L, l => l.quo_expect), execute: sum(L, l => l.quo_execute) };

// ---------- Payment requests ----------
H('지급요청 QUOTATION_PAYMENT');
console.log('건수', Q.length, '| app_date 범위', minmax(Q, q => q.app_date));
console.log('플래그 조합 (MANAGER,ADMIN,CEO | PAY_STATUS):', cnt(Q, q => `${q.REQ_MANAGER || '_'}${q.REQ_ADMIN || '_'}${q.REQ_CEO || '_'}|${q.PAY_STATUS || '_'}`).map(([k, v]) => k + '=' + v).join(', '));
const groupQ = Q.filter(q => String(q.quo_num).includes(','));
console.log('그룹 지급요청(콤마):', groupQ.length, '건 · 묶인 줄 수:', groupQ.reduce((s, q) => s + String(q.quo_num).split(',').length, 0));
const qIds = Q.flatMap(q => String(q.quo_num).split(',').map(s => Number(s.trim())));
console.log('quo_num 이 QUOTATION_LINE 에 없는 것:', qIds.filter(n => !lmap.has(n)).length, '| pro_num 고아:', Q.filter(q => !pmap.has(q.pro_num)).length);
const dupQuo = cnt(qIds, n => n).filter(([k, v]) => v > 1);
console.log('같은 줄에 지급요청 2건 이상:', dupQuo.length, '줄');
console.log('pay_money 합계:', sum(Q, q => num(q.pay_money)).toLocaleString(), '| 대표승인(REQ_CEO=Y) 합계:', sum(Q.filter(q => q.REQ_CEO === 'Y'), q => num(q.pay_money)).toLocaleString());
console.log('tax 분포:', cnt(Q, q => q.tax || '(빈값)').map(([k, v]) => k + '=' + v).join(', '));
console.log('요청자 수:', new Set(Q.map(q => q.pay_wirteid)).size, '| 팀장 승인자 이름 기록:', Q.filter(q => q.REQ_MANAGER_NAME).length, '| REQ_MANAGER_ID 값 수:', new Set(Q.map(q => q.REQ_MANAGER_ID)).size);
console.log('pay_date 형식:', cnt(Q, q => { const d = String(q.pay_date || ''); return !d ? '빈값' : /^\d{4}\.\d{2}\.\d{2}$/.test(d) ? 'YYYY.MM.DD' : '기타'; }).map(([k, v]) => k + '=' + v).join(', '));
console.log('pay_account 채움:', Q.filter(q => q.pay_account).length, '| pay_name 채움:', Q.filter(q => q.pay_name).length, '| com_name 이 fone_partners 에 있음:', Q.filter(q => vnames.has((q.com_name || '').trim())).length);
// line status vs payment flags consistency
let incons = 0; const lineStatusOf = (q) => { const f = `${q.REQ_MANAGER}${q.REQ_ADMIN}${q.REQ_CEO}`; if (q.REQ_CEO === 'Y') return '대표승인'; if (q.REQ_ADMIN === 'Y') return '관리팀승인'; if (q.REQ_MANAGER === 'Y') return '팀장승인'; return null; };
for (const q of Q) { const exp = lineStatusOf(q); if (!exp) continue; for (const n of String(q.quo_num).split(',').map(s => Number(s.trim()))) { const l = lmap.get(n); if (l && l.pay_status !== exp) incons++; } }
console.log('지급요청 플래그와 견적 줄 pay_status 불일치:', incons, '줄');
summary.payments = { count: Q.length, sum: sum(Q, q => num(q.pay_money)) };

// ---------- Card used ----------
H('법인카드 CARD_USED');
console.log('건수', C.length, '| used_date 범위', minmax(C, c => c.used_date), '| app_date 범위', minmax(C, c => c.app_date));
console.log('합계', sum(C, c => c.used_money).toLocaleString(), '| 카드별 건수:', cnt(C, c => '****' + String(c.card_gbn || '').slice(-2)).map(([k, v]) => k + '=' + v).join(', '));
console.log('event_num 고아:', C.filter(c => !pmap.has(c.event_num)).length, '| 프로젝트 수:', new Set(C.map(c => c.event_num)).size, '| 사용자 수:', new Set(C.map(c => c.writeID)).size);
console.log('대분류 분포:', cnt(C, c => c.cate1_name || '(빈값)').map(([k, v]) => k + '=' + v).join(', '));
console.log('gubun 채움:', C.filter(c => c.gubun).length, '| used_use 채움:', C.filter(c => c.used_use).length);
summary.cards = { count: C.length, sum: sum(C, c => c.used_money) };

// ---------- Partners / clients / members ----------
H('거래처 fone_partners');
const norm = (s) => String(s || '').toLowerCase().replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\s+/g, '').trim();
const dupV = cnt(V, v => norm(v.company)).filter(([k, v]) => v > 1);
console.log('건수', V.length, '| 이름 정규화 후 겹침 그룹:', dupV.length, '→', dupV.map(([k, v]) => k + '×' + v).slice(0, 20).join(', '));
console.log('채움률: 담당자', V.filter(v => v.contact_name && v.contact_name !== '.').length, '/ 전화', V.filter(v => v.contact_phone).length, '/ 휴대폰', V.filter(v => v.contact_hphone).length, '/ 계좌', V.filter(v => v.account_number).length);
console.log('계좌 앞 은행명 분포(추정):', cnt(V.filter(v => v.account_number), v => String(v.account_number).trim().split(/\s+/)[0].replace(/[0-9-]/g, '') || '(숫자만)').slice(0, 12).map(([k, v]) => k + '=' + v).join(', '));
const usedV = new Set(comp.filter(Boolean)); const usedQ = new Set(Q.map(q => (q.com_name || '').trim()));
console.log('견적 줄·지급요청에 한 번도 안 쓰인 거래처:', V.filter(v => !usedV.has((v.company || '').trim()) && !usedQ.has((v.company || '').trim())).length);
H('클라이언트 fone_client');
console.log(CL.map(c => `${c.partner_name}(${c.partner_id})=${P.filter(p => p.client === c.partner_id).length}건`).join(', '));
H('직원 fone_member');
console.log('건수', M.length, '| 팀/서브팀:', cnt(M, m => m.neo_team + '/' + m.neo_subteam).map(([k, v]) => k + '=' + v).join(', '), '| neo_manager:', cnt(M, m => m.neo_manager || '(일반)').map(([k, v]) => k + '=' + v).join(', '));
console.log('비밀번호 고유값 수:', new Set(M.map(m => m.neo_pass)).size, '| 해시 형태(길이 ≥ 40)인 것:', M.filter(m => String(m.neo_pass || '').length >= 40).length, '| enter_date 범위', minmax(M, m => m.enter_date));
console.log('프로젝트·줄·지급요청·카드에 등장하는 ID 중 fone_member 에 없는 것:', [...new Set([...P.map(p => p.writeid), ...L.map(l => l.writeID), ...Q.map(q => q.pay_wirteid), ...C.map(c => c.writeID)])].filter(id => id && !M.some(m => m.neo_id === id)).join(', ') || '없음');
H('법인카드 fone_card');
console.log('건수', CARD.length, '| 발급사(별칭 앞부분):', cnt(CARD, c => String(c.card_name || '').split('_')[0]).map(([k, v]) => k + '=' + v).join(', '), '| 사용내역에 등장하는 카드 수:', new Set(C.map(c => c.card_gbn)).size, '| 사용내역 카드 중 마스터에 없는 것:', [...new Set(C.map(c => String(c.card_gbn)))].filter(g => !CARD.some(k => String(k.card_num) === g)).length);
H('비용 분류');
console.log('대분류 16:', C1.map(c => c.cate_num + ':' + c.cate_title).join(' / '));
console.log('소분류 대분류별 수:', cnt(C2, c => c.CATE_TIT).map(([k, v]) => k + '=' + v).join(', '), '| CATE_DIVISION:', cnt(C2, c => c.CATE_DIVISION).map(([k, v]) => k + '=' + v).join(', '));
csv('비용분류_소분류.csv', ['NUM', '대분류번호', '대분류', '소분류', '정렬', '구분'], C2.map(c => [c.NUM, c.CATE_NUM, c.CATE_TIT, c.SUBCATE_TIT, c.SUBCATE_ALIGN, c.CATE_DIVISION]));
H('세션 ci_sessions (PLANT8_INTRANET)');
const ts = S.map(s => s.timestamp).filter(Boolean);
console.log('건수', S.length, '| timestamp 범위', new Date(Math.min(...ts) * 1000).toISOString().slice(0, 10), '~', new Date(Math.max(...ts) * 1000).toISOString().slice(0, 10), '| IP 고유', new Set(S.map(s => s.ip_address)).size);

// ---------- Event DBs (PII inventory) ----------
H('행사 등록 DB — 개인정보 인벤토리');
const evTables = ['AWS_DATA.AWS_GAMES_2026', 'LGCNS.LGCNS_AI_Tech_Summit_2026', 'LGCNS.LGCNS_AX_FAIR_2025', 'LGCNS.LGCNS_AX_FAIR_20252222', 'LGCNS.LGCNS_AX_FAIR_2026', 'Sivantos_DATA.SIGNIA_DB_2024', 'Sivantos_DATA.SIGNIA_DB_202422', 'Verkada_DATA.VERKADA_DM_PROGRAM', 'Verkada_DATA.VERKADA_GOLF', 'Verkada_DATA.VERKADA_GOLF_old', 'Verkada_DATA.VERKADA_PhysSecForumBusan', 'Verkada_DATA.VERKADA_PhysSecForumSeoul', 'fortinet_DATA.fortinet_partnerday2025', 'fortinet_DATA.fortinet_partnerkickoff2026', 'fortinet_DATA.fortinet_partnerkickoff2026_REGI', 'fortinet_DATA.fortinet_roadshow2025', 'snowflake_database.SNOWFLAKE_DB', 'PLANT8_DATA.plant8_contact'];
const piiRows = [];
let piiTotal = 0;
for (const t of evTables) {
  const r = load(t); if (!r.length) { piiRows.push([t, 0, '', '', 0, 0, 0, 0]); continue; }
  const [a, b] = minmax(r, x => x.app_date);
  const email = r.filter(x => x.email).length, phone = r.filter(x => x.hphone || x.phone).length, name = r.filter(x => x.name).length, addr = r.filter(x => x.address).length;
  const agree = r.filter(x => String(x.agree1 || '').toUpperCase() === 'Y' || x.agree1 === 1 || x.agree1 === '1').length;
  const checkin = r.filter(x => String(x.used_gbn || '').toUpperCase() === 'Y').length;
  piiTotal += r.length;
  piiRows.push([t, r.length, a, b, name, email, phone, addr, agree, checkin]);
}
T([['테이블', '행', '처음', '끝', '이름', '이메일', '전화', '주소', '동의1', '체크인'], ...piiRows]);
csv('행사DB_개인정보_인벤토리.csv', ['테이블', '행', '처음', '끝', '이름', '이메일', '전화', '주소', '동의1', '체크인'], piiRows);
console.log('행사 참가자 행 합계:', piiTotal);
const admins = ['AWS_DATA.tb_registo_admin_member', 'LGCNS.tb_admin_member', 'LGCNS.tb_qrtrack_member', 'LGCNS.tb_registo_admin_member', 'fortinet_DATA.tb_registo_admin_member', 'snowflake_database.tb_admin_member'];
console.log('행사 관리자 계정(평문 비번) 행:', admins.map(t => t + '=' + load(t).length).join(', '));
for (const t of ['LGCNS.QRCODE_LOG', 'fortinet_DATA.QRCODE_LOG']) { const r = load(t); console.log(t, r.length, '건 · app_date', minmax(r, x => x.app_date), '· qrgbn:', cnt(r, x => x.qrgbn).map(([k, v]) => k + '=' + v).join(', ')); }
for (const t of ['AWS_DATA.ci_sessions', 'LGCNS.ci_sessions', 'fortinet_DATA.ci_sessions', 'snowflake_database.ci_sessions']) { const r = load(t); const tt = r.map(s => s.timestamp).filter(Boolean); console.log(t, r.length, '건 ·', tt.length ? new Date(Math.min(...tt) * 1000).toISOString().slice(0, 10) + '~' + new Date(Math.max(...tt) * 1000).toISOString().slice(0, 10) : ''); }
H('회사 홈페이지 DB PLANT8_DATA');
const B = load('PLANT8_DATA.board_free');
console.log('board_free', B.length, '건 · 갈래:', cnt(B, b => b.b_gbn + '/' + (b.category || '')).map(([k, v]) => k + '=' + v).join(', '), '· b_date', minmax(B, b => b.b_date), '· 첨부 있음', B.filter(b => b.b_filename).length);
console.log('제목 예:', B.slice(0, 6).map(b => String(b.b_title).slice(0, 30)).join(' / '));
const PC = load('PLANT8_DATA.plant8_contact');
console.log('plant8_contact', PC.length, '건 · app_date', minmax(PC, x => x.app_date), '· pwd 채움', PC.filter(x => x.pwd).length, '· 이메일', PC.filter(x => x.email).length, '· 전화', PC.filter(x => x.phone).length);

// ---------- Reconciliation with scrape ----------
H('긁은 자료(인트라넷-보관, 2026-09-01) vs DB 덤프(2026-09-15) 대조');
const sp = jsonl('projects.jsonl'), sq = jsonl('quotes.jsonl'), spay = jsonl('payments.jsonl'), spr = jsonl('payment_requests.jsonl'), sc = jsonl('cards.jsonl'), sv = jsonl('partners.jsonl'), scl = jsonl('clients.jsonl'), sm = jsonl('members.jsonl'), srep = jsonl('reports.jsonl');
const spSet = new Set(sp.map(x => x.pro_num));
const onlyDbP = P.filter(p => !spSet.has(p.pro_num));
const onlyScrP = sp.filter(x => !pmap.has(x.pro_num));
console.log(`프로젝트: 긁음 ${sp.length} · DB ${P.length} · DB에만 ${onlyDbP.length} · 긁음에만 ${onlyScrP.length}`);
console.log('DB에만 있는 프로젝트:', onlyDbP.map(p => `${p.pro_num}[${(codeOf(p.project_name) || {}).code || '?'}] ${String(p.project_appdate).slice(0, 10)}`).join(' / '));
console.log('긁음에만 있는 프로젝트 pro_num:', onlyScrP.map(x => x.pro_num).join(', ') || '없음');
csv('대조_프로젝트_DB에만.csv', ['pro_num', '사내번호', '프로젝트명', '등록일시', '등록자', '결재(manager,kuckjang,admin,ceo)'], onlyDbP.map(p => [p.pro_num, (codeOf(p.project_name) || {}).code || '', p.project_name, p.project_appdate, p.writeid, [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].join('')]));
// value diffs for matched projects
let diffQuo = 0, diffDate = 0, diffInv = 0; const diffRows = [];
for (const x of sp) { const p = pmap.get(x.pro_num); if (!p) continue; const a = num(x.pre_quotation), b = num(p.project_quotation); const invS = (x.invoices || []).reduce((s, i) => s + num(i.money || i.amount || i[0] || 0), 0); if (a !== b) { diffQuo++; diffRows.push([x.pro_num, '사전견적', a, b]); } if (String(x.start_date || '') !== String(p.project_date || '')) { diffDate++; diffRows.push([x.pro_num, '행사일', x.start_date, p.project_date]); } if (num(p.invoice_price) !== invS && (x.invoices || []).length) { diffInv++; } }
console.log(`같은 프로젝트의 값 차이: 사전견적 ${diffQuo} · 행사일 문자열 ${diffDate} · (계산서 합 비교는 긁은 구조가 달라 생략)`);
csv('대조_프로젝트_값차이.csv', ['pro_num', '항목', '긁음', 'DB'], diffRows);
// lines
const sqSet = new Set(sq.map(x => x.quo_num)), spaySet = new Set(spay.map(x => x.quo_num));
const dbNonCard = L.filter(l => l.pay_status !== '법카사용');
console.log(`견적 줄(비법카): 긁음 quotes ${sq.length} · payments ${spay.length} · DB ${dbNonCard.length} · DB에만(quotes 기준) ${dbNonCard.filter(l => !sqSet.has(l.num)).length} · 긁음에만 ${sq.filter(x => !lmap.has(x.quo_num)).length}`);
const onlyDbL = dbNonCard.filter(l => !sqSet.has(l.num));
console.log('DB에만 있는 줄의 프로젝트별 수:', cnt(onlyDbL, l => (codeOf((pmap.get(l.pro_num) || {}).project_name) || {}).code || l.pro_num).map(([k, v]) => k + '=' + v).join(', '));
let daysLost = 0, daysRows = []; for (const x of sq) { const l = lmap.get(x.quo_num); if (!l) continue; if (num(x.days) !== num(l.quo_day)) { daysLost++; daysRows.push([x.quo_num, x.pro_num, x.days, l.quo_day]); } }
console.log('일수(days) 긁음≠DB:', daysLost, '줄 →', daysRows.slice(0, 10).map(r => `${r[0]}(${r[2]}→${r[3]})`).join(', '));
let amtDiff = 0; for (const x of sq) { const l = lmap.get(x.quo_num); if (l && num(x.quote_amount) !== num(l.quo_expect)) amtDiff++; }
let execDiff = 0; for (const x of spay) { const l = lmap.get(x.quo_num); if (l && num(x.exec_amount) !== num(l.quo_execute)) execDiff++; }
console.log('견적가 긁음≠DB:', amtDiff, '| 실행가 긁음≠DB:', execDiff);
// payment requests
const sprSet = new Set(spr.map(x => x.num));
console.log(`지급요청: 긁음 ${spr.length} · DB ${Q.length} · DB에만 ${Q.filter(q => !sprSet.has(q.num)).length} · 긁음에만 ${spr.filter(x => !Q.some(q => q.num === x.num)).length}`);
// cards
const scSet = new Set(sc.map(x => x.num));
const onlyDbC = C.filter(c => !scSet.has(c.num));
console.log(`법카 사용: 긁음 ${sc.length} · DB ${C.length} · DB에만 ${onlyDbC.length} · 긁음에만 ${sc.filter(x => !cmap.has(x.num)).length} · DB에만 합계 ${sum(onlyDbC, c => c.used_money).toLocaleString()} · DB에만 등록일 범위 ${minmax(onlyDbC, c => c.app_date)}`);
// partners/clients/members
const svSet = new Set(sv.map(x => x.num));
console.log(`거래처: 긁음 ${sv.length} · DB ${V.length} · DB에만 ${V.filter(v => !svSet.has(v.num)).length}`, `| 클라이언트: 긁음 ${scl.length} · DB ${CL.length} · DB에만 ${CL.filter(c => !scl.some(x => x.num === c.num)).length}`, `| 직원: 긁음 ${sm.length} · DB ${M.length}`);
console.log('DB에만 있는 클라이언트:', CL.filter(c => !scl.some(x => x.num === c.num)).map(c => c.partner_name).join(', ') || '없음');
// scrape lacks fields
console.log('긁은 자료에 없고 DB에만 있는 칸(주요): 프로젝트 writeid·project_appdate·project_edate·confirm_* 원값 · 줄 writeID·card_num·cate1_num/cate2_num 원번호 · 지급요청 app_date(초 단위)·REQ_MANAGER_ID·REQ_MANAGER_NAME·PAY_STATUS 원값 · 카드 writeID·app_date');
fs.writeFileSync(path.join(OUT, '요약.json'), JSON.stringify(summary, null, 2));
console.log('\n[산출]', fs.readdirSync(OUT).join(', '));

// Corrected reconciliation (numeric id coercion) + invoice annotation parse + session bot check
const fs = require('fs'); const path = require('path');
const J = process.argv[2], K = process.argv[3], OUT = process.argv[4];
const load = (k) => JSON.parse(fs.readFileSync(path.join(J, k + '.json'), 'utf8')).rows;
const jsonl = (f) => fs.readFileSync(path.join(K, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const csv = (name, header, rows) => fs.writeFileSync(path.join(OUT, name), '﻿' + [header, ...rows].map(r => r.map(v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n'), 'utf8');
const P = load('PLANT8_INTRANET.fone_project'), Q = load('PLANT8_INTRANET.QUOTATION_PAYMENT'), C = load('PLANT8_INTRANET.CARD_USED'), V = load('PLANT8_INTRANET.fone_partners'), CL = load('PLANT8_INTRANET.fone_client'), L = load('PLANT8_INTRANET.QUOTATION_LINE'), S = load('PLANT8_INTRANET.ci_sessions');
const codeOf = (name) => { const m = String(name || '').match(/\[\s*(\d{3,5})/); return m ? m[1] : ''; };
const pmap = new Map(P.map(p => [p.pro_num, p]));

console.log('## 계산서(invoice_money) 정밀');
let entries = 0, lead = 0, card = 0, cardGross = 0, other = 0; const rows = [];
for (const p of P) {
  let m = [], d = []; try { m = JSON.parse(p.invoice_money || '[]'); d = JSON.parse(p.invoice_date || '[]'); } catch { }
  m.forEach((x, i) => {
    const s = String(x).trim(); if (!s) return; entries++;
    const leadNum = Number((s.match(/^[0-9,]+/) || ['0'])[0].replace(/,/g, '')); lead += leadNum;
    const kc = s.match(/\(카결(?:금액)?\s*([0-9,]+)\)/); if (kc) { card++; cardGross += Number(kc[1].replace(/,/g, '')); }
    else if (/\(/.test(s)) other++;
    rows.push([p.pro_num, codeOf(p.project_name), d[i] || '', leadNum, kc ? Number(kc[1].replace(/,/g, '')) : '', /\(/.test(s) ? s.replace(/^[0-9,]+/, '') : '']);
  });
}
console.log(`계산서 항목 ${entries} 장 · 앞 숫자 합 ${lead.toLocaleString()} · invoice_price 합 ${P.reduce((s, p) => s + (p.invoice_price || 0), 0).toLocaleString()} · 「(카결 …)」 표기 ${card} 장(카드 총액 합 ${cardGross.toLocaleString()}) · 그 밖의 괄호 주석 ${other} 장`);
console.log('계산서 발행일 연도:', rows.reduce((m, r) => { const y = String(r[2]).slice(0, 4) || '빈값'; m[y] = (m[y] || 0) + 1; return m; }, {}));
csv('계산서_풀어쓴목록.csv', ['pro_num', '사내번호', '발행일', '금액(앞숫자)', '카결 총액', '괄호주석'], rows);

console.log('\n## 긁은 자료 vs DB — ID 숫자 변환 후');
const spr = jsonl('payment_requests.jsonl'), sc = jsonl('cards.jsonl'), sv = jsonl('partners.jsonl'), scl = jsonl('clients.jsonl');
const sprSet = new Set(spr.map(x => Number(x.num)));
const onlyDbQ = Q.filter(q => !sprSet.has(q.num));
console.log(`지급요청: 긁음 ${spr.length} · DB ${Q.length} · DB에만 ${onlyDbQ.length} · 긁음에만 ${spr.filter(x => !Q.some(q => q.num === Number(x.num))).length}`);
console.log('DB에만 있는 지급요청(9/1 이후 등록 추정):', onlyDbQ.map(q => `${q.num}[${codeOf((pmap.get(q.pro_num) || {}).project_name)}] ${String(q.app_date).slice(0, 10)} ${q.REQ_MANAGER || '_'}${q.REQ_ADMIN || '_'}${q.REQ_CEO || '_'}`).join(' / '));
csv('대조_지급요청_DB에만.csv', ['num', '사내번호', 'pro_num', '등록일시', '금액', '업체', 'MANAGER', 'ADMIN', 'CEO', 'PAY_STATUS'], onlyDbQ.map(q => [q.num, codeOf((pmap.get(q.pro_num) || {}).project_name), q.pro_num, q.app_date, q.pay_money, q.com_name, q.REQ_MANAGER, q.REQ_ADMIN, q.REQ_CEO, q.PAY_STATUS]));
// approval progress changes on matched payments
let progressed = 0; const progRows = [];
for (const x of spr) { const q = Q.find(q => q.num === Number(x.num)); if (!q) continue; const before = `${x.approve_leader || ''}/${x.approve_admin || ''}/${x.approve_ceo || ''}`; const now = `${q.REQ_MANAGER || '_'}${q.REQ_ADMIN || '_'}${q.REQ_CEO || '_'}`; progRows.push([x.num, before, now]); }
const dist = {}; for (const r of progRows) { const k = r[1] + ' → ' + r[2]; dist[k] = (dist[k] || 0) + 1; }
console.log('긁을 때 승인 표시 → 지금 플래그 (상위 12):', Object.entries(dist).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(' ; '));
const scSet = new Set(sc.map(x => Number(x.num)));
const onlyDbC = C.filter(c => !scSet.has(c.num));
console.log(`법카 사용: 긁음 ${sc.length} · DB ${C.length} · DB에만 ${onlyDbC.length}(합 ${onlyDbC.reduce((s, c) => s + (c.used_money || 0), 0).toLocaleString()} · 등록 ${onlyDbC.map(c => String(c.app_date).slice(0, 10)).sort()[0]}~) · 긁음에만 ${sc.filter(x => !C.some(c => c.num === Number(x.num))).length}`);
let cAmtDiff = 0; for (const x of sc) { const c = C.find(c => c.num === Number(x.num)); if (c && Number(String(x.amount).replace(/[^0-9]/g, '')) !== c.used_money) cAmtDiff++; }
console.log('법카 금액 긁음≠DB:', cAmtDiff);
const svSet = new Set(sv.map(x => Number(x.num)));
console.log(`거래처: 긁음 ${sv.length} · DB ${V.length} · DB에만 ${V.filter(v => !svSet.has(v.num)).length} → ${V.filter(v => !svSet.has(v.num)).map(v => v.company).join(', ')}`);
const sclSet = new Set(scl.map(x => Number(x.num)));
console.log(`클라이언트: 긁음 ${scl.length} · DB ${CL.length} · DB에만 ${CL.filter(c => !sclSet.has(c.num)).map(c => c.partner_name).join(', ') || '없음'}`);

console.log('\n## 견적 줄 상세');
const orphan = L.filter(l => !pmap.has(l.pro_num));
console.log('고아 줄:', orphan.map(l => `num ${l.num} pro ${l.pro_num} ${l.pay_status} 견적 ${l.quo_expect} 실행 ${l.quo_execute}`).join(' / '));
const dup = {}; for (const p of P) { const c = codeOf(p.project_name); (dup[c] = dup[c] || []).push(p); }
console.log('사내번호 겹침 상세:');
for (const [c, ps] of Object.entries(dup).filter(([c, ps]) => ps.length > 1)) console.log(`  ${c}: ` + ps.map(p => `pro ${p.pro_num}「${String(p.project_name).replace(/\[[^\]]*\]\s*/, '').slice(0, 22)}」 줄 ${L.filter(l => l.pro_num === p.pro_num).length} · 등록 ${String(p.project_appdate).slice(0, 10)}`).join(' | '));
const reserve = P.filter(p => /reserve|리저브/i.test(p.project_name));
console.log('Reserve 이름 프로젝트:', reserve.length, '건 · 사내번호:', reserve.map(p => codeOf(p.project_name)).join(', '));
const done = P.filter(p => p.confirm_admin === 'Y');
console.log('관리팀 승인(완료 기준) 프로젝트:', done.length, '· 그중 대표 승인까지', done.filter(p => p.confirm_ceo === 'Y').length);
const lineByP = {}; for (const l of L) { (lineByP[l.pro_num] = lineByP[l.pro_num] || { e: 0, x: 0, n: 0 }); lineByP[l.pro_num].e += Number(l.quo_expect) || 0; lineByP[l.pro_num].x += Number(l.quo_execute) || 0; lineByP[l.pro_num].n++; }
const loss = P.filter(p => lineByP[p.pro_num] && lineByP[p.pro_num].e > 0 && lineByP[p.pro_num].x > lineByP[p.pro_num].e);
console.log('실행가 > 견적가(손실) 프로젝트:', loss.length, '건 →', loss.map(p => codeOf(p.project_name)).join(', '));
const noQuoteButExec = P.filter(p => lineByP[p.pro_num] && lineByP[p.pro_num].e === 0 && lineByP[p.pro_num].x > 0);
console.log('견적가 0 인데 실행가만 있는 프로젝트:', noQuoteButExec.length, '건');
csv('프로젝트_손익_요약.csv', ['pro_num', '사내번호', '프로젝트명', '고객사', '팀', '등록일', '사전견적', '계산서합(invoice_price)', '견적가합', '실행가합', '줄수', '결재'], P.map(p => [p.pro_num, codeOf(p.project_name), p.project_name, p.client, p.subteam, String(p.project_appdate).slice(0, 10), p.project_quotation, p.invoice_price, (lineByP[p.pro_num] || {}).e || 0, (lineByP[p.pro_num] || {}).x || 0, (lineByP[p.pro_num] || {}).n || 0, [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].join('')]));

console.log('\n## 세션 표 — 봇 여부');
const withLogin = S.filter(s => String(s.data || '').includes('MEMBERID')).length;
console.log(`ci_sessions ${S.length} 건 중 로그인 정보(MEMBERID) 포함 ${withLogin} · 빈 세션 ${S.length - withLogin} · IP 고유 ${new Set(S.map(s => s.ip_address)).size}`);
const ipTop = Object.entries(S.reduce((m, s) => { m[s.ip_address] = (m[s.ip_address] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3);
console.log('세션 많은 IP 상위 3(마스킹):', ipTop.map(([ip, n]) => ip.replace(/\.\d+\.\d+$/, '.x.x') + '=' + n).join(', '));

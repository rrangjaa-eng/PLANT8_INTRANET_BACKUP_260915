const L = require('./lib');
const T = '세금계산서, 현금영수증';
const log = (...a) => console.log(...a);
(async () => {
  // 증빙: 결재 대기·목록의 「첨부」와 바로 보기에 보인다
  const stage = [await L.paper('견적서_예시무대.png', '견적서', [['공급자', '예시무대'], ['행사명', '가나다모터스 신차 시승 행사'], ['품목', '무대 설치 2일, 음향·조명 장비 일체'], ['공급가', '11,500,000원'], ['세액', '1,150,000원'], ['합계', '12,650,000원'], ['견적일', '2026.12.01']]),
    await L.paper('통장사본_예시무대.pdf', '통장 사본', [['은행', '예시은행'], ['계좌번호', '110-000-000001'], ['예금주', '예시무대']])];
  const hall = [await L.paper('세금계산서_예시호텔.png', '세금계산서', [['공급자', '예시호텔'], ['품목', '그랜드볼룸 대관 1일'], ['공급가', '26,000,000원'], ['세액', '2,600,000원'], ['합계', '28,600,000원']])];
  // P2 완료 건
  await L.as('staff1', async p => {
    await L.request(p, 2, 6, { tax: T, remark: '컨벤션홀 대관 1일' }); log(await L.flash(p), p.url());
    await L.request(p, 2, 7, { tax: T, remark: '무대 제작, 오프닝 영상 1편' });
    await L.request(p, 2, 8, { tax: T, remark: '도시락 300개' });
  });
  await L.as('staff3', async p => { await L.request(p, 5, 18, { tax: T, remark: '세미나실 대관 1일' }); await L.request(p, 5, 19, { tax: T, remark: '영상·음향 장비 1일' }); });
  await L.as('staff2', async p => {
    await L.request(p, 3, 10, { tax: T, remark: '세미나실 대관 1일' });
    await L.request(p, 3, 11, { tax: T, date: '2026-12-31', reason: '업체 요청', remark: '온라인 중계, 촬영 2인' });
  });
  await L.as('staff1', async p => {
    await L.request(p, 1, 2, { tax: T, date: '2026-12-30', reason: '계약서에 정한 지급일', remark: '무대 설치 2일, 음향·조명 장비 일체', files: stage });
    await L.request(p, 1, 3, { tax: '사업소득', remark: '사회자 1명, 진행 요원 10명 2일' });
    await L.request(p, 1, 4, { tax: T, remark: '인쇄물' });
    await L.request(p, 1, 1, { tax: T, remark: '그랜드볼룸 대관 2일', intent: '저장만 (임시저장)' });
    await L.request(p, 4, 14, { tax: T, date: '2027-01-08', reason: '계약서에 정한 지급일', remark: '그랜드볼룸 대관 1일', files: hall });
  });
  await L.as('lead1', async p => { for (const n of [1,2,3,6,7,9]) { await L.payApprove(p, n); } log('lead1', await L.flash(p)); await L.payReject(p, 10, '세부사항 보완 필요'); log(await L.flash(p)); });
  await L.as('lead2', async p => { for (const n of [4,5]) await L.payApprove(p, n); log('lead2', await L.flash(p)); });
  await L.as('manage', async p => { const due = {1:'2026-10-30',2:'2026-10-30',3:'2026-11-10',4:'2026-11-20',5:'2026-11-20',6:'2026-12-10',9:'2026-12-31'}; for (const n of [1,2,3,4,5,6,9]) await L.payApprove(p, n, due[n]); log('manage', await L.flash(p)); });
  await L.as('ceo', async p => { for (const n of [1,2,3,4,5,6]) await L.payApprove(p, n); log('ceo', await L.flash(p)); });
  // 프로젝트 승인
  log(await L.as('staff1', async p => [await L.projAct(p, 26002), await L.projAct(p, 26004)]));
  log(await L.as('staff3', p => L.projAct(p, 26005)));
  log(await L.as('staff2', p => L.projAct(p, 26003)));
  log(await L.as('lead1', async p => [await L.projAct(p, 26002), await L.projAct(p, 26003)]));
  log(await L.as('lead2', p => L.projAct(p, 26005)));
  // 계산서
  log(await L.as('manage', async p => [await L.invoice(p, 2, [['59000000', '2026-10-20']]), await L.invoice(p, 5, [['17000000', '2026-11-10']]), await L.invoice(p, 4, [['30000000(선금)', '2026-11-25']]), await L.invoice(p, 6, [['10000000', '2026-11-20']]),
    await L.projAct(p, 26002), await L.projAct(p, 26005)]));
  log(await L.as('ceo', async p => [await L.projAct(p, 26002), await L.projAct(p, 26005)]));
})();

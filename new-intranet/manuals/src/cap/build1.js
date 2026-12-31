const L = require('./lib');
const P = {
  1: { by: 'staff1', v: { client: 'GND', contact: '김담당', name: '가나다모터스 신차 시승 행사', from: '2026-12-10', to: '2026-12-11', time: ['10:00', '18:00'], members: ['staff2'], place: '예시호텔 그랜드볼룸', target: '고객 200명', pre: 48000000, po: 'GND-2026-031' },
       lines: [[28,'Rental Charge',12000000,1,2,'그랜드볼룸',20000000,'예시호텔'],[31,'무대·음향·조명',15000000,1,1,'',11500000,'예시무대'],[35,'진행 요원·MC',250000,10,2,'',4000000,'홍사회(MC)'],[33,'현수막·인쇄물',3000000,1,1,'',2200000,'가나다인쇄'],[27,'Planning & Management',6000000,1,1,'',0,'']] },
  2: { by: 'staff1', v: { client: 'EXE', contact: '박과장', name: '예시전자 신제품 발표회', from: '2026-10-15', to: '2026-10-16', place: '예시호텔 컨벤션홀', target: '기자·딜러 300명', pre: 55000000, po: 'PO-2026-0101' },
       lines: [[28,'Rental Charge',18000000,1,1,'',15000000,'예시호텔'],[31,'무대·영상 제작',22000000,1,1,'',17000000,'샘플영상'],[28,'Lunch box',45000,300,1,'',10800000,'예시케이터링'],[27,'Planning & Management',5500000,1,1,'',0,'']] },
  3: { by: 'staff2', v: { client: 'SMP', contact: '이차장', name: '샘플제약 학술 심포지엄', from: '2026-11-20', place: '예시호텔 세미나실', target: '의료진 120명', pre: 32000000, po: 'SMP-1120' },
       lines: [[28,'Rental Charge',9000000,1,1,'',7500000,'예시호텔'],[31,'영상·중계',12000000,1,1,'',9000000,'샘플영상'],[33,'인쇄물·배너',4000000,1,1,'',3100000,'가나다인쇄'],[27,'Planning & Management',5000000,1,1,'',0,'']] },
  4: { by: 'staff1', v: { client: 'SPF', contact: '정부장', name: '샘플금융 연말 고객 초청 행사', from: '2026-12-18', time: ['18:00', '21:00'], members: ['staff2', 'staff3'], place: '예시호텔 그랜드볼룸', target: '우수 고객 400명', pre: 80000000 },
       lines: [[28,'Rental Charge',30000000,1,1,'',26000000,'예시호텔'],[31,'무대·음향·조명',28000000,1,1,'',21000000,'예시무대'],[28,'Dinner',60000,300,1,'',15000000,'예시케이터링'],[27,'Planning & Management',6000000,1,1,'',0,'']] },
  5: { by: 'staff3', v: { client: 'EXE', contact: '최대리', name: '예시전자 대리점 세미나', from: '2026-11-05', place: '예시호텔 세미나실', target: '대리점주 80명', pre: 18000000, po: 'PO-2026-0115' },
       lines: [[28,'Rental Charge',6000000,1,1,'',5000000,'예시호텔'],[31,'영상·음향',7000000,1,1,'',5200000,'샘플영상'],[27,'Planning & Management',4000000,1,1,'',0,'']] },
  6: { by: 'staff1', v: { client: 'SMP', contact: '이차장', name: '샘플제약 신년 킥오프', from: '2027-01-15', place: '예시호텔 컨벤션홀', target: '임직원 250명', pre: 25000000, po: 'SMP-0115' },
       lines: [[28,'Rental Charge',10000000,1,1,'',8500000,'예시호텔'],[31,'무대·영상',11000000,1,1,'',8000000,'예시무대'],[27,'Planning & Management',3000000,1,1,'',0,'']] },
};
(async () => {
  const from = +(process.argv[2] || 1);
  for (const [n, p] of Object.entries(P)) {
    if (+n < from) continue;
    const { browser, page } = await L.open(p.by);
    await L.newProject(page, p.v); console.log(n, await L.flash(page));
    if (p.v.members) { await L.members(page, n, p.v.members); console.log(' m', await L.flash(page)); }
    await L.quote(page, n, p.lines); console.log(' q', await L.flash(page));
    const nums = await L.execs(page, n, p.lines); console.log(' e', await L.flash(page), nums.join(','));
    await browser.close();
  }
})();

# 조정 줄·세금 설정 막기·결재 화면 공통화(12-17) — 점검표
화면: src/app/(app)/projects/[id]/lines/page.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/TaxMoney.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/inbox, src/app/(app)/projects/page.tsx, src/app/globals.css
기준: 공통 코드 빈틈 전수조사(K1~K8) 사용자 결정. K1-05 「조정 줄(지급 없음)」: 플러스·마이너스, 줄 등록 때 고름, 실행가 마이너스는 자동 조정 줄(옛 자료 포함), 합계엔 들어가고 페이먼트 칸은 「조정」·선택 상자 없음, 비고(사유) 필수(옛 줄은 고쳐 저장할 때부터), 잠긴 프로젝트엔 관리팀만 조정 줄 추가. K1-06 세금 설정을 못 읽으면 페이먼트 저장을 막는다.
가정(사용자에게 알림): 「조정」 고르기는 새 칸을 만들지 않고 비고 칸 앞의 작은 체크 상자로 둔다. 잠긴 프로젝트에서 관리팀은 조정 줄을 더하기만 하고, 이미 있는 조정 줄 고치기·지우기는 다른 줄처럼 잠근다.

## 지금 화면에서 어긋난 것
- [x] 실행가 마이너스 줄(환불·할인)에도 「페이먼트등록」 단추·선택 상자가 있어 지급 없는 줄이 페이먼트로 올라갈 수 있었다 — 근거: 수정 전 lines/page.tsx 의 free 조건(isOpenLine 만 봄).
- [x] 세금 설정을 못 읽어도 경고만 하고 기본 세율 금액이 저장됐다 — 근거: request/page.tsx 235행 경고문, actions.ts 에 막는 곳 없음.

## 고친 것
- [x] 조정 줄은 페이먼트 칸에 「조정」 표시(노란 테두리), 선택 상자 없음. 합계에는 들어간다 — 근거: k105-open.png(합계 760,000 = 800,000 − 50,000 + 30,000 − 20,000).
- [x] 비고 칸 앞 「조정」 체크. 실행가가 마이너스면 켜진 채 잠기고, 사유가 비면 비고 칸이 빨갛게 되며 저장하면 사유를 요구한다 — 근거: 브라우저 시나리오(옛 마이너스 줄 실행가만 고쳐 「수정」 → 사유 안내), k105-open-new.png.
- [x] 잠긴 프로젝트: 관리팀은 「조정 줄 추가」 단추와 「조정」이 고정된 새 줄, 다른 직원은 줄 추가 단추 없음 — 근거: k105-locked-admin.png, k105-locked-staff.png(단추 0개).
- [x] 세금 설정을 못 읽으면 페이먼트 화면은 저장 단추 대신 까닭을 보이고 서버도 같은 문구로 막는다 — 근거: tests/action-checks.test.ts 「세금 설정을 읽지 못한 동안」, settings.test.ts.
- [x] 공급가·세액 칸은 0 이상만 받는다(지급 금액과 같게) — 근거: TaxMoney.tsx amountInput(false), actions.ts intOf min 0.
- [x] 1366px 에서 쪽 가로 넘침 0px — 근거: scrollWidth−clientWidth = 0(시나리오 스크립트 출력).
- [x] 새 색·글꼴 없음. 「조정」 표시는 기존 노란 안내 계열 색, 빨간 칸은 기존 오류 색 계열 — 근거: globals.css 끝 「조정 줄 (K1-05)」 절.

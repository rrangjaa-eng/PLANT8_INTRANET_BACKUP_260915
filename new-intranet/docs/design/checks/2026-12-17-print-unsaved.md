# 저장 전 인쇄 막기·「실행가 바뀜」 표시(12-17, 다른 분야 X-01) — 점검표
화면: src/components/PrintButton.tsx, src/components/PaymentPrint.tsx, src/components/InputGuard.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/ledger/page.tsx, src/app/globals.css
기준: 다른 분야 빈틈 전수조사(12-17) 다른 분야 X-01. 새 색·글꼴·부품 없음. 인쇄 단추 자리·모양은 그대로, 막힐 때 글자만 「저장 뒤 인쇄」로 바뀐다.

## 지금 화면에서 어긋난 것
- [x] 대조표에서 회계 원장 금액을 고치고 저장 전에 「출력」하면 저장된 옛 값이 찍혔다 — 근거: 코드 읽기 — 인쇄 문서(.print-doc)는 서버가 저장된 값으로 그리고, 출력 단추는 적던 칸을 보지 않음.
- [x] 페이먼트는 업체가 바뀐 화면만 인쇄 단추를 숨겼고(K8-02), 줄 실행가가 바뀌어 금액을 다시 채운 화면·칸을 고친 화면은 그대로 인쇄됐다 — 근거: 코드 읽기 — `existing && !companyChanged` 조건 한 곳뿐.
- [x] 고칠 수 없는 사람(결재자)이 보는 종이에는 「저장 뒤 줄 실행가가 바뀜」이 나오지 않았다 — 근거: 코드 읽기 — 화면의 「실행가와 다름」 칩은 noprint, PaymentPrint 에 표시 칸 없음.

## 고친 것
- [x] 저장 전 표시는 한 벌: 적던 폼(InputGuard)+다시 채운 화면(UnsavedPage)을 합쳐 <html data-unsaved> — 근거: 로컬 앱(1366px) 대조표 찾기 칸에 5를 적자 「출력」→「저장 뒤 인쇄」(막힘), 인쇄 모드에서 대조표 문서 숨고 안내 한 줄만 보임(캡처 확인).
- [x] 페이먼트 다시 채운 화면은 처음부터 막힘 — 근거: 로컬 P.NO 1388 에 저장 때 줄 합계를 다르게 넣어 다시 채움 화면을 만들자 단추 「저장 뒤 인쇄」(막힘), 인쇄 모드 안내만(확인 뒤 넣은 값 지움).
- [x] Ctrl+P 로 바로 인쇄해도 같은 안내 — 근거: globals.css 인쇄 규칙(시험 print-unsaved 가 문구 확인), 위 두 확인 모두 emulateMedia print 로 봄.
- [x] 「실행가 바뀜」·「실행가와 다름」은 payNotes 하나를 화면 칩과 인쇄 문서가 같이 씀 — 근거: 로컬 P.NO 1389(승인됨)에 저장 때 줄 합계를 넣자 화면 칩 2개와 인쇄 문서 위 테두리 상자에 같은 두 줄(캡처 확인). 확정 값이 없는 옛 요청서는 「바뀜」을 말하지 않고 「다름」만(P.NO 1389 원래 상태에서 확인).
- [x] 안내 문구 최소 — 근거: 새 문구는 막힘 안내 한 줄과 「실행가 바뀜」 한 줄뿐. 단추 글자가 곧 이유라 화면에 따로 안내를 더하지 않음.
- [x] 결정·주 버튼·키보드 변화 없음 — 근거: 단추 자리·순서 그대로, 막힐 때 disabled + title 로 이유.
- [x] 다시 안 생기게: tests/print-unsaved.test.ts(인쇄 문서 화면마다 PrintUnsaved, 단추를 조건으로 숨기지 않음, 한 벌 장치, payNotes 규칙), tests/pay-amount.test.ts(changed) — 근거: 시험 통과.

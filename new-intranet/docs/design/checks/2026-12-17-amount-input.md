# 금액 칸 하나로(12-17, 다른 분야 A-01) — 점검표
화면: src/components/AmountInput.tsx, src/components/AmountFields.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/TaxMoney.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/cards/CardForm.tsx, src/app/(app)/ledger/page.tsx
기준: 다른 분야 빈틈 전수조사(12-17) 다른 분야 A-01. 새 색·글꼴·부품·문구 없음. 칸 모양은 그대로, 적는 동안의 커서 동작만 고친다.

## 지금 화면에서 어긋난 것
- [x] 금액 칸의 쉼표 넣기 코드가 4벌(MoneyInput, AmountFields onDigits, LineCells·NewLineRows, TaxMoney)이고 모두 값을 통째로 바꿔 커서가 맨 끝으로 튄다 — 근거: 코드 읽기 — 네 곳 모두 onChange 에서 tidyAmount 결과로 값을 통째로 바꾸고 커서를 다시 놓지 않음(감사 보고서 다른 분야 A-01의 「15,000|」 재현과 같은 원인).
- [x] 쉼표 뒤에서 지우기를 누르면 쉼표가 다시 생겨 아무것도 안 지워진다 — 근거: tidyAmount 가 「1000」을 「1,000」으로 되돌림.
- [x] 페이먼트 공급가·세액만 마이너스 칸인데 숫자 글자판(inputMode numeric)이라 휴대폰에서 - 를 못 적었다 — 근거: TaxMoney 예전 SIGNED 상수.

## 고친 것
- [x] 금액 칸은 AmountInput 하나(값을 칸이 쥐면 MoneyInput)로, 커서 자리는 lib/money editAmount 한 곳에서 — 근거: 로컬 앱(1366px)에서 새 줄 단가·실행가, 프로젝트 사전견적, 법인카드 금액, 페이먼트 공급가에 「1,000」 뒤 가운데 5 → 모두 「15|,000」. 지우기·Delete 로 쉼표 옆 숫자 지움(「|0」, 「1|00」). 공급가를 바꾸면 지급 금액 15,000 으로 따라 바뀜.
- [x] 마이너스 칸은 모두 같은 글자판 규칙(amountInput(true) = text)으로 — 근거: AmountInput 이 amountInput(neg) 하나만 씀.
- [x] 칸 모양 변화 없음 — 근거: 줄 화면 캡처에서 표·칸 모양 그대로(className 그대로 넘김). 읽을 수 없는 글자일 때 빨간 테두리(.bad)는 예전 MoneyInput 처럼 모든 금액 칸에 같이 붙는다.
- [x] 다시 안 생기게: tests/amount-input.test.ts(커서 규칙 9가지 + 다른 화면이 입력 중 쉼표를 다시 넣거나 금액 칸 이름으로 맨 input 을 만들면 실패) — 근거: 시험 통과.
- [x] 안내 문구·결정·주 버튼·키보드 동작 변화 없음 — 근거: 화면 글자·단추를 바꾸지 않음. Tab·방향키 이동은 칸 속성이 그대로라 같음.

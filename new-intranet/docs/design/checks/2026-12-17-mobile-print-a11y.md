# 휴대폰 키보드·칸 이름·인쇄 낮음 빈틈(12-17, 다른 분야 A-02·A-03·A-04·T-01·X-03·X-04) — 점검표
화면: src/components/FilterFold.tsx, src/components/TabBar.tsx, src/components/QuoteRows.tsx, src/components/CategoryPicker.tsx, src/components/AmountFields.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/TaxRulesEditor.tsx, src/components/PaymentPrint.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/globals.css
기준: 다른 분야 빈틈 전수조사(12-17) 낮음 가운데 화면·출력 6건. 사용자 지시(12-17 22:53 KST) "전부 수정". 새 색·글꼴 없음. 화면 모양은 그대로이고, 인쇄본에 지급예정일 한 줄만 더한다.

## 지금 화면에서 어긋난 것
- [x] A-02 휴대폰 「검색 조건」이 숨긴 체크 상자(tabIndex -1)+라벨이라 키보드로 닿지 않고 펼침 상태도 읽히지 않는다 — 근거: 예전 FilterFold.tsx 코드(aria-hidden 체크 상자, CSS :checked 로 여닫기).
- [x] A-03 「전체」 창이 div(role=dialog)라 열어도 초점이 창 뒤 「전체」 단추에 남고 Tab 이 뒤 화면으로 간다 — 근거: 예전 TabBar.tsx(초점 옮기는 코드 없음).
- [x] A-04 「견적 줄 추가」 5줄의 칸 이름이 줄마다 「단가」「수량」… 똑같다. 같은 원인: 페이먼트 표 새 줄(「새 줄 단가」가 줄마다 같음), 세금 계산식 표(「계산식」), 비용 분류 표(「소분류 이름」「순서」) — 근거: 코드 읽기와 화면의 aria-label 수집.
- [x] T-01 전각 숫자(１,０００)를 적으면 빨간 테두리와 「숫자만 적어 주세요」 — 근거: money.ts 의 정규식이 반각만 받음.
- [x] X-03 페이먼트 인쇄본에 관리팀이 정한 지급예정일이 없다 — 근거: PaymentPrint.tsx 에 칸 없음.
- [x] X-04 대조표 가로는 이름 붙은 쪽(@page ledger, page: ledger)에 기대어, 그 기능이 없는 브라우저는 세로로 찍고 10칸이 좁아진다 — 근거: globals.css. 세로 A4로 찍으면 금액 숫자가 칸 가운데서 끊김(로컬 PDF로 확인).

## 고친 것
- [x] A-02 진짜 단추(aria-expanded·aria-controls)가 검색 양식을 감싸 여닫는다. PC 폭은 단추 없음·양식 늘 보임 그대로 — 근거: 로컬 앱 390px 프로젝트 목록에서 Tab 으로 단추에 간 뒤 Enter → 펼침(aria-expanded=true, 양식 보임), Space → 접힘. 1366px 프로젝트·페이먼트·법인카드 목록은 단추 안 보임·양식 보임·가로 넘침 0. 캡처 /mnt/project-files/new-intranet/low-screen-print/m-filter-open.png
- [x] A-03 「전체」 창을 브라우저 대화창(dialog, showModal)으로: 열면 초점이 첫 메뉴(이월 후보)로, Tab 은 창 안에 머물고, Esc 로 닫히면 초점이 「전체」 단추로 돌아온다. 어두운 곳을 누르거나 메뉴를 누르면 닫힌다 — 근거: 로컬 앱 390px에서 키보드·누르기로 확인. 바뀐 모양: 창이 열린 동안 아래 메뉴도 어둡게 덮인다(뒤 화면을 막는 대화창의 동작). 캡처 m-sheet-open.png
- [x] A-04 칸 이름에 줄을 밝힌다(「3번째 줄 단가」, 「새 1번째 줄 실행가」, 「2번째 줄 계산식」, 「소분류 ○○ 이름」). 꼴은 form.rowLabel 한 곳, 여러 줄 저장 오류 머리말도 같은 이름 — 근거: 로컬 앱 견적서 화면 칸 이름 40개가 모두 다름. tests/row-labels.test.ts.
- [x] T-01 금액을 읽는 입구 한 곳(money.halfWidth)에서 전각을 반각으로. 적는 동안 칸 글자도 반각으로 바뀐다. 소수점·글자는 그대로 막힘 — 근거: tests/money.test.ts(화면 읽기·커서·서버 readAmount).
- [x] X-03 인쇄본 「지급 내용」 표에 「지급예정일」 줄(안 정했으면 「-」) — 근거: 로컬 P.NO 1389(지급예정일 2026-12-24)를 인쇄 모드로 찍어 「지급예정일 2026.12.24」 확인, 한 장 그대로. 캡처 pay-print-due.png
- [x] X-04 대조표 화면이 그 화면에만 A4 가로 쪽 규칙을 넣고, 세로로 찍힐 때 규칙이 글자 7pt·금액 칸 넓힘·숫자 줄바꿈 없음 — 근거: 로컬 PDF 가로(841×595pt, 예전과 같은 모양)와 세로 강제(595×842pt) 둘 다 금액 칸 넘침 0(12억·148억대 합계로 확인). 캡처 ledger-print-landscape.png, ledger-print-portrait.png. 옛 사파리 실제 기기는 못 봄.
- [x] 안내 문구·결정·주 버튼 변화 없음(인쇄본 한 줄 더한 것 말고) — 근거: 화면 글자·단추를 바꾸지 않음.
- [x] 다시 안 생기게: tests/mobile-a11y.test.ts(숨긴 체크 상자·role=dialog 흉내 금지), tests/row-labels.test.ts(표 부품을 그려 칸 이름 겹침 검사, .map 안 글자 그대로의 칸 이름 금지), tests/print-doc.test.ts(이름 붙은 쪽 금지·세로 규칙) — 근거: 시험 통과.

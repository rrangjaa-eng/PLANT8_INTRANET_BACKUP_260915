# AI 슬롭 점검 — 화면 표기 12건·코드 정리 15건(12-16) — 점검표
화면: src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/edit/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/members/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/inbox/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/inbox/load.ts, src/app/(app)/settings/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/error.tsx, src/app/globals.css, src/components/PaymentButtons.tsx, src/components/PaymentPrint.tsx, src/components/TaxRulesEditor.tsx, src/components/AmountFields.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/CarryNote.tsx, src/components/FormKeeper.tsx, src/components/InputGuard.tsx, src/components/formDom.ts
기준: AI 슬롭 전수 점검 보고서(12-16) E-06·E-07~15·E-17·E-20, D-01·04~10·13·18·19, C-15·19·21, A-10과 사용자 카드 답 「모두 맞춤」「지금 정리」.
사용자 선택(12-16 카드): 실행가 입력 화면 이름 「실행가·페이먼트 등록」 · 결재 대기 건수는 실제 건수 · 휴대폰 카드는 PC 표(목록 화면)에 맞춤 · 입력 보호 코드는 줄이기만(동작 그대로). 가정: 대표 단계 반려는 모두 「대표 반려」.
로그인·계정 기능(비밀번호·세션·계정 저장)은 손대지 않음(사용자 지시). 새 색·글꼴·부품 없음(기존 .btn·.chip·DelButton 그대로, 글자 색은 기존 --bad 계열에 변수 하나).

## 지금 화면에서 어긋난 것
- [x] 실행가 입력 화면이 제목·단추마다 다른 이름(실행가 수정·페이먼트 등 섞임) — 근거: 보고서 E-06, projects/page·edit·quotation·lines 예전 코드.
- [x] 변경기록·상태 글이 「반려」「대표반려」 등 화면마다 다름, 제목 띄어쓰기 다름(업체 등록/직원 현황) — 근거: 보고서 E-07~E-10, auditLabels·PaymentButtons 예전 코드.
- [x] 결재 대기 제목 건수가 표에 보이는 건수(최대치)와 달랐고, 휴대폰 카드가 PC 표와 다른 칸을 보였다 — 근거: 보고서 E-12·E-20, inbox 예전 코드.
- [x] 금액 표시가 won·fmt·signed 등 여러 곳에서 따로 만들어져 소수점 처리 다름 — 근거: 보고서 E-17·D-05, form.ts·carryRules·payAmount 예전 코드.
- [x] 인라인 style 남발, 안 쓰는 CSS — 근거: 보고서 E-14·E-15.

## 고친 것
- [x] 화면 이름 「실행가·페이먼트 등록」: 탭 제목·h1·경로 표시·여는 단추 전부(프로젝트 목록·수정·견적). 목록 작은 단추는 1366px에서 한 줄(108×20px, 칸 117px) — 근거: 1366·390px 캡처와 DOM 크기 측정.
- [x] 상태·변경기록 글 통일(「대표 반려」, 등록자, 업체등록·직원현황·내정보수정, 「초기화」) — 근거: 화면별 1366px 캡처, grep으로 옛 표기 0건.
- [x] 결재 대기 제목에 실제 건수(100건이 넘어도 결재할 수 있는 건만 다시 셈), 휴대폰 카드 칸을 PC 표 순서·이름에 맞춤 — 근거: manage·bear 계정 1366·390px 캡처, 한도를 2건으로 줄여 센 건수가 100건일 때와 같음(관리팀 43·26, 대표 34).
- [x] 분류 삭제를 다른 화면과 같은 DelButton(확인 창)으로 — 근거: 설정 > 분류 1366px 캡처.
- [x] 인라인 style을 globals.css 클래스로 옮김, 안 쓰는 CSS 지움 — 근거: 13화면 1366·390px 캡처에서 모양 그대로.
- [x] 390px에서 검색 칸이 화면 밖으로 나가던 것(회계 원장 대조표 12px)을 고침 — 근거: scrollWidth 측정 12px → 0px. 설정 화면의 세금 표 67px는 고치기 전부터 있던 넓이(12-10 점검표에 적힘).
- [x] 코드 정리(역할 SQL 한 곳, 한국 시간 함수 한 곳, 번호 규칙 한 곳, 금액 한도 상수, 입력 보호 공통 함수, 결재 대기 파일 나눔)는 화면 동작이 그대로 — 근거: 시험 193건 통과(역할 SQL을 TS 규칙과 전 직원·전 프로젝트로 맞대는 시험 3건 추가), 형 검사·빌드 성공.
- [x] 13화면 × 관리팀 계정, 결재 대기·프로젝트 × 팀장 계정, 1366·390px 모두 200, 오류 화면·콘솔 오류 0 — 근거: Playwright 스크립트 결과.

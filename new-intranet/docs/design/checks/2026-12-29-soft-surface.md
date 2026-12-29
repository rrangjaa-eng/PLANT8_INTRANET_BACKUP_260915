# 부드러운 면·처음 B안 색, 안내문구 줄이기(12-29) — 점검표
화면: src/app/(app)/cards/CardItems.tsx, src/app/(app)/cards/master/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/layout.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/members/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/search/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/sync/after-cutover/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/globals.css, src/components/ActionForm.tsx, src/components/Icon.tsx, src/components/InvoiceRows.tsx, src/components/LineCells.tsx, src/components/NavLinks.tsx, src/components/PayFiles.tsx, src/components/QuoteRows.tsx, src/components/RailToggle.tsx, src/components/SearchBox.tsx, src/components/TabBar.tsx, src/components/TaxRulesEditor.tsx, src/components/TeamFields.tsx
기준: 배치는 그대로, 부품만 바꾼다. 옆으로 넘침 0, 글자 대비 4.5 안팎 이상. 색·크기는 globals.css 맨 위 한 곳.

- [x] 화면 배치가 바뀌지 않는다 — 근거: 42화면을 1440px·390px 로 찍어 눈으로 확인, 상자와 표의 차례·자리 그대로.
- [x] 옆으로 넘치지 않는다 — 근거: 42화면 × PC·휴대폰, 관리팀·대표·팀장·직원 계정에서 0. 실행가·프로젝트·페이먼트는 1100·1280px 도 0(표 안 넘침 포함).
- [x] 글자가 바탕에서 읽힌다 — 근거: 같은 화면에서 대비 4.45 미만 0곳(막힌 단추 포함).
- [x] 초록·빨강이 튀지 않는다 — 근거: 승인 글자 #3f6b57, 반려·오류 #96505a. 실행가 표 상태는 글자만.
- [x] 표 머리글과 값이 같은 쪽에 선다 — 근거: 19개 화면의 칸 시작·끝 자리를 재서 어긋남 0(실행가 「선택」 칸 제외).
- [x] 항목마다 「수정·복사·삭제」가 같은 자리에 선다 — 근거: 1440px 실행가 표. 1200px 보다 좁은 자리는 위아래로 놓는 12-29 규칙 그대로.
- [x] 휴대폰에서 보조 단추가 흰 카드와 회색 바탕 양쪽에서 보인다 — 근거: --btn-m, 390px 회계 원장·페이먼트·견적서.
- [x] 안내문구가 요소를 되풀이하지 않는다 — 근거: 12화면 문장을 하나씩 대조, 되돌릴 수 없는 일·바뀌는 자료·막힌 까닭만 남김.
- [x] 창(프로젝트 복사, 반려 사유, 휴대폰 전체 메뉴·검색 조건)이 같은 모양이다 — 근거: PC·390px 화면.
- [x] 인쇄물은 바뀌지 않는다 — 근거: 페이먼트·견적서·완료보고서·대조표 인쇄 보기. 예전 규칙과 새 규칙으로 찍어 견주니 표 머리 글자색만 비쳐 있어 종이에서 되돌림(남은 차이는 선 1px 의 밝기).
- [x] 색·크기를 화면마다 다시 적지 못하게 막는다 — 근거: tests/colors-1229.test.ts.
- [x] 저장 중·막힘·끌기 표시가 어느 바탕에서나 읽힌다 — 근거: 여섯 영역 검토 뒤 고침. 표 안 연한 주 단추는 짙은 글자, 좁은 단추는 「…」, 막히면 회색, 끌기 안내는 짙은 바탕. tests/colors-1229.test.ts·send-lock.test.ts.
- [x] 고를 수 있는 칸에는 모두 화살표가 보인다 — 근거: 실행가 표 대분류 칸, 390px 선택 칸의 오른쪽 여백을 실제 화면에서 확인.

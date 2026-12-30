# 「B 떠 있는 층」과 결재란 도장(12-30) — 점검표
화면: src/app/(app)/inbox/page.tsx, src/app/(app)/layout.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/reserve/page.tsx, src/app/globals.css, src/app/login/page.tsx, src/components/Awaiting.tsx, src/components/ListTabs.tsx, src/components/NavLinks.tsx, src/components/PaymentPrint.tsx, src/components/ProjectFigures.tsx, src/components/RejectBox.tsx, src/components/RiseRows.tsx, src/components/SegTabs.tsx, src/components/Sign.tsx
기준: 배치는 그대로, 디자인 효과만 더한다. 옆으로 넘침 0, 인쇄물은 도장 말고 그대로. 색·크기·그림자는 globals.css 맨 위 이름만.

- [x] 화면 배치가 바뀌지 않는다 — 근거: 26화면을 1366·390px 로 찍어 상자와 표의 차례·자리가 그대로인 것을 확인.
- [x] 옆으로 넘치지 않는다 — 근거: 26화면 × 1366·1100·390px, 대표·관리팀·직원 계정에서 0.
- [x] 글자가 바탕에서 읽힌다 — 근거: 새 색 짝을 tests/colors-1229.test.ts 에서 셈. 화면에서 잰 것은 그라데이션 단추와 탭만 재지 못해 눈으로 확인.
- [x] 왼쪽 메뉴의 고른 칸이 볼록하지 않다 — 근거: 평평한 한 색, 옅은 그림자 한 겹(사용자 20:30·20:31).
- [x] 표 머리·제목 크기·합계 줄 색이 예전 그대로다 — 근거: 프로젝트 목록 1366px, 합계 두 줄의 바탕색과 칸 색.
- [x] 결재란 도장이 칸 가운데에 서고 칸을 꽉 채우지 않는다 — 근거: 페이먼트 네 단계 승인·일부 승인·반려 건의 화면, 네 단계 승인 건의 A4 인쇄 1쪽.
- [x] 인쇄물이 바뀌지 않는다 — 근거: 고치기 전 판과 나란히 뽑아 견줌(프로젝트·페이먼트·법인카드 목록, 견적서, 완료보고서, 대조표, 페이먼트). 처음엔 목록 오른쪽 칸이 잘려 본문을 자르던 규칙을 없앴고, 이름·번호·제목·합계의 굵기를 화면에만 걸어 예전과 같은 것을 다시 견줘 확인함.
- [x] 움직임이 일을 막지 않는다 — 근거: 승인 뒤 줄 올라옴, 탭 미끄러짐(화면을 새로 여는 목록 포함), 휴대폰 반려 창의 어두운 막을 실제로 눌러 확인. 「움직임 줄이기」를 켜면 0. 단추는 네 가장자리를 눌러도 모두 눌림(움직임 대신 그림자). 이동이 끝나지 않으면 회색 막대가 10초 뒤 걷힘. 반려 창을 연 채 윗줄을 승인해도 창이 단추에 붙어 있음.
- [x] 로그인 화면이 회사 로고와 어울린다 — 근거: 1366·390px. 바탕의 로고는 업로드한 로고를 그대로 쓰고 화면 읽기에서는 빠진다. 머리는 로고만(「인트라넷」 글자 없음), 로고 좌우 여백 같음(1366px 120·120, 390px 85.5·85.5).
- [x] 캘린더 칸·막대 모양은 이번에 바꾸지 않는다 — 근거: 배치를 고치는 PR 124 뒤에 넣기로 함.

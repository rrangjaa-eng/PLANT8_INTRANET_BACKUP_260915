# 프로젝트·견적·실행가·인쇄 불편 고치기(12-28) — 점검표
화면: src/app/(app)/projects/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/components/ReportPrint.tsx, src/components/RenumberNote.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/members/page.tsx, src/app/(app)/ledger/page.tsx, src/app/globals.css, src/components/Why.tsx, src/components/PrintedAt.tsx, src/components/PrintHead.tsx, src/components/PrintButton.tsx, src/components/LineOrder.tsx, src/components/PickSum.tsx, src/components/PartnerNames.tsx, src/components/HashRow.tsx, src/components/AskDialog.tsx, src/components/CopyProject.tsx, src/components/ClientPick.tsx, src/components/PoFields.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/PayCells.tsx, src/components/AccountDiff.tsx
기준: 사용자가 승인한 보고서 제안(12-28 22:15 KST)과 카드 답(12-28 22:20 KST). 새 색·글꼴 없음, 있던 띠(.flash.carry-note)·칩(.chip.info)·단추(.btn.mini)만 쓴다.

## 지금 화면에서 어긋난 것
- [x] 완료보고서 화면에 인쇄본의 클라이언트·수익률이 없고, 같은 칸을 화면은 「규모」·인쇄본은 「대상」, 목록은 「수익률」·인쇄본은 「이익률」이라 불렀다 — 근거: preview/page.tsx 와 ReportPrint.tsx 가 이름표를 따로 적었다(main 6d9aaa0).
- [x] 견적서 화면에 인쇄 단추가 없고, 안내문은 항목 수정을 다른 화면에서 하라고만 할 뿐 그 항목으로 가는 길이 없다 — 근거: quotation/page.tsx.
- [x] 공통 프로젝트가 목록에서 구분되지 않는다 — 근거: projects/page.tsx 행사명 칸은 「이월」만 표시.
- [x] 전환 때 번호가 바뀐 기록은 관리팀만 여는 가져오기 화면에만 있다 — 근거: settings/sync/page.tsx.

## 고친 것
- [x] 완료보고서의 머리 정보·합계 이름·수익률을 lib/reportInfo 한 곳에서 만들어 화면과 인쇄본이 함께 쓴다 — 근거: 1366·390px 화면과 PDF 확인, tests/print-doc.test.ts 「완료보고서 화면과 인쇄본의 정보」.
- [x] 견적서 머리에 「인쇄」, 고칠 수 있는 항목의 상태 칸에 「수정」. 인쇄에는 상태 칸이 빠져 단추가 찍히지 않는다 — 근거: 1366px 화면과 PDF 확인.
- [x] 행사명 옆 「공통」은 「이월」과 같은 자리·같은 칩 — 근거: projects/page.tsx.
- [x] 전환 때 번호가 바뀐 프로젝트를 목록 위 띠로 30일 보인다. 6건부터는 접어 목록을 밀어내지 않는다 — 근거: 시험 기록을 넣고 1366·390px 확인, tests/renumber.test.ts.
- [x] 프로젝트 「복사」가 작은 창에서 새 행사일을 먼저 묻는다 — 근거: 1366px에서 26225를 2027.03.02로 복사해 27001번이 되고 PO 번호가 빈 것 확인.
- [x] 등록 화면의 「새로 등록」으로 클라이언트를 등록하면 그 클라이언트가 골라지고 적던 행사명이 남는다. PO 번호를 적으면 「있음」, 「없음」을 고르면 번호가 빈다 — 근거: 1366px에서 눌러 확인, tests/action-checks.test.ts, tests/po.test.ts.
- [x] 실행가 표의 위·아래 단추, 복사, 고른 합계, 「안 올린 것만」, 미등록 업체 알림이 표 폭을 늘리지 않는다 — 근거: 1366·390px 화면에서 가로 넘침 없음(문서 폭 = 창 폭), 단추를 눌러 순서가 바뀌고 초점이 남는 것 확인.
- [x] 고른 합계는 표가 길어도 보인다 — 근거: 처음엔 표 맨 아래에만 있어 고르는 동안 보이지 않았다. PC는 단추 줄째 화면 아래에, 휴대폰은 아래 메뉴 바로 위에 붙임. 1366·390px 확인.
- [x] 원인이 딸린 표시는 눌러서 볼 수 있다 — 근거: 결재 대기·페이먼트 목록에서 눌러 확인, tests/why.test.ts.
- [x] 출력물 머리에 시각·이름이 들어가도 넘치지 않는다 — 근거: 완료보고서 PDF 확인.

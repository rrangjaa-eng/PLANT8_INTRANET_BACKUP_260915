# 프로젝트·견적·실행가·인쇄 불편 고치기(12-28) — 점검표
화면: src/app/(app)/projects/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/components/ReportPrint.tsx, src/components/RenumberNote.tsx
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

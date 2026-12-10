# 해·설정·역할이 바뀔 때 적용 차이 22건 수정(12-10) — 점검표
화면: src/app/(app)/cards/CardForm.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/inbox/page.tsx, src/app/(app)/layout.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/members/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/login/page.tsx, src/components/CarryNote.tsx, src/components/TaxRulesEditor.tsx, src/components/LeaderSave.tsx, src/components/WidthHint.tsx
기준: 전수 점검 보고서(12-10, Y/S/R/V 22건)와 사용자 선택 "22건 전부 수정".
사용자 선택(12-10 카드): 팀장 없는 팀은 승인요청·관리팀 건너뛰기 둘 다 막고 안내 · PC 메뉴에 「결재 대기」 추가 · 분류 이름은 최종 승인된 프로젝트만 옛 이름 · 법인카드 년도 칸 추가(처음엔 올해) · 년도 칸은 자료가 있는 해만.
새 색·글꼴·부품 없음(.chip, .btn, select, ConfirmButton 방식 그대로).

## 지금 화면에서 어긋난 것
- [x] 해가 바뀌면 PC에서 지난 해의 결재 대기 건이 처음 화면(올해 목록)에 안 보인다 — 근거: 2028-01-05로 맞춘 서버에서 /projects 0건.
- [x] 년도 칸이 설정 범위 밖의 해(프로젝트가 있는데도)를 보여 주지 않고, 자료 없는 해를 보여 준다 — 근거: settingsRules.yearList 예전 코드.
- [x] 이월 후보의 「올해에 둠」「내년으로 이월」이 지난 해를 볼 때도 같은 글자다 — 근거: carry/page.tsx 예전 코드.
- [x] 법인카드 목록에 년도 칸이 없다 — 근거: cards/page.tsx 예전 코드.
- [x] 팀장이 없는 팀의 프로젝트는 관리팀이 팀장 단계를 건너뛰어 승인하는데 페이먼트는 막힌다 — 근거: rules.projectActions 예전 코드.
- [x] 한 팀에 팀장을 둘 저장할 수 있고 먼저 등록된 사람만 팀장으로 쓰인다 — 근거: members.leaderIdForSubteam (neo_no 순 1명).
- [x] 세금 구분·팀·분류 이름을 바꿨을 때 이미 적힌 자료가 어떻게 되는지 화면에 없다 — 근거: settings/page.tsx 예전 문구.

## 고친 것
- [x] PC 왼쪽 메뉴 맨 위에 「결재 대기」. PC 폭에서도 카드 모양 그대로 읽힌다 — 근거: 1366px 캡처(관리팀·팀장), 2028-01-05 서버에서 팀장에게 2026년 건 3건 보임.
- [x] 년도 칸(프로젝트·페이먼트·대조표·이월 후보)이 프로젝트가 있는 해 + 올해·내년을 보여 준다 — 근거: 브라우저 시험(실제 날짜 「2020,2025,2026*,2027,2060」, 2028년 가정 「…2026,2028*,2029…」).
- [x] 법인카드 목록 「년도」 칸(전체·내역 있는 해·올해, 처음엔 올해). 기간을 넣으면 전체로 본다 — 근거: 브라우저 시험(1366·390px, 기간 검색 때 「전체*」).
- [x] 이월 후보 단추·칩·상태 칸이 「2026년에 둠」처럼 보는 해를 적고, 안내가 「2027년으로 이월」이다 — 근거: 1366px 캡처.
- [x] 팀장 없는 팀: 목록 팀장 칸에 「팀장 없음」(빨간 칩, 까닭은 title), 관리팀 승인 단추 없음, 관리팀 결재 대기에 「팀장이 없어 멈춘 프로젝트 N건」 — 근거: 브라우저 시험(로컬 DB에서 팀장을 뺀 뒤 칩 2개, 안내 2건).
- [x] 그 팀 직원이 승인요청하면 까닭과 할 일을 알려 주고 막는다 — 근거: 브라우저 시험(안내 문구 확인).
- [x] 직원현황에서 팀장을 바꾸면 먼저 있던 팀장을 알려 주는 확인 창이 뜨고, 저장 뒤 누가 「팀장아님」이 됐는지 알린다 — 근거: 브라우저 시험(확인 창 글·저장 안내·DB 값).
- [x] 설정 「팀 이름 바꾸기」: 고르기 + 새 이름 + 확인 창, 바꾼 건수를 알린다 — 근거: 브라우저 시험(직원 6명·프로젝트 179건·법인카드 769건).
- [x] 세금 구분 이름을 바꾸면 그 줄에 「예전 이름: …」이 보이고 도움말 두 줄이 붙는다 — 근거: 브라우저 시험(저장 뒤 표시, 식 바꾼 뒤 「실행가와 다름」 2건 그대로·적어 둔 값을 지우면 8건).
- [x] 설정 「목록 년도」 묶음에 지금 년도 칸에 나오는 해와 쓰이는 곳, 「화면」 묶음에 변경 기록 줄 수 — 근거: 1366px 캡처.
- [x] 로그인 뒤 첫 화면을 화면 폭으로 정한다(숨은 칸) — 근거: 브라우저 시험(390px → 1, 1366px → 0). 실제 로그인으로는 확인하지 못함(로컬에 비밀번호 없음).
- [x] 390px 에서 쪽 가로 넘침 0px(법인카드·이월 후보·결재 대기·프로젝트·직원현황). 설정 화면의 세금 표는 고치기 전부터 넓어 가로로 민다 — 근거: scrollWidth 측정.
- [x] 시험 187건 통과, 형 검사·빌드 성공 — 근거: npx vitest run, npx tsc --noEmit, next build.

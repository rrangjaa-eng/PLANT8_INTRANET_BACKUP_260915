# 여러 명이 함께 고칠 때 문제(12-28, 동시-12·13·14·16~20·22) — 점검표
화면: src/app/(app)/cards/CardForm.tsx, src/app/(app)/cards/master/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/layout.tsx, src/app/(app)/members/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/edit/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/reserve/[id]/page.tsx, src/app/(app)/reserve/bill/[id]/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/globals.css, src/components/ActionForm.tsx, src/components/FormKeeper.tsx, src/components/LineCells.tsx, src/components/Pop.tsx, src/components/SyncDropNote.tsx
기준: 10명 동시 이용 점검 보고서 https://claude.ai/artifact/RFGzdJYrui9LxWCWcDxC92 , 사용자 카드 결정(12-28): 내가 고친 칸만 채우기 / 계정 잠금(관리팀이 풀기) / 단추만 더하기 / 그 건 화면에 띠로 알리기.
있던 모양(.flash, .btn.mini, 위쪽 막대 단추, 경고 색)만 씀. 새 색·글꼴 없음.
확인: 로컬 앱(MySQL 8.0)에서 두 사람으로 나눠 로그인해 실제로 누름. 캡처 /mnt/project-files/new-intranet/concurrency-edit-1228/

## 지금 화면에서 어긋난 것
- [x] 다시 저장 때 화면의 모든 칸을 내 값으로 되돌려 남이 고친 칸이 옛 값으로 돌아감 — 근거: 점검 보고서 동시-12.
- [x] 버려진 예전 인트라넷 수정이 관리팀 설정 화면에만 보임 — 근거: 점검 보고서 동시-17.
- [x] 다른 건의 팝업을 열면 적던 창이 바뀜 — 근거: 점검 보고서 동시-18.

## 고친 것
- [x] 양식: 둘 다 고친 칸만 노랗게, 아래에 다른 사람 값과 「그 값으로」. 남만 고친 칸은 새 값, 나만 고친 칸은 내 값 — 근거: 업체 수정에서 두 사람이 전화를 다르게 고침, clash-form.png.
- [x] 실행가·페이먼트 등록 표: 겹친 칸 노란색(표 칸이 자기 바탕을 따로 정해 처음엔 희게 나와 고침), 알림에 다른 사람 값, 다시 누르면 저장 — 근거: 칸 바탕색 rgb(251,240,220) 실측, 다시 불러와 저장 값 확인.
- [x] 알림 닫기(×)는 안내 글 끝, 겹친 칸 목록은 그 아래 — 근거: clash-line.png.
- [x] 위쪽 「모든 기기에서 로그아웃」: PC 1366·1440px 한 줄, 휴대폰 320·360·390px 가로 밀림 없음·높이 44px, 띄어쓰기에서만 줄이 바뀜 — 근거: header-1366.png, 폭마다 실측. 누른 뒤 다른 창의 같은 계정도 로그인 화면으로 감.
- [x] 직원현황 「잠김」 표시와 「잠금 풀기」: 5번 틀림 → 맞는 비밀번호도 거절 → 관리팀이 풂 → 로그인됨 — 근거: login-locked.png, members-locked-row.png.
- [x] 예전 인트라넷 수정 띠: 있을 때만 보임, 칸은 화면 이름으로 — 근거: sync-drop.png.
- [x] 팝업: 다른 건은 다른 창, 같은 건은 다시 불러오지 않고 앞으로 — 근거: 완료보고서 두 건을 번갈아 열어 첫 창이 그대로인 것 확인.
- [x] 색으로만 알리지 않음(다른 사람 값을 글로 함께 보임) — 근거: 양식은 칸 아래 글, 표는 알림 목록과 title.

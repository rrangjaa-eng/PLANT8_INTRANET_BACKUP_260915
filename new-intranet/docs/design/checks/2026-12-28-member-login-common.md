# 직원·로그인·공통 화면 불편(12-28, 불편 29가지) — 점검표
화면: src/app/(app)/layout.tsx, src/app/globals.css, src/components/SiteNotes.tsx, src/components/SearchBox.tsx, src/components/BigToggle.tsx, src/components/TabBar.tsx, src/components/NavLinks.tsx, src/components/ScrollCue.tsx, src/components/ListTabs.tsx, src/app/(app)/search/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/members/page.tsx, src/app/login/page.tsx
기준: 합친 보고서 https://claude.ai/artifact/7bDJuKAYLu3WpPgc4bKVhq 의 「라」 갈래, 사용자 카드 결정(12-28) 「내 것만 보게 하기」.
있던 모양(.flash, .btn, 위쪽 막대, 왼쪽 메뉴)만 씀.
확인: 로컬 앱(MySQL 8.0, 9-15 백업)에서 직원·팀장·관리팀·대표로 봄.

## 고친 것
- [x] 위 띠(찾기 칸·크게 보기·자격): 1280·1366·1440px 한 줄, 가로 밀림 0 — 근거: 폭마다 실측과 화면.
- [x] 휴대폰 위 띠: 이름이 「신…」으로 잘려 「모든 기기에서 로그아웃」을 「전체」 메뉴로 옮김 — 근거: 360·390px 화면, 이름 전부 보임.
- [x] 「전체」 메뉴: 관리팀 항목 13개가 스크롤 없이 보임(높이 844px). 더 낮은 화면은 메뉴 안에서 내려감 — 근거: 390×844 화면.
- [x] 표 머리글: 프로젝트·페이먼트·결재 대기에서 내려도 창 위에 붙고 두 줄 머리글·칸 선이 그대로 — 근거: 1280·1366·1440px에서 내린 화면.
- [x] 크게 보기: 1280px에서 창 가로 밀림 0, 넘치는 표는 표 안에서만 옆으로 — 근거: 창 넘침 0, 표 안 넘침 163px 실측.
- [x] 시험 기간 안내·공지·자료 시각: 색만이 아니라 글로 알림, 새 창(팝업)과 인쇄에는 없음.
- [x] 내 정보: 직원은 보기만, 고치는 칸 없음 — 근거: tests/member-records.test.ts.

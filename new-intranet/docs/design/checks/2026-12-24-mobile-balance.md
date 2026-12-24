# 휴대폰 화면 균형(12-24) — 점검표
화면: src/app/globals.css, src/components/Pager.tsx, src/components/PayCells.tsx, src/components/ProjectFigures.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/cards/page.tsx
기준: 균형 점검 보고서(12-24) 균형-01·07·19(휴대폰)·21·27·28, 사용자 결정(12-24 카드): 카드로 안 바뀌는 표는 옆으로 밀어 보기로 통일, 카드 제목은 검정+누를 수 있으면 「›」, 쪽 번호 현재 쪽은 파란 칸 흰 숫자·5개 한 줄.
새 색·글꼴 없음(파랑은 위 띠 --top). 버튼 색은 「페이먼트 출력·화면 균형」 스레드 몫이라 건드리지 않고 휴대폰 크기만 맞춤.

## 지금 화면에서 어긋난 것
- [x] 손가락 크기 단추·입력 칸이 .m-page(목록·결재 화면)에만 걸려 설정·업체·회계 원장 등은 PC 작은 단추 그대로(균형-01) — 근거: iPhone 13 캡처 manage_settings·partners, globals.css 「.m-page .btn」 규칙.
- [x] 카드로 안 바뀌는 표는 좁은 칸에서 글자가 세로로 쪼개짐(균형-01) — 근거: partners·members 캡처.
- [x] 설정 화면 입력 칸 3개가 상자 밖으로 나가 쪽 폭 457px(균형-19) — 근거: 실측 scrollWidth 457, .form 둘째 칸 span 안 input 폭 318px.
- [x] 「등록 계좌와 다름」이 붙은 카드만 「원」이 빠짐 — 근거: td.m-money:has(.gap)::after 가 AccountDiff 의 .gap 까지 잡음(균형-07).
- [x] 지급희망일이 빈 카드는 등록자가 왼쪽으로 당겨짐 — 근거: td:empty 숨김(균형-07).
- [x] 쪽 번호 현재 쪽이 흰 칸 흰 글자, 10개가 두 줄 — 근거: .m-page .pager span 의 background #fff 가 span.cur 를 덮음(균형-21).
- [x] 법인카드 가게 이름이 역할마다 빨강/검정 — 근거: 수정 권한 있을 때만 링크(균형-27).
- [x] 합계 상자 3+2칸, 목록 카드 2칸씩(수익률 혼자), 결재 대기 또 다른 배치 — 근거: 세 곳이 칸을 따로 적음(균형-28).

## 고친 것
- [x] 크기 규칙을 .main 전체로, 표 안 단추는 36px — 근거: 캡처 a2(설정)·a3(업체), tests/mobile-balance.test.ts.
- [x] 카드 아닌 표는 칸 한 줄(옆으로 밀기), 긴 글 칸(.wrap)만 줄바꿈, 한국어 낱말 단위 줄바꿈 — 근거: 업체 표 캡처, 시험.
- [x] .form 휴대폰 한 칸 + 입력 칸 최대 폭 100% → 설정 쪽 폭 390 — 근거: 9개 화면 scrollWidth 390 실측.
- [x] 금액은 늘 .amt, 「원」은 .amt 뒤 한 곳 — 근거: 페이먼트 캡처 a5, 시험.
- [x] 이름표 칸은 비어도 「—」로 자리 지킴 — 근거: 페이먼트 캡처 a5 「지급희망일 —」.
- [x] Pager 휴대폰 5쪽 창(.mo/.far/.pc), 현재 쪽 파란 칸 — 근거: pager.js 실측 PC 7개 한 줄·휴대폰 「[1] 2 3 4 5 ›」 한 줄, 시험.
- [x] 카드 제목 글자색 검정, 링크면 「›」 — 근거: kelly·manage 법인카드 캡처.
- [x] ProjectFigureCells 한 부품, 휴대폰 셋·둘 배치 — 근거: 프로젝트 캡처 a1(합계 상자와 카드 같은 배치), 시험.
- [x] PC 화면은 칸·순서 그대로 — 근거: 표 칸 내용 같음(부품이 같은 td를 그림), PC 쪽 번호 실측 10개 묶음 그대로.

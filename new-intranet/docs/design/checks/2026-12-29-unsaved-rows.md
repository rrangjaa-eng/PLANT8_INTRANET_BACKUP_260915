# 실행가 표: 저장하지 않은 항목 표시와 저장 건수(12-29) — 점검표
화면: src/app/globals.css, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/RowToasts.tsx, src/components/unsavedRows.ts
기준: 배치는 그대로, 안내문구를 더하지 않는다. 색은 globals.css 이름만.

- [x] 고친 항목과 적은 새 항목만 표시되고 단추의 건수와 같다 — 근거: /projects/1/lines 에서 고침·되돌림·새 항목 추가·제외·줄 저장·일괄 저장을 차례로 눌러 선의 수와 건수가 늘 같음(PC·휴대폰).
- [x] 건수가 붙어도 옆 단추가 움직이지 않는다 — 근거: 0건·1건·3건·100건에서 「그룹페이먼트」 자리를 재어 같음(1440px·390px).
- [x] 두 사람이 다르게 고친 칸(노랑)과 뜻이 겹치지 않는다 — 근거: 파란 선(--accent)만 씀, tests/unsaved-rows.test.ts.
- [x] 휴대폰에서 표를 옆으로 밀어도 보인다 — 근거: 390px 에서 줄 밑 선을 그림으로 확인.
- [x] 옆으로 넘치지 않고 종이에는 찍히지 않는다 — 근거: 두 폭에서 넘침 0, 규칙이 @media screen 안에만 있음.

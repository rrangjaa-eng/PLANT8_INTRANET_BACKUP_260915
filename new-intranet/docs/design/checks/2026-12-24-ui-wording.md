# 화면 용어를 업무 용어로(12-24, 점검 높음·중간 22묶음) — 점검표
화면: src/app/(app)/cards/CardForm.tsx, src/app/(app)/cards/[num]/edit/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/sync/after-cutover/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/globals.css, src/components/AccountDiff.tsx, src/components/AmountFields.tsx, src/components/InvoiceRows.tsx, src/components/LineCells.tsx, src/components/ListLink.tsx, src/components/NewLineRows.tsx, src/components/Pager.tsx, src/components/PayCells.tsx, src/components/PaymentPrint.tsx, src/components/Pop.tsx, src/components/ProjectFigures.tsx, src/components/QuoteRows.tsx, src/components/ReportPrint.tsx
기준: 화면 용어 점검 보고서 https://claude.ai/artifact/6NanGePw1QYx1miC25JXhg , 사용자 지시 「업무 용어를 사용해야 할 거 아냐!!」, 카드 결정(12-24 23:17~18 KST: 높음·중간만 / 「관리팀」 통일 / 「견적 항목」), 사용자 지시 「이름 고쳐서 버튼이나 다른 요소에서 텍스트가 빠져나오거나 이상하게 되지 않게 주의해」.
글자만 바꿈. 새 색·글꼴·부품 없음. CSS는 글자 꺾임 두 곳만(휴대폰 경로 줄 단추, 양식 이름 칸).

## 지금 화면에서 어긋난 것
- [x] 같은 것을 여러 이름으로 부름(관리팀↔경영관리, 법카↔법인카드, 차익↔매출이익, 합계 이름 여러 벌, 작성자↔등록한 사람↔등록자, 년도↔연도) — 근거: 점검 보고서 T-01~09.
- [x] 지어낸 말·풀어 쓴 말(「견적 줄」 100곳+, 「구버전·이 시스템」, 「넣기·빼기」, 「끝남」, 「까닭」, 「줄 수」) — 근거: 점검 보고서 T-10~22.
- [x] 저장 실패 안내에 DB 칸 이름(quo_soo)이 그대로 나옴 — 근거: 점검 보고서 T-28, src/lib/action.ts.
- [x] 휴대폰 실행가·페이먼트 등록 화면의 「줄 추가」 단추가 경로 글자 옆에서 줄어들어 두 줄로 꺾임(바꾼 「항목 추가」도 같음) — 근거: 390px 캡처 /mnt/project-files/new-intranet/ui-wording-1224/phone-add-before.png.
- [x] 시스템 설정 「비밀번호 최소 글자 / 수」「목록 연도 칸 마지막 / 해」 이름이 96px 고정 칸에서 꺾임 — 근거: 1093~1440px 캡처 settings-label-before.png.

## 고친 것
- [x] 화면 글자를 용어집대로 바꿈. 쓸 말·쓰지 않을 말은 src/lib/glossary.ts 한 곳(리저브 표 포함), 사람이 읽는 표 docs/glossary.md — 근거: tests/glossary.test.ts 24개 통과(쓰지 않을 말이 src·scripts 화면 글자에 0곳).
- [x] 저장 실패 안내의 칸 이름은 auditLabels 화면 이름(anyFieldLabel) — 근거: tests/glossary.test.ts 「서버」, src/lib/action.ts.
- [x] 글자가 버튼·칸 밖으로 나오지 않음: 27화면 × 1093·1280·1366·1440·390px에서 「글자가 칸 밖」「단추가 칸 밖」「낱말 두 줄 꺾임」「단추 글자 여러 줄」「화면·표 가로 밀림」을 재어 고치기 전(main b5a086b)과 견줌 — 근거: PC 네 폭은 새로 생긴 것 0, 휴대폰은 옆으로 미는 표 폭이 10~20px 달라진 것뿐(사용자 결정대로 밀어 보는 표). 결과 overflow-before.json·overflow-after.json.
- [x] 휴대폰 경로 줄 단추는 줄어들지 않고 한 줄(.crumbbar > .btn flex: none) — 근거: phone-add-after.png, tests/mobile-balance.test.ts.
- [x] 양식 이름 칸은 그 양식의 가장 긴 이름 폭(minmax(96px, max-content)) — 근거: settings-label-after.png, 1093~1440px 꺾임 0, tests/balance-ui.test.ts.
- [x] 안내 문구를 새로 늘리지 않음(있던 문구의 낱말만 바꿈) — 근거: 변경 화면 검토.

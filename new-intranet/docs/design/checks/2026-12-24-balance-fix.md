# 미관 균형 37건 중 공통·PC 갈래(12-24, 균형-02~06·08~20·23~26) — 점검표
화면: src/app/globals.css, src/app/login/page.tsx, src/app/(app)/not-found.tsx, src/app/(app)/[...missing]/page.tsx, src/app/(app)/denied/page.tsx, src/app/(app)/cards/CardForm.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/inbox/page.tsx, src/app/(app)/inbox/parts.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/audit/page.tsx, src/components/InvoiceRows.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/PayCells.tsx, src/components/PayDateReason.tsx, src/components/PaymentButtons.tsx, src/components/QuoteRows.tsx, src/components/QuoteCols.tsx, src/components/Dash.tsx, src/components/DateInput.tsx, src/components/btnTone.ts
기준: 점검 보고서 https://claude.ai/artifact/5M7cUQ6k9owTawmMz1FDNX (균형-01~37), 사용자 결정 12-24 20:48 KST 「37건 전부」, 모양 카드 답(12-24 21:02~21:03 KST: 버튼 C안·보조 흰+테두리·로그인 가운데 상자), 사용자 지적 21:04~21:05 KST(바로가기 「실행가·페이먼트 등록」 눈에 띄게, 「완료보고서」 글자 넘침).
새 색은 사용자가 고른 승인 초록 #2e7d1f 하나(--approve). 버튼 8색 → 4가지(.btn·.primary·.approve·.danger).

## 지금 화면에서 어긋난 것
- [x] 버튼 색 8가지가 뜻 없이 섞임(04) — 근거: 보고서 근거 그림, globals.css .btn.ok/.teal/.navy/.line-danger.
- [x] 결재 칸 버튼이 줄바꿈·칸 밖으로 나감, 승인 칸 폭 제각각(02·14) — 근거: 1440px 캡처.
- [x] 바로가기 칸 버튼 크기·색 제각각, 「완료보고서」 글자가 버튼 밖으로, 자주 쓰는 버튼이 안 띔(13) — 근거: 사용자 캡처(12-24 21:05 KST).
- [x] 견적서 위아래 표 칸 폭이 다르고 오른쪽이 빔(15) — 근거: 사용자 지적 20:45 KST.
- [x] 날짜 칸이 브라우저마다 「mm/dd/yyyy」(09), 빈 값이 「.」「-」「」 제각각(25), 지울 줄이 없어도 삭제 칸이 자리 차지 — 근거: 보고서.
- [x] 로그인 화면이 왼쪽 위에 붙음(18), 설정 양식 폭이 100vw 계산(19), 권한 없는 화면이 목록으로 튕김(23) — 근거: 보고서 캡처.

## 고친 것
- [x] 버튼 4가지, 승인 색은 components/btnTone.ts 한 곳 — 근거: tests/balance-ui.test.ts 「버튼 색 네 가지」, 21화면 캡처(/tmp 검사, 결과 /mnt/project-files/new-intranet/balance-1224/fixed/).
- [x] 바로가기: 위 줄 견적·완료보고서·복사(글자 폭대로), 아래 줄 「실행가·페이먼트 등록」 파랑 전체 폭, 휴대폰도 같은 배치 — 근거: projects-shortcut-pc.png·projects-shortcut-phone.png.
- [x] 1280~1440px에서 프로젝트 표가 상자 안에 듦: 승인 칸 54px·바로가기 132px, 메뉴를 직접 고르지 않은 사람은 1440px 미만에서 왼쪽 메뉴가 자동으로 접힘(RailToggle RAIL_FOLD_BELOW, 창 크기를 바꿔도 따라감, 직접 고른 선택이 먼저) — 근거: 실측 1280·1366·1400·1440px 넘침 0px(전엔 1366px 76px), 검사 proj-1280·proj-1366. 1280px 미만(예: 1366 화면 125% 확대 = 1093px)에서는 승인 4칸 대신 「결재 차례」 한 칸(사용자 결정 12-24, 내 차례면 그 단추·막힌 까닭 표시, 4칸과 같은 내용을 씀, 지금 차례는 rules.projectStepNow 한 곳). 행사명 칸 기본 폭 규칙이 좁은 화면 규칙보다 뒤에 있어 좁은 값이 덮이던 순서 오류도 바로잡고 시험으로 막음 — 근거: 실측 대표·팀장·직원 1093·1200·1279px 넘침 0px, 글자 넘침 0, tests/balance-ui.test.ts.
- [x] 모든 화면 검사에 「글자가 버튼 밖」「버튼이 칸 밖」「표 가로 밀림」 추가, 21화면 통과 — 근거: shoot 결과(1093px 프로젝트 표만 남음).
- [x] 견적서 두 표 QuoteCols 한 곳, 입력 표 비고가 아래 비고+상태 폭 — 근거: tests/balance-ui.test.ts, quo 캡처 오른쪽 끝선 검사 통과.
- [x] 날짜 칸 DateInput 한 부품(「연도.월.일」), 빈 값 orDash 한 곳, 삭제 칸 delCol — 근거: tests/balance-ui.test.ts.
- [x] 인쇄: 목록의 바로가기·삭제 칸에 print-drop(출력 스레드 규칙으로 빠짐) — 근거: tests/balance-ui.test.ts 「삭제 칸」.
- [x] 권한 없는 화면 /denied, 없는 주소도 메뉴 틀 안에서 — 근거: tests/page-guard.test.ts 표에 더함, denied·missing 캡처.
- [x] 안내 문구 새로 늘리지 않음(권한 없음 안내 한 줄만) — 근거: 변경 화면 검토.
- [x] 결재 끝난 줄(대표 승인 줄)의 빨강 글자 링크 규칙이 버튼 모양 링크(견적·완료보고서)까지 칠하던 것: 규칙을 `a:not(.btn)`으로 좁히고 버튼마다 덮던 예외(`.lines-tbl tr.done .pay.primary`, `.crumbbar a.btn`) 삭제 — 근거: tests/balance-ui.test.ts 「결재 끝난 줄」, 실측 done 줄 견적·완료보고서 글자 rgb(31,45,58)(전엔 rgb(163,36,8)).

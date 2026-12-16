# 실사용 기능 점검(U-01~22) 22건 고침 — 점검표
화면: src/app/(app)/cards/[num]/edit/page.tsx, src/app/(app)/cards/master/page.tsx, src/app/(app)/cards/new/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/inbox/page.tsx, src/app/(app)/layout.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/members/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/edit/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/preview/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/projects/new/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/error.tsx, src/app/globals.css, src/app/layout.tsx, src/app/login/page.tsx, src/components/Confirm.tsx, src/components/DelButton.tsx, src/components/Flash.tsx, src/components/FormKeeper.tsx, src/components/InputGuard.tsx, src/components/LineCells.tsx, src/components/ListLink.tsx, src/components/NavLinks.tsx, src/components/NewLineRows.tsx, src/components/PaymentButtons.tsx, src/components/ScrollCue.tsx, src/components/TaxMoney.tsx
기준: 실사용 기능 점검 보고서(12-02~03, U-01~22). 사용자 결정(12-03): 22건 전부 고침 · U-02 지급 금액은 「실행가와 다름」 표시만(승인은 그대로) · U-08 줄은 적은 순서대로. 그룹페이먼트 창(PR 28)은 건드리지 않는다.
가정(PR에 적어 사용자에게 알림): 줄 금액 상한은 100억 미만 · 위쪽 띠 색을 한 단계 어둡게(글자 대비) · 세액 칸 이름을 하나로 · 지급요청·법인카드·승인이 없는 프로젝트를 지우면 견적 줄도 함께 지움 · 로그인 칸 이름을 한글로.

## 지금 화면에서 어긋난 것
- [x] 손해 프로젝트 수익률이 0%로 보였고, 지급 금액이 실행가와 달라도 표시가 없었고, 계산서 합계가 안 맞는 프로젝트를 건수로만 알렸다(U-01~03) — 근거: 점검 보고서 캡처.
- [x] 좁은 화면에서 표가 잘리는데 옆으로 밀 수 있다는 표시가 없었고, 휴대폰 입력칸 글자가 16px보다 작아 아이폰이 화면을 확대했다(U-04·05·12) — 근거: 390px 측정.
- [x] 삭제·복사 확인 창이 결과를 알려 주지 않았고, 같은 이름 업체·클라이언트가 그대로 등록됐다(U-06·07·17) — 근거: 로컬 시험.
- [x] 목록에서 들어갔다 돌아오면 검색 조건·쪽 번호가 풀렸고, 메뉴 그림이 같은 것이 여럿이었고, 승인된 칸과 누를 단추가 비슷해 보였다(U-09~11) — 근거: 1280px 캡처.
- [x] 결재 대기가 길 때 아래 묶음까지 한참 내려야 했고, 인쇄하면 단추·검색 칸이 같이 찍히고 표 오른쪽이 잘렸다(U-13·14) — 근거: 인쇄 미리보기 측정.
- [x] 금액·전화·카드번호·팀장 역할에 맞지 않는 값이 저장됐고, 안내 문구가 다음 동작 뒤에도 남았고, 저장 중 연결이 끊기면 적던 내용이 사라졌다(U-15·16·18) — 근거: 로컬 시험.
- [x] 본문 바로가기·칸 이름표가 없는 곳이 있었고, 위쪽 띠 글자 대비가 낮았고, 조사(은/는)가 틀린 문구와 뜻이 흐린 이름이 있었다(U-19~22) — 근거: 접근성 측정, 문구 전수 확인.

## 고친 것
- [x] 수익률은 손해면 음수·빨강, 견적 0이면 「—」. 정렬도 같은 값 기준 — 근거: 프로젝트 목록·줄 화면·결재 대기 확인, tests/rules.test.ts.
- [x] 지급 금액이 실행가(세금 포함)와 다르면 목록·요청서·결재 카드에 「실행가와 다름 +차액」을 금액 아래 작게. 승인 동작은 그대로 — 근거: 캡처(u02_inbox_admin.png, print_payments.png), 요청서 띠 문구 확인.
- [x] 계산서 합계가 안 맞는 프로젝트는 접힌 목록으로 이름·금액까지 — 근거: 「…1건 보기」 펼침 확인.
- [x] 넘치는 표 위에 「표를 옆으로 밀면 나머지 칸이 보입니다 →」 한 줄(밀면 사라짐, 카드로 바뀌는 표에는 안 뜸). 휴대폰 입력칸 16px — 근거: 4역할×2폭 70화면 측정(쪽 넘침 0, 11px 미만 글자 0, 16px 미만 입력칸 0).
- [x] 직원 삭제 창에 남은 일 건수와 「차단」 권유, 프로젝트 삭제·복사 창에 함께 지워지는·복사되는 것을 적음. 같은 이름 업체·클라이언트는 막고 이유를 알림 — 근거: 로컬 시험 문구 확인.
- [x] 목록으로 돌아가는 고리가 마지막 검색 조건·쪽을 기억 — 근거: /projects?gyear=2025&page=3 으로 돌아옴.
- [x] 메뉴 그림을 서로 다르게, 승인된 칸은 초록 굵은 「승인」 글자(단추 모양 아님). 앞에 붙였던 ✓ 는 사용자 지적(12-03 "오히려 거슬린다")으로 뺌. 페이먼트 목록 팀장 칸의 승인한 팀장 이름도 사용자 지시(12-03)로 뺌(지급요청서에는 그대로) — 근거: 1280px 캡처.
- [x] 결재 대기 맨 위에 묶음으로 건너뛰는 단추, 묶음마다 처음 20건만 펼치고 나머지는 접음 — 근거: 캡처(wk_wk_admin_inbox.png).
- [x] 지급예정일을 아직 저장하지 않았으면 「저장 전」 표시 — 근거: 목록·결재 카드 캡처.
- [x] 인쇄하면 단추·검색 칸·쪽 번호·아래 메뉴가 빠지고 표가 종이 폭 안에 들어감(목록은 가로, 보고서는 세로). 저장 전 요청서에는 인쇄 단추 없음 — 근거: 인쇄 모드 10화면에서 종이 폭 밖 요소 0·잘린 칸 0, 캡처(print_*.png).
- [x] 금액 상한·전화·카드번호 4자리·팀장 역할 검사. 안내 문구는 다음 입력·저장 뒤 사라짐. 저장 중 끊기면 오류 화면의 「다시 시도」 뒤 적던 내용이 다시 채워짐 — 근거: 로컬 시험(4,321 되살아남).
- [x] 본문 바로가기, 칸 이름표 연결, 줄마다 단추 이름(읽어 주는 이름), Esc로 반려 창 닫기, 위쪽 띠 색 한 단계 어둡게 — 근거: 첫 Tab이 「본문 바로가기」, Esc 시험 통과, 색 rgb(48,121,168).
- [x] 조사 자동 고르기(은/는·이/가·을/를), 로그인·필터·세액 칸 이름 손봄, 화면마다 창 제목 — 근거: 문구 시험, 70화면 제목 확인.
- [x] 새 글꼴 없음. 새 색은 위쪽 띠 한 곳과 있던 빨강(손해·차액)뿐 — 근거: globals.css 12-03 묶음.
- [x] 1280·1920·390px 쪽 가로 넘침 0, 아이폰 엔진(WebKit) 7화면 넘침 0, 콘솔 오류 0건, 시험 156건 통과, 형 검사·빌드 성공.

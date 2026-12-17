# 땜빵 근원 수정 D 묶음(12-17) — 점검표
화면: src/app/(app)/layout.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/cards/CardForm.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/inbox/parts.tsx, src/components/CategoryPicker.tsx, src/components/InvoiceRows.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/PayDateReason.tsx, src/components/PaymentButtons.tsx, src/app/(app)/cards/master/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/ledger/page.tsx, src/app/(app)/members/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/projects/[id]/quotation/page.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/globals.css, src/app/layout.tsx, src/app/login/page.tsx, src/components/ActionForm.tsx, src/components/Flash.tsx, src/components/FlashUrl.tsx, src/components/FormKeeper.tsx, src/components/InputGuard.tsx, src/components/RejectBox.tsx, src/components/ScrollCue.tsx
기준: 땜빵 코드 전수조사 보고서(12-17) D 묶음. 화면 모양은 바꾸지 않고, 화면마다 따로 적힌 규칙(날짜 범위·행사일 나누기·삭제 가능 조건·짧은 이름)을 공통 코드 한 곳으로 모은다. 새 칸은 설정의 「짧은 이름」 하나(G3-05 카드 추천안). 결재 대기는 PC·휴대폰 두 벌 마크업을 한 벌 표로 합친다(G1-13 카드 답: 휴대폰은 카드처럼). 저장 중 표시·스크롤 안내·반려 창 위치는 시간 재기(타이머)·여백 덧대기 대신 실제 상태를 보고 정한다(G7-01·03·05).

## 지금 화면에서 어긋난 것
- [x] 왼쪽 메뉴를 좁혔을 때 로고 칸의 짧은 이름이 화면 이름이 "PLANT8"일 때만 P8, 그 밖엔 앞 두 글자로 코드에 박혀 있었다 — 근거: layout.tsx 의 `siteName === "PLANT8" ? "P8" : siteName.slice(0, 2)`.
- [x] 날짜 칸의 고를 수 있는 범위(1990-01-01~2100-12-31)가 화면 10곳에 글자로 따로 적혀 있었고, 설정의 년도 칸은 2000~2100 으로 서로 달랐다 — 근거: grep `min="1990-01-01"`, settings/page.tsx `min={2000}`.
- [x] 프로젝트 목록·결재 대기의 행사일 두 줄 나누기가 화면마다 정규식으로 따로 있었다 — 근거: projects/page.tsx 의 `split(/(?<=\d)-(?=\d{4}\.)/)`, inbox/parts.tsx dateLines.
- [x] 프로젝트 목록의 삭제 단추 조건이 서버 삭제 조건과 따로 적혀 있었다(원장 값 조건을 화면에서 한 번 더) — 근거: projects/page.tsx `canDeleteProject(me, p) && !(ledger_n > 0 && !isAdminTeam(me))`.
- [x] 결재 대기 화면이 PC용 표와 휴대폰용 카드 두 벌을 같이 그리고 CSS로 하나를 숨겼다. 반려 창도 두 벌이라 숨은 쪽에 적은 사유를 옮겨 담는 코드(data-twin)가 따로 있었다 — 근거: inbox/parts.tsx 의 .inbox-pc/.inbox-m, InputGuard 의 data-twin 복사.
- [x] 저장 중 표시(data-busy)를 10초 뒤 타이머로 지웠다. 서버가 10초보다 늦으면 두 번 눌리고, 빨리 끝나도 10초 동안 막힘 — 근거: FormKeeper 의 setTimeout(…, 10000).
- [x] 저장 뒤 주소의 안내(msg·error)를 80ms·600ms 타이머 두 번으로 지웠다(늦게 오면 다시 남음) — 근거: FormKeeper 의 setTimeout 두 개.
- [x] 표 오른쪽 스크롤 안내를 화면 이동 뒤 50ms·600ms 타이머로 다시 쟀다(늦게 그려진 표·창 크기 바뀜은 놓침) — 근거: ScrollCue 의 setTimeout 두 개.
- [x] 반려 사유 창이 표 안에서 잘리지 않게 표 아래에 230px 빈 여백을 덧댔다(마지막 줄 아래가 늘 비어 보임) — 근거: globals.css `.tbl-wrap:has(td.step details.reject[open]) { padding-bottom: 230px }`.
- [x] globals.css 에 같은 칸의 규칙이 두 번씩 적혀 뒤의 것이 앞의 것을 덮는 곳이 여럿(.form·.form .label·.pager span.cur·.lines-tbl td·.lines-tbl .pay·td.wrap.name·td.l·회계 원장 출력 표), 휴대폰용 .form 규칙은 뒤 규칙에 늘 덮여 한 번도 쓰이지 않았다 — 근거: 규칙 위치 비교.

## 고친 것
- [x] 설정 「화면」 묶음에 「짧은 이름」 칸(4자까지, 꼭 적음, 처음 값 P8)을 화면 이름 바로 아래에 더함. 칸 모양은 같은 묶음의 다른 칸과 같은 부품(w110 입력+옅은 설명) — 근거: 관리팀 계정 1366px 캡처에서 칸과 설명이 한 줄, 기존 칸과 줄 맞음. 새 색·글꼴·부품 없음.
- [x] 짧은 이름을 PL 로 저장하면 좁힌 메뉴 로고가 새로 고치지 않아도 바로 PL, 다시 P8 로 되돌림. 빈칸은 저장 단추를 눌러도 브라우저가 막음 — 근거: 로컬 next dev 에서 Playwright 로 저장·확인(app_setting siteShort=P8 으로 되돌림 확인).
- [x] 날짜 범위는 dates.ts 의 DATE_RANGE·YEAR_MIN·YEAR_MAX 한 곳. 화면 모양은 같음 — 근거: grep 으로 남은 글자 범위 0, tsc 통과.
- [x] 행사일 두 줄은 dates.ts projectDateLines 하나를 목록·결재 대기가 같이 씀 — 근거: /projects 1366px 에서 행사일 칸 오류 없음, 단위 시험으로 기간("2025.07.31-2025.10.10" → 두 줄)·하루 날짜(한 줄) 확인.
- [x] 삭제 단추는 서버와 같은 projectDeleteBlock 이 정함(화면에 보이는 단추 = 서버가 허락하는 삭제) — 근거: 관리팀·대표·팀장 계정 /projects 에서 단추 수가 계정별로 나옴(10·10·1), 단위 시험.
- [x] 가로 넘침·콘솔 오류 — 근거: /settings·/projects·/settings/categories 관리팀 1366px 넘침 0, 콘솔 오류 0.
- [x] 결재 대기는 한 벌 표. PC는 표, 760px 이하에선 같은 표가 카드처럼 보임(기존 휴대폰 카드 모양 규칙 .m-cards 재사용, 새 색·부품 없음). 「더 보기」 단추는 한 벌이 되며 필요 없어져 뺌 — 근거: 관리팀·대표·팀장 2명 계정으로 1366·1024·390px 에서 줄 수 = 건수(예: 관리팀 페이먼트 43·프로젝트 26), 가로 넘침 0, 같은 id 0, 콘솔 오류 0, 캡처 inbox-32-1366.png·inbox-32-390.png.
- [x] 결재 대기 390px 에서 지급예정일 저장·반려 창 열기/Esc 닫기가 됨 — 근거: 관리팀 계정으로 2026.12.24 저장 → 안내 「지급예정일을 저장했습니다」, DB 줄 생김(시험 뒤 지움).
- [x] 저장 중 표시는 ActionForm(서버 저장 양식 53곳 공통)이 실제 저장이 끝날 때 지움. 타이머 없음 — 근거: 두 번 눌러도 요청 1번, 끝나면 단추 다시 눌림, 서버 오류 때 적은 값 그대로+안내.
- [x] 주소 안내 지우기는 안내가 화면에 뜬 뒤 FlashUrl 이 한 번(라우터와 맞춰) — 근거: 저장 뒤 1.5초·4초에 주소에 msg 없음, 다시 저장도 됨.
- [x] 스크롤 안내는 표 크기를 지켜보다(ResizeObserver) 바뀔 때마다 다시 잼 — 근거: /settings 390px 안내 보임, /projects·/ledger 카드 화면엔 안 보임, 1366↔390 창 크기 바꿈·화면 이동 뒤에도 맞음, 콘솔 오류 0.
- [x] 반려 사유 창은 RejectBox 가 단추 바로 아래(자리가 없으면 위)에 띄움, 표 아래 덧댄 여백 없앰. 휴대폰은 전처럼 아래에서 올라오는 창 — 근거: /payments 1366px 마지막 줄에서 창이 위로 뒤집혀 전부 보임(간격 2px), 스크롤 따라옴, Esc 닫힘, 표 아래 여백 0. 390px 화면 아래 전체 폭. 캡처 reject-pc.png.
- [x] CSS 겹친 규칙을 하나로 합치고 안 쓰이던 규칙(.btn.approve, 덮여서 안 쓰이던 휴대폰 .form)을 지움. 화면 모양은 그대로 — 근거: 화면 12곳 × 1366·390px 의 모든 요소 계산된 모양(17가지 속성)을 고치기 전·뒤로 비교해 차이 0.
- [x] 「떠날까요?」 보호: 저장 오류로 돌아온 화면에서 적던 내용이 그대로인데 다른 메뉴로 가도 묻지 않던 것(누르는 순간 표시를 지웠음)을, 저장이 오류 없이 끝났을 때 지우도록 고침 — 근거: 관리팀 /settings 에서 오류 뒤 떠나기 → 물음 1번, 저장 성공 뒤 떠나기 → 안 물음, 적고 저장 안 함 → 물음 1번, 콘솔 오류 0.

# 땜빵 근원 수정 D 묶음(12-17) — 점검표
화면: src/app/(app)/layout.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/projects/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/cards/CardForm.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/inbox/parts.tsx, src/components/CategoryPicker.tsx, src/components/InvoiceRows.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/PayDateReason.tsx, src/components/PaymentButtons.tsx
기준: 땜빵 코드 전수조사 보고서(12-17) D 묶음. 화면 모양은 바꾸지 않고, 화면마다 따로 적힌 규칙(날짜 범위·행사일 나누기·삭제 가능 조건·짧은 이름)을 공통 코드 한 곳으로 모은다. 새 칸은 설정의 「짧은 이름」 하나(G3-05 카드 추천안).

## 지금 화면에서 어긋난 것
- [x] 왼쪽 메뉴를 좁혔을 때 로고 칸의 짧은 이름이 화면 이름이 "PLANT8"일 때만 P8, 그 밖엔 앞 두 글자로 코드에 박혀 있었다 — 근거: layout.tsx 의 `siteName === "PLANT8" ? "P8" : siteName.slice(0, 2)`.
- [x] 날짜 칸의 고를 수 있는 범위(1990-01-01~2100-12-31)가 화면 10곳에 글자로 따로 적혀 있었고, 설정의 년도 칸은 2000~2100 으로 서로 달랐다 — 근거: grep `min="1990-01-01"`, settings/page.tsx `min={2000}`.
- [x] 프로젝트 목록·결재 대기의 행사일 두 줄 나누기가 화면마다 정규식으로 따로 있었다 — 근거: projects/page.tsx 의 `split(/(?<=\d)-(?=\d{4}\.)/)`, inbox/parts.tsx dateLines.
- [x] 프로젝트 목록의 삭제 단추 조건이 서버 삭제 조건과 따로 적혀 있었다(원장 값 조건을 화면에서 한 번 더) — 근거: projects/page.tsx `canDeleteProject(me, p) && !(ledger_n > 0 && !isAdminTeam(me))`.

## 고친 것
- [x] 설정 「화면」 묶음에 「짧은 이름」 칸(4자까지, 꼭 적음, 처음 값 P8)을 화면 이름 바로 아래에 더함. 칸 모양은 같은 묶음의 다른 칸과 같은 부품(w110 입력+옅은 설명) — 근거: 관리팀 계정 1366px 캡처에서 칸과 설명이 한 줄, 기존 칸과 줄 맞음. 새 색·글꼴·부품 없음.
- [x] 짧은 이름을 PL 로 저장하면 좁힌 메뉴 로고가 새로 고치지 않아도 바로 PL, 다시 P8 로 되돌림. 빈칸은 저장 단추를 눌러도 브라우저가 막음 — 근거: 로컬 next dev 에서 Playwright 로 저장·확인(app_setting siteShort=P8 으로 되돌림 확인).
- [x] 날짜 범위는 dates.ts 의 DATE_RANGE·YEAR_MIN·YEAR_MAX 한 곳. 화면 모양은 같음 — 근거: grep 으로 남은 글자 범위 0, tsc 통과.
- [x] 행사일 두 줄은 dates.ts projectDateLines 하나를 목록·결재 대기가 같이 씀 — 근거: /projects 1366px 에서 행사일 칸 오류 없음, 단위 시험으로 기간("2025.07.31-2025.10.10" → 두 줄)·하루 날짜(한 줄) 확인.
- [x] 삭제 단추는 서버와 같은 projectDeleteBlock 이 정함(화면에 보이는 단추 = 서버가 허락하는 삭제) — 근거: 관리팀·대표·팀장 계정 /projects 에서 단추 수가 계정별로 나옴(10·10·1), 단위 시험.
- [x] 가로 넘침·콘솔 오류 — 근거: /settings·/projects·/settings/categories 관리팀 1366px 넘침 0, 콘솔 오류 0.

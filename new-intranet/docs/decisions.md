# 결정·점검 기록

코드 주석에 흩어져 있던 「사용자 결정 날짜」와 점검·검토 번호를 여기로 옮겼다. 주석에는 이제 「왜」만 남아 있다.
시험 이름(`it("…")`·`describe("…")`)에 들어 있는 번호는 그대로 두었다. 이 표로 찾아볼 수 있다.

출처 줄임말:

- **결정**: 사용자 결정. **요청**: 사용자 요청. **보고**: 사용자가 알려 준 문제.
- **U-xx**: 2026-12-02 실사용 점검(U-01~22). 주석 일부에는 12-03으로 적혀 있었다.
- **S·Y·R·V-xx**: 2026-12-10 해·설정 점검.
- **A·B·C·D·E-xx, ⑨**: 2026-12-16 AI 슬롭 점검.
- **검토 12-16**: 2026-12-16 코덱스 검토 반영.
- **G1~G7-xx**: 2026-12-17 증상만 덮은 코드 전수조사(땜빵 점검).
- 2026-11-26에 있었던 권한 전수조사와 검색 전수조사는 시험 머리 주석에만 이름이 남아 있었다. 번호는 없었다.

경로는 `new-intranet/` 기준이다. `(app)/`는 `src/app/(app)/`를 줄인 것이다.

| 날짜 | 출처 | 결정·내용 | 관련 파일 |
|---|---|---|---|
| 2026-11-13 | 사건 | 업로드 주소 첫 시도 실패: `--region`이 없으면 업로드 전용 계정이 버킷 위치를 조회하려다 권한이 없어 실패한다 | deploy/prepare-ec2-upload.sh |
| 2026-11-25 | 결정 | 삭제는 옛 인트라넷처럼 작은 휴지통 표시만 둔다. 누르면 확인을 받는다 | src/components/DelButton.tsx, src/app/globals.css |
| 2026-11-25 | 결정 | 완료보고서·지급요청서는 작은 팝업 창으로 연다. 팝업에는 메뉴 없이 문서만 보인다 | src/components/Pop.tsx, src/app/globals.css |
| 2026-11-25 | 결정 | 지급희망일을 적으면 사유를 고른다 | src/components/PayDateReason.tsx, (app)/payments/actions.ts, src/lib/repo/paymentNotes.ts |
| 2026-11-25 | 결정 | 입력 화면 보호: 엔터는 다음 칸으로 가고, 저장하지 않고 떠나면 묻는다 | src/components/InputGuard.tsx |
| 2026-11-25 | 결정 | 은행·계좌번호·예금주는 따로 받는다. 셋이 다 있어야 그 업체로 지급요청을 만들 수 있다 | src/components/PayeeFields.tsx, (app)/partners/actions.ts, (app)/payments/request/page.tsx, src/lib/repo/accounts.ts, src/lib/bankAccount.ts |
| 2026-11-25 | 결정 | 좁은 화면(1366·1280 화면을 125%로 확대한 폭)에서도 표가 가로로 움직이지 않게 한다 | src/app/globals.css |
| 2026-11-25 | 결정 | 글꼴은 「보기 편한 걸로」: Pretendard를 앱에 함께 담는다 | src/app/globals.css |
| 2026-11-25 | 요청 | 지급요청서 인쇄본은 「인쇄 화면을 균형감 있게」: A4 한 장짜리 문서로 따로 짠다 | src/components/PaymentPrint.tsx, src/app/globals.css |
| 2026-11-25 | 결정 | 프로젝트 번호는 시스템만 정한다. 한 번 정하면 바꿀 수 없고, 지운 번호는 다시 쓰지 않는다 | (app)/projects/actions.ts, src/lib/projectCode.ts |
| 2026-11-25 | 결정 | 경영관리는 남이 등록한 법카사용 줄도 관리팀 승인 전까지 지울 수 있다 | (app)/projects/[id]/lines/page.tsx, src/lib/rules.ts |
| 2026-11-25 | 결정 | 내 정보 수정은 관리팀만 한다. 다른 직원의 이름·비밀번호는 직원현황에서 고친다 | (app)/profile/actions.ts, (app)/profile/page.tsx, (app)/layout.tsx |
| 2026-11-25 | 결정 | 반려 사유는 시스템 설정에 등록한 목록에서 고른다. 「기타(직접 입력)」일 때만 직접 쓴다 | (app)/payments/actions.ts, src/lib/reasons.ts |
| 2026-11-25 | 결정 | 열람 범위: 본인이 올린 것, 팀장은 자기 팀원 것, 내 결재를 기다리는 것. 법인카드는 경영관리가 전체를 본다 | src/lib/repo/payments.ts, src/lib/repo/cards.ts, tests/payment-scope.test.ts |
| 2026-11-25 | 결정 | 「야근식대(일반관리비)」를 「일반관리비」로 부른다 | src/lib/repo/cards.ts |
| 2026-11-25 | 결정 | 날짜·시간은 모두 대한민국 시간으로, `2026.11.25 19:40`처럼 적는다 | src/lib/dates.ts |
| 2026-11-25 | 결정 | 목록 표의 머리글로 정렬한다 | src/lib/sort.ts, src/app/globals.css |
| 2026-11-25 | 결정 | 세금 구분별 계산식은 시스템 설정에서 직접 적는다. 사업소득·기타소득 식은 사용자가 쓰던 계산을 그대로 따른다 | src/lib/taxFormula.ts |
| 2026-11-25 | 요청 | 세금 구분에 「기타소득」이 없으면 더한다 | src/lib/settingsRules.ts |
| 2026-11-25 | 결정 | 전환 때 이 시스템에서 고친 업체 계좌를 가져간다 | scripts/sync-job.ts, tests/cutover-account.test.ts |
| 2026-11-25 | 작업 | 오류 수정과 가시성 개선에 딸린 모양(CSS 구역 제목) | src/app/globals.css |
| 2026-11-26 | 결정 | 프로젝트를 고를 때 글자로 찾을 수 있다 | src/components/ProjectPick.tsx |
| 2026-11-26 | 결정 | 프로젝트 이월·지급예정일·회계 원장 대조표를 만든다. 새 색은 쓰지 않는다 | src/lib/carryRules.ts, src/lib/repo/carry.ts, src/lib/repo/ledger.ts, sql/007_carry_ledger_due.sql, src/app/globals.css, tests/carry.test.ts |
| 2026-11-26 | 결정 | 휴대폰 화면은 결재·조회가 중심이다. 결재 대기가 휴대폰의 첫 화면이다 | src/app/globals.css, (app)/inbox/page.tsx |
| 2026-11-26 | 결정 | 행사일 기간이나 P.NO로 찾으면 년도 칸과 상관없이 모든 해에서 찾는다 | (app)/projects/page.tsx, (app)/payments/page.tsx |
| 2026-11-26 | 결정 | 목록 맨 앞 칸은 순번 대신 프로젝트 번호다. 옛 3자리 번호도 알아본다 | (app)/projects/page.tsx |
| 2026-11-26 | 결정 | 직원현황은 관리팀 계정만 쓴다. 대표 계정도 못 쓴다: 대표 계정이 팀·비밀번호를 바꿔 관리팀 전용 화면에 들어갈 수 있었다 | (app)/members/actions.ts, (app)/members/page.tsx, (app)/layout.tsx |
| 2026-11-26 | 결정 | 이월 후보는 관리팀만, 회계 원장 대조표는 관리팀·대표만 본다 | (app)/layout.tsx |
| 2026-11-26 | 결정 | 전환 방식은 하나로 정한다. 남길 것, 비울 것, 바꿀 것이 정해져 있고 고르는 칸은 없다 | src/lib/cutover.ts |
| 2026-11-26 | 요청 | 지급예정일은 승인요청이 올라온 뒤부터 관리팀이 따로 저장할 수 있다. 승인한 뒤에도 고친다 | src/lib/repo/paymentDue.ts, src/lib/repo/payments.ts, (app)/payments/actions.ts, scripts/syncMerge.ts, tests/sync-merge.test.ts, tests/carry.test.ts |
| 2026-11-26 | 결정 | 이월된 프로젝트와 그 페이먼트는 이월된 해의 목록·합계에 나온다 | src/lib/repo/projects.ts, src/lib/repo/payments.ts, tests/carry.test.ts |
| 2026-11-26 | 결정 | 「내 결재를 기다리는 것」은 지금 내가 팀장 결재를 할 수 있는 건만이다 | src/lib/repo/payments.ts, tests/payment-scope.test.ts |
| 2026-11-26 | 결정 | 검색 칸(국·팀·등록자·사용한 팀)의 목록에는 그 사람이 볼 수 있는 자료에 실제로 있는 값만 넣는다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts |
| 2026-11-26 | 결정 | 검색 범위를 넓힌다: PO번호는 일부만 적어도 찾고, 법카는 업체·사용 내용으로 찾고, 업체는 예금주로도 찾는다 | src/lib/repo/projects.ts, src/lib/repo/cards.ts, src/lib/repo/masters.ts |
| 2026-11-26 | 결정 | 행사일이 없는 프로젝트는 번호 앞 두 자리를 해로 본다 | src/lib/repo/extraTables.ts |
| 2026-11-26 | 결정 | 찾을 때 띄어쓰기를 무시한다 | src/lib/sort.ts |
| 2026-11-26 | 권한 전수조사 | 화면마다 스스로 로그인을 확인한다. 업체·클라이언트 등록 화면에서 계좌번호가 실제로 나갔다 | tests/page-guard.test.ts |
| 2026-11-26 | 검색 전수조사 | 검색·필터 조건을 고쳤다 | tests/search.test.ts |
| 2026-11-27 | 결정 | 검색·정렬·초기화는 뒤로가기 기록에 남기지 않는다 | src/components/InputGuard.tsx |
| 2026-11-27 | 결정 | 줄의 「수정」은 그 줄만 바로 저장한다. 단추 이름은 옛 화면 그대로다 | src/components/LineCells.tsx, src/app/globals.css |
| 2026-11-27 | 요청 | 페이먼트 표 안에서 「줄 추가」로 새 줄을 적는다. 아래에 따로 둔 등록 칸은 쓰지 않는다 | src/components/NewLineRows.tsx, (app)/projects/lineActions.ts, src/app/globals.css |
| 2026-11-27 | 결정 | 건수·합계는 PC에서 검색 조건 줄 끝에 둔다 | (app)/projects/page.tsx, (app)/payments/page.tsx, (app)/cards/page.tsx, src/app/globals.css |
| 2026-11-27 | 결정 | 모든 목록 표는 「옅은 격자」로 그린다. 줄 높이는 그대로 둔다 | src/app/globals.css |
| 2026-11-27 | 결정 | 한 해의 매출을 두 기준으로 더한다 | src/lib/carryRules.ts |
| 2026-11-27 | 보고 | 반려된 뒤 실행가를 고쳐 다시 올려도 옛 금액으로 올라갔다. 줄이 바뀌면 다시 계산하게 고쳤다 | src/lib/payAmount.ts, tests/db-flow.test.ts, tests/pay-amount.test.ts |
| 2026-12-02 | U-01·02·03 | 손해 난 수익률, 실행가와 다른 지급 금액, 합계가 어긋난 계산서를 눈에 띄게 한다 | src/app/globals.css |
| 2026-12-02 | U-04 | 휴대폰 폭에서는 입력칸을 16px로 한다(아이폰이 화면을 확대하지 않게) | src/app/globals.css |
| 2026-12-02 | U-05 | 옆으로 넘치는 표에 「옆으로 밀면 더 보입니다」를 붙인다 | src/components/ScrollCue.tsx, src/app/globals.css |
| 2026-12-02 | U-06 | 직원을 지울 때 확인 글에 끝나지 않은 일의 건수를 보인다 | (app)/members/page.tsx, src/lib/repo/members.ts |
| 2026-12-02 | U-07 | 같은 이름의 업체·클라이언트를 두 번 등록하지 못하게 막는다 | (app)/partners/actions.ts, src/lib/repo/masters.ts |
| 2026-12-02 | U-09 | 「목록」 단추는 보던 목록의 년도·검색·쪽으로 돌아간다 | src/components/ListLink.tsx |
| 2026-12-02 | U-11 | 접힌 메뉴에서도 메뉴마다 그림을 다르게 둔다 | src/components/NavLinks.tsx |
| 2026-12-02 | U-12 | 저장하기 전의 지급예정일을 저장된 날짜와 구분한다 | (app)/payments/page.tsx, src/app/globals.css |
| 2026-12-02 | U-13 | 결재 대기 맨 위에 종류별 바로가기를 둔다 | (app)/inbox/page.tsx, src/app/globals.css |
| 2026-12-02 | U-14 | 인쇄: 저장 전에는 인쇄 단추를 숨긴다. 목록은 종이 폭에 맞춘다 | (app)/payments/request/page.tsx, src/app/globals.css |
| 2026-12-02 | U-15 | 입력값을 검사한다: 한 줄 금액은 100억 미만, 카드번호는 뒤 4자리, 전화 칸 모양, 팀장 역할은 자기 팀 것만 | (app)/projects/lineActions.ts, (app)/cards/master/actions.ts, (app)/partners/actions.ts, (app)/members/actions.ts |
| 2026-12-02 | U-16 | 새 안내를 띄울 때 이전 안내는 치운다 | src/components/Flash.tsx, src/components/InputGuard.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx |
| 2026-12-02 | U-17 | 견적 줄만 있는 프로젝트를 지우면 줄도 함께 지운다 | src/lib/repo/projects.ts |
| 2026-12-02 | U-18 | 저장하는 순간 연결이 끊겨도 적던 내용을 지키고, 「다시 시도」하면 채운다 | src/components/FormKeeper.tsx |
| 2026-12-02 | U-19 | 키보드·여러 탭: 탭마다 이름을 다르게 하고, 본문 바로가기를 두고, Esc로 반려 창을 닫는다 | src/app/(app)/**/page.tsx (23곳), (app)/layout.tsx, src/components/InputGuard.tsx, src/app/globals.css |
| 2026-12-02 | U-20 | 표 글씨는 12px로 하고, 11px보다 작게 하지 않는다 | src/app/globals.css |
| 2026-12-02 | U-21 | 화면의 말을 맞춘다: 이름은 「세액」으로 고정하고 결재 역할은 「기획2팀 팀장」처럼 적는다 | src/components/TaxMoney.tsx, (app)/settings/audit/page.tsx |
| 2026-12-02 | U-22 | 기간을 거꾸로 넣어도 찾는다 | (app)/settings/audit/page.tsx |
| 2026-12-03 | 결정 | 지급 금액이 실행가와 다르면 표시만 하고 승인은 그대로 받는다 | src/lib/payAmount.ts, (app)/payments/request/page.tsx |
| 2026-12-03 | 작업 | 수익률에서 손해와 견적 0을 구분한다(옛 화면은 둘 다 0.00%로 보였다) | src/lib/rules.ts |
| 2026-12-03 | 사건 | 운영 26272: 계산서의 합계만 넘어오고 줄이 비었다. 그래서 계산서 줄·발행일·합계를 함께 받는다 | scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-08 | 요청 | 30줄이 찬 뒤 「줄 추가」를 누르면 한도 안내를 띄운다. 휴대폰에서는 아래 메뉴 위에 띄운다 | src/components/NewLineRows.tsx, src/app/globals.css |
| 2026-12-10 | 결정 | 결재 대기는 PC에서는 목록과 같은 표로, 휴대폰에서는 카드로 보인다 | (app)/inbox/parts.tsx, src/app/globals.css |
| 2026-12-10 | 결정 | 결재 대기를 PC 메뉴에도 둔다. 해가 바뀌어도 지난 해 결재 건을 찾을 수 있다 | (app)/layout.tsx |
| 2026-12-10 | 결정 | 팀장이 없는 팀은 프로젝트 승인요청을 막는다(페이먼트와 같게). 팀장 단계에서 멈춘 건은 관리팀 결재 대기에 보인다 | (app)/projects/actions.ts, src/lib/rules.ts, (app)/inbox/load.ts |
| 2026-12-10 | 결정 | 법카 년도 칸은 처음 열면 올해를 보인다. 날짜 기준을 바꿔도 년도는 사용일로 정한다 | (app)/cards/page.tsx, src/lib/repo/cards.ts |
| 2026-12-10 | 결정 | 새 인트라넷에서 지운 예전 프로젝트를 기록해 두고 전환 뒤 다시 지운다. 2027년 번호부터는 겹치거나 빈 번호에 새 번호를 붙인다 | src/lib/cutover.ts, src/lib/projectCode.ts, scripts/syncMerge.ts, sql/013_project_gone.sql, tests/imported-codes.test.ts, tests/sync-merge.test.ts |
| 2026-12-10 | 요청 | 업체 칸은 좁게 두고 넘치는 이름은 말줄임표로 줄인다 | src/app/globals.css |
| 2026-12-10 | 작업 | 행사일 기간은 늘 두 줄로 보인다(프로젝트가 적은 해만 한 줄로 보였다) | src/app/globals.css |
| 2026-12-10 | S·Y·R·V | 해·설정·역할이 바뀔 때의 동작 22건을 점검했다. 번호는 시험 이름에 남아 있다 | tests/year-setting.test.ts |
| 2026-12-16 | A-03, 결정 | 받을 계좌가 업체 등록 계좌와 다르면 표시만 한다. 목록에서는 바로 결재할 수 있는 건만 견준다 | (app)/payments/request/page.tsx, (app)/payments/page.tsx, (app)/inbox/load.ts, src/lib/repo/accounts.ts, tests/account-check.test.ts |
| 2026-12-16 | A-04, 결정 | 업체 계좌가 든 cafe24 자료는 저장소와 운영 이미지에서 빼고 버킷에 둔다 | scripts/cafe24.ts, deploy/upload-cafe24.sh |
| 2026-12-16 | A-06, 결정 | 「고치면 승인 풀림」: 팀장 승인 뒤, 관리팀 승인 전에 내용을 고치면 팀장 승인이 풀린다 | src/lib/repo/projects.ts, tests/db-flow.test.ts |
| 2026-12-16 | A-13 | 법카 등록자는 실제로 등록한 사람이다 | (app)/cards/actions.ts |
| 2026-12-16 | A-15 | 운영에서 DB 접속 설정이 빠지면 바로 멈춘다 | src/lib/db.ts |
| 2026-12-16 | B-01 | 관리팀도 자기 건은 승인하지 못한다. 지급예정일은 자기 건도 적을 수 있다 | src/lib/repo/payments.ts, tests/carry.test.ts |
| 2026-12-16 | B-02 | 페이먼트에 함께 저장할 것(계좌 등)은 같은 트랜잭션에 넣는다 | src/lib/repo/payments.ts, tests/db-flow.test.ts |
| 2026-12-16 | B-03 | 줄의 매출이익은 한 값만 쓴다 | src/lib/rules.ts |
| 2026-12-16 | B-04 | 업체·카드·분류 이름을 바꿔도 승인된 줄은 건드리지 않는다 | src/lib/repo/masters.ts |
| 2026-12-16 | B-06 | ~~자기 건 자동 통과는 결재 역할이 자기 팀 것일 때만 된다~~ (12-17 결정으로 바뀜: 권한은 '팀' 칸 하나로 판단) | src/lib/roles.ts |
| 2026-12-16 | B-07 | 세금 식이 지급 금액을 음수로 만들면 거른다. 공급가가 음수여도 세금을 셈한다 | src/lib/taxFormula.ts |
| 2026-12-16 | B-08 | 묶인 줄이 지워졌으면 합계를 내지 않는다 | src/lib/repo/payments.ts |
| 2026-12-16 | B-09 | 법카 사용을 고칠 때도 지울 때와 같은 잠금을 건다 | src/lib/rules.ts |
| 2026-12-16 | B-10 | 결재란 이름은 화면에서 DB에 쓰지 않고 가져오기 뒤에 굳힌다 | src/lib/repo/payments.ts, scripts/sync-job.ts, tests/audit-1216.test.ts |
| 2026-12-16 | B-11 | 앞 단계가 그대로일 때만 승인한다. 줄을 고치기 전에 프로젝트를 잠그고 다시 본다 | src/lib/repo/projects.ts, tests/db-flow.test.ts |
| 2026-12-16 | B-13 | 금액 글자는 처음 나오는 숫자 덩어리만 읽는다 | src/lib/money.ts, src/lib/sort.ts, tests/money.test.ts |
| 2026-12-16 | B-14 | 손으로 적은 번호의 프로젝트를 지워도 다음 자동 번호가 뛰지 않는다 | src/lib/repo/projects.ts, tests/audit-1216.test.ts |
| 2026-12-16 | B-15 | 프로젝트·설정 저장은 한 트랜잭션으로 한다(이월 표시만 남거나 일부만 저장되지 않게) | (app)/projects/actions.ts, src/lib/settings.ts, src/lib/repo/projects.ts |
| 2026-12-16 | C-01 | 전환 때 업체 계좌를 다루는 방식을 고쳤다 | tests/cutover-account.test.ts |
| 2026-12-16 | C-05 | 페이먼트 번호에 붙는 표 목록을 한 곳(PAYMENT_TABLES)에 둔다 | src/lib/paymentTables.ts, tests/payment-tables.test.ts |
| 2026-12-16 | C-06 | 덤프 지문이 다르면 멈춘다. 전환 예약 뒤에는 덤프를 30분까지 기다린다 | scripts/sync-job.ts |
| 2026-12-16 | C-12 | 표 정의는 sql/ 한 곳에만 둔다 | src/lib/schema.ts |
| 2026-12-16 | C-13 | 가져오기 작업에는 네 권한만 담은 전용 역할을 준다 | deploy/setup-sync.sh |
| 2026-12-16 | C-17 | cafe24 자료 SQL의 번호 시작값 처리를 고쳤다(저장소에 마지막으로 있던 판) | deploy/upload-cafe24.sh |
| 2026-12-16 | D-01 | 목록 SQL과 한 건 판단이 같은 답을 내는지 시험한다 | tests/role-sql.test.ts |
| 2026-12-16 | D-11 | 저장된 세금 식을 읽지 못하면 기본 식으로 셈하고 화면에 경고한다 | src/lib/settingsRules.ts, src/lib/taxFormula.ts |
| 2026-12-16 | D-12 | 「표 없음」 오류만 없는 것으로 넘기고, 다른 오류는 그대로 올린다 | src/lib/cutover.ts |
| 2026-12-16 | D-16 | 서버 동작마다 로그인·권한을 확인하는지 시험한다 | tests/page-guard.test.ts |
| 2026-12-16 | E-14 | 설정 화면의 인라인 style을 CSS로 옮겼다 | src/app/globals.css |
| 2026-12-16 | E-20, 결정 | 결재 대기에 100건이 넘으면 100건까지만 그리고, 건수는 실제 건수를 보인다 | (app)/inbox/load.ts |
| 2026-12-16 | ⑨, 결정 | 반려 메일을 꺼 두면 기록도 남기지 않는다. 메일 포트는 정해진 값만 받는다 | src/lib/mail.ts, src/lib/settingsRules.ts, tests/audit-1216.test.ts |
| 2026-12-16 | 결정 | 배포 브랜치는 저장소 기본 브랜치(main)다. 그래야 「Run workflow」가 보인다 | deploy/setup-github-deploy.sh |
| 2026-12-16 | 검토 12-16 | 응답만 끊겼을 때 같은 표로 다시 보내 두 번 등록되지 않게 한다 | src/components/NewLineRows.tsx |
| 2026-12-16 | 검토 12-16 | 저장 직전에 잠그고 승인·변경을 다시 확인한다(프로젝트·견적 줄·대조표·법카·삭제) | (app)/projects/actions.ts, (app)/projects/lineActions.ts, (app)/ledger/actions.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts |
| 2026-12-16 | 검토 12-16 | 팀 이름은 대소문자만 달라도 같은 팀으로 본다 | (app)/settings/actions.ts, src/lib/settingsRules.ts |
| 2026-12-16 | 검토 12-16 | 결재 대기 휴대폰 카드에도 지급예정일을 보인다 | (app)/inbox/parts.tsx |
| 2026-12-16 | 검토 12-16 | 트랜잭션 안에서 읽는 설정은 그 연결을 쓴다(연결 묶음이 바닥나지 않게) | src/lib/settings.ts |
| 2026-12-16 | 검토 12-16 | 목록 SQL도 앞뒤 공백과 NULL을 빈 값으로 맞춰 견준다 | src/lib/roleSql.ts |
| 2026-12-16 | 검토 12-16 | ~~다른 팀 팀장으로 지정된 사람은 그 팀 결재를 계속 한다. 막는 것은 자기 건 자동 통과뿐이다~~ (12-17 결정으로 바뀜: 팀장은 자기 팀에서만 팀장이다) | src/lib/roles.ts |
| 2026-12-16 | 검토 12-16 | 멈춘 전환을 다시 예약했다가 취소하거나 실패해도 「멈춤」을 유지한다 | src/lib/cutover.ts |
| 2026-12-16 | 검토 12-16 | 예전 인트라넷이 업체 계좌를 바꿨으면 나눠 둔 값이 낡은 것으로 보고 다시 나눈다 | src/lib/repo/accounts.ts, scripts/sync-job.ts, tests/cutover-account.test.ts |
| 2026-12-16 | 검토 12-16 | 팀이 비었으면 팀장이 없는 것으로 본다 | src/lib/repo/payments.ts, src/lib/repo/members.ts |
| 2026-12-16 | 검토 12-16 | 늦게 난 승인 단계의 이름도 굳힌다. 지급예정일은 승인과 같은 트랜잭션에 저장한다 | src/lib/repo/payments.ts, tests/carry.test.ts |
| 2026-12-16 | 검토 12-16 | 예전 번호의 프로젝트를 지우면 바로 기록한다 | src/lib/repo/projects.ts |
| 2026-12-16 | 검토 12-16 | 「대표」 팀의 행사 없는 법카 내역은 경영관리만 다룬다 | src/lib/rules.ts |
| 2026-12-16 | 검토 12-16 | 전환 때 예전 번호에도 맞는 기록(세금 식 전 금액·결재란 이름)은 새 번호 것만 지운다 | src/lib/paymentTables.ts |
| 2026-12-16 | 검토 12-16 | 가져오기 작업: 예약 집기, 빈 기준 DB 다시 만들기, 번들에서 바로 끝나던 문제 | scripts/sync-job.ts, tests/sync-bundle.test.ts |
| 2026-12-16 | 검토 12-16 | "use server" 파일은 이름과 상관없이 모두 권한 시험에 넣는다 | tests/page-guard.test.ts |
| 2026-12-16 | 검토 12-16 | DB가 이미 있으면 처음 설치로 보지 않고 멈춘다 | deploy/setup-gcp.sh |
| 2026-12-17 | 결정 | 권한(관리팀·대표·팀장)은 '팀' 칸 하나로 판단한다. 팀장은 자기 팀 결재 칸에 지정된 사람만이다 | src/lib/roles.ts, src/lib/roleSql.ts |
| 2026-12-17 | 결정 | 옛 표에 섞여 저장된 값(승인 칸 빈칸, 카드 구분 옛 이름)은 전환 때 한 번 정리한다. 그 전엔 읽을 때 같게 본다 | src/lib/flags.ts, src/lib/repo/cards.ts |
| 2026-12-17 | G1-10·G2-02·G4-05 | 팀장·국·결재 역할은 roleOf 하나에서 나온다. 국 칸은 팀에서 끌어내고, 목록 SQL은 roleSql로 같은 답을 낸다 | src/lib/roles.ts, src/lib/roleSql.ts, src/lib/repo/members.ts, src/lib/repo/payments.ts |
| 2026-12-17 | G2-03 | Y/N 칸은 공백·소문자·빈칸을 같게 읽는다(yes·yesSql). 새로 쓰는 값은 Y/N만 | src/lib/flags.ts, src/lib/repo/projects.ts, src/lib/repo/payments.ts |
| 2026-12-17 | G1-09 | 업체·카드·분류 이름 바꾸기는 renameCopies 한 곳에서 한다. 승인 끝난 행사는 건너뛴다 | src/lib/repo/masters.ts |
| 2026-12-17 | G2-08 | 법카 내역 보기 권한은 목록 SQL과 화면이 같은 규칙(canSeeCardUse·seeCardWhere)을 쓴다 | src/lib/rules.ts, src/lib/roleSql.ts, src/lib/repo/cards.ts |
| 2026-12-17 | G2-09 | 팀장 바꾸기와 다른 팀장 내리기, 팀 이름 바꾸기는 한 트랜잭션에서 한다 | src/lib/repo/members.ts, (app)/settings/actions.ts |
| 2026-12-17 | G2-10 | 카드번호·소분류 이름 겹침은 잠금 안에서 확인한다(동시에 저장해도 하나만) | src/lib/repo/masters.ts, tests/card-stop.test.ts |
| 2026-12-17 | G4-07 | 숫자 설정을 비우면 저장값을 지워 기본값을 쓴다(-1 저장 없앰) | src/lib/settings.ts, sql/030_setting_empty_default.sql |
| 2026-12-17 | G4-08 | 고를 수 있는 카드·분류(사용 중지 제외, 지금 값은 남김)는 pickableCards·pickableCates 한 곳에서 | src/lib/repo/masters.ts |
| 2026-12-17 | G4-18 | 카드 구분 옛 이름은 KIND_ALIAS 한 표로 읽고 SQL도 kindSql로 같게 본다 | src/lib/repo/cards.ts |
| 2026-12-17 | G6-02 | 팀 이름(기획실·경영관리 등)은 roles.ts 상수만 쓴다 | src/lib/roles.ts, src/lib/settingsRules.ts, (app)/settings/page.tsx |
| 2026-12-17 | G1-07, 결정 | 계산서는 줄이 원본이다. 읽기·저장·빈 값 규칙은 한 곳에 두고, 이미 저장된 합계 숫자는 고치지 않는다 | src/lib/invoices.ts |
| 2026-12-17 | G1-01 | 업체 계좌 나누기는 화면을 열 때가 아니라 15분 가져오기·처음 설치에서만 한다 | scripts/sync-job.ts, scripts/migrate.ts, (app)/partners/page.tsx |
| 2026-12-17 | G3-03 | 회계 원장 「두 기준 매출」은 행사 연도(baseYearOf)로 해를 가른다. 글자에서 연도를 찾지 않는다 | src/lib/repo/ledger.ts |
| 2026-12-17 | G7-02 | 한 번 쓰는 저장 표(app_submit_token)의 지난 줄은 새 표를 적을 때마다 지운다(확률로 가끔이 아니라 늘, 전환 뒤 가져오기 작업이 멈춰도 쌓이지 않게) | src/lib/action.ts |
| 2026-12-17 | G1-08, 결정 | 줄을 저장하면 늘 계산값을 저장한다. 예전 47줄은 그대로 둔다 | src/lib/repo/lines.ts, (app)/projects/lineActions.ts |
| 2026-12-17 | G4-09 | 이월 가능한 해·이월 풀림·되돌리기 해는 carryRules 한 곳(SQL 짝 포함) | src/lib/carryRules.ts |
| 2026-12-17 | G1-12, G2-04 | 줄 상태(법카 줄·열린 줄)는 JS 와 SQL 이 같은 기준을 쓴다(card_num 이 있으면 법카 줄) | src/lib/rules.ts |
| 2026-12-17 | G4-12, G4-19 | 새 줄 30줄 한도는 상수 하나, 줄 잠금 재확인은 repo/lineLock 하나 | src/lib/rules.ts, src/lib/repo/lineLock.ts |
| 2026-12-17 | G3-02, G3-04 | 날짜 칸 범위·년도 범위·행사일 두 줄 나누기는 dates.ts 한 곳 | src/lib/dates.ts |
| 2026-12-17 | G2-06 | 프로젝트 삭제 가능 조건은 projectDeleteBlock 하나를 목록 단추와 서버가 같이 쓴다 | src/lib/rules.ts, src/lib/repo/projects.ts |
| 2026-12-17 | G3-05, 결정 | 좁힌 메뉴 로고의 짧은 이름은 설정 「짧은 이름」 칸(처음 값 P8)에서 정한다 | src/lib/settingsRules.ts, (app)/settings/page.tsx, (app)/layout.tsx |
| 2026-12-17 | G1-13, 결정 | 결재 대기는 한 벌 표로 그리고, 휴대폰(760px 이하)에서는 같은 표가 카드처럼 보인다. 「더 보기」 접기는 없앤다 | (app)/inbox/parts.tsx, src/app/globals.css |
| 2026-12-17 | G7-01 | 저장 중 표시는 서버 저장 양식 공통 부품(ActionForm)이 실제 저장이 끝날 때 지운다. 시간으로 지우지 않는다 | src/components/ActionForm.tsx, src/components/FormKeeper.tsx |
| 2026-12-17 | G7-01 | 저장 뒤 주소의 안내(msg·error)는 안내가 화면에 뜬 뒤 FlashUrl 이 지운다 | src/components/FlashUrl.tsx, src/components/Flash.tsx |
| 2026-12-17 | G7-03 | 반려 사유 창은 단추 옆에 띄우고(자리 없으면 위로) 표 아래 여백을 덧대지 않는다 | src/components/RejectBox.tsx, src/app/globals.css |
| 2026-12-17 | G7-05 | 표 스크롤 안내는 표 크기를 지켜보다(ResizeObserver) 다시 잰다. 시간으로 재지 않는다 | src/components/ScrollCue.tsx |
| 2026-12-17 | G7-04 | 화면 CSS에 같은 칸 규칙을 두 번 적지 않는다(덮어쓰기 대신 원래 규칙을 고침) | src/app/globals.css |
| 2026-12-17 | 검토 12-17 | 「떠날까요?」 보호는 저장을 눌렀을 때가 아니라 저장이 오류 없이 끝났을 때 적던 내용 표시를 지운다. 오류로 돌아오거나 되살려 채운 폼은 계속 묻는다 | src/components/InputGuard.tsx, src/components/ActionForm.tsx, src/components/FormKeeper.tsx |

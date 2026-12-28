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
- **재점검 R-xx**: 2026-12-17 AI 슬롭 재점검(12-10 점검의 R-xx와 다른 번호).
- **X-xx**: 2026-12-17 재점검 코덱스 검토(X-01~16).
- **K1~K8-xx**: 2026-12-17 공통 코드로 모은 뒤 빠진 곳 전수조사(K1 업무 규칙·K2 자료 구조·K3 공통 코드·K4 설정·배포·K5 가져오기·전환·K6 시험·K7 문서·K8 화면).
- **다른 분야 S·I·B·O·P·A·T·X·V·C-xx**: 2026-12-17 다른 분야 빈틈 전수조사(S 보안·I 자료 무결성·B 백업·O 운영·P 성능·A 접근성·T 날짜·X 출력물·V 개인정보·C 전환·인수인계). 앞 점검과 글자가 같으므로 코드·시험에는 늘 「다른 분야」를 붙여 적는다.
- **판정 N-xx**: 2026-12-23 AI 슬롭 전 분야 판정(N-01~08).
- **동시-xx**: 2026-12-28 직원 10명 동시 이용 점검(동시-01~26). 화면·코드 설명글에 적을 땐 「동시-12」처럼 붙여 적는다.
- **합본-xx**: 2026-12-28 여러 명이 쓸 때 문제·작은 불편 합친 보고서(합본-1~127). 결정 카드는 2026-12-28 22:15~22:27.
- **다시 찾기 N·G-xx**: 2026-12-24 증상만 가린 코드 다시 찾기(12-17 G 70건 재판정 + 새 N-01~15). 12-23 「판정 N-xx」와 다른 번호이므로 늘 「다시 찾기」를 붙인다.
- 시험 이름과 코드 주석에 적는 번호는 이 표에 있는 번호만 쓴다(tests/decision-numbers.test.ts가 본다). 바뀐 결정은 옛 줄을 지우지 않고 ~~취소선~~과 새 번호를 단다.
- **불편-n, 여러 명 n번**: 2026-12-28 「여러 명이 쓸 때 문제·작은 불편」 합친 보고서(1~127, 보고서 번호 그대로). 세 작업이 다르게 적었을 뿐 「합본-n」과 같은 보고서의 같은 번호다(불편-6 = 여러 명 6번 = 합본-6). 고치기로 한 91가지만 이 표에 적는다.
- 2026-11-26에 있었던 권한 전수조사와 검색 전수조사는 시험 머리 주석에만 이름이 남아 있었다. 번호는 없었다.
- **K1~K8-xx**: 2026-12-17 공통 코드로 모은 뒤 빠진 곳 전수조사.

사용설명서 맞추기 (2026-12-17 K7-01): 화면에 보이는 글자·단추·표시가 바뀌는 결정은, 그 PR을 낼 때 사용설명서 원본(프로젝트 파일 `new-intranet/docs/manual-*-src/manual/gen.py`)도 같이 고치고 PR 본문에 「설명서: 반영(판 이름) / 해당 없음」을 적는다. 설명서는 저장소 밖에 있어 시험으로 막을 수 없으므로 PR 본문 확인으로 대신한다.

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
| 2026-12-10 | 결정 | 팀장이 없는 팀은 프로젝트 승인요청을 막는다. 팀장 단계에서 멈춘 건은 관리팀 결재 대기에 보인다. ~~(페이먼트와 같게)~~ → 그때 페이먼트는 다른 팀 팀장에게 넘어갔다. 12-17 G4-06에서 페이먼트도 같은 규칙(막음)으로 맞췄다 | (app)/projects/actions.ts, src/lib/rules.ts, (app)/inbox/load.ts |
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
| 2026-12-16 | B-10 | 결재란 이름은 화면에서 DB에 쓰지 않고 가져오기 뒤에 굳힌다(2026-12-17 G5-07로 굳히기 자체를 없앰) | src/lib/repo/payments.ts, scripts/sync-job.ts, tests/audit-1216.test.ts |
| 2026-12-16 | B-11 | 앞 단계가 그대로일 때만 승인한다. 줄을 고치기 전에 프로젝트를 잠그고 다시 본다 | src/lib/repo/projects.ts, tests/db-flow.test.ts |
| 2026-12-16 | B-13 | 금액 글자는 처음 나오는 숫자 덩어리만 읽는다 | src/lib/money.ts, src/lib/sort.ts, tests/money.test.ts |
| 2026-12-16 | B-14 | 손으로 적은 번호의 프로젝트를 지워도 다음 자동 번호가 뛰지 않는다 | src/lib/repo/projects.ts, tests/audit-1216.test.ts |
| 2026-12-16 | B-15 | 프로젝트·설정 저장은 한 트랜잭션으로 한다(이월 표시만 남거나 일부만 저장되지 않게) | (app)/projects/actions.ts, src/lib/settings.ts, src/lib/repo/projects.ts |
| 2026-12-16 | C-01 | 전환 때 업체 계좌를 다루는 방식을 고쳤다 | tests/cutover-account.test.ts |
| 2026-12-16 | C-05 | 페이먼트 번호에 붙는 표 목록을 한 곳(PAYMENT_TABLES)에 둔다 | src/lib/paymentTables.ts, tests/payment-tables.test.ts |
| 2026-12-16 | C-06 | 덤프 지문이 다르면 멈춘다. ~~전환 예약 뒤에는 덤프를 30분까지 기다린다~~ → 12-17 G5-02로 바뀜(예약 화면에 보인 마지막 자료로 전환) | scripts/sync-job.ts |
| 2026-12-16 | C-12 | 표 정의는 sql/ 한 곳에만 둔다 | src/lib/schema.ts |
| 2026-12-16 | C-13 | 가져오기 작업에는 네 권한만 담은 전용 역할을 준다 | deploy/setup-sync.sh |
| 2026-12-16 | C-17 | cafe24 자료 SQL의 번호 시작값 처리를 고쳤다(저장소에 마지막으로 있던 판) | deploy/upload-cafe24.sh |
| 2026-12-16 | D-01 | 목록 SQL과 한 건 판단이 같은 답을 내는지 시험한다 | tests/role-sql.test.ts |
| 2026-12-16 | D-11 | 저장된 세금 식을 읽지 못하면 기본 식으로 셈하고 화면에 경고한다 (12-17 K1-06으로 바뀜: 페이먼트 저장은 막는다) | src/lib/settingsRules.ts, src/lib/taxFormula.ts |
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
| 2026-12-16 | 검토 12-16 | 늦게 난 승인 단계의 이름도 굳힌다(2026-12-17 G5-07로 없앰). 지급예정일은 승인과 같은 트랜잭션에 저장한다 | src/lib/repo/payments.ts, tests/carry.test.ts |
| 2026-12-16 | 검토 12-16 | 예전 번호의 프로젝트를 지우면 바로 기록한다 | src/lib/repo/projects.ts |
| 2026-12-16 | 검토 12-16 | 「대표」 팀의 행사 없는 법카 내역은 경영관리만 다룬다 | src/lib/rules.ts |
| 2026-12-16 | 검토 12-16 | 전환 때 예전 번호에도 맞는 기록(세금 식 전 금액·결재란 이름)은 새 번호 것만 지운다 | src/lib/paymentTables.ts |
| 2026-12-16 | 검토 12-16 | 가져오기 작업: 예약 집기, 빈 기준 DB 다시 만들기, 번들에서 바로 끝나던 문제 | scripts/sync-job.ts, tests/sync-bundle.test.ts |
| 2026-12-16 | 검토 12-16 | "use server" 파일은 이름과 상관없이 모두 권한 시험에 넣는다 | tests/page-guard.test.ts |
| 2026-12-16 | 검토 12-16 | DB가 이미 있으면 처음 설치로 보지 않고 멈춘다 | deploy/setup-gcp.sh |
| 2026-12-17 | G5-05 | 표 만들기·바꾸기는 시작 단계(instrumentation·db:migrate·가져오기 작업 시작) 한 곳에서만 한다. sql 파일은 한 번씩만 돌고 `app_migration`에 적는다. 이미 돈 파일은 고치지 않고 새 파일을 더한다 | src/lib/schema.ts, src/instrumentation.ts·instrumentation-node.ts, sql/000_app_migration.sql |
| 2026-12-17 | G5-01 | 멈춘 전환을 다시 예약한 것은 안내 글 머리말이 아니라 `from_broken` 칸으로 기억한다. 상태는 읽은 상태일 때만 옮긴다 | src/lib/cutover.ts, sql/018_cutover_from_broken.sql |
| 2026-12-17 | G3-01·G5-04·G4-17·G4-11 | cafe24 이관분은 번호 크기(1,000,000)로 가리지 않고 넣을 때 적는 `app_cafe24_row`로 가린다. 전환 때 cafe24 페이먼트 기록은 순번으로 옮겨 두었다가 새 번호에 붙이고, 지운 cafe24 프로젝트는 다시 넣은 뒤 다시 지운다. 지운 프로젝트 기록은 화면 삭제 한 곳에서만 적는다 | src/lib/origin.ts, scripts/cafe24.ts, scripts/syncMerge.ts, scripts/sync-job.ts, src/lib/repo/projects.ts, sql/019_cafe24_row.sql |
| 2026-12-17 | G5-09 | cafe24 파일 지문은 `scripts/cafe24.ts` 한 곳. 손으로 돌리는 것은 `--manual` 표시가 있을 때만, 따로 넣던 `deploy/import-cafe24.sh`는 없앤다 | scripts/cafe24.ts, deploy/upload-cafe24.sh, deploy/setup-gcp.sh |
| 2026-12-17 | G1-02 | 전환 때 업체 계좌는 번호와 이름이 둘 다 같을 때만 다시 붙인다. 떠 두는 표는 마이그레이션으로 늘 두고(평소 비어 있음) 실행 중에 표를 만들거나 바꾸지 않는다. 다시 붙이기는 한 트랜잭션 | scripts/sync-job.ts, sql/020_partner_account_keep.sql, tests/cutover-account.test.ts |
| 2026-12-17 | G5-03 | 기준 DB(`_aws`)의 지문이 마지막으로 받은 파일과 다르면 그 파일로 기준을 다시 만든다. 파일이 없으면 멈추고 알린다(빈 기준으로 합치지 않음) | scripts/sync-job.ts |
| 2026-12-17 | G5-06 | 가져오기 줄 고치기는 '누가 고칠지'를 먼저 작업 표(`app_sync_take`)에 정한 뒤 고친다. UPDATE의 SET 순서에 기대지 않는다 | scripts/syncMerge.ts, sql/021_sync_take.sql |
| 2026-12-17 | G2-07 | 예전 서버의 빈 날짜(0000-00-00)는 자료를 받을 때마다(가져오기·전환·첫 이관) NULL로 바꾼다. 화면·계산은 NULL만 빈 날짜로 본다 | scripts/syncMerge.ts(zeroDatesToNull), scripts/sync-job.ts, scripts/migrate.ts |
| 2026-12-17 | G4-14 | '이월이 풀리는 해'와 '페이먼트 요청함·지급예정일 유지' 판단은 `carryRules.ts`·`rules.ts` 한 곳에서 JS판과 SQL판을 같이 둔다. 가져오기 뒤 정리도 그 SQL판을 쓴다 | src/lib/carryRules.ts, src/lib/rules.ts, scripts/syncMerge.ts |
| 2026-12-17 | G5-02 | ~~예전 서버의 「확인함」 표시를 보고 시작~~ → 같은 날 13:31 사용자 결정으로 바꿈: 예전 서버(EC2)는 바꾸지 않는다. 전환은 예약 화면에 보인 「반영된 예전 인트라넷 자료」(덤프 시각) 그대로 하고, 예약 뒤 새 자료가 올라왔거나 그 파일이 없으면 아무것도 바꾸지 않고 실패. 마지막으로 반영한 덤프는 버킷 `keep/`에 한 벌 남겨 예전 인트라넷이 며칠 안 바뀌어도 쓸 수 있게 한다. 12-16 C-06의 「30분 기다림」을 대신한다 | scripts/sync-job.ts(cutoverPick·keepDump), src/lib/cutover.ts(requestCutover·app_sync_state), sql/050_cutover_dump.sql |
| 2026-12-17 | G5-10 | 버킷 보관 기간은 폴더(접두어)로만 정한다(`sync/` 2일, `install/` 1일, `migrate/` 30일). 이름 끝으로 지우지 않는다. `cafe24/import.sql.keep`의 `.keep`은 뜻이 없어졌지만 운영 버킷에 그 이름으로 있어 그대로 두고, 이름은 `scripts/cafe24.ts` 한 곳에서 셸도 읽는다 | deploy/setup-sync.sh, deploy/prepare-ec2-upload.sh, deploy/setup-gcp.sh, scripts/cafe24.ts |
| 2026-12-17 | G4-15 | 프로젝트·지역·이름은 `deploy/config.env`, 배포 옵션은 `deploy/common.sh` 한 곳. 손 배포 스크립트와 GitHub 자동 배포가 같은 것을 읽는다 | deploy/config.env, deploy/common.sh, .github/workflows/deploy-intranet.yml |
| 2026-12-17 | G4-16 | 예전 서버 덤프 방법은 `deploy/ec2-dump-lib.sh` 한 곳. DEFINER는 정의 줄에서만 지운다(mysqldump에는 빼는 옵션이 없음) | deploy/ec2-dump-lib.sh, deploy/ec2-sync.sh, deploy/ec2-dump-upload.sh, deploy/remote-dump.sh |
| 2026-12-17 | G5-05 보완 | 시작 때 표 만들기는 `src/instrumentation-node.ts`. `instrumentation.ts`는 NEXT_RUNTIME 조건 블록 안에서만 불러야 edge 묶음에 DB 모듈이 들어가지 않는다(빌드 실패 원인) | src/instrumentation.ts, src/instrumentation-node.ts |
| 2026-12-17 | 결정 | 권한(관리팀·대표·팀장)은 '팀' 칸 하나로 판단한다. 팀장은 자기 팀 결재 칸에 지정된 사람만이다 | src/lib/roles.ts, src/lib/roleSql.ts |
| 2026-12-17 | 결정 | 옛 표에 섞여 저장된 값(승인 칸 빈칸, 카드 구분 옛 이름)은 전환 때 한 번 정리한다. 그 전엔 읽을 때 같게 본다 | src/lib/flags.ts, src/lib/repo/cards.ts |
| 2026-12-17 | G1-10·G2-02 | 팀장·국·결재 역할은 roleOf 하나에서 나온다. 국 칸은 팀에서 끌어내고, 목록 SQL은 roleSql로 같은 답을 낸다 | src/lib/roles.ts, src/lib/roleSql.ts, src/lib/repo/members.ts, src/lib/repo/payments.ts |
| 2026-12-17 | G2-03 | Y/N 칸은 공백·소문자·빈칸을 같게 읽는다(yes·yesSql). 새로 쓰는 값은 Y/N만 | src/lib/flags.ts, src/lib/repo/projects.ts, src/lib/repo/payments.ts |
| 2026-12-17 | G1-09 | 업체·카드·분류 이름 바꾸기는 renameCopies 한 곳에서 한다. 승인 끝난 행사는 건너뛴다 | src/lib/repo/masters.ts |
| 2026-12-17 | G4-07 | 법카 내역 보기 권한은 목록 SQL과 화면이 같은 규칙(canSeeCardUse·seeCardWhere)을 쓴다 | src/lib/rules.ts, src/lib/roleSql.ts, src/lib/repo/cards.ts |
| 2026-12-17 | G4-05·G6-02 | 팀장 바꾸기와 다른 팀장 내리기, 팀 이름 바꾸기는 한 트랜잭션에서 한다 | src/lib/repo/members.ts, (app)/settings/actions.ts |
| 2026-12-17 | G2-10 | 카드번호·소분류 이름 겹침은 잠금 안에서 확인한다(동시에 저장해도 하나만) | src/lib/repo/masters.ts, tests/card-stop.test.ts |
| 2026-12-17 | G2-09 | 숫자 설정을 비우면 저장값을 지워 기본값을 쓴다(-1 저장 없앰) | src/lib/settings.ts, sql/030_setting_empty_default.sql |
| 2026-12-17 | G4-08 | 고를 수 있는 카드·분류(사용 중지 제외, 지금 값은 남김)는 pickableCards·pickableCates 한 곳에서 | src/lib/repo/masters.ts |
| 2026-12-17 | G2-08 | 카드 구분 옛 이름은 KIND_ALIAS 한 표로 읽고 SQL도 kindSql로 같게 본다 | src/lib/repo/cards.ts |
| 2026-12-17 | G4-18 | 팀 이름(기획실·경영관리 등)은 roles.ts 상수만 쓴다 | src/lib/roles.ts, src/lib/settingsRules.ts, (app)/settings/page.tsx |
| 2026-12-17 | A 검토 보완 | 넓혀 쓰는 옛 칸(quo_num)은 `applySchema`가 매번 끝에 맞춘다(옛 표를 다시 들이면 기록과 상관없이 원래 폭으로 돌아옴). 기준 덤프는 `keep/`에 한 벌 둔다(12-17 G5-02 바꿈으로 `state/last-imported-fp.txt`·「확인함」 시각은 없앰). 전환 업체 계좌는 지난 기준 이름(base_name)과 같아도 같은 업체로 본다. 예전 판 떠 두기 표가 남아 있으면 020이 새 표로 옮긴다. GitHub 배포 권한 점검은 `deploy/config.env`를 본다 | src/lib/schema.ts, scripts/sync-job.ts, deploy/ec2-sync.sh, sql/020_partner_account_keep.sql, deploy/setup-github-deploy.sh |
| 2026-12-17 | 결정 | 전환 실행 끝에 옛 값을 한 번 정리한다(승인 칸 Y/N, 페이먼트 상태 대문자, 법카 구분 지금 이름). 가져오기 중엔 하지 않는다 | src/lib/legacyNormalize.ts, scripts/sync-job.ts, tests/legacy-normalize.test.ts |
| 2026-12-17 | 결정 G4-01 | 관리팀은 지금처럼 팀장보다 먼저 페이먼트를 승인할 수 있다. 관리팀이 먼저 승인해도 대표 승인 전까지 팀장 승인·반려 단추는 남는다. 대표 승인은 팀장·관리팀 승인이 둘 다 난 뒤에만 | src/lib/rules.ts, src/lib/repo/payments.ts, tests/rules.test.ts |
| 2026-12-17 | 결정 G4-06 | 팀장이 없는 팀의 페이먼트 승인요청은 막는다(다른 팀 팀장에게 넘기지 않음). 프로젝트와 같다 | (app)/payments/actions.ts |
| 2026-12-17 | 결정 G5-07 | 결재 기록 없이 승인된 단계의 결재란은 「예전 인트라넷 승인」. 지금 역할자 이름이나 설정의 「결재란 이름」으로 짐작하지 않는다(설정 칸 없앰, `app_payment_sign`은 쓰지 않음) | src/lib/repo/payments.ts, (app)/settings/page.tsx, scripts/sync-job.ts |
| 2026-12-17 | 결정 G1-06 | 공급가와 세액으로 계산한 지급금액이 적힌 지급금액과 다르면 서버가 저장을 막고 안내한다. 세금 식이 깨져 있으면 저장하지 않는다 | src/lib/taxFormula.ts, (app)/payments/actions.ts |
| 2026-12-17 | 점검 G4-02·04 | 「지금 어느 결재를 기다리는가」를 rules.ts `paymentWaits`(SQL은 `paymentWaitsSql`) 하나로. 단추·결재 대기·목록 결재 구분·지급예정일 권한(`paymentDueEditable`)이 모두 쓴다 | src/lib/rules.ts, src/lib/repo/payments.ts |
| 2026-12-17 | 점검 G4-03 | 결재 대기 페이먼트는 SQL에서 「내가 지금 승인할 수 있는 건」만 고른다(`mine`). 100건이 넘을 때 전부 다시 읽어 세던 일 없앰 | src/lib/repo/payments.ts, (app)/inbox/load.ts, tests/payment-scope.test.ts |
| 2026-12-17 | 점검 G4-13 | 그룹페이먼트로 묶을 줄 검사는 rules.ts `groupPickProblem` 하나를 줄 화면(브라우저)·페이먼트 화면·저장이 함께 쓴다 | src/lib/rules.ts, src/components/Pop.tsx, (app)/payments/request/page.tsx, src/lib/repo/payments.ts |
| 2026-12-17 | 점검 G1-04 | 세금 구분은 바뀌지 않는 번호(`id`)로 이어진다. 이름을 바꾸거나 지운 것은 서버가 번호로 알아내 「예전 이름」(`was`)·지운 구분(`off`, 고를 수 없지만 그 이름으로 저장된 페이먼트는 지우기 전 식)으로 남긴다. 화면이 보낸 예전 이름은 받지 않는다. 설정에 없는 이름은 처음 설치 때 표(`DEFAULT_TAX_RULES`)의 같은 이름만 쓰고, 이름 글자(「사업」「원천」 등)로 계산 방식을 짐작하지 않는다(어디에도 없으면 계산 없음). 페이먼트 옛 표에는 예전 인트라넷과 같이 이름 글자를 그대로 적는다(번호 칸을 따로 두면 같은 사실이 두 곳이 된다) | src/lib/taxFormula.ts, src/lib/settingsRules.ts, (app)/settings/actions.ts, src/components/TaxRulesEditor.tsx |
| 2026-12-17 | 점검 G6-01 | 세금 식이 바뀔 때 「바꾸기 전 금액 적어 두기」와 설정 저장을 한 트랜잭션으로. 이름만 바뀌거나 구분을 지운 것은 계산이 그대로라 적어 두지 않는다(`taxCalcChanged`) | (app)/settings/actions.ts, src/lib/repo/payments.ts |
| 2026-12-17 | 점검 G2-05 | 세금 구분 빈 값은 `taxNameOf` 한 곳에서 「없음」으로 읽는다 | src/lib/taxFormula.ts, (app)/payments/* |
| 2026-12-17 | 점검 G1-05 | 공급가·세액·지급금액의 관계는 `payOf`·`taxAmountOf` 한 곳. 입력 부품·서버 저장 확인·인쇄(세액 없는 옛 요청서)가 같이 쓴다. 옛 요청서 인쇄 세액은 세금 구분의 더하기·빼기 방향대로 낸다(계산 없음 구분은 세액 없음) | src/lib/taxFormula.ts, src/components/TaxMoney.tsx, (app)/payments/request/page.tsx |
| 2026-12-17 | 점검 G1-03 | 전환 뒤로 미룸: 예전 인트라넷에서도 줄 실행가를 고쳐 가져오므로, 요청서를 열 때 줄이 바뀌었는지 보는 확인(`requestAmounts` 한 함수)과 저장 직전 서버 확인(줄 합계 비교)은 전환까지 필요하다. 전환 뒤 금액은 승인요청 때만 굳히는 방식으로 바꾼다 | src/lib/payAmount.ts |
| 2026-12-17 | G1-07, 결정 | 계산서는 줄이 원본이다. 읽기·저장·빈 값 규칙은 한 곳에 두고, 이미 저장된 합계 숫자는 고치지 않는다 | src/lib/invoices.ts |
| 2026-12-17 | G1-01 | 업체 계좌 나누기는 화면을 열 때가 아니라 15분 가져오기·처음 설치에서만 한다 | scripts/sync-job.ts, scripts/migrate.ts, (app)/partners/page.tsx |
| 2026-12-17 | G3-03 | 회계 원장 「두 기준 매출」은 행사 연도(baseYearOf)로 해를 가른다. 글자에서 연도를 찾지 않는다 | src/lib/repo/ledger.ts |
| 2026-12-17 | G7-02 | 한 번 쓰는 저장 표(app_submit_token)의 지난 줄은 새 표를 적을 때마다 지운다(확률로 가끔이 아니라 늘, 전환 뒤 가져오기 작업이 멈춰도 쌓이지 않게) | src/lib/action.ts |
| 2026-12-17 | G1-08, 결정 | 줄을 저장하면 늘 계산값을 저장한다. 예전 47줄은 그대로 둔다 | src/lib/repo/lines.ts, (app)/projects/lineActions.ts |
| 2026-12-17 | G4-09 | 이월 가능한 해·이월 풀림·되돌리기 해는 carryRules 한 곳(SQL 짝 포함) | src/lib/carryRules.ts |
| 2026-12-17 | G1-12, G2-04 | 줄 상태(법카 줄·열린 줄)는 JS 와 SQL 이 같은 기준을 쓴다(card_num 이 있거나 상태가 「법카사용」이면 법카 줄, isCardLine·cardLineSql) | src/lib/rules.ts |
| 2026-12-17 | G4-12, G4-19 | 새 줄 30줄 한도는 상수 하나, 줄 잠금 재확인은 repo/lineLock 하나 | src/lib/rules.ts, src/lib/repo/lineLock.ts |
| 2026-12-17 | G4-10, G1-11 | 날짜 칸 범위·년도 범위·행사일 두 줄 나누기는 dates.ts 한 곳 | src/lib/dates.ts |
| 2026-12-17 | G4-10 | 프로젝트 삭제 가능 조건은 projectDeleteBlock 하나를 목록 단추와 서버가 같이 쓴다 | src/lib/rules.ts, src/lib/repo/projects.ts |
| 2026-12-17 | G3-05, 결정 | 좁힌 메뉴 로고의 짧은 이름은 설정 「짧은 이름」 칸(처음 값 P8)에서 정한다 | src/lib/settingsRules.ts, (app)/settings/page.tsx, (app)/layout.tsx |
| 2026-12-17 | G1-13, 결정 | 결재 대기는 한 벌 표로 그리고, 휴대폰(760px 이하)에서는 같은 표가 카드처럼 보인다. 「더 보기」 접기는 없앤다 | (app)/inbox/parts.tsx, src/app/globals.css |
| 2026-12-17 | G7-01 | 저장 중 표시는 서버 저장 양식 공통 부품(ActionForm)이 실제 저장이 끝날 때 지운다. 시간으로 지우지 않는다 | src/components/ActionForm.tsx, src/components/FormKeeper.tsx |
| 2026-12-17 | G7-01 | 저장 뒤 주소의 안내(msg·error)는 안내가 화면에 뜬 뒤 FlashUrl 이 지운다 | src/components/FlashUrl.tsx, src/components/Flash.tsx |
| 2026-12-17 | G7-03 | 반려 사유 창은 단추 옆에 띄우고(자리 없으면 위로) 표 아래 여백을 덧대지 않는다 | src/components/RejectBox.tsx, src/app/globals.css |
| 2026-12-17 | G7-05 | 표 스크롤 안내는 표 크기를 지켜보다(ResizeObserver) 다시 잰다. 시간으로 재지 않는다 | src/components/ScrollCue.tsx |
| 2026-12-17 | G7-04 | 화면 CSS에 같은 칸 규칙을 두 번 적지 않는다(덮어쓰기 대신 원래 규칙을 고침) | src/app/globals.css |
| 2026-12-17 | 검토 12-17 | 「떠날까요?」 보호는 저장을 눌렀을 때가 아니라 저장이 오류 없이 끝났을 때 적던 내용 표시를 지운다. 오류로 돌아오거나 되살려 채운 폼은 계속 묻는다 | src/components/InputGuard.tsx, src/components/ActionForm.tsx, src/components/FormKeeper.tsx |
| 2026-12-17 | 업로드 토큰 | `setup-sync.sh`를 다시 돌려도 업로드 토큰을 바꾸지 않는다(바꾸면 EC2 올리기가 401로 막힘, 12-17 실제로 생김). 바꿀 때만 `ROTATE_TOKEN=1` | deploy/setup-sync.sh |
| 2026-12-17 | R-24 | 가져오기는 구버전 자료 기록(`app_cafe24_row`)을 합치기 전에 갖춘다. 갖추지 못한 회차는 출처를 보는 일(중복 의심·지운 구버전 프로젝트 기억 정리)을 건너뛴다. 새 인트라넷에서 만든 줄이 아닌 것에 붙은 「중복의심」은 매 회차 지운다(사용자 선택: 자동으로 지우기) | scripts/sync-job.ts, scripts/syncMerge.ts |
| 2026-12-17 | R-24 | 지급일(행사 시작일)이 둘 다 비었으면 같은 프로젝트(같은 클라이언트)일 때만 중복 의심(사용자 선택). 프로젝트는 「시작-종료」 칸이 아니라 시작일 칸(project_edate)으로 견준다(검토 12-17) | scripts/syncMerge.ts markDuplicates |
| 2026-12-17 | R-02 | 구버전 자료 확인표 어긋남은 `app_cafe24_check`에 적고 다시 넣을 때까지 회차마다 경고. 가져오기는 멈추지 않음(가정, 보고서에 밝힘) | scripts/cafe24.ts, sql/022_cafe24_check.sql |
| 2026-12-17 | R-03 | `setup-gcp.sh`의 `REIMPORT=1`을 없앤다. 이미 있는 DB를 덤프로 다시 덮는 길은 전환 하나(사용자 선택) | deploy/setup-gcp.sh |
| 2026-12-17 | R-28·X-03·X-08 | 프로젝트 승인 네 칸은 묶음, 페이먼트 한 장과 그 견적 줄들의 상태는 한 덩어리로 가져온다(지운 페이먼트 포함, 검토 12-17) | scripts/syncMerge.ts |
| 2026-12-17 | X-11 | 멈춘 전환을 다시 예약할 때는 그때 버킷의 가장 새 자료로 한다(가정, 보고서에 밝힘) | src/lib/cutover.ts cutoverRef |
| 2026-12-17 | X-13·X-14 | 배포 스크립트의 「있는가」는 없음·조회 실패를 가린다(`gexists`). 자동 배포는 가져오기 작업을 갱신한 뒤에 접속을 넘긴다 | deploy/common.sh, .github/workflows/deploy-intranet.yml |
| 2026-12-17 | 검토 12-17 | 전환의 비밀번호 비교 기준은 지문 표(`app_cutover_pass`, SHA-256만): 직원마다 지금 해시가 반영한 값을 적는다(처음 시도 때 적고, 다시 할 때 없는 직원만 채우고, 맞출 때마다 해시와 함께 한 번에 고친다). 멈춘 전환을 새 자료로 다시 해도 그 사이 예전 인트라넷에서 바꾼 비밀번호를 맞춘다 | scripts/sync-job.ts, sql/023_cutover_pass.sql |
| 2026-12-17 | 검토 12-17 | 가져오기가 지울 때도 페이먼트·견적 줄 덩어리의 남는 쪽을 따른다(남는 쪽이 가리키는 짝은 지우지 않고 「삭제안함」) | scripts/syncMerge.ts pairing |
| 2026-12-17 | 재점검 R-05 | 위 12-17 항목 번호를 점검 보고서(증상만 덮은 코드 전수조사) 번호에 맞춰 고침(8곳). 내용은 그대로 | docs/decisions.md |
| 2026-12-17 | 재점검 R-01 | 새로 저장하는 비용 분류 검사는 `cateChoiceNote`(순수 판 `cateChoiceProblem`) 하나. 대분류가 분류표에 있는가, 고른 소분류가 그 대분류 아래 것인가, 사용 중지인가를 사전 견적·페이먼트 표 새 줄·줄 수정·법인카드가 같이 본다. 고치는 내역에 이미 적힌 짝은 그대로 둘 수 있다 | src/lib/repo/masters.ts, (app)/projects/lineActions.ts, (app)/cards/actions.ts, tests/cate-stop.test.ts |
| 2026-12-17 | 재점검 R-04 | 보이고 셈하는 계산서 합계는 늘 줄 금액의 합(`invoiceTotalOf`, SQL 짝 `invoiceTotalSql`). 저장된 합계 칸은 줄 금액이 없는 옛 자료에서만 쓴다. 목록 칸·검색(발행/미발행)·정렬·합계·대조표 「시스템」·두 기준 매출이 같은 숫자를 본다. 저장된 합계 숫자는 고치지 않는다(G1-07 결정 그대로) | src/lib/invoices.ts, src/lib/carryRules.ts, src/lib/repo/projects.ts, tests/invoice-total.test.ts |
| 2026-12-17 | X-04, 결정 | 페이먼트 팀장 결재·승인 취소(반려)·열람은 늘 「지금 팀장」(작성자 팀의 지금 팀장, 작성자 계정이 없으면 프로젝트 담당 팀 팀장)만 한다. 작성자가 승인 전에 다른 팀으로 옮겨 그 프로젝트를 볼 수 없으면 프로젝트 담당 팀의 지금 팀장이 결재한다(roles.approverSubteam, 사용자 결정). 팀장 결재 칸(REQ_MANAGER_ID)의 예전 팀장은 기록일 뿐이다. 지금 팀장이 없으면 「팀장 없음」으로 멈추고 관리팀 결재 대기 「팀장이 없어 멈춘 페이먼트」에 보인다 | src/lib/roles.ts, src/lib/rules.ts, src/lib/repo/payments.ts, (app)/payments/actions.ts, (app)/inbox/load.ts, (app)/inbox/parts.tsx, (app)/payments/page.tsx, tests/rules.test.ts, tests/payment-scope.test.ts |
| 2026-12-17 | X-02 | 페이먼트 승인은 결재자가 본 내용의 지문이 지금과 같을 때만 받는다. 지문에는 따로 둔 받을 계좌·공급가·세액·지급희망일 사유가 들어간다(paymentTables 의 body). 빈 지문은 「같음」이 아니다(저장·승인 모두 sameVer 하나) | src/lib/paymentTables.ts, src/lib/repo/payments.ts, src/lib/ver.ts, src/lib/action.ts, tests/payment-body.test.ts, tests/db-flow.test.ts |
| 2026-12-17 | X-01 | 받을 곳 규칙(확인된 등록 계좌만)은 accounts.payeesOf 하나를 요청서 화면과 저장 서버가 같이 쓴다. 저장은 줄을 잠근 뒤 화면이 받을 곳을 고른 업체(_payee_company)와 줄의 업체가 같을 때만 받는다(새 페이먼트도). 화면 지문(_ver) 비교도 잠금 안에서 한다 | src/lib/repo/accounts.ts, src/lib/repo/payments.ts, (app)/payments/actions.ts, (app)/payments/request/page.tsx, tests/db-flow.test.ts, tests/account-check.test.ts |
| 2026-12-17 | X-05, 결정 | 「등록 계좌와 다름」은 은행(표준 이름)+계좌번호(숫자)로 견준다. 은행·번호가 같고 예금주만 다르면 「예금주 다름」. 둘 다 표시만 한다. 판단은 bankAccount.matchAccount 하나 | src/lib/bankAccount.ts, src/lib/repo/accounts.ts, src/components/AccountDiff.tsx, tests/account-check.test.ts |
| 2026-12-17 | X-06 | 세액이 없는 세금 구분은 세액도 0이어야 저장된다 | src/lib/taxFormula.ts, tests/pay-amount.test.ts |
| 2026-12-17 | X-07 | 프로젝트 팀장·관리팀·대표 승인은 결재자가 본 내용(프로젝트 칸 + 견적 줄, 승인 상태·줄 페이먼트 상태는 뺌)의 지문이 지금과 같을 때만 받는다 | src/lib/repo/projects.ts, (app)/projects/actions.ts, (app)/projects/page.tsx, (app)/inbox/parts.tsx, tests/db-flow.test.ts |
| 2026-12-17 | X-16 | DB 흐름 시험은 화면과 같은 확인을 거친다: 시험 직원·팀장을 직원 표에 넣고, 받을 업체를 등록하고, 승인은 본 내용 지문을 보낸다 | tests/db-flow.test.ts, tests/carry.test.ts |
| 2026-12-16 | B-05 | 팀 칸이 「경영관리」인 계정도 승인처럼 삭제할 수 있다(권한은 팀 칸 기준) | src/lib/rules.ts, tests/rules.test.ts |
| 2026-12-16 | C-03 | 예전 인트라넷에 칸이 새로 생겨도 새 인트라넷에서 고친 칸은 덮지 않는다 | scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-16 | C-04 | 기준 올리기는 한꺼번에 바뀐다: 옛 기준 표는 남지 않고 새 덤프 표만 있다 | scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-16 | D-05, E-17 | 금액 보이기(쉼표·원·빈 값)는 한 벌로 모은다 | src/lib/money.ts, tests/money.test.ts |
| 2026-12-10 | S-01 | 세금 구분 이름을 바꿔도 예전 이름으로 적힌 페이먼트가 같은 식을 쓴다 | src/lib/taxFormula.ts, tests/year-setting.test.ts |
| 2026-12-10 | S-02 | 「실행가와 다름」은 세금 식을 바꾸기 전에 적어 둔 금액과 견준다 | tests/year-setting.test.ts |
| 2026-12-10 | S-03 | 팀 이름을 바꾸면 그 이름을 적어 둔 칸도 함께 바뀐다 | (app)/settings/actions.ts, tests/year-setting.test.ts |
| 2026-12-10 | S-04 | 분류 이름을 바꾸면 그 이름을 적어 둔 칸도 함께 바뀐다 | tests/year-setting.test.ts |
| 2026-12-10 | S-05, V-02 | 설정 기본값은 한 곳에서 채운다 | src/lib/settingsRules.ts, tests/year-setting.test.ts |
| 2026-12-10 | Y-02, Y-03 | 프로젝트의 해는 행사 시작일, 시작일이 없으면 번호 앞 두 자리 | src/lib/dates.ts, tests/year-setting.test.ts |
| 2026-12-17 | G2-01, G6-04 | 계산서를 읽고 쓰는 곳은 invoices.ts 하나(빈 값·옛 모양 맞춤 포함) | src/lib/invoices.ts, tests/root-cause-d.test.ts |
| 2026-12-17 | G2-06 | 저장된 금액 읽기는 toInt·won·sqlMoney가 같은 규칙 | src/lib/money.ts, tests/root-cause-d.test.ts |
| 2026-12-17 | G3-02 | 프로젝트 번호 떼기는 가져오기 SQL과 같은 규칙 | src/lib/projectCode.ts, tests/root-cause-d.test.ts |
| 2026-12-17 | G3-04 | 비용 분류는 고정 번호로 가리킨다 | tests/root-cause-d.test.ts |
| 2026-12-17 | G6-03 | 세금 식을 읽을 수 없으면 계산하지 않고 막는다 | src/lib/taxFormula.ts, tests/pay-amount.test.ts |
| 2026-12-17 | G6-05 | 보낸 메일 기록을 읽지 못하면 「보낸 메일 없음」과 구분해 화면에 알린다 | (app)/settings/page.tsx |
| 2026-12-17 | G6-07 | 시험 준비가 실패하면 시험도 실패한다(실패를 삼키지 않음) | tests/carry.test.ts |
| 2026-12-17 | PR 51 | 페이먼트 지급 금액 칸은 「공급가 ± 세액」으로 계산되는 읽기 전용. 보유 법인카드 번호를 바꾸면 승인 끝난 프로젝트의 사용 내역은 예전 번호로 남고, 남긴 건수를 알린다 | (app)/payments/, (app)/cards/, tests/manual-1217.test.ts |
| 2026-12-17 | X-09 | 업체 계좌 자동 나누기는 읽어 둔 옛 칸이 아직 그 값일 때만 쓴다(그 사이 직원이 고친 계좌를 덮지 않음) | src/lib/repo/accounts.ts, tests/bank-account.test.ts |
| 2026-12-17 | X-10 | 전환이 옛 표를 바꾸기 전에 멈추면 떠 둔 업체 계좌 사본도 버린다 | scripts/sync-job.ts |
| 2026-12-17 | X-12 | 전환 전 검사는 읽기만 한다. 운영 표에 처음 쓰는 일은 백업 뒤 | scripts/sync-job.ts |
| 2026-12-17 | X-15 | 전환 예약과 이미 들어온 저장 요청 사이의 틈은 고치지 않는다(PR 54 스레드 판단: 전환은 예약 화면에 보인 자료 그대로 하고 뒤에 들어온 자료는 실패로 멈춤) | src/lib/cutover.ts |
| 2026-12-17 | K1-03, 결정 | 「예금주 다름」은 확인된 계좌(usableAccount)와만 견준다 | src/lib/repo/accounts.ts, tests/account-check.test.ts |
| 2026-12-17 | K2-01, 결정 | 병행 기간(전환 전)에는 팀 이름 바꾸기를 막는다. 예전 인트라넷이 옛 이름으로 다시 들여오기 때문 | src/lib/settingsRules.ts, (app)/settings/actions.ts |
| 2026-12-17 | K2-02 | 프로젝트·페이먼트·카드의 팀 칸은 직원의 세부 팀에서 teamOfSubteam으로 정한다(화면마다 따로 읽지 않음) | src/lib/roles.ts, src/lib/repo/projects.ts, src/lib/repo/payments.ts |
| 2026-12-17 | K2-05 | 행사일 두 칸(project_date·project_edate)은 가져오기에서 한 묶음 | scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-17 | K3-17 | 팀 이름 비교는 nameKey·sameName(JS)과 teamNameSql(SQL) 짝으로만 | src/lib/roles.ts, src/lib/flags.ts, tests/role-sql.test.ts |
| 2026-12-17 | K3-18 | 목록 열람 범위 SQL은 roleSql 도우미만 쓴다 | src/lib/roleSql.ts |
| 2026-12-17 | K3-19 | 팀장 찾기·결재 팀은 roles.ts 한 곳 | src/lib/roles.ts, src/lib/roleSql.ts, tests/payment-scope.test.ts |
| 2026-12-17 | K3-20 | 팀장 지정 검사(claimSql)·팀장 목록은 members.ts 한 곳 | src/lib/repo/members.ts, tests/year-setting.test.ts |
| 2026-12-17 | K3-21 | 이름 복사 판정(copyIsSql)과 카드 번호 바꾸기는 masters.ts 한 곳 | src/lib/repo/masters.ts, tests/manual-1217.test.ts |
| 2026-12-17 | K3-23 | 카드 종류·「팀 없음」 값은 cardKinds·roles 상수 하나(관리자 복구 스크립트 포함) | src/lib/cardKinds.ts, src/lib/roles.ts, scripts/recover-admin.ts |
| 2026-12-17 | K5-01 | 예전 인트라넷에서 지운 프로젝트도 화면 삭제 규칙(projectChildBlockSql) 하나로: 페이먼트·법인카드가 있거나 승인요청 뒤 견적 줄이 있으면 남기고 「삭제안함」 기록. 프로젝트 표는 가져오기 맨 끝 | src/lib/rules.ts, scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-17 | K5-02, 결정 | 전환 때 한 번 정리하는 칸을 옛 값이 여러 벌인 칸 전부로 넓힌다(줄 상태·공통·PO·팀·국·결재 역할·아이디·줄 번호) | src/lib/legacyNormalize.ts, scripts/sync-job.ts, tests/legacy-normalize.test.ts |
| 2026-12-17 | K4-01, K4-02, K4-05 | 배포 이름·계정·비밀·풀 이름은 deploy/config.env 한 곳. 스크립트·자동 배포·README는 변수로만 쓴다 | deploy/config.env, deploy/common.sh, .github/workflows/deploy-intranet.yml, tests/deploy-config.test.ts |
| 2026-12-17 | K4-03 | 이미 실행한 sql 파일은 문장 지문(app_migration.sha)으로 잠근다. 바뀌면 아무것도 실행하지 않고 멈춘다 | src/lib/schema.ts, sql/051_migration_sha.sql, tests/schema-lock.test.ts |
| 2026-12-17 | K4-04 | DB 접속 설정은 connectionOptions 하나(앱·가져오기·cafe24·시험) | src/lib/db.ts, tests/db-helper.test.ts |
| 2026-12-17 | K6-04 | DB 시험은 tests/dbUp.ts로 DB가 있는지 보고, 단언 없는 시험은 실패(requireAssertions) | tests/dbUp.ts, vitest.config.ts, tests/db-helper.test.ts |
| 2026-12-17 | K6-05 | 정렬·열람 시험은 시험 전용 자료로 기대값 표를 두고 견준다 | tests/sort.test.ts, tests/payment-scope.test.ts |
| 2026-12-17 | K6-06 | 페이지·서버 동작마다 권한 수준을 표로 두고 전수 비교 | tests/page-guard.test.ts |
| 2026-12-17 | K6-07, K7-02 | 시험 이름·코드 주석의 번호는 이 표에 있어야 한다 | tests/decision-numbers.test.ts |
| 2026-12-17 | K7-03 | README는 규칙을 다시 적지 않고 이 표의 번호와 코드 함수를 가리킨다. 표·파일 개수 같은 숫자는 적지 않는다 | README.md, tests/decision-numbers.test.ts |
| 2026-12-17 | K7-04 | 결재 지문에 넣는 따로 둔 페이먼트 내용(body_*)도 verOf처럼 칸마다 JSON 배열로 읽는다(구분 글자 잇기 없음) | src/lib/repo/payments.ts, tests/fingerprint-join.test.ts |
| 2026-12-17 | K8-06, G7-04 | CSS에 뒤에서 덮이는 앞 선언을 두지 않는다(묶음 공통 값 뒤 한 선택자만 좁혀 바꾸기만 허용). 화면 계산 값은 고치기 전과 같다 | src/app/globals.css, tests/css-dup.test.ts |
| 2026-12-17 | K8-07 | 저장 실패 뒤 적던 내용 되살리기는 시간 간격 대신 화면이 바뀔 때마다(MutationObserver) 채우고, 칸이 모두 채워지거나 사용자가 누르면 멈춘다. 화면 코드의 시간 짐작은 허용 목록만 | src/components/FormKeeper.tsx, tests/timer-allowlist.test.ts |
| 2026-12-17 | K1-06, 결정 | 저장된 세금 구분을 읽지 못한 동안은 페이먼트 저장·승인요청을 막는다(기본 세율로 셈한 금액이 남지 않게). 화면은 저장 단추 대신 까닭을 보인다. 서버·화면 모두 settingsRules.taxSaveBlock 하나 | src/lib/settingsRules.ts, (app)/payments/actions.ts, (app)/payments/request/page.tsx, tests/settings.test.ts |
| 2026-12-17 | K1-05, 결정 | 「조정 줄(지급 없음)」: 끝난 지급·비용을 바로잡는 줄. 플러스·마이너스 모두, 줄 등록 때 「조정」을 고른다. 실행가가 마이너스인 줄은 고르지 않아도(옛 자료 포함) 조정 줄. 합계·이익에는 들어가고 페이먼트로 올리지 않는다(페이먼트 칸 「조정」, 선택 상자 없음). 조정 줄은 비고(사유)를 꼭 적는다(사유 없는 옛 마이너스 줄은 고쳐 저장할 때부터). 페이먼트에 묶인 줄은 조정 줄로 바꿀 수 없다. 판단은 rules.lineStatusOf/lineStatusSql·adjustReasonProblem 하나 | src/lib/rules.ts, src/lib/repo/lines.ts, (app)/projects/lineActions.ts, src/components/LineCells.tsx, tests/root-cause-a.test.ts, tests/action-checks.test.ts |
| 2026-12-17 | K1-05, 결정 | 관리팀·대표 승인으로 잠긴 프로젝트에도 관리팀은 조정 줄을 더할 수 있다(다른 줄은 잠금 유지). rules.canAddLine | src/lib/rules.ts, (app)/projects/lineActions.ts, (app)/projects/[id]/lines/page.tsx |
| 2026-12-17 | K1-05 | 페이먼트의 공급가·세액도 지급 금액처럼 0 이상만 받는다(마이너스 지급은 조정 줄로) | (app)/payments/actions.ts, src/components/TaxMoney.tsx |
| 2026-12-17 | K8-04 | 줄 상태(페이먼트등록·조정·반려 등) 판단은 rules.lineStatusOf 와 SQL 짝 lineStatusSql 하나. 짝 시험이 둘이 같은지 본다 | src/lib/rules.ts, tests/root-cause-a.test.ts |
| 2026-12-17 | K6-03 | 저장 서버 검사(예금주·세액·지급 금액·팀장 없음·조정 사유·잠금)는 화면을 거치지 않고 저장 함수를 바로 불러 시험한다 | tests/action-checks.test.ts |
| 2026-12-17 | K8-01 | 「팀장 없음」 안내는 결재할 팀 이름을 말한다(짐작한 「작성자 팀」이 아님). 페이먼트의 결재할 팀은 지금 팀장과 같은 식(repo APPROVER_TEAM_SQL = roles.approverSubteam). 문구는 rules.noLeaderText 한 벌 | src/lib/rules.ts, src/lib/repo/payments.ts, (app)/inbox/parts.tsx, (app)/payments/page.tsx, (app)/payments/request/page.tsx, tests/payment-scope.test.ts, tests/no-bypass.test.ts |
| 2026-12-17 | K8-05 | 페이먼트 표(목록·결재 대기)의 칸은 components/PayCells 한 벌로 그린다(행사명 [번호]·행사일 두 줄·금액 칸이 같게). 반려 이름표는 rules.PAYMENT_ACTION_LABEL·rejectLabel 한 곳 | src/components/PayCells.tsx, src/lib/rules.ts, src/lib/mail.ts, tests/no-bypass.test.ts |
| 2026-12-17 | K1-05 (독립 검토) | 줄이 페이먼트에 묶였는지는 줄 상태 칸이 아니라 페이먼트의 줄 번호 칸으로 본다. 예전 인트라넷 자료엔 팀장 승인까지 난 페이먼트에 묶였는데 줄 상태가 '페이먼트등록'인 줄이 있다. rules.lineStateOf(줄, 페이먼트)가 그런 줄을 그 페이먼트의 결재 단계로 읽고, lineEditable 은 묶인 페이먼트를 꼭 받는다(승인 난 페이먼트의 줄은 상태 칸과 상관없이 잠금). 묶인 줄은 조정 줄이 아니고, 줄 저장(lines.OPEN_STATUS_SET)도 묶인 줄의 상태를 바꾸지 않는다(lineBoundSql) | src/lib/rules.ts, src/lib/repo/lines.ts, src/lib/repo/payments.ts, src/lib/repo/lineLock.ts, (app)/projects/lineActions.ts, (app)/projects/[id]/lines/page.tsx, (app)/projects/[id]/quotation/page.tsx, tests/rules.test.ts, tests/action-checks.test.ts, tests/no-bypass.test.ts |
| 2026-12-17 | K1-05 (독립 검토) | 페이먼트 진행 상태 칸(PAY_STATUS)은 rules.payStatusKind(SQL 짝 payStatusKindSql)로만 읽는다: Y 올림, R 반려, 그 밖(빈 값·N·공백)은 아직 안 올림. 가져오기의 결재 변경 기록이 빈 값 → N 을 「예전 인트라넷에서 바뀜」으로 적던 것을 고침 | src/lib/rules.ts, scripts/syncMerge.ts, (app)/payments/actions.ts, tests/root-cause-a.test.ts, tests/sync-merge.test.ts, tests/no-bypass.test.ts |
| 2026-12-17 | K1-01, 결정 | 관리팀만 승인한 옛 페이먼트(팀장 칸은 비고 관리팀 칸만 Y)는 「올라온 건으로 본다」. 대표 승인 전이고 반려·임시저장이 아니면 누군가 결재할 수 있다(막힌 상태 없음) | src/lib/rules.ts, tests/rules.test.ts |
| 2026-12-17 | K1-02, 결정 | 팀장 결재란도 관리팀·대표 칸과 같은 규칙: 이름 칸이 비면 결재 칸의 사람으로 짐작하지 않고 「예전 인트라넷 승인」으로 적는다 | src/lib/repo/payments.ts, tests/audit-1216.test.ts |
| 2026-12-17 | K1-07 | 줄 상태는 누른 동작이 아니라 승인이 어디까지 끝났나로 정한다(팀장 → 관리팀이든 관리팀 → 팀장이든 같은 처지면 같은 상태). rules.approvalLineStatus | src/lib/rules.ts, tests/rules.test.ts |
| 2026-12-17 | K2-03 | 프로젝트 저장(updateProject)이 바꾸는 칸은 한 목록(UPDATE_COLS)이고, 결재 지문도 그 목록을 따라간다 | src/lib/repo/projects.ts, tests/payment-body.test.ts |
| 2026-12-17 | K2-04 | 페이먼트 결재 지문에 묶인 견적 줄의 지금 내용(lines.LINE_BODY)을 넣는다. 결재자가 본 뒤 줄 실행가·업체가 바뀌면 승인을 받지 않는다 | src/lib/repo/payments.ts, src/lib/repo/lines.ts, tests/payment-body.test.ts |
| 2026-12-17 | K3-01 | 페이먼트가 결재의 어느 단계에 있나는 rules.paymentStage(SQL 짝 paymentStageSql) 하나: 목록 결재 칸·결재 구분 검색·정렬·요청서 담당 칸 | src/lib/rules.ts, src/lib/repo/payments.ts |
| 2026-12-17 | K3-02 | 결재 대기함은 세 단계 「내 결재」 목록을 SQL 한 번으로 합친다(다시 읽어 거르지 않음) | src/lib/repo/payments.ts, (app)/inbox/load.ts, tests/payment-scope.test.ts |
| 2026-12-17 | K3-03 | 프로젝트가 지금 어느 승인을 기다리나는 rules.projectWaits 하나: 승인 단추·결재 대기·승인 저장·「팀장 없음」 | src/lib/rules.ts, src/lib/repo/projects.ts, (app)/inbox/load.ts, tests/payment-scope.test.ts |
| 2026-12-17 | K3-04 | 결재 동작의 화면 이름은 rules.PAYMENT_ACTION_LABEL 한 곳(단추·요청서 결재 기록·변경 기록) | src/lib/rules.ts |
| 2026-12-17 | K3-05 | 「페이먼트를 올렸나」는 rules.paymentRequested 와 SQL 짝 paymentRequestedSql 하나(화면 권한과 가져온 뒤 정리가 같은 뜻) | src/lib/rules.ts, scripts/syncMerge.ts |
| 2026-12-17 | K3-06 | 법인카드 줄은 페이먼트 결재로 상태가 바뀌지 않는다(옛 페이먼트의 줄 번호 목록에 섞여 있어도 늘 뺀다) | src/lib/repo/lines.ts |
| 2026-12-17 | K3-07 | 승인 칸의 Y 판단은 flags.yes·yesSql·notYesSql 로만. projectRequestedSql 은 PROJECT_REQUEST_FLAGS 로 만든다 | src/lib/rules.ts, src/lib/flags.ts, tests/no-bypass.test.ts |
| 2026-12-17 | K3-10 | 페이먼트에 묶인 줄의 지금 실행가 합계는 rules.linkedExecSum 하나(지운 줄이 있으면 없음, 같은 번호는 한 번). 목록·요청서·세금 식 바꾸기 전 적어 두기가 같이 쓴다 | src/lib/rules.ts, (app)/payments/request/page.tsx, tests/rules.test.ts, tests/year-setting.test.ts |
| 2026-12-17 | K3-22 | 페이먼트의 견적 줄 번호 목록(quo_num) 읽기는 rules.parseQuoNums 와 SQL 짝 quoNumHasSql·firstQuoNumSql 하나 | src/lib/rules.ts, scripts/syncMerge.ts, tests/root-cause-a.test.ts |
| 2026-12-17 | K5-03 | 가져오기가 예전 인트라넷에서 바뀐 결재 칸을 받으면 결재 기록에 「예전 인트라넷에서 바뀜」을 남기고, 그 뒤엔 앞 결재자 이름을 쓰지 않는다 | scripts/syncMerge.ts, src/lib/rules.ts, src/lib/repo/payments.ts, tests/audit-1216.test.ts |
| 2026-12-17 | K6-01 | 비켜 가기 금지 검사: 공통 규칙을 다른 파일에서 다시 짜지 못하게 글자 검사로 막는다 | tests/no-bypass.test.ts |
| 2026-12-17 | K8-03 | 페이먼트 요청서의 작성자는 새로 쓰면 나, 저장된 요청서는 작성자 칸의 사람. 작성자 칸이 빈 옛 요청서를 여는 사람으로 채우지 않는다 | (app)/payments/request/page.tsx |
| 2026-12-17 | K3-08 | 세금 식 바뀜 판단은 이름으로: 페이먼트에 적힌 이름마다 바꾸기 전·뒤 식(이름·옛 이름·기본표 순서로 찾은 것)을 견준다. 이름을 바꾸며 옛 이름으로 새 구분을 만들어도 「바뀜」으로 잡는다 | src/lib/taxFormula.ts(taxCalcChanged), (app)/settings/actions.ts, tests/year-setting.test.ts |
| 2026-12-17 | K3-09 | 저장된 지급 금액은 서버가 `money.storedAmount`로 읽어 숫자로 넘긴다(화면 부품은 글자를 다시 읽지 않음). 「1,095,000원」「₩1,095,000」도 같은 숫자 | src/lib/payAmount.ts, src/components/TaxMoney.tsx |
| 2026-12-17 | K3-11 | 계산서 줄 칸의 「비었음」은 JS(readInvoices)와 SQL(invoiceEmptySql)이 같은 규칙: 공백 아닌 글자가 든 원소가 하나도 없음([null]·탭도 빈 것). 발행일만 남은 옛 자료를 읽고 저장해도 발행일이 남는다 | src/lib/invoices.ts, tests/invoice-total.test.ts |
| 2026-12-17 | K3-12 | 계산서 줄의 「선수금」 표시는 서버가 `advanceFlags`로 정해 넘긴다(부품은 연도를 읽지 않음). 선수금 합(advanceOf)은 표시된 줄 금액 합 | src/lib/carryRules.ts, src/components/InvoiceRows.tsx |
| 2026-12-17 | K1-04 결정 | 수정 화면 「미발행」은 이월 후보와 같은 기준(그 해 말까지 발행분, 이월됐으면 이월된 해)이고 화면에 기준을 적는다. 해를 모르는 프로젝트는 전체 | src/lib/carryRules.ts(carryGap), (app)/projects/ProjectForm.tsx, (app)/projects/carry/page.tsx |
| 2026-12-17 | K3-13, K3-14 | 수량·일수 빈칸은 1(countInput). 줄 견적가·차익은 lineAmounts 하나(미리보기 previewAmounts·저장·카드·복사), 합계는 lineTotals와 SQL 짝 lineSumSql. 프로젝트 복사는 견적가를 단가×수량×일수로 다시 계산(옛 줄의 어긋난 견적가를 옮기지 않음). 표에서 고친 줄의 수량·일수를 비우면 이제 0이 아니라 1로 저장(가정) | src/lib/rules.ts, (app)/projects/lineActions.ts, src/lib/repo/projects.ts, src/lib/repo/lines.ts, src/lib/repo/ledger.ts, src/lib/repo/carry.ts, src/lib/repo/cards.ts |
| 2026-12-17 | K3-15 | 해 범위(1990~2100)는 dates.ts 한 곳: 날짜 읽기·년도 칸·이월 상한(2100년 다음 해로는 이월 안 됨)·카드 사용일 해·가져오기 번호 판단이 같이 쓴다. 프로젝트의 해 SQL은 번호 앞 탭도 지운다 | src/lib/dates.ts(yearOfDate·yearOfDateSql), src/lib/repo/extraTables.ts, src/lib/settingsRules.ts, src/lib/repo/cards.ts, scripts/syncMerge.ts |
| 2026-12-17 | K3-16 | 반려 메일 금액·날짜는 화면 표기(won·showDate), 설정 화면 해는 kstYear, 계산서·카드 금액 상한은 money.ts 상수(MAX_INVOICE·MAX_CARD) | src/lib/mail.ts, (app)/settings/page.tsx, (app)/projects/actions.ts, (app)/cards/actions.ts |
| 2026-12-17 | K2-06 | 확정 공급가·세액(app_payment_amount)에 저장할 때의 지급 금액·세금 구분을 같이 적는다(sql/024, 이미 있는 줄은 지금 값으로 채움 — 가정). 지금 페이먼트와 다르면 읽지 않고(paymentAmount) 가져온 뒤 정리에서 지운다. 판단은 paymentTables.amountMatchSql 하나 | sql/024_payment_amount_match.sql, src/lib/repo/payments.ts, scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-17 | K8-02 | 인쇄본은 저장된 업체 이름·계좌 한 묶음만 쓴다. 업체가 바뀐 저장 전 화면에서는 인쇄하지 않는다(다른 분야 X-01부터 단추를 숨기지 않고 「저장 뒤 인쇄」로 막음) | (app)/payments/request/page.tsx |
| 2026-12-17 | K6-01, K6-02(돈) | 돈·해 계산의 비켜 가기 금지 표(tests/no-bypass-money.test.ts)와 JS·SQL 짝 시험(tests/money-pairs.test.ts: 줄 합계·줄 견적가·날짜의 해·프로젝트의 해, 계산서 빈 값은 invoice-total) | tests/ |
| 2026-12-17 | 다른 분야 S-01, 결정 | 예전 서버가 올린 덤프는 그대로 실행하지 않고 허용 목록으로 거른 것만 가져온다(예전 표 만들기·값 넣기·정해진 SET만, DB 이름은 받는 쪽으로). 받지 않는 문장이 있으면 그 회차를 통째로 멈춘다. 처음 설치도 같은 규칙 | scripts/dumpGuard.ts, scripts/sync-job.ts, scripts/guard-dump.ts, deploy/setup-gcp.sh, tests/dump-guard.test.ts |
| 2026-12-17 | 다른 분야 O-02, 결정 | 예전 서버 자료가 평일(한국 날짜 월~금) 24시간 넘게 안 오면 「멈춘 것 같음」(공휴일 헛경고 감수). 작업 기록 `[sync] 경고:`, 실패는 `[sync] 실패:` | src/lib/syncDump.ts, scripts/sync-job.ts, (app)/settings/sync/page.tsx, tests/after-cutover.test.ts |
| 2026-12-17 | 다른 분야 C-01, 결정 | 전환 직후 옛 표 사진을 30일 남기고, 설정 화면 「전환 뒤 바뀐 것」이 표별 줄 전체(추가·수정·삭제, 수정은 칸마다 전후 값)를 보이고 엑셀(CSV)로 준다. 비밀번호 칸은 가린다 | src/lib/afterCutover.ts, src/lib/legacyTables.ts, (app)/settings/sync/after-cutover/, tests/after-cutover.test.ts, tests/page-guard.test.ts |
| 2026-12-17 | 다른 분야 C-02, 결정 | 전환 뒤 30일은 예전 서버 보내기·자동 가져오기 작업을 그대로 두고, 예전 쪽에 입력이 들어오면(전환에 쓴 자료와 줄 단위로 다르면) 화면·작업 기록에 경고. 운영 DB는 바꾸지 않는다. 전환은 더 이상 작업을 끄지 않는다. 마지막 로그인 시각(enter_date)처럼 로그인만 해도 바뀌는 칸은 견주지 않는다(legacyTables.LOCAL_ONLY_COLS 한 곳, 바뀐 것만 가져오기와 같이) | scripts/sync-job.ts, src/lib/legacyTables.ts, src/lib/cutover.ts, sql/060_cutover_after.sql, deploy/cutover.sh |
| 2026-12-17 | 다른 분야 C-03 | 전환 당일 사람이 할 일 점검표(7일 전·1일 전·당일·30일) | docs/cutover-day.md |
| 2026-12-17 | 다른 분야 C-04 | 전환 대조표: 전환에 쓴 예전 인트라넷 자료와 전환 뒤(예전 자료·구버전 자료 따로) 표별 건수·금액 합계를 적어 화면에 보인다 | src/lib/afterCutover.ts, scripts/sync-job.ts, (app)/settings/sync/page.tsx |
| 2026-12-17 | 다른 분야 V-02, 결정 | 전환 30일 뒤 정리(stop-sync.sh → 작업 CLOSE_ROLLBACK=1): 사진·예전 자료 사본 DB와 버킷의 예전 덤프(평문 비밀번호)를 지우고 변경 기록에 한 줄. 30일 전이거나 예전 쪽 입력 경고가 남으면 「정리」를 적어야 한다 | scripts/sync-job.ts, deploy/stop-sync.sh |
| 2026-12-17 | 다른 분야 C-01 | 「예전 인트라넷 표」 규칙(app_ 아닌 표, 로그인 세션 제외)·표 이름·돈 칸·가릴 칸은 legacyTables 한 곳(가져오기·덤프 거르기·전환 뒤 화면이 함께) | src/lib/legacyTables.ts, scripts/syncMerge.ts, scripts/dumpGuard.ts |
| 2026-12-17 | 다른 분야 I-01 | 고치는 저장은 모두 「줄을 잠그고(SELECT … FOR UPDATE) 그 안에서 화면 지문을 다시 비교」하는 공통 함수 `lockFresh`(설정은 `checkSeen`)로만 한다. 잠그기 전 비교(`checkVer`)는 없앴다. 저장하는 칸은 지문 칸 목록(PROJECT_VER·CARD_VER 등)에 있거나 따라 바뀌는 칸이어야 한다 | src/lib/fresh.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts, tests/fresh.test.ts |
| 2026-12-17 | 다른 분야 I-02 | 고치는 화면은 모두 화면 지문(_ver)을 보낸다: 업체·클라이언트·직원·설정(묶음마다 따로, 설정 이름 잠금 안에서)·회계 원장 대조표(줄마다 `ledgerSig`, 삭제도). 그사이 다른 사람이 고쳤으면 아무것도 저장하지 않고 다시 열라고 한다 | src/lib/repo/masters.ts, src/lib/repo/members.ts, src/lib/settings.ts, src/lib/settingsRules.ts, src/lib/repo/ledger.ts, tests/fresh.test.ts |
| 2026-12-17 | 다른 분야 I-03 | 업체+계좌, 직원+비밀번호, 직원 삭제(직원·권한·로그인 끊기), 설정 저장은 한 묶음(트랜잭션)으로 저장하고, 변경 기록도 같은 묶음 안에서 적는다. 중간에 실패하면 아무것도 남지 않는다 | src/lib/repo/masters.ts, src/lib/repo/members.ts, src/lib/settings.ts, tests/fresh.test.ts |
| 2026-12-17 | 다른 분야 I-04 | 페이먼트에 묶은 견적 줄은 연결 표(app_payment_line)로만 읽고, 새 인트라넷은 setPaymentLines 한 곳에서 표와 옛 칸(quo_num)을 같이 적는다. 예전 인트라넷 자료가 들어오면(가져오기·cafe24·전환·배포) 옛 칸에서 표를 다시 맞춘다. 전환이 끝나면 DB 장치를 건다: 직원 아이디·클라이언트 코드 겹침 금지, app_ 표의 연결(부모가 지워지면 같이 지움, 페이먼트가 쓰는 견적 줄은 못 지움). 옛 칸이 지워진 줄을 가리키면 연결 표에도 그대로 이어(실행가 합계 「없음」 규칙 K3-10 유지) 「줄은 못 지움」 장치만 미루고 알린다. 다시 전환할 땐 먼저 뺀다. 줄 목록 읽기(목록 합계·줄 상태·결재 지문·이 줄의 페이먼트)는 모두 연결 표로 하고, K3-22의 parseQuoNums·quoNumHasSql 은 옛 칸을 다루는 곳(가져오기 비교·연결 표 맞추기·옛 값 정리)만 쓴다. 아이디·코드가 겹쳐 있으면 전환은 끝내고 겹친 것만 안내에 적으며, 고치면 다음 회차에 자동으로 걸린다(사용자 결정 12-17 21:14) | src/lib/constraints.ts, src/lib/repo/paymentLines.ts, sql/052_payment_line.sql, scripts/sync-job.ts, tests/constraints.test.ts, tests/payment-lines.test.ts |
| 2026-12-17 | 다른 분야 A-01 | 화면의 금액 칸은 AmountInput 하나로 만든다(칸이 값을 쥐면 MoneyInput). 적는 대로 쉼표를 넣어도 커서는 적던 자리에 남고, 쉼표 옆에서 지우면 그 옆 숫자를 지운다(lib/money editAmount). 마이너스 칸은 모두 같은 글자판 규칙 | src/components/AmountInput.tsx, src/lib/money.ts, tests/amount-input.test.ts, docs/design/checks/2026-12-17-amount-input.md |
| 2026-12-17 | 다른 분야 X-01 | 저장하지 않은 고침이 있으면 인쇄하지 않는다. 적던 폼과 서버가 다시 채운 화면(UnsavedPage)을 InputGuard 한 곳에서 합쳐 <html data-unsaved> 로 표시하고, 인쇄 단추는 「저장 뒤 인쇄」로 막히며 Ctrl+P 도 인쇄 문서 대신 안내를 찍는다(K8-02 의 페이먼트 업체 바뀜 숨김을 대신함). 저장 뒤 줄 실행가가 바뀐 것이 확실하면(저장 때 적어 둔 줄 합계와 다름) 「실행가 바뀜」, 지급 금액이 실행가 기준과 다르면 「실행가와 다름」을 화면과 인쇄 문서에 같은 함수(payNotes)로 보인다 | src/lib/unsaved.ts, src/components/PrintButton.tsx, src/components/InputGuard.tsx, src/lib/payAmount.ts, tests/print-unsaved.test.ts, docs/design/checks/2026-12-17-print-unsaved.md |
| 2026-12-17 | 다른 분야 X-02 | 회계 원장 대조표는 화면 표와 A4 출력 모두 끝에 합계 줄을 둔다. 합계는 carryRules.ledgerTotals 하나로, 칸마다 그 칸에 보이는 줄 값의 합(합계 = 줄 합). 회계 원장 칸이 빈 줄은 그 칸과 차이 칸 합계에서 빠지고 몇 건인지 적는다. 검색으로 좁힌 대조표는 보이는 줄만 더한다 | src/lib/carryRules.ts, (app)/ledger/page.tsx, tests/ledger-total.test.ts, docs/design/checks/2026-12-17-ledger-total.md |
| 2026-12-17 | 다른 분야 C-07 | 핵심 흐름마다 서버 동작 그대로 DB 시험을 하나씩 둔다: 비밀번호 바꾸기(내정보수정)·반려 메일(꺼 둠·메일 없음·설정 없음·실패·포트 밖·보냄)·직원 추가·수정·삭제(자기 계정·마지막 관리팀 보호)·관리팀 복구 명령·전환 본체. 복구 명령은 recoverAdmin, 전환은 지문 확인 뒤의 일을 cutoverBody 로 떼어 시험이 같은 코드를 부른다. 메일 서버만 바꿔 끼우고(검사 서버는 메일 포트를 열 수 없다) 포트 검사·기록은 실제 코드 그대로 본다 | scripts/recover-admin.ts, scripts/sync-job.ts, tests/core-flows.test.ts, tests/cutover-body.test.ts |
| 2026-12-17 | 다른 분야 C-07 | 내정보수정도 직원 저장(다른 분야 I-02·I-03)과 같은 규칙: 화면 지문(_ver, PROFILE_VER)을 잠근 뒤 견주고, 이름·비밀번호·로그인 끊기·변경 기록을 saveOwnProfile 한 트랜잭션으로 저장한다(시험을 쓰다 찾음: 비밀번호만 바뀌고 기록이 안 남거나, 그사이 직원현황에서 고친 이름을 말없이 덮을 수 있었다) | src/lib/repo/members.ts, (app)/profile/actions.ts, (app)/profile/page.tsx, tests/fresh.test.ts, docs/design/checks/2026-12-17-profile-ver.md |
| 2026-12-17 | 다른 분야 T-01 | 금액 칸은 전각 숫자·쉼표·마이너스(한글 입력기 전각 상태의 「１,０００」「－」)도 받는다. 반각 바꾸기(money.halfWidth)는 금액을 읽는 입구(화면 isAmountText·typedAmount·tidyAmount·editAmount, 서버 readAmount)에서 한 번 하고, 적는 동안 칸 글자도 반각으로 바뀐다. 소수점·글자는 전각이어도 그대로 막힌다 | src/lib/money.ts, tests/money.test.ts |
| 2026-12-17 | 다른 분야 A-04 | 여러 줄 표의 칸 이름(aria-label)은 줄을 밝힌다: 「3번째 줄 단가」「새 1번째 줄 실행가」. 꼴은 form.rowName·rowLabel 한 곳이고, 여러 줄 저장 오류 머리말(「3번째 줄: …」)도 같은 이름을 쓴다. 견적 줄 추가·페이먼트 표의 새 줄·세금 계산식 표·비용 분류 표에 적용. 표 부품을 그려 칸 이름이 겹치지 않는지, 줄을 그리는 .map 안에 글자 그대로의 칸 이름이 없는지 시험으로 본다 | src/lib/form.ts, src/components/QuoteRows.tsx, src/components/CategoryPicker.tsx, src/components/AmountFields.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/TaxRulesEditor.tsx, (app)/settings/categories/page.tsx, (app)/projects/lineActions.ts, tests/row-labels.test.ts, vitest.config.ts |
| 2026-12-17 | 다른 분야 A-02 | 휴대폰 「검색 조건」 접기는 진짜 단추(aria-expanded·aria-controls)이고 검색 양식을 감싸 여닫는다(FilterFold). 숨긴 체크 상자로 여닫는 화면 코드는 시험이 막는다. 처음엔 접혀 있다(예전과 같음) | src/components/FilterFold.tsx, (app)/projects/page.tsx, (app)/payments/page.tsx, (app)/cards/page.tsx, src/app/globals.css, tests/mobile-a11y.test.ts, docs/design/checks/2026-12-17-mobile-print-a11y.md |
| 2026-12-17 | 다른 분야 A-03 | 아래 메뉴 「전체」 창은 브라우저 기본 대화창(dialog, showModal): 열면 초점이 첫 메뉴로, 뒤 화면은 눌리지 않고, Esc·어두운 곳 누르기로 닫히며 초점은 「전체」 단추로 돌아온다. 창이 열린 동안 아래 메뉴도 어둡게 덮인다. 창을 연 채 PC 폭으로 넓히면 닫는다 | src/components/TabBar.tsx, src/app/globals.css, tests/mobile-a11y.test.ts |
| 2026-12-17 | 다른 분야 X-03 | 페이먼트 인쇄본의 지급 내용에 관리팀이 정한 지급예정일 줄을 둔다(아직 안 정했으면 「-」) | src/components/PaymentPrint.tsx, (app)/payments/request/page.tsx, tests/print-doc.test.ts |
| 2026-12-17 | 다른 분야 X-04 | 대조표 A4 가로는 이름 붙은 쪽(@page 이름·page:) 대신 대조표 화면이 그 화면에만 넣는 @page 규칙으로 한다. 쪽 크기 지정을 모르는 브라우저가 세로로 찍으면 「세로로 찍힐 때」 규칙(@media print and (orientation: portrait))이 글자를 7pt로 줄이고 금액 칸을 넓혀 숫자가 칸 안에서 끊기지 않게 한다 | (app)/ledger/page.tsx, src/app/globals.css, tests/print-doc.test.ts |
| 2026-12-17 | 다른 분야 I-09, 결정 | 잠그는 차례: 프로젝트 → 견적 줄 → 페이먼트 → 법인카드 사용 → 참조 자료(분류·클라이언트·카드, FOR SHARE). 같은 종류는 번호 순. 페이먼트 결재·삭제는 줄 번호를 먼저 읽고 줄을 잠근 뒤 페이먼트를 잠그며, 그사이 줄이 바뀌었으면 다시(lockPaymentWithLines). 법인카드 사용 고치기·지우기는 프로젝트를 먼저 잠근 뒤 카드 행을 잠그고 그 행이 같은 행사에 붙어 있는지 다시 본다 | src/lib/repo/payments.ts, src/lib/repo/cards.ts |
| 2026-12-17 | 다른 분야 I-09 검토 | 잠금은 필요한 행만, 잠가 읽은 값은 지금 값으로. ① 페이먼트를 잠가 읽는 트랜잭션(저장·결재·삭제·지급예정일)은 READ COMMITTED(payments.PAYMENT_LOCK_TX): REPEATABLE READ 에서는 잠그기 전 평범한 읽기로 사진이 굳어, 잠근 행과 함께 읽는 줄 목록·따로 둔 내용(하위 질의)이 옛 값으로 나왔다. 다시 할 때의 기준은 잠가 읽은 행. ② 저장이 잡는 클라이언트·카드는 그 행 하나만 잡는다(masters.holdByNum: 잠그지 않고 찾은 뒤 번호(PK)로 잡고 조건을 다시 봄). 보조 색인으로 잡으면 지우기(번호로 잠근 뒤 지움)와 차례가 엇갈려 서로 기다린다. ③ 원본 이름·코드를 바꾸며 복사본도 바꾸는 트랜잭션(업체·클라이언트·카드·분류)은 READ COMMITTED(masters.RENAME_TX): 조건에 맞는 행만 잠그고 잠긴 프로젝트를 보는 하위 질의는 잠그지 않는다. 원본 행은 복사본보다 먼저 잠근다(잠그는 차례의 예외: 그 원본을 고른 저장이 기다렸다가 새 이름으로 적게). 같은 원본을 쓰는 저장과 정확히 겹치면 드물게 한쪽이 「다시 저장」으로 끝난다(저장 안 됨) | src/lib/repo/payments.ts, src/lib/repo/masters.ts, tests/lock-breadth.test.ts |
| 2026-12-17 | 다른 분야 I-05 | 다른 자료가 가리키는 기준 자료(비용 분류·클라이언트·카드)는 deleteUnused 하나로 지운다: 지울 행을 FOR UPDATE 로 잠근 뒤 같은 연결(READ COMMITTED)로 쓰는 곳을 다시 세고, 없을 때만 지운다. 저장 쪽은 같은 행을 FOR SHARE 로 잡고(resolveCategory·holdCard·holdClient·insertCate2), 그사이 지워졌으면 「그사이 삭제」로 멈춘다(고치는 내역에 이미 적힌 옛 번호는 그대로 둘 수 있다). 프로젝트의 클라이언트 이름(client_kor)은 이때 잡은 행의 지금 이름으로 적는다. 소분류 이름 수정도 추가와 같은 대분류 잠금 안에서 겹침을 본다. 직원 수정·삭제는 로그인할 수 있는 관리팀 행을 모두 잠근 뒤 트랜잭션 안에서 「관리팀이 하나는 남는가」를 본다 | src/lib/repo/masters.ts, src/lib/repo/members.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts, tests/delete-race.test.ts |
| 2026-12-17 | 다른 분야 I-06 | 가져오기 반영 트랜잭션은 READ COMMITTED 로 연다(REPEATABLE READ 의 틈 잠금으로 표 전체가 오래 잠기지 않게). 반영에 잠근 시간을 작업 기록에 「잠근 시간 n초」로 남긴다 | scripts/syncMerge.ts, scripts/sync-job.ts |
| 2026-12-17 | 다른 분야 I-07 | 연결마다 엄격 sql_mode(db.STRICT_SQL_MODE)를 처음에 건다. 가져오기가 잠깐 바꾸는 sql_mode 는 반영이 끝나면(실패해도) 원래 값으로 되돌린다 | src/lib/db.ts, scripts/syncMerge.ts |
| 2026-12-17 | 다른 분야 O-06 | DB 한도는 db.DB_LIMITS 한 곳: 연결 10초, 한 질의 30초, 잠금 기다림 15초(넘으면 「다른 사람이 저장 중」 쪽으로 실패) | src/lib/db.ts |
| 2026-12-17 | 다른 분야 I-08 | 두 번 눌림 방지 표는 만드는 저장과 같은 트랜잭션에 적는다: firstTime 은 표를 맡기기만 하고, 그 요청의 첫 db.tx 가 저장과 함께 적는다(lib/once.ts). 저장이 실패하면 표도 되돌아가고(예전엔 줄 「등록」 실패 뒤 다시 보내면 「이미 등록」만 뜨고 저장되지 않았다), 같은 표가 동시에 오면 늦은 쪽이 멈춘다. 만든 화면 주소를 표에 적어 두었다가 같은 표가 다시 오면 「이미 저장」과 함께 그 화면으로 보낸다. 화면을 다시 채울 때(FormKeeper) 보낸 표로 되돌린다. 만드는 저장은 db.tx 를 쓴다(안 쓰면 시험에서 멈춤). 회계 원장 대조표 「넣기」에도 표를 둔다 | src/lib/once.ts, src/lib/action.ts, src/lib/db.ts, src/components/FormKeeper.tsx, sql/070_submit_token_made.sql, tests/once-token.test.ts |
| 2026-12-17 | 다른 분야 T-02 | 저장하는 시각은 앱(한국 시간, dates.nowKst)이 정해 넘긴다. SQL 안의 NOW()·CURRENT_TIMESTAMP 등 DB 시계는 쓰지 않는다(DB 시간대가 UTC라 9시간 어긋났다: 판 기록·cafe24 확인 시각). 검사가 src·scripts·sql·deploy 전체를 본다 | src/lib/schema.ts, scripts/cafe24.ts, tests/no-db-clock.test.ts |
| 2026-12-17 | 다른 분야 P-01 | 옛 표(견적 줄·페이먼트·법카 사용)의 프로젝트 번호 칸에 색인을 건다. 옛 표에 새 인트라넷이 더한 것(넓힌 칸·색인)은 schema.fitOldTables 한 곳에서 표 맞추기 끝과 전환의 덤프 들인 직후마다 다시 맞춘다(덤프가 옛 표를 다시 만들어 사라지므로 sql/ 파일 한 번으로는 안 된다). 색인은 자료를 바꾸지 않아 병행 기간에도 걸고, 옛 DB와 견주는 지문에는 영향이 없다. 예전 AWS DB는 건드리지 않는다. 법카 목록의 연도 조건은 사용일 형식이 섞여 있어(점·줄표) 색인을 못 쓰며 그대로 둔다 | src/lib/schema.ts, scripts/sync-job.ts, tests/old-indexes.test.ts |
| 2026-12-17 | 다른 분야 C-08 | 옛 평문 비밀번호 칸은 전환이 끝날 때 한 곳(sync-job cutoverBody)에서만 비운다. 손으로 비우는 db:migrate --clear-plaintext 는 없앤다(병행 기간에 비우면 가져오기가 다시 채우고, 전환이 예전 쪽에서 바뀐 비밀번호를 알아보는 지문이 어긋난다). README의 낡은 문장(비공개 저장소 인증·손 비우기)을 고치고, README가 시키는 스크립트·옵션이 지금 코드에 있는지 시험한다. 표 개수는 이미 적지 않는다(K7-03 시험) | README.md, scripts/migrate.ts, tests/decision-numbers.test.ts |
| 2026-12-17 | 다른 분야 B-04 | 변경 기록은 5년 보관(사용자 결정), 지난 것은 로그인할 때 지운다(audit.pruneAudit, KEEP). 지운 자료(삭제 기록)는 500자에서 자르지 않고 통째로 남긴다(기록만으로 되살릴 수 있게). 추가·수정 기록은 화면에 보일 만큼만 | src/lib/audit.ts, src/app/login/actions.ts, sql/071_audit_keep.sql, tests/audit-keep.test.ts |
| 2026-12-17 | 다른 분야 V-03 | 계좌가 보이는 업체 목록·업체 수정 화면을 열거나 페이먼트를 인쇄(단추·Ctrl+P 모두 beforeprint)하면 「열람」으로 남기고 1년 보관(사용자 결정). 같은 사람이 같은 것을 10분 안에 다시 열면 한 줄. 변경 기록 화면 「전체」는 로그인처럼 열람도 빼고, 작업 「열람」으로 고르면 보인다 | src/lib/audit.ts, src/app/(app)/partners/page.tsx, src/app/(app)/payments/actions.ts, src/components/PrintSeen.tsx, src/app/(app)/settings/audit/page.tsx |
| 2026-12-17 | 다른 분야 V-04 | 변경 기록에는 계좌번호 끝 4자리만 남긴다(사용자 결정). 가리는 칸은 이름에 account 가 든 칸 전부(새 칸도 저절로). 규칙 전 기록은 표 맞추기의 자료 고치기(schema.DATA_STEPS)가 한 번 가린다 | src/lib/bankAccount.ts, src/lib/audit.ts, src/lib/schema.ts, tests/audit-keep.test.ts |
| 2026-12-17 | 다른 분야 V-05 | 퇴사자는 지우지 않고 로그인 차단으로 막아 두고, 퇴사자·지운 업체 정보는 변경 기록 보관 기간(5년)을 따른다. 자동 파기 장치는 두지 않고 규칙만 README 「기록 보관·파기 규칙」에 적는다(사용자 결정) | README.md |
| 2026-12-17 | 다른 분야 S-05 | 메일 비밀번호(smtpPass)는 DB에 암호(AES-256-GCM, 열쇠는 SESSION_SECRET 에서 만듦)로만 저장한다(사용자 결정). 화면은 그대로. 규칙 전 평문은 웹 서버가 켤 때 암호로 바꾼다. 가져오기 작업·DB 백업은 열쇠가 없어 읽지 못한다. SESSION_SECRET 을 바꾸면 예전 값은 「없음」으로 보여 다시 입력한다. 비밀 칸 목록은 settingsRules.SECRET_KEYS 한 곳 | src/lib/secretBox.ts, src/lib/settings.ts, src/instrumentation-node.ts, tests/secret-box.test.ts |
| 2026-12-17 | 다른 분야 S-06, 결정 | 외부 노출은 「검색엔진만 막기」(구글 계정 문·회사 인터넷 제한은 안 함). 웹 모든 주소와 업로드 통로 응답에 X-Robots-Tag, /robots.txt는 전부 막음. 값은 noindex.ts 한 곳 | src/lib/noindex.ts, next.config.ts, src/app/robots.ts, scripts/sync-upload.ts, tests/noindex.test.ts |
| 2026-12-17 | 다른 분야 S-03 | next 15.5.31로 올리고 빌드 도구 postcss는 고친 판으로 고정(overrides). 자동 배포 검사가 운영 부품의 「높음」 이상 보안 문제에 멈추고, 부품 갱신 알림(dependabot)을 켠다 | package.json, .github/workflows/deploy-intranet.yml, .github/dependabot.yml, tests/ops-safety.test.ts |
| 2026-12-17 | 다른 분야 O-03 | 서버 오류 기록은 logError 하나. DB 오류는 이름·번호·칸 이름만(저장 문장·값·메시지 빼기). console.error 직접 쓰기는 터미널 도구만 | src/lib/log.ts, tests/log-error.test.ts |
| 2026-12-23 | 다른 분야 S-03 | mysql2 3.27(보안 고친 판)부터 MySQL 8 로그인 때 서버 열쇠를 TLS 없이 받지 않는다. 운영은 Cloud SQL 소켓이라 그대로, 같은 기계 접속(Cloud Shell 프록시·자동 시험 DB, db.LOOPBACK)만 열쇠 받기를 허용. 시험 시작 전 운영 DB 막기(tests/guard.ts)도 connectionOptions 로 잇는다(따로 이으면 막기만 못 붙고 건너뛰어짐) | src/lib/db.ts, tests/guard.ts, tests/db-helper.test.ts |
| 2026-12-17 | 다른 분야 S-02 | 웹은 웹 전용 계정(config.env WEB_SA_NAME)으로 돈다: 쓰는 비밀과 DB 접속만. 프로젝트 기본 계정엔 빌드 권한만 남기고 비밀·DB 권한을 뗀다. 배포 계정은 웹 전용 계정만 쓸 수 있다 | deploy/common.sh, deploy/setup-safety.sh, deploy/setup-gcp.sh, deploy/setup-github-deploy.sh, tests/ops-safety.test.ts |
| 2026-12-17 | 다른 분야 B-01, 결정 | 운영 DB 삭제 보호·지워도 백업 남김·자동 백업 30개(사용자 결정 30일)·시각 지정 되살리기 7일. 자동·손 배포 모두 새 버전 전에 확인하고 빠졌으면 멈춘다 | deploy/config.env, deploy/common.sh, .github/workflows/deploy-intranet.yml, tests/ops-safety.test.ts |
| 2026-12-17 | 다른 분야 B-02 | DB 되살리기는 복제본→내보내기→지금 상태 백업→들여오기 스크립트 하나(연습 모드 포함). 분기마다 연습 | deploy/restore-db.sh, docs/operations.md |
| 2026-12-17 | 다른 분야 B-03 | 표 바꾸기는 먼저 넓히고 나중에 좁힌다. 지우기·이름 바꾸기·좁히기 파일엔 「-- 좁히기: 이유」 표시 | src/lib/schema.ts, tests/schema-narrow.test.ts, docs/operations.md |
| 2026-12-17 | 다른 분야 O-01 | 경보 다섯(로그인 화면·서버 오류 기록·가져오기 실패·가져오기 경고·DB 멈춤)을 메일로. 가져오기 경고는 logWarn 「[sync] 경고:」 글자로 찾는다. 메일 주소는 저장소에 적지 않고 설치할 때 넣는다 | deploy/alerts/, deploy/setup-safety.sh, tests/ops-safety.test.ts |
| 2026-12-17 | 다른 분야 O-07, C-05, C-06, 결정 | 운영 안내서 한 장(장애·되돌리기·되살리기·비밀 바꾸기·계정 메모). 계정 옮기기·두 번째 관리자·요금 경보·프로젝트 밖 백업(다른 분야 B-05)은 운영 들어갈 때 정한다(사용자 지시: 지금은 개인 계정, 복잡하게 만들지 말 것) | docs/operations.md |
| 2026-12-23 | 판정 N-01 | 한 달 뒤 정리는 15분 자동 실행을 멈추고 돌고 있는 회차가 없을 때 돈다. 사람이 일부러 돌린 회차(전환·새 자료 요구·정리)는 다른 회차와 겹치면 건너뛰지 않고 실패로 끝난다(건너뛰면 「했다」로 오해한다). 중간에 멈추면 자동 실행을 다시 켠다 | deploy/stop-sync.sh, scripts/sync-job.ts |
| 2026-12-23 | 판정 N-04 | 전환 뒤 예전 인트라넷 입력 경고는 관리팀이 「확인함」으로 적을 수 있다. 확인할 때 한 줄을 남기고, 그 뒤 새 입력으로 한 줄이 달라지면 다시 「확인 안 함」. 한 달 뒤 정리는 확인하지 않은 경고만 멈춘다(cutover.oldInputOpen) | src/lib/cutover.ts, (app)/settings/sync/actions.ts, (app)/settings/sync/page.tsx, sql/072_old_input_ack.sql, tests/cutover-close.test.ts |
| 2026-12-23 | 판정 N-05 | 전환의 예전 비밀번호 지문(app_cutover_pass, 소금 없는 SHA-256)은 한 달 뒤 정리가 예전 덤프와 함께 지운다 | scripts/sync-job.ts |
| 2026-12-23 | 판정 N-03 | 점검 번호는 이 표에만 적는다. 코드 설명글·시험 이름·sql·배포 스크립트에는 번호와 「언제 고쳤나」를 적지 않고 무엇을·왜만 적는다. 코드와 결정은 이 표의 「관련 파일」 칸으로 잇는다(2026-12-17 「번호는 이 표에 있어야 한다」를 바꿈) | tests/decision-numbers.test.ts |
| 2026-12-23 | 판정 N-06 | DB 가 없을 때 DB 시험은 vitest 건너뛰기로 건너뛴다. 시험 안에서 그냥 return 하면 단언 없음으로 실패한다 | tests/db-helper.test.ts |
| 2026-12-23 | 판정 N-07 | 지난 변경 기록 지우기는 로그인할 때 그대로 한다. 15분 가져오기 작업은 전환 30일 뒤 없어지므로 그쪽으로 옮기면 보관 기간 지우기가 멈춘다 | src/app/login/actions.ts, src/lib/audit.ts |
| 2026-12-23 | 판정 N-02 | 전환 30일 정리 뒤 걷어낼 전환 전용 코드와 차례를 docs/after-cutover-cleanup.md 에 정해 둔다 | docs/after-cutover-cleanup.md |
| 2026-12-24 | 결정 | 견적에는 승인이 없다. 프로젝트 승인요청은 프로젝트가 끝났다는 완료 승인 요청이라 행사가 끝난 다음 날(한국 시간, 기간 행사는 끝일 기준)부터 한 번 한다. 행사일이 없으면 막고 행사일을 넣으라고 알린다. 남은 페이먼트·계산서는 막지 않는다. 목록 담당자 칸은 단추 대신 「12.25부터」(해가 다르면 해까지)·「행사일 없음」을 글자로 보인다(휴대폰은 마우스를 올릴 수 없어 표시만으로 알게). 서버·목록 모두 rules.projectRequestWait 하나 | src/lib/rules.ts, src/lib/dates.ts, (app)/projects/actions.ts, (app)/projects/page.tsx, tests/rules.test.ts |
| 2026-12-24 | 요청 | 페이먼트 화면·인쇄의 균형: 4칸 입력 격자는 위아래 표와 같은 폭(바깥 양식은 한 칸 격자, 폭 상한 없음)이고 결재란도 같은 폭. 인쇄 문서는 목록 인쇄용 표 폭 규칙을 받지 않고, 제목은 꺾지 않으며 결재란은 고정 폭, 줄 명세 합계 줄은 마지막 쪽에 한 번 | src/app/globals.css, tests/print-doc.test.ts, docs/design/checks/2026-12-24-payment-balance.md |
| 2026-12-24 | 다시 찾기 N-01 | 업체 이름 바꾸기는 「묶이지 않은 미지급 줄」(rules.isFreeLine·lineFreeSql: 줄 상태가 등록·조정이고 페이먼트에 묶이지 않음)만 바꾼다. 줄 상태 칸이 '페이먼트등록'으로 남았지만 페이먼트에 묶인 옛 줄은 옛 이름 그대로. 줄 상태 칸만 보는 lineUnpaidSql 은 rules.ts 밖에서 줄을 고르는 데 쓰지 않는다(시험이 막음). 페이먼트 지우기 뒤 줄 상태 되돌리기도 같은 조건 | src/lib/rules.ts, src/lib/repo/masters.ts, src/lib/repo/lines.ts, tests/root-cause-recheck-1224.test.ts |
| 2026-12-24 | 다시 찾기 N-09 | SQL에서 앞뒤 빈칸 지우기는 roleSql.teamNameSql 한 벌(JS trim 과 같은 글자: 탭·줄바꿈·전각 빈칸). SQL TRIM 은 빈칸만 지워 줄 상태·반려 R·정렬·업체 비교가 JS 판과 달랐다. src·scripts 에 TRIM( 을 쓰지 않는다(시험이 막음) | src/lib/roleSql.ts, src/lib/rules.ts, src/lib/sort.ts, src/lib/audit.ts, src/lib/repo/projects.ts, scripts/syncMerge.ts, scripts/sync-job.ts |
| 2026-12-24 | 다시 찾기 N-10 | 업체 삭제는 잠금·쓰인 줄 세기·계좌 지우기·업체 지우기·변경 기록을 한 트랜잭션(masters.deletePartner)으로. 쓰인 줄 세기는 이름 비교 공통 규칙(copyIsSql). 업체 없는 계좌는 계좌 맞추기 때마다 지운다. 페이먼트 받을 곳(업체 계좌) 찾기도 같은 빈칸 규칙으로 업체명을 견준다 | src/lib/repo/masters.ts, src/app/(app)/partners/actions.ts, src/lib/repo/accounts.ts |
| 2026-12-24 | 다시 찾기 N-11 | 페이먼트 저장 때 화면이 본 줄 합계와 지금 줄 합계 비교는 ver.sameVer 한 벌(빈 값을 「같음」으로 건너뛰지 않는다). 「x !== "" && x !==」 꼴은 시험이 막음 | src/app/(app)/payments/actions.ts, src/lib/ver.ts |
| 2026-12-24 | 다시 찾기 N-15, 결정 | 관리팀장이 자기 페이먼트를 승인요청하면 관리팀 단계는 지금처럼 자동 통과(예외, 사용자 결정 2026-12-24). 자기 건을 결재 단추로 승인하지 못하는 규칙(B-01)과 이 예외는 rules.ownPaymentRule 한 곳에 둔다(결재 단추 paymentActions·승인요청 requestTransition 이 함께 씀) | src/lib/rules.ts |
| 2026-12-24 | 다시 찾기 G5-08 | 자동 통과는 사람이 누른 승인(adminApprove + 사유 글자)이 아니라 따로 된 결재 기록 동작(rules.AUTO_PASS_ACTION: adminAuto·ceoAuto)으로 남긴다. 결재란·결재 기록 화면은 이 동작을 그 단계로 읽고, 예전 기록도 그대로 읽는다 | src/lib/rules.ts, src/lib/repo/payments.ts, src/lib/repo/projects.ts, (app)/payments/request/page.tsx |
| 2026-12-24 | 다시 찾기 G1-14 | 「어느 단계에서 반려됐나」는 결재 기록의 마지막 반려 동작으로 정한다(rules.rejectedStepOf). 기록이 없거나 마지막이 「예전 인트라넷에서 바뀜」인 자료만 줄 상태로 짐작하고, 마지막이 다른 동작이면 모름(세 칸 모두 반려 표시)으로 둔다. 목록은 마지막 결재 기록 동작을 함께 읽는다 | src/lib/rules.ts, src/lib/repo/payments.ts, src/components/PayCells.tsx, (app)/payments/page.tsx |
| 2026-12-24 | 다시 찾기 G1-04 | 세금 구분 찾기 차례: 지금 이름 → 예전 이름(was, 개수 제한 없음) → 처음 설치 때 이름이면 같은 번호의 지금 규칙 → 기본 → 없음 | src/lib/taxFormula.ts, tests/root-cause-recheck-1224.test.ts |
| 2026-12-24 | 다시 찾기 G6-03 | 세금 이름 목록으로 만든 규칙이 검사(checkTaxRules)를 못 넘으면 「설정 깨짐」으로 표시하고 오류 기록을 남긴다(조용히 기본값으로 넘어가지 않는다) | src/lib/settingsRules.ts |
| 2026-12-24 | 다시 찾기 G2-10 | 카드번호(fone_card.card_num)·대분류 안 소분류 이름(REPORT_CATEGORY2)도 전환 뒤 고유 제약 목록에 넣는다. 겹친 자료가 있으면 걸지 않고 겹친 값과 줄 수를 알린다. 저장 때 겹침 검사는 이름 비교 공통 규칙(copyIsSql) | src/lib/constraints.ts, src/lib/repo/masters.ts, tests/constraints.test.ts |
| 2026-12-24 | 다시 찾기 G4-19 | 줄 고치기·지우기 함수(updateLine·updateLineCells·deleteLine)는 잠근 줄(LockedLine)만 받는다. 잠근 줄은 lineLock.lockLineForEdit 만 만들고, 같은 트랜잭션에서 프로젝트를 잠가 관리팀·대표 승인과 페이먼트 결재를 다시 본다. 「사용 내역 없는 옛 카드 줄」(경영관리만 지움)인지도 잠근 줄의 카드 번호와 카드 사용 내역으로 다시 본다(부른 쪽은 권한만 넘긴다) | src/lib/repo/lineLock.ts, src/lib/repo/lines.ts, (app)/projects/lineActions.ts, tests/lineEdit.ts |
| 2026-12-24 | 다시 찾기 G1-09 | 법카 사용 내역의 행사명·행사일 복사본은 cardKinds.cardEventOf 한 곳에서 만든다(프로젝트 저장·카드 등록·가져오기 번호 바꾸기). 클라이언트 코드 바꾸기는 잇는 열쇠라 잠긴 프로젝트도 함께 바꾼다 | src/lib/cardKinds.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts, scripts/syncMerge.ts, src/lib/repo/masters.ts |
| 2026-12-24 | 결정 | 버튼은 4가지: 보조 .btn(흰 바탕+회색 테두리), 주 .btn.primary(위 띠 파랑), 「승인」만 .btn.approve(진한 초록 #2e7d1f), 반려·승인 취소 .btn.danger. 어느 단추가 승인인지는 components/btnTone.ts 한 곳. 프로젝트 목록 바로가기는 「실행가·페이먼트 등록」만 파랑. 로그인은 가운데 흰 상자+회사 이름. 날짜 칸은 DateInput, 빈 값은 orDash, 지울 줄이 없으면 삭제 칸 없음, 목록의 버튼 칸은 인쇄 때 print-drop | src/app/globals.css, src/components/btnTone.ts, src/components/DateInput.tsx, src/components/Dash.tsx, tests/balance-ui.test.ts, docs/design/checks/2026-12-24-balance-fix.md |
| 2026-12-24 | 균형-22 | 예전 인트라넷은 입력을 CodeIgniter xss_clean 에 거쳐 「-->」를 「--&gt;」로 바꿔 저장한다. 가져오기(stage·base·live 세 DB)·전환·db:migrate --after-import 가 옛 표 글자 칸의 &lt;·&gt; 만 되돌린다(비밀번호 칸·홈페이지 게시판은 그대로). 전환 감시 사진은 날것끼리 견주므로 되돌리지 않는다 | scripts/syncMerge.ts decodeOldEntities, src/lib/legacyTables.ts OLD_ENTITIES |
| 2026-12-24 | 균형-29~34, 결정 | 출력물(페이먼트·완료보고서·대조표)은 공통 머리·꼬리(PrintHead·PrintFoot: 회사명·출력일·단위, 쪽 번호 「1 / 2」, 사용자 결정). 완료보고서는 전용 인쇄 문서(결재란·등록일 없음 10칸, 사용자 결정). 견적서는 전용 양식 없이 화면 인쇄(입력 줄·안내문·상태 칸 빠짐, 사용자 결정). 인쇄에서 빼는 칸은 print-drop 을 머리·칸·합계 칸·col 에 함께 붙인다. 목록 인쇄는 overflow-wrap break-word(anywhere 금지). 찍을 것이 없으면 PrintButton off | src/components/PrintHead.tsx, src/components/ReportPrint.tsx, tests/print-doc.test.ts |
| 2026-12-24 | 균형-35·36, 결정 | 「전환 뒤 바뀐 것」 엑셀은 표마다 묶음, 한글 칸 이름, 한 건 한 줄(수정은 전환 직후·지금 두 줄, 사용자 결정). 금액은 쉼표, 날짜는 화면 표기, 0으로 시작하거나 12자리 넘는 숫자는 ="…" 글자, 숫자(음수 포함)에는 수식 막이 ' 를 붙이지 않는다 | src/lib/afterCutover.ts csvCell·diffCsv |
| 2026-12-24 | 균형-37 | 반려 메일은 빈 값 줄을 빼고, 여러 줄 사유는 들여 쓰고, 「바로가기:」 주소와 「(화면 이름)에서 자동으로 보낸 메일입니다.」를 끝에 단다 | src/lib/mail.ts rejectMail |
| 2026-12-24 | 요청 | 법인카드 줄의 비고는 줄에 고정으로 적힌 「카드사용」 대신 그 사용 내역의 「사용 내용」(CARD_USED.used_remark)을 보인다(견적서·완료보고서·인쇄·페이먼트 줄 표). 저장된 줄 비고는 예전 인트라넷과 같게 그대로 둔다(가져오기에서 고친 칸으로 보이지 않게). 보이는 업체·비고 글자는 줄을 읽을 때 SQL 로 한 번 만들어 company_text·remark_text 로 돌려주고, 화면·인쇄·업체 정렬·업체명 찾기가 모두 그 값을 쓴다(화면마다 따로 바꾸지 않는다) | src/lib/rules.ts lineCompanySql·lineRemarkSql, src/lib/repo/lines.ts LINE_COLS, tests/sort.test.ts |
| 2026-12-24 | 요청 | 업체 칸은 class co 하나로: 폭 150px(A4 인쇄 문서는 26mm) 한 줄 말줄임표, 화면은 title 로 전체 이름. 결재 대기·페이먼트 목록·페이먼트 줄 표·완료보고서 화면과 인쇄 공통, 휴대폰 카드는 다 보인다. 완료보고서 인쇄도 두 줄로 다 찍지 않고 말줄임표 그대로(사용자 결정 12-24 21:41 KST) | src/app/globals.css, tests/print-doc.test.ts |
| 2026-12-24 | 다시 찾기 N-02 | 「예전 인트라넷 덤프를 어디까지 반영했나」는 운영 DB(app_sync_state.imported_ref) 한 곳에 적는다. 버킷 state/last-imported.txt·last-ok.txt 는 없앤다(DB 를 되살리면 버킷 기록과 어긋나 되살린 뒤 들어온 예전 쪽 변경을 건너뛰었다). 반영한 덤프는 keep/ 에 지금 것, 최근 PITR_DAYS+1일 것, 그 기간 앞의 가장 새 것(기간 첫머리에 반영돼 있던 것. 예전 서버는 바뀐 것이 있을 때만 올려 주말엔 덤프가 없다)을 남겨, 되살린 시각의 기준을 다시 만들 수 있게 한다. 반영 기록을 적은 뒤 지운다 | scripts/sync-job.ts, deploy/bucket-folders.json, tests/deploy-lag.test.ts |
| 2026-12-24 | 다시 찾기 N-03, 결정 | DB 되살리는 동안 직원 화면은 보기만(저장 막기, 끝나면 저절로 풂, 따로 알리지 않음, 사용자 결정 21:52 KST). 표시는 운영 DB 밖의 빈 DB `<DB>_restoring`(되살리기가 운영 DB 를 지우고 다시 만들어도 남게). 표시가 있으면 웹 저장 검사가 안내를 돌려주고 가져오기 회차는 아무것도 하지 않는다. 운영 DB 를 지운 뒤 실패하면 막기·가져오기 멈춤을 풀지 않고 되돌리는 명령과 --release 를 안내한다. 가져오기를 멈추지 못하면 되살리지 않는다. 끝날 때 정리는 조회가 실패해도 멈추지 않는다(common.sh gtry). 가져오기 작업은 표시를 보면 업체 계좌 나눔까지 아무것도 쓰지 않는다 | deploy/restore-db.sh, src/lib/restoreHold.ts, src/lib/cutover.ts, deploy/setup-sync.sh, tests/restore-hold.test.ts, tests/ops-safety.test.ts |
| 2026-12-24 | 다시 찾기 N-04 | 가져오기가 멈췄는지는 작업 밖에서 본다: Cloud Run 작업의 성공 회차가 한 시간 없으면 경보(「자동 가져오기 멈춤」). 15분 실행 다시 켜기 실패를 숨기지 않는다. 가져오기를 끝낼 때(stop-sync.sh) 작업 경보도 지운다 | deploy/alerts/sync-stalled.json, deploy/setup-safety.sh, deploy/stop-sync.sh, deploy/setup-sync.sh |
| 2026-12-24 | 다시 찾기 N-04, 결정 | 경보 메일은 더 늘리지 않는다(사용자 결정 22:53 KST, 「굳이 필요 없다」). 그래서 setup-safety.sh 를 다시 돌리지 않아 「자동 가져오기 멈춤」 경보는 운영에 켜지 않는다. 이미 켜 둔 경보는 그대로 둔다. 경보 정의·스크립트는 남겨 두어, 나중에 원하면 setup-safety.sh 한 번으로 켠다 | deploy/alerts/sync-stalled.json, deploy/setup-safety.sh, docs/operations.md |
| 2026-12-24 | 다시 찾기 N-05 | 업로드 통로가 토큰을 달고 온 요청을 거절하면 오류로 남겨 서버 오류 경보가 알린다(토큰 없는 요청은 기록만). 받는 곳도 자동 배포가 같은 이미지로 갱신한다(배포 계정이 업로드 계정으로 실행할 권한을 받음) | scripts/sync-upload.ts, deploy/common.sh, deploy/setup-github-deploy.sh, .github/workflows/deploy-intranet.yml, tests/upload-reject.test.ts |
| 2026-12-24 | 다시 찾기 N-06 | 배포가 돌지 않은 것을 알아챈다: 가져오기 작업이 한 시간에 한 번 GitHub 에 운영 커밋(APP_COMMIT) 뒤로 main 에 들어온 배포 대상을 묻고, 90분 넘게 배포되지 않았으면 경고. 저장소 이름은 config.env CODE_REPO 한 곳. GitHub 결제 문제로 Actions 가 멈춘 때의 할 일을 안내서에 적는다. 설정 화면의 버전 표시는 화면 변경이라 넣지 않았다 | src/lib/deployLag.ts, scripts/sync-job.ts, deploy/common.sh, deploy/config.env, docs/operations.md, tests/deploy-lag.test.ts |
| 2026-12-24 | 다시 찾기 N-13 | 버킷 폴더와 보관 기간은 deploy/bucket-folders.json 한 곳. 버킷 보관 규칙·전환 한 달 뒤 정리·정리 안내가 이 목록에서 나온다. 되살리기 내보내기(restore/)는 7일 뒤 지운다. 보관 규칙은 그 폴더에 파일을 만드는 스크립트가 만들기 전에 맞춘다(common.sh set_lifecycle, setup-sync.sh·restore-db.sh. 손으로 다시 돌릴 명령이 없게). 스크립트·작업이 목록에 없는 폴더를 쓰면 시험이 실패한다 | deploy/bucket-folders.json, deploy/setup-sync.sh, scripts/sync-job.ts, tests/bucket-folders.test.ts |
| 2026-12-24 | 다시 찾기 N-14 | 「7일 시각 지정 되살리기」(config.env PITR_DAYS)를 배포 전 DB 보호 확인이 본다. 모자라면 배포를 멈춘다 | deploy/common.sh, deploy/config.env, tests/ops-safety.test.ts |
| 2026-12-24 | 다시 찾기 G1-07 | 가져오기 회차마다 계산서 빈 줄을 되채우던 단계를 없앤다(원인인 칸별 가져오기는 2026-12-03 세 칸 묶음으로 고쳤다). 줄 없이 합계만 있는 옛 자료는 전환 때 옛 값 정리가 그 합계 한 줄로 적는다(발행일 칸을 읽을 수 없는 것은 원문을 지우지 않게 그대로). 그때까지 화면은 합계를 한 줄로 읽는다 | scripts/syncMerge.ts, src/lib/legacyNormalize.ts, tests/sync-merge.test.ts, tests/legacy-normalize.test.ts |
| 2026-12-24 | 다시 찾기 G5-07 | 쓰지 않는 결재란 이름 표(app_payment_sign)를 페이먼트 딸린 표 목록에서 뺐고(가져오기·전환·지우기가 더는 옮기지 않음), 그 판이 운영에 올라간 뒤 좁히기 sql(073)로 표를 지운다. 표와 함께 예전 판이 건 연결 장치도 없어져 다시 전환할 때 따로 뺄 것이 없다. 뒤 sql 에서 지운 표를 앱 코드가 다시 쓰면 시험이 실패한다 | src/lib/paymentTables.ts, src/lib/constraints.ts, sql/073_drop_payment_sign.sql, tests/payment-tables.test.ts, tests/payment-body.test.ts |
| 2026-12-24 | 다시 찾기 G1-02 | 전환 때 계좌 다시 붙이기(번호+업체 이름이 같을 때만)는 그대로 둔다. 옛 표(예전 인트라넷과 같이 씀)에 업체 번호 칸을 더할 수 없어 전환 전에는 짐작 없이 고칠 방법이 없다. 전환 뒤 번호로 잇는 일과 함께 한다 | scripts/sync-job.ts |
| 2026-12-24 | 결정 | 리저브(행사가 정해지지 않은 클라이언트 선결제)는 프로젝트가 아닌 별도 장부: 계산서 1장(app_reserve_bill) → PO마다 PO별 리저브(app_reserve, 발생 프로젝트 칸) → 사용 내역(app_reserve_use, 사용·환불·조정 / 예정·확정). 잔액은 저장하지 않고 reserveRules.reserveLeft·reserveLeftSql 한 곳에서 계산. PO별 리저브는 늘 「지정 대기」(관리팀만 씀) | sql/080_reserve.sql, src/lib/reserveRules.ts, src/lib/repo/reserve.ts |
| 2026-12-24 | 결정 | 리저브 1단계(전환 전): 관리팀만 적고 담당자·팀장·대표는 「리저브 현황」을 보기만 한다. 메뉴는 닫힌 채로 배포하고 관리팀이 시스템 설정 「리저브 메뉴」에서 연다. 닫기는 잔액 0원·사용 예정 0건일 때만(closeBlock), 닫아도 기록은 남는다 | src/app/(app)/reserve/, src/app/(app)/settings/actions.ts reserveMenuAction |
| 2026-12-24 | 결정 | 기존 수기 입력분(2026년 이후 프로젝트의 리저브 계산서 줄)(행사명에 Reserve·리저브)은 장부에 이관만 한다. 계산서의 「이관 원본 프로젝트」(moved_from)로 이관 여부를 계산한다. 프로젝트 계산서 줄을 지우는 일은 전환 때(전환 전엔 15분 가져오기가 되살림). 2025년 프로젝트는 건드리지 않음 | src/lib/repo/reserve.ts manualReserveLines |
| 2026-12-24 | 결정 | 리저브 장부는 전환 때 비우지 않는다(CUTOVER_KEEP). 장부가 가리키는 클라이언트·프로젝트는 번호가 그대로라 이어지고, 전환 전에는 새 인트라넷에서만 만든 것을 고르지 못하게 막는다. 장부에 적힌 프로젝트는 화면 삭제·15분 가져오기 삭제·전환 정리가 같은 목록(RESERVE_PROJECT_REFS)으로 남기고, 클라이언트는 화면 삭제를 막는다. 전환 뒤 제약(CUTOVER_CONSTRAINTS)도 같은 목록 | src/lib/reserveRules.ts, src/lib/rules.ts projectDeleteBlock, scripts/syncMerge.ts, src/lib/constraints.ts |
| 2026-12-24 | 결정 | 리저브 2단계는 전환 뒤: 담당자 지정 요청, 완료 승인 때 사용 예정을 자동 확정, 프로젝트 계산서를 같은 장부로 옮기기(invoices.ts가 나눔을 읽음) | src/lib/reserveRules.ts |
| 2026-12-24 | 요청 | 리저브 화면에는 업무 용어를 쓴다(사용자 지시 12-24 23:08 KST): PO별 리저브·배정액·미배정액·사용액·잔액·사용 내역·등록일시·등록자·발생 프로젝트·기존 수기 입력분·이관·환불·소진. 처음 지어낸 말은 용어 표(옛말 → 업무 용어) 한 곳에 적고 시험이 다시 들어오지 못하게 막는다 | src/lib/glossary.ts, tests/glossary.test.ts |
| 2026-12-24 | 다시 찾기 N-08 | 전환 뒤로 미룬 일은 이 표에 내용이 「전환 뒤로 미룸:」으로 시작하는 줄로 적고, 같은 번호를 docs/after-cutover-cleanup.md 「전환 뒤 바꿀 규칙·자료」 표에도 적는다. 두 곳의 번호가 같은지 시험이 본다(코드 주석·메모에만 두면 전환 뒤에도 읽을 때 맞추기가 남는다) | docs/after-cutover-cleanup.md, tests/decision-numbers.test.ts |
| 2026-12-24 | G1-09 | 전환 뒤로 미룸: 업체·카드·분류·클라이언트 이름은 줄·카드 내역에 글자로 복사돼 있어, 이름을 바꾸면 renameCopies 가 복사본을 함께 바꾼다(법카 행사명·행사일 복사본 만들기는 cardKinds.cardEventOf 한 곳으로 모음, 다시 찾기 G1-09). 남은 것은 복사본이 있다는 것 자체다. 옛 표는 예전 인트라넷과 같이 쓰므로 전환 전엔 칸을 못 바꾼다. 전환 뒤 번호 칸으로 잇고 이름은 번호로 읽는다 | src/lib/repo/masters.ts, src/lib/repo/projects.ts |
| 2026-12-24 | G1-11 | 전환 뒤로 미룸: 행사일은 글자 칸(project_date)이 원본이고 시작일 DATE 칸(project_edate)이 따로 있다. 전환 때 글자를 저장 모양 하나(2026.05.01-2026.05.03)로 맞추고, 전환 뒤 시작일·끝일 DATE 칸 둘을 원본으로 삼아 글자 쪼개기(splitProjectDate)를 걷어낸다. 시작일 칸과 글자의 시작일이 다른 줄은 그때 먼저 확인한다 | src/lib/dates.ts, src/lib/legacyNormalize.ts |
| 2026-12-24 | G1-12 | 전환 뒤로 미룸: 법카 줄인지를 카드 번호 칸과 줄 상태 「법카사용」 두 칸으로 본다(isCardLine·cardLineSql 한 곳). 예전 인트라넷이 두 칸을 따로 적어 가져오므로 전환까지 둘 다 본다. 전환 뒤 한 칸으로 합친다 | src/lib/rules.ts |
| 2026-12-24 | G1-14 | 전환 뒤로 미룸: 페이먼트에 묶인 줄은 옛 칸(quo_num 쉼표 글자)과 연결 표(app_payment_line) 두 벌이고 가져올 때마다 맞춘다. 반려한 단계는 결재 기록으로 정하고(다시 찾기 G1-14), 기록이 없는 옛 자료만 줄 상태 글자로 짐작한다. 전환 뒤 연결 표만 원본으로 하고 quo_num 맞추기를 걷어낸다 | src/lib/rules.ts, src/lib/repo/payments.ts, src/lib/repo/paymentLines.ts |
| 2026-12-24 | G2-01 | 전환 뒤로 미룸: 전환 때 계산서 빈 줄(NULL·''·[""]·["",""])을 「없음」 한 모양(NULL)으로 정리하고, 그다음 줄 없이 합계만 있는 것은 그 합계 한 줄로 적는다(다시 찾기 G1-07). 전환 뒤 읽을 때 옛 빈 모양을 맞추는 식(invoiceEmptySql·readInvoices)을 NULL 만 보게 줄이고, 합계를 한 줄로 읽는 fromTotal 과 ProjectForm 의 안내 문구를 걷어낸다 | src/lib/invoices.ts, src/app/(app)/projects/ProjectForm.tsx, src/lib/legacyNormalize.ts, tests/legacy-normalize.test.ts |
| 2026-12-24 | G2-02 | 전환 뒤로 미룸: 팀·아이디 칸의 앞뒤 빈칸은 전환 때 정리한다. 전환 뒤 읽을 때마다 빈칸을 떼는 teamNameSql(목록 조건 곳곳)은 칸을 그대로 견주게 줄이고, 팀은 목록 표(팀 번호)로 잇는다 | src/lib/roleSql.ts, src/lib/legacyNormalize.ts |
| 2026-12-24 | G2-03, G2-08 | 전환 뒤로 미룸: 승인 칸 Y·N·빈칸·소문자와 카드 구분 옛 이름은 전환 때 한 모양으로 정리한다(2026-12-17 결정). 전환 뒤 읽을 때 같게 보던 식(flags.yes·yesSql 의 빈칸·소문자, cardKinds.KIND_ALIAS)을 걷어낸다 | src/lib/flags.ts, src/lib/cardKinds.ts |
| 2026-12-24 | G2-04 | 전환 뒤로 미룸: 줄 상태 빈 값·「페이먼트」는 전환 때 「페이먼트등록」으로 정리한다. 전환 뒤 lineStatusOf·lineStatusSql 의 빈 값 맞춤을 걷어낸다 | src/lib/rules.ts |
| 2026-12-24 | G2-06 | 전환 뒤로 미룸: 금액·날짜는 옛 표에 글자로 저장된다. 전환 때 법카 날짜(사용일·행사일)를 저장 모양 하나(2026.05.01)로 정리한다. 전환 뒤 카드 사용일의 모양 맞춤(REPLACE)을 걷어내고, 금액·날짜 칸은 숫자·DATE 칸으로 넓혀 옮긴 뒤 좁힌다(넓히고 좁히기 규칙). 그때까지 글자 금액 읽기는 storedAmount·sqlMoney 가 같은 빈칸 모음을 쓴다 | src/lib/money.ts, src/lib/repo/cards.ts, src/lib/legacyNormalize.ts, tests/money-sql.test.ts |
| 2026-12-24 | G3-02 | 전환 뒤로 미룸: 프로젝트 번호는 예전 인트라넷처럼 행사명 앞 「[26001]」 글자에 있다(꺼내기는 projectCode 한 곳, 2026-12-10 결정). 전환 뒤 번호 칸을 원본으로 한다 | src/lib/projectCode.ts |
| 2026-12-24 | 다시 찾기 G2-06 | 저장된 금액 읽기의 SQL 짝(sqlMoney)이 쉼표·보통 빈칸만 떼어 탭·줄바꿈·전각 빈칸이 든 금액을 화면과 다르게 읽었다. JS(storedAmount)와 같은 빈칸 모음(roles.EDGE_SPACE)을 뗀다. 같은 답인지 로컬 DB로 본다 | src/lib/money.ts, tests/money-sql.test.ts |
| 2026-12-24 | 다시 찾기 G2-01, G2-06, G1-11 | 전환 때 옛 값 정리에 계산서 빈 줄·법카 날짜·행사일 모양을 더한다. 읽는 답은 그대로(시험). 작업 기록 한 줄은 legacyNormalize.normalizeSummary 한 곳에서 만들어, 정리 대상을 늘리면 형식 검사가 이름 빠짐을 잡는다 | src/lib/legacyNormalize.ts, scripts/sync-job.ts, tests/legacy-normalize.test.ts |
| 2026-12-24 | 다시 찾기 N-12 | 시험 DB 판은 운영과 같아야 한다. 판은 deploy/config.env DB_VERSION 한 곳(처음 설치·시험 막기가 함께 읽는다). 다른 판(MariaDB 등)이면 자동 시험을 시작하지 않고, GitHub 시험 DB 그림이 같은 판인지 시험이 본다 | tests/guard.ts, deploy/config.env, deploy/setup-gcp.sh, tests/db-version.test.ts |
| 2026-12-24 | 다시 찾기 G6-07 | 시험은 준비·정리에서도 오류를 버리지 않는다(`.catch(() => …)` 금지, 접속 닫기와 DB 없을 때 건너뛰기만 예외). 남은 다섯 곳을 고치고 검사로 막는다 | tests/no-swallow.test.ts, tests/sync-merge.test.ts |
| 2026-12-24 | 다시 찾기 G7-04 | 화면 폭 기준(휴대폰 760·칸 두 줄 900·좁은 PC 1300·1100·결재 차례 한 칸 1280·메뉴 접기 1440)은 src/lib/breakpoints.ts 한 곳. CSS @media 는 변수를 못 써 숫자로 적되 시험이 그 값과 같은지 보고, 화면 코드의 matchMedia 는 breakpoints.ts 조건을 쓴다. 여러 규칙이 같이 맞춰야 하는 길이(위 바 높이·메뉴 폭·업체 칸 폭·손가락 높이·아래쪽 메뉴 높이)는 :root 변수 하나로 | src/lib/breakpoints.ts, src/app/globals.css, tests/breakpoints.test.ts |
| 2026-12-24 | 다시 찾기 N-07 | 가져오기 작업(sync-job)의 흐름은 코드 글자를 찾는 시험으로 확인하지 않는다. 시험은 가짜 버킷·Cloud SQL(tests/fakeGcp.ts)을 띄우고 시험 DB에서 한 회차를 실제로 돌려, 갈래마다(덤프 없음·같은 덤프·오래된 덤프·지문 불일치·Cloud SQL 바쁨·새 덤프·기준 없음·전환 뒤 감시·한 달 뒤 정리·회차 겹침·되살리기 중) 운영 DB·기준·기록·버킷이 어떻게 남는지 본다. 작업 주소는 STORAGE_BASE·SQLADMIN_BASE·METADATA_BASE 로 바꿀 수 있고, 한 회차는 work·runOnce 로 부른다 | scripts/sync-job.ts, tests/fakeGcp.ts, tests/sync-job-flow.test.ts, tests/cutover-close.test.ts |
| 2026-12-24 | 요청, 결정 | 화면 문구(단추·칸 이름·안내·오류·출력물)는 지어내거나 풀어 쓴 말이 아니라 업무 용어로 쓴다(사용자 지시 「업무 용어를 사용해야 할 거 아냐!!」). 쓸 말·쓰지 않을 말은 src/lib/glossary.ts 한 곳, 표는 docs/glossary.md, 시험이 src·scripts 화면 글자에서 쓰지 않을 말을 찾는다. 사용자 결정(23:17~18 KST): 화면은 「관리팀」으로 통일(「경영관리」는 직원현황 국 칸 값만), 「견적 줄」→「견적 항목」(조정 항목·지급 항목·「항목 추가」), 점검 낮음 15묶음은 예전 이름이라 그대로. 저장 실패 안내의 칸 이름은 DB 칸 이름 대신 auditLabels 화면 이름(anyFieldLabel) | src/lib/glossary.ts, docs/glossary.md, tests/glossary.test.ts, src/lib/action.ts, src/lib/auditLabels.ts |
| 2026-12-28 | 동시-01, 요청 | DB 연결은 서버 한 대당 10개(db.POOL_SIZE, 예전 5개). 20명 기준: 배포 중 옛·새 서버 4대 × 10 + 가져오기 10 = 50개로 db-g1-small 연결 한도보다 훨씬 작고, 작은 DB라 더 늘려도 빨라지지 않는다. 연결은 10초(DB_LIMITS.acquireMs)까지만 기다리고 「서버에 일이 몰려」로 멈춘다(db.takeConn). 2초 넘게 기다리면 기록한다 | src/lib/db.ts, src/lib/action.ts, tests/concurrency.test.ts |
| 2026-12-28 | 동시-01 | 이름 잠금(tx 의 lock)을 기다리는 저장은 같은 서버 안에서는 연결 없이 메모리에서 차례를 기다리고, 차례가 오면 GET_LOCK 으로 다른 서버와 차례를 지킨다(합쳐 10초). 기다리는 저장이 연결을 쥐어 다른 사람 화면까지 멈추던 것을 없앤다 | src/lib/db.ts |
| 2026-12-28 | 동시-04 | 교착(1213)으로 되돌려진 트랜잭션은 tx 가 한 번 다시 한다. 그래서 tx 안에서는 DB 일만 한다. 안내는 까닭별: 잠금 15초 기다림(1205), 두 번 해도 교착(1213), 연결 기다림 한도 | src/lib/db.ts, src/lib/action.ts |
| 2026-12-28 | 동시-21 | 로그인 확인은 한 요청에 한 번, 질의 하나(session.currentUser 를 cache, repo/members.getSessionMember) | src/lib/session.ts, src/lib/repo/members.ts |
| 2026-12-28 | 동시-03 | 법인카드 수정·삭제는 READ COMMITTED 로 열고, 줄 표에 card_num 색인(ix_line_card)을 건다. 색인만으로는 REPEATABLE READ 의 빈자리 잠금이 다른 프로젝트의 줄 추가를 막았다(로컬 MySQL 8.0 시험) | src/lib/repo/cards.ts, src/lib/schema.ts |
| 2026-12-28 | 동시-05 | 여러 줄을 한 트랜잭션에서 잠글 때는 줄 번호 순(lineLock.lockLinesForEdit). 화면 순서로 잠가 페이먼트 저장(번호 순)과 교착했다 | src/lib/repo/lineLock.ts, (app)/projects/lineActions.ts |
| 2026-12-28 | 동시-06 | 설정 저장(팀 이름 바꾸기·세금 구분 식 포함)은 READ COMMITTED. 리저브 쓰기는 설정 잠금 대신 리저브 잠금과 메뉴 열림 설정 줄(FOR SHARE)을 쓰고, 메뉴 닫기는 그 줄을 FOR UPDATE 로 잡은 뒤 잔액을 센다(settings.inReserveLock·holdReserveSwitch) | src/lib/settings.ts, src/lib/repo/reserve.ts, (app)/settings/actions.ts |
| 2026-12-28 | 동시-07 | 회계 원장 대조표 줄은 프로젝트 행을 먼저 잠근다(없는 줄만 잠그면 둘 다 빈자리를 잡고 교착). 여러 줄 저장은 프로젝트 번호 순 | src/lib/repo/ledger.ts, (app)/ledger/actions.ts |
| 2026-12-28 | 동시-02·11 | 페이먼트 줄 표 맞추기(rebuildPaymentLines)는 잠그지 않고 어긋난 페이먼트를 고른 뒤 그 페이먼트와 줄만 잠가 고친다(두 표 전체를 잠그던 것 없앰, 15분 가져오기 중 페이먼트 저장이 15초 뒤 실패하던 원인). 트랜잭션 밖(서버 시작)에서는 페이먼트마다 한 트랜잭션 | src/lib/repo/paymentLines.ts, src/lib/schema.ts |
| 2026-12-28 | 동시-15 | 이미 지워진 법인카드 내역을 지우면 「그사이 다른 사람이 이미 삭제한 내역입니다」(변경 기록 남기지 않음) | src/lib/repo/cards.ts, (app)/cards/actions.ts |
| 2026-12-28 | 불편-114, 115 | 이월 후보에 행사명 검색·머리글 정렬·건수, 확정한 줄에 「이월 되돌리기」(수정 화면과 같은 carryDecide). 확정은 한 건씩 그대로. 화면이 계산하는 금액으로 정렬하므로 SQL 대신 orderSql 과 같은 규칙의 sort.sortList 를 쓴다 | (app)/projects/carry/page.tsx, src/lib/sort.ts |
| 2026-12-28 | 불편-116 | 대조표 머리글 정렬(출력도 같은 순서)과 화면 아래에 늘 보이는 저장 단추(.actions.stick) | (app)/ledger/page.tsx, src/app/globals.css |
| 2026-12-28 | 불편-104 | 법인카드 목록 검색에 「등록자」(목록에 보이는 이름으로 거름). 검색 칸이 창 폭에 다 들어가지 않으면 칸을 잘라 겹치지 않고 다음 줄로 넘긴다(form.filters.one) | (app)/cards/page.tsx, src/lib/repo/cards.ts, src/app/globals.css |
| 2026-12-28 | 불편-89 | 휴대폰 카드 모양을 이월 후보·대조표에도. 머리글이 두 줄인 표는 둘째 줄의 정렬 단추가 휴대폰에서 숨겨져 있던 것을 .m-cards 공통 규칙에서 고침(.grp-of 가 위 줄 이름을 함께 적음) | src/app/globals.css |
| 2026-12-28 | 불편-36 | 쓰인 업체는 삭제하지 않고 「사용 중지」한다(보유 법인카드·비용 분류와 같은 방식). 중지한 업체는 새 견적 항목에서만 고를 수 없고 이미 적힌 견적 항목·페이먼트는 그대로다. 업체명을 바꾸면 함께 바뀔 건수를 저장 전에 보인다. 같은 이름의 등록이 여럿이면 입금 계좌는 중지하지 않은 등록을 먼저 쓴다 | sql/085_partner_info.sql, src/lib/repo/masters.ts, src/lib/repo/accounts.ts, (app)/partners |
| 2026-12-28 | 불편-38, 결정 | 프로젝트 등록자는 다른 사람이 내 프로젝트에 붙인 법인카드 사용을 「내 행사 아님」으로 돌려보낸다. 누르면 바로 빠지고(사용자 결정: 견적 항목 삭제, CARD_USED.event_num 비움) app_card_return 에 어느 프로젝트에서 누가 보냈는지 남긴다. 관리팀·대표 승인이 끝나면 못 한다. 등록한 사람은 법인카드 화면 위 안내에서 프로젝트를 다시 고른다. 행사명은 CARD_USED.event_tit 에 이미 있으므로 따로 적지 않는다 | sql/086_card_return.sql, src/lib/repo/cards.ts, src/lib/rules.ts |
| 2026-12-28 | 불편-38(함께 고침) | ~~법인카드 사용이 프로젝트 실행가를 바꾸면(붙이기·금액·분류·카드·프로젝트 바꾸기·삭제·「내 행사 아님」) 견적 항목을 고칠 때와 같이 팀장 승인을 풀고 화면에 알린다. 예전엔 카드 사용 저장만 「고치면 승인 풀림」을 거치지 않아 팀장이 본 금액과 관리팀이 승인하는 금액이 달라질 수 있었다. 바뀌었는지는 카드 내역이 아니라 딸린 견적 항목의 저장 앞뒤로 본다(항목이 없던 내역은 메모만 고쳐도 항목이 다시 생긴다). 사용일·사용자·메모만 고쳐 항목이 그대로면 풀지 않는다~~ 아래 2026-12-28 결정 「팀장 승인 뒤 법인카드 사용」으로 바꿈 | src/lib/repo/cards.ts, (app)/cards/actions.ts, tests/card-return.test.ts |
| 2026-12-28 | 불편-36(함께 고침) | 업체·보유 법인카드·비용 분류의 「사용 중지」를 저장 전에만 살펴, 그 사이 중지된 것이 새 내역에 적힐 수 있었다. 저장하는 트랜잭션이 고른 행을 잡고 다시 본다(holdPartner·holdCard·resolveCategory). 중지하는 쪽도 같은 행을 먼저 잡는다. 업체도 「잠그는 차례」의 참조 자료에 든다 | src/lib/repo/masters.ts, src/lib/repo/lines.ts, src/lib/repo/lineLock.ts, tests/delete-race.test.ts |
| 2026-12-28 | 불편-36(함께 고침) | 프로젝트를 복사해 생긴 항목도 새 항목이다. 사용 중지한 업체는 업체명을 비워 복사하고, 사용 중지한 분류는 비우면 무슨 항목인지 알 수 없어 그대로 복사한 뒤, 둘 다 다시 고르라고 화면에 알린다. 원본은 그대로다 | src/lib/repo/projects.ts, (app)/projects/actions.ts, tests/money-pairs.test.ts |
| 2026-12-28 | 불편-40 | 업체·클라이언트를 등록하거나 이름을 바꿀 때 비슷한 이름(빈칸·(주)·주식회사 차이 등)이 있으면 보여 주고 「위와 다른 업체입니다」 표시를 받는다. 표시에는 본 곳의 번호를 담아, 그사이 새로 생긴 비슷한 이름은 다시 묻는다. 비슷한 곳은 몇 곳이든 모두 보인다(안 보이는 곳까지 확인한 것으로 치지 않게). 겹침은 이름 잠금을 잡은 트랜잭션 안에서 본다(두 사람이 동시에 같은 이름을 넣던 틈) | src/lib/partnerRules.ts, src/components/SimilarNameInput.tsx, src/lib/repo/masters.ts |
| 2026-12-28 | 불편-41, 결정 | 클라이언트 이름을 바꾸면 그 코드를 쓰는 프로젝트의 클라이언트 이름도 함께 바꾼다. 관리팀·대표 승인이 끝난 프로젝트는 예전 이름 그대로 둔다(사용자 결정, 업체명 바꾸기와 같은 규칙). 코드는 연결 열쇠라 승인이 끝난 것도 모두 바꾼다. 코드가 같은 옛 클라이언트가 둘이면 어느 쪽 프로젝트인지 알 수 없어 함께 바꾸지 않는다 | src/lib/repo/masters.ts, (app)/clients |
| 2026-12-28 | 불편-43 | 법인카드 사용자는 로그인할 수 있는 직원에서 고르고, 직원이 아니면 「외부 사람(직접 입력)」. 저장은 예전처럼 이름 글자(used_name) | (app)/cards/CardItems.tsx, (app)/cards/actions.ts |
| 2026-12-28 | 불편-102 | 사용일·사용자는 영수증(항목)마다 적는다. 한 항목으로 시작해 「항목 추가」, 한 번에 30건까지. 새 항목은 윗 항목의 사용일·사용자를 이어받는다. 구분·프로젝트·분류·팀·카드는 함께 쓴다 | (app)/cards/CardItems.tsx, (app)/cards/actions.ts |
| 2026-12-28 | 불편-103, 106 | 새 등록은 내 이름과 내가 마지막으로 쓴 카드(사용 중지면 빼고)를 미리 고른다. 등록·수정 뒤에는 보던 목록(검색 조건·페이지)으로 돌아간다 | (app)/cards |
| 2026-12-28 | 불편-107, 결정 | 업체에 사업자등록번호 칸. 숫자 10자리와 검증 숫자를 보고, 같은 번호가 다른 업체명으로 있으면 막는다(한 번호에 업체명 하나). 계좌가 달라 여러 번 등록된 업체는 이름을 바꾸면 같은 번호의 등록이 모두 함께 바뀐다. 새 업체는 번호를 적거나 「사업자 아님」을 표시해야 하고(사용자 결정), 번호 없이 등록된 예전 업체를 고칠 때는 비워 둘 수 있다 | sql/085_partner_info.sql, src/lib/partnerRules.ts, (app)/partners |
| 2026-12-28 | 불편-107(함께 고침) | 업체명을 바꿀 때 이름이 함께 바뀌는 다른 계좌 등록도 같은 검사를 거친다: 바꿀 이름에 이미 같은 계좌번호가 있거나 계좌가 비어 있으면 저장을 멈춘다. 이름을 두고 계좌만 바꿔 같은 이름의 다른 등록과 겹칠 때도 막는다(예전부터 겹치던 것은 계좌를 고치지 않으면 그대로). 계좌번호 칸이 확실한 등록은 번호가 똑같을 때만, 예전 한 칸 글자를 나눈 것은 그 글자 안에 번호가 있을 때 같은 계좌로 본다. 업체명을 바꾸면 무엇이 함께 바뀌는지 안내도 사업자등록번호 칸을 바꾸면 그때의 결과로 바뀐다 | (app)/partners/actions.ts, src/lib/repo/masters.ts, tests/partner-client.test.ts |
| 2026-12-28 | 불편-108, 110 | 업체 찾기에 계좌번호·전화·사업자등록번호(「-」 없이도). 「입금 계좌 없는 업체만」은 페이먼트를 만들 수 있는지 보는 규칙(usableAccount)과 같다 | src/lib/repo/masters.ts |
| 2026-12-28 | 불편-108, 110(함께 고침) | 나눠 둔 계좌가 지금 계좌 칸과 다르면(예전 인트라넷에서 바뀐 뒤 아직 안 나눔) 찾기·거르기·정렬에 쓰지 않는다. 조건은 accountFreshSql 하나, 거르기는 usableAccount 와 같은 답을 내는 usablePartnerSql 하나로 본다 | src/lib/repo/accounts.ts, src/lib/repo/masters.ts, tests/partner-client.test.ts |
| 2026-12-28 | 불편-107(함께 고침) | 번호 없이 저장할 수 있는 것은 번호도 「사업자 아님」 표시도 없던 예전 업체뿐이다. 클라이언트 코드는 앞뒤 빈칸·탭을 무시하고 자기 자신을 뺀 모든 클라이언트와 견준다. 비슷한 곳 확인 표시는 길이로 자르지 않는다(similarOk) | src/app/(app)/partners/actions.ts, src/lib/repo/masters.ts, src/lib/partnerRules.ts |
| 2026-12-28 | 불편-38(함께 고침) | 법인카드 사용을 옮기거나 고칠 때 팀장 승인은 견적이 정말 바뀐 프로젝트만 푼다(프로젝트마다 앞뒤를 견준다) | src/lib/repo/cards.ts, tests/card-return.test.ts |
| 2026-12-28 | 불편-109(함께 고침) | 새 프로젝트·새 견적 항목 등록은 검사보다 먼저 이미 저장한 전송인지 본다: 첫 저장 뒤 업체·분류가 사용 중지됐다고 등록 안 된 것처럼 알리지 않게. 프로젝트 복사는 읽는 그때의 사용 중지 상태로 안내한다 | src/app/(app)/projects/lineActions.ts, src/app/(app)/projects/actions.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 불편-109, 111 | 업체의 페이먼트 건수·클라이언트의 프로젝트 건수를 누르면 그것만 보는 목록으로 간다. 건수는 누르는 사람이 볼 수 있는 것만, 한 번에 세어 잇는다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 불편-112, 113 | 클라이언트 코드 칸에 예시. 업체·클라이언트·보유 법인카드 등록 양식은 단추를 눌러야 펼친다(직원현황과 같은 `?new=1`). 저장이 거절되면 펼친 채 적던 내용이 남는다 | (app)/partners, (app)/clients, (app)/cards/master |
| 2026-12-28 | 불편-89 | 업체·클라이언트·직원현황·보유 법인카드도 휴대폰에서 카드 모양(.m-cards) | (app)/partners/page.tsx, (app)/clients/page.tsx, (app)/members/page.tsx, (app)/cards/master/page.tsx |
| 2026-12-28 | 불편-117 | 시스템 설정에서 고치고 저장하지 않은 묶음에 「저장 안 됨」. 원본은 InputGuard 가 폼에 다는 data-dirty 하나. 한 묶음을 저장하면 주소의 `sec` 때문에 다른 화면으로 여겨 다른 묶음의 적던 표시가 사라지던 것도 고침(FLASH_KEYS 에 sec) | src/components/InputGuard.tsx, src/lib/flashParams.ts, src/components/keepGroup.ts |
| 2026-12-28 | 불편-106(함께 고침) | ① 화면이 다 켜지기 전에 적은 글자는 저장이 거절되면 사라졌다: 첫 화면의 기준값을 지금 값이 아니라 서버가 보낸 값으로 적는다. ② 검색 칸 밖의 「전체 보기」처럼 조건을 바꾸는 링크를 누르면 고르는 칸에 앞 조건이 남았다: 조건이 바뀌는 링크는 화면을 새로 연다 | src/components/FormKeeper.tsx, src/components/InputGuard.tsx |
| 2026-12-28 | 다시 전송된 등록 | 새로 등록하는 저장은 겹침·사용 중지 검사보다 먼저 두 번째 전송인지(firstTime) 본다. 거꾸로면 방금 내가 등록한 것과 겹친다고 잘못 알린다. 시험이 업체·클라이언트·법인카드·보유 법인카드·비용 분류·대조표·직원현황의 순서를 본다 | (app)/cards/master/actions.ts, (app)/settings/categories/actions.ts, (app)/cards/actions.ts, tests/once-token.test.ts |
| 2026-12-28 | 불편-38(함께 고침) | 법인카드 사용에 딸린 견적 항목은 카드 번호와 함께 카드가 붙은 프로젝트 안에서만 찾아 고치고 지운다. 카드 번호만 보면 옛 자료가 어긋나 다른 프로젝트에 남은 항목까지 승인도 보지 않고 바뀐다. 그렇게 남은 항목은 사용 내역이 없어진 항목과 같이 견적 화면에서 관리팀이 지운다. 지운 항목이 없으면 실행가가 그대로라 팀장 승인을 풀지 않는다 | src/lib/repo/cards.ts, src/lib/repo/lineLock.ts, tests/card-return.test.ts |
| 2026-12-28 | 불편-36(함께 고침) | 위에 등록·수정 양식이 열리는 목록(업체·클라이언트·보유 법인카드·직원현황)의 줄 단추는 열려 있는 양식을 주소에 남기고 돌아온다(rowBack). 목록 주소로만 돌아오면 양식이 닫혀 적던 내용이 사라진다. 고치던 것을 지웠을 때만 닫는다 | src/lib/form.ts, (app)/partners, (app)/clients, (app)/cards/master, (app)/members, tests/form-back.test.ts |
| 2026-12-28 | 불편-117(함께 고침) | 저장·삭제가 끝나 화면을 옮기면 Next 가 화면을 통째로 새로 붙여(주소가 같아도), 같은 화면의 다른 폼에 적던 내용이 사라졌다. 보낼 때 다른 폼들의 내용도 적어 두었다가 새로 붙은 같은 폼에 채운다. 목록 줄의 단추, 설정의 다른 묶음, 견적·페이먼트 화면의 다른 항목 모두 이 하나로 지킨다. 사용자가 「떠날까요」에서 버린 내용은 되살리지 않는다 | src/components/FormKeeper.tsx |
| 2026-12-28 | 기준 자료 삭제 기록 | 클라이언트·보유 법인카드·비용 분류의 삭제와 소분류 추가도 변경 기록을 같은 트랜잭션에서 남긴다. 쓰는 곳 세기·안내·기록은 모두 잠근 뒤 다시 읽은 행으로 한다 | src/lib/repo/masters.ts, tests/audit-in-tx.test.ts, tests/delete-race.test.ts |
| 2026-12-28 | 동시-08 | 사용자 결정(12-28 21:10 KST 카드): 평일 근무 시간(9~19시 한국, 공휴일도 평일처럼·공휴일 목록 없음)에 main 에 합친 것은 19시 정해진 배포(평일 10:00 UTC)가 올리고, 그 밖의 시간에 합친 것은 곧바로 배포한다. 급한 것은 PR 에 「급함」 표시를 붙이거나 Actions 「Run workflow」로 곧바로. 정해진 배포는 지금 직원 접속을 받는 운영 버전에 배포 대상 변경이 다 들어 있으면 건너뛴다. 규칙 값은 deployWindow.ts·config.env(WORK_HOURS·URGENT_LABEL)·워크플로 cron 이 같고(시험), 배포 뒤처짐 경고도 main 에 들어온 것마다 그 배포 예정 시각(「급함」은 합친 때)부터 잰다. 근무 시간인지는 실행이 시작된 때가 아니라 합친 때로 본다. 운영 버전이나 main 을 읽지 못하면 배포하지 않고 멈춘다. 정해진 배포는 올려 봤지만 접속을 받지 않는 버전(시험 접속 실패·손으로 되돌림)을 저절로 다시 올리지 않고, 어떤 배포든 차례가 온 뒤 운영에 더 새 버전이 있으면 건너뛴다(deploy_skip, 기다리는 배포는 queue: max 로 모두 차례대로) | src/lib/deployWindow.ts, deploy/common.sh, deploy/config.env, .github/workflows/deploy-intranet.yml, src/lib/deployLag.ts, tests/deploy-window.test.ts |
| 2026-12-28 | 동시-08 | 배포 뒤 옛 화면에서 저장을 누르면(Next.js 가 저장 함수 이름표를 모름 → UnrecognizedActionError, 또는 화면 조각 못 받음) 연결 오류 대신 「새 버전이 나왔습니다. 새로고침 뒤 다시 저장해 주세요」(사용자가 정한 글). 폼 저장은 FormKeeper 가 새로고침 뒤 적던 내용을 다시 채운다(로컬 화면에서 확인). 표(줄마다 바로 저장·줄 추가·일괄 저장·삭제)도 FormKeeper 가 그 화면의 고치던 줄·새 항목을 새로고침 뒤 채운다(고치기 전 내용도 함께 두어, 그사이 남이 고쳤으면 겹침으로 알린다. 새 항목은 한 번용 표도 되돌려 두 번 등록되지 않는다). ~~rowKeep.ts~~ 는 같은 일을 하는 두 벌이라 합치며 없앴다. 알아보는 규칙은 staleVersion.ts 한 곳, 설치된 Next.js 가 같은 이름·글을 쓰는지 시험이 본다 | src/lib/staleVersion.ts, src/app/error.tsx, src/app/global-error.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/components/FormKeeper.tsx, tests/stale-version.test.ts, tests/keep-form.test.ts |
| 2026-12-28 | 동시-09 | 전환 예약 전에 최근 20분(CUTOVER_QUIET_MIN) 안에 저장한 사람을 예약 화면에 보이고 확인 창에도 적는다(변경 기록에서 로그인·열람·시스템 빼고). 저장이 막히는 동안(전환·되살리기)은 모든 화면 위에 같은 안내 띠를 보인다(savesBlocked 한 곳). 열어 둔 화면은 메뉴를 옮길 때·탭으로 돌아올 때·보고 있는 동안 1분마다 다시 묻는다(SiteNotes) | src/lib/audit.ts, src/lib/cutover.ts, src/app/(app)/settings/sync/page.tsx, src/app/(app)/layout.tsx, src/components/SiteNotes.tsx, tests/site-notes.test.ts |
| 2026-12-28 | 동시-10 | DB 되살리기는 운영 DB 를 비우기 전에 그 시각 한 시간 전부터의 변경 기록을 CSV 로 내보내고(파일을 확인하지 못하면 비우지 않고 멈춤), 되살린 뒤 되살린 DB 에 없는 것만(같은 초·늦게 끝난 저장도 빠지지 않게) 제목 앞에 「[되살리기로 사라짐] 」을 붙여 변경 기록에 다시 넣는다(로그인·열람은 표시 없이). 누가 무엇을 다시 입력해야 하는지는 변경 기록 화면에서 본다. CSV 는 escape 5C·quote 22 로(기본 escape 는 NULL 을 못 되돌림, 로컬 왕복 시험). 시스템 설정의 비밀 칸(반려 메일 비밀번호)은 그 시각 것이 예전 서명 키로 잠겨 있을 수 있어 지금 것을 둔다(칸 이름은 settingsRules SECRET_KEYS 와 시험으로 맞춤) | deploy/restore-db.sh, deploy/common.sh, src/lib/restoreHold.ts, tests/restore-hold.test.ts |
| 2026-12-28 | 동시-23 | 사용자 결정(12-28 카드 「그대로, 전환 뒤 사라지는지 확인」): 운영 DB 크기는 그대로 둔다. 전환으로 15분 가져오기가 끝난 뒤에도 느려짐이 남는지 느려짐 경보(동시-25)로 확인한다 | deploy/config.env |
| 2026-12-28 | 동시-24 | 사용자 결정(12-28 카드 「그대로 0대(지금)」): 웹 서버 최소 대수는 0 그대로(아침 첫 접속이 몇 초 느릴 수 있음) | deploy/common.sh |
| 2026-12-28 | 동시-25 | 느려짐은 새 경보를 만들지 않고(2026-12-24 「경보 메일 더 늘리지 않음」) 이미 켠 경보로 보낸다: 저장 한 번이 5초를 넘으면 ERROR 「[action] 느림: …」(「서버 오류 기록」 경보), 가져오기 합치기가 표를 5초 넘게 잠그면 「[sync] 경고:」(「가져오기 경고」 경보). DB 연결을 2초 넘게 기다린 것도 「[db] 느림: …」. 한도는 slow.ts 한 곳 | src/lib/slow.ts, src/lib/log.ts, src/lib/action.ts, scripts/sync-job.ts |
| 2026-12-28 | 동시-26 | 웹·가져오기는 비밀을 판 번호로 고정해 읽는다(배포는 운영 웹이 쓰는 판을 이어 씀, common.sh secret_ver). 판을 바꾸는 일은 rotate-secret.sh 한 곳: 로그인 서명 키는 예전 키를 SESSION_SECRET_PREV 로 함께 넣어 반려 메일 비밀번호를 새 키로 다시 잠그고 서버가 「모두 지금 열쇠로 풀림」을 남긴 뒤 뺀다. DB 비밀번호는 예전 것도 함께 통하게 넣고 웹·가져오기를 옮긴 뒤 막는다. 새 판을 만들기 전에 웹·가져오기를 지금 판 번호로 고정하고 시험 주소를 없앤다(배포도 끝나면 시험 주소를 지운다). 멈추면 같은 명령으로 이어서 하고(DB 비밀번호는 꼬리표 db-rotate 로 어디까지 했는지 앎), 접속이 가장 새 버전이 아니면 시작하지 않는다. 열쇠가 없는 가져오기 작업은 잠긴 값을 「없음」으로 읽는다. 자동 배포 계정은 판 번호를 못 읽어 처음엔 latest 로 남는다. 새 판은 rotate-secret.sh 만 넣고 그때 고정하므로 따로 할 일은 없다(바로 고정하려면 `rotate-secret.sh pin`) | src/lib/secretBox.ts, src/lib/settings.ts, deploy/common.sh, deploy/rotate-secret.sh, docs/operations.md, tests/secret-box.test.ts, tests/ops-safety.test.ts |
| 2026-12-28 | 동시-12, 결정 | 다시 저장 충돌(남이 먼저 저장해 거절됨) 때 「내가 고친 칸만 채우기」(사용자 결정): 내가 안 고친 칸은 남이 저장한 새 값, 나만 고친 칸은 내 값, 둘이 다르게 고친 칸은 내 값을 두고 노랗게 칠해 다른 사람 값을 함께 보이고 「그 값으로」 단추를 둔다. 예전엔 화면의 모든 칸을 내 값으로 되돌려 그대로 저장하면 남이 고친 칸이 옛 값으로 돌아갔다. 규칙은 lib/mergeMine 한 곳(폼·페이먼트 표 줄 공통). 수정 화면은 지문을 ActionForm 의 ver 로 보내 지문이 바뀌면 폼을 새 값으로 다시 그린다(숨은 _ver 를 화면마다 적지 않는다) | src/lib/mergeMine.ts, src/lib/lineMerge.ts, src/components/FormKeeper.tsx, src/components/ActionForm.tsx, src/components/LineCells.tsx, tests/merge-mine.test.ts, tests/fresh.test.ts |
| 2026-12-28 | 동시-13·14 | 비용 분류(대분류·소분류) 이름 바꾸기와 보유 법인카드 수정도 다른 수정처럼 잠근 뒤 화면 지문을 견준다. 바꾸기 전 이름은 잠근 행에서 읽는다(예전엔 잠그기 전에 읽어, 그사이 바뀐 이름으로 줄·카드 내역을 찾지 못할 수 있었다). 대분류 추가·이름 바꾸기는 대분류 잠금 안에서 이름 겹침을 본다 | src/lib/repo/masters.ts, (app)/settings/categories/actions.ts, (app)/cards/master/actions.ts, tests/fresh.test.ts |
| 2026-12-28 | 동시-16 | 변경 기록의 「바꾼 뒤」 값은 저장한 트랜잭션 안에서 읽는다(다른 분야 I-03 를 프로젝트·복사·이월·카드 사용·견적 줄·클라이언트·카드·분류 저장까지 넓힘). 저장 함수는 alsoDo(c, …)로 같은 연결을 넘긴다. 시험이 트랜잭션 밖에서 다시 읽어 기록하는 코드를 찾는다 | tests/audit-in-tx.test.ts, src/lib/repo/projects.ts, src/lib/repo/cards.ts, src/lib/repo/masters.ts |
| 2026-12-28 | 동시-17, 결정 | 예전 인트라넷에서 고친 칸이 새 인트라넷에서도 고쳐져 가져오기가 버리면(남기는 값은 그대로 새 인트라넷 값), 그 건의 프로젝트 수정·실행가·페이먼트 화면 위에 띠로 알린다. 최근 7일, 모든 직원에게, 메일 없음(사용자 결정). 기록은 가져오기의 「양쪽수정」 기록을 그대로 쓴다 | src/lib/syncDrop.ts, src/lib/cutover.ts(syncDropsFor), src/components/SyncDropNote.tsx, tests/sync-drop.test.ts |
| 2026-12-28 | 동시-18 | 팝업 창 이름은 종류+문서마다 다르다(예전엔 종류마다 하나라 다른 문서를 열면 적던 창이 바뀌었다). 같은 문서 창이 이미 열려 있으면 다시 불러오지 않고 앞으로 가져온다 | src/components/Pop.tsx, tests/pop-name.test.ts |
| 2026-12-28 | 동시-19 | 공용 PC에서 적던 내용 되살리기는 적은 사람(직원 번호)이 지금 로그인한 사람과 같을 때만 채운다 | src/components/FormKeeper.tsx, (app)/layout.tsx |
| 2026-12-28 | 동시-20, 결정 | 위쪽 로그아웃 옆에 「모든 기기에서 로그아웃」 단추를 둔다. 비밀번호를 바꿀 때와 같은 로그인 끊기(cutSessions)를 쓴다. 동시 로그인은 그대로 둔다(사용자 결정) | src/app/login/actions.ts, (app)/layout.tsx, tests/login-lock.test.ts |
| 2026-12-28 | 동시-22, 결정 | 2026-12-16 「로그인은 손대지 않음」을 바꾼다(사용자 결정): 같은 아이디로 비밀번호를 5번 연달아 틀리면 계정이 잠기고, 관리팀이 직원현황 「잠금 풀기」로 푼다. 맞히면 셈은 0, 새 비밀번호를 정하면(직원 수정·내정보수정·복구 명령) 잠금도 풀린다. 잠기지 않은 실패는 아이디가 있든 없든 같은 글로 답한다. 동시에 여러 번 틀려도 한 문장 UPDATE 로 세어 빠지지 않는다 | sql/081_account_lock.sql, src/lib/repo/members.ts, src/app/login/actions.ts, (app)/members/actions.ts, (app)/members/page.tsx, tests/login-lock.test.ts |
| 2026-12-28 | 동시-12, 1차 검토 1~5·7~11 | 되돌아온 화면에서 적던 폼은 그 폼의 식별 칸(num·pro_num 등)으로 찾고, 없으면 채우지 않는다(차례로 찾으면 목록이 당겨졌을 때 다른 건에 채웠다). 칸 기준값은 저장이 끝났을 때만 새로 적는다(안내를 주소에서 뗄 때는 그대로). 값을 스스로 들고 있는 부품(분류·계산서 줄·세금 구분 표·새 줄·줄 표)은 묶음으로 직접 되채운다(keepGroup). 대분류·소분류와 계산서 줄은 한 묶음으로 합친다. 새 줄은 일괄 저장이 끝났을 때만 비운다 | src/lib/keepForm.ts, src/lib/lineMerge.ts, src/components/keepGroup.ts, src/components/FormKeeper.tsx, tests/keep-form.test.ts, tests/merge-mine.test.ts |
| 2026-12-28 | 동시-12, 1차 검토 6 | 지급예정일은 화면이 본 날짜·미리 넣어 준 날짜를 함께 보낸다: 그사이 다른 사람이 바꿨는데 나는 안 고쳤으면 새 날짜를 두고, 둘이 다르게 고쳤으면 저장·승인하지 않고 두 날짜를 알린다. 칸은 PayDueField 하나로 그린다 | src/lib/payDue.ts, src/components/PayDueField.tsx, tests/pay-due.test.ts |
| 2026-12-28 | 동시-13·16, 1차 검토 12·13·15 | 프로젝트 이월은 프로젝트 행을 잠근 뒤 읽고 정한다(withCarry, 프로젝트 저장과 같은 행). 프로젝트 저장의 「바꾼 뒤」 값은 계산서까지 적은 뒤 읽는다. 소분류 추가는 잠근 뒤의 대분류 이름을 적는다 | src/lib/repo/carry.ts, src/lib/repo/projects.ts, src/lib/repo/masters.ts |
| 2026-12-28 | 동시-04, 1차 검토 14 | 원본(카드·분류·업체) 행을 복사본보다 먼저 잠그는 예외는 그대로 둔다. 같은 원본을 쓰는 줄 저장과 엇갈려 교착이 나면 tx 가 되돌려진 쪽을 다시 해 둘 다 저장된다. 시험이 그 차례를 실제로 일으켜 본다 | src/lib/repo/masters.ts, tests/lock-breadth.test.ts |
| 2026-12-28 | 동시-22, 1차 검토 16 | 한 파일에서 같은 표에 칸을 더할 때는 한 ALTER 로 한다. 칸 더하기는 됐는데 기록 전에 끊긴 문장은 다음에 켤 때 끝난 것으로 본다(그 칸이 모두 있을 때만) | src/lib/schema.ts, tests/schema-resume.test.ts |
| 2026-12-28 | 동시-22, 1차 검토 17 | DB 되살리기는 저장 막기를 풀기 전에 웹을 새로 켜서 표를 지금 코드에 맞춘다(되살린 표에는 그 뒤 배포가 더한 칸이 없다). 새로 켜지지 못하면 막은 채로 멈춘다. --release 도 같다 | deploy/restore-db.sh, docs/operations.md, tests/restore-schema.test.ts |
| 2026-12-28 | 동시-17·18, 1차 검토 18·19 | 팝업에서 새 페이먼트를 저장하면 창 이름을 그 페이먼트의 것으로 바꾼다. 버린 수정 띠는 건·칸마다 가장 최근 것 하나를 모두 보인다(50줄에서 자르지 않음) | src/components/Pop.tsx, src/lib/cutover.ts |
| 2026-12-28 | 합본-49, 결정 | 전환 때 번호가 바뀐 프로젝트를 프로젝트 목록 위 띠로 30일 동안 모든 직원에게 알린다(사용자 결정 「목록 위 띠로 30일」). 근원: 바뀐 기록이 관리팀만 여는 가져오기 화면에만 있었다 | src/lib/repo/renumber.ts, src/lib/renumber.ts, src/components/RenumberNote.tsx, tests/renumber.test.ts |
| 2026-12-28 | 합본-39 | 프로젝트 복사는 새 행사일을 먼저 묻고 그 해로 번호를 매긴다. PO 번호는 복사하지 않는다(다른 행사의 발주 번호다). 원본 날짜로 복사해 올해 행사가 지난해 번호를 받고도 번호를 바꿀 수 없었다 | src/components/CopyProject.tsx, (app)/projects/actions.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 합본-90 | 프로젝트 등록·수정 화면의 「새로 등록」으로 클라이언트를 바로 등록하고 고른다. 검사는 클라이언트 화면과 같다: 빈칸은 needClient, 이미 쓰는 이름·코드는 저장과 같은 트랜잭션의 masters.checkClientTaken | src/components/ProjectPairs.tsx, (app)/clients/actions.ts, src/lib/repo/masters.ts, src/components/AskDialog.tsx, src/components/useAsk.ts |
| 2026-12-28 | 합본-91 | PO 번호가 있으면 PO 여부는 「있음」이다(po.poOf). 화면과 저장이 이 규칙을 함께 쓴다. 예전엔 「없음」인 채 적은 번호를 서버가 말없이 버렸다. 두 칸은 서로를 바꾸므로 한 덩어리로 쥐고 되채운다(useKeptValue). 한 칸씩 되채우면 여부를 넣는 순간 번호가 지워졌다 | src/lib/po.ts, src/components/ProjectPairs.tsx, tests/po.test.ts |
| 2026-12-28 | 합본-99, 결정 | 계산서 발행일·금액은 관리팀·대표와 담당 팀에게만 보인다(사용자 결정 「담당 팀에게만 보이기」). 공통 프로젝트라도 다른 팀에는 안 보인다. 적는 것은 그대로 관리팀·대표만. 공통 프로젝트를 함께 보는 다른 팀에는 목록의 계산서 합계와 선수금 안내만 예전처럼 보인다(사용자 결정 2026-12-28 「지금처럼 합계는 보이기」) | src/lib/roles.ts, (app)/projects/ProjectForm.tsx, tests/po.test.ts |
| 2026-12-28 | 합본-93, 결정 | 실행가 화면에서 항목을 위·아래로 옮기고 바로 아래에 복사한다. 바꾼 순서는 견적서·완료보고서와 인쇄에도 쓴다(사용자 결정 「모든 화면과 인쇄에」). 순서는 새 표 app_line_order, 읽는 규칙은 lineOrder.lineOrderSql 하나. 순서만 바꾸는 것은 금액이 그대로라 팀장 승인을 풀지 않고, 찾기를 건 동안에는 옆 항목이 보이지 않으므로 옮기는 단추를 숨긴다. 항목 복사와 프로젝트 복사는 lines.copyLines 하나 | sql/088_line_order.sql, src/lib/repo/lineOrder.ts, src/lib/repo/lines.ts, src/components/LineOrder.tsx, tests/line-order.test.ts |
| 2026-12-28 | 합본-95·96 | 실행가 화면: 고른 항목 수·실행가 합계와 「같은 업체 모두 고르기」를 화면 아래에 붙여 보이고, 「안 올린 것만」으로 페이먼트를 안 올린 항목만 본다 | src/components/PickSum.tsx, (app)/projects/[id]/lines/page.tsx |
| 2026-12-28 | 합본-92 | 실행가 화면에 적힌 업체명이 업체등록에 없으면 표 위에 알리고 그 이름이 채워진 등록 화면을 연다. 예전엔 페이먼트를 올릴 때에야 알았다. 이름이 페이먼트 업체명 한도(45자, rules.PAY_COMPANY_MAX)를 넘으면 등록해도 올릴 수 없으므로 등록 대신 이름을 줄이라고 안내한다 | src/lib/repo/masters.ts, (app)/projects/[id]/lines/page.tsx, (app)/partners/page.tsx |
| 2026-12-28 | 합본-66, 결정 | 업체명 고르기 목록은 적은 글자가 든 업체만 서버에서 받는다(사용자가 고치기로 더함). 예전엔 화면을 열 때마다 모두 받았다 | src/components/PartnerNames.tsx, (app)/partners/names/route.ts, src/lib/repo/masters.ts |
| 2026-12-28 | 합본-97·98·126 | 견적서에 「인쇄」와, 고칠 수 있는 항목마다 실행가 화면의 그 항목으로 가는 「수정」을 둔다. 간 항목은 노랗게 보인다. 실행가 화면 위쪽 길 표시는 「프로젝트 목록」 | (app)/projects/[id]/quotation/page.tsx, src/lib/lineAnchor.ts, src/components/HashRow.tsx |
| 2026-12-28 | 합본-127 | 완료보고서 화면과 인쇄본의 머리 정보·합계 이름·수익률은 reportInfo 한 곳에서 만든다. 두 곳에 따로 적혀 이름과 칸이 달랐다 | src/lib/reportInfo.ts, src/components/ReportPrint.tsx, tests/print-doc.test.ts |
| 2026-12-28 | 합본-88 | 원인이 딸린 표시(「등록 계좌와 다름」·「팀장 없음」 등)는 누르면 원인을 펼치는 Why 하나로 그린다. 풍선 글(title)은 휴대폰에서 볼 수 없었다. 시험이 title 만 쓴 표시를 찾는다 | src/components/Why.tsx, tests/why.test.ts |
| 2026-12-28 | 합본-81 | 프로젝트 목록의 행사명 칸으로 장소와 견적 항목의 업체명도 찾는다. 업체명 훑기는 찾기 한 번에 한 번만 한다(projects.withCompanyMatch) | src/lib/repo/projects.ts, tests/line-order.test.ts, tests/search.test.ts |
| 2026-12-28 | 합본-62 | 출력물 머리의 출력일에 시각과 출력한 사람을 함께 찍는다(「2026.12.24 15:30 · 홍길동」). 인쇄하는 순간의 시각이다 | src/components/PrintedAt.tsx, src/components/PrintHead.tsx, tests/print-doc.test.ts |
| 2026-12-28 | 합본-87 | 모든 팀이 보는 공통 프로젝트는 목록의 행사명 옆에 「공통」을 붙인다 | (app)/projects/page.tsx |
| 2026-12-28 | 검토 반영 | 두 번 눌림 방지 표의 모양은 onceToken 하나다. 화면 부품 세 곳이 저마다 만들던 대체값을 서버가 알아보지 못해 두 번 저장을 막지 못했다. 모양이 틀린 표는 없는 것으로 치지 않고 저장을 거절한다. 같은 표가 또 오면 그 자리 저장(reply)도 첫 전송이 만든 화면의 주소를 돌려준다 | src/lib/onceToken.ts, src/lib/action.ts, tests/once-shape.test.ts |
| 2026-12-28 | 검토 반영 | 견적 항목을 바꾸는 저장은 프로젝트를 잠근 뒤 권한도 다시 본다(lockOpenProject 가 누가 하는지를 꼭 받는다). 화면을 연 뒤 담당 팀이 바뀌면 저장하지 않는다. 프로젝트 복사도 원본을 잠근 뒤 다시 읽어 복사한다 | src/lib/repo/projects.ts, tests/db-flow.test.ts |
| 2026-12-28 | 검토 반영 | 클라이언트의 겹침 검사는 이름 잠금을 잡은 저장 트랜잭션 안에서 한다. 따로 보면 두 사람이 동시에 등록할 때 둘 다 들어갔다. 띄어쓰기로 보는 글자는 이름 앞뒤를 떼는 것과 같은 모음(roles.EDGE_SPACE = JS 의 \s, 전각·얇은 빈칸 등 모두) 하나를 화면 값과 저장된 값에 함께 쓴다 | src/lib/roleSql.ts, src/lib/sort.ts, src/lib/repo/masters.ts, tests/role-sql.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 인쇄 단추가 있는 화면은 모두 「저장 전」 안내(PrintUnsaved)를 둔다. 견적서처럼 화면을 그대로 찍는 곳은 안내만 찍고 나머지는 뺀다 | src/components/PrintButton.tsx, src/app/globals.css, tests/print-unsaved.test.ts |
| 2026-12-28 | 검토 반영 | 사유(비고) 없는 옛 조정 항목은 복사하지 않는다: 복사도 새 항목을 만드는 일이라 사유를 꼭 적는 규칙이 같다. 항목 복사는 먼저 사유를 적으라고 막고, 프로젝트 복사는 그 항목만 빼고 몇 건을 뺐는지 알린다(잠긴 원본은 담당자가 고칠 수 없어 막으면 복사할 길이 없다) | src/lib/rules.ts, src/lib/repo/lines.ts, (app)/projects/actions.ts, (app)/projects/lineActions.ts, tests/line-order.test.ts |
| 2026-12-28 | 검토 반영 | 프로젝트 번호의 해가 0으로 시작하면(2000~2009·2100년) 숫자로 적힌 최댓값에 앞자리 0이 없다. 다음 번호는 해에서도 그 0을 떼고 견준다. 예전엔 못 알아보고 001을 다시 냈다 | src/lib/projectCode.ts, tests/rules.test.ts |
| 2026-12-28 | 검토 반영 | 만드는 저장은 이미 저장한 전송인지(firstTime)를 권한·잠금 검사보다 먼저 본다. 첫 저장 뒤 원본이 지워지거나 잠기면 저장됐는데도 안 된 것처럼 알렸다. 새 저장의 권한 검사는 그대로 한다 | (app)/projects/actions.ts, (app)/projects/lineActions.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 두 번 눌림 방지 표에 첫 저장의 안내 글(made_msg)도 적어, 같은 전송이 다시 오면 「이미 저장」 뒤에 첫 저장 결과를 이어 알린다. 예전엔 주소만 남아, 응답이 끊겨 다시 누른 사람은 새 번호나 복사에서 빠진 항목을 몰랐다 | sql/089_submit_token_msg.sql, src/lib/action.ts, tests/once-token.test.ts |
| 2026-12-28 | 검토 반영 | 번호부여 기록에서 예전 번호가 있었는지는 oldCode 로만 본다. 겹친 상대(holder)가 없다고 「번호 없음」으로 적으면 여섯 자리로 적힌 옛 번호가 사라진다 | src/lib/renumber.ts, tests/renumber.test.ts |
| 2026-12-28 | 검토 반영 | 견적 항목 순서·업체명 고치기·삭제와 프로젝트 복사·삭제의 변경 기록은 저장과 같은 트랜잭션에서, 잠근 뒤 읽은 내용으로 적는다. 잠그기 전에 읽은 이름을 적으면 그사이 고친 내용과 어긋난다 | (app)/projects/lineActions.ts, (app)/projects/actions.ts, src/lib/repo/projects.ts, src/lib/repo/lineLock.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 프로젝트·견적 항목을 만드는 저장의 결과(새 번호, 빠진 항목, 풀린 팀장 승인, 갈 화면)는 저장과 같은 트랜잭션에서 두 번 눌림 방지 표에 적는다(once.keepResult). 저장 뒤 따로 적으면 그 사이 끊기거나 같은 전송이 동시에 올 때 다시 보낸 사람이 결과를 몰랐다 | src/lib/once.ts, src/lib/db.ts, (app)/projects/actions.ts, (app)/projects/lineActions.ts, tests/once-token.test.ts |
| 2026-12-28 | 검토 반영 | 업체명 고치기의 변경 기록은 고치기 전과 뒤를 같은 읽기(getLine)로 견준다. 서로 다른 읽기를 견주면 고치지 않은 비고까지 바뀐 것으로 적힌다 | src/lib/repo/lineLock.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 새 항목 줄의 등록 결과 안내는 줄이 사라진 뒤에도 화면 아래에 닫을 때까지 보인다(「팀장 승인이 풀렸습니다」 포함). 예전 계좌 칸 원문은 은행·계좌·예금주 가운데 빈 칸이 있어도 보인다 | src/components/NewLineRows.tsx, src/lib/bankAccount.ts, (app)/partners/page.tsx, tests/once-shape.test.ts, tests/bank-account.test.ts |
| 2026-12-28 | 검토 반영 | 프로젝트 양식에서 짝을 이루는 칸(PO 여부·번호, 클라이언트·담당자, 행사 시작·종료일)은 한 묶음으로 쥐고 견준다. 칸마다 따로 합치면 두 사람 값이 섞여 아무도 정하지 않은 기간·번호가 저장됐다. PO 는 번호가 있으면 「있음」으로 읽어 뜻으로 견준다(가져오기도 같다) | src/components/ProjectPairs.tsx, src/lib/sameSaved.ts, src/lib/po.ts, scripts/syncMerge.ts, src/lib/legacyNormalize.ts, tests/same-saved.test.ts |
| 2026-12-28 | 검토 반영 | 항목 순서는 「한 칸」이 아니라 화면에서 맞붙어 보이던 항목의 위·아래로 옮긴다. 한 칸으로 받으면 응답이 끊겨 다시 누를 때 두 칸 옮겨졌다. 순서를 적기 전에 항목을 번호 순으로 잠그고, 항목이 지워지거나 다른 프로젝트로 가면 순서도 지운다 | src/lib/repo/lineOrder.ts, (app)/projects/lineActions.ts, src/lib/repo/cards.ts, tests/line-order.test.ts |
| 2026-12-28 | 검토 반영 | 복사는 원본 항목을 잠근 뒤 세고 베낀다. 따로 하면 알린 수와 들어간 항목이 어긋났다. 수량·일수가 빈 옛 항목은 견적가를 계산한 대로 1로 적고, 빠진 항목은 번호까지 기록한다 | src/lib/repo/lines.ts, src/lib/repo/projects.ts, tests/line-order.test.ts |
| 2026-12-28 | 검토 반영 | 프로젝트·견적 항목 삭제는 화면이 본 지문을 받는다. 예전엔 지울 수 있는지만 다시 보아, 화면을 연 뒤 다른 사람이 더한 계산서나 고친 항목이 확인 없이 지워졌다. 프로젝트의 지문은 함께 지워지는 계산서·견적 항목·이월·회계 원장 대조표까지. 변경 기록에도 그 값을 모두 남긴다 | src/lib/repo/projects.ts, src/lib/repo/lineLock.ts, (app)/projects/actions.ts, tests/audit-1216.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 저장을 마쳤다는 DB 의 답이 끊기면 두 번 눌림 방지 표가 남았는지로 저장됐는지 확인하고, 그래도 모르면 모른다고 알린다. 예전엔 저장됐는데도 「저장하지 못했습니다」가 떴다. 오류 화면도 「저장되지 않았다」고 단정하지 않는다 | src/lib/db.ts, src/lib/action.ts, src/app/error.tsx, tests/once-token.test.ts |
| 2026-12-28 | 검토 반영 | 그사이 바뀌어 거절한 저장(지워짐·승인·결재 진행)은 StaleError 로 알려 화면이 새 내용을 받게 한다. 막힌 까닭은 stuckWhy 하나가 가른다: 프로젝트 승인으로 막혔는데 「페이먼트 결재가 진행되어」라고 알렸다 | src/lib/form.ts, src/lib/rules.ts, src/lib/repo/lineLock.ts, tests/root-cause-recheck-1224.test.ts |
| 2026-12-28 | 검토 반영 | 사전견적 표의 안내에 적는 줄 번호는 화면에서 본 차례다(빈 줄을 빼고 다시 세면 다른 줄을 가리켰다). 등록이 끝나면 줄을 새로 그린다(금액 칸에 등록한 값이 남아 한 번 더 누르면 또 등록됐다) | src/components/QuoteRows.tsx, (app)/projects/lineActions.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 번호가 없던 프로젝트와 예전 번호 기록이 없는 것을 갈라 적는다. 전환 때 한도를 넘는 행사명은 끝을 자르고 그 사실을 기록한다 | src/lib/renumber.ts, scripts/syncMerge.ts, tests/renumber.test.ts |
| 2026-12-28 | 검토 반영 | 뒤로 가서 되살아난 인쇄 화면은 새 내용을 다 받을 때까지 인쇄를 막는다. 막힌 인쇄는 열람 기록도 남기지 않는다 | src/components/PrintButton.tsx, src/components/PrintSeen.tsx, src/lib/unsaved.ts, src/app/globals.css |
| 2026-12-28 | 검토 반영 | 직원 이름이 비었으면 아이디를 보인다(personName). 원인을 펼치는 상자는 한 번에 하나만 열린다 | src/lib/personName.ts, src/components/Why.tsx, tests/why.test.ts |
| 2026-12-28 | 검토 반영 | 실행가 화면의 결과 안내는 아래 한 자리(RowToasts)에 모은다. 팀장 승인이 풀렸다는 안내는 닫을 때까지 남는다. 한 줄 저장과 일괄 저장은 동시에 보내지 않는다 | src/components/RowToasts.tsx, src/lib/lineNotes.ts, src/components/LineCells.tsx, tests/once-shape.test.ts, tests/line-notes.test.ts |
| 2026-12-28 | 검토 반영 | 업체 이름이 같은지는 식 하나(accounts)로 견준다. 화면·찾기·등록이 저마다 견주어 등록된 업체를 없다고 했다 | src/lib/repo/accounts.ts, src/lib/repo/masters.ts, tests/line-order.test.ts |
| 2026-12-28 | 검토 반영 | 단추로 바로 보내는 등록·복사는 확실한 답을 받을 때까지 같은 표로 보낸다. 새 표를 만들면 응답이 끊긴 뒤 다시 누를 때 둘이 생겼다. 누르기 전에 적던 폼은 따로 간직한다. 이름과 코드가 이미 있는 클라이언트와 같으면 그것을 골라 준다 | src/components/sendOnce.ts, src/components/useAsk.ts, (app)/clients/actions.ts, tests/send-once.test.ts |
| 2026-12-28 | 동시-22, 2차 검토 | 칸 더하기 문장은 지금 없는 칸만 골라 더한다(1차 검토 16의 「모두 있을 때만」을 바꿈). 계정 잠금 파일은 처음 판이 돈 DB 에서도 다시 돌도록 이름을 081_account_lock.sql 로 바꾼다 | src/lib/schema.ts, sql/081_account_lock.sql, tests/schema-resume.test.ts |
| 2026-12-28 | 동시-22, 2차 검토 | DB 되살리기는 새로 켠 웹이 표를 다 맞췄다고 답할 때까지(/api/ready 가 이번 표시를 돌려줌) 저장 막기를 풀지 않는다. READY_WAIT_SEC(기본 300초) 안에 답이 없으면 막은 채로 멈춘다(시각으로 센다) | deploy/restore-db.sh, src/app/api/ready/route.ts, src/instrumentation-node.ts, docs/operations.md, tests/restore-schema.test.ts, tests/ready.test.ts |
| 2026-12-28 | 동시-12, 2차·3차 검토 | 한 덩어리로 합치는 칸(계좌·담당자·세금 금액·지급희망일과 사유·계산서·분류·세금 구분 표·지급예정일)은 모두 useKeptValue 하나를 쓴다. 고쳤는지·겹쳤는지는 화면 글자가 아니라 저장될 값으로 견준다(lib/sameSaved): 빈 세액과 0, 저장하지 않는 숨은 글을 고친 것으로 보지 않는다. 미리 넣어 준 값(지급희망일)이 있는 칸은 「내가 고쳤나」는 넣어 준 값과, 「남이 고쳤나」는 저장된 값과 견준다(남이 지운 날짜 위에 덮지 않게). 겹친 칸에 다른 사람 값과 같게 적고 칸을 떠나면 정한 것이다. 보관하는 모양이 바뀌면 FormKeeper 의 FMT 를 올린다 | src/lib/sameSaved.ts, src/lib/mergeMine.ts, src/components/keepGroup.ts, src/components/FormKeeper.tsx, tests/same-saved.test.ts |
| 2026-12-28 | 동시-12, 2차·3차 검토 | 새 줄은 줄마다 제 등록 표를 갖고 줄 「등록」과 「일괄 저장」이 같은 표를 쓴다(claimRow). 표의 모양은 lib/onceToken 한 곳이고, 표가 없거나 모르는 모양이면 만들기 저장을 거절한다(예전엔 처음 온 것으로 받아 두 번 등록됐다). 등록하는 동안 그 줄은 잠근다. 표에서 숨은 줄은 고르는 칸도 없앤다(WhenShown) | src/lib/onceToken.ts, src/lib/action.ts, src/components/NewLineRows.tsx, src/components/LineCells.tsx, tests/once-token.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 동시-13, 2차·3차 검토 | 저장 앞 확인 차례: 있는가 → 고칠 수 있는가(승인·결재 잠금) → 화면을 연 뒤 바뀌었는가. 승인도 지문을 바꾸므로 지문을 먼저 보면 더는 못 고치는 자료에 「한 번 더 저장」이라고 알린다. 여러 줄은 모두 확인한 뒤 모아서 알린다. 이월 단추는 화면이 본 이월 상태(carrySeen)를 견준다 | src/lib/fresh.ts, src/lib/repo/lineLock.ts, src/lib/repo/cards.ts, src/lib/repo/projects.ts, src/lib/carryRules.ts, tests/action-checks.test.ts |
| 2026-12-28 | 동시-16, 2차·3차 검토 | 페이먼트 저장·삭제 기록도 같은 트랜잭션에서, 잠근 행으로 적는다. 프로젝트 저장이 팀장 승인을 풀면 풀린 뒤의 모습을 적는다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts, src/lib/repo/masters.ts, tests/db-flow.test.ts |
| 2026-12-28 | 5차 검토 36 | 업체·카드·분류 이름을 바꿀 때 복사본이 든 승인 전 프로젝트를 번호 순으로 잡은 뒤 바꾼다(승인과 차례로). 바뀌지 않는 것은 세지 않는다 | src/lib/repo/masters.ts, tests/partner-1228.test.ts |
| 2026-12-28 | 5차 검토 48·80, 불편-36(고침) | 업체와 계좌는 늘 한 문장으로 읽는다(accounts.accCols·splitAcc). 고를 수 있는지·페이먼트를 만들 수 있는지는 등록 한 건이 아니라 업체명 전체로 알린다. 입금 계좌는 사용 중인 등록 먼저, 거기 계좌가 없을 때만 사용 중지한 등록의 것(사용 중인 등록이 확인만 남았으면 확인부터) | src/lib/repo/accounts.ts, src/app/(app)/partners/actions.ts, tests/partner-1228.test.ts |
| 2026-12-28 | 5차 검토 31, 불편-36(고침) | 「쓰인 업체는 삭제하지 않는다」는 업체명 기준이다: 같은 업체명의 다른 등록(다른 계좌)이 남으면 지울 수 있다. 다만 쓸 수 있는 계좌가 그 등록뿐이면 막는다. 목록을 연 뒤 바뀐 업체도 지우지 않는다. 같은 업체명의 등록은 계좌가 다를 때만 여럿 둘 수 있다(예전의 「같은 업체명 금지」를 바꿈) | src/lib/repo/masters.ts, src/app/(app)/partners/actions.ts |
| 2026-12-28 | 전체 검토 | 자동으로 나누지 못한 예전 계좌는 계좌 칸을 고치지 않고 저장하면 예전 글자를 그대로 둔다. 새 업체명은 페이먼트 업체명 칸과 같은 45자까지 | src/lib/repo/masters.ts, src/app/(app)/partners/actions.ts |
| 2026-12-28 | 전체 검토 5차-31 | 클라이언트·보유 법인카드·대분류·소분류 삭제도 화면 지문을 보내고, 잠근 뒤 견줘 다르면 지우지 않는다. 차례는 있는가 → 쓰이는가 → 바뀌었는가 | src/lib/repo/masters.ts, (app)/clients, (app)/cards/master, (app)/settings/categories, tests/masters-1228.test.ts |
| 2026-12-28 | 전체 검토(비슷한 이름) | 확인 표시에는 번호와 이름을 함께 담는다: 본 뒤 그곳 이름이 바뀌었으면 다시 묻는다. 적은 이름을 고치면 표시가 풀린다. 이름이 같은 등록도 하나씩 보인다. 띄어쓰기·대소문자만 다른 클라이언트는 묻지 않고 이미 등록됐다고 알린다 | src/lib/partnerRules.ts, src/components/SimilarNameInput.tsx, tests/masters-1228.test.ts |
| 2026-12-28 | 전체 검토(겹친 코드·번호) | 코드가 같은 옛 클라이언트가 둘이면 새로 고를 수 없게 멈추고, 이미 그 코드인 프로젝트는 적힌 이름을 둔다. 번호가 같은 카드가 둘이면 번호를 바꿔도 사용 내역은 옮기지 않고 알린다 | src/lib/repo/masters.ts, tests/masters-1228.test.ts |
| 2026-12-28 | 전체 검토 5차-42 | 이름·번호를 바꾸며 복사본을 고치는 차례도 견적 줄 → 카드 사용이다 | src/lib/repo/masters.ts, tests/masters-1228.test.ts |
| 2026-12-28 | 결정 | 팀장 승인 뒤 법인카드 사용으로 실행가가 바뀌면 직원이 새로 등록하거나 다른 프로젝트에 붙인 때만 붙은 프로젝트의 팀장 승인을 푼다. 관리팀·대표의 등록·수정·삭제와 이름만 바뀐 때는 그대로 둔다(바로 다음 결재자가 관리팀이라 이미 아는 금액이다). 견적 화면에서 항목을 고치면 풀리는 규칙은 그대로다 | src/lib/repo/cards.ts, tests/card-return.test.ts |
| 2026-12-28 | 검토 | 페이먼트에 묶인 카드 항목은 카드 사용을 지우거나 옮기거나 돌려보내서 뺄 수 없다. 페이먼트를 먼저 지운다(견적 화면의 삭제와 같은 규칙) | src/lib/repo/cards.ts, tests/cards-1228.test.ts |
| 2026-12-28 | 검토 | 카드 사용으로 견적 항목이 생기거나 빠지거나 금액이 바뀌면 견적 항목의 변경 기록도 남긴다 | (app)/cards/actions.ts, tests/cards-1228.test.ts |
| 2026-12-28 | 다른 분야 V-04(넓힘) | 열람 기록의 메모(업체 검색어)에서도 5자리 이상 이어진 숫자는 끝 4자리만 남긴다(전화·사업자등록번호도 함께 가려짐). 이미 적힌 것은 표 맞추기의 자료 고치기가 한 번 가린다 | src/lib/bankAccount.ts, src/lib/audit.ts, src/lib/schema.ts, tests/ledger-carry-1228.test.ts |
| 2026-12-28 | 5차 검토 50·85 | 이월 후보 화면의 「이월 확정」「이월 안 함」은 화면이 보인 견적금액·발행액·선수금도 견준다(수정 화면의 이월은 후보와 상관없어 견주지 않음). 이월 기록에는 이월된 해와 「이월 안 함」의 앞뒤 값을 늘 함께 적고, 해마다의 확정자는 변경 기록에서 읽는다 | src/lib/carryRules.ts, src/lib/repo/carry.ts, src/app/(app)/projects/carryActions.ts, src/app/(app)/projects/carry/page.tsx |
| 2026-12-28 | 5차 검토 73 | 대조표 저장이 겹치면 겹친 줄을 모두 모아 행사명으로 알리고, 없어진 줄은 따로 알린다. 추가·저장·제외 뒤에도 검색·정렬·찾기를 지킨다 | src/lib/repo/ledger.ts, src/app/(app)/ledger/actions.ts, src/app/(app)/ledger/page.tsx |
| 2026-12-28 | 입력 자르지 않기 | 금액 칸과 설정의 목록·숫자 칸은 길다고 앞부분만 잘라 쓰지 않고 저장할 때 알린다. 전환 정리는 종료일을 읽을 수 없는 행사일을 원문 그대로 둔다 | src/lib/money.ts, src/app/(app)/settings/actions.ts, src/lib/legacyNormalize.ts |
| 2026-12-28 | out5-2 | 법인카드 사용의 프로젝트·금액·분류와 그 견적 항목은 가져올 때 한 덩어리다. 새 인트라넷에서 떼거나 옮기거나 지운 카드의 예전 쪽 금액·새 항목은 받지 않고 기록한다(「추가안함」) | scripts/syncMerge.ts, tests/sync-1228.test.ts |
| 2026-12-28 | out5-3 | 예전 인트라넷이 번호를 다른 건에 다시 쓰면 앞 건에 딸린 새 인트라넷 기록을 치운다(회계 원장 대조표는 남긴다) | scripts/syncMerge.ts, src/lib/constraints.ts, tests/sync-1228.test.ts |
| 2026-12-28 | out5-1·4·12 | 전환 때 떠 둔 업체 계좌는 전환이 끝날 때까지 두고 다시 할 때도 처음 것을 쓴다. 업체가 없거나 이름이 다르면 붙이지 않는다 | scripts/sync-job.ts, tests/sync-1228.test.ts, tests/cutover-account.test.ts |
| 2026-12-28 | out5-6 | 견줄 기준에 자료 이름을 적어 두고, 지난번 반영한 자료와 다르거나 없으면 다시 만든다(전환도 같다) | scripts/sync-job.ts, tests/sync-1228.test.ts |
| 2026-12-28 | out5-5 | 한 사업자등록번호에 업체명이 갈라지면 값은 두고 「업체명다름」으로 알린다 | scripts/syncMerge.ts, scripts/sync-job.ts, tests/sync-1228.test.ts |
| 2026-12-28 | out5-27·39 | 전환의 겹침 검사는 앞뒤 빈칸·탭을 빼고 견주고 대분류 번호는 숫자로 견준다. 나눠 둔 페이먼트 계좌는 옛 칸이 45자로 꽉 찼을 때만 앞부분으로 견준다 | src/lib/constraints.ts, scripts/syncMerge.ts, tests/sync-1228.test.ts |
| 2026-12-29 | 결정 | 「내 행사 아님」으로 법인카드 사용이 빠져 실행가가 줄어도 팀장 승인은 그대로 둔다(사용자 카드 답). 다음 결재자인 관리팀이 줄어든 금액을 본다 | src/lib/repo/cards.ts, tests/card-return.test.ts |
| 2026-12-28 | 검토 | 법인카드 사용의 행사명·행사일은 잠근 프로젝트 행에서 읽어 적고, 그 프로젝트에 붙일 권한도 잠근 뒤 다시 본다 | src/lib/repo/cards.ts, tests/cards-1228.test.ts |
| 2026-12-28 | 검토 | 이월 확정·이월 안 함은 화면이 본 결정(정한 사람·때까지)과 잠근 뒤 견줘 다르면 멈춘다. 회계 원장 대조표 저장도 프로젝트를 잠근 뒤 있는지 다시 본다 | src/lib/carryRules.ts, src/lib/repo/carry.ts, src/lib/repo/ledger.ts, tests/carry-decide.test.ts |
| 2026-12-28 | 검토 | 같은 등록 표가 다시 오면 내용까지 견준다: 같으면 한 번만 등록하고, 다르면 저장된 것과 다르다고 알린다 | src/lib/action.ts, (app)/projects/lineActions.ts |
| 2026-12-28 | 검토 | 검색의 띄어쓰기 무시는 탭·전각 빈칸도 뺀다(looseSql). 클라이언트 코드는 앞뒤 빈칸·대소문자를 빼고 견준다. 같은 업체명인지는 DB가 정한다 | src/lib/sort.ts, src/lib/repo/projects.ts, src/lib/repo/payments.ts |
| 2026-12-29 | 검토 | 저장 뒤 돌아갈 주소(back)는 form.backOf 하나로 읽고 길다고 자르지 않는다(한글 검색어 둘이면 1,000자를 넘어 뒤쪽 조건·쪽이 풀렸다). 한 번용 표에는 500자를 넘는 주소를 적지 않는다 | src/lib/form.ts, src/lib/once.ts, tests/form-back.test.ts |
| 2026-12-29 | 검토 | 「내 행사 아님」도 한 번용 표를 쓴다: 늦게 다시 온 전송이 그사이 다시 붙인 내역을 또 빼지 않게 | (app)/cards/actions.ts, (app)/projects/[id]/lines/page.tsx, tests/cards-1228.test.ts |
| 2026-12-29 | 검토(자르기 근원) | 폼 값을 읽는 str 은 길면 앞부분만 잘라 쓰지 않고 멈춘다. 사람이 적는 칸은 칸 이름을 알려 주는 text 를 쓴다. 자르던 약 40곳이 함께 바뀐다 | src/lib/form.ts, tests/form-back.test.ts |
| 2026-12-28 | 동시-12, 5차 검토(줄 표) | 실행가와 「조정」은 한 묶음으로 견주고 합친다(따로 합치면 아무도 정하지 않은 「지급 없는 200원」이 됐다). 그사이 페이먼트에 묶여 바꿀 수 없게 된 「조정」은 저장된 값을 따르고, 바꾸려던 것을 못 채운 내용으로 알린다. 승인 전에 적은 일반 새 줄은 승인으로 잠긴 뒤에도 저절로 조정 항목이 되지 않고, 직접 골라야 한다. 새 줄에 적은 것이 있는지는 화면과 서버가 newLineTouched 하나로 본다(수량·일수만 고친 줄 포함) | src/lib/lineMerge.ts, src/components/LineCells.tsx, src/components/NewLineRows.tsx, src/app/(app)/projects/lineActions.ts, tests/merge-mine.test.ts |
| 2026-12-28 | 동시-12, 5차 검토(줄 표) | 폼을 보내지 않는 줄 「수정」「등록」도 로그인이 풀리거나 볼 권한이 없어져 옮겨 가는 것을 저장 실패로 다루지 않는다(FormKeeper.movedAway). 적던 것은 FormKeeper 가 되채우거나 알린다. 줄 삭제는 완료 안내로 돌아왔을 때만 지운 줄로 친다. 승인 뒤 업체명만 고치는 칸도 다른 묶음 값과 같은 규칙(useKeptValue)을 쓴다. 줄 안내는 줄이 아니라 표(LineBoard)가 쥐어 줄이 빠져도 남고, Toast 로 쌓인다 | src/components/FormKeeper.tsx, src/components/LineCells.tsx, src/components/NewLineRows.tsx, tests/keep-form.test.ts |
| 2026-12-28 | 동시-12·13, 5차 검토(줄 표) | 보낸 뒤 고친 새 줄인지는 화면이 표시(odd)하지 않고 서버가 첫 전송의 내용과 견준다(claimRow). 이미 등록됐으면 어느 항목인지 이름으로 알리고, 검색 조건에 맞지 않아도 그 항목을 보인다(showline). 못 고치는 까닭은 프로젝트 승인·법인카드 사용 항목·페이먼트 결재를 가려 적는다(OFF_WHY). 요청 금액이 다시 채워진다는 안내는 묶인 항목의 실행가 합계가 달라졌을 때만 | src/app/(app)/projects/lineActions.ts, src/lib/ver.ts, src/lib/repo/lineLock.ts, src/lib/flashParams.ts, tests/action-checks.test.ts |
| 2026-12-28 | 동시-12, 5차 검토 5·6·24·76 | 저장하지 않은 페이먼트를 완료 안내(msg)로 돌려보내지 않는다: 되채우기가 저장된 줄 알고 적던 것을 버린다. 실행가·업체가 바뀐 것은 오류로 돌려보내고, 금액은 실행가 합계에, 계좌·담당자는 업체에 딸린 값(of)이라 바뀌면 새로 채운다. 새 요청서를 쓸 수 없게 됐는지는 화면과 저장이 newRequestStop 하나로 보고, 저장도 마지막 갈 곳으로 바로 보낸다(두 번 옮기면 적던 내용 알림이 지워졌다). 업체 바뀜 안내는 계좌 하나·여럿·없음을 나눈다 | src/app/(app)/payments/newRequest.ts, src/app/(app)/payments/actions.ts, (app)/payments/request/page.tsx, src/components/TaxMoney.tsx, src/components/PayeeFields.tsx, src/components/AccountFields.tsx, tests/action-checks.test.ts |
| 2026-12-28 | 동시-12, 5차 검토 23·59·74 | 지급예정일 칸의 처음 값은 rules.duePrefill 하나(저장된 날짜, 없으면 지급희망일. 이미 지난 희망일은 넣지 않는다)이고, 칸이 저장된 날짜와 다르면 늘 「저장 전」을 붙인다. 비우고 승인했거나 남이 지운 것을 「그 값으로」 받아들였으면 정한 것이라 더 들고 있지 않는다. 이미 처리된 결재에 고친 날짜가 실려 왔는데 저장되지 않았으면 오류로 알린다. 본 날짜를 보내지 않는 옛 화면의 저장은 받지 않는다 | src/lib/payDue.ts, src/components/PayDueField.tsx, src/app/(app)/payments/actions.ts, tests/pay-due.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 동시-12, 5차 검토 77 | 화면을 연 뒤 설정에서 빠진 사유는 「적어 달라」가 아니라 그 사유가 빠졌으니 다시 고르라고 알린다(reasonMissing) | src/lib/reasons.ts, tests/settings.test.ts |
| 2026-12-28 | 동시-12, 5차 검토 | 직원의 팀과 팀장 여부는 한 덩어리로 합친다(팀장은 「고른 팀의 팀장」이라는 뜻). 리저브 등록 양식의 미리 넣은 금액은 남은 금액이 바뀌면 따라가고, 사람이 고친 금액은 둔다. 이름·방식·식이 같은 새 세금 구분은 이미 있는 구분의 번호를 이어받는다. 세금 구분을 지운 것도 변경 기록에 「(지움)」으로 남긴다 | src/components/TeamFields.tsx, src/components/StartMoney.tsx, src/lib/sameSaved.ts, src/lib/taxFormula.ts, src/lib/settings.ts, tests/account-race.test.ts, tests/settings-default.test.ts |
| 2026-12-28 | 동시-13, 5차 검토 | 직원·리저브 삭제와 잠금 풀기도 화면이 본 모습(지문)과 견준다. 직원 지문에는 비밀번호가 바뀌었는지를, 설정 지문에는 메일 비밀번호가 바뀌었는지를 되돌릴 수 없는 표시로 넣는다(로그인 횟수·잠금은 넣지 않음). 리저브의 PO 추가·사용 등록은 PO 번호·클라이언트·발행일만 견준다: 남이 먼저 등록해 잔액만 바뀐 것은 막지 않는다 | src/lib/repo/members.ts, src/lib/repo/reserve.ts, src/lib/settings.ts, src/lib/secretBox.ts, tests/account-race.test.ts, tests/reserve.test.ts |
| 2026-12-28 | 동시-13, 5차 검토 | 팀을 적는 저장(직원·프로젝트·법인카드)과 팀 목록을 바꾸는 저장은 트랜잭션 맨 앞에서 같은 설정 줄(teamsGate)을 잡아 서로 기다리고, 잡은 뒤에 고른 팀이 있는지 다시 본다. 직원 아이디 겹침도 이름 잠금 안에서 본다 | src/lib/repo/teamGate.ts, src/lib/repo/members.ts, (app)/settings/actions.ts, tests/account-race.test.ts |
| 2026-12-28 | 동시-22, 5차 검토 | 비밀번호를 틀려 잠긴 관리팀 계정은 「남는 관리팀」으로 세지 않는다. 비밀번호를 견주는 사이 새 비밀번호가 정해지면 다시 견준다. ~~로그인을 끊는 때는 다음 초로 적어 같은 초의 앞 로그인도 끊고, 끊은 뒤의 로그인은 그 초로 발급한다~~(동시-20 판 번호로 바꿈) | src/lib/repo/members.ts, src/lib/session.ts, src/app/login/actions.ts, docs/operations.md, tests/account-race.test.ts, tests/core-flows.test.ts |
| 2026-12-28 | 검토 반영 | 프로젝트의 견적 항목을 여러 개 잠그는 저장(복사·항목 삭제·프로젝트 삭제)은 프로젝트를 잠근 직후 그 항목 전부를 번호 순으로 한 번에 잠근다(lockProjectLines 하나). 예전엔 고른 항목부터 잠가, 번호 순으로 잠그는 페이먼트와 서로 기다리다 한쪽이 실패할 수 있었다 | src/lib/repo/lineOrder.ts, src/lib/repo/lines.ts, src/lib/repo/lineLock.ts, src/lib/repo/projects.ts, tests/delete-check.test.ts |
| 2026-12-28 | 검토 반영 | 삭제 확인창의 글과 지문은 같은 읽기 결과로 만든다(projectDeleteSeen·cardDeleteSeen). 삭제 지문은 승인 지문과 따로 두고, 함께 사라지는 값(승인 상태·항목 번호와 순서·저장된 견적가·법인카드 연결)을 모두 넣는다. 확인한 번호만 지우고, 그사이 들어온 것이 남으면 모두 되돌린다. 법인카드 사용 삭제도 지문을 받는다(실행가 화면·카드 사용 목록). 예전엔 확인창과 지문을 따로 읽고 승인용 목록을 같이 써, 알리지 않은 것까지 지워질 수 있었다. 확인창은 발행일만 있는 계산서·합계 0·이월 안 함도 알린다 | src/lib/repo/projects.ts, src/lib/repo/lines.ts, src/lib/repo/cards.ts, (app)/projects/page.tsx, (app)/projects/[id]/lines/page.tsx, (app)/cards/page.tsx, (app)/cards/actions.ts, tests/delete-check.test.ts |
| 2026-12-28 | 검토 반영 | 고른 비용 분류·법인카드가 사용 중지됐는지는 저장이 그 행을 잡은 뒤 다시 본다(이미 적혀 있던 값은 그대로 둘 수 있다). 사용 중지는 그 행을 FOR UPDATE 로 잡아 저장과 차례를 지킨다. 예전엔 지워졌는지만 다시 보아, 확인과 저장 사이에 중지한 분류가 새 항목에 들어갔다 | src/lib/repo/masters.ts, (app)/projects/lineActions.ts, tests/delete-check.test.ts |
| 2026-12-28 | 검토 반영 | 변경 기록의 설명(note)은 자르지 않고, 지운 자료는 저장돼 있던 그대로(앞뒤 빈칸·빈 글자·등록 시각까지) 남긴다. 예전엔 1,000자에서 잘려 복사에서 뺀 항목 번호가 사라졌고, 지운 자료를 기록만으로 똑같이 되살릴 수 없었다 | src/lib/audit.ts, src/lib/auditLabels.ts, (app)/settings/audit/page.tsx, tests/settings.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 단추로 바로 보내는 등록·복사의 한 번용 표는 서버가 그 표로 저장된 것을 확인했다고 답할 때(Reply.settled)만 버린다. 거절·저장 막힘·DB 오류는 이번에 저장하지 않았다는 답일 뿐인데 그때도 표를 버려, 답이 끊긴 앞 전송이 저장돼 있으면 한 번 더 누를 때 둘이 됐다. 적은 내용은 표와 한 줄에 두고(한 건만 두어 다른 일을 하면 사라졌다), 시간·건수로 버리지 않는다(24시간·50건에 버려 하루 뒤 다시 누르면 둘이 됐다) | src/lib/action.ts, src/lib/once.ts, src/components/sendOnce.ts, src/components/useAsk.ts, tests/once-token.test.ts, tests/send-once.test.ts |
| 2026-12-28 | 검토 반영 | 두 번 눌림 방지 표에 어느 시도가 적었는지(attempt) 함께 적는다. 커밋의 답이 끊기면 제 시도가 적은 표일 때만 저장된 것이고, 다른 시도의 표면 그 저장의 결과로 답한다. 표가 있는지만 보아 되돌려진 저장이 없는 항목 번호를 답할 수 있었다 | src/lib/db.ts, sql/097_submit_token_attempt.sql, tests/once-token.test.ts |
| 2026-12-28 | 검토 반영 | 항목을 옮기거나 복사한 결과는 서버가 답한 실제 자리(moved)와 번호(num)로만 알린다. 화면이 보던 자리에서 한 칸 더해 짐작해, 옮기지 않았는데 옮겼다고 하거나 틀린 자리를 알렸다. 번호는 표에 함께 적어 다시 온 전송에도 돌려준다. 「복사한 항목 보기」는 줄이 아직 없으면 기다렸다가 생기면 옮긴다 | src/lib/lineNotes.ts, (app)/projects/lineActions.ts, src/components/rowArrival.ts, src/components/HashRow.tsx, src/components/RowToasts.tsx, tests/line-notes.test.ts, tests/row-arrival.test.ts, tests/action-checks.test.ts |
| 2026-12-28 | 검토 반영 | 가져오기는 함께 움직이는 칸을 견줄 때도 바꿀 때도 묶음째 한다(syncMerge.sameUnit·takeSql·bothSql). 새 인트라넷에서 묶음의 한 칸이라도 고쳤으면 그 칸이 예전 인트라넷 값과 우연히 같아도 묶음을 통째로 두고 「양쪽수정」으로 적는다. 예전엔 칸마다 견주어 양쪽에서 다르게 고친 PO·금액이 기록 없이 덮이거나 섞였다. 모양만 다른 같은 뜻(PO, 빈 계산서, 빈 승인과 N, 행사일 글자 모양)은 삭제·번호 겹침·지운 줄 기록·대조에서도 고친 것으로 보지 않는다. 예전엔 수정에서만 그렇게 봤다 | scripts/syncMerge.ts, src/lib/dates.ts, tests/sync-merge-units.test.ts, tests/sync-merge.test.ts |
| 2026-12-28 | 검토 반영 | 가져오기는 예전 인트라넷에서 바뀐 줄을 견주기 전에 먼저 잠근다(syncMerge.lockTouched, 프로젝트 → 견적 항목 → 페이먼트 → 법인카드 사용 → 그 밖, 번호 순). 정한 뒤 바꾸기 전에 직원이 저장하면 그 값이 사라질 수 있었다. 상관없는 줄은 잠그지도 기다리지도 않는다: 지우고 정리하는 문장도 번호를 먼저 골라 그 줄만 건드린다. 예전엔 삭제 문장이 표를 훑으며 상관없는 줄까지 끝날 때까지 잠갔다 | scripts/syncMerge.ts, tests/sync-merge-units.test.ts |
| 2026-12-28 | 검토 반영 | 새 인트라넷에서 지운 프로젝트에는 예전 인트라넷의 견적 항목을 넣거나 옮기지 않고 「수정안함」으로 적는다. 삭제가 진행 중이면 끝나기를 기다렸다가 본다. 예전엔 프로젝트 없는 항목이 남았다. 번호가 다시 쓰인 항목의 순서는 있든 없든 잠근 뒤 지운다: 순서가 있는 것만 미리 고르면 그 사이 정한 순서를 새 항목이 물려받았다 | scripts/syncMerge.ts, tests/sync-merge-units.test.ts |
| 2026-12-28 | 검토 반영 | 「번호중복」 기록은 지우지 않고 지금 모습을 새 줄로 더한다. 지금 번호가 있다고 전에 적은 「번호가 없음」까지 지우면, 정말 번호가 없던 때의 기록도 사라졌다 | scripts/syncMerge.ts, tests/sync-merge.test.ts |
| 2026-12-28 | 검토 반영 | 그해 999번까지 찬 뒤의 긴 번호([271000]부터)는 가져온 번호 정리에서도 정상 번호다(projectCode.codeReader, 새 번호를 매기는 projects.maxCodeForYear 와 같은 규칙). 예전엔 다섯 자리만 알아보아 정상 번호를 다시 매겼다. 999번이 없는 해의 긴 번호와 [270002] 같은 번호는 지금처럼 새 번호를 받는다 | src/lib/projectCode.ts, scripts/syncMerge.ts, tests/imported-codes.test.ts |
| 2026-12-28 | 검토 반영 | 어느 이름이 어느 업체인지는 DB 가 견준 답을 그대로 쓴다(accounts.partnersByCompany). 찾기는 DB 가, 묶기는 화면 쪽 소문자 맞춤이 따로 해서 「Café」로 등록한 업체를 「Cafe」로 적으면 미등록이라면서 같은 이름이라 등록도 막았다 | src/lib/repo/accounts.ts, tests/account-check.test.ts |
| 2026-12-28 | 작업 모으기 | 두 작업이 따로 고친 것을 하나로 정한다. 가져오기의 반영 직전 확인은 lockTouched 로 잠근 뒤 묶음째 견주는 것(sameUnit) 하나이고, 법인카드 덩어리·번호 재사용·업체명다름은 그 위에 얹는다. 법인카드 사용 삭제의 지문은 cardDeleteSeen(내역과 딸린 견적 항목) 하나다. 프로젝트 화면의 「새로 등록」도 클라이언트 화면과 같은 겹침·비슷한 이름 확인(takenCheck)을 거친다. 업체명 고르기 목록은 사용 중지한 업체를 뺀다 | scripts/syncMerge.ts, src/lib/repo/cards.ts, src/lib/repo/masters.ts, (app)/clients/actions.ts |
| 2026-12-28 | 불편-29 | 페이먼트 열람: 본인이 올린 것은 팀을 옮겨 그 프로젝트를 못 보게 된 뒤에도 늘 보인다. 팀장은 프로젝트의 담당 팀(또는 결재할 팀)이 자기 팀인 것을 본다. 예전엔 등록자의 「지금」 팀으로 갈라, 직원이 팀을 옮기면 본인·원래 팀장 목록에서 지난 건이 사라지고 새 팀장에게 보였다 | src/lib/repo/payments.ts, src/lib/guards.ts |
| 2026-12-28 | 불편-58 | 로그인 쿠키는 로그인 유지 시간보다 30일 더 남긴다. 로그인이 풀렸는지는 토큰의 만료 시각이 정한다. 쿠키가 토큰과 같은 때 지워져 「로그인한 지 24시간이 지나…」 안내를 띄울 근거가 없었다 | src/lib/session.ts, src/lib/sessionEnd.ts |
| 2026-12-28 | 불편-120, 불편-121 | 로그인 화면에 물어볼 곳(관리팀)과 비밀번호 「보기」. 로그인할 때는 다시 가린 뒤 보낸다 | src/app/login/page.tsx, src/components/PasswordInput.tsx |
| 2026-12-28 | 불편-124 | 같은 것은 한 이름: 수익률(이익률 아님), 규모(대상 아님), 부가세 별도(Vat 아님), 합계(Total 아님). 용어집에 더하고 검사로 막음 | src/lib/glossary.ts, src/components/ReportPrint.tsx |
| 2026-12-28 | 불편-125 | 메뉴·화면 이름은 띄어 쓴다: 업체 등록·직원 현황·내 정보(12-24 「예전 이름 그대로」를 바꿈). 저장 단추는 새로 만들 때 「등록」, 고칠 때 「저장」. 표의 항목마다 있는 「수정」은 그대로. 용어집 검사로 막음 | src/lib/glossary.ts, docs/glossary.md, tests/glossary.test.ts |
| 2026-12-28 | 불편-54 | 막혔을 때 물어볼 곳은 「관리팀」 하나. 관리팀만 보는 화면은 할 일을 먼저 적고, 시스템을 고쳐야 할 때만 「시스템 담당」. 오류 화면에 한국 시각과 오류 번호를 보이고, 같은 번호를 서버 기록(digest)에 한 줄로 남긴다 | src/components/ErrorRef.tsx, src/app/error.tsx, src/app/global-error.tsx, src/instrumentation.ts, src/lib/log.ts, src/lib/glossary.ts |
| 2026-12-28 | 불편-54 | DB 오류는 나는 곳(db.ts)에서 바로 값을 뗀다: SQL 문과 드라이버가 만든 글에는 이름·계좌번호가 들어 있고, 화면을 그리다 난 오류는 Next.js 가 그대로 서버 기록에 적기 때문이다. 오류 이름·번호·칸 이름은 남아 중복·교착 판단은 그대로다 | src/lib/log.ts, src/lib/db.ts, tests/log-error.test.ts |
| 2026-12-28 | 불편-59 | 변경 기록 화면 위에 예전 인트라넷에서 바꾼 것은 이 기록에 없다고 적는다 | src/app/(app)/settings/audit/page.tsx |
| 2026-12-28 | 불편-50, 불편-60 | 전환 점검표의 글자를 실제 화면에 맞추고 직원 공지 글 견본·30일 동안 날마다 할 일을 넣음. 문서의 「」 인용이 화면에 없으면 시험이 실패 | docs/cutover-day.md, README.md, tests/cutover-day.test.ts |
| 2026-12-28 | 불편-82 | 전체 찾기 /search: 찾는 말 하나로 프로젝트·페이먼트·업체·법인카드를 모든 연도에서 찾아 묶음별 10건과 총 건수, 「모두 보기」를 보인다. 목록 함수의 조건에 any(하나라도 맞으면)를 더해 열람 범위와 건수가 목록과 같다. 두 글자 미만은 찾지 않고, 업체 결과에 계좌를 보이지 않는다 | src/lib/repo/search.ts, src/app/(app)/search/page.tsx, src/lib/sort.ts, src/components/SearchBox.tsx |
| 2026-12-28 | 불편-37 | 프로젝트 수정·실행가·페이먼트 화면에 「마지막으로 고침: 누구 · 언제 · 무엇」 한 줄. 변경 기록의 마지막 한 건이며 바뀐 값은 보이지 않는다. 로그인·열람, 회계 원장 대조표 저장, 전환 앞 시험 기간의 기록은 세지 않고, 기록이 없으면 보이지 않는다 | src/lib/repo/lastEdit.ts, src/components/LastEdit.tsx |
| 2026-12-28 | 불편-30 | 기록이 있는 직원은 삭제하지 않고 로그인만 막는다. 로그인·열람은 기록으로 세지 않는다. 한 번이라도 쓴 아이디는 새 직원에게 다시 주지 않는다: 옛 표가 「누가」를 아이디로만 적어, 새 직원이 앞 직원의 페이먼트를 자기 것으로 보게 된다. 이미 없어진 직원의 이름은 변경 기록·결재 기록에서 찾는다 | src/lib/repo/members.ts, tests/member-records.test.ts |
| 2026-12-28 | 불편-31 | 팀장이 자리를 비우는 저장(로그인 차단·팀 옮김·팀장아님)은 「다음 팀장」을 같은 저장에서 정한다. 「나중에 정하기」도 고를 수 있다. 로그인이 막힌 직원은 팀장으로 남기지 않는다(풀 때 팀장이 둘이 되던 것) | src/lib/repo/members.ts, src/app/(app)/members/actions.ts, tests/member-records.test.ts |
| 2026-12-28 | 불편-35 | 이름이 같은 직원이 있을 때만 고르는 칸에 팀을, 팀까지 같으면 아이디를 붙인다 | src/lib/repo/members.ts, tests/member-records.test.ts |
| 2026-12-28 | 불편-79, 불편-80 | 목록 위에 「전체·내 것·내 차례」. 내 차례는 결재 대기와 같은 조건이고, 페이먼트는 반려되어 내가 다시 올릴 건을 더한다. 금액 칸은 똑같은 금액만 찾는다 | src/components/ListTabs.tsx, src/lib/repo/payments.ts, src/lib/money.ts, tests/payment-scope.test.ts |
| 2026-12-28 | 불편-7, 불편-48, 불편-119 | 모든 화면의 안내(저장 막힘·시험 기간·관리팀 공지·예전 인트라넷 자료 시각)는 한 곳에서 정한다. 열어 둔 화면은 1분마다·화면을 옮길 때 다시 묻는다. 시험 기간 글과 자료 시각은 전환이 끝나면 저절로 사라지고, 자료가 50분 넘게 늦으면 빨갛게 알린다. 공지는 시스템 설정에서 관리팀이 300자까지, 종료일을 정할 수 있다 | src/lib/siteNotesText.ts, src/lib/siteNotes.ts, src/components/SiteNotes.tsx, src/lib/settingsRules.ts, tests/site-notes.test.ts |
| 2026-12-28 | 불편-34 | 「내 정보」는 직원 누구나 자기 팀·팀장·메일 주소만 보고, 고치는 것은 관리팀만(사용자 카드 「내 것만 보게 하기」, 12-24의 관리팀 전용 메뉴를 바꿈). 팀장은 결재가 실제로 가는 사람이다 | src/app/(app)/profile/page.tsx, src/app/(app)/layout.tsx, tests/member-records.test.ts |
| 2026-12-28 | 불편-122 | 위 띠의 자격은 쉼표로 띄운다: 「김하나, 기획1팀, 팀장」. 휴대폰은 이름만 보이고 자격은 「전체」 메뉴 맨 위에 둔다. 「모든 기기에서 로그아웃」도 휴대폰은 「전체」 메뉴 맨 아래(위 띠에 두면 이름이 잘린다) | src/lib/roles.ts, src/app/(app)/layout.tsx, src/components/TabBar.tsx |
| 2026-12-28 | 불편-123 | 로그인 기록에 기기 종류를 남긴다(「윈도우 PC · 엣지」). 브라우저가 보낸 긴 글자는 저장하지 않는다 | src/lib/deviceName.ts, src/app/login/actions.ts |
| 2026-12-28 | 불편-57 | 사용설명서는 메뉴에서 새 탭으로 연다. 파일은 manuals 폴더 한 곳, 보는 사람의 자격에 맞는 판(기획팀용·대표용·관리팀용) | src/app/(app)/manual/route.ts, Dockerfile, README.md |
| 2026-12-28 | 불편-55 | 누른 메뉴·탭·쪽 번호 옆에 「불러오는 중」 표시. 화면을 통째로 바꾸는 표시는 쓰지 않는다(보던 표가 사라진다) | src/components/LinkWait.tsx, src/components/NavLinks.tsx, src/components/Pager.tsx |
| 2026-12-28 | 불편-56 | 위 띠의 「크게 보기」는 화면 전체를 1.17배로(글자 12px → 14px). 이 기기에만 기억한다. 휴대폰은 이미 커서 없다 | src/components/BigToggle.tsx, src/app/globals.css |
| 2026-12-28 | 불편-85 | 표를 내려도 머리글이 위에 붙는다. 옆으로 넘치지 않는 표는 창 위에, 넘치는 표는 표 틀을 창 높이로 줄여 틀 안에서 붙인다. 어느 쪽인지는 표 폭을 재서 정한다 | src/components/ScrollCue.tsx, src/app/globals.css |
| 2026-12-28 | 불편-29 | 페이먼트를 볼 수 있는 팀장은 「그때 결재한 팀」의 팀장이다. 팀장 승인 때 결재한 팀을 따로 적어 두고(app_payment_team), 담당 직원이 팀을 옮겨도 바뀌지 않는다. 적어 두기 전의 옛 건은 승인한 팀장이 지금도 이끄는 팀으로 본다 | sql/091_payment_team.sql, src/lib/repo/payments.ts, tests/payment-scope.test.ts |
| 2026-12-28 | 불편-30, 불편-31 | 한 번이라도 로그인한 아이디는 지운 뒤 다시 쓸 수 없고, 한 번도 안 쓴 아이디는 다시 등록할 수 있다. 저장하는 동안 그 직원 줄을 잡아 삭제와 겹치지 않게 하고, 삭제는 줄을 잡은 뒤 기록을 다시 센다 | src/lib/audit.ts, src/lib/repo/members.ts, tests/member-records.test.ts |
| 2026-12-28 | 불편-29, 불편-31 | 저장하는 사람의 팀·결재 역할·로그인 허용은 「저장하는 순간」 다시 본다. 저장마다 부르지 않고 트랜잭션을 여는 한 곳(db.tx)에서 본다. 바뀌었으면 저장하지 않고 화면을 새로 불러오게 한다 | src/lib/actorRole.ts, src/lib/db.ts, tests/acting-role.test.ts |
| 2026-12-28 | 불편-29 | 잠그는 차례는 팀 목록 → 직원 → 프로젝트 → 견적 항목 → 페이먼트(결재한 팀) → 법인카드 → 업체·클라이언트·분류. 앞선 차례(I-09)에 팀 목록과 직원이 없어 저장이 서로 기다리다 되돌려졌다 | src/lib/repo/members.ts, src/lib/repo/projects.ts, src/lib/repo/payments.ts |
| 2026-12-28 | 불편-48 | 전환 뒤 예전 인트라넷 입력 감시는 줄 내용의 지문으로 견준다. 「확인함」은 그때 본 지문에만 듣고 그 뒤 새로 입력된 것은 다시 알린다. 비교를 마치지 못했으면 「없음」이 아니라 「확인 중」·「비교 실패」로 보이고, 한 달 뒤 정리도 멈춘다 | sql/092_old_input_fp.sql, src/lib/afterCutover.ts, src/lib/cutover.ts |
| 2026-12-28 | 불편-37 | 화면 위 글은 「마지막 저장」이라고 적고, 그 화면에서 직접 저장한 것만 센다. 원본 이름을 바꿔 함께 바뀐 것과 되살리기로 사라진 저장은 세지 않는다 | src/lib/repo/lastEdit.ts, src/lib/audit.ts |
| 2026-12-28 | 동시-20 | 「모든 기기에서 로그아웃」과 비밀번호 변경은 시각이 아니라 판 번호로 견준다. 같은 1초 안의 로그인도 정확히 가른다. 번호가 없는 옛 로그인은 예전 규칙으로 본다(배포해도 풀리지 않게) | src/lib/session.ts, src/lib/sessionEnd.ts |
| 2026-12-28 | 불편-48 | 되살리는 중에는 전환·정리 같은 수동 작업을 실패로 끝낸다(건너뛰고 성공이라 하지 않는다). 예전 입력 비교는 임시 DB에 받아 끝난 뒤에만 바꿔 끼운다. 한 달 뒤 정리는 업로드부터 막고 마지막 비교를 한 뒤 그때 정한 것만 지운다. 비교 결과가 달라지면 「확인함」을 지운다 | scripts/sync-job.ts, deploy/stop-sync.sh, src/lib/cutover.ts |
| 2026-12-28 | 불편-29 | 직원 여러 명을 잡는 저장은 누른 사람까지 모아 직원 번호 순으로 잡는다. 예전 인트라넷에서 다시 결재한 건은 적어 둔 결재 팀을 지운다 | src/lib/repo/members.ts, scripts/syncMerge.ts |
| 2026-12-28 | 결정 | 대표는 지급예정일 당일부터 페이먼트를 반려할 수 없다(rules.payoutPassed). 지급예정일을 지급한 날로 보고 「지급 완료」 칸은 만들지 않는다. 아직 보내지 않았으면 관리팀이 지급예정일을 뒤로 고친 뒤 반려한다. 예정일 전 반려는 날짜가 지워진다고 확인 창에서 알린다 | src/lib/rules.ts, (app)/payments/actions.ts, src/components/PaymentButtons.tsx |
| 2026-12-28 | 결정 | 대표가 올린 페이먼트도 관리팀이 확인한다. 관리팀이 승인하면 대표 단계까지 끝난다. 대표가 직접 쓰고 직접 승인요청한 것만 그렇다(rules.ownPaymentRule.ceoAfterAdmin). 자동으로 끝난 단계는 결재 기록에 자동 통과로 남긴다 | src/lib/rules.ts, src/lib/repo/payments.ts |
| 2026-12-28 | 결정 | 결재할 것이 생긴 것은 인트라넷 메뉴 「결재 대기」 건수로만 알린다(메일·카카오톡 없음). 건수는 결재 대기 화면과 같은 조회(repo/awaiting.ts)로 센다 | src/lib/repo/awaiting.ts, (app)/inbox/count/route.ts, src/components/Awaiting.tsx |
| 2026-12-28 | 여러 명 8번, 요청 | 프로젝트도 승인할 차례인 팀장·관리팀·대표가 사유를 골라 반려한다. 승인 칸 넷을 모두 풀고 결재 기록에 사유를 남긴다. 목록·수정 화면에 「반려」와 사유가 보인다(마지막 결재 기록으로 판단해 새 칸을 두지 않음). 반려 메일은 지금처럼 페이먼트만 | src/lib/rules.ts, src/lib/repo/projects.ts, src/components/ProjectApprove.tsx |
| 2026-12-28 | 여러 명 74번, 요청 | 등록자는 다른 사람이 승인하기 전까지 「요청 취소」로 임시저장 상태로 되돌린다. 자기 단계의 자동 통과는 다른 사람의 승인으로 보지 않는다 | src/lib/rules.ts canCancelRequest |
| 2026-12-28 | 여러 명 11번, 요청 | 반려할 때의 페이먼트 내용을 app_payment_reject 에 남겨, 다시 올라오면 결재 화면이 「반려 뒤 바뀐 것」을 전·후로 보인다. 결재가 끝나면 지운다. 전환 때 비운다 | sql/082_payment_reject.sql, src/lib/repo/paymentReject.ts |
| 2026-12-28 | 여러 명 6·14번, 요청 | 결재 화면이 업체 계좌가 최근 30일 안에 바뀐 것(바꾼 사람·날, 계좌번호는 끝 4자리)과 같은 업체·금액의 다른 페이먼트를 알린다. 볼 수 없는 건은 번호 없이 건수만 보인다. 승인을 막지는 않는다 | src/lib/repo/paymentSigns.ts |
| 2026-12-28 | 여러 명 9·10·18번, 요청 | 결재 대기는 오래 기다린 것부터(한도 100건 그대로), 승인요청한 날과 며칠째인지 보인다. 관리팀에게는 팀장 승인이 완료된 것을 위로. 목록의 「대기」를 누르면 지금 누구 차례이고 며칠째인지 보인다 | src/lib/repo/awaiting.ts, src/components/Turn.tsx |
| 2026-12-28 | 여러 명 23·24·25번, 요청 | 페이먼트 목록의 처음 조건은 「올해 + 미완료 건」(결재나 지급이 끝나지 않은 것은 해와 상관없이). 지급예정일 기간 검색과 합계, 여러 건 지급예정일 한 번에 저장, 바뀐 날짜 표시를 둔다 | (app)/payments/page.tsx, src/lib/repo/payments.ts |
| 2026-12-28 | 여러 명 77·78번, 요청 | PC에서도 결재할 것이 있으면 로그인 뒤 결재 대기를 먼저 연다. 직원의 결재 대기에는 돌아온 건과 결재 중인 내 건을 보인다 | src/lib/device.ts, (app)/inbox/page.tsx |
| 2026-12-28 | 여러 명 65번, 요청 | 목록은 화면이 쓰는 칸만 읽는다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 점검 | 페이먼트 저장·결재·요청 취소·삭제는 프로젝트를 먼저 잠그고, 잠근 담당 팀·공통 여부로 볼 수 있는지 다시 본다(projects.lockSeenProject). 처음 한 번만 확인해, 그사이 담당 팀이 바뀐 사람도 저장할 수 있었다. 잠그는 차례는 프로젝트 → 견적 줄 → 페이먼트 → 법인카드 사용 그대로 | src/lib/repo/payments.ts, tests/multi-user-queue.test.ts |
| 2026-12-28 | 점검 | 프로젝트 승인·반려·삭제와 견적 항목 저장도 잠근 프로젝트로 볼 수 있는지 다시 본다(projects.lockSeenProject, lockOpenProject). 반려는 지금 담당 팀의 팀장인지까지 다시 본다 | src/lib/repo/projects.ts, src/app/(app)/projects/lineActions.ts |
| 2026-12-28 | 점검 | 대표가 직접 올린 건이라는 것은 승인요청 때 결재 기록 「대표 본인 건 확인」(rules.CEO_OWN_REQUEST)으로 남긴다. 관리팀 승인 때의 직책으로 짐작하지 않는다. 이 기록이 없던 때 올린 건은 대표가 따로 승인한다 | src/lib/rules.ts, src/lib/repo/payments.ts |
| 2026-12-28 | 점검 | 15분 가져오기 반영은 건드릴 프로젝트를 번호 순으로 먼저 잠근다(프로젝트 → 줄 → 페이먼트). 예전 인트라넷에서 승인요청된 것은 결재 기록 사유에 「승인요청」을 적어 며칠째인지를 그때부터 센다 | scripts/syncMerge.ts, src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 점검 | 「계좌 바뀜」은 계좌를 고친 것뿐 아니라, 전부터 지급하던 업체명으로 업체를 새로 등록하거나 다른 업체의 이름을 바꾼 것도 알린다. 처음 거래하는 업체의 등록은 알리지 않는다 | src/lib/repo/paymentSigns.ts |
| 2026-12-28 | 점검 | 돌아갈 주소(safePath)는 글자 모양이 아니라 브라우저가 읽은 결과로 앱 안쪽인지 본다. useEffect 는 언제 도는지 늘 적는다(tests/client-effects.test.ts) | src/lib/form.ts, src/components/PickAll.tsx |
| 2026-12-28 | 점검 | 큰 화면을 처음 열 때 화면 전체가 지워졌다 다시 그려지던 것은 Next 15 안의 React 오류(418)다. React 19.3 의 공식 고침을 빌드할 때 넣고, Next 를 올려 이미 고쳐졌으면 뺀다 | scripts/reactReplayFix.cjs, next.config.ts |
| 2026-12-28 | 작업 모으기 | 15분 가져오기가 줄을 잠그는 방법은 한 벌만 둔다(syncMerge.lockTouched). 건드릴 줄과 그 줄에 이어진 견적 항목·페이먼트까지, 화면 저장과 같은 표 차례(db.ts tx 주석)와 번호 순으로 먼저 잠근 뒤 견준다. 지우기도 잠근 줄만 기본 키로 지운다(deleteOne) | scripts/syncMerge.ts, tests/sync-race.test.ts |
| 2026-12-28 | 요청(카드) | 대표 승인이 끝났는데 지급예정일이 비어 있으면 대표는 반려할 수 없다. 이미 보냈는지 알 수 없으므로 관리팀이 날짜(이미 보냈으면 보낸 날)를 먼저 적는다 | src/lib/rules.ts(payoutPassed) |
| 2026-12-28 | 점검 | 승인·반려·요청 취소는 화면이 본 승인요청 차례(round: 마지막 승인요청 기록 번호)를 함께 보내고 잠근 뒤 견준다. 요청이 거둬졌다 다시 올라오면 상태만으로는 구분되지 않아 옛 화면에서 누른 결재가 새 요청에 들어갔다 | src/lib/round.ts, src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 점검 | 누가 무엇을 할 수 있는지는 화면을 열 때의 직원 정보가 아니라, 잠근 뒤 다시 읽은 역할·팀으로 정한다(actorRole.holdRole). 저장하는 트랜잭션이 누른 사람의 직원 줄을 먼저 잡고 읽으므로, 저장이 끝날 때까지 자격이 바뀌지 않는다. 결재·저장·이월이 모두 이것을 쓴다 | src/lib/actorRole.ts, src/lib/db.ts |
| 2026-12-28 | 점검 | 잠그는 차례는 세금 구분 설정 → 직원 → 프로젝트 → 견적 줄 → 페이먼트다(settings.lockTaxRules). 리저브 저장도 같다. 페이먼트를 잠그는 사이 프로젝트나 묶인 견적 줄이 달라졌으면 처음부터 다시 하고, 세 번까지만 한다 | src/lib/settings.ts, src/lib/repo/payments.ts, src/lib/repo/reserve.ts |
| 2026-12-28 | 점검 | 변경 기록은 그 저장과 같은 트랜잭션에 남긴다(페이먼트 저장·삭제, 프로젝트 등록·저장·삭제, 이월). 트랜잭션 안에서 기록이 교착(1213)을 만나면 삼키지 않고 올려 저장 전체를 다시 한다. 삼키면 앞의 저장이 되돌려진 채 저장됐다고 보였다 | src/lib/audit.ts, src/lib/repo/paymentAudit.ts, src/app/(app)/projects/actions.ts, src/app/(app)/projects/carryActions.ts |
| 2026-12-28 | 점검 | 이월은 판단과 저장을 프로젝트를 잠근 한 트랜잭션에서 한다 | src/app/(app)/projects/carryActions.ts, src/lib/repo/carry.ts |
| 2026-12-28 | 점검 | 법인카드 사용에서 고르는 프로젝트에는 관리팀이나 대표가 승인한 프로젝트를 넣지 않는다. 골라도 저장이 막힌다 | src/lib/repo/projects.ts(openProjectsFor) |
| 2026-12-28 | 점검 | 페이먼트·프로젝트 삭제는 화면이 본 내용의 지문을 함께 보내고 잠근 뒤 견준다. 그사이 바뀌었으면 지우지 않는다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 점검 | 지급예정일 저장은 화면이 본 값(_due_seen)과 지금 날짜를 잠근 뒤 견준다. 그사이 다른 사람이 바꿨으면 덮어쓰지 않고 지금 날짜를 알린다. 내가 칸을 고치지 않았으면 바뀐 날짜를 그대로 둔다(payDue.decideDue). 여러 건 저장은 한 트랜잭션이고, 저장하지 못한 건은 까닭과 번호를 알린다 | src/lib/repo/payments.ts(saveDuesChecked) |
| 2026-12-28 | 점검 | 지급예정일 칸에 미리 넣는 지급희망일은 오늘이거나 앞으로 올 날짜만이다(지난 날짜로 승인하면 그 순간 지급한 것으로 본다). 날짜가 이미 된 건을 승인하거나 여러 건을 한 번에 저장할 때는 지급한 것으로 본다고 알리고 확인을 받는다 | src/lib/rules.ts(duePrefill), src/app/(app)/payments/DuesButton.tsx |
| 2026-12-28 | 점검 | 지급예정일이 바뀐 표시는 최근 7일의 처음 날짜와 지금 날짜를 견준다. 처음 날짜로 돌아왔으면 보이지 않고, 반려·요청 취소로 지워져 있는 동안도 보이지 않는다 | src/lib/repo/paymentSigns.ts(dueChanges) |
| 2026-12-28 | 점검 | 대표 승인이 끝났는데 지급예정일이 없는 페이먼트는 날짜를 적을 때까지 목록의 처음 화면에 남긴다. 예전 인트라넷에서 승인한 건은 이미 보낸 옛 건이 대부분이라 최근 60일 것만 남긴다 | src/lib/repo/payments.ts(NO_DUE_DAYS) |
| 2026-12-28 | 점검 | 「계좌 바뀜」「같은 업체·금액」「반려 뒤 바뀜」은 요청서를 열지 않고 승인할 수 있는 목록에도 보인다. 요청서와 같은 함수로 읽는다 | src/lib/repo/paymentSigns.ts(listSigns), src/app/(app)/inbox/parts.tsx |
| 2026-12-28 | 점검 | 「같은 업체·금액」은 최근 1년에 만들었거나 승인요청한 페이먼트만 센다. 매달 같은 금액을 내는 업체의 옛 건이 쌓이면 표시가 뜻을 잃는다 | src/lib/repo/paymentSigns.ts(sameMoneyNums) |
| 2026-12-28 | 점검 | 「반려 뒤 바뀐 것」은 묶인 견적 줄의 업체·단가·수량·일까지 칸마다 견준다. 예전 사본에 없던 칸은 그때 값을 모르므로 견주지 않는다 | src/lib/repo/paymentReject.ts |
| 2026-12-28 | 점검 | 옛 한 칸 계좌를 은행·계좌번호·예금주로 확실히 나눌 수 없으면 짐작한 번호 대신 적힌 원문을 보이고 복사 단추를 두지 않는다 | src/lib/repo/accounts.ts |
| 2026-12-28 | 점검 | 목록과 그 합계·건수는 같은 트랜잭션에서 읽는다. 프로젝트가 없어진 페이먼트는 목록·합계·건수에서 모두 뺀다. 승인요청 기록이 없는 옛 건은 요청한 날을 짐작해 적지 않고 「-」로 둔다 | src/lib/repo/payments.ts, src/lib/repo/projects.ts |
| 2026-12-28 | 점검 | 저장이 되돌아왔을 때 적던 값은 같은 건·같은 동작의 폼에만 다시 채운다(formMatch). 칸 이름과 놓인 순번으로만 찾으면, 그사이 목록이 바뀌었을 때 다른 건에 들어갔다. 그 건이 화면에 없으면 채우지 않는다 | src/lib/formMatch.ts, src/components/FormKeeper.tsx |
| 2026-12-28 | 점검 | 같은 화면에서 다른 건으로 옮기거나 새 내용으로 다시 그릴 때, 폼은 건과 내용의 지문을 key 로 받아 새로 그린다. key 가 없으면 앞 건에 적힌 값이 칸에 남았다. 지문(_ver)을 보내는 폼은 모두 key 를 둔다(tests/form-key.test.ts) | src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/ProjectForm.tsx |
| 2026-12-28 | 점검 | 15분 가져오기는 예전 인트라넷에서 달라진 줄만 잠그고 앞뒤를 견준다. 예전 인트라넷에서 업체를 등록하거나 업체명·계좌를 바꾼 것도 변경 기록에 남긴다. 지급희망일이 바뀌면 그 날짜의 사유를 치우고, 대표 본인 건의 내용이 바뀌면 대표가 따로 승인한다 | scripts/syncMerge.ts |
| 2026-12-28 | 점검 | 전환 뒤 새로 만드는 번호는 변경 기록에 나온 번호보다 위에서 시작한다. 시험 때 만든 업체의 번호를 다른 업체가 받으면 그 업체의 기록으로 보인다 | scripts/syncMerge.ts, scripts/sync-job.ts |
| 2026-12-28 | 점검 | 15분 가져오기가 남아 있는 건의 이월·지급예정일·지급희망일 사유를 지우면 변경 기록에 까닭과 함께 남긴다. 작업 기록에만 남으면 관리팀이 왜 비었는지 볼 수 없다 | scripts/syncMerge.ts |
| 2026-12-28 | 점검 | 지급예정일 저장은 화면이 본 날짜와 승인요청 차례를 함께 견준다. 날짜만 보면, 요청이 취소되었다가 다시 올라와 둘 다 빈 날짜일 때 옛 화면의 날짜가 새 요청에 들어갔다 | src/lib/round.ts |
| 2026-12-28 | 점검 | 휴대폰에서 누르는 단추·입력 칸은 44px(--touch), 옆으로 미는 표 안과 정렬 단추는 36px(--touch-cell) 두 값만 쓴다 | src/app/globals.css |
| 2026-12-28 | 점검 | 메일 발송 결과와 발송 기록은 따로 다룬다. 기록에 실패해도 보낸 메일을 실패로 알리지 않고 서버 오류 기록에 남긴다 | src/lib/mail.ts |
| 2026-12-29 | 점검 | 프로젝트 결재를 처리하지 못했을 때, 누른 대로 이미 처리돼 있을 때만 안내로 보이고 나머지는 오류로 알린다. 반려는 반려되어 돌아온 프로젝트일 때만 이미 처리된 것으로 본다. 승인요청 칸이 비어 있기만 해도 완료처럼 보였다 | src/app/(app)/projects/actions.ts, tests/project-recheck.test.ts |
| 2026-12-29 | 불편-37 | 「마지막 저장」은 내용을 저장한 것만 센다. 승인요청·승인·반려·승인취소와 자동 승인 풀림은 세지 않고, 복사로 만든 프로젝트는 복사한 때를 보인다. 다른 프로젝트로 옮긴 법인카드·리저브는 떠난 프로젝트의 변경 기록에도 나온다 | src/lib/repo/lastEdit.ts, src/lib/audit.ts, tests/last-edit.test.ts |
| 2026-12-29 | 불편-29 | 직원 삭제도 팀 목록을 먼저 잡고, 팀 이름 바꾸기는 누른 사람과 바꿀 직원을 번호 순으로 함께 잡는다. 가져오기도 화면 저장과 같은 차례·번호 순으로 먼저 잠근 뒤 새 인트라넷에서 손댔는지 정한다. 기록에 적는 이름은 잠근 뒤의 지금 이름이다 | src/lib/repo/members.ts, scripts/syncMerge.ts, src/lib/actorRole.ts, tests/acting-role.test.ts, tests/sync-race.test.ts |
| 2026-12-29 | 불편-48 | 전환은 「완료」로 적은 뒤에만 떠 둔 업체 계좌와 지난 기준 DB를 지운다. 가릴 자료가 없으면 바꾸기 전에 멈춘다. 자동 가져오기가 50분 넘게 멈춰 있으면 전환 예약을 받지 않는다. 전환 때 남는 것은 CUTOVER_KEEP_LIST 한 곳에서 정한다 | scripts/sync-job.ts, src/lib/cutover.ts, tests/cutover-account.test.ts, tests/cutover-keep.test.ts |
| 2026-12-29 | 불편-48 | 운영 스크립트는 끝나지 않은 가져오기 회차를 running_execs 한 곳에서 찾는다(gcloud 날짜 칸은 --filter로 거르지 않음). 도중에 끊긴 일은 표시를 남겨 다시 돌렸을 때 이어서 안내한다: 새 업로드 토큰은 비밀 꼬리표 ec2-paste, 처음 설치는 빈 DB <DB>_installing | deploy/common.sh, deploy/setup-sync.sh, deploy/setup-gcp.sh, tests/ops-steps.test.ts |
| 2026-12-29 | 불편-55 | 폭 규칙(max-width)에는 screen을 꼭 적어 인쇄에 섞이지 않게 한다. 인쇄에도 쓸 것은 print를 함께 적고 시험의 PAPER_OK에 이유를 남긴다. 이름표 하나에는 보이는 칸을 하나만 둔다 | src/app/globals.css, tests/breakpoints.test.ts, tests/label-focus.test.ts |
| 2026-12-29 | 불편-54, 결정 | 검색 칸에 적은 말이 Cloud Run 접속 기록의 주소에 남는 것은 막지 않고 그대로 둔다(사용자 결정). 운영 문서에는 남을 수 있다고 사실대로 적는다 | docs/operations.md |
| 2026-12-29 | 불편-29, 결정 | 전환 전에 예전 인트라넷에서 견적 항목 금액이 바뀌어 넘어와도 새 인트라넷의 팀장 승인은 풀지 않는다(사용자 결정). 시험 기간에만 생기고, 그때의 승인은 전환할 때 예전 인트라넷 자료로 바뀐다 | scripts/syncMerge.ts |

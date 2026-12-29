# 여러 명이 함께 고칠 때 문제(12-28, 동시-12·13·14·16~20·22) — 점검표
화면: src/app/(app)/cards/CardForm.tsx, src/app/(app)/cards/master/page.tsx, src/app/(app)/clients/page.tsx, src/app/(app)/layout.tsx, src/app/(app)/members/page.tsx, src/app/(app)/partners/page.tsx, src/app/(app)/payments/request/page.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/[id]/edit/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx, src/app/(app)/reserve/[id]/page.tsx, src/app/(app)/reserve/bill/[id]/page.tsx, src/app/(app)/settings/audit/page.tsx, src/app/(app)/settings/categories/page.tsx, src/app/(app)/settings/page.tsx, src/app/globals.css, src/components/ActionForm.tsx, src/components/FormKeeper.tsx, src/components/LineCells.tsx, src/components/Pop.tsx, src/components/SyncDropNote.tsx, src/app/(app)/ledger/page.tsx, src/components/PayDueField.tsx, src/components/PayCells.tsx, src/components/PaymentButtons.tsx, src/components/InvoiceRows.tsx, src/components/CategoryPicker.tsx, src/components/TaxRulesEditor.tsx, src/components/NewLineRows.tsx, src/components/ClashNote.tsx, src/components/keepGroup.ts, src/components/AccountFields.tsx, src/components/PayeeFields.tsx, src/components/TaxMoney.tsx, src/components/PayDateReason.tsx, src/components/ReasonPick.tsx, src/components/QuoteRows.tsx, src/app/(app)/projects/carry/page.tsx, src/app/(app)/cards/page.tsx, src/app/(app)/settings/sync/page.tsx, src/app/error.tsx, src/app/login/page.tsx, src/components/FlashUrl.tsx, src/components/GoneOption.tsx, src/components/InputGuard.tsx, src/components/ProjectPairs.tsx, src/components/RejectBox.tsx, src/components/StartMoney.tsx, src/components/TeamFields.tsx, src/components/Toast.tsx, src/components/leftOver.tsx
기준: 10명 동시 이용 점검 보고서 https://claude.ai/artifact/RFGzdJYrui9LxWCWcDxC92 , 사용자 카드 결정(12-28): 내가 고친 칸만 채우기 / 계정 잠금(관리팀이 풀기) / 단추만 더하기 / 그 건 화면에 띠로 알리기.
있던 모양(.flash, .btn.mini, 위쪽 막대 단추, 경고 색)만 씀. 새 색·글꼴 없음.
확인: 로컬 앱(MySQL 8.0)에서 두 사람으로 나눠 로그인해 실제로 누름. 캡처 /mnt/project-files/new-intranet/concurrency-edit-1228/

## 지금 화면에서 어긋난 것
- [x] 다시 저장 때 화면의 모든 칸을 내 값으로 되돌려 남이 고친 칸이 옛 값으로 돌아감 — 근거: 점검 보고서 동시-12.
- [x] 버려진 예전 인트라넷 수정이 관리팀 설정 화면에만 보임 — 근거: 점검 보고서 동시-17.
- [x] 다른 건의 팝업을 열면 적던 창이 바뀜 — 근거: 점검 보고서 동시-18.

## 고친 것
- [x] 양식: 둘 다 고친 칸만 노랗게, 아래에 다른 사람 값과 「그 값으로」. 남만 고친 칸은 새 값, 나만 고친 칸은 내 값 — 근거: 업체 수정에서 두 사람이 전화를 다르게 고침, clash-form.png.
- [x] 실행가·페이먼트 등록 표: 겹친 칸 노란색(표 칸이 자기 바탕을 따로 정해 처음엔 희게 나와 고침), 알림에 다른 사람 값, 다시 누르면 저장 — 근거: 칸 바탕색 rgb(251,240,220) 실측, 다시 불러와 저장 값 확인.
- [x] 알림 닫기(×)는 안내 글 끝, 겹친 칸 목록은 그 아래 — 근거: clash-line.png.
- [x] 위쪽 「모든 기기에서 로그아웃」: PC 1366·1440px 한 줄, 휴대폰 320·360·390px 가로 밀림 없음·높이 44px, 띄어쓰기에서만 줄이 바뀜 — 근거: header-1366.png, 폭마다 실측. 누른 뒤 다른 창의 같은 계정도 로그인 화면으로 감.
- [x] 직원현황 「잠김」 표시와 「잠금 풀기」: 5번 틀림 → 맞는 비밀번호도 거절 → 관리팀이 풂 → 로그인됨 — 근거: login-locked.png, members-locked-row.png.
- [x] 예전 인트라넷 수정 띠: 있을 때만 보임, 칸은 화면 이름으로 — 근거: sync-drop.png.
- [x] 팝업: 다른 건은 다른 창, 같은 건은 다시 불러오지 않고 앞으로 — 근거: 완료보고서 두 건을 번갈아 열어 첫 창이 그대로인 것 확인.
- [x] 색으로만 알리지 않음(다른 사람 값을 글로 함께 보임) — 근거: 양식은 칸 아래 글, 표는 알림 목록과 title.

## 1차 검토 뒤 다시 확인한 것 (두 사람으로 나눠 로그인해 누름)
- [x] 업체 수정: 연달아 두 번 거절되고, 이어 다른 까닭(짧은 계좌번호)으로 거절돼도 내 값과 노란 표시가 남음. 「그 값으로」를 누르면 표시가 없어짐 — 근거: 02-222 유지, 표시 1곳 → 0곳 실측.
- [x] 법인카드: 대분류·소분류를 한 덩어리로, 사용 카드(하나만 고르는 칸)는 고른 카드 이름으로 알림 — 근거: clash-card.png.
- [x] 계산서: 두 줄을 한 덩어리로 견주고 다른 사람 값을 금액(발행일)로 적음 — 근거: clash-invoice.png.
- [x] 세금 구분 표: 거절돼도 적던 표가 남고 겹친 표시가 보임 — 근거: clash-tax.png.
- [x] 실행가·페이먼트 등록 표 「일괄 저장」: 겹친 칸(수량·비고) 바로 옆·아래에 다른 사람 값, 좁은 수량 칸 안에서 줄바꿈되어 다른 칸을 밀지 않음. 새 줄은 「조정」까지 남음. 지워진 항목은 이름을 적어 알림 — 근거: clash-lines-table.png.
- [x] 분류 관리: 이름 칸이 폼 바깥에 있어도 겹친 표시가 붙음 — 근거: clash-category.png.
- [x] 지급예정일(목록·지급요청서): 먼저 바꾼 날짜를 알리고, 내가 고른 날짜를 남김. 한 번 더 누르면 저장 — 근거: P.NO 1389 로 실제로 누름.
- [x] 팝업: 새 페이먼트를 저장한 창에서, 목록의 같은 페이먼트를 누르면 창이 하나 더 열리지 않음 — 근거: 새로 열린 창 0개.
- [x] 휴대폰 폭 360px: 실행가·페이먼트 등록, 설정, 법인카드 수정, 프로젝트 수정, 페이먼트, 결재 대기, 분류 관리에서 가로 밀림 없음 — 근거: 화면 너비 360/360 실측.

## 2차·3차 검토 뒤 다시 확인한 것
- [x] 지급예정일: 다른 사람이 날짜를 지운 뒤 내가 고친 날짜를 저장하면 덮지 않고 「다른 사람이 저장한 값: (빈칸)」을 보임 — 근거: 페이먼트 목록 P.NO 2190, 결재 대기 P.NO 1388 로 누름, clash-due-deleted-payments.png.
- [x] 새 항목 「등록」을 누르면 답이 올 때까지 그 줄에 적을 수 없고, 한 번만 등록됨 — 근거: 답을 1.5초 늦춰 확인, 등록 1건.
- [x] 겹친 칸에 다른 사람 값과 같게 적으면 표시가 사라지고, 그 뒤 다시 고쳐도 뜨지 않음 — 근거: 실행가 700/900 으로 누름.
- [x] 묶어서 올리려고 고른 줄이 거르기로 숨으면 고른 칸도 함께 없어짐 — 근거: 업체명으로 거른 뒤 고른 칸 0개.
- [x] 지급 정보: 계좌·담당자를 덩어리로 견주고 「그 값으로」를 누르면 계좌 셋이 함께 바뀜 — 근거: P.NO 2190.
- [x] 견적 작성: 로그인이 끊긴 뒤 다시 들어오면 늘린 줄까지 적던 내용이 돌아옴 — 근거: 10줄, 첫 줄과 끝 줄 확인.
- [x] 이월 후보: 다른 창에서 먼저 정했으면 바꾸지 않고 알림 — 근거: 두 창으로 누름.

## 5차 검토 뒤 다시 확인한 것 — 페이먼트 (직원 1명·관리팀 창 2개, 1366px 와 360px)
- [x] 담당자가 계좌·세부사항을 고치는 동안 관리팀이 지급예정일 저장: 둘 다 저장됨. 승인: 담당자 저장은 거절되고 적던 것이 글로 남음. 반려: 적던 것이 되채워짐 — 근거: 두 폭에서 누름.
- [x] 담당자가 고친 뒤 옛 화면에서 승인하면 받지 않고 다시 확인하라고 알림, 고른 지급예정일은 남음 — 근거: 두 폭에서 누름.
- [x] 실행가가 바뀌면 금액만 새로 채우고 연락처·계좌·세부사항은 남음. 계좌가 여럿인 업체로 바뀌면 비워 두고 고르라고 알림 — 근거: 새 요청서·저장된 요청서로 누름.
- [x] 남이 먼저 만든 페이먼트: 갈 곳으로 바로 가고 적던 내용이 글로 남음 — 근거: 직원(볼 수 없는 건)·관리팀(볼 수 있는 건)으로 누름.
- [x] 「저장 전」: 목록에서 날짜를 고치거나 미리 넣은 날짜일 때 보이고 저장하면 사라짐. 비우고 승인한 칸은 다른 사람이 적은 새 날짜를 겹침 없이 받음 — 근거: 두 폭에서 누름.
- [x] 지급요청서의 지급예정일이 겹쳤을 때 휴대폰에서 다른 사람 값이 날짜 아래 한 줄 — 근거: 360px 캡처.
- [x] 업체가 바뀌어 버린 예전 계좌를 알리는 글이 남음(다른 칸도 고쳤을 때) — 근거: 못 채운 글을 폼에 한 자리가 아니라 까닭별로 따로 두어 고침(leftOver.tsx), 두 폭에서 다시 누름.

## 5차 검토 뒤 마지막 확인 (배포용 빌드, PC 1366px·휴대폰 360px)
- [x] 적는 동안 지워진 PO별 리저브·계산서: 목록으로 한 번만 가고 적던 메모가 글로 남음, 가로 밀림 없음 — 근거: 두 폭에서 고치는 도중 지우고 저장.
- [x] 휴대폰 메뉴를 연 동안 「저장했습니다.」가 사라지지 않고, 닫은 뒤 3.5초 안에 사라짐 — 근거: 메뉴를 5초 열어 두고 실측.
- [x] 저장하는 순간 시스템이 새 버전으로 바뀌면 이유를 알리고 적던 비고가 남음 — 근거: 옛 저장 주소로 보내 흉내 냄. 실제로 다른 두 빌드를 배포해 보지는 않음.

# 지급희망일 사유·반려 사유 고르기, 내정보수정 관리팀 전용(11-25) — 점검표
화면: src/app/(app)/layout.tsx, src/app/(app)/profile/page.tsx, src/app/(app)/settings/page.tsx, src/app/(app)/payments/page.tsx, src/app/(app)/payments/request/page.tsx, src/components/PaymentButtons.tsx, src/components/ReasonPick.tsx, src/components/PayDateReason.tsx, src/components/TaxMoney.tsx
기준: 사용자 요청(11-25) "관리팀 외에는 그냥 내 정보 수정 메뉴가 보이지 않게 해", "지급희망일을 입력하면 사유를 입력하게 하고 사유란을 시스템 설정에서 몇 가지 등록한 후 해당 사유를 선택하게", "반려할 때도 시스템 설정에서 사유를 몇 가지 등록해놓고 반려 사유를 선택하게".
가정(사용자에게 알림): 두 목록 끝에 「기타(직접 입력)」을 늘 둔다. 목록에 없는 경우 결재가 막히지 않게 하려는 것.

- [x] 관리팀 외에는 「내정보수정」 메뉴가 없다 — 근거: 일반 직원(kelly)·대표(buster)에서 a[href="/profile"] 0개, 주소로 가면 프로젝트 목록으로 돌아가며 「관리팀만 쓸 수 있는 메뉴입니다」. 관리팀(manage)은 그대로.
- [x] 지급희망일을 적을 때만 사유 칸이 나온다 (결정 최소) — 근거: 날짜를 적으면 「지급희망일 사유 *」 선택 칸이 옆에 나오고, 날짜를 비우면 사라지며 저장된 사유도 지워짐.
- [x] 사유 없이 저장되지 않는다 — 근거: 브라우저 필수 표시를 꺼도 서버가 「지급희망일을 적으면 사유를 골라 주세요」로 막음. 반려도 「반려 사유를 골라 주세요」로 막히고 결재 상태 그대로.
- [x] 기타를 고르면 적는 칸이 나온다 — 근거: 「기타(직접 입력)」 선택 시 「사유 직접 입력 *」 칸, 저장 뒤 다시 열면 그 글이 보임.
- [x] 사유가 지급요청서와 결재 화면에 보인다 — 근거: 지급요청서의 사유 칸, 지급요청 목록의 지급희망일 아래 작은 글, 반려 사유는 지급요청서 위 알림과 결재 기록에 「사유: …」.
- [x] 옛 자료는 그대로 — 근거: 자유 문장으로 남은 옛 반려 사유는 결재 기록에서 그대로 읽고, 사유 없이 날짜만 있는 옛 요청서는 날짜를 바꾸지 않는 한 사유를 요구하지 않음(lenient).
- [x] 반려 칸 모양 — 근거: 글 상자(textarea) 대신 선택 칸 하나, 목록 화면의 펼침 상자 폭 260px 그대로.
- [x] 1366px 가로 넘침 0px — 근거: 지급요청서에서 documentElement.scrollWidth - clientWidth = 0.
- [x] 실행가 0인 줄은 금액 칸에 0을 미리 채우지 않는다 — 근거: TaxMoney 첫 값이 0이면 빈 칸(화면 개선 작업의 요청).
- [x] 새 색·서체 없음, 실제 앱 화면으로 확인(목업 없음) — 스크린샷: /mnt/project-files/new-intranet/reason-request-screen.png, reason-reject-screen.png

## 추가 (인쇄용 지급요청서)

- 바뀐 화면 파일: `src/app/(app)/payments/request/page.tsx` (인쇄용 지급요청서에 지급희망일 사유를 넘김)
- 확인: 인쇄 보기에서 지급희망일 옆에 사유가 나옴(브라우저 점검 통과). 화면 보기는 그대로.

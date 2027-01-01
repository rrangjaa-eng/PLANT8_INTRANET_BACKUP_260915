# 지금 규칙

- 규칙이 바뀌면 줄을 더하지 말고 그 줄을 고쳐 쓴다. 한 묶음은 12줄을 넘기지 않는다.
- 까닭과 지난 이야기는 [결정 기록](decisions.md)에서 찾는다. 여기에는 지금 지킬 규칙만 적는다.

## 결재

| 규칙 | 코드 위치 |
|---|---|
| 프로젝트 완료 승인은 담당자, 팀장, 관리팀, 대표 차례로 하고 앞 단계가 끝나야 다음 단계가 열린다. | `src/lib/rules.ts` `projectWaits` |
| 프로젝트 완료 승인요청은 행사가 끝난 다음 날부터 할 수 있고, 행사일이 없으면 할 수 없다. | `src/lib/rules.ts` `projectRequestWait` |
| 프로젝트를 반려하거나 대표가 승인을 취소하면 모든 승인이 해제되어 담당자 승인요청부터 다시 한다. | `src/lib/repo/projects.ts` `rejectProject` |
| 팀장 승인 뒤 관리팀 승인 전에 프로젝트 내용이나 견적 항목을 수정하면 팀장 승인이 해제된다. | `src/lib/repo/projects.ts` `reopenLeaderReview` |
| 페이먼트는 팀장과 관리팀이 순서 없이 승인하고, 대표는 둘 다 승인한 뒤에 승인한다. | `src/lib/rules.ts` `paymentWaits` |
| 페이먼트 반려는 팀장이 관리팀 승인 전까지(팀장 승인 전이면 대표 승인 전까지), 관리팀이 대표 승인 전까지, 대표가 관리팀 승인 뒤부터 할 수 있다. | `src/lib/rules.ts` `paymentActions` |
| 대표 승인이 끝난 페이먼트는 지급예정일 당일부터, 또는 지급예정일이 비어 있으면 대표가 반려할 수 없다. | `src/lib/rules.ts` `payoutPassed` |
| 관리팀 직원은 본인이 등록한 페이먼트를 승인할 수 없고, 팀장·관리팀장·대표가 직접 올린 건은 본인 단계가 자동 통과한다(대표 건은 관리팀 승인 뒤). | `src/lib/rules.ts` `ownPaymentRule` |
| 페이먼트 등록자는 다른 사람이 승인하기 전까지만 「요청 취소」를 할 수 있다. | `src/lib/rules.ts` `canCancelRequest` |
| 페이먼트 내용은 승인이 하나라도 나면 수정할 수 없다. | `src/lib/rules.ts` `paymentEditable` |
| 승인이 난 뒤에도 관리팀은 페이먼트의 지급예정일을 바꿀 수 있다. | `src/lib/rules.ts` `paymentDueEditable` |
| 관리팀이나 대표가 승인한 프로젝트에는 관리팀이 조정 항목만 추가할 수 있다. | `src/lib/rules.ts` `canAddLine` |

## 금액

| 규칙 | 코드 위치 |
|---|---|
| 견적가는 단가 × 수량 × 일수이고, 매출이익은 견적가에서 실행가를 뺀 금액이다. | `src/lib/rules.ts` `lineAmounts` |
| 수익률은 매출이익을 견적가로 나눈 값이고, 견적가가 0원 이하이면 계산하지 않는다. | `src/lib/rules.ts` `profitRate` |
| 지급 금액은 공급가에 부가세를 더하거나 원천징수 세액을 뺀 금액이고, 맞지 않으면 저장되지 않는다. | `src/lib/taxFormula.ts` `payAmountProblem` |
| 세금 구분마다의 계산식은 시스템 설정에서 정한 식을 쓴다. | `src/lib/taxFormula.ts` `ruleCalc` |
| 지급 금액이 실행가로 계산한 금액과 1원 넘게 다르면 표시만 하고 승인은 막지 않는다. | `src/lib/payAmount.ts` `payGap` |
| 법인카드 사용은 결제 금액 그대로 실행가가 되고 견적가는 0원이다. | `src/lib/repo/cards.ts` `insertCardLine` |
| 견적서를 인쇄하면 견적가 0원 항목은 나오고, 견적가 0원인 법인카드 항목은 나오지 않는다. | `src/lib/quotePrint.ts` `quotePrintLines` |
| 조정 항목은 비고에 사유를 입력해야 저장된다. | `src/lib/rules.ts` `adjustReasonProblem` |
| 그룹페이먼트는 업체명이 같은 항목끼리만 묶을 수 있다. | `src/lib/rules.ts` `groupPickProblem` |
| 입금 계좌는 업체 등록에서 은행·계좌번호·예금주가 모두 확인된 계좌만 쓴다. | `src/lib/repo/accounts.ts` `usableAccount` |
| 프로젝트의 계산서 합계에는 리저브 사용액도 들어간다(새 인트라넷으로 전환한 뒤). | `src/lib/invoices.ts` `billedTotalOf` |

## 권한

| 규칙 | 코드 위치 |
|---|---|
| 프로젝트는 관리팀과 대표가 모두 보고, 다른 직원은 자기 팀 것과 공통 프로젝트를 본다. | `src/lib/roles.ts` `canSeeProject` |
| 계산서 발행일과 건별 금액은 관리팀·대표와 담당 팀만 본다. | `src/lib/roles.ts` `seesInvoices` |
| 페이먼트는 본인 것을 보고, 팀장은 자기 팀 프로젝트와 자기 팀이 결재하는 것도, 관리팀·대표는 모두 본다. | `src/lib/repo/payments.ts` `canSeePayment` |
| 프로젝트 내용은 관리팀이나 대표가 승인한 뒤에는 관리팀·대표만 수정한다. | `src/lib/rules.ts` `canEditProject` |
| 프로젝트는 등록자가 승인요청 전까지, 관리팀·대표는 그 뒤에도 삭제하고, 페이먼트나 법인카드 사용, 리저브 기록이 남아 있으면 삭제할 수 없다. 승인요청한 뒤에는 견적 항목을 먼저 삭제하고, 대조표에 입력된 것은 관리팀만 삭제한다. | `src/lib/rules.ts` `projectDeleteBlock` |
| 법인카드 사용은 등록자가 프로젝트 승인요청 전까지, 관리팀·대표가 관리팀 승인 전까지 수정하거나 삭제한다. | `src/lib/rules.ts` `cardUseBlock` |
| 일반관리비·접대비는 사용한 팀과 등록한 직원, 관리팀·대표가 보고, 대표가 사용한 것은 관리팀·대표만 본다. 행사에 사용한 것은 그 프로젝트를 볼 수 있는 직원이 본다. | `src/lib/rules.ts` `canSeeCardUse` |
| 시스템 설정, 직원 현황, 변경 기록은 관리팀만 연다(대표도 열 수 없다). | `src/lib/session.ts` `requireAdminTeam` |
| 캘린더의 일정은 누구나, 공지는 관리팀·대표가, 휴일은 관리팀만 추가한다. | `src/lib/calendarRules.ts` `calKinds` |
| 캘린더에서 다른 팀 일정은 이름과 팀만 보이고, 참여 직원과 관리팀·대표에게는 그대로 보인다. | `src/lib/calendarRules.ts` `seesEvent` |
| 연차는 본인, 지금 팀의 팀장, 관리팀·대표가 본다. | `src/lib/repo/leave.ts` `seesLeave` |
| 로그인이 차단된 직원은 들어올 수 없다. | `src/lib/roles.ts` `canLogin` |

## 날짜

| 규칙 | 코드 위치 |
|---|---|
| 프로젝트와 페이먼트 목록은 처음에 올해 것과 지난 해의 미완료 건을 함께 보인다. | `src/lib/settingsRules.ts` `firstYear` |
| 프로젝트의 해는 행사 시작일의 해이고, 이월하면 이월한 해로 본다. | `src/lib/repo/extraTables.ts` `yearSql` |
| 행사 시작일을 이월한 해나 그 뒤로 옮기면 이월이 해제된다. | `src/lib/carryRules.ts` `carryReleased` |
| 회계 원장 대조표는 1월부터 3월까지 지난해로 열린다. | `src/lib/carryRules.ts` `ledgerStartYear` |
| 연차는 1월 1일에 부여하고 그해 12월 31일까지 쓰며, 근속 1년이면 15일이고 그 뒤 2년마다 1일씩 늘어 25일까지다(1년이 안 되면 일한 날만큼). | `src/lib/leaveRules.ts` `yearGrant` |
| 입사 첫해에는 한 달을 채울 때마다 1일씩 모두 11일을 받고, 입사 1년이 되기 전날까지 쓴다. | `src/lib/leaveRules.ts` `monthGrants` |
| 연차·반차·병가·경조휴가·기타휴가는 팀장과 대표가, 반반차·재택은 팀장만 승인하고, 팀장 본인과 팀장 없는 팀은 대표가 바로 승인한다. | `src/lib/leaveRules.ts` `stepsOf` |
| 병가는 남은 연차부터 쓰고 모자란 날만 무급이다. | `src/lib/leaveRules.ts` `sickSplit` |
| 연차는 본인이 시작 전날까지(승인 대기 중이면 언제나) 취소하고, 그 뒤에는 관리팀이 사유를 입력해 취소한다. | `src/lib/repo/leave.ts` `cancelBlock` |
| 휴일을 추가·수정·삭제하면 그 날짜가 든 연차 신청의 사용 일수를 다시 센다. | `src/lib/leaveRules.ts` `recount` |
| 종료일을 비우고 종료 시간을 시작 시간보다 이르게 입력하면 다음 날 끝나는 것으로 저장한다. | `src/lib/eventTime.ts` `overnightEnd` |
| 사람이 정한 종료일은 시작일이나 시간을 바꿔도 움직이지 않는다. | `src/lib/eventTime.ts` `followEnd` |

## 저장·동시

| 규칙 | 코드 위치 |
|---|---|
| 같은 저장을 두 번 눌러도 한 번만 저장된다. | `src/lib/action.ts` `firstTime` |
| 화면을 연 뒤 다른 사람이 같은 자료를 수정했으면 저장하지 않고 알린다. | `src/lib/ver.ts` `STALE_SAVE` |
| 승인요청이 취소되었다가 다시 올라왔으면 그전에 연 화면에서 누른 결재는 받지 않는다. | `src/lib/round.ts` `checkRound` |
| 지급예정일을 두 사람이 서로 다르게 바꾸면 나중 저장을 받지 않고 지금 날짜를 알린다. | `src/lib/payDue.ts` `decideDue` |
| 묶인 실행가 항목이 삭제된 페이먼트는 승인할 수 없고 반려만 할 수 있다. | `src/lib/rules.ts` `approveBlock` |
| 변경 기록은 열람 1년, 페이먼트 7년, 나머지 5년 동안 보관한다. | `src/lib/audit.ts` `KEEP` |
| 페이먼트 증빙 파일은 승인이 하나라도 나면 추가만 되고 제외는 안 된다. | `src/lib/repo/paymentFiles.ts` `takeOffFile` |
| 페이먼트 증빙 파일은 올린 날부터 7년 동안 보관한다. | `src/lib/fileKinds.ts` `FILE_KEEP_YEARS` |
| 변경 기록에는 계좌번호를 끝 4자리만 남긴다. | `src/lib/bankAccount.ts` `maskAccountNo` |

## 화면 글

| 규칙 | 코드 위치 |
|---|---|
| 화면과 안내 글의 낱말은 용어집에 적힌 것을 쓴다. | `src/lib/glossary.ts` `GLOSSARY` |
| 안내 문장은 「입력」, 「선택」, 「수정」, 「삭제」 같은 업무 용어로 쓴다. | `src/lib/glossary.ts` `STYLE_TERMS` |
| 인쇄할 수 없을 때는 안내문을 더하지 않고 「인쇄」 단추를 끈다. | `src/components/PrintButton.tsx` `PrintButton` |
| 잠긴 프로젝트를 말할 때는 관리팀과 대표 가운데 누가 승인했는지 함께 적는다. | `src/lib/rules.ts` `lockedProject` |
| 팀장이 없어 결재가 멈추면 어느 팀에 팀장이 없는지 알린다. | `src/lib/rules.ts` `noLeaderText` |
| 저장하면서 팀장 승인이 해제되면 저장 결과 글에 함께 알린다. | `src/lib/rules.ts` `REOPEN_NOTE` |
| 목록의 처음 연도 칸은 「2027 + 미완료 건」처럼 적는다. | `src/lib/settingsRules.ts` `firstYearText` |
| PO 번호 앞에는 「PO」를 붙이고, 번호가 이미 PO로 시작하면 더 붙이지 않는다. | `src/lib/po.ts` `poLabel` |
| 병가는 「병가(무급)」로 적는다. | `src/lib/leaveRules.ts` `kindLabel` |

# 전환 30일 정리 뒤 걷어낼 코드 (계획)

예전 인트라넷과 새 인트라넷을 함께 돌리는 동안에만 쓰는 코드가 많다. 함께 돌리는 기간이 길어질수록 「옮기다 생기는 빈틈」을 막는 코드가 계속 붙는다.
그래서 근본 처방은 전환일을 정하는 것이고, 이 문서는 그 뒤 무엇을 어떤 차례로 걷어낼지 정해 둔다. 아직 아무것도 지우지 않았다.
아래 「걷어낼 것」·「고칠 곳」·「남길 것」의 파일은 `tests/after-cutover-cleanup.test.ts` 가 실제 코드와 견준다: 전환용 파일을 새로 만들거나 다른 화면이 그것을 부르게 되면 이 문서에 적을 때까지 실패한다.

## 언제

`bash deploy/stop-sync.sh` 가 끝까지 돌아 정리를 마친 뒤(설정 → 자료 가져오기·전환 화면에 「전환 뒤 30일 정리를 마쳤습니다」가 보인 뒤).
그 전에는 전환 뒤 감시·되돌리기(README 「전환 뒤 되돌리기(30일 안)」)에 이 코드가 필요하다.

## 걷어낼 것

| 묶음 | 파일 | 하는 일 |
|---|---|---|
| 15분 가져오기·전환·감시 | scripts/sync-job.ts, scripts/syncMerge.ts, scripts/syncNameLock.ts, scripts/dumpGuard.ts, scripts/sync-upload.ts, src/lib/cutoverFiles.ts | 예전 인트라넷 덤프를 받아 합치고, 전환하고, 전환 뒤 감시·정리 |
| 처음 이관 검사 | scripts/verify-totals.ts, scripts/guard-dump.ts | 처음 옮길 때 한 번 쓴 검사 |
| 구버전 자료 넣기 | scripts/cafe24.ts, deploy/upload-cafe24.sh | 구버전(cafe24) 자료 넣기와 확인 |
| 예전 서버 쪽 | deploy/ec2-dump-lib.sh, deploy/ec2-dump-upload.sh, deploy/ec2-sync-install.sh, deploy/ec2-sync.sh, deploy/dump-from-ec2.sh, deploy/remote-dump.sh, deploy/prepare-ec2-upload.sh, deploy/show-ec2-command.sh, deploy/setup-sync.sh, deploy/cutover.sh, deploy/stop-sync.sh, deploy/fingerprint.sql, deploy/alerts/sync-failed.json, deploy/alerts/sync-stalled.json, deploy/alerts/sync-warning.json | 예전 서버에서 덤프를 떠 보내기, 가져오기 작업 설치·정리와 그 경보 |
| 전환 화면 | src/app/(app)/settings/sync/, src/components/CutoverWatch.tsx, src/lib/afterCutover.ts, src/lib/syncDump.ts, src/lib/cutoverWatch.ts, src/lib/cutoverTodo.ts, src/lib/wipeExport.ts | 자료 가져오기·전환 화면, 전환 뒤 바뀐 것·엑셀, 할 일 목록, 지워질 입력 받기 |
| 가져오며 버린 수정 알림 | src/lib/syncDrop.ts, src/components/SyncDropNote.tsx | 양쪽에서 고친 건을 그 화면에 알리는 띠 |
| 배포 뒤처짐 점검 | src/lib/deployLag.ts, src/lib/deployWindow.ts | 가져오기 작업이 한 시간에 한 번 본다. 그 작업이 없어지면 돌릴 곳도 없다. 계속 보려면 걷어내기 전에 GitHub Actions 의 정해진 시각 실행으로 옮긴다. 근무 시간 배포 규칙은 `deploy/common.sh` 와 워크플로에 남는다 |
| 옛 값 정리 | src/lib/legacyNormalize.ts, src/lib/legacyTables.ts | 가져온 옛 값 모양 맞추기, 옛 표 이름표 |
| 쓰지 않는 칸 | `app_submit_token.kept`(sql/099) | 전환 때 남길 줄을 가리던 표시. 이제 모두 비워 쓰지 않는다. 새 sql 파일로 지운다 |
| 시험 | 위 파일을 부르는 시험 | 같이 지운다 |

## 고칠 곳 (남지만 걷어낼 것을 부른다)

걷어내기 **전에** 이 파일들부터 고친다. 그러지 않으면 빌드가 깨진다.

| 파일 | 고칠 것 |
|---|---|
| src/lib/listCsv.ts | `csvCell` 을 afterCutover.ts 에서 이 파일로 옮긴다(목록의 엑셀 받기가 쓴다) |
| src/lib/cutover.ts | 저장 막기(`savesBlocked`)는 되살리는 중인지만 보게 줄이고, 전환 상태·지울 표·가져오기 기록은 걷어낸다 |
| src/lib/siteNotesText.ts, src/lib/siteNotes.ts | 시험 기간 글(`TRIAL_NOTE`·`TRIAL_STOP`)과 가져오기·전환 상태 글(`syncPace`·`sourceNote`)을 걷어낸다. 공지와 저장 막힘은 남긴다 |
| src/app/(app)/payments/request/page.tsx, src/app/(app)/projects/[id]/edit/page.tsx, src/app/(app)/projects/[id]/lines/page.tsx | 버린 수정 알림 띠를 뺀다 |
| src/app/(app)/projects/ProjectForm.tsx, src/app/(app)/projects/actions.ts, src/app/(app)/settings/actions.ts, src/app/(app)/settings/page.tsx, src/app/(app)/reserve/actions.ts, src/app/(app)/reserve/page.tsx, src/app/(app)/reserve/new/page.tsx, src/app/(app)/reserve/[id]/page.tsx, src/app/(app)/reserve/bill/[id]/page.tsx, src/lib/repo/reserve.ts | `cutoverDone` 을 「끝남」으로 굳히고 전환 전 갈래를 걷어낸다. 설정 화면의 링크도 뺀다 |
| src/app/(app)/settings/audit/page.tsx | 전환 상태를 읽는 곳을 뺀다 |
| src/lib/repo/todo.ts | 전환 뒤 확인할 것 한 줄(`cutoverTodo`)을 걷어낸다 |
| scripts/migrate.ts | 가져온 뒤 정리를 부르는 곳을 뺀다 |
| scripts/afterRestore.ts | 예전 자료 사본과 전환 상태를 고치는 곳을 뺀다 |
| Dockerfile, deploy/setup-gcp.sh | 가져오기 작업 묶기와 fingerprint.sql 을 뺀다 |

## 남길 것 (다른 화면이 쓴다)

- src/lib/origin.ts·src/lib/paymentTables.ts: 프로젝트·페이먼트 화면이 「어디서 온 자료인가」와 딸린 표 목록으로 쓴다.
- 예전 표 이름(`fone_*`)과 칸: 운영 자료가 그 표에 있으므로 그대로 둔다. 표 이름을 바꾸는 일은 따로 정한다.
- sql/ 의 파일: 이미 운영 DB에서 돈 것이므로 지우지 않는다(`schema.ts` 가 파일 지문으로 확인한다).
- 운영 스크립트: scripts/dbSetup.ts, scripts/reactReplayFix.cjs, scripts/recover-admin.ts, deploy/bucket-folders.json, deploy/common.sh, deploy/config.env, deploy/recover-admin.sh, deploy/restore-db.sh, deploy/rollback.sh, deploy/rotate-secret.sh, deploy/setup-files.sh, deploy/setup-github-deploy.sh, deploy/setup-safety.sh, deploy/unlock.sh, deploy/alerts/db-down.json, deploy/alerts/login-down.json, deploy/alerts/server-errors.json

## 차례

1. 정리를 마친 것을 화면과 변경 기록(「전환 뒤 한 달 정리」 한 줄)으로 확인한다.
2. 「고칠 곳」을 먼저 고친 뒤 「전환 화면」 묶음과 설정 메뉴의 링크를 걷어낸다.
3. scripts/·deploy/ 의 묶음과 그 시험을 걷어낸다. `.github/workflows/deploy-intranet.yml` 의 가져오기 작업 갱신 단계도 함께 뺀다.
4. README·docs/cutover-day.md 의 전환 절은 「지난 일」로 옮기고, 지금 쓰는 절차만 남긴다.
5. 시험 전체·빌드·운영 화면을 확인한다.

## 전환 뒤 바꿀 규칙·자료

함께 돌리는 동안 옛 표(`fone_*`·`QUOTATION_*`·`CARD_USED`)는 예전 인트라넷과 같은 모양이어야 해서 칸을 바꿀 수 없다.
그래서 아래 일은 「읽을 때 맞추기」나 「두 벌을 가져올 때마다 맞추기」로 버티고 있다. 전환 때 옛 값은 한 모양으로 정리되므로(`src/lib/legacyNormalize.ts`),
전환 뒤에는 맞추는 식을 걷어내고 칸 자체를 바꾼다. 결정은 `docs/decisions.md` 의 「전환 뒤로 미룸:」 줄에 있고, 두 곳의 번호가 같은지 `tests/decision-numbers.test.ts` 가 본다.
옛 표 칸을 바꾸는 일은 「먼저 넓히고 나중에 좁힌다」(`docs/operations.md`)를 따른다.

| 번호 | 지금(전환까지) | 전환 때 | 전환 뒤 할 일 | 관련 코드 |
|---|---|---|---|---|
| G1-03 | 페이먼트 금액은 줄 실행가의 복사본. 요청서를 열 때·저장 직전에 줄이 바뀌었는지 본다 | — | 금액은 승인요청 때만 굳히고, 열 때 다시 채우기·줄 합계 비교를 걷어낸다 | src/lib/payAmount.ts |
| G1-09 | 업체·카드·분류·클라이언트 이름이 줄·카드 내역에 글자로 복사돼 있어 바꿀 때 복사본도 바꾼다(법카 행사명 복사본은 cardEventOf 한 곳에서 만듦) | — | 번호 칸으로 잇고 이름은 번호로 읽는다. renameCopies·cardEventOf·클라이언트 코드 바꾸기·프로젝트 이름 치환을 걷어낸다 | src/lib/repo/masters.ts, src/lib/repo/projects.ts, src/lib/cardKinds.ts |
| G1-11 | 행사일은 글자 칸(project_date)을 읽을 때마다 쪼갠다. 시작일 칸(project_edate)이 따로 있다 | 글자를 저장 모양 하나로 | 시작일·끝일 DATE 칸 둘을 원본으로(시작일 칸과 어긋나는 줄 먼저 확인), splitProjectDate 를 걷어낸다 | src/lib/dates.ts |
| G1-12 | 법카 줄인지를 카드 번호 칸·상태 「법카사용」 두 칸으로 본다 | — | 한 칸으로 합치고 두 칸 조건을 걷어낸다 | src/lib/rules.ts |
| G1-14 | 묶인 줄은 옛 칸(quo_num 쉼표 글자)과 연결 표 두 벌(반려 단계는 이미 결재 기록으로 정함) | 연결 표를 옛 칸에서 다시 만든다 | 연결 표만 원본으로, quo_num 맞추기를 걷어낸다 | src/lib/repo/paymentLines.ts |
| G2-01 | 계산서 「없음」이 NULL·''·[""]·["",""] 여러 모양. 읽을 때 같게 본다. 줄 없이 합계만 있는 옛 자료는 합계를 한 줄로 읽는다(fromTotal) | NULL 한 모양으로, 합계만 있는 것은 그 합계 한 줄로 | invoiceEmptySql·readInvoices 가 NULL 만 「없음」으로 보게 줄이고, readInvoices 의 fromTotal 과 ProjectForm 의 「합계만 저장된 계산서」 안내 문구를 걷어낸다 | src/lib/invoices.ts, src/app/(app)/projects/ProjectForm.tsx |
| G2-02 | 팀·아이디 칸 앞뒤 빈칸을 읽을 때마다 뗀다(teamNameSql) | 빈칸을 지운다 | 칸을 그대로 견주게 줄이고, 팀은 팀 목록 표(번호)로 잇는다 | src/lib/roleSql.ts |
| G2-03 | 승인 칸 Y·N·빈칸·소문자를 읽을 때 같게 본다 | Y·N 두 값으로 | yes·yesSql 의 빈칸·소문자 맞춤을 걷어낸다 | src/lib/flags.ts |
| G2-04 | 줄 상태 빈 값·「페이먼트」를 「페이먼트등록」으로 읽는다 | 「페이먼트등록」으로 | lineStatusOf·lineStatusSql 의 빈 값 맞춤을 걷어낸다 | src/lib/rules.ts |
| G2-06 | 금액·날짜를 글자로 저장. 카드 사용일은 모양을 맞춰 견준다 | 법카 날짜를 저장 모양 하나로 | 카드 사용일 REPLACE 를 걷어내고, 금액·날짜 칸을 숫자·DATE 칸으로 옮긴다 | src/lib/money.ts, src/lib/repo/cards.ts |
| G2-08 | 카드 구분 옛 이름을 읽을 때 지금 이름으로 바꾼다 | 지금 이름으로 | KIND_ALIAS 를 걷어낸다 | src/lib/cardKinds.ts |
| G3-02 | 프로젝트 번호는 행사명 앞 「[26001]」 글자에서 꺼낸다 | — | 번호 칸을 원본으로 한다 | src/lib/projectCode.ts |

이 표의 일은 위 「차례」 3번(전환 전용 코드 걷어내기)이 끝난 뒤 하나씩 따로 한다. 하나를 끝내면 이 표에서 그 줄을 지우고, 결정 기록의 「전환 뒤로 미룸:」 줄은 ~~취소선~~을 그은 뒤 끝난 줄을 더한다.

# 전환 30일 정리 뒤 걷어낼 코드 (계획)

예전 인트라넷과 새 인트라넷을 함께 돌리는 동안에만 쓰는 코드가 많다. 2026-12-23 기준으로 아래 「걷어낼 것」이 약 4,300줄이고,
화면·서버 코드 전체(약 2만 줄)의 5분의 1쯤이다. 함께 돌리는 기간이 길어질수록 「옮기다 생기는 빈틈」을 막는 코드가 이 묶음에 계속 붙는다.
그래서 근본 처방은 전환일을 정하는 것이고, 이 문서는 그 뒤 무엇을 어떤 차례로 걷어낼지 정해 둔다. 아직 아무것도 지우지 않았다.

## 언제

`bash deploy/stop-sync.sh` 가 끝까지 돌아 정리를 마친 뒤(설정 → 자료 가져오기·전환 화면에 「전환 뒤 30일 정리를 마쳤습니다」가 보인 뒤).
그 전에는 전환 뒤 감시·되돌리기(README 「전환 뒤 되돌리기(30일 안)」)에 이 코드가 필요하다.

## 걷어낼 것

| 묶음 | 파일 | 하는 일 |
|---|---|---|
| 15분 가져오기·전환·감시 | scripts/sync-job.ts, scripts/syncMerge.ts, scripts/dumpGuard.ts, scripts/sync-upload.ts | 예전 인트라넷 덤프를 받아 합치고, 전환하고, 전환 뒤 감시·정리 |
| 처음 이관 검사 | scripts/verify-totals.ts, scripts/guard-dump.ts | 처음 옮길 때 한 번 쓴 검사 |
| 구버전 자료 넣기 | scripts/cafe24.ts, deploy/upload-cafe24.sh | 구버전(cafe24) 자료 넣기와 확인 |
| 예전 서버 쪽 | deploy/ec2-*.sh, deploy/dump-from-ec2.sh, deploy/remote-dump.sh, deploy/prepare-ec2-upload.sh, deploy/show-ec2-command.sh, deploy/setup-sync.sh, deploy/cutover.sh, deploy/stop-sync.sh | 예전 서버에서 덤프를 떠 보내기, 가져오기 작업 설치·정리 |
| 전환 화면 | src/app/(app)/settings/sync/ 전체, src/lib/afterCutover.ts, src/lib/syncDump.ts | 자료 가져오기·전환 화면, 전환 뒤 바뀐 것·엑셀 |
| 옛 값 정리 | src/lib/legacyNormalize.ts, src/lib/legacyTables.ts | 가져온 옛 값 모양 맞추기, 옛 표 이름표 |
| 시험 | 위 파일을 부르는 시험 | 같이 지운다 |

## 남길 것 (다른 화면이 쓴다)

- src/lib/cutover.ts 의 저장 막기(`savesBlocked`): 모든 저장이 `lib/action.ts run` 에서 부른다. 전환이 다시 없으므로 「늘 막지 않음」으로 줄이고 전환 표 읽기는 걷어낸다.
- src/lib/origin.ts·src/lib/paymentTables.ts: 프로젝트·페이먼트 화면이 「어디서 온 자료인가」와 딸린 표 목록으로 쓴다.
- 예전 표 이름(`fone_*`)과 칸: 운영 자료가 그 표에 있으므로 그대로 둔다. 표 이름을 바꾸는 일은 따로 정한다.
- sql/ 의 파일: 이미 운영 DB에서 돈 것이므로 지우지 않는다(`schema.ts` 가 파일 지문으로 확인한다).

## 차례

1. 정리를 마친 것을 화면과 변경 기록(「전환 뒤 한 달 정리」 한 줄)으로 확인한다.
2. 「전환 화면」 묶음과 설정 메뉴의 링크를 걷어내고, `savesBlocked` 를 줄인다.
3. scripts/·deploy/ 의 묶음과 그 시험을 걷어낸다. `.github/workflows/deploy-intranet.yml` 의 가져오기 작업 갱신 단계도 함께 뺀다.
4. README·docs/cutover-day.md 의 전환 절은 「지난 일」로 옮기고, 지금 쓰는 절차만 남긴다.
5. 시험 전체·빌드·운영 화면을 확인한다.

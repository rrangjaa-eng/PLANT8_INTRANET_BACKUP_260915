# 운영 안내서 (개발자 없이 혼자 운영할 때)

새 인트라넷을 운영하는 사람이 장애·복구·계정 일을 할 때 보는 한 장이다(2026-12-17 다른 분야 O-07·B-02·C-05·C-06).
명령은 모두 **Cloud Shell**(Google Cloud 콘솔 오른쪽 위 `>_` 단추)에 붙여 넣는다. 처음 한 번은 코드를 받는다(README 「Google Cloud에 올리기」 1번).
그 뒤로는 창을 열 때마다 아래 한 줄을 먼저 붙여 넣는다. 이름·지역 같은 값은 `deploy/config.env` 한 곳에서 읽는다.

```bash
cd ~/intranet && git pull -q && cd new-intranet && . deploy/common.sh
```

## 처음 한 번: 안전장치 켜기

```bash
bash deploy/setup-safety.sh "$PROJECT_ID" 경보받을메일@예시.com
```

메일은 여러 개 적어도 된다(빈칸으로 띄움). 저장소가 공개라 메일 주소는 저장소에 적지 않고 여기서만 넣는다. 이 명령이 하는 일:

- 운영 DB 삭제 보호, 지워도 백업 남김, 자동 백업 30개(하루 한 번 → 30일, 사용자 결정 2026-12-17), 최근 `PITR_DAYS`(지금 7)일 안 아무 시각으로 되살리기.
  날수는 `deploy/config.env`의 `BACKUP_DAYS`·`PITR_DAYS` 한 곳. 자동 배포는 새 버전을 올리기 전에 이 설정(되살리기 날수 포함)이 켜져 있는지 보고, 모자라면 배포하지 않는다(`check_db_protection`).
- 웹을 웹 전용 계정으로 돌게 바꾸고(DB 비밀번호·로그인 서명 키 두 비밀, DB 접속, 증빙 버킷만 가능), 프로젝트 기본 계정의 비밀 읽기 권한을 뗀다.
- 경보 여섯 가지를 메일로: 로그인 화면이 안 열림(5분마다 확인), 서버 오류 기록, 15분 자동 가져오기 실패, 자동 가져오기가 1시간 넘게 안 돎, 가져오기 경고, DB 멈춤. 정의는 `deploy/alerts/`.
  가져오기 작업이 없으면(전환 한 달 뒤 `stop-sync.sh`로 지운 뒤) 가져오기 경보는 만들지 않는다.

여러 번 돌려도 된다. 경보 메일을 바꿀 때도 다시 돌린다.

지금 운영에는 「자동 가져오기가 1시간 넘게 안 돎」 경보를 켜지 않았다(2026-12-24 사용자 결정: 경보 메일을 더 늘리지 않음). 켜려면 이 명령을 한 번 더 돌린다. 그동안 가져오기가 도는지는 콘솔 → Cloud Run → 작업(`JOB`) → 실행 기록의 최근 성공 시각으로 본다(15분마다 하나씩 늘어야 한다).

## 화면이 안 열릴 때

1. 경보 메일이나 직원 연락의 시각을 적어 둔다.
2. 콘솔 → Cloud Run → 웹 서비스(`config.env`의 `SERVICE`) → 「로그」 탭에서 그 시각 근처의 빨간 줄(ERROR)을 본다.
   - `[schema] 표 만들기·바꾸기에 실패` → 방금 배포한 새 버전이 표를 바꾸다 실패. 아래 「이전 버전으로 되돌리기」.
   - `DB 오류 ECONNREFUSED`·`ETIMEDOUT` 또는 「DB가 멈춤」 경보 → 콘솔 → SQL → 인스턴스(`INSTANCE`) 상태를 본다. 「다시 시작」을 누르고 5분 기다린다.
3. Cloud Run 「버전(리비전)」 탭에서 마지막 배포 시각을 본다. 증상이 그 뒤부터면 「이전 버전으로 되돌리기」.
4. 결제 문제(카드 만료 등)로 멈추면 콘솔 위쪽에 결제 안내가 뜬다. 결제 수단을 고치면 다시 돈다.

## 오류 경보가 왔을 때

같은 경보는 한 시간에 한 번만 온다. Cloud Run → 웹 서비스 → 「로그」에서 `severity>=ERROR` 로 거른다.
기록에는 계좌번호·비밀번호 같은 값이 남지 않는다(DB 오류는 오류 이름·칸 이름만, `src/lib/log.ts`). 기록의 `path`가 직원이 저장하던 화면이다.
- `[mail] 반려 메일을 보내지 못함` → 시스템 설정 → 반려 메일에서 시험 발송.
- `[audit] 변경 기록을 남기지 못함` → 작업은 처리됐고 기록만 빠졌다. 변경 기록 화면에 「기록 실패」로 보인다.
- `[files] …` → 페이먼트 증빙 파일 문제다. 페이먼트 내용과 결재 기록은 그대로다. 줄 끝의 숫자를 본다.
  - `403`(권한)이나 `404`(버킷 없음) → `bash deploy/setup-files.sh "$PROJECT_ID"` 를 돌린다. 버킷 설정과 웹 계정 권한을 다시 맞춘다(올려 둔 파일은 그대로다).
  - `지우지 못함`·`치우지 못함` → 보관 기간이 지난 파일을 못 지운 것이다. 직원이 화면을 열 때 다시 하므로 한두 번은 지켜본다.
  - `열지 못함`·`한 번에 받기가 도중에 멈춤`·`목록을 읽지 못함` → 그 직원에게 다시 열거나 받아 보게 한다. 도중에 멈춘 압축 파일은 빠진 증빙이 있을 수 있으니 쓰지 않는다.
- 한 번뿐이고 직원 연락이 없으면 지켜본다. 같은 오류가 이어지면 그 줄을 복사해 개발 담당(Claude 포함)에게 넘긴다.

## 가져오기가 계속 실패할 때

전환 전까지 15분마다 예전 인트라넷 자료를 가져온다. 한 번 실패는 다음 회차가 다시 한다.
1. 인트라넷 시스템 설정 → 자료 가져오기·전환에서 「마지막 실패」 문구를 본다.
2. 콘솔 → Cloud Run → 작업(`JOB`) → 실행 기록 → 실패한 실행의 로그.
3. 예전 서버가 자료를 안 올리면 새 쪽은 「바뀐 것 없음」으로 남는다. 예전 서버는 바꾸지 않는다(2026-12-17 결정). 점검은 README 「넘어가기 전까지 15분마다 자동 가져오기」.

## 자동 가져오기가 1시간 넘게 돌지 않을 때

「실패」 경보는 회차가 돌다가 실패해야 온다. 아예 돌지 않으면(15분 실행이 꺼짐, 작업 설정이 깨짐, 결제 중단) 이 경보만 온다.
0. 전환이 지금 돌고 있는가: 화면 **자료 가져오기·전환**이 「진행 중」이면 그 회차가 한 시간 넘게 걸리는 중이라 이 경보가 올 수 있다. 끝나면 경보는 저절로 닫힌다.
1. DB 되살리기 중이거나 도중에 멈췄는가: 콘솔 → SQL → 인스턴스(`INSTANCE`) → 데이터베이스에 `<DB>_restoring` 이 있으면 아래 「DB 되살리기가 도중에 멈췄을 때」.
2. 콘솔 → Cloud Scheduler → 작업(`JOB`) 상태가 「일시중지됨」이면 「재개」. 「재개」 뒤에도 안 돌면 3번.
3. 콘솔 → Cloud Run → 작업(`JOB`) → 실행 기록에 최근 실행이 없거나 시작하자마자 끝나면, `bash deploy/setup-sync.sh "$PROJECT_ID" --job-only` 로 작업을 다시 올린다(EC2는 그대로).
4. 결제 문제면 콘솔 위쪽에 결제 안내가 뜬다.

## 예전 서버 자료가 안 올 때

서버 오류 경보에 `[upload] 토큰이 맞지 않아 올리기를 거절함` 이 있으면 예전 서버(EC2)에 붙여 둔 업로드 토큰이 받는 곳과 어긋난 것이다.
그대로 두면 예전 인트라넷 자료가 더는 오지 않는다(가져오기는 「바뀐 것 없음」으로 남는다).
1. 최근에 `ROTATE_TOKEN=1 bash deploy/setup-sync.sh …` 로 토큰을 바꿨다면 그때 나온 EC2 명령을 EC2 브라우저 터미널에 다시 붙여 넣는다(`bash deploy/show-ec2-command.sh "$PROJECT_ID"` 로 다시 볼 수 있다).
2. 바꾼 적이 없는데 계속 나오면 누가 토큰을 짐작해 올리려는 것일 수 있다. `ROTATE_TOKEN=1 bash deploy/setup-sync.sh "$PROJECT_ID"` 로 토큰을 바꾸고 EC2 명령을 다시 붙여 넣는다.
토큰 없이 온 낯선 요청은 오류로 남기지 않는다(경보가 잦아지지 않게).

## 운영 버전이 main보다 뒤처졌을 때

가져오기 작업이 한 시간에 한 번 GitHub에 「운영에 올라간 커밋 뒤로 main에 들어온 것」을 묻고, 배포 대상(`new-intranet/`·배포 워크플로)이 바뀐 지 90분이 지나도 운영이 옛 버전이면
「[sync] 경고: 운영 버전 … main 보다 뒤처짐」을 남긴다(가져오기 경고 경보로 온다, `src/lib/deployLag.ts`).
1. GitHub → Actions → 「새 인트라넷 검사·운영 배포」에서 마지막 실행을 본다.
   - 실행이 없거나 「시작 못 함」: GitHub 결제(Actions 사용 한도)가 막힌 것이다. 이때는 「Run workflow」를 눌러도 돌지 않는다. GitHub → Settings → Billing 에서 결제를 고친 뒤 「Run workflow」 → main.
   - 빨간 X: 그 단계 기록을 본다. 「운영 DB 보호 설정」이면 맨 위 「처음 한 번: 안전장치 켜기」를 다시, 「첨부 파일 버킷 확인」이면 `bash deploy/setup-files.sh "$PROJECT_ID"` 를 돌린 뒤 「Run workflow」, 「받는 곳 갱신」이면 `bash deploy/setup-github-deploy.sh "$PROJECT_ID"` 를 다시 돌린 뒤 「Run workflow」.
2. 결제를 바로 고칠 수 없으면 Cloud Shell에서 손으로 배포한다: README 「자동 배포」 절의 손 배포 두 줄(`setup-gcp.sh --deploy-only`, `setup-sync.sh --job-only`).
3. 「GitHub 에 저장소 … 또는 운영 커밋이 없습니다」면 `deploy/config.env`의 `CODE_REPO`(저장소 이름)가 맞는지 본다. 손 배포를 main에 없는 가지에서 했으면 main 으로 다시 배포한다.

## 가져오기 경고가 왔을 때

실패는 아니지만 사람이 봐야 할 일이다. 기록 글자는 늘 「[sync] 경고: …」(만드는 곳은 `src/lib/log.ts` logWarn).
1. 콘솔 → Cloud Run → 작업(`JOB`) → 로그에서 `[sync] 경고` 를 찾아 문구를 읽는다.
2. 「예전 서버 자료가 안 옴」류: 예전 인트라넷이 평일 하루 넘게 자료를 안 올렸다는 뜻. 예전 서버는 바꾸지 않으므로(2026-12-17 결정) 예전 인트라넷이 켜져 있는지만 본다. 공휴일이면 무시해도 된다.
3. 「전환 뒤 예전 인트라넷 입력」류: 전환 뒤에도 누군가 예전 인트라넷에 입력했다는 뜻. 그 사람에게 새 인트라넷에 다시 입력하라고 알린다.

## 이전 버전으로 되돌리기

명령은 README 「자동 배포」 절의 「이전 버전으로 되돌리기」에 있다. 되돌리기 **전에** 하나 본다:
이번 배포에 `sql/` 새 파일이 있었나(GitHub → 그 합침의 바뀐 파일). 있었다면 표는 되돌아가지 않는다.
「먼저 넓히고 나중에 좁힌다」 규칙(`src/lib/schema.ts` 머리말, 다른 분야 B-03) 덕분에 표·칸을 더하기만 한 배포는 이전 버전도 그대로 돈다.
`-- 좁히기:` 표시가 있는 파일이 들어간 배포라면 이전 버전이 지운 칸을 찾다 오류를 낼 수 있다: 되돌리지 말고 고친 코드를 새로 합친다.
파일 중간에서 실패해 일부만 적용됐으면(`[schema]` 오류) 그 파일의 나머지 문장을 새 파일로 다시 넣는 수정을 합친다(이미 돈 파일은 고치지 않는다, K4-03).

**증빙 첨부를 쓰기 시작한 뒤에 증빙 기능이 없던 버전으로 되돌릴 때.** 되도록 되돌리지 말고 고친 코드를 새로 합친다. 꼭 되돌려야 하면 먼저 알아 둔다.

- 결재자 화면에 증빙이 보이지 않는다. 결재자가 화면을 연 뒤 증빙이 바뀌었는지도 확인하지 않는다. 다시 새 버전으로 올릴 때까지 증빙이 필요한 결재는 미루게 한다.
- 저장하지 않은 페이먼트에 올려 둔 파일은 그동안 페이먼트를 저장해도 붙지 않는다. 새 버전으로 돌아온 뒤 등록자가 다시 첨부해야 한다.
- 이미 붙은 파일은 지워지지 않는다. 새 버전으로 돌아오면 다시 보인다.
- **전환 전에는 가져오기 작업(`JOB`)을 되돌리지 않는다.** 옛 작업은 전환 때 증빙 연결을 끊지 않아, 시험 때 올린 증빙이 번호가 같은 다른 페이먼트에 붙을 수 있다. 웹만 되돌린다.

## DB 되살리기

잘못된 가져오기·전환·실수로 자료가 망가져 「어제 오후 3시 자료로」 돌려야 할 때. 최근 `PITR_DAYS`(7)일 안이면 아무 시각, 그보다 전이면 날마다 새벽 3시 백업(30개)으로.

```bash
bash deploy/restore-db.sh "$PROJECT_ID" --practice "2026-12-20 15:00"   # 연습: 운영은 그대로
bash deploy/restore-db.sh "$PROJECT_ID" "2026-12-20 15:00"              # 실제: 운영 자료가 그 시각 것으로 바뀜
```

- 직원에게 따로 알리지 않아도 된다(2026-12-24 사용자 결정 「되살리는 동안 보기만」). 스크립트가 맨 먼저 저장 막기 표시(빈 DB `<DB>_restoring`)를 만들어, 끝날 때까지 인트라넷은 보기만 되고 저장 단추를 누르면 「자료를 예전 시각으로 되살리는 중」 안내가 뜬다. 끝나면 저절로 풀린다. 그 시각 뒤에 들어온 입력은 사라진다(스크립트가 바꾸기 전 백업을 만들어 되돌릴 길은 남긴다). 그 시각 뒤에 올린 증빙도 다시 첨부해야 한다(아래 「DB를 되살린 뒤 증빙」).
- 같은 때 15분 자동 가져오기를 멈추고, 돌고 있는 회차가 끝나기를 기다린다. 가져오기 작업도 표시를 보면 아무것도 하지 않는다.
- 스크립트는 운영 DB를 통째로 비운 뒤 그 시각 자료를 들여온다(그 시각 뒤에 생긴 표가 섞여 남지 않게). 들여오는 몇 분 동안 화면이 오류를 낼 수 있다.
- 되살린 뒤 첫 가져오기 회차는 그 시각에 반영돼 있던 예전 인트라넷 자료로 견줄 기준을 다시 만들고, 그 뒤 예전 인트라넷 변경을 다시 가져온다. 「어디까지 반영했나」는 운영 DB 안(`app_sync_state`)에만 적어 DB와 함께 그 시각으로 돌아가고, 그때 반영한 덤프는 버킷 `keep/`에 `PITR_DAYS`+1일 남긴다.
- 그 시각 뒤에 `sql/` 새 파일이 든 배포가 있었으면 되살린 뒤 서버를 다시 켤 때 표 바꾸기가 다시 돈다. 그 경우는 혼자 하지 말고 개발 담당과 함께 한다.
- 운영 DB를 비우기 **전에** 오류로 멈추면 스크립트가 저장 막기를 풀고 자동 가져오기를 다시 켜고 복제본을 지운다(운영 DB는 그대로).
  비운 **뒤에** 멈추면 아래 「DB 되살리기가 도중에 멈췄을 때」.
- 7일보다 전 백업으로 통째로 되돌리기: `gcloud sql backups list --instance="$INSTANCE"` 에서 번호를 골라 `gcloud sql backups restore <번호> --restore-instance="$INSTANCE"`(운영 DB를 그 백업으로 덮는다).
- **분기마다 한 번 연습**(1·4·7·10월 첫 주): 위 `--practice` 를 아무 시각으로 돌려 「연습 끝」이 나오는지 본다. 복제본은 스크립트가 지운다.

## DB 되살리기가 도중에 멈췄을 때

운영 DB를 비운 뒤 멈추면 반쯤 바뀐 자료에 직원 저장·가져오기가 들어가지 않게 **보기만인 채로, 자동 가져오기도 멈춘 채로** 둔다(예전엔 실패해도 가져오기를 다시 켰다).
스크립트가 끝에 할 일 두 줄을 보인다.
1. 되살리기 전으로 되돌린다: 스크립트가 보인 `gcloud sql backups restore <번호> --restore-instance=…` (「되살리기 전 …」 백업). 또는 원인을 고친 뒤 같은 시각으로 되살리기를 다시 한다(표시가 남아 있으면 스크립트가 멈추므로 먼저 2번).
2. 인트라넷에 로그인해 자료를 확인한 뒤 `bash deploy/restore-db.sh "$PROJECT_ID" --release` → 「풀기」. 저장 막기를 풀고 자동 가져오기를 다시 켠다. 운영 DB가 없으면 풀지 않는다.
`setup-sync.sh` 를 다시 돌려도 표시가 있는 동안은 자동 가져오기를 켜지 않는다.

## 첨부 파일 보관

페이먼트에 붙인 PDF·사진은 DB가 아니라 전용 버킷 `<프로젝트>-<FILE_BUCKET_SUFFIX>`(콘솔 → Cloud Storage → 버킷)의 `pay/<연>/` 아래에 있다. DB에는 파일 이름과 위치만 있다.
인터넷에 공개되지 않게 막혀 있다. DB 덤프가 있는 가져오기 버킷(`…-intranet-migrate`)과는 따로다.

**누가 파일에 닿나**

- 웹 전용 계정: 이 버킷의 파일을 읽고 쓰고 지운다. 버킷 가운데 웹 계정에는 이 버킷 권한만 준다. 직원은 늘 인트라넷 화면을 거쳐 본다.
- 자동 배포 계정: 받은 권한은 버킷 설정·파일 이름 보기뿐이다. 다만 웹을 웹 전용 계정으로 배포할 수 있어 파일 내용에도 간접으로 닿는다.
- 프로젝트 소유자·편집자(뷰어 포함): Google Cloud 콘솔에서 파일을 볼 수 있다. 그래서 프로젝트 권한은 꼭 필요한 사람에게만 준다.

`setup-files.sh` 끝에 웹 계정 말고 이 버킷의 파일에 닿는 사람·계정이 나온다. 스크립트는 보여 주기만 하고 빼지 않는다.

**설치(처음 한 번).** 이 기능이 든 버전을 배포하기 전에 돌린다. 여러 번 돌려도 된다. 차례는 둘 가운데 하나다.

합치기 전에 먼저 돌리기: main에는 아직 `setup-files.sh` 가 없으므로 합칠 브랜치의 코드를 잠시 받아서 돌리고 main으로 돌아온다.

```bash
cd ~/intranet/new-intranet
git fetch -q --depth 1 origin <브랜치> && git checkout -q FETCH_HEAD && . deploy/common.sh && bash deploy/setup-files.sh "$PROJECT_ID"
git checkout -q main
```

「완료」가 나오면 합친다. 멈췄어도 마지막 줄(`git checkout -q main`)은 돌린다.

먼저 합치기: 배포가 「첨부 파일 버킷 확인」에서 멈추고 운영은 기존 버전 그대로 남는다(`check_file_bucket`). 그때 맨 위의 한 줄로 새 코드를 받고 아래를 돌린 뒤, GitHub → Actions → 「새 인트라넷 검사·운영 배포」 → 「Run workflow」 → main.

```bash
bash deploy/setup-files.sh "$PROJECT_ID"
```

**언제 지워지나**

| 무엇 | 언제 |
|---|---|
| 페이먼트에 붙어 있는 증빙 | 올린 날부터 7년이 되면 앱이 내용만 지운다(2026-12-28 사용자 결정). 파일 이름은 페이먼트에 남는다. 앱이 못 지운 것은 버킷이 `FILE_DELETE_DAYS`(지금 2617)일에 지운다 |
| 페이먼트에서 떨어진 증빙(제외함, 페이먼트를 삭제함, 끝내 저장하지 않음) | 떨어진 날(저장하지 않은 것은 올린 날)부터 35일 뒤 앱이 내용을 지운다. DB 자동 백업(30일)보다 길게 두어, DB를 되살려도 파일이 남아 있다. 이름과 버킷 안 위치(`app_file`의 줄)는 `FILE_SOFT_DELETE_DAYS`(지금 30)일 더 남긴 뒤 지운다 |
| 버킷에서 지워진 내용 | `FILE_SOFT_DELETE_DAYS`(지금 30)일 동안 아래 방법으로 되살릴 수 있다. 그 뒤로는 되살릴 수 없다 |

앱은 직원이 인트라넷 화면을 열 때(서버마다 30분에 한 번) 몇 개씩 지운다. 아무도 열지 않은 날은 지우지 않으므로 위 날짜보다 조금 늦을 수 있다.
제외한 증빙, 삭제한 페이먼트의 증빙, 앱이 지운 증빙의 이름은 변경 기록에 남는다(페이먼트의 변경 기록은 7년). 「증빙 모두 받기」로 받으면 변경 기록에 「열람」으로 남는다.

### 지운 파일 되살리기

**가장 쉬운 방법은 등록자가 그 파일을 다시 첨부하는 것이다.** 파일을 가진 사람이 없을 때만 아래를 한다. 운영 DB를 직접 고치므로 개발 담당과 함께 한다.

1. DB에 접속한다(`setup-gcp.sh`·`recover-admin.sh` 와 같은 방법). `mysql>` 이 나오면 된 것이다.

   ```bash
   PROXY="$(command -v cloud-sql-proxy || echo /tmp/cloud-sql-proxy)"
   [ -x "$PROXY" ] || { curl -fsSL -o "$PROXY" https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.linux.amd64 && chmod +x "$PROXY"; }
   "$PROXY" --gcloud-auth --port 3307 "$CONN" >/tmp/cloud-sql-proxy.log 2>&1 &
   sleep 5
   MYSQL_PWD="$(gcloud secrets versions access latest --secret="$SECRET_DB_PASS")" mysql --default-character-set=utf8mb4 -h127.0.0.1 -P3307 -u"$DB_USER" "$DB"
   ```

2. 파일을 찾는다. `last_pay` 는 그 파일이 붙어 있던 페이먼트의 P.NO다. 저장한 적이 없는 파일은 비어 있으니 이름으로 찾는다.

   ```sql
   SELECT F.id, F.name, F.last_pay, L.pay_num AS now_pay, F.uploaded_at, F.unlinked_at, F.purged_at, F.wiped_at, F.obj_key
   FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id
   WHERE F.last_pay = <P.NO> OR F.name LIKE '%<파일 이름 일부>%' ORDER BY F.id DESC LIMIT 30;
   ```

   - 줄이 없으면 되살릴 수 있는 기간이 지난 것이다.
   - `now_pay` 에 번호가 있으면 이미 그 페이먼트에 붙어 있다. 4번은 하지 않는다.
   - `purged_at`·`wiped_at` 이 모두 `NULL` 이면 내용이 버킷에 그대로 있다(떨어진 지 35일 안). 3번을 건너뛴다.
   - `wiped_at` 은 내용을 지운 때다. 그때부터 30일 안이면 3번부터 한다. `purged_at` 만 있으면 곧 지울 파일이다. 3번을 하고, 이미 있다는 오류가 나오면 그대로 4번으로 간다.

3. 버킷에서 지워진 내용을 되살린다. Cloud Shell 창을 하나 더 열어 맨 위의 한 줄을 붙여 넣고, 2번에서 본 `obj_key` 를 그대로 적는다.

   ```bash
   gcloud storage restore "gs://$FILE_BUCKET/<obj_key>"
   gcloud storage ls --long "gs://$FILE_BUCKET/<obj_key>"      # 크기가 보이면 되살아난 것
   ```

   올린 지 7년이 지나 지운 파일은 다시 붙이지 않는다(직원이 화면을 열 때 또 지운다). `gcloud storage cp "gs://$FILE_BUCKET/<obj_key>" ./증빙` 으로 내려받기만 한다.

4. 페이먼트에 다시 붙인다. `mysql>` 창에 붙여 넣는다. 이미 승인이 난 페이먼트면 「승인 뒤 추가」로 표시된다.

   ```sql
   START TRANSACTION;
   INSERT INTO app_payment_file (pay_num, file_id, late)
     SELECT num, <id>, COALESCE(REQ_MANAGER = 'Y' OR REQ_ADMIN = 'Y' OR REQ_CEO = 'Y', 0) FROM QUOTATION_PAYMENT WHERE num = <P.NO>;
   UPDATE app_file SET last_pay = <P.NO>, unlinked_at = NULL, draft_key = NULL, purged_at = NULL, wiped_at = NULL WHERE id = <id>;
   ```

   두 문장 모두 `1 row affected` 면 `COMMIT;`, 하나라도 아니면 `ROLLBACK;` 을 적는다. 앞 문장이 `0 rows` 면 그 페이먼트가 없는 것이다(삭제됨). 새 페이먼트를 만들어 그 P.NO에 붙인다.

5. `exit` 로 나온 뒤 `kill %1` 로 접속을 끊는다. 화면에서 그 페이먼트의 증빙이 열리는지 본다. 이렇게 붙인 것은 변경 기록에 남지 않으므로 등록자와 결재자에게 알린다.

### DB를 되살린 뒤 증빙

- 되살린 시각에 붙어 있던 증빙은 따로 할 일이 없다. 파일이 버킷에 남아 있어 다시 열린다.
- **되살린 시각 뒤에 올린 증빙은 기록이 사라진다.** 직원이 다시 첨부해야 한다. 그 시각 뒤에 증빙을 올린 직원에게 알린다.
- 기록이 사라진 파일은 버킷에 남는다. 화면에는 보이지 않고 앱도 지우지 않는다. 버킷이 `FILE_DELETE_DAYS`(지금 2617)일에 지운다. 그대로 두어도 된다.

남은 파일을 보려면(보기만 한다. 시각은 한국 시간):

```bash
FROM="2026-12-20T15:00:00+09:00"   # 되살린 시각(이때 자료로 돌아감)
TO="2026-12-21T10:00:00+09:00"     # 되살리기를 시작한 시각
gcloud storage objects list "gs://$FILE_BUCKET/pay/**" --filter="creation_time>=\"$FROM\" AND creation_time<\"$TO\"" \
  --format='table(creation_time.date(format="%Y-%m-%d %H:%M",tz=Asia/Seoul):label=올린_때, size, name)'
```

파일 이름은 무작위 글자라 어느 증빙인지는 내려받아 봐야 안다. 꼭 지우려면 되살린 자료가 맞는지 확인하고 직원이 증빙을 다시 첨부한 뒤에, 목록의 `name` 을 하나씩 적어 지운다. `TO` 뒤에 올린 파일은 지금 쓰는 증빙이니 지우지 않는다. 잘못 지웠으면 30일 안에 위 3번으로 되살린다.

```bash
gcloud storage rm "gs://$FILE_BUCKET/<name>"
```

## DB 비밀번호·로그인 서명 키 바꾸기

비밀이 새어 나갔다고 의심될 때만. 밤 시간에 한다(바꾸는 1~2분 동안 저장이 실패할 수 있다).

```bash
# DB 비밀번호
NEW="$(openssl rand -base64 24 | tr -d '\n')"
printf '%s' "$NEW" | gcloud secrets versions add "$SECRET_DB_PASS" --data-file=-
gcloud sql users set-password "$DB_USER" --host=% --instance="$INSTANCE" --password="$NEW"
gcloud run services update "$SERVICE" --region="$REGION" --update-labels=rotated="$(date +%Y%m%d%H%M)"
gcloud run jobs update "$JOB" --region="$REGION" --update-labels=rotated="$(date +%Y%m%d%H%M)"
# 로그인 서명 키(바꾸면 모두 다시 로그인하고, 반려 메일 비밀번호도 이 키로 잠겨 있어 「시스템 설정 → 반려 메일」에서 다시 입력해야 한다)
openssl rand -base64 48 | tr -d '\n' | gcloud secrets versions add "$SECRET_SESSION" --data-file=-
gcloud run services update "$SERVICE" --region="$REGION" --update-labels=rotated="$(date +%Y%m%d%H%M)"
```

## 관리팀 계정을 잃었을 때

`bash deploy/recover-admin.sh "$PROJECT_ID" <아이디>` (설명은 그 파일 머리말).

## 계정·결제 메모

지금은 시험 운영이라 아래 계정이 모두 한 사람(개인 계정)에게 있다. 회사 계정으로 옮길지는 실제 운영에 들어갈 때 정한다(2026-12-17 사용자 지시).

| 무엇 | 어디서 보나 | 지금 |
|---|---|---|
| 코드 저장소 | GitHub 저장소 설정 → Collaborators | 개인 계정 하나 |
| GCP 프로젝트(웹·DB·백업) | `deploy/config.env` `PROJECT_ID`, 콘솔 → IAM | 개인 계정 하나 |
| GCP 결제 | 콘솔 → 결제 | 개인 결제 수단 |
| 경보 메일 | `setup-safety.sh` 에 넣은 주소(콘솔 → Monitoring → 알림 채널) | 설치할 때 정함 |
| 반려 메일 보내는 계정 | 인트라넷 시스템 설정 → 반려 메일 | 화면에 적은 계정 |
| 인트라넷 주소(도메인) | 예전 서버 쪽 | 전환 때 정함 |

운영에 들어갈 때 정할 것: 회사 계정으로 옮기기, 두 번째 관리자(GitHub·GCP), GCP 요금 경보, 결제가 끊겨도 남는 프로젝트 밖 백업(다른 분야 B-05).

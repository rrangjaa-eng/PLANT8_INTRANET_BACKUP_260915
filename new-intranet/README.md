# PLANT8 인트라넷 (새 버전)

옛 인트라넷(CodeIgniter 3 PHP)을 같은 기능으로 다시 만든 것입니다. **DB 표 구조는 그대로** 쓰고 새 표 3개만 더하므로,
옮길 때는 옛 DB 덤프를 그대로 올리면 됩니다.

- 언어·틀: TypeScript, Next.js 15 (서버 화면 + 서버 동작), mysql2
- 실행 환경(목표): Google Cloud Run + Cloud SQL for MySQL 8.0, 서울 리전(asia-northeast3)

## 화면

| 메뉴 | 주소 | 옛 화면 |
|---|---|---|
| 프로젝트 목록·검색·합계·4단 승인·삭제 | `/projects` | project/list |
| 프로젝트 등록·수정(계산서는 경영관리만) | `/projects/new`, `/projects/{번호}/edit` | project/write |
| 견적서(사전 견적 줄) | `/projects/{번호}/quotation` | project/quotation |
| 페이먼트(실행 견적 줄, 묶음 지급요청) | `/projects/{번호}/lines` | project/payment |
| 완료보고서 미리보기·인쇄 | `/projects/{번호}/preview` | preview/list |
| 지급요청 목록·결재·반려 | `/payments` | payment/index |
| 지급요청서 작성·승인요청·인쇄 | `/payments/request` | preview/paymentwrite 팝업 |
| 법인카드 사용 | `/cards`, `/cards/new` | card |
| 보유 법인카드·직원 현황(경영관리) | `/cards/master`, `/members` | card/cardlist, member |
| 클라이언트·업체·내 정보 | `/clients`, `/partners`, `/profile` | client, partner, member |
| 시스템 설정·비용 분류 관리·변경 기록(관리팀만) | `/settings`, `/settings/categories`, `/settings/audit` | 없음 (새로 만듦) |

## 옛 시스템과 일부러 다르게 한 것

1. 비밀번호를 평문 대신 해시로 보관(`app_member_auth`). 비밀번호 값은 그대로라 같은 비밀번호로 로그인합니다.
2. 권한 검사를 서버에서 다시 합니다. 옛 시스템은 버튼만 숨기고 주소를 직접 치면 다른 팀 프로젝트도 열렸습니다.
3. 반려: 사유를 꼭 적고, 작성자에게 메일을 보냅니다(메일 주소·SMTP가 없으면 기록만). 관리팀은 승인 전에도 반려할 수 있습니다.
   옛 코드의 `PAY_STATUS = "R'"` 오타는 `R`로 고쳤습니다.
4. 지급요청서의 세부사항(비고)을 꼭 적어야 저장됩니다.
5. 승인요청 전(임시저장)이거나 반려 뒤 다시 요청하지 않은 지급요청서에는 결재 버튼이 나오지 않습니다.
6. 묶음 지급요청은 업체명이 같은 줄끼리만 됩니다. 줄 번호 찾기도 정확히 맞춥니다(옛 LIKE 검색은 21이 2160에도 걸림).
7. 목록 합계가 검색 조건과 조회 범위를 따릅니다. 등록자 거르기는 실제 등록자 칸으로 합니다.
8. 프로젝트 수정·법카 수정이 원래 작성자를 덮어쓰지 않습니다.
9. 견적 줄·지급요청·법카가 남은 프로젝트는 지울 수 없습니다(옛 시스템은 고아 자료가 남았음).
10. 결재·반려 기록을 `app_approval_log`에, 메일 기록을 `app_mail_log`에 남깁니다.
11. 프로젝트 번호 자동 채번: 옛 시스템은 직원이 행사명 앞에 `[26001]`을 직접 적었습니다. 새 시스템은 같은 형식으로 행사명 앞에 붙여 저장하되,
    등록일(한국 시간) 연도 두 자리 + 그해 일련번호로 자동으로 매깁니다. 다음 번호는 그해 이미 쓰인 가장 큰 번호 + 1이라 옮겨 온 자료 뒤로 이어지고
    (9/15 자료 기준 다음은 26235), 해가 바뀌면 27001부터 시작합니다. 같은 행사를 나눠 등록할 때는 기존 번호를 직접 적을 수 있습니다.
12. 옮기지 않은 것: 옛 화면에서 닿을 수 없던 프로젝트 복사 기능, 저장되지 않던 첨부 체크박스, `ci_sessions` 표.

## 로컬에서 돌리기

```bash
docker run -d --name mysql8 -e MYSQL_ROOT_PASSWORD=devroot -p 3306:3306 mysql:8.0
# 옛 덤프를 올린 뒤
cp .env.example .env.local   # DB_PASSWORD, SESSION_SECRET(32자 이상) 채우기
npm ci
npm run db:migrate           # 새 표(app_*) + 비밀번호 해시 생성
npm run dev                  # http://localhost:3000
```

## 검증

```bash
npm run typecheck
npm test                     # 업무 규칙 + 로컬 DB 흐름(만든 자료는 지움)
npm run db:verify            # 분석산출물/프로젝트_손익_요약.csv와 프로젝트별 금액·결재 대조
```

7. 시스템 설정(관리팀만): 옛 코드에 박혀 있던 값(목록 년도 2025~2029, 팀 목록, 결재란 이름, 세금 구분, 로그인 유지 시간 등)과
   DB에 직접 넣던 비용 대·소분류, 반려 메일 서버를 화면에서 바꿉니다. 값은 `app_setting` 표에 있고, 없는 값은 옛 인트라넷과 같은 기본값을 씁니다.
8. 변경 기록(관리팀만): 프로젝트·견적 줄·지급요청·법인카드·클라이언트·업체·직원·설정·비용 분류의 추가·수정·삭제와 결재(승인요청·승인·반려), 로그인을
   `app_audit_log` 표에 누가·언제·무엇을·전→후 값으로 남깁니다. 비밀번호 값은 남기지 않고, 화면에서 고치거나 지울 수 없습니다.

## Google Cloud에 올리기 (오늘 데이터로, SSH 키 없이)

1. **Cloud Shell에서 코드 받기** (GitHub에서 바로, 이 폴더만·LFS 백업 파일은 받지 않음)
   ```bash
   gh auth login --web --git-protocol https     # 비공개 저장소 인증 (gh가 없으면 아래 PAT 방법)
   GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 --filter=blob:none --sparse -b claude/project-thread-8oesz7 \
     https://github.com/rrangjaa-eng/PLANT8_INTRANET_BACKUP_260915.git intranet
   cd intranet && git sparse-checkout set new-intranet && cd new-intranet
   ```
   gh가 없으면 GitHub에서 읽기 전용 토큰(Fine-grained, 이 저장소만, Contents: Read)을 만들고 clone 때 비밀번호 자리에 붙여 넣습니다.
2. **EC2에 붙여 넣을 명령 만들기**: `bash deploy/prepare-ec2-upload.sh <PROJECT_ID>` → 한 줄짜리 명령이 나옵니다(2시간 유효).
3. **옛 EC2 브라우저 터미널에 붙여 넣기**: AWS 콘솔 → EC2 → 인스턴스 선택 → 연결 → "EC2 Instance Connect"(안 되면 "Session Manager") → 연결.
   붙여 넣으면 인트라넷 DB를 덤프하고 원본 지문을 만들어 새 GCP 버킷으로 바로 올립니다. DB 비밀번호는 EC2 밖으로 나가지 않습니다.
4. **설치·배포**: Cloud Shell로 돌아와 `bash deploy/setup-gcp.sh <PROJECT_ID>`
   Cloud SQL 생성 → 덤프 가져오기 → 새 표·비밀번호 해시 → **원본과 지문 대조(다르면 멈춤)** → Cloud Run 배포 순서로 진행하고 주소를 알려 줍니다.

SSH 키가 있으면 PC에서 `deploy/dump-from-ec2.sh`로 덤프를 받아 `setup-gcp.sh <PROJECT_ID> 덤프.sql.gz 지문.txt`로 써도 됩니다.

- 옮기는 DB는 인트라넷 DB(`PLANT8_INTRANET`) 하나입니다. 같은 RDS의 다른 DB(행사 사이트용)는 이 인트라넷이 쓰지 않아 옮기지 않습니다.
- 실제로 넘어가는 날에는 옛 인트라넷 입력을 멈추고 2·3을 한 번 더 돌린 뒤 도메인을 바꿉니다. 도메인·운영 DB 변경은 담당자 승인 뒤에 합니다.
- 반려 메일을 보내려면 관리팀 계정으로 「시스템 설정 → 반려 메일」에 메일 서버를 적고 시험 발송으로 확인합니다. (Cloud Run 환경 변수 `SMTP_HOST` 등을 써도 되며, 화면에 적은 값이 먼저입니다)
- 새 표 `app_setting`·`app_audit_log`는 `npm run db:migrate`가 만들고, 빠뜨려도 처음 쓸 때 스스로 만듭니다. 동기화 작업은 `app_` 표를 건드리지 않습니다.
- 모든 직원이 새 시스템에 로그인되는 걸 확인한 뒤에만 평문 비밀번호를 비웁니다: 프록시를 켠 상태에서 `npx tsx scripts/migrate.ts --clear-plaintext`.

## 넘어가기 전까지 15분마다 자동 동기화 (AWS 설정 변경 없이)

옛 인트라넷에만 입력하는 동안 새 DB를 옛 DB와 같게 유지한다. RDS·보안 그룹·DB 계정은 바꾸지 않고, 옛 EC2에 cron 하나만 둔다.

- EC2 cron(매 0·15·30·45분): 잠금 없이 덤프(`--single-transaction`, 낮은 우선순위)하고, 덤프 전후 지문이 같고 지난번과 내용이 다를 때만 버킷 `sync/`에 올린다. DB 비밀번호는 EC2 설정 파일에서만 읽는다.
- 업로드: 이 GCP 조직은 서비스 계정 키·HMAC 키 생성을 막아 두었다(`iam.disableServiceAccountKeyCreation`). 그래서 EC2는 무작위 토큰(Secret Manager, 돌릴 때마다 새로 만듦)으로 받는 곳(Cloud Run 서비스 `plant8-intranet-sync-upload`)에 올린다. 받는 곳의 계정은 버킷 `sync/` 아래 새 파일 만들기만 할 수 있다(읽기·덮어쓰기·삭제 불가). 이름 형식이 아니거나 30MB를 넘으면 거절한다.
- Cloud Scheduler(매 5·20·35·50분) → Cloud Run 작업 `plant8-intranet-sync`: 새 덤프가 있으면 가져오고, 새 직원과 바뀐 비밀번호의 해시를 갱신하고, 지문을 대조한다. 지문이 다르면 작업이 실패로 기록된다.
- 버킷의 동기화 덤프는 2일 뒤, 설치 스크립트는 1일 뒤 자동 삭제된다.
- 주의: 동기화가 켜져 있는 동안 새 인트라넷에 입력한 옛 표 데이터는 다음 회차에 덮어써진다.

```
bash deploy/setup-sync.sh <PROJECT_ID>   # Cloud Shell. 끝에 나오는 여러 줄 블록을 EC2 브라우저 터미널에 한 번 붙여 넣기
bash deploy/stop-sync.sh <PROJECT_ID>    # 넘어가는 날: 동기화 끄기 + EC2 cron 지우는 한 줄 안내
```
넘어가는 날 순서: 옛 인트라넷 입력 중단 → EC2 `sudo /usr/local/sbin/plant8-intranet-sync` → Cloud Shell `gcloud run jobs execute plant8-intranet-sync --region=asia-northeast3 --update-env-vars=REQUIRE_NEW=1 --wait`(지문 일치 확인) → `stop-sync.sh` → EC2 cron 삭제 → 주소 전환.

## 구버전(cafe24) 2025·2026 자료

옛 인트라넷의 구버전(cys801031.cafe24.com)에만 있던 2025·2026년 자료를 같은 표에 넣는다. 구버전 사이트는 읽기만 했다.

- 넣는 파일: `deploy/cafe24/import.sql` (프로젝트 162, 견적 줄 3,002, 지급요청 1,044, 법인카드 1,226, 없는 업체·클라이언트만 추가). 손으로 고치지 않는다.
- 넣기(Cloud Shell): `bash deploy/import-cafe24.sh <PROJECT_ID>` — 먼저 Cloud SQL 백업을 만들고, 끝에 기대/실제 확인표가 나온다. 이미 들어 있으면 아무것도 바꾸지 않고, 지우는 일은 하지 않는다.
- 번호: 프로젝트 번호(pro_num 3~186)는 구버전 그대로. 줄·지급요청·법인카드 번호는 구버전 번호가 지금 자료와 겹쳐서, 넣는 시점의 마지막 번호 뒤로 새로 매긴다. 그래서 지급요청·법인카드 목록은 번호가 아니라 등록일 순으로 보여 준다.
- 주기 동기화와의 관계: 동기화는 옛 DB 덤프로 표를 통째로 바꾸므로 구버전 자료도 함께 지워진다. `scripts/sync-job.ts`와 `deploy/setup-gcp.sh`가 지문 대조 뒤에 `scripts/cafe24.ts`로 다시 넣는다(지문은 옛 DB와 비교하는 것이라 그 전에 넣으면 안 된다). 단, 동기화 작업은 자기 이미지를 따로 쓰므로 `bash deploy/setup-sync.sh <PROJECT_ID>`로 작업을 다시 올린 뒤부터 자동으로 다시 넣는다. 그 전에 동기화가 돌았다면 `import-cafe24.sh`를 한 번 더 실행하면 된다.
- 구버전과 다르게 넣은 것: 팀 이름 「기획팀」→「기획실」, 팀이 비어 있던 4건은 「현재없음」, 관리팀 승인완료는 대표 승인까지 끝난 것으로, 지금 분류표에 없는 분류는 「기타」+이름, 퇴사자(문민영·최성훈)는 로그인 못 하는 계정으로만 추가, 일반관리비·접대비 카드는 행사 없이.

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
11. 옮기지 않은 것: 옛 화면에서 닿을 수 없던 프로젝트 복사 기능, 저장되지 않던 첨부 체크박스, `ci_sessions` 표.

## 로컬에서 돌리기

```bash
docker run -d --name mysql8 -e MYSQL_ROOT_PASSWORD=devroot -p 3306:3306 mysql:8.0
# 옛 덤프를 올린 뒤
cp .env.example .env.local   # DB_PASSWORD, SESSION_SECRET(32자 이상) 채우기
npm ci
npm run db:migrate           # 새 표 3개 + 비밀번호 해시 생성
npm run dev                  # http://localhost:3000
```

## 검증

```bash
npm run typecheck
npm test                     # 업무 규칙 + 로컬 DB 흐름(만든 자료는 지움)
npm run db:verify            # 분석산출물/프로젝트_손익_요약.csv와 프로젝트별 금액·결재 대조
```

## Google Cloud에 올리기

아래는 처음 한 번 할 일입니다. `PROJECT_ID`, `INSTANCE`는 정한 이름으로 바꿉니다.

```bash
gcloud config set project PROJECT_ID
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com

# 1) Cloud SQL (MySQL 8.0, 서울)
gcloud sql instances create INSTANCE --database-version=MYSQL_8_0 --region=asia-northeast3 \
  --tier=db-g1-small --storage-size=10GB --backup-start-time=18:00
gcloud sql databases create PLANT8_INTRANET --instance=INSTANCE --charset=utf8mb4
gcloud sql users create intranet --instance=INSTANCE --password='(강한 비밀번호)'

# 2) 옛 DB 덤프 가져오기: 덤프를 Cloud Storage에 올린 뒤
gcloud sql import sql INSTANCE gs://버킷/덤프.sql --database=PLANT8_INTRANET

# 3) 새 표·비밀번호 해시: Cloud SQL Auth Proxy로 붙어서 로컬에서 실행
cloud-sql-proxy PROJECT_ID:asia-northeast3:INSTANCE &
DB_HOST=127.0.0.1 DB_USER=intranet DB_PASSWORD='...' npm run db:migrate
#    모두 해시로 로그인되는 걸 확인한 뒤에만:  npm run db:migrate -- --clear-plaintext

# 4) 비밀 값
printf '%s' "$(openssl rand -base64 48)" | gcloud secrets create intranet-session --data-file=-
printf '%s' '(DB 비밀번호)' | gcloud secrets create intranet-db-pass --data-file=-

# 5) Cloud Run 배포 (이 폴더에서)
gcloud run deploy plant8-intranet --source . --region=asia-northeast3 \
  --add-cloudsql-instances=PROJECT_ID:asia-northeast3:INSTANCE \
  --set-env-vars=DB_SOCKET=/cloudsql/PROJECT_ID:asia-northeast3:INSTANCE,DB_USER=intranet,DB_NAME=PLANT8_INTRANET \
  --set-secrets=SESSION_SECRET=intranet-session:latest,DB_PASSWORD=intranet-db-pass:latest \
  --min-instances=0 --max-instances=2 --memory=512Mi --allow-unauthenticated
```

Cloud Run 서비스 계정에는 `Cloud SQL Client`, `Secret Manager Secret Accessor` 역할이 필요합니다.
반려 메일을 보내려면 `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `MAIL_FROM`을 환경 변수로, `SMTP_PASS`는 비밀 값으로 더합니다.

옮기는 날에는 옛 시스템을 읽기 전용으로 두고 마지막 덤프를 다시 가져온 뒤 3)과 `npm run db:verify`를 돌려 금액이 같은지 확인하고
도메인을 바꿉니다. 운영 DB·도메인 변경은 담당자 승인 뒤에 합니다.

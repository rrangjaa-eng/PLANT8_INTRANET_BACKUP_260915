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
npm run db:migrate           # 새 표 3개 + 비밀번호 해시 생성
npm run dev                  # http://localhost:3000
```

## 검증

```bash
npm run typecheck
npm test                     # 업무 규칙 + 로컬 DB 흐름(만든 자료는 지움)
npm run db:verify            # 분석산출물/프로젝트_손익_요약.csv와 프로젝트별 금액·결재 대조
```

## Google Cloud에 올리기 (오늘 데이터로)

순서는 아래와 같습니다. 스크립트는 여러 번 돌려도 되고, 덤프를 새로 받아 다시 돌리면 데이터만 그 시점으로 갱신됩니다.

1. **GCP 프로젝트 만들기·결제 연결** (콘솔에서 사람이 직접): 프로젝트 ID를 정합니다.
2. **옛 DB 덤프 받기** (내 PC에서, EC2 SSH 키가 있어야 함)
   ```bash
   bash deploy/dump-from-ec2.sh ~/키.pem <EC2 주소>        # 설정 파일을 sudo로만 읽을 수 있으면 앞에 SUDO=1
   ```
   `intranet_YYMMDD_HHMM.sql.gz`(덤프)와 `.fingerprint.txt`(원본 지문)가 생깁니다. DB 비밀번호는 EC2 안에서만 읽고 PC로 오지 않습니다.
3. **Cloud Shell에서 설치·배포**: 새 프로젝트 콘솔에서 Cloud Shell을 열고, 이 폴더 압축본과 위 두 파일을 올린 뒤
   ```bash
   tar xzf new-intranet-src.tar.gz && cd new-intranet
   bash deploy/setup-gcp.sh <PROJECT_ID> ../intranet_....sql.gz ../intranet_....fingerprint.txt
   ```
   Cloud SQL 생성 → 덤프 가져오기 → 새 표·비밀번호 해시 → **원본과 지문 대조(다르면 멈춤)** → Cloud Run 배포 순서로 진행하고 주소를 알려 줍니다.

- 옮기는 DB는 인트라넷 DB(`PLANT8_INTRANET`) 하나입니다. 같은 RDS의 다른 DB(행사 사이트용)는 이 인트라넷이 쓰지 않아 옮기지 않습니다.
- 실제로 넘어가는 날에는 옛 인트라넷 입력을 멈추고 2·3을 한 번 더 돌린 뒤 도메인을 바꿉니다. 도메인·운영 DB 변경은 담당자 승인 뒤에 합니다.
- 반려 메일을 보내려면 Cloud Run에 `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `MAIL_FROM` 환경 변수와 `SMTP_PASS` 비밀 값을 더합니다.
- 모든 직원이 새 시스템에 로그인되는 걸 확인한 뒤에만 평문 비밀번호를 비웁니다: 프록시를 켠 상태에서 `npx tsx scripts/migrate.ts --clear-plaintext`.

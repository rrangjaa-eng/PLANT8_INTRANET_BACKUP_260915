# 사용설명서 만들기

`../staff.pdf`(기획팀용) · `../ceo.pdf`(대표용) · `../admin.pdf`(관리팀용)의 원본이다. 배포 이미지에는 들어가지 않는다(`.dockerignore`, `.gcloudignore`).

| 파일 | 하는 일 |
| --- | --- |
| `build.sh` | 세 권을 `out/`에 만든다. 기획팀용·대표용은 차례에 쪽수를 적으려고 두 번 만든다 |
| `easy.py` | 기획팀용·대표용의 글과 A4 배치. 두 권이 함께 쓰는 글은 한 번만 적는다 |
| `gen.py`, `style.css` | 관리팀용의 글과 A4 배치. `style.css`에는 배치만 두고 색·단추 모양은 정하지 않는다 |
| `common.py` | 세 권이 함께 쓰는 것: 그림 자르기, 「지금 어디에 입력하나」 문장(`WHERE`) |
| `ui.py` | 설명서의 단추(`B`)·상태 표시(`mark`)·표(`table`)를 화면과 같은 클래스로 그리고, 모양은 만들 때마다 `src/app/globals.css`에서 읽는다. 화면 디자인이 바뀌면 다시 만들기만 하면 된다 |
| `seed-fake.ts` | 빈 로컬 DB에 가짜 직원·업체·프로젝트를 넣는다 |
| `cap/lib.js` | 로그인하고 화면을 누르는 함수. 눌러 보는 시험(`../../press/press.js`)도 함께 쓴다 |
| `cap/run.sh` | 가짜 자료로 처음부터 화면을 다시 찍는다(`build1~3.js` 자료 만들기 → `shots.js` 찍기). 그림은 `cap/shots/`에 생기고 저장소에는 두지 않는다 |
| `reserve/`, `leave/` | 메뉴 「신규기능」 아래 「리저브」(`../new-reserve.pdf`)·「연차」(`../new-leave.pdf`)의 글·그림. 리저브 그림은 `cap.js`가 찍는다(아래 「리저브 그림」). 연차 그림은 `leave/cap.js`가 찍는다(아래 「연차 그림」). 맨 위 「준비 중입니다」 안내는 연차 메뉴를 열 때 지운다 |
| `guide.css`, `guide-pdf.js` | 두 안내가 함께 쓰는 모양과 PDF 만들기. 글을 고친 뒤 `NODE_PATH=$(npm root -g) node manuals/src/guide-pdf.js reserve`(또는 `leave`). 한글 글꼴 Noto Sans CJK KR(`fonts-noto-cjk`)이 없으면 멈춘다(없는 채로 만들면 다른 글꼴로 그려진다) |
| `pdf.js`, `sheets.py` | HTML → PDF, PDF 쪽마다 그림(`out/rv/`) |
| `no-date.js` | PDF 문서 속성의 작성일을 지운다. `pdf.js`와 `guide-pdf.js`가 부른다 |

## 차례

1. 로컬 MySQL 8.0에 빈 DB를 만들고 시험 DB의 표 구조와 `app_migration`·`REPORT_CATEGORY1`·`REPORT_CATEGORY2` 자료를 복사한다(예전 인트라넷 표와 비용 분류는 `npm run db:migrate`가 만들지 않는다. 분류가 비면 `build1.js`에서 멈춘다). **운영 DB로는 하지 않는다.** 자료를 모두 지우고 가짜 자료를 넣는다.
2. `npm run build && PORT=4109 npm start`
3. `MANUAL_URL=http://localhost:4109 bash manuals/src/cap/run.sh` (약 7분. Playwright 가 전역으로 깔려 있어야 한다)
   - `shots.js`가 `mysql` 명령을 직접 부른다. `mysql` 클라이언트가 깔려 있어야 하고, `DB_HOST`·`DB_PORT`·`DB_USER`·`DB_PASSWORD`·`DB_NAME`을 환경 변수로도 내보내야 한다(`.env.local`만으로는 읽지 못한다).
   - 일부만 다시 찍기: `node manuals/src/cap/shots.js staff lead` 처럼 묶음 이름을 적는다. 이름은 `shots.js` 아래쪽에 있다.
4. 글을 고친다. 기획팀용·대표용은 `easy.py`, 관리팀용은 `gen.py`.
5. `bash manuals/src/build.sh && python3 manuals/src/sheets.py manuals/src/out`
6. `out/rv/` 그림으로 모든 쪽을 직접 본다: 잘린 그림, 빈 쪽, 깨진 글자, 실제 직원·업체·계좌가 없는지. PDF를 열어 첫 쪽 목차를 누르면 그 장으로 가는지도 본다(목차 링크는 `easy.py`와 `gen.py`가 장 제목에서 저절로 만든다).
7. `manual-plan.pdf` → `../staff.pdf`, `manual-ceo.pdf` → `../ceo.pdf`, `manual-mgmt.pdf` → `../admin.pdf`
8. `npx vitest run tests/manual-src.test.ts`

## 리저브 그림

위 1~2번까지 한 뒤(로컬 DB, 켜 둔 앱) 아래를 차례로 돌린다. 업무 자료를 모두 지우고 새로 채운다.

```bash
npx tsx manuals/src/seed-fake.ts
MANUAL_URL=http://localhost:4109 NODE_PATH=$(npm root -g) node manuals/src/reserve/cap.js
NODE_PATH=$(npm root -g) node manuals/src/guide-pdf.js reserve
```

`cap.js`는 막 채운 자료에서 한 번만 돈다(프로젝트 번호 26001~26004를 쓴다). 예시 금액·행사명은 `reserve/index.html`의 글과 같아야 하므로 한쪽을 고치면 함께 고친다.

## 연차 그림

연차 안내의 그림 9장(`leave/img/`)과 세 권의 연차 장 그림(`cap/shots/leave-*.png`, `inbox-leave.png`)을 한 번에 찍는다. 연차는 2027년 화면이 필요해 앱의 오늘 날짜를 바꿔 가며 찍는다.

```bash
echo 2026-12-31 > /tmp/clock
NODE_OPTIONS="--require $PWD/manuals/src/cap/clock.js" MANUAL_CLOCK=/tmp/clock PORT=4109 npm start   # 다른 창에서 켜 둔다
npx tsx manuals/src/seed-fake.ts
MANUAL_CLOCK=/tmp/clock MANUAL_URL=http://localhost:4109 NODE_PATH=$(npm root -g) node manuals/src/leave/cap.js
echo 2026-12-31 > /tmp/clock
NODE_PATH=$(npm root -g) node manuals/src/guide-pdf.js leave
```

`cap/clock.js`는 `MANUAL_CLOCK` 파일에 적힌 날을 앱의 오늘로 쓴다. 가짜 자료는 2026-12-31을 기준으로 만들었으므로, 해가 바뀐 뒤에는 `cap/run.sh`와 `reserve/cap.js`도 이렇게 켠 앱에서 찍는다.

모두 다시 찍는 차례: `cap/run.sh` → `seed-fake.ts` → `reserve/cap.js` → `seed-fake.ts` → `leave/cap.js` → `build.sh`.

## 기획팀용·대표용의 구성 (사용자 결정 2026-12-31)

- 앞쪽 장에는 주 업무와 자주 사용하는 기능만 둔다. 예시 행사 하나를 처음부터 끝까지 따라가고, 단계마다 「어디서·이렇게·예시·기억」으로 적는다. 대표용은 결재를 먼저 둔다.
- 예외적인 상황과 드문 안내 문구는 맨 뒤 「추가 안내」(`easy.py`의 `EXTRA`)에 묶음 A~K와 번호를 붙여 모은다. 문의를 받았을 때 「추가 안내 B2」처럼 근거로 쓴다. 앞쪽 장에서 가리킬 때는 번호를 손으로 적지 않고 `X('이름')`을 쓴다.
- 비유를 쓰지 않는다.

## 말투 (세 권과 신규기능 안내 모두, 사용자 결정 2026-12-31)

- 부탁하는 문장은 「~해 주세요」로 적고 「~하세요」는 쓰지 않는다. 제목과 질문도 「~돼요」, 「~안 나와요」 대신 「~할 때」, 「~표시되지 않습니다」로 적는다.
- 할 수 없는 일은 대신할 방법을 함께 적는다. 「불가」, 「[미정]」처럼 끊어 적지 않는다. 읽는 사람의 잘못으로 들리는 말(「잘못 입력하면」)은 「일치하지 않으면」처럼 바꾼다.
- 「미리 낸 돈」, 「가짜 자료」 대신 「선결제한 금액」, 「설명용 자료」로 적는다.
- 화면에 나오는 안내 문구는 화면과 같게 두고 설명서에서만 바꾸지 않는다.

## 알아 둘 것

- `tests/manual-src.test.ts`는 「 」·단추·표시 이름과 큰따옴표로 인용한 안내 글이 화면에 있는지, 쓰지 않을 말이 없는지만 본다. **동작 설명이 맞는지는 모른다.** 규칙이 바뀌면 사람이 글을 고친다.
- 리저브 장은 관리팀용에만 둔다(사용자 결정 2026-12-25). 기획팀·대표용 글은 사용설명서에 넣지 않고 메뉴 「신규기능」 아래 「리저브」로 따로 둔다. 리저브 사용이 확정되면 두 권에 양식에 맞게 `easy.py`로 넣고 `reserve/`·`../new-reserve.pdf`·`src/lib/manuals.ts`의 항목을 지운다(사용자 결정 2026-12-30). 직원·대표용에는 관리팀만 쓰는 화면을 넣지 않는다.
- 작성일·기준일을 표기하지 않는다(사용자 지시 2027-01-02). 표지·머리말·꼬리말·본문, PDF 문서 속성, 파일 이름이 모두 해당하고, 사용자에게 전달하는 사본 이름에도 날짜를 붙이지 않는다. 화면 예시 속 행사일 같은 업무 날짜는 그대로 둔다.
- 가짜 자료의 날짜는 `build1~3.js`에 적힌 날이고 화면은 오늘 날짜로 판단한다. 다른 해에 찍을 때는 날짜를 고치지 말고 `cap/clock.js`로 오늘을 2026-12-31로 둔다(지급예정일 당일 반려 막기, 행사 다음 날부터 요청, 올해 목록).
- 안내 문서(`reserve/`, `leave/`)에는 비유(통장·선불카드·도서관 등)를 쓰지 않는다. 화면에 있는 업무 용어로 무엇을 하는 기능인지, 어디를 누르면 무엇이 바뀌는지 쉽게 적는다(사용자 결정 2026-12-30).
- 리저브 안내는 리저브용 프로젝트를 만들지 않아도 된다는 것과 금액 조회를 앞세운다. 메일이나 신청 방법은 이미 하고 있는 일이라 설명하지 않는다(사용자 결정 2026-12-31). 글은 전환한 뒤의 2단계 동작 기준이고, 그때부터 적용된다고 첫 쪽에 적는다.
- 기획팀·대표가 보는 글(기획팀용·대표용 설명서, 안내 문서)에는 관리팀이 하는 일을 꼭 필요할 때만 적는다. 읽는 사람이 문의할 곳, 누가 볼 수 있는지처럼 빼면 행동할 수 없거나 사실과 달라지는 것만 남긴다. 적을 때는 허락을 받는 곳이 아니라 함께 업무를 진행하는 동료로 쓴다. 결재 순서는 실제와 같게 적는다. 관리팀용에는 해당하지 않는다(사용자 결정 2026-12-30).
- 글에 나오는 화면 요소(단추·표·요약 칸 등)는 실제 시스템의 것을 쓴다. 안내 문서의 글꼴·색·둥글기는 `guide.css` 맨 위에 `src/app/globals.css`와 같은 이름과 값으로 두고 시험이 견준다. 아직 만들지 않은 화면은 시안을 쓰고, 기능이 완성되면 실제 화면으로 바꾼다(사용자 결정 2026-12-30).

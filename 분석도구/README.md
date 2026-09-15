# 분석도구 — 덤프를 다시 집계하는 법

MySQL 없이 node 24만으로 돈다. 개인정보는 화면에 안 찍는다.

```bash
# 1) 덤프 → 표별 JSON (46표 · 1분 안)
node 분석도구/parse_dump.js db_backup_260915.sql <json출력폴더>

# 2) 전수 집계 · 품질 검사 · 9-01 긁기 자료 대조 → CSV
node 분석도구/analyze.js <json출력폴더> "F:/CLAUDE/인트라넷-보관" <csv출력폴더>

# 3) 보정 대조(ID 숫자 변환 · 계산서 주석 파싱 · 세션 봇 검사)
node 분석도구/recon2.js <json출력폴더> "F:/CLAUDE/인트라넷-보관" <csv출력폴더>

# 4) xlsx 를 글자로 (테이블정의서 · 점검표) — 먼저 unzip 한 폴더를 준다
node 분석도구/xlsx_parse.js <xlsx를_unzip한_폴더>
```

- `parse_dump.js`: mysqldump 의 `INSERT ... VALUES` 를 직접 파싱한다(따옴표 이스케이프 · NULL · 숫자). 덤프 → JSONL
  어댑터(보고서 8-A)를 만들 때 이 파서를 뼈대로 쓸 수 있다.
- 긁기 자료 JSONL 의 id 는 **문자열**, DB 는 **숫자**다. 대조할 때 반드시 형변환한다(`recon2.js` 가 그 교훈).
- 계산서 금액 칸에는 「(카결 28,999,000)」 같은 주석이 섞여 있다. 앞 숫자만 취해야 앱 합계와 맞는다.

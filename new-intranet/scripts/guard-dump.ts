/**
 * 처음 설치(deploy/setup-gcp.sh 4단계)가 덤프를 가져오기 전에 거른다. 가져오기 작업과 같은 규칙(scripts/dumpGuard.ts, 다른 분야 S-01).
 *   npx tsx scripts/guard-dump.ts <덤프.sql.gz> <걸러 쓸 .sql.gz> <DB 이름>
 * 받지 않는 문장이 있으면 아무것도 쓰지 않고 실패한다.
 */
import fs from "node:fs";
import zlib from "node:zlib";
import { safeDump } from "./dumpGuard";

const [src, out, db] = process.argv.slice(2);
if (!src || !out || !db) {
  console.error("사용법: npx tsx scripts/guard-dump.ts <덤프.sql.gz> <걸러 쓸 .sql.gz> <DB 이름>");
  process.exit(2);
}
try {
  const sql = safeDump(zlib.gunzipSync(fs.readFileSync(src)).toString("latin1"), db, db);
  fs.writeFileSync(out, zlib.gzipSync(Buffer.from(sql, "latin1")));
} catch (e) {
  console.error(`덤프를 가져오지 않았습니다: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}

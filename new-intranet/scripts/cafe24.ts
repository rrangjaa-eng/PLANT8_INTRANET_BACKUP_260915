/**
 * 구버전 인트라넷(cys801031.cafe24.com) 2025·2026 자료를 넣는다. 자료 파일(import.sql)을 그대로 실행한다.
 * 이미 들어 있으면 아무것도 바꾸지 않으므로 여러 번 돌려도 된다.
 * 주기 동기화(sync-job)는 옛 DB 덤프로 표를 통째로 바꾸므로, 가져온 뒤마다 이 단계를 다시 거쳐야 구버전 자료가 남는다.
 *
 * 파일에 업체 계좌가 들어 있어 저장소와 운영 이미지에 두지 않는다(2026-12-16 점검 A-04, 사용자 결정).
 * 원본은 버킷 gs://<PROJECT_ID>-intranet-migrate/cafe24/import.sql.keep 하나다(deploy/upload-cafe24.sh로 올림).
 *   - 가져오기 작업(sync-job): 버킷에서 읽어 applyCafe24에 넘긴다
 *   - 손으로(Cloud Shell·로컬): CAFE24_SQL=<파일 경로> npx tsx --env-file-if-exists=.env.local scripts/cafe24.ts
 */
import crypto from "node:crypto";
import fs from "node:fs";
import mysql from "mysql2/promise";

/** 버킷 안 이름. 끝을 .sql로 두지 않는다: 버킷 보관 기간 규칙(setup-sync.sh)이 30일 지난 *.sql을 지운다 */
export const CAFE24_OBJECT = "cafe24/import.sql.keep";

/** 버킷에 올린 파일의 내용 지문. deploy/upload-cafe24.sh의 SHA와 같아야 한다(시험이 대조). 다른 파일이면 아무것도 바꾸기 전에 멈춘다 */
export const CAFE24_SHA256 = "047ba549693100333554fccbf6eaa45a1488ac5e386f854d54f463dbc221d7ee";

export function checkCafe24(sql: string) {
  const got = crypto.createHash("sha256").update(sql, "utf8").digest("hex");
  if (got !== CAFE24_SHA256) throw new Error(`구버전 자료 파일(${CAFE24_OBJECT})의 내용 지문이 다릅니다(${got.slice(0, 12)}…). deploy/upload-cafe24.sh로 다시 올려 주세요`);
}

type Check = { 항목: string; 기대: string | number; 실제: string | number; 판정: string };

/** sql이 null이면(파일을 못 찾음) 아무것도 하지 않고 "none" */
export async function applyCafe24(sql: string | null, log: (m: string) => void = console.log): Promise<"none" | "ok"> {
  if (sql === null) {
    log(`구버전 자료 파일(${CAFE24_OBJECT})이 없어 건너뜁니다`);
    return "none";
  }
  checkCafe24(sql);
  const c = await mysql.createConnection({
    socketPath: process.env.DB_SOCKET || undefined,
    host: process.env.DB_SOCKET ? undefined : process.env.DB_HOST || "127.0.0.1",
    port: process.env.DB_SOCKET ? undefined : Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: "utf8mb4",
    multipleStatements: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  try {
    // 중간에 실패하면 연결이 끊기면서 트랜잭션이 되돌려진다(파일 안에서 START TRANSACTION ~ COMMIT)
    const [res] = await c.query(sql);
    const sets = (res as unknown[]).filter((r) => Array.isArray(r)) as Record<string, unknown>[][];
    const result = String(sets.at(-2)?.[0]?.["결과"] ?? "");
    const checks = (sets.at(-1) ?? []) as unknown as Check[];
    const bad = checks.filter((x) => x.판정 !== "일치");
    log(`구버전 자료: ${result || "(결과 없음)"} (확인 ${checks.length}항목 중 다름 ${bad.length})`);
    // 파일이 깨졌거나 다른 파일이면 결과·확인표가 비어 나온다. 그때 「통과」로 치지 않는다
    if (!result || !checks.length) throw new Error("구버전 자료 파일의 결과·확인표를 읽지 못했습니다. 파일이 맞는지 확인해 주세요");
    if (result.startsWith("멈춤")) throw new Error(`구버전 자료 ${result}`);
    if (bad.length) throw new Error(`구버전 자료 확인 불일치: ${bad.map((x) => `${x.항목} 기대 ${x.기대} 실제 ${x.실제}`).join(" / ")}`);
    return "ok";
  } finally {
    await c.end().catch(() => {});
  }
}

// 손으로 실행할 때만(tsx scripts/cafe24.ts). sync-job.cjs 번들 안에서는 require.main === module이 늘 참이라 쓰면 안 된다
if (/[\\/]cafe24\.(ts|js|cjs)$/.test(process.argv[1] ?? "")) {
  const file = process.env.CAFE24_SQL;
  if (!file || !fs.existsSync(file)) {
    console.error(`[cafe24] 자료 파일 경로를 CAFE24_SQL로 주세요(버킷 ${CAFE24_OBJECT}에서 받은 파일). 지금 값: ${file ?? "없음"}`);
    process.exit(1);
  }
  applyCafe24(fs.readFileSync(file, "utf8")).catch((e) => {
    console.error(`[cafe24] 실패: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}

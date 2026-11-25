/**
 * 구버전 인트라넷(cys801031.cafe24.com) 2025·2026 자료를 넣는다. deploy/cafe24/import.sql을 그대로 실행한다.
 * 이미 들어 있으면 아무것도 바꾸지 않으므로 여러 번 돌려도 된다.
 * 주기 동기화(sync-job)는 옛 DB 덤프로 표를 통째로 바꾸므로, 가져온 뒤마다 이 단계를 다시 거쳐야 구버전 자료가 남는다.
 *   npx tsx --env-file-if-exists=.env.local scripts/cafe24.ts
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";

export const CAFE24_SQL = path.join(__dirname, "..", "deploy", "cafe24", "import.sql");

type Check = { 항목: string; 기대: string | number; 실제: string | number; 판정: string };

export async function applyCafe24(log: (m: string) => void = console.log): Promise<"none" | "ok"> {
  if (!fs.existsSync(CAFE24_SQL)) {
    log("구버전 자료 파일이 없어 건너뜁니다");
    return "none";
  }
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
    const [res] = await c.query(fs.readFileSync(CAFE24_SQL, "utf8"));
    const sets = (res as unknown[]).filter((r) => Array.isArray(r)) as Record<string, unknown>[][];
    const result = String(sets.at(-2)?.[0]?.["결과"] ?? "");
    const checks = (sets.at(-1) ?? []) as unknown as Check[];
    const bad = checks.filter((x) => x.판정 !== "일치");
    log(`구버전 자료: ${result} (확인 ${checks.length}항목 중 다름 ${bad.length})`);
    if (bad.length) throw new Error(`구버전 자료 확인 불일치: ${bad.map((x) => `${x.항목} 기대 ${x.기대} 실제 ${x.실제}`).join(" / ")}`);
    return "ok";
  } finally {
    await c.end().catch(() => {});
  }
}

if (require.main === module) {
  applyCafe24().catch((e) => {
    console.error(`[cafe24] 실패: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}

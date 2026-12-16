import fs from "node:fs";
import path from "node:path";

/**
 * 새 표(app_*)의 정의는 sql/ 폴더 한 곳에만 둔다.
 * 서버는 DB를 처음 쓸 때 한 번, 가져오기 작업과 설치 명령은 시작할 때 이 파일들을 그대로 적용한다
 * (CREATE TABLE IF NOT EXISTS 라 여러 번 돌려도 된다). 표를 더할 때는 sql/ 에 파일만 더한다.
 */
export const sqlDir = () => process.env.SQL_DIR || path.join(process.cwd(), "sql");

export function schemaFiles(dir = sqlDir()): { file: string; statements: string[] }[] {
  return fs
    .readdirSync(dir)
    .filter((x) => x.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      statements: fs
        .readFileSync(path.join(dir, file), "utf8")
        .split(/;\s*$/m)
        .map((s) => s.trim())
        .filter((s) => s && !/^(--[^\n]*\n?)+$/.test(s)),
    }));
}

/**
 * sql/ 의 표 정의 한 개를 다른 DB 이름을 붙여 돌려준다. 가져오기(scripts/syncMerge.ts)가 기록 표를 대상 DB에 만들 때 쓴다.
 * 정의를 코드에 다시 적지 않기 위함(2026-12-16 점검 C-12).
 */
export function createTableSql(table: string, db: string, dir = sqlDir()): string {
  const head = `CREATE TABLE IF NOT EXISTS ${table} (`;
  for (const f of schemaFiles(dir))
    for (const s of f.statements) {
      const i = s.indexOf(head);
      if (i >= 0) return `CREATE TABLE IF NOT EXISTS \`${db}\`.\`${table}\` (${s.slice(i + head.length)}`;
    }
  throw new Error(`sql/ 에 ${table} 표 정의가 없습니다`);
}

/**
 * 옛 표에서 넓혀 쓰는 칸. 옛 자료를 통째로 다시 가져오면 원래 폭으로 돌아오므로 표를 확인할 때마다 본다.
 *   QUOTATION_PAYMENT.quo_num: 한 요청서에 묶은 줄 번호를 쉼표로 잇는 칸. 원래 45자라 새 번호(7자리)는 5줄까지만 들어갔다.
 */
export const QUO_NUM_LEN = 255;
const WIDEN = [{ table: "QUOTATION_PAYMENT", column: "quo_num", len: QUO_NUM_LEN }];

/**
 * 이미 만들어진 새 표에 나중에 더한 칸 (CREATE TABLE IF NOT EXISTS 는 있는 표를 바꾸지 않는다).
 *   app_payment_amount.line_sum: 지급요청서를 저장할 때 묶인 줄의 실행가 합계
 */
const ADD = [{ table: "app_payment_amount", column: "line_sum", def: "BIGINT NULL" }];

export async function applySchema(run: (sql: string) => Promise<unknown>, log: (m: string) => void = () => {}, dir = sqlDir()) {
  for (const f of schemaFiles(dir)) {
    for (const stmt of f.statements) await run(stmt);
    log(`적용: ${f.file}`);
  }
  for (const a of ADD) {
    const out = (await run(
      `SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${a.table}' AND COLUMN_NAME = '${a.column}'`,
    )) as [{ n: number }[]];
    if (Number(out?.[0]?.[0]?.n ?? 0)) continue;
    await run(`ALTER TABLE ${a.table} ADD COLUMN ${a.column} ${a.def}`);
    log(`칸 더함: ${a.table}.${a.column}`);
  }
  for (const w of WIDEN) {
    const out = (await run(
      `SELECT CHARACTER_MAXIMUM_LENGTH n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${w.table}' AND COLUMN_NAME = '${w.column}'`,
    )) as [{ n: number }[]];
    const now = Number(out?.[0]?.[0]?.n ?? 0);
    if (!now || now >= w.len) continue;
    await run(`ALTER TABLE ${w.table} MODIFY ${w.column} VARCHAR(${w.len}) DEFAULT NULL`);
    log(`칸 넓힘: ${w.table}.${w.column} ${now} → ${w.len}자`);
  }
}

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Connection, Pool, PoolConnection } from "mysql2/promise";
import { rebuildPaymentLines } from "./repo/paymentLines";
import { ensureCutoverConstraints } from "./constraints";
import { nowKst } from "./dates";
import { PO_NUMBER_LEN } from "./po";
import { maskStoredAccounts, maskStoredViewNotes } from "./audit";

/**
 * 새 표(app_*) 만들기·바꾸기(마이그레이션). 정의는 sql/ 폴더 한 곳에만 둔다.
 *   - sql/ 의 파일을 이름 순서대로 한 번씩만 실행하고, 실행한 파일 이름을 app_migration 에 적는다.
 *     그래서 파일 안에서 ALTER TABLE 처럼 한 번만 해야 하는 바꾸기도 쓸 수 있다. 이미 실행한 파일은 고치지 말고 새 파일을 더한다.
 *   - 실행한 파일의 내용 지문(sqlFingerprint: 주석 뺀 문장)도 적고, 켤 때마다 지금 파일과 견주어 다르면 멈춘다.
 *     이미 돈 파일을 고치면 운영엔 반영되지 않고 새 시험 DB에만 반영돼, 시험은 통과하는데 운영은 「Unknown column」으로 깨졌다.
 *     tests/schema-lock.test.ts 가 main 의 sql 파일 문장이 바뀌지 않았는지 git 으로도 미리 본다.
 *   - 실행하는 곳: 서버가 켜질 때(src/instrumentation.ts), 가져오기 작업이 시작할 때, npm run db:migrate.
 *     화면 요청을 처리하는 도중에는 표를 만들거나 바꾸지 않는다.
 *   - 실패하면 오류를 그대로 올린다. 서버는 켜지지 않고(배포가 멈추고 운영은 기존 버전 그대로), 가져오기 작업은 실패로 끝난다.
 *   - 파일이 끝까지 돈 뒤에만 기록이 남으므로, 도중에 끊기면 다음에 처음부터 다시 돈다. 문장은 다시 돌아도 되게 쓴다(칸이 이미 있는지 먼저 본다. tests/schema-rerun.test.ts).
 * 000_app_migration.sql 은 기록 표 자체라 늘 먼저 돌린다(CREATE TABLE IF NOT EXISTS).
 *
 * 「먼저 넓히고 나중에 좁힌다」: 새 버전은 직원 접속을 넘기기 전(시험 접속 때) 운영 DB에 이 파일들을 먼저 실행한다.
 * 그동안 직원은 아직 지금 버전을 쓰고, 문제가 나서 「이전 버전으로 되돌리기」를 해도 표는 되돌아가지 않는다.
 * 그래서 한 배포에서는 표·칸을 더하거나 넓히기만 한다(지금 버전과 이전 버전이 둘 다 돌 수 있게).
 * 칸·표를 지우거나 이름을 바꾸거나 좁히는 일(DROP·RENAME·MODIFY·CHANGE·TRUNCATE)은 그 칸을 더는 쓰지 않는 코드가
 * 먼저 배포된 뒤, 다음 배포의 새 파일에서 한다. 그런 파일에는 「-- 좁히기: 이유(어느 배포부터 안 쓰는지)」 줄을 둔다.
 * 표시가 없으면 tests/schema-narrow.test.ts 가 실패한다. 되돌리기 전에 볼 것은 docs/operations.md 「이전 버전으로 되돌리기」.
 */
export const sqlDir = () => process.env.SQL_DIR || path.join(process.cwd(), "sql");
const LEDGER_FILE = "000_app_migration.sql";

/**
 * 자료 고치기 한 번(sql 로 쓰기 어려운 것). sql 파일 다음에 차례로 한 번씩만 돌고, app_migration 에 이름(data/…)으로 적는다.
 * 이미 돈 것은 고치지 말고 새 이름으로 더한다. sha 칸은 이름의 지문(sql 파일 지문 검사와는 상관없다).
 */
export const DATA_STEPS: { name: string; run: (c: Queryable, log: (m: string) => void) => Promise<void> }[] = [
  {
    // 2026-12-17 사용자 결정: 이미 적힌 변경 기록의 계좌번호도 끝 4자리만 남긴다
    name: "data/2026-12-17-audit-mask-accounts",
    run: async (c, log) => log(`변경 기록 계좌 가림: ${await maskStoredAccounts(c)}건`),
  },
  {
    // 같은 결정: 업체 검색어로 적은 계좌번호가 열람 기록에 통째로 남던 것
    name: "data/2026-12-28-audit-mask-view-notes",
    run: async (c, log) => log(`열람 기록 검색어의 계좌 가림: ${await maskStoredViewNotes(c)}건`),
  },
];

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

/** sql 파일 내용 지문: 주석 줄을 빼고 빈칸을 하나로 모은 문장들의 sha256. 설명(주석)만 고친 것은 바뀐 것으로 보지 않는다 */
export function sqlFingerprint(statements: string[]): string {
  const body = statements
    .map((s) => s.replace(/^\s*--.*$/gm, "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(";\n");
  return crypto.createHash("sha256").update(body).digest("hex");
}

/**
 * sql/ 의 표 정의 한 개를 다른 DB 이름을 붙여 돌려준다. 가져오기(scripts/syncMerge.ts)가 기록 표를 대상 DB에 만들 때 쓴다.
 * 정의를 코드에 다시 적지 않기 위함.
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

/** 쉼표로 나눈다. 괄호 안(DECIMAL(10,2) 등)과 따옴표 안(COMMENT 'a, b')의 쉼표는 나누지 않는다 */
function splitTop(s: string): string[] {
  const out = [""];
  let depth = 0, quoted = false;
  for (const ch of s) {
    if (ch === "'") quoted = !quoted;
    else if (!quoted && ch === "(") depth++;
    else if (!quoted && ch === ")") depth--;
    if (ch === "," && !quoted && !depth) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((x) => x.trim());
}
/** 칸 더하기만 하는 문장(ALTER TABLE x ADD COLUMN a …, ADD COLUMN b …)이면 표와, 칸마다 이름과 그 칸을 더하는 토막. 다른 일이 섞였으면 null */
export function addedColumns(stmt: string): { table: string; cols: { name: string; add: string }[] } | null {
  const m = /^ALTER TABLE\s+`?(\w+)`?\s+([\s\S]+)$/i.exec(stmt.replace(/^\s*--.*$/gm, "").trim());
  if (!m) return null;
  const cols = splitTop(m[2]).map((add) => ({ name: /^ADD\s+COLUMN\s+`?(\w+)`?\s/i.exec(add)?.[1] ?? "", add }));
  return cols.every((c) => c.name) ? { table: m[1], cols } : null;
}
type Added = { name: string; add: string; /** 색인이면 그 칸들과 중복 막기 여부 */ index?: { cols: string[]; unique: boolean } };
/** 칸·색인 더하기만 하는 문장이면 표와, 더하는 것마다 이름과 토막. 색인 모양(칸 앞부분만·내림차순·글자 색인 등)을 견줄 수 없거나 다른 일이 섞였으면 null */
export function addedParts(stmt: string): { table: string; parts: Added[] } | null {
  const m = /^ALTER TABLE\s+`?(\w+)`?\s+([\s\S]+)$/i.exec(stmt.replace(/^\s*--.*$/gm, "").trim());
  if (!m) return null;
  const parts: Added[] = [];
  for (const add of splitTop(m[2])) {
    const ix = /^ADD\s+(UNIQUE\s+)?(?:KEY|INDEX)\s+`?(\w+)`?\s*\(((?:\s*`?\w+`?\s*,)*\s*`?\w+`?\s*)\)$/i.exec(add) ?? /^ADD\s+(UNIQUE)\s+`?(?!KEY\b|INDEX\b)(\w+)`?\s*\(((?:\s*`?\w+`?\s*,)*\s*`?\w+`?\s*)\)$/i.exec(add);
    const col = /^ADD\s+COLUMN\s+`?(\w+)`?\s/i.exec(add);
    if (ix) parts.push({ name: ix[2], add, index: { unique: !!ix[1], cols: ix[3].split(",").map((c) => c.replace(/[`\s]/g, "").toLowerCase()) } });
    else if (col) parts.push({ name: col[1], add });
    else return null;
  }
  return { table: m[1], parts };
}
/**
 * 표 바꾸기는 문장마다 바로 굳고(되돌릴 수 없음) 실행 기록은 그 뒤에 적는다. 그래서 칸·색인은 있는데 기록이 없는 DB 가 생긴다
 * (그 사이에 서버가 끊김, 같은 칸을 더하던 파일이 다른 이름·다른 묶음으로 이미 돎). 그대로 다시 돌리면 「이미 있는 칸」(1060)·「이미 있는 색인」(1061)으로 매번 멈춘다.
 * MySQL 은 하나라도 있으면 문장 전체를 물리므로, 더하기만 하는 문장이면 지금 없는 것만 골라 더한다.
 * 색인은 이름만 같고 칸·차례·중복 막기가 다르면 다른 색인이므로 그대로 멈춘다.
 * 돌려주는 값: 이렇게 끝냈으면 true, 이 까닭의 오류가 아니면 false(그대로 멈춘다).
 */
async function addMissing(run: (sql: string, params?: unknown[]) => Promise<unknown>, stmt: string, e: unknown): Promise<boolean> {
  if (![1060, 1061].includes((e as { errno?: number })?.errno ?? 0)) return false;
  const add = addedParts(stmt);
  if (!add) return false;
  const ixs = new Map<string, { cols: string[]; unique: boolean }>();
  for (const r of rowsOf(await run("SELECT INDEX_NAME n, COLUMN_NAME c, NON_UNIQUE nu, SUB_PART sp, COLLATION o FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX", [add.table]))) {
    const k = String(r.n).toLowerCase(), was = ixs.get(k) ?? { cols: [], unique: Number(r.nu) === 0 };
    was.cols.push(`${String(r.c).toLowerCase()}${r.sp == null ? "" : `(${r.sp})`}${r.o === "D" ? " desc" : ""}`);
    ixs.set(k, was);
  }
  const same = (p: Added) => {
    const was = ixs.get(p.name.toLowerCase());
    return !was || (was.unique === p.index!.unique && was.cols.join() === p.index!.cols.join());
  };
  if (add.parts.some((p) => p.index && !same(p))) return false;
  const have = new Set(rowsOf(await run("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [add.table])).map((r) => String(r.c).toLowerCase()));
  const missing = add.parts.filter((p) => !(p.index ? ixs : have).has(p.name.toLowerCase()));
  if (missing.length) await run(`ALTER TABLE \`${add.table}\` ${missing.map((c) => c.add).join(", ")}`);
  return true;
}

/**
 * 옛 표에서 넓혀 쓰는 칸. 예전 인트라넷 표는 원래 폭이라, 옛 표를 다시 들인 뒤에는 다시 맞춘다.
 *   fitOldTables 가 부른다.
 *   QUOTATION_PAYMENT.quo_num: 한 요청서에 묶은 줄 번호를 쉼표로 잇는 칸. 원래 45자라 새 번호(7자리)는 5줄까지만 들어갔다.
 *   fone_project.po_number: PO 번호 여러 개를 쉼표로 잇는 칸(po.poJoin). 원래 45자는 번호 하나의 폭이다.
 * sql/017_widen_quo_num.sql·sql/116_widen_po_number.sql 도 같은 일을 한다(기록상 처음 한 번). 폭 값은 여기 한 곳(WIDENED)과 그 파일이 같아야 한다(시험이 대조).
 */
export const QUO_NUM_LEN = 255;
export const WIDENED = [
  { table: "QUOTATION_PAYMENT", col: "quo_num", len: QUO_NUM_LEN, file: "017_widen_quo_num.sql" },
  { table: "fone_project", col: "po_number", len: PO_NUMBER_LEN, file: "116_widen_po_number.sql" },
] as const;
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
/**
 * 칸 하나를 넓힌다. 넓혔으면 전의 폭, 이미 넓거나 표가 없으면 0. run 은 한 연결이어야 한다.
 * 글자 칸을 45자에서 255자로 넓히면 DB 가 표를 통째로 다시 쓰면서 다른 칸까지 검사한다. 예전 인트라넷 표에는 빈 날짜(0000-00-00)가 있고
 * 그것을 비우는 일(zeroDatesToNull)은 전환·첫 설치 모두 이보다 뒤라, 엄격 검사 그대로면 여기서 멈춘다(2026-12-31 확인 검토). 다시 쓰는 동안만 빈 날짜 검사를 끈다
 */
async function widenColumn(run: Run, { table, col, len }: (typeof WIDENED)[number]): Promise<number> {
  const now = Number(rowsOf(await run("SELECT CHARACTER_MAXIMUM_LENGTH n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?", [table, col]))[0]?.n ?? 0);
  if (!now || now >= len) return 0;
  const mode = String(rowsOf(await run("SELECT @@SESSION.sql_mode mode"))[0]?.mode ?? "");
  await run("SET SESSION sql_mode = ?", [mode.split(",").filter((m) => !["NO_ZERO_DATE", "NO_ZERO_IN_DATE", "TRADITIONAL"].includes(m)).join(",")]);
  try {
    await run(`ALTER TABLE ${table} MODIFY ${col} VARCHAR(${len}) DEFAULT NULL`);
  } finally {
    await run("SET SESSION sql_mode = ?", [mode]);
  }
  return now;
}

/**
 * 이름 바꾸기·옮기기처럼 「없으면 더함」으로는 이어지지 않는 파일: 도중에 끊긴 모습이면 처음 모습으로 돌려놓고 파일을 처음부터 다시 돌린다.
 * 이미 합쳐진 sql 파일은 고칠 수 없어 여기에 둔다. 기록(app_migration)이 없는 파일에만 부르므로 끝난 DB 에는 닿지 않는다.
 */
export const BEFORE_FILE: Record<string, (run: Run) => Promise<unknown>> = {
  // 옛 표를 …_old 로 옮긴 뒤 끊기면, 다시 돌 때 옛 표가 없는 것으로 보고 떠 둔 업체 계좌를 옮기지 않았다
  "020_partner_account_keep.sql": async (run) => {
    if (!rowsOf(await run("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_partner_account_keep_old'")).length) return;
    await run("DROP TABLE IF EXISTS app_partner_account_keep");
    await run("RENAME TABLE app_partner_account_keep_old TO app_partner_account_keep");
  },
  // 옛 표의 칸을 넓히는 파일(017·116): 빈 날짜가 든 표에서도 되게 먼저 넓힌다(widenColumn). 파일은 이미 넓은 칸을 보고 지나간다
  ...Object.fromEntries(WIDENED.map((w) => [w.file, (run: Run) => widenColumn(run, w)])),
};

type Queryable = Pool | PoolConnection | Connection;
const rowsOf = (out: unknown) => ((out as [unknown[]])?.[0] ?? []) as Record<string, unknown>[];
const q = (c: Queryable, sql: string, params?: unknown[]) => (params ? c.query(sql, params) : c.query(sql));

/** 표를 만들고 바꾸는 일의 이름표 잠금. 전환도 옛 표를 갈아 끼우는 동안 이것을 쥔다(scripts/sync-job.ts): 그사이 켜진 서버가 반쯤 들어온 표를 고치지 않게 */
export const MIGRATE_LOCK = "plant8_migrate";
/** 잠금을 기다리는 시간(초)과, 기다리는 동안 전환 상태를 다시 보는 간격(초) */
export const MIGRATE_WAIT_SEC = 120;
const MIGRATE_POLL_SEC = 5;

/** 옛 표가 온전한가. running = 전환이 옛 표를 갈아 끼우는 중, half = 갈아 끼우다 멈춤(다시 예약해 둔 것 포함), whole = 온전함 */
async function oldTablesState(run: (sql: string) => Promise<unknown>): Promise<"whole" | "running" | "half"> {
  let r: Record<string, unknown> | undefined;
  try {
    r = rowsOf(await run("SELECT * FROM app_cutover WHERE id = 1"))[0];
  } catch (e) {
    if ((e as { errno?: number }).errno === 1146) return "whole"; // 처음 켜는 DB 에는 전환 표가 아직 없다
    throw e;
  }
  if (r?.status === "running") return "running";
  return r?.status === "broken" || (r?.status === "requested" && Number(r.from_broken) === 1) ? "half" : "whole";
}

/**
 * 아직 실행하지 않은 sql/ 파일을 차례로 실행하고 기록한다. 돌려주는 값: 이번에 실행한 파일 이름.
 * 여러 곳(서버 여러 대·가져오기 작업)이 동시에 켜져도 한 곳만 실행하도록 이름표 잠금을 쥔다.
 * 전환이 옛 표를 갈아 끼우는 중이면 아무것도 하지 않고, 이 버전이 더할 표가 있으면 오류로 멈춘다(표 없이 새 버전이 뜨지 않게).
 * 상태는 잠금을 쥔 뒤에 본다: 물어본 뒤 잠그면 그사이 전환이 시작될 수 있다.
 * 갈아 끼우다 멈춘 DB 에는 sql/ 만 실행하고 옛 표 맞추기는 하지 않는다: 반쯤 들어온 옛 표를 보고 딸린 기록을 지우지 않게. 다시 한 전환이 맞춘다.
 * opt.job: 도는 전환이 있을 수 없는 곳에서 부른다(한 번에 하나만 도는 가져오기 작업, 되살린 DB). 「진행 중」이 남아 있으면 끊긴 전환(half)이다.
 */
export async function applySchema(db: Queryable, log: (m: string) => void = () => {}, dir = sqlDir(), opt: { job?: boolean } = {}): Promise<string[]> {
  // 잠금은 연결에 붙으므로 처음부터 끝까지 한 연결로 한다
  const conn = "getConnection" in db ? await db.getConnection() : db;
  const run = (sql: string, params?: unknown[]) => q(conn, sql, params);
  try {
    /** 전환 중이라 건너뛰는가 */
    const skipping = async () => {
      if (opt.job || (await oldTablesState(run)) !== "running") return false;
      if ((await pendingSchema(conn, dir)).length) throw new Error("전환이 진행 중이라 표를 바꿀 수 없습니다. 전환이 끝난 뒤 다시 배포하세요");
      log("전환 중이라 표 맞추기를 건너뜁니다");
      return true;
    };
    const until = Date.now() + MIGRATE_WAIT_SEC * 1000;
    while (Number(rowsOf(await run("SELECT GET_LOCK(?, ?) ok", [MIGRATE_LOCK, MIGRATE_POLL_SEC]))[0]?.ok) !== 1) {
      if (await skipping()) return [];
      if (Date.now() >= until) throw new Error("표 만들기(마이그레이션) 잠금을 2분 안에 얻지 못했습니다. 다른 곳에서 실행 중입니다");
    }
    try {
      if (await skipping()) return [];
      const files = schemaFiles(dir);
      const ledger = files.find((f) => f.file === LEDGER_FILE);
      if (!ledger) throw new Error(`sql/${LEDGER_FILE} 이 없습니다`);
      for (const s of ledger.statements) await run(s);
      const hasSha = async () =>
        rowsOf(await run("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_migration' AND COLUMN_NAME = 'sha'")).length > 0;
      const shaOf = new Map(files.map((f) => [f.file, sqlFingerprint(f.statements)]));
      // 이미 돈 파일이 바뀌었으면 아무것도 돌리지 않고 멈춘다(지문이 아직 없는 것은 아래에서 지금 지문으로 채운다)
      const done = new Map<string, string | null>();
      for (const r of rowsOf(await run((await hasSha()) ? "SELECT file, sha FROM app_migration" : "SELECT file, NULL sha FROM app_migration")))
        done.set(String(r.file), r.sha == null ? null : String(r.sha));
      const changed = [...done].filter(([file, sha]) => sha && shaOf.has(file) && shaOf.get(file) !== sha).map(([file]) => file);
      if (changed.length)
        throw new Error(`이미 실행한 sql 파일의 문장이 바뀌었습니다: ${changed.join(", ")}. 운영에는 반영되지 않으므로 되돌리고, 바꿀 내용은 새 파일로 더하세요`);
      const ran: string[] = [];
      for (const f of files) {
        if (f.file === LEDGER_FILE || done.has(f.file)) continue;
        await BEFORE_FILE[f.file]?.(run);
        for (const stmt of f.statements) {
          try {
            await run(stmt);
          } catch (e) {
            if (!(await addMissing(run, stmt, e))) throw e;
            log(`이미 있는 칸·색인은 두고 없는 것만 더함: ${f.file}`);
          }
        }
        await run("INSERT INTO app_migration (file, applied_at) VALUES (?, ?)", [f.file, nowKst()]);
        ran.push(f.file);
        log(`적용: ${f.file}`);
      }
      for (const step of DATA_STEPS) {
        if (done.has(step.name)) continue;
        await step.run(conn, log);
        await run("INSERT INTO app_migration (file, applied_at, sha) VALUES (?, ?, ?)", [step.name, nowKst(), crypto.createHash("sha256").update(step.name).digest("hex")]);
        ran.push(step.name);
      }
      if (await hasSha())
        for (const [file, sha] of shaOf) if (file !== LEDGER_FILE) await run("UPDATE app_migration SET sha = ? WHERE file = ? AND sha IS NULL", [sha, file]);
      // 옛 표는 덤프를 다시 들이면(전환) 원래 모양으로 돌아오고 app_migration 기록은 남아 파일이 다시 돌지 않는다.
      // 그래서 옛 표에 더한 것(넓힌 칸·색인)은 기록과 상관없이 매번 맞춘다(이미 맞으면 아무것도 안 함)
      if ((await oldTablesState(run)) === "whole") {
        await fitOldTables(conn, log);
        await afterTables(conn, log);
      } else log("전환이 중간에 멈춘 DB라 옛 표 맞추기는 건너뜁니다(다시 하는 전환이 맞춥니다)");
      return ran;
    } finally {
      await run("SELECT RELEASE_LOCK(?)", [MIGRATE_LOCK]);
    }
  } finally {
    if (conn !== db) (conn as PoolConnection).release();
  }
}

/** 옛 표가 온전한가(전환이 갈아 끼우는 중이거나 갈아 끼우다 멈춘 DB 가 아닌가). 옛 표를 읽어 새 표를 채우는 일은 온전할 때만 한다(scripts/migrate.ts) */
export const oldTablesWhole = async (db: Queryable) => (await oldTablesState((sql) => q(db, sql))) === "whole";

/** 아직 실행하지 않은 sql/ 파일. 표 기록이 없으면 모든 파일 */
export async function pendingSchema(db: Queryable, dir = sqlDir()): Promise<string[]> {
  const run = (sql: string) => q(db, sql);
  const has = rowsOf(await run("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_migration'"));
  const done = has.length ? new Set(rowsOf(await run("SELECT file FROM app_migration")).map((r) => String(r.file))) : new Set<string>();
  return schemaFiles(dir).map((f) => f.file).filter((f) => f !== LEDGER_FILE && !done.has(f));
}

/**
 * 옛 표(예전 인트라넷 모양)에 새 인트라넷이 더한 것 한 곳: 넓힌 칸과 색인.
 * 덤프로 옛 표를 다시 들이면(전환) 모두 사라지므로 applySchema 끝과 전환의 덤프 들인 직후(sync-job fullReplace)에 부른다.
 * 칸 값은 바꾸지 않아 옛 DB와 견주는 지문(deploy/fingerprint.sql, 자료만 본다)에는 영향이 없다.
 */
export async function fitOldTables(db: Queryable, log: (m: string) => void = () => {}) {
  await widenOldColumns(db, log);
  await ensureOldIndexes(db, log);
}

/**
 * 옛 표의 프로젝트 번호 칸 색인.
 * 예전 표는 번호(num)에만 색인이 있어, 프로젝트 한 건의 줄·페이먼트·법카를 찾거나 목록에서 프로젝트별로 묶을 때마다 표 전체를 훑었다.
 * 색인은 칸과 자료를 바꾸지 않으므로 병행 기간(15분 가져오기)에도 건다. 이미 있으면 아무것도 안 한다.
 * 이름이 같으면 있는 것으로 본다(칸이 바뀌면 이름도 바꾼다). tests/old-indexes.test.ts 가 덤프를 다시 들인 모양에서 다시 걸리는지와 조회가 색인을 쓰는지 본다.
 */
export const OLD_INDEXES = [
  { table: "QUOTATION_LINE", name: "ix_line_pro", cols: ["pro_num"] },
  { table: "QUOTATION_PAYMENT", name: "ix_pay_pro", cols: ["pro_num"] },
  { table: "CARD_USED", name: "ix_card_event", cols: ["event_num"] },
  // 법인카드 수정·삭제가 그 카드의 줄을 card_num 으로 찾는다. 색인이 없으면 줄 표를 통째로 훑어 잠갔다
  { table: "QUOTATION_LINE", name: "ix_line_card", cols: ["card_num"] },
] as const;
export async function ensureOldIndexes(db: Queryable, log: (m: string) => void = () => {}) {
  for (const ix of OLD_INDEXES) {
    const has = rowsOf(
      await q(db, "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1", [ix.table, ix.name]),
    );
    const table = rowsOf(await q(db, "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [ix.table]));
    if (has.length || !table.length) continue;
    // 온라인으로 건다: 거는 동안에도 읽기·쓰기가 막히지 않는다
    await q(db, `ALTER TABLE \`${ix.table}\` ADD INDEX \`${ix.name}\` (${ix.cols.map((c) => `\`${c}\``).join(", ")}), ALGORITHM=INPLACE, LOCK=NONE`);
    log(`색인 걺: ${ix.table}(${ix.cols.join(", ")})`);
  }
}

/** 넓혀 쓰는 칸(WIDENED)을 모두 맞춘다 */
export async function widenOldColumns(db: Queryable, log: (m: string) => void = () => {}) {
  // 접속 설정을 잠시 바꾸므로 한 연결로 한다
  const conn = "getConnection" in db ? await db.getConnection() : db;
  try {
    for (const w of WIDENED) {
      const was = await widenColumn((sql, params) => q(conn, sql, params), w);
      if (was) log(`칸 넓힘: ${w.table}.${w.col} ${was} → ${w.len}자`);
    }
  } finally {
    if (conn !== db) (conn as PoolConnection).release();
  }
}

/**
 * 표를 맞춘 뒤 매번 하는 일. 이미 맞으면 아무것도 쓰지 않는다.
 *   - 페이먼트에 묶은 견적 줄 표를 옛 칸(quo_num)에 맞춘다(처음 만들 때 채우기, 그 뒤 어긋남 바로잡기)
 *   - 전환이 끝났으면 중복·연결 장치를 건다(겹친 값이 있어 못 건 것은 알리고 다음 회차에 다시 본다)
 */
async function afterTables(conn: Queryable, log: (m: string) => void) {
  const has = async (t: string) =>
    rowsOf(await q(conn, "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [t])).length > 0;
  if (!(await has("QUOTATION_PAYMENT")) || !(await has("QUOTATION_LINE"))) return;
  // 서버 시작 때는 트랜잭션 밖이라 페이먼트마다 묶어 고친다(지우고 다시 넣는 사이에 줄이 빈 페이먼트가 보이지 않게)
  const fixed = await rebuildPaymentLines(conn, undefined, { ownTx: true });
  if (fixed) log(`페이먼트에 묶은 견적 항목 맞춤: ${fixed}건`);
  const done = (await has("app_cutover")) && rowsOf(await q(conn, "SELECT 1 FROM app_cutover WHERE status = 'done'")).length > 0;
  if (!done) return;
  const r = await ensureCutoverConstraints(conn);
  if (r.cleaned.length) log(`가리키는 곳이 없어진 기록 정리: ${r.cleaned.join(", ")}`);
  if (r.added.length) log(`전환 뒤 장치 걸음: ${r.added.join(", ")}`);
  for (const p of r.problems) log(`[확인 필요] ${p}`);
}

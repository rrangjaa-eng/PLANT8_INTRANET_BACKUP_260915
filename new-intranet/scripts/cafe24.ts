/**
 * 구버전 인트라넷(cys801031.cafe24.com) 2025·2026 자료를 넣는다. 자료 파일(import.sql)을 그대로 실행한다.
 *
 * 넣었는지는 app_cafe24_row(sql/019) 기록으로만 판단한다. 기록이 있으면 파일을 읽지도 실행하지도 않는다.
 *   - 넣으면: 파일이 쓴 번호(@base_* + 파일 안 번호)를 그대로 기록하고, 파일 끝 확인표가 모두 '일치'여야 한다.
 *     어긋난 항목은 app_cafe24_check(sql/022)에 적어 두고, 그 뒤 회차마다 결과에 실어 화면에 경고로 보인다(한 번만 알리고 지나가지 않게).
 *   - 기록 없이 이미 들어 있으면(이 기록표가 생기기 전에 넣은 DB): 파일 안 자료와 견주어 번호를 찾아 기록한다.
 *     그 뒤 새 인트라넷에서 고친 줄이 있을 수 있어 확인표는 알리기만 한다.
 *   - 옛 표를 통째로 바꾼 뒤(전환)는 replaced 로 부른다: 기록을 비우고 다시 넣는다.
 *     이때 구버전 페이먼트에 붙은 기록(KEEP_OLD_ON_CUTOVER)은 새 번호로 옮긴다.
 *
 * 파일에 업체 계좌가 들어 있어 저장소와 운영 이미지에 두지 않는다.
 * 원본은 버킷 gs://<PROJECT_ID>-intranet-migrate/cafe24/import.sql.keep 하나다(deploy/upload-cafe24.sh로 올림).
 *   - 가져오기 작업(sync-job): 버킷에서 읽어 applyCafe24에 넘긴다
 *   - 손으로(Cloud Shell·로컬): CAFE24_SQL=<파일 경로> npx tsx --env-file-if-exists=.env.local scripts/cafe24.ts --manual [--replaced]
 *   - 내용 지문(CAFE24_SHA256)은 여기 한 곳에 둔다. 셸 스크립트(upload-cafe24.sh·setup-gcp.sh)는 이 줄을 읽어 쓴다.
 */
import { rebuildPaymentLines } from "../src/lib/repo/paymentLines";
import crypto from "node:crypto";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { KEEP_OLD_ON_CUTOVER } from "../src/lib/paymentTables";
import type { OriginTable } from "../src/lib/origin";
import { connectionOptions } from "../src/lib/db";
import { logError } from "../src/lib/log";
import { nowKst } from "../src/lib/dates";

/** 버킷 안 이름(이 한 곳. 셸 스크립트가 이 줄을 그대로 읽으므로 꼴을 바꾸지 않는다). 버킷 보관 기간은 폴더로 정하고 cafe24/는 지우지 않는다.
 * 끝의 .keep은 예전에 이름 끝으로 지우던 규칙을 피하던 흔적으로 지금은 뜻이 없다. 운영 버킷에 이 이름으로 올라가 있어 그대로 둔다 */
export const CAFE24_OBJECT = "cafe24/import.sql.keep";

/** 버킷에 올린 파일의 내용 지문. 다른 파일이면 아무것도 바꾸기 전에 멈춘다. 셸 스크립트가 이 줄을 그대로 읽으므로 꼴을 바꾸지 않는다 */
export const CAFE24_SHA256 = "047ba549693100333554fccbf6eaa45a1488ac5e386f854d54f463dbc221d7ee";

export function checkCafe24(sql: string) {
  const got = crypto.createHash("sha256").update(sql, "utf8").digest("hex");
  if (got !== CAFE24_SHA256) throw new Error(`cafe24 인트라넷 자료 파일(${CAFE24_OBJECT})의 내용 지문이 다릅니다(${got.slice(0, 12)}…). deploy/upload-cafe24.sh로 다시 올려 주세요`);
}

export type Check = { 항목: string; 기대: string | number; 실제: string | number; 판정: string };

/**
 * 자료 파일의 임시 표와 이 DB의 표. base 는 파일이 넣을 때 쓴 번호 시작값(세션 변수), 없으면 파일 번호 그대로.
 * match: 기록 없이 이미 들어 있을 때 번호 차이(num - k)를 찾는 조건. 가장 많이 맞는 차이를 쓴다
 * same:  그 번호의 줄이 정말 그 자료인지 보는 조건. 만든 시각(app_date)은 화면에서 고치지 않는다
 *         (견적 줄의 프로젝트·작성자는 법인카드 행사 바꾸기·줄 고치기로 바뀔 수 있어 쓰지 않는다)
 */
const UNITS: { tbl: OriginTable; temp: string; k: string; base: string | null; match: string; same: string }[] = [
  { tbl: "fone_project", temp: "c24_project", k: "pro_num", base: null, match: "", same: "" },
  { tbl: "QUOTATION_LINE", temp: "c24_line", k: "k", base: "@base_line", match: "t.pro_num = c.pro_num AND t.app_date <=> c.app_date", same: "t.app_date <=> c.app_date" },
  { tbl: "QUOTATION_PAYMENT", temp: "c24_payment", k: "k", base: "@base_pay", match: "t.pro_num = c.pro_num AND t.app_date <=> c.app_date", same: "t.app_date <=> c.app_date" },
  { tbl: "CARD_USED", temp: "c24_card", k: "k", base: "@base_card", match: "t.app_date <=> c.app_date AND t.used_date <=> c.used_date", same: "t.app_date <=> c.app_date" },
];
const PAY = "QUOTATION_PAYMENT";

function connect() {
  // 접속 설정은 db.ts 한 곳
  return mysql.createConnection(connectionOptions({ multipleStatements: true, supportBigNumbers: true, bigNumberStrings: true }));
}
const num = async (c: mysql.Connection, sql: string, params: unknown[] = []) =>
  Number(((await c.query(sql, params))[0] as { n: unknown }[])[0]?.n ?? 0);

/** 구버전 자료 기록이 있는가 */
export async function cafe24Recorded(c?: mysql.Connection): Promise<boolean> {
  const own = c ?? (await connect());
  try {
    return (await num(own, "SELECT COUNT(*) n FROM app_cafe24_row")) > 0;
  } finally {
    if (!c) await own.end().catch(() => {});
  }
}

/** 파일을 방금 실행한 연결에서(임시 표·세션 변수가 살아 있음) 번호를 기록한다. 넣었으면 파일이 쓴 번호, 이미 있었으면 견주어 찾은 번호 */
export async function recordCafe24(c: mysql.Connection, inserted: boolean) {
  for (const u of UNITS) {
    if (inserted || !u.base) {
      await c.query(
        `INSERT IGNORE INTO app_cafe24_row (tbl, k, num) SELECT ?, c.${u.k}, ${u.base ? `${u.base} + c.${u.k}` : `c.${u.k}`} FROM ${u.temp} c
         WHERE EXISTS (SELECT 1 FROM ${u.tbl} t WHERE t.${u.tbl === "fone_project" ? "pro_num" : "num"} = ${u.base ? `${u.base} + c.${u.k}` : `c.${u.k}`})`,
        [u.tbl],
      );
      continue;
    }
    // 이 기록표가 생기기 전에 넣은 DB: 파일이 그때 쓴 시작값을 자료로 찾는다(가장 많이 맞는 번호 차이)
    const total = await num(c, `SELECT COUNT(*) n FROM ${u.temp}`);
    if (!total) continue;
    const [best] = (await c.query(
      `SELECT t.num - c.k d, COUNT(*) n FROM ${u.tbl} t JOIN ${u.temp} c ON ${u.match} GROUP BY d ORDER BY n DESC LIMIT 1`,
    )) as [{ d: string; n: number }[], unknown];
    const d = Number(best[0]?.d ?? 0);
    if (!best.length || Number(best[0].n) * 2 < total)
      throw new Error(`cafe24 인트라넷 자료 ${u.tbl}: 들어 있는 줄의 번호를 찾지 못했습니다(파일 ${total}줄 중 맞는 줄 ${best[0]?.n ?? 0}). 기록하지 않고 멈춥니다`);
    const wrong = await num(c, `SELECT COUNT(*) n FROM ${u.temp} c JOIN ${u.tbl} t ON t.num = ? + c.k WHERE NOT (${u.same})`, [d]);
    if (wrong) throw new Error(`cafe24 인트라넷 자료 ${u.tbl}: 번호 ${d}+파일번호 자리에 다른 자료가 ${wrong}줄 있습니다. 기록하지 않고 멈춥니다`);
    await c.query(`INSERT IGNORE INTO app_cafe24_row (tbl, k, num) SELECT ?, c.k, t.num FROM ${u.temp} c JOIN ${u.tbl} t ON t.num = ? + c.k`, [u.tbl, d]);
  }
}

/**
 * 옛 표를 통째로 바꿔 구버전 자료가 빠졌을 때: 구버전 페이먼트에 붙은 기록(KEEP_OLD_ON_CUTOVER)을 파일 번호(음수)로 잠시 옮겨 두고 번호 기록을 비운다.
 * 한 트랜잭션이다. 중간에 끊겨 다시 하면, 이미 음수로 옮긴 줄은 그대로 두고 restoreCafe24Keep 이 새 번호로 옮긴다
 */
export async function parkCafe24Keep(c: mysql.Connection) {
  await c.beginTransaction();
  try {
    for (const table of KEEP_OLD_ON_CUTOVER)
      await c.query(`UPDATE ${table} x JOIN app_cafe24_row r ON r.tbl = '${PAY}' AND r.num = x.pay_num SET x.pay_num = -r.k`);
    await c.query("DELETE FROM app_cafe24_row");
    await c.query("DELETE FROM app_cafe24_check");
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  }
}
/** 잠시 옮겨 둔 기록을 새로 기록한 번호로 옮긴다. 기록에 없는 파일 번호의 것은 그 페이먼트가 이제 없으므로 치운다 */
export async function restoreCafe24Keep(c: mysql.Connection) {
  for (const table of KEEP_OLD_ON_CUTOVER) {
    await c.query(`UPDATE ${table} x JOIN app_cafe24_row r ON r.tbl = '${PAY}' AND r.k = -x.pay_num SET x.pay_num = r.num WHERE x.pay_num < 0`);
    await c.query(`DELETE FROM ${table} WHERE pay_num < 0`);
  }
}

/** 구버전 자료를 넣은 결과. mismatch: 넣을 때 확인표에서 어긋난 항목(없으면 null). 다시 넣기 전까지 매번 같은 값을 돌려준다 */
export type Cafe24Result = { state: "none" } | { state: "ok"; mismatch: string | null };

const mismatchText = (rows: { item: string; expected: string | null; actual: string | null }[]) =>
  rows.length ? `cafe24 인트라넷 자료 확인 불일치: ${rows.map((x) => `${x.item} 기대 ${x.expected ?? ""} 실제 ${x.actual ?? ""}`).join(" / ")}` : null;

/** 넣을 때 확인표에서 어긋난 항목을 적는다(전에 적은 것은 지운다). 넣은 트랜잭션 안에서 부른다 */
export async function saveCafe24Check(c: mysql.Connection, bad: Check[]) {
  await c.query("DELETE FROM app_cafe24_check");
  for (const x of bad)
    await c.query("INSERT INTO app_cafe24_check (item, expected, actual, noted_at) VALUES (?, ?, ?, ?)", [
      String(x.항목).slice(0, 100), String(x.기대).slice(0, 100), String(x.실제).slice(0, 100), nowKst(),
    ]);
}

/** 적어 둔 확인 불일치 (없으면 null) */
export async function cafe24Mismatch(c: mysql.Connection): Promise<string | null> {
  const [rows] = await c.query("SELECT item, expected, actual FROM app_cafe24_check ORDER BY item");
  return mismatchText(rows as { item: string; expected: string | null; actual: string | null }[]);
}

/**
 * 구버전 자료를 넣고 기록한다. 기록이 이미 있으면(replaced 가 아니면) 파일은 열지 않고, 넣을 때 적어 둔 확인 불일치만 돌려준다.
 * load 는 파일이 필요할 때만 부른다. null 이면(파일을 못 찾음) "none".
 * 확인표가 어긋나도 넣은 자료와 번호 기록은 남긴다(되돌리면 다음 회차가 또 넣는다). 어긋남은 mismatch 로 돌려주고 app_cafe24_check 에 남긴다.
 */
export async function applyCafe24(
  load: () => Promise<string | null>,
  log: (m: string) => void = console.log,
  opts: { replaced?: boolean } = {},
): Promise<Cafe24Result> {
  const c = await connect();
  try {
    if (!opts.replaced && (await cafe24Recorded(c))) {
      const mismatch = await cafe24Mismatch(c);
      log(`cafe24 인트라넷 자료: 이미 넣고 번호를 기록해 두어 건너뜁니다${mismatch ? ` (넣을 때 ${mismatch})` : ""}`);
      return { state: "ok", mismatch };
    }
    const sql = await load();
    if (sql === null) {
      log(`cafe24 인트라넷 자료 파일(${CAFE24_OBJECT})이 없어 건너뜁니다`);
      return { state: "none" };
    }
    checkCafe24(sql);
    if (opts.replaced) await parkCafe24Keep(c);
    // 중간에 실패하면 연결이 끊기면서 트랜잭션이 되돌려진다(파일 안에서 START TRANSACTION ~ COMMIT)
    const [res] = await c.query(sql);
    const sets = (res as unknown[]).filter((r) => Array.isArray(r)) as Record<string, unknown>[][];
    const result = String(sets.at(-2)?.[0]?.["결과"] ?? "");
    const checks = (sets.at(-1) ?? []) as unknown as Check[];
    const bad = checks.filter((x) => x.판정 !== "일치");
    log(`cafe24 인트라넷 자료: ${result || "(결과 없음)"} (확인 ${checks.length}항목 중 다름 ${bad.length})`);
    // 파일이 깨졌거나 다른 파일이면 결과·확인표가 비어 나온다. 그때 「통과」로 치지 않는다
    if (!result || !checks.length) throw new Error("cafe24 인트라넷 자료 파일의 결과·확인표를 읽지 못했습니다. 파일이 맞는지 확인해 주세요");
    if (result.startsWith("멈춤")) throw new Error(`cafe24 인트라넷 자료 ${result}`);
    const inserted = result.startsWith("넣었습니다");
    await c.beginTransaction();
    await recordCafe24(c, inserted);
    await restoreCafe24Keep(c);
    // 방금 넣은 자료는 확인표와 같아야 한다: 어긋남을 적어 두고 다음 회차부터도 알린다.
    // 이미 있던 자료는 그 뒤 화면에서 고쳤을 수 있어 알리기만 하고 적지 않는다
    if (inserted) await saveCafe24Check(c, bad);
    // 방금 넣은 구버전 페이먼트의 묶은 견적 줄 표 (paymentLines.ts)
    const relinked = await rebuildPaymentLines(c);
    await c.commit();
    if (relinked) log(`cafe24 인트라넷 자료: 페이먼트에 묶은 견적 항목 ${relinked}건 맞춤`);
    log(`cafe24 인트라넷 자료 번호 기록: ${(await num(c, "SELECT COUNT(*) n FROM app_cafe24_row")).toLocaleString("en-US")}줄`);
    if (bad.length && !inserted) log(`cafe24 인트라넷 자료(이미 들어 있던 것) 확인표와 다른 항목: ${bad.map((x) => `${x.항목} 기대 ${x.기대} 실제 ${x.실제}`).join(" / ")}`);
    const mismatch = inserted ? await cafe24Mismatch(c) : null;
    if (mismatch) log(mismatch);
    return { state: "ok", mismatch };
  } finally {
    await c.end().catch(() => {});
  }
}

/** 손으로 실행할 때만. 이름이 아니라 --manual 로 가른다(sync-job.cjs 번들 안에서도 이 파일이 실린다) */
const argv = process.argv.slice(2);
if (argv.includes("--manual")) {
  const file = process.env.CAFE24_SQL;
  if (!file || !fs.existsSync(file)) {
    logError("cafe24", `자료 파일 경로를 CAFE24_SQL로 주세요(버킷 ${CAFE24_OBJECT}에서 받은 파일). 지금 값: ${file ?? "없음"}`);
    process.exit(1);
  }
  applyCafe24(async () => fs.readFileSync(file, "utf8"), console.log, { replaced: argv.includes("--replaced") }).then((r) => {
    if (r.state === "ok" && r.mismatch) process.exit(1);
  }).catch((e) => {
    logError("cafe24", "실패", e);
    process.exit(1);
  });
}

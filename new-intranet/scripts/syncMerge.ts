/**
 * 예전 인트라넷(AWS)에서 "바뀐 것만" 새 DB에 반영한다. 표를 통째로 바꾸지 않는다.
 *
 *   base  = 지난번에 반영한 AWS 덤프 (DB 이름 <DB>_aws)
 *   stage = 이번에 받은 AWS 덤프     (DB 이름 <DB>_aws_new)
 *   live  = 새 인트라넷이 쓰는 DB
 *
 * base와 stage를 기본 키로 견주어 AWS에서 추가·수정·삭제된 줄을 찾고 live에 옮긴다.
 *   추가: live에 없으면 넣는다. 같은 번호가 이미 있고 내용이 다르면 AWS 것으로 바꾸고 기록한다
 *         (새 인트라넷·구버전 자료는 번호 1,000,000부터 써서 평소에는 겹치지 않는다).
 *   수정: 칸 단위. AWS에서 바뀐 칸만, live가 base와 같을 때(새 인트라넷에서 손대지 않았을 때) 바꾼다.
 *         같은 칸을 양쪽에서 다르게 고쳤으면 live 값을 두고 기록한다.
 *         금액 칸·결재 칸은 한 묶음(UNITS)으로 본다: 묶음 안의 한 칸이라도 새 인트라넷에서 고쳤으면 묶음 전체를 두고 기록한다
 *         (단가는 새 쪽, 수량은 옛 쪽 값이 섞여 계산이 안 맞는 줄이 생기지 않게).
 *   삭제: live 줄이 base와 같으면 지운다. 새 인트라넷에서 고친 줄이면 두고 기록한다.
 *         회계 원장 대조표를 적어 둔 프로젝트는 지우지 않고 기록한다. 지운 건에 딸린 새 기록은 함께 치운다(tidyAfterMerge).
 * live에만 있는 줄(새 인트라넷에서 입력, 구버전 cafe24 자료)은 건드리지 않는다.
 * live의 app_ 표(app_sync_log·app_project_gone·app_cafe24_row)는 만들지 않는다: 가져오기 작업이 시작할 때 sql/ 마이그레이션으로 이미 만들어 둔다.
 * 한 트랜잭션으로 반영하고, 끝난 뒤 stage를 base로 한꺼번에(RENAME TABLE 한 문장) 올린다. 중간에 끊기면 기준은 옛 것 그대로라 다음 회차가 같은 반영을 다시 한다.
 */
import { rebuildPaymentLines } from "../src/lib/repo/paymentLines";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { ANY_CODE_SQL, fiveCode, planImportedCodes, withoutAnyCode, type ImportedRow } from "../src/lib/projectCode";
import { amountMatchSql, NATIVE_ID_START } from "../src/lib/paymentTables";
import { awsSql, cafe24Sql, nativeSql } from "../src/lib/origin";
import { nowKst, toIso, yearOfDateSql } from "../src/lib/dates";
import { invoiceEmptySql, invoiceTotalEmptySql } from "../src/lib/invoices";
import { CUTOVER_CONSTRAINTS } from "../src/lib/constraints";
import { carryReleasedSql } from "../src/lib/carryRules";
import { RESERVE_CLIENT_REFS, RESERVE_PROJECT_REFS } from "../src/lib/reserveRules";
import { CEO_OWN_REQUEST, OLD_INTRANET_ACTION, parseQuoNums, paymentDueKeptSql, payStatusKind, projectChildBlockSql, quoNumHasSql, REQUEST_AGAIN } from "../src/lib/rules";
import { yes } from "../src/lib/flags";
import { cardEventOf } from "../src/lib/cardKinds";
import { teamNameSql } from "../src/lib/roleSql";
import { diffRows, valuesOf } from "../src/lib/audit";
import { LINE_BODY } from "../src/lib/repo/lines";
import { PAYMENT_BODY } from "../src/lib/repo/payments";
import { ENTITY_TABLES, isHiddenCol, isLegacyTable, isLocalOnlyCol, OLD_ENTITIES } from "../src/lib/legacyTables";

/** 새 인트라넷·구버전 자료가 쓰는 번호의 시작. AWS가 매기는 번호와 겹치지 않게 한다. (값은 paymentTables.ts 한 곳) */
export { NATIVE_ID_START };

/**
 * 함께 움직여야 하는 칸 묶음. 묶음의 한 칸이라도 새 인트라넷에서 고쳤으면, 예전 인트라넷에서 고친 그 묶음은 통째로 받지 않는다.
 */
type Unit = { name: string; cols: string[] };
const UNITS: Record<string, Unit[]> = {
  QUOTATION_LINE: [{ name: "금액 칸", cols: ["quo_price", "quo_soo", "quo_day", "quo_expect", "quo_execute", "quo_benefit"] }],
  QUOTATION_PAYMENT: [{
    name: "금액·계좌·결재 칸",
    cols: [
      "pay_money", "tax", "com_num", "com_name", "pay_account",
      "REQ_MANAGER", "REQ_MANAGER_ID", "REQ_MANAGER_NAME", "REQ_KUKJANG", "REQ_KUKJANG_ID", "REQ_BONBU", "REQ_ADMIN", "REQ_CEO",
      "PAY_STATUS", "pay_success", "REQ_CEO_DATE", "REQ_ADMIN_DATE",
    ],
  }],
  fone_project: [
    // 계산서 줄(금액·발행일)과 합계는 함께 움직인다. 따로 받으면 합계만 넘어오고 줄은 비는 프로젝트가 생긴다(운영에서 실제로 생겼다)
    { name: "계산서 칸", cols: ["invoice_money", "invoice_date", "invoice_price"] },
    // 승인 네 단계(담당·팀장·관리팀·대표)는 순서가 있다. 칸마다 따로 받으면 한쪽의 「팀장 승인 풀림」과 다른 쪽의 「관리팀 승인」이 섞여
    // 「팀장 미승인·관리팀 승인」 같은 있을 수 없는 상태가 생긴다
    { name: "승인 칸", cols: ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"] },
    // 행사일 글자(project_date "시작-종료")와 시작일(project_edate)은 저장 때 함께 만든다(repo/projects.projectDates). 칸마다 따로 받으면
    // 화면(글자)은 2026년 행사인데 검색·이월·번호의 해(시작일)는 2027년으로 갈라질 수 있다
    { name: "행사일 칸", cols: ["project_date", "project_edate"] },
  ],
};
/**
 * 표를 넘어 함께 움직여야 하는 것: 페이먼트의 결재와 그 페이먼트가 가리키는 견적 줄의 상태(pay_status).
 * 두 화면 모두 결재를 바꿀 때 줄 상태도 함께 바꾼다. 한쪽 표만 새 인트라넷 값을 두면 「페이먼트는 승인 전인데 줄은 팀장승인」처럼 어긋나므로
 * 페이먼트 한 장과 그 줄들을 한 덩어리로 본다: 덩어리 안 어느 하나라도 새 인트라넷 값을 두면(양쪽 수정, 또는 예전 인트라넷에서 지웠지만
 * 새 인트라넷에서 고쳐 남긴 페이먼트) 그 덩어리의 결재·줄 상태는 하나도 받지 않는다(검토 뒤 덩어리로 넓힘).
 * 줄 표를 먼저 반영한다(PAIRED_ORDER).
 */
const LINE_STATUS_COL = "pay_status";
const PAIRED_ORDER = ["QUOTATION_LINE", "QUOTATION_PAYMENT"];
/**
 * "비어 있음"을 여러 모양으로 적는 칸. 예전 인트라넷은 빈 계산서를 NULL·[""]·["",""] 로 적는다(새 인트라넷은 NULL, 12-17 전에는 []).
 * 모양만 다른 빈 값은 "새 인트라넷에서 고친 것"으로 보지 않는다(그렇게 보면 예전 인트라넷에서 넣은 계산서를 받지 못한다).
 */
const EMPTYISH: Record<string, Record<string, (x: string) => string>> = {
  fone_project: {
    // 빈 계산서의 모양 규칙은 화면·원장과 같은 한 곳(src/lib/invoices.ts)
    invoice_money: invoiceEmptySql,
    invoice_date: invoiceEmptySql,
    invoice_price: invoiceTotalEmptySql,
  },
};
/**
 * 견줄 때 보지 않는 칸. 마지막 로그인 시각은 로그인만 해도 바뀌므로, 이것이 다르다고 "새 인트라넷에서 고친 줄"로 보면
 * 예전 인트라넷에서 지운 퇴사자가 지워지지 않는다. 값은 언제나 새 인트라넷 것을 둔다.
 */
// 칸 목록은 src/lib/legacyTables.ts LOCAL_ONLY_COLS 한 곳(전환 뒤 감시도 같은 것을 쓴다)

export type MergeNames = { live: string; base: string; stage: string };
export type TableResult = { table: string; inserted: number; updated: number; deleted: number; conflicts: number };
export type MergeResult = {
  tables: TableResult[];
  /** 반영 트랜잭션이 새 DB를 잠그고 있던 시간(초). 가져오기 기록에 남겨 길어지는지 본다 */
  lockedSec: number;
  inserted: number;
  updated: number;
  deleted: number;
  conflicts: number;
  /** 비밀번호가 AWS에서 바뀌었거나 새로 생긴 직원 (해시를 다시 만들 대상) */
  passwordChanged: string[];
  /** AWS 줄 가운데 live와 내용이 다른 줄 수(새 인트라넷에서 고쳤거나 충돌로 남긴 줄). 0이면 AWS 자료가 그대로 보인다 */
  differing: number;
  /** AWS 줄 가운데 live에 없는 줄 수(새 인트라넷에서 지운 줄) */
  missing: number;
  /** 양쪽에 따로 입력한 것으로 보이는 건 */
  duplicates: number;
  /** 지워진 건에 딸려 있어 함께 치운 새 기록 수 */
  tidied: number;
  /** 번호가 겹치거나 없어 전환 때 새 번호를 받을 프로젝트 가운데 이번에 처음 적은 건 */
  codeDup: number;
};

const q = (s: string) => "`" + s.replace(/`/g, "``") + "`";
const t = (db: string, table: string) => `${q(db)}.${q(table)}`;
/** 글자 대소문자·끝 공백까지 구분해 견준다(기본 정렬 규칙은 'a'와 'A'를 같다고 본다) */
const same = (a: string, b: string) => `(BINARY ${a} <=> BINARY ${b})`;

async function rowsOf<T>(c: PoolConnection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await c.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}
async function affected(c: PoolConnection, sql: string, params: unknown[] = []): Promise<number> {
  const [r] = await c.query(sql, params);
  return (r as { affectedRows?: number }).affectedRows ?? 0;
}
async function count(c: PoolConnection, sql: string): Promise<number> {
  return Number((await rowsOf<{ n: number }>(c, sql))[0]?.n ?? 0);
}

async function tablesOf(c: PoolConnection, db: string): Promise<string[]> {
  const r = await rowsOf<{ n: string }>(
    c,
    "SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [db],
  );
  return r.map((x) => x.n);
}
async function columnsOf(c: PoolConnection, db: string, table: string): Promise<{ name: string; pk: boolean }[]> {
  const r = await rowsOf<{ n: string; k: string }>(
    c,
    "SELECT COLUMN_NAME n, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
    [db, table],
  );
  return r.map((x) => ({ name: x.n, pk: x.k === "PRI" }));
}

export async function dbExists(c: PoolConnection, db: string): Promise<boolean> {
  return (await rowsOf(c, "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [db])).length > 0;
}

/**
 * 새 인트라넷에서 새로 만드는 줄이 1,000,000번부터 번호를 받게 한다(이미 그 위면 그대로).
 * used = 이미 쓴 가장 큰 번호. 전환은 옛 표를 덤프로 바꾸며 다음 번호를 처음으로 되돌리는데 변경 기록(app_audit_log)은 남아 번호로 찾는다.
 * 시험 때 만든 업체의 번호를 전환 뒤 다른 업체가 받으면 그 업체의 기록(계좌 바뀜 등)으로 보이므로, 전환 본체는 기록에 나온 번호를 넘겨 그 위부터 쓴다.
 */
export async function ensureIdBands(c: PoolConnection, live: string, log: (m: string) => void = () => {}, used = 0) {
  await c.query("SET SESSION information_schema_stats_expiry = 0"); // 저장해 둔 옛 값이 아니라 지금의 다음 번호를 읽는다
  const r = await rowsOf<{ n: string; a: number }>(
    c,
    "SELECT TABLE_NAME n, AUTO_INCREMENT a FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND AUTO_INCREMENT IS NOT NULL AND TABLE_NAME NOT LIKE 'app\\_%'",
    [live],
  );
  const start = Math.max(NATIVE_ID_START, used + 1);
  for (const x of r) {
    if (!isLegacyTable(x.n)) continue;
    const cols = await columnsOf(c, live, x.n);
    const pk = cols.filter((k) => k.pk);
    if (pk.length !== 1) continue;
    const max = await count(c, `SELECT COALESCE(MAX(${q(pk[0].name)}), 0) n FROM ${t(live, x.n)}`);
    if (Number(x.a) >= start || max >= start) continue;
    await c.query(`ALTER TABLE ${t(live, x.n)} AUTO_INCREMENT = ${start}`);
    log(`${x.n}: 새 번호를 ${start.toLocaleString("en-US")}부터 쓰도록 맞춤`);
  }
}

/**
 * 예전 인트라넷 자료의 빈 날짜(0000-00-00)를 NULL로 바꾼다. 덤프가 들어오는 곳마다 부른다:
 * 바뀐 것만 가져오기는 받은 덤프(지문을 맞춰 본 뒤)·기준·새 DB 셋 모두(한쪽만 바꾸면 견줄 때 고친 줄로 보인다),
 * 전환 때 통째로 바꾼 DB, 처음 설치 때 올린 DB(scripts/migrate.ts --after-import).
 * 새 인트라넷은 0000-00-00을 쓰지 않으므로 새 DB에서 바꿔도 새로 입력한 값을 건드리지 않는다.
 * NULL을 받지 않는 칸은 그대로 둔다. 새 표(app_)는 보지 않는다.
 */
export async function zeroDatesToNull(c: PoolConnection, db: string): Promise<number> {
  const cols = await rowsOf<{ tb: string; col: string }>(
    c,
    `SELECT TABLE_NAME tb, COLUMN_NAME col FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND DATA_TYPE IN ('date', 'datetime', 'timestamp') AND IS_NULLABLE = 'YES' AND TABLE_NAME NOT LIKE 'app\\_%'`,
    [db],
  );
  const [[{ mode }]] = (await c.query("SELECT @@SESSION.sql_mode mode")) as unknown as [{ mode: string }[]];
  await c.query("SET SESSION sql_mode = ''"); // 0000-00-00 을 읽고 견주려면 엄격 모드를 끈다(끝나면 되돌림)
  try {
    let n = 0;
    for (const x of cols.filter((x) => isLegacyTable(x.tb))) n += await affected(c, `UPDATE ${t(db, x.tb)} SET ${q(x.col)} = NULL WHERE ${q(x.col)} = '0000-00-00'`);
    return n;
  } finally {
    await c.query("SET SESSION sql_mode = ?", [mode]);
  }
}

/**
 * 예전 인트라넷이 바꿔 저장한 기호(「&gt;」·「&lt;」)를 원래 글자로 되돌린다(legacyTables.OLD_ENTITIES).
 * 빈 날짜와 같이 덤프가 들어오는 곳마다 부른다: 바뀐 것만 가져오기는 받은 덤프·기준·새 DB 셋 모두(한쪽만 바꾸면 고친 줄로 보인다),
 * 전환 때 통째로 바꾼 DB, 처음 설치 때 올린 DB. 이미 들어간 자료도 다음 회차에 함께 정리된다. 몇 번 불러도 같다.
 * 글자 칸만, 비밀번호처럼 값을 가린 칸은 빼고 본다. 지문(deploy/fingerprint.sql)은 건수·합계라 글자를 바꿔도 그대로다.
 */
export async function decodeOldEntities(c: PoolConnection, db: string): Promise<number> {
  const cols = await rowsOf<{ tb: string; col: string }>(
    c,
    `SELECT TABLE_NAME tb, COLUMN_NAME col FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND DATA_TYPE IN ('char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext')`,
    [db],
  );
  let n = 0;
  for (const x of cols.filter((x) => ENTITY_TABLES.includes(x.tb) && !isHiddenCol(x.tb, x.col))) {
    const to = OLD_ENTITIES.reduce((e, [from, ch]) => `REPLACE(${e}, '${from}', '${ch}')`, q(x.col));
    const hit = OLD_ENTITIES.map(([from]) => `${q(x.col)} LIKE BINARY '%${from}%'`).join(" OR");
    n += await affected(c, `UPDATE ${t(db, x.tb)} SET ${q(x.col)} = ${to} WHERE ${hit}`);
  }
  return n;
}

type PlanRow = { table: string; cols: string[]; pk: string[]; hasBase: boolean };
/** 견주는 칸 (마지막 로그인 시각처럼 새 인트라넷만 쓰는 칸은 뺀다) */
const cmpOf = (p: PlanRow) => p.cols.filter((k) => !p.pk.includes(k) && !isLocalOnlyCol(p.table, k));
/** 이 표에 실제로 있는 칸만 남긴 묶음(두 칸 이상인 것만 묶음으로 본다) */
const unitsOf = (p: PlanRow): Unit[] => {
  const cmp = cmpOf(p);
  return (UNITS[p.table] ?? []).map((u) => ({ ...u, cols: u.cols.filter((k) => cmp.includes(k)) })).filter((u) => u.cols.length > 1);
};
/** 칸 k 가 예전 인트라넷에서 바뀌었는가 (b = 지난 기준, n = 이번 덤프) */
const changedSql = (k: string, b = "b", n = "n") => `NOT ${same(`${b}.${q(k)}`, `${n}.${q(k)}`)}`;
/** 묶음을 새 인트라넷에서 손대지 않았는가: 칸마다 「예전 값 그대로이거나, 이미 AWS 값과 같거나, 양쪽 다 빈 값」 (l = 새 DB) */
function untouchedSql(table: string, u: string[], b = "b", n = "n", l = "l") {
  const emptyBoth = (k: string) => {
    const e = EMPTYISH[table]?.[k];
    return e ? ` OR (${e(`${l}.${q(k)}`)} AND ${e(`${b}.${q(k)}`)})` : "";
  };
  return u.map((k) => `(${same(`${l}.${q(k)}`, `${b}.${q(k)}`)} OR ${same(`${l}.${q(k)}`, `${n}.${q(k)}`)}${emptyBoth(k)})`).join(" AND ");
}
const alreadyNewSql = (u: string[], n = "n", l = "l") => u.map((k) => same(`${l}.${q(k)}`, `${n}.${q(k)}`)).join(" AND ");
/** 묶음을 양쪽에서 다르게 고쳤는가(새 인트라넷 값을 둔다) */
const bothSql = (table: string, u: string[], b = "b", n = "n", l = "l") =>
  `((${u.map((k) => changedSql(k, b, n)).join(" OR ")}) AND NOT (${untouchedSql(table, u, b, n, l)}) AND NOT (${alreadyNewSql(u, n, l)}))`;
/** 쉼표로 이은 번호 목록(페이먼트의 quo_num)에 그 번호가 있는가 */
const inList = (num: string, list: string) => quoNumHasSql(num, list); // 화면과 같은 읽기 규칙(rules.parseQuoNums 의 SQL 짝)

/**
 * 페이먼트 결재 ↔ 견적 줄 상태 덩어리(PAIRED_ORDER 머리말). 두 표가 모두 있고 지난 기준이 있을 때만.
 * hold(table, cols): 그 묶음을 받으면 덩어리가 어긋나는 줄인가(SQL, 별칭 b·n·l). 볼 수 없으면 "0".
 * gone(table): 예전 인트라넷에서 지운 그 줄(페이먼트·견적 줄)을 지우면 덩어리가 어긋나는가(별칭 x = 기준, l = 새 DB). 볼 수 없으면 "0".
 */
function pairing(plan: PlanRow[], names: MergeNames) {
  const line = plan.find((p) => p.table === PAIRED_ORDER[0]);
  const pay = plan.find((p) => p.table === PAIRED_ORDER[1]);
  const payUnit = pay && unitsOf(pay).find((u) => u.cols.includes("PAY_STATUS"));
  const ok =
    !!line && !!pay && !!payUnit && line.hasBase && pay.hasBase && line.pk.join() === "num" && pay.pk.join() === "num" &&
    cmpOf(line).includes(LINE_STATUS_COL) && line.cols.includes("pro_num") && ["pro_num", "quo_num"].every((k) => pay.cols.includes(k));
  const [LN, PY] = PAIRED_ORDER;
  const B = (x: string) => t(names.base, x), N = (x: string) => t(names.stage, x), L = (x: string) => t(names.live, x);
  // 새 인트라넷 값을 두는 페이먼트(별칭 pb·pn·pl): 결재 묶음을 양쪽에서 고쳤거나, 예전 인트라넷에서 지웠지만 새 인트라넷에서 고쳐 남긴 것
  const payKept = () => {
    const all = cmpOf(pay!);
    return `((pn.num IS NOT NULL AND ${bothSql(PY, payUnit!.cols, "pb", "pn", "pl")}) OR (pn.num IS NULL AND NOT (${all.map((k) => same(`pl.${q(k)}`, `pb.${q(k)}`)).join(" AND ")})))`;
  };
  // 새 인트라넷 값을 두는 견적 줄 상태(별칭 lb·ln·ll)
  const lineKept = () =>
    `((ln.num IS NOT NULL AND ${bothSql(LN, [LINE_STATUS_COL], "lb", "ln", "ll")}) OR (ln.num IS NULL AND NOT ${same(`ll.${q(LINE_STATUS_COL)}`, `lb.${q(LINE_STATUS_COL)}`)}))`;
  // 페이먼트(별칭 pb·pn·pl)와 줄(lb·ln·ll)이 한 덩어리인가: 같은 프로젝트이고 어느 쪽 번호 목록에든 그 줄이 있음
  const linked = `COALESCE(pn.pro_num, pl.pro_num) = COALESCE(ln.pro_num, ll.pro_num) AND (${inList("lb.num", "pn.quo_num")} OR ${inList("lb.num", "pl.quo_num")})`;
  const pays = `${B(PY)} pb JOIN ${L(PY)} pl ON pl.num = pb.num LEFT JOIN ${N(PY)} pn ON pn.num = pb.num`;
  const lines = `${B(LN)} lb JOIN ${L(LN)} ll ON ll.num = lb.num LEFT JOIN ${N(LN)} ln ON ln.num = lb.num`;
  // 덩어리에 새 인트라넷 값을 두는 것이 있는가(페이먼트 pb·pn·pl 기준)
  const groupKept = () => `(${payKept()} OR EXISTS (SELECT 1 FROM ${lines} WHERE ${linked} AND ${lineKept()}))`;
  const hold = (table: string, cols: string[]): string => {
    if (!ok) return "0";
    // 이 줄(b)이 든 페이먼트 덩어리 가운데 새 인트라넷 값을 두는 것이 있으면 줄 상태를 받지 않는다
    if (table === LN && cols.includes(LINE_STATUS_COL))
      return `EXISTS (SELECT 1 FROM ${pays} WHERE COALESCE(pn.pro_num, pl.pro_num) = b.pro_num AND (${inList("b.num", "pn.quo_num")} OR ${inList("b.num", "pl.quo_num")}) AND ${groupKept()})`;
    // 이 페이먼트(b)의 줄 가운데 새 인트라넷 값을 두는 것이 있으면 결재를 받지 않는다(줄 표를 먼저 반영했으므로 받은 줄은 이미 같다)
    if (table === PY && cols.join() === payUnit!.cols.join())
      return `EXISTS (SELECT 1 FROM ${lines} WHERE COALESCE(ln.pro_num, ll.pro_num) = b.pro_num AND (${inList("lb.num", "n.quo_num")} OR ${inList("lb.num", "l.quo_num")}) AND ${lineKept()})`;
    return "0";
  };
  // 지우기는 덩어리의 남는 쪽을 따른다(별칭 x = 기준, l = 새 DB).
  // 페이먼트: 새 인트라넷에서 바꾼 줄 상태가 남는 줄(예전 인트라넷과 다른 값)이 있으면 지우지 않는다. 예전 인트라넷이 그 줄을 건드리지 않았어도 같다
  //   (새 인트라넷에서만 줄을 반려했는데 예전 인트라넷이 페이먼트를 지우면, 줄만 「반려」로 남고 페이먼트가 사라진다)
  // 견적 줄: 새 DB에 남는 페이먼트가 그 줄을 가리키면 지우지 않는다(페이먼트가 없는 줄을 가리키게 되지 않게). 줄 표를 먼저 반영하므로
  //   페이먼트가 남을지는 페이먼트 규칙을 여기서 미리 따져 본다
  // 새 인트라넷에서 바꾼 줄 상태가 남는 견적 줄이 이 페이먼트(번호 목록 lists, 프로젝트 pro)에 있는가. 별칭은 겹치지 않게 접두어 a 로 고른다
  const linesStay = (pro: string, lists: string[], a: string) => {
    const st = (x: string) => `${x}.${q(LINE_STATUS_COL)}`;
    return `EXISTS (SELECT 1 FROM ${B(LN)} ${a}b JOIN ${L(LN)} ${a}l ON ${a}l.num = ${a}b.num LEFT JOIN ${N(LN)} ${a}n ON ${a}n.num = ${a}b.num
      WHERE COALESCE(${a}n.pro_num, ${a}l.pro_num) = ${pro} AND (${lists.map((x) => inList(`${a}b.num`, x)).join(" OR ")})
        AND NOT ${same(st(`${a}l`), st(`${a}b`))} AND (${a}n.num IS NULL OR NOT ${same(st(`${a}l`), st(`${a}n`))}))`;
  };
  const gone = (table: string): string => {
    if (!ok) return "0";
    if (table === PY) return linesStay("x.pro_num", ["x.quo_num", "l.quo_num"], "g");
    if (table === LN) {
      // 남지 않는 페이먼트 = 기준에 있었고, 예전 인트라넷에서 지웠고, 새 인트라넷에서 고치지 않았고, 위 규칙(줄 상태가 남음)으로도 남지 않는 것
      const all = cmpOf(pay!);
      return `EXISTS (SELECT 1 FROM ${L(PY)} pl LEFT JOIN ${B(PY)} pb ON pb.num = pl.num LEFT JOIN ${N(PY)} pn ON pn.num = pl.num
        WHERE pl.pro_num = x.pro_num AND ${inList("x.num", "pl.quo_num")}
          AND NOT (pb.num IS NOT NULL AND pn.num IS NULL AND ${all.map((k) => same(`pl.${q(k)}`, `pb.${q(k)}`)).join(" AND ")}
            AND NOT ${linesStay("pb.pro_num", ["pb.quo_num", "pl.quo_num"], "g")}))`;
    }
    return "0";
  };
  return { hold, gone };
}

/**
 * 출처(구버전 cafe24 자료인가)를 가르는 기록(app_cafe24_row)이 갖춰졌는가. 이것이 false 면 출처를 보는 일
 * (중복 의심 찾기·지운 구버전 프로젝트 기억 정리)을 하지 않는다: 기록이 비면 구버전 자료를 모두 「새 인트라넷에서 만든 것」으로 잘못 본다.
 * 가져오기 작업은 합치기 전에 구버전 자료 기록을 먼저 채우고(scripts/sync-job.ts) 그 결과를 넘긴다.
 */
export type MergeOpts = { originKnown: boolean };

/**
 * AWS에서 달라진 것을 live에 반영한다. base가 비어 있어도(첫 실행) 돈다: 그때는 stage의 모든 줄을 "추가"로 본다.
 * 옛 자료를 옮기려고 이 연결의 엄격 검사를 끄는데, 끝나면(실패해도) 부르기 전 값으로 되돌린다.
 * 이 연결은 웹과 같은 연결 묶음에서 빌려 온 것이라, 되돌리지 않으면 뒤에 같은 연결로 하는 저장(업체 계좌 맞추기·기록)이
 * 너무 긴 값을 오류 없이 잘라 넣는다.
 * 교착(1213)으로 DB가 되돌린 반영은 화면 저장(db.tx)처럼 한 번만 처음부터 다시 한다. 건수는 mergeAwsBody 가 새로 세므로 겹쳐 쌓이지 않는다.
 */
export async function mergeAws(c: PoolConnection, names: MergeNames, opts: MergeOpts, log: (m: string) => void = () => {}): Promise<MergeResult> {
  const [[{ mode }]] = (await c.query("SELECT @@SESSION.sql_mode mode")) as unknown as [{ mode: string }[]];
  try {
    try {
      return await mergeAwsBody(c, names, opts, log);
    } catch (e) {
      if ((e as { errno?: number }).errno !== 1213) throw e;
      log("직원 저장과 서로 기다려(교착) 되돌려진 반영을 처음부터 한 번 다시 함");
      return await mergeAwsBody(c, names, opts, log);
    }
  } finally {
    await c.query("SET SESSION sql_mode = ?", [mode]);
  }
}

async function mergeAwsBody(c: PoolConnection, names: MergeNames, opts: MergeOpts, log: (m: string) => void): Promise<MergeResult> {
  const { live, base, stage } = names;
  await c.query("SET SESSION sql_mode = ''"); // 옛 자료의 0000-00-00 날짜를 그대로 옮기기 위함
  await c.query("SET SESSION group_concat_max_len = 1000000");
  const stageTables = (await tablesOf(c, stage)).filter(isLegacyTable);
  const baseTables = new Set(await tablesOf(c, base));
  const liveTables = new Set(await tablesOf(c, live));
  const runAt = nowKst();
  const out: MergeResult = { tables: [], lockedSec: 0, inserted: 0, updated: 0, deleted: 0, conflicts: 0, passwordChanged: [], differing: 0, missing: 0, duplicates: 0, tidied: 0, codeDup: 0 };

  // 표·칸 구성이 다르면 손대지 않고 멈춘다 (DDL은 트랜잭션 밖에서 먼저)
  const plan: PlanRow[] = [];
  for (const table of stageTables) {
    const sc = await columnsOf(c, stage, table);
    const pk = sc.filter((x) => x.pk).map((x) => x.name);
    if (!pk.length) throw new Error(`${table}: 비교할 번호가 없어 바뀐 건을 가려낼 수 없습니다`);
    if (!liveTables.has(table)) {
      await c.query(`CREATE TABLE ${t(live, table)} LIKE ${t(stage, table)}`);
      log(`${table}: 새 표를 만듦`);
    }
    const lc = (await columnsOf(c, live, table)).map((x) => x.name);
    const names_ = sc.map((x) => x.name);
    const miss = names_.filter((n) => !lc.includes(n));
    if (miss.length) throw new Error(`${table}: 예전 인트라넷에 새 칸(${miss.join(", ")})이 생겼습니다. 새 DB에 칸을 먼저 만들어야 합니다`);
    const hasBase = baseTables.has(table);
    if (hasBase) {
      // 예전 인트라넷에 칸이 새로 생겼으면 기준에도 그 칸을 만들고 새 DB 값으로 채운다.
      // 나머지 칸은 그대로 견주므로 새 인트라넷에서 고친 값은 지키고, 새 칸만 예전 인트라넷 값을 받는다.
      // (예전에는 이때 표 전체를 「추가」로 견주어 새 인트라넷에서 고친 줄을 예전 값으로 덮었다)
      const bc = (await columnsOf(c, base, table)).map((x) => x.name);
      const added = names_.filter((n) => !bc.includes(n));
      if (added.length) {
        const types = await rowsOf<{ n: string; ty: string }>(
          c,
          "SELECT COLUMN_NAME n, COLUMN_TYPE ty FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?",
          [stage, table],
  );
        const ty = new Map(types.map((x) => [x.n, x.ty]));
        await c.query(`ALTER TABLE ${t(base, table)} ${added.map((n) => `ADD COLUMN ${q(n)} ${ty.get(n)} NULL`).join(", ")}`);
        const on = pk.map((k) => `b.${q(k)} = l.${q(k)}`).join(" AND ");
        await c.query(`UPDATE ${t(base, table)} b JOIN ${t(live, table)} l ON ${on} SET ${added.map((n) => `b.${q(n)} = l.${q(n)}`).join(", ")}`);
        log(`${table}: 예전 인트라넷에 새 칸(${added.join(", ")})이 생겨 기준에도 만듦`);
      }
    }
    plan.push({ table, cols: names_, pk, hasBase });
  }

  // 페이먼트 결재와 줄 상태 짝: 줄 표를 먼저 반영한다(pairing 이 줄 표를 반영한 뒤의 값으로도 맞게 판단하도록).
  // 프로젝트 표는 맨 끝: 예전 인트라넷에서 지운 프로젝트를 지울지는 이번 회차에 줄·페이먼트를 반영한 뒤 남은 것으로 판단한다
  const rank = (x: string) => (x === "fone_project" ? PAIRED_ORDER.length + 1 : PAIRED_ORDER.indexOf(x) + 1);
  plan.sort((a, b) => rank(a.table) - rank(b.table) || (a.table < b.table ? -1 : a.table > b.table ? 1 : 0));
  const { hold, gone: holdGone } = pairing(plan, names);

  // 직원 비밀번호: AWS에서 새로 생겼거나 바뀐 사람만 해시를 다시 만든다(새 인트라넷에서 바꾼 비밀번호는 지킨다)
  const member = plan.find((p) => p.table === "fone_member");
  if (member) {
    const r = await rowsOf<{ neo_id: string }>(
      c,
      member.hasBase
        ? `SELECT n.neo_id FROM ${t(stage, "fone_member")} n LEFT JOIN ${t(base, "fone_member")} b ON b.neo_no = n.neo_no
           WHERE n.neo_id IS NOT NULL AND n.neo_pass <> '' AND (b.neo_no IS NULL OR NOT ${same("b.neo_pass", "n.neo_pass")} OR NOT ${same("b.neo_id", "n.neo_id")})`
        : `SELECT n.neo_id FROM ${t(stage, "fone_member")} n LEFT JOIN ${t(live, "fone_member")} l ON l.neo_no = n.neo_no
           WHERE n.neo_id IS NOT NULL AND n.neo_pass <> '' AND (l.neo_no IS NULL OR NOT ${same("l.neo_pass", "n.neo_pass")} OR NOT ${same("l.neo_id", "n.neo_id")})`,
  );
    out.passwordChanged = r.map((x) => x.neo_id);
  }

  const touched = await touchedProjects(c, names, plan);
  // 반영 트랜잭션은 「읽은 뒤 확정」 격리(READ COMMITTED)로 돈다.
  // 기본(REPEATABLE READ)에서는 새 DB 표를 훑는 UPDATE·INSERT…SELECT 가 훑은 줄과 그 사이 틈을 모두 잠가,
  // 예전 인트라넷에서 바뀐 줄이 몇 개뿐이어도 반영이 끝날 때까지 직원 저장이 기다리다 「다른 사람이 저장 중」으로 막혔다.
  // 이 격리에서는 조건에 맞지 않은 줄의 잠금을 바로 풀고 틈은 잠그지 않아, 실제로 바꾼 줄만 끝까지 잠긴다.
  // 다음 한 트랜잭션에만 걸리는 설정이라 이 연결의 뒤 작업에는 남지 않는다.
  await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
  await c.beginTransaction();
  const lockedFrom = Date.now();
  try {
    // 잠그는 차례는 어디서나 프로젝트 → 줄 → 페이먼트다. 반영은 표 차례(줄·페이먼트 먼저, 프로젝트 맨 끝)로 돌므로, 건드릴 프로젝트를 먼저 번호 순으로 잠가 둔다.
    // 안 그러면 프로젝트를 잠그고 줄을 기다리는 화면 저장과 서로 기다려(교착) 한쪽이 되돌려진다
    if (touched.length) await c.query(`SELECT pro_num FROM ${t(live, "fone_project")} WHERE pro_num IN (?) ORDER BY pro_num FOR UPDATE`, [touched]);
    const snaps: Snaps = {};
    for (const p of plan) {
      const L = t(live, p.table), B = t(base, p.table), N = t(stage, p.table);
      const on = (a: string, b: string) => p.pk.map((k) => `${a}.${q(k)} = ${b}.${q(k)}`).join(" AND ");
      const pkText = (a: string) => `CONCAT_WS(',', ${p.pk.map((k) => `${a}.${q(k)}`).join(", ")})`;
      const cmp = cmpOf(p);
      const units = unitsOf(p);
      const unitOf = (k: string): Unit => units.find((u) => u.cols.includes(k)) ?? { name: k, cols: [k] };
      const hasLedger = p.table === "fone_project" && liveTables.has("app_ledger");
      const colList = p.cols.map(q).join(", ");
      const rowSame = (a: string, b: string) => (cmp.length ? cmp.map((k) => same(`${a}.${q(k)}`, `${b}.${q(k)}`)).join(" AND ") : "1");
      const res: TableResult = { table: p.table, inserted: 0, updated: 0, deleted: 0, conflicts: 0 };
      const note = (kind: string, where: string, detail: string, from: string) =>
        affected(
          c,
          `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) SELECT ?, ?, ?, LEFT(${pkText("x")}, 100), ? FROM ${from} WHERE ${where}`,
          [runAt, kind, p.table, detail],
  );
      if (p.pk.join() === WATCHED[p.table]) snaps[p.table] = await lockChanged(c, names, p);
      // AWS에서 새로 생긴 줄
      const isNew = p.hasBase ? `NOT EXISTS (SELECT 1 FROM ${B} b WHERE ${on("b", "x")})` : "1";
      // 같은 번호가 live에 이미 있고 내용이 다르면 AWS 것으로 바꾼다
      if (cmp.length) {
        const clash = `${isNew} AND NOT (${rowSame("l", "x")})`;
        const n = await note("번호겹침", clash, "같은 번호의 새 인트라넷 자료를 예전 인트라넷 자료로 바꿈", `${N} x JOIN ${L} l ON ${on("l", "x")}`);
        if (n) {
          await c.query(`UPDATE ${L} l JOIN ${N} x ON ${on("l", "x")} SET ${cmp.map((k) => `l.${q(k)} = x.${q(k)}`).join(", ")} WHERE ${isNew}`);
          res.conflicts += n;
          res.updated += n;
        }
      }
      res.inserted += await affected(
        c,
        `INSERT INTO ${L} (${colList}) SELECT ${p.cols.map((k) => `x.${q(k)}`).join(", ")} FROM ${N} x
         WHERE ${isNew} AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "x")})${
           // 새 인트라넷에서 지운 프로젝트는 견줄 기준이 없어 모두 "추가"로 볼 때도 다시 넣지 않는다
           p.table === "fone_project" && p.pk.join() === "pro_num" ? ` AND NOT EXISTS (SELECT 1 FROM ${t(live, "app_project_gone")} g WHERE g.pro_num = x.pro_num)` : ""
         }`,
  );
      if (p.hasBase) {
        // AWS에서 지워진 줄
        const gone = `NOT EXISTS (SELECT 1 FROM ${N} n WHERE ${on("n", "x")})`;
        // 회계 원장 대조표를 적어 둔 프로젝트는 지우지 않는다
        const ledger = hasLedger ? `EXISTS (SELECT 1 FROM ${t(live, "app_ledger")} g WHERE g.pro_num = x.pro_num)` : "0";
        if (hasLedger) {
          res.conflicts += await note("삭제안함", `${gone} AND ${ledger}`, "예전 인트라넷에서는 지워졌지만 회계 원장 대조표를 적어 둔 프로젝트라 남김", `${B} x JOIN ${L} l ON ${on("l", "x")}`);
        }
        if (cmp.length) {
          res.conflicts += await note("삭제안함", `${gone} AND NOT (${ledger}) AND NOT (${rowSame("l", "x")})`, "예전 인트라넷에서는 지워졌지만 새 인트라넷에서 고친 줄이라 남김", `${B} x JOIN ${L} l ON ${on("l", "x")}`);
        }
        // 프로젝트: 화면 삭제와 같은 규칙(rules.projectChildBlockSql). 새 인트라넷에 페이먼트·법카·리저브 장부 기록, 승인요청 뒤 견적 줄이 남아 있으면 지우지 않는다
        // 클라이언트: 화면 삭제처럼 리저브 장부 계산서가 가리키면 지우지 않는다(reserveRules.RESERVE_CLIENT_REFS)
        const isProject = p.table === "fone_project" && p.pk.join() === "pro_num";
        const kids = isProject ? await childTables(c, live, liveTables) : {};
        const children = isProject ? projectChildBlockSql("l", kids, p.cols) : p.table === "fone_client" && p.pk.join() === "num" ? await clientRefSql(c, live, liveTables) : "0";
        // 지울 후보 줄을 먼저 잠그고 나서 딸린 기록을 본다. 화면 저장(리저브 장부 등)은 고른 프로젝트·클라이언트 줄을 FOR SHARE 로 잠근 채 적으므로,
        // 이 잠금이 그 저장이 끝나기를 기다린 뒤 다음 문장(새로 읽음, READ COMMITTED)이 방금 적힌 기록까지 보고 남긴다. 반대로 이 잠금이 먼저면 저장 쪽이 기다렸다가 「없는 행사」로 막힌다
        if (children !== "0") await c.query(`SELECT 1 FROM ${L} l JOIN ${B} x ON ${on("l", "x")} WHERE ${gone} FOR UPDATE OF l`);
        if (children !== "0")
          res.conflicts += await note(
            "삭제안함",
            `${gone} AND NOT (${ledger}) AND ${rowSame("l", "x")} AND ${children}`,
            isProject
              ? "예전 인트라넷에서는 지워졌지만 새 인트라넷에 페이먼트·법인카드·리저브 장부 기록이나 승인요청 뒤 견적 항목이 남아 있어 남김"
              : "예전 인트라넷에서는 지워졌지만 새 인트라넷 리저브 장부 계산서가 이 클라이언트를 가리켜 남김",
            `${B} x JOIN ${L} l ON ${on("l", "x")}`,
  );
        // 페이먼트 덩어리(PAIRED_ORDER 머리말): 덩어리의 남는 쪽을 가리키는 페이먼트·줄은 지우지 않는다(pairing 의 gone)
        const paired = holdGone(p.table);
        if (paired !== "0")
          res.conflicts += await note(
            "삭제안함",
            `${gone} AND NOT (${ledger}) AND ${rowSame("l", "x")} AND ${paired}`,
            p.table === PAIRED_ORDER[0]
              ? "예전 인트라넷에서는 지워졌지만 새 인트라넷에 남는 페이먼트가 이 견적 항목을 가리켜 남김 (페이먼트가 없는 항목을 가리키지 않게)"
              : "예전 인트라넷에서는 지워졌지만 이 페이먼트의 견적 항목 상태를 새 인트라넷 값으로 두어 남김 (결재와 항목 상태가 어긋나지 않게)",
            `${B} x JOIN ${L} l ON ${on("l", "x")}`,
  );
        // 남길 줄을 먼저 적어 두고 지운다: 견적 줄 규칙은 새 DB의 견적 줄 표를 다시 읽는데, MySQL은 지우는 표를 같은 문장 안에서 읽지 못한다
        const KEEP = t(live, "app_sync_take");
        await c.query(`DELETE FROM ${KEEP}`);
        if (paired !== "0") await c.query(`INSERT INTO ${KEEP} (pk, u) SELECT ${pkText("x")}, -1 FROM ${B} x JOIN ${L} l ON ${on("l", "x")} WHERE ${gone} AND ${paired}`);
        if (children !== "0") {
          await c.query(`INSERT INTO ${KEEP} (pk, u) SELECT ${pkText("x")}, -1 FROM ${B} x JOIN ${L} l ON ${on("l", "x")} WHERE ${gone} AND ${children}`);
          // 지울 프로젝트에 남은 견적 줄(승인요청 전)은 화면 삭제처럼 함께 지운다(rules.projectDeleteBlock)
          if (kids.line) {
            const dropped = await affected(
              c,
              `DELETE z FROM ${kids.line} z JOIN ${B} x ON x.pro_num = z.pro_num JOIN ${L} l ON ${on("l", "x")}
               WHERE ${gone} AND NOT (${ledger}) AND ${rowSame("l", "x")} AND NOT EXISTS (SELECT 1 FROM ${KEEP} k WHERE k.u = -1 AND k.pk = ${pkText("x")})`,
  );
            if (dropped) log(`fone_project: 예전 인트라넷에서 지운 프로젝트의 견적 항목 ${dropped}건을 함께 지움(승인요청 전)`);
          }
        }
        res.deleted += await affected(
          c,
          `DELETE l FROM ${L} l JOIN ${B} x ON ${on("l", "x")} WHERE ${gone} AND NOT (${ledger}) AND ${rowSame("l", "x")} AND NOT EXISTS (SELECT 1 FROM ${KEEP} k WHERE k.u = -1 AND k.pk = ${pkText("x")})`,
  );
        await c.query(`DELETE FROM ${KEEP}`);
        // AWS에서 고쳐진 줄: 칸 단위로 (묶음에 든 칸은 묶음 단위로)
        if (cmp.length) {
          const anyChanged = cmp.map((k) => changedSql(k)).join(" OR ");
          const join = `${B} b JOIN ${N} n ON ${on("n", "b")} JOIN ${L} l ON ${on("l", "b")}`;
          const us: Unit[] = [];
          for (const k of cmp) if (!us.includes(unitOf(k))) us.push(unitOf(k));
          for (const u of us) {
            // 건수 제한 없이 모두 적는다
            res.conflicts += await affected(
              c,
              `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) SELECT ?, '양쪽수정', ?, LEFT(${pkText("b")}, 100), ? FROM ${join} WHERE ${bothSql(p.table, u.cols)}`,
              [runAt, p.table, u.cols.length > 1 ? `${u.name}: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠 (예전 인트라넷에서 고친 ${u.name}은 반영하지 않음)` : `${u.cols[0]}: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠`],
  );
          }
          res.conflicts += await affected(
            c,
            `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail)
             SELECT ?, '수정안함', ?, LEFT(${pkText("b")}, 100), '예전 인트라넷에서 고쳤지만 새 인트라넷에서 지운 줄이라 넣지 않음'
             FROM ${B} b JOIN ${N} n ON ${on("n", "b")} WHERE (${anyChanged}) AND NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "b")})`,
            [runAt, p.table],
  );
          // 가져올 묶음을 바꾸기 전 값으로 먼저 정해 적어 둔다. 한 UPDATE 안에서 정하면 MySQL 8.0은 SET 을 왼쪽부터 적용해
          // 앞 칸을 바꾼 뒤의 값으로 뒤 칸을 판단한다. 그래서 정하는 일(INSERT)과 바꾸는 일(UPDATE)을 나눈다.
          const TK = t(live, "app_sync_take");
          await c.query(`DELETE FROM ${TK}`);
          for (const [i, u] of us.entries()) {
            const takeable = `(${u.cols.map((k) => changedSql(k)).join(" OR ")}) AND ${untouchedSql(p.table, u.cols)} AND NOT (${alreadyNewSql(u.cols)})`;
            const h = hold(p.table, u.cols);
            if (h !== "0")
              res.conflicts += await affected(
                c,
                `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) SELECT ?, '양쪽수정', ?, LEFT(${pkText("b")}, 100), ? FROM ${join} WHERE ${takeable} AND ${h}`,
                [runAt, p.table, p.table === PAIRED_ORDER[0]
                  ? "항목 상태: 이 항목의 페이먼트 결재를 새 인트라넷 값으로 두어 항목 상태도 받지 않음 (결재와 항목 상태가 어긋나지 않게)"
                  : `${u.name}: 이 페이먼트의 견적 항목 상태를 새 인트라넷 값으로 두어 결재도 받지 않음 (결재와 항목 상태가 어긋나지 않게)`],
  );
            await c.query(`INSERT INTO ${TK} (pk, u) SELECT ${pkText("b")}, ? FROM ${join} WHERE ${takeable} AND NOT (${h})`, [i]);
          }
          const taking = await count(c, `SELECT COUNT(DISTINCT pk) n FROM ${TK}`);
          if (taking) {
            for (const [i, u] of us.entries())
              await c.query(
                `UPDATE ${L} l JOIN ${B} b ON ${on("l", "b")} JOIN ${N} n ON ${on("n", "b")} JOIN ${TK} d ON d.u = ? AND d.pk = ${pkText("b")}
                 SET ${u.cols.map((k) => `l.${q(k)} = IF(${changedSql(k)}, n.${q(k)}, l.${q(k)})`).join(", ")}`,
                [i],
  );
            await c.query(`DELETE FROM ${TK}`);
          }
          res.updated += taking;
        }
      }
      // 반영 뒤 견주기: AWS 줄이 live에 그대로 있는가
      out.missing += await count(c, `SELECT COUNT(*) n FROM ${N} x WHERE NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on("l", "x")})`);
      if (cmp.length) out.differing += await count(c, `SELECT COUNT(*) n FROM ${N} x JOIN ${L} l ON ${on("l", "x")} WHERE NOT (${rowSame("l", "x")})`);
      if (res.inserted || res.updated || res.deleted || res.conflicts) {
        log(`${p.table}: 추가 ${res.inserted}, 수정 ${res.updated}, 삭제 ${res.deleted}${res.conflicts ? `, 확인 필요 ${res.conflicts}` : ""}`);
      }
      out.tables.push(res);
      out.inserted += res.inserted; out.updated += res.updated; out.deleted += res.deleted; out.conflicts += res.conflicts;
    }
    if (plan.some((p) => p.table === "fone_project" && p.pk.join() === "pro_num" && p.cols.includes("project_name"))) {
      if (opts.originKnown) await noteGone(c, live, stage);
      out.codeDup = await noteCodeDup(c, live, stage, runAt);
    }
    if (opts.originKnown) out.duplicates = (await markDuplicates(c, live, stage, runAt)) + (await markSameLine(c, live, runAt));
    else log("cafe24 인트라넷 자료 기록을 확인하지 못해 이번 회차는 중복 의심 찾기와 지운 cafe24 인트라넷 프로젝트 기억 정리를 건너뜀");
    const audited = liveTables.has("app_audit_log") ? runAt : null;
    if (audited) await auditPartners(c, live, snaps, audited);
    if (liveTables.has("app_payment_note")) await dropDateReasons(c, live, snaps, audited);
    const marked = liveTables.has("app_approval_log") ? await noteApprovalChanges(c, live, snaps, runAt) : 0;
    if (marked) log(`예전 인트라넷에서 결재 상태나 대표 본인 건의 내용이 바뀐 ${marked}건을 결재 기록에 남김`);
    out.tidied = await tidyAfterMerge(c, live, log, audited); // 방금 남긴 결재 기록까지 보고 정리한다
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  }
  out.lockedSec = Math.round((Date.now() - lockedFrom) / 100) / 10;
  return out;
}

/** 지난 기준과 이번 덤프가 다른 줄(추가·수정·삭제)마다 select 를 읽는다. 별칭 a = 달라진 줄, l = 새 DB의 같은 번호 줄(없으면 NULL) */
async function changedRows<T>(c: PoolConnection, { live, base, stage }: MergeNames, p: PlanRow, select: string): Promise<T[]> {
  const B = t(base, p.table), N = t(stage, p.table);
  const on = (x: string) => p.pk.map((k) => `a.${q(k)} = ${x}.${q(k)}`).join(" AND ");
  const equal = cmpOf(p).map((k) => same(`a.${q(k)}`, `b.${q(k)}`)).join(" AND ") || "1";
  const out: T[] = [];
  for (const [from, to] of [[N, B], [B, N]])
    out.push(...(await rowsOf<T>(c, `SELECT DISTINCT ${select} FROM ${from} a LEFT JOIN ${to} b ON ${on("b")} LEFT JOIN ${t(live, p.table)} l ON ${on("l")} WHERE b.${q(p.pk[0])} IS NULL OR NOT (${equal})`)));
  return out;
}

/**
 * 이번 회차에 건드릴 프로젝트 번호(작은 번호부터): 프로젝트 번호 칸이 있는 표에서 달라진 줄(changedRows)의 프로젝트.
 * 새 인트라넷에서 다른 프로젝트로 옮긴 줄(법인카드 내역 등)도 있으므로 새 DB에서 지금 붙어 있는 프로젝트도 넣는다.
 * 기준이 없는 표는 처음 옮기는 때(화면 저장이 없는 때)라 세지 않는다.
 */
async function touchedProjects(c: PoolConnection, names: MergeNames, plan: PlanRow[]): Promise<number[]> {
  const out = new Set<number>();
  for (const p of plan) {
    const col = p.table === "CARD_USED" ? "event_num" : "pro_num";
    if (!p.hasBase || !p.cols.includes(col)) continue;
    for (const r of await changedRows<{ n: number | null; now: number | null }>(c, names, p, `a.${q(col)} n, l.${q(col)} now`))
      for (const n of [r.n, r.now]) if (Number(n) > 0) out.add(Number(n));
  }
  return [...out].sort((a, b) => a - b);
}

/** 반영 앞뒤를 견주어 기록을 남기는 표와 그 번호 칸 */
const WATCHED: Record<string, string> = { QUOTATION_LINE: "num", QUOTATION_PAYMENT: "num", fone_project: "pro_num", fone_partners: "num" };
type LiveRow = Record<string, string | number | null>;
type Snap = { p: PlanRow; nums: number[]; before: Map<number, LiveRow> };
type Snaps = Partial<Record<string, Snap>>;
const liveRows = async (c: PoolConnection, live: string, p: PlanRow, nums: number[], lock = "") =>
  new Map((nums.length ? await rowsOf<LiveRow>(c, `SELECT ${p.cols.map(q).join(", ")} FROM ${t(live, p.table)} WHERE ${q(p.pk[0])} IN (?) ORDER BY ${q(p.pk[0])} ${lock}`, [nums]) : []).map((x) => [Number(x[p.pk[0]]), x]));
/**
 * 그 표를 반영하기 바로 전에, 예전 인트라넷에서 달라진 줄만 잠그고 지금 값을 읽어 둔다. 잠근 줄은 반영이 끝날 때까지 직원이 고칠 수 없으므로
 * 반영 뒤 값과의 차이는 모두 이 반영이 바꾼 것이다. 표 전체를 견주면 그 사이 직원이 새 인트라넷에서 한 결재까지 예전 인트라넷 것으로 적는다.
 */
async function lockChanged(c: PoolConnection, names: MergeNames, p: PlanRow): Promise<Snap> {
  const key = `a.${q(p.pk[0])} n`;
  const list = p.hasBase ? await changedRows<{ n: number }>(c, names, p, key) : await rowsOf<{ n: number }>(c, `SELECT ${key} FROM ${t(names.stage, p.table)} a`);
  const nums = [...new Set(list.map((x) => Number(x.n)))];
  return { p, nums, before: await liveRows(c, names.live, p, nums, "FOR UPDATE") };
}
/** 반영이 바꾼 줄의 앞뒤 값. was 없음 = 새로 들어옴, now 없음 = 지워짐 */
async function changesOf(c: PoolConnection, live: string, s: Snap | undefined): Promise<{ num: number; was?: LiveRow; now?: LiveRow }[]> {
  if (!s) return [];
  const after = await liveRows(c, live, s.p, s.nums);
  return s.nums.map((num) => ({ num, was: s.before.get(num), now: after.get(num) }));
}

/** 가져오기가 바꾼 것을 변경 기록에 적는다(누른 사람 대신 「예전 인트라넷」). 모양은 화면의 저장(lib/audit.ts)과 같다 */
const noteAudit = (c: PoolConnection, live: string, runAt: string, e: { kind: "partner" | "payment" | "project"; action: "추가" | "수정"; num: number; pro?: number | null; title: string; detail: Record<string, unknown> }) =>
  c.query(
    `INSERT INTO ${t(live, "app_audit_log")} (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?, '-', ?, ?, ?, ?, ?, ?, ?)`,
    [runAt, OLD_INTRANET_NAME, e.kind, e.action, e.num, e.pro ?? null, e.title.slice(0, 255), JSON.stringify(e.detail)],
  );
/**
 * 새 인트라넷에서 직원이 적어 둔 값(지급예정일·지급희망일 사유)을 가져오기가 지울 때, 지우기 바로 전에 부른다: 화면이 지울 때처럼 변경 기록에 남겨 까닭을 찾을 수 있게.
 * from: 지울 줄 x 와 페이먼트 q 를 고르는 FROM … WHERE …
 */
async function noteCleared(c: PoolConnection, live: string, runAt: string, field: "pay_due" | "pay_date_reason", value: string, from: string, note: string, params: unknown[] = []) {
  for (const p of await rowsOf<{ num: number; pro_num: number | null; com_name: string | null; v: string | null }>(c, `SELECT q.num, q.pro_num, q.com_name, ${value} v ${from}`, params))
    if (p.v) await noteAudit(c, live, runAt, { kind: "payment", action: "수정", num: p.num, pro: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""}`, detail: { changes: { [field]: [p.v, ""] }, note } });
}

/**
 * 예전 인트라넷에서 업체를 새로 등록하거나 업체명·계좌를 바꾼 것을 변경 기록에 남긴다. 모양은 화면의 업체 저장과 같고(계좌는 끝 4자리만),
 * 결재 화면의 「계좌가 바뀜」(repo/paymentSigns.accountEdited)이 이 기록을 읽는다. 연락처만 바뀐 것과 처음 통째로 옮긴 것(기준 없음)은 남기지 않는다.
 */
async function auditPartners(c: PoolConnection, live: string, snaps: Snaps, runAt: string) {
  if (!snaps.fone_partners?.p.hasBase) return;
  for (const { num, was, now } of await changesOf(c, live, snaps.fone_partners)) {
    if (!now) continue;
    const changes = was && diffRows(was, now);
    if (changes && !changes.company && !changes.account_number) continue;
    await noteAudit(c, live, runAt, { kind: "partner", action: was ? "수정" : "추가", num, title: String(now.company ?? ""), detail: changes ? { changes } : { values: valuesOf({ ...now, num: null }) } });
  }
}

/** 지급희망일 사유(app_payment_note)는 그 날짜에 대한 것이다. 예전 인트라넷에서 지급희망일이 바뀐 페이먼트의 사유를 치운다 */
async function dropDateReasons(c: PoolConnection, live: string, snaps: Snaps, audited: string | null) {
  const day = (r: LiveRow) => { const v = String(r.pay_date ?? "").trim(); return toIso(v) || v; };
  const nums = (await changesOf(c, live, snaps.QUOTATION_PAYMENT)).filter((x) => x.was && x.now && day(x.was) !== day(x.now)).map((x) => x.num);
  if (!nums.length) return;
  if (audited) await noteCleared(c, live, audited, "pay_date_reason", "x.date_reason", `FROM ${t(live, "app_payment_note")} x JOIN ${t(live, "QUOTATION_PAYMENT")} q ON q.num = x.pay_num WHERE x.pay_num IN (?)`, "지급희망일이 바뀌어 옛 날짜의 사유를 지움", [nums]);
  await c.query(`DELETE FROM ${t(live, "app_payment_note")} WHERE pay_num IN (?)`, [nums]);
}

/** 결재 기록·변경 기록에 사람 이름 대신 적는 이름 */
const OLD_INTRANET_NAME = "예전 인트라넷";
/** 결재 칸: 가져오기가 이 칸을 바꾸면 결재 기록(app_approval_log)에 「예전 인트라넷에서 바뀜」을 남긴다. 첫 칸이 승인요청이다 */
const APPROVAL_TABLES = [
  { table: "QUOTATION_PAYMENT", target: "payment", cols: ["PAY_STATUS", "REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"] },
  { table: "fone_project", target: "project", cols: ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"] },
] as const;
/** 칸 값은 화면과 같은 읽기(승인 칸 yes, PAY_STATUS 는 payStatusKind: 빈 값 → N 은 바뀐 것이 아니다) */
const flagsOf = (cols: readonly string[], r: LiveRow) =>
  cols.map((k) => { const v = r[k] as string | null; return k === "PAY_STATUS" ? payStatusKind(v) : yes(v) ? "Y" : ""; });
/** 결재자가 보고 승인하는 내용이 바뀌었는가. 칸은 승인 지문과 같은 목록(PAYMENT_BODY·LINE_BODY) */
const bodyMoved = (cols: readonly string[], was: LiveRow, now: LiveRow) => cols.some((k) => String(was[k] ?? "").trim() !== String(now[k] ?? "").trim());
/**
 * 반영이 결재 칸을 바꾼 줄(전부터 있던 줄)마다 결재 기록을 하나 남긴다. 결재란·반려 안내는 이 뒤 기록만 믿는다.
 * 다시 승인요청한 것이면 사유에 「승인요청」을 적는다: 며칠째 기다리는지(REQUEST_LOG·PROJECT_REQUESTED_SQL)가 옛 요청일부터 세지 않게.
 * 다시 요청한 것 = 첫 칸(PAY_STATUS·confirm_manager)이 켜졌거나, 첫 칸은 켜진 채인데 뒤 승인 칸이 풀림(두 회차 사이에 반려하고 다시 올림).
 * 한계: 두 덤프의 끝 모습만 견준다. 승인만 취소하고 다시 올리지 않은 것도 다시 요청으로 보고, 승인 전에 반려됐다 다시 올라온 것은 칸이 그대로라 알 수 없다.
 * 결재 칸은 그대로여도 대표가 직접 올린 건(마지막 기록 CEO_OWN_REQUEST)의 내용이나 묶인 견적 줄이 바뀌었으면 기록을 남긴다:
 * 대표가 본 내용이 아니므로 관리팀 승인 때 대표 단계가 자동으로 끝나지 않는다. 다시 요청한 것은 아니라 사유는 비운다(며칠째는 처음 요청일부터).
 */
async function noteApprovalChanges(c: PoolConnection, live: string, snaps: Snaps, runAt: string): Promise<number> {
  const LOG = t(live, "app_approval_log");
  let n = 0;
  const add = async (target: string, num: number, pro: unknown, again: boolean) => {
    await c.query(`INSERT INTO ${LOG} (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES (?, ?, ?, ?, '', ?, ?, ?)`, [
      target, num, pro, OLD_INTRANET_ACTION, OLD_INTRANET_NAME, again ? REQUEST_AGAIN : null, runAt,
    ]);
    n++;
  };
  const edited = new Map<number, unknown>(); // 결재 칸은 그대로인데 내용이 바뀐 페이먼트 → 프로젝트 번호
  for (const a of APPROVAL_TABLES)
    for (const { num, was, now } of await changesOf(c, live, snaps[a.table])) {
      if (!was || !now) continue;
      const b = flagsOf(a.cols, was), f = flagsOf(a.cols, now);
      if (b.join("|") !== f.join("|")) await add(a.target, num, now.pro_num, f[0] === "Y" && (b[0] !== "Y" || b.some((x, i) => i > 0 && x === "Y" && f[i] !== "Y")));
      else if (a.target === "payment" && bodyMoved([...PAYMENT_BODY, "quo_num"], was, now)) edited.set(num, now.pro_num);
    }
  const lines = (await changesOf(c, live, snaps.QUOTATION_LINE)).filter((x) => x.was && (!x.now || bodyMoved(LINE_BODY, x.was, x.now)));
  // 대표 본인 건으로 결재를 기다리는 페이먼트는 몇 건뿐이라, 그것만 읽어 견준다
  if (!snaps.QUOTATION_PAYMENT || (!edited.size && !lines.length)) return n;
  const own = await rowsOf<{ num: number; pro_num: number; quo_num: string | null }>(
    c,
    `SELECT x.num, x.pro_num, x.quo_num FROM ${t(live, "QUOTATION_PAYMENT")} x JOIN ${LOG} g ON g.target = 'payment' AND g.target_num = x.num AND g.action = ?
     WHERE g.id = (SELECT MAX(z.id) FROM ${LOG} z WHERE z.target = 'payment' AND z.target_num = x.num)`,
    [CEO_OWN_REQUEST],
  );
  const lineNums = new Set(lines.map((x) => x.num));
  for (const x of own) if (edited.has(Number(x.num)) || parseQuoNums(x.quo_num).some((k) => lineNums.has(Number(k)))) await add("payment", Number(x.num), x.pro_num, false);
  return n;
}

/**
 * 지운 예전 프로젝트 기록(app_project_gone)에서, 예전 인트라넷에서도 지워진 프로젝트를 뺀다.
 * 기록을 적는 곳은 화면의 프로젝트 삭제 한 곳이다(src/lib/repo/projects.ts deleteProject). 전환 때 이 표를 보고 다시 지운다(settleImportedProjects).
 * 구버전(cafe24) 프로젝트는 예전 인트라넷 덤프에 원래 없으므로 빼지 않는다.
 */
async function noteGone(c: PoolConnection, live: string, stage: string) {
  const G = t(live, "app_project_gone"), N = t(stage, "fone_project");
  // live 에 다시 있다고 잊으면, 전환이 중간에 실패해 통째로 들어온 뒤 다음 회차에 기억이 전부 사라진다.
  await c.query(`DELETE g FROM ${G} g WHERE NOT EXISTS (SELECT 1 FROM ${N} x WHERE x.pro_num = g.pro_num) AND NOT ${cafe24Sql("fone_project", "g.pro_num", live)}`);
}

async function importedRows(c: PoolConnection, from: string, where = "1"): Promise<ImportedRow[]> {
  const has = async (col: string) =>
    (await rowsOf(c, `SELECT 1 FROM information_schema.COLUMNS WHERE CONCAT('\`', TABLE_SCHEMA, '\`.\`', TABLE_NAME, '\`') = ? AND COLUMN_NAME = ?`, [from, col])).length > 0;
  const y = (await has("project_edate")) ? `COALESCE(${yearOfDateSql("x.project_edate")}, 0)` : "0";
  const ry = (await has("project_appdate")) ? `COALESCE(${yearOfDateSql("x.project_appdate")}, 0)` : "0";
  const r = await rowsOf<{ pro_num: number; name: string | null; y: number; ry: number }>(c, `SELECT x.pro_num, x.project_name name, ${y} y, ${ry} ry FROM ${from} x WHERE ${where}`);
  return r.map((x) => ({ pro_num: Number(x.pro_num), name: x.name, year: Number(x.y), regYear: Number(x.ry) }));
}

/**
 * 번호가 다른 프로젝트와 겹치거나 없는 예전 인트라넷 프로젝트(2027년 번호부터)를 기록한다. 번호는 여기서 바꾸지 않는다.
 * 예전 인트라넷에서 번호를 손으로 적는 동안 새 번호를 붙이면 다음 손번호와 또 겹치므로, 새 번호는 전환 때 한 번에 붙인다(renumberImported).
 * 새 인트라넷에서 지운 프로젝트는 세지 않는다.
 */
async function noteCodeDup(c: PoolConnection, live: string, stage: string, runAt: string): Promise<number> {
  const rows = await importedRows(
    c, t(stage, "fone_project"),
    `EXISTS (SELECT 1 FROM ${t(live, "fone_project")} l WHERE l.pro_num = x.pro_num) AND NOT EXISTS (SELECT 1 FROM ${t(live, "app_project_gone")} g WHERE g.pro_num = x.pro_num)`,
  );
  let n = 0;
  for (const p of planImportedCodes(rows)) {
    const rest = withoutAnyCode(p.name);
    const detail = (p.holder === null
      ? `번호가 없음. 전환 때 새 번호를 붙임: ${rest}`
      : `[${p.oldCode}] 번호를 다른 프로젝트(안에서 쓰는 번호 ${p.holder})와 같이 씀. 전환 때 새 번호를 붙임: ${rest}`).slice(0, 500);
    n += await affected(
      c,
      `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail) SELECT ?, '번호중복', 'fone_project', ?, ? FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM ${t(live, "app_sync_log")} g WHERE g.kind = '번호중복' AND g.tbl = 'fone_project' AND g.pk = ? AND g.detail = ?)`,
      [runAt, String(p.pro_num), detail, String(p.pro_num), detail],
  );
  }
  return n;
}

/** 프로젝트에 딸린 표(페이먼트·법카·견적 줄·리저브 장부) 가운데 db 에 있고 프로젝트 번호 칸이 있는 것 (rules.projectChildBlockSql 에 넘긴다) */
async function childTables(c: PoolConnection, db: string, have: Set<string>): Promise<Parameters<typeof projectChildBlockSql>[1]> {
  const pick = async (table: string, col: string) => (have.has(table) && (await columnsOf(c, db, table)).some((x) => x.name === col) ? t(db, table) : undefined);
  return {
    payment: await pick("QUOTATION_PAYMENT", "pro_num"), card: await pick("CARD_USED", "event_num"), line: await pick("QUOTATION_LINE", "pro_num"),
    reserves: await reservesOf(c, db, have),
  };
}

/** 리저브 장부가 클라이언트(l.num)를 가리키는지 (reserveRules.RESERVE_CLIENT_REFS 가운데 db 에 있는 칸만). 없으면 "0" */
async function clientRefSql(c: PoolConnection, db: string, have: Set<string>): Promise<string> {
  const out: string[] = [];
  for (const r of RESERVE_CLIENT_REFS) if (have.has(r.table) && (await columnsOf(c, db, r.table)).some((x) => x.name === r.col)) out.push(`EXISTS (SELECT 1 FROM ${t(db, r.table)} z WHERE z.${q(r.col)} = l.num)`);
  return out.length ? `(${out.join(" OR ")})` : "0";
}

/** 리저브 장부의 프로젝트 칸(reserveRules.RESERVE_PROJECT_REFS) 가운데 db 에 있는 것 */
async function reservesOf(c: PoolConnection, db: string, have: Set<string>): Promise<{ table: string; col: string }[]> {
  const out: { table: string; col: string }[] = [];
  for (const r of RESERVE_PROJECT_REFS) if (have.has(r.table) && (await columnsOf(c, db, r.table)).some((x) => x.name === r.col)) out.push({ table: t(db, r.table), col: r.col });
  return out;
}

/**
 * 전환 때, 예전 자료로 통째로 바꾼 바로 뒤에 부른다(구버전 자료를 다시 넣기 전).
 *   1) 새 인트라넷에서 지웠던 프로젝트를 다시 지운다. 화면의 삭제 규칙과 같게, 페이먼트·법인카드가 붙었거나
 *      승인요청·승인된 프로젝트에 견적 줄이 있으면 지우지 않고 기록한다.
 *   2) 번호가 겹치거나 없는 프로젝트(2027년 번호부터)에 그해 가장 큰 번호 뒤로 등록 순서대로 새 번호를 붙이고
 *      「예전 번호 → 새 번호」를 기록한다. 법인카드 내역에 복사해 둔 행사명도 맞춘다.
 */
export async function settleImportedProjects(c: PoolConnection, db: string, log: (m: string) => void = () => {}): Promise<{ dropped: number; kept: number; renumbered: number }> {
  const runAt = nowKst();
  const have = new Set(await tablesOf(c, db));
  const P = t(db, "fone_project");
  const note = (kind: string, pk: number, detail: string) =>
    c.query(`INSERT INTO ${t(db, "app_sync_log")} (run_at, kind, tbl, pk, detail) VALUES (?, ?, 'fone_project', ?, ?)`, [runAt, kind, String(pk), detail.slice(0, 500)]);
  const out = { dropped: 0, kept: 0, renumbered: 0 };
  await c.beginTransaction();
  try {
    const cnt = (table: string, col: string, id: number) => (have.has(table) ? count(c, `SELECT COUNT(*) n FROM ${t(db, table)} WHERE ${q(col)} = ${id}`) : Promise.resolve(0));
    const cols = new Set((await columnsOf(c, db, "fone_project")).map((x) => x.name));
    // 지울 수 있는지는 화면 삭제·15분 가져오기와 같은 규칙 하나(rules.projectChildBlockSql)
    const blocked = projectChildBlockSql("p", await childTables(c, db, have), [...cols]);
    const gone = await rowsOf<{ pro_num: number; project_name: string | null; blocked: number }>(
      c,
      `SELECT p.pro_num, p.project_name, ${blocked} blocked
       FROM ${P} p JOIN ${t(db, "app_project_gone")} g ON g.pro_num = p.pro_num ORDER BY p.pro_num`,
  );
    const droppedNames: string[] = [];
    const seq = async (code: string) => {
      if (!have.has("app_project_code_seq")) return;
      await c.query(
        `INSERT INTO ${t(db, "app_project_code_seq")} (prefix, last_no, updated_at) VALUES (?,?,?) AS new_row
         ON DUPLICATE KEY UPDATE last_no = GREATEST(${t(db, "app_project_code_seq")}.last_no, new_row.last_no), updated_at = new_row.updated_at`,
        [code.slice(0, 2), Number(code), runAt],
  );
    };
    for (const g of gone) {
      const id = Number(g.pro_num);
      const pays = await cnt("QUOTATION_PAYMENT", "pro_num", id), cards = await cnt("CARD_USED", "event_num", id), lines = await cnt("QUOTATION_LINE", "pro_num", id);
      if (Number(g.blocked)) {
        let reserve = 0;
        for (const r of RESERVE_PROJECT_REFS) reserve += await cnt(r.table, r.col, id);
        await note("삭제안함", id, `새 인트라넷에서 지웠던 프로젝트지만 예전 인트라넷에 페이먼트 ${pays}건·법인카드 ${cards}건·견적 항목 ${lines}건${reserve ? `, 리저브 장부 기록 ${reserve}건` : ""}이 있어 남김: ${g.project_name ?? ""}`);
        out.kept++;
        continue;
      }
      if (lines) await c.query(`DELETE FROM ${t(db, "QUOTATION_LINE")} WHERE pro_num = ?`, [id]);
      await c.query(`DELETE FROM ${P} WHERE pro_num = ?`, [id]);
      // 화면에서 지울 때처럼 그 번호는 다시 쓰지 않는다.
      const code = fiveCode(g.project_name);
      if (code) { droppedNames.push(g.project_name ?? ""); await seq(code); }
      out.dropped++;
    }
    for (const p of planImportedCodes(await importedRows(c, P), droppedNames)) {
      await c.query(`UPDATE ${P} SET project_name = ? WHERE pro_num = ?`, [p.name, p.pro_num]);
      if (have.has("CARD_USED")) await c.query(`UPDATE ${t(db, "CARD_USED")} SET event_tit = ? WHERE event_num = ?`, [cardEventOf({ project_name: p.name, project_date: null }).event_tit, p.pro_num]);
      await seq(p.newCode);
      const rest = withoutAnyCode(p.name);
      await note(
        "번호부여", p.pro_num,
        p.holder === null ? `번호 없음 → 새 번호 ${p.newCode}: ${rest}` : `예전 번호 ${p.oldCode} → 새 번호 ${p.newCode} (${p.oldCode}번은 다른 프로젝트가 그대로 씀, 안에서 쓰는 번호 ${p.holder}): ${rest}`,
  );
      out.renumbered++;
    }
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  }
  log(`지웠던 프로젝트 ${out.dropped}건 다시 지움${out.kept ? `(딸린 자료가 있어 남긴 것 ${out.kept}건)` : ""}, 번호가 겹치거나 없던 프로젝트 ${out.renumbered}건에 새 번호를 붙임`);
  return out;
}

/**
 * 양쪽에 따로 입력한 것으로 보이는 건을 기록한다(합치거나 지우지 않는다. 관리자 확인용).
 * 새 인트라넷에서 만든 줄(출처는 src/lib/origin.ts)과 예전 인트라넷 줄 가운데
 *   프로젝트: 행사명(앞의 [번호] 제외)이 같고, 행사 시작일(project_edate. project_date 는 「시작-종료」라 종료일만 달라도 어긋남)이 같음(둘 다 비었으면 클라이언트가 같음)
 *   페이먼트: 업체명·금액이 같고, 지급일이 같음(둘 다 비었으면 같은 프로젝트)
 * 날짜가 둘 다 빈 것끼리 같다고만 보면 매달 같은 금액을 받는 업체처럼 우연히 같은 건까지 걸리므로 하나를 더 견준다(사용자 결정 12-17).
 * 먼저, 새 인트라넷에서 만든 줄이 아닌 것(예전 인트라넷·구버전 자료)에 붙은 중복 의심은 지운다: 그런 줄은 따로 입력한 것이 아니다.
 * (구버전 자료 기록을 채우기 전에 돈 12-17 13:35 회차가 구버전 페이먼트를 새 입력으로 보고 남긴 거짓 경보를 이 규칙으로 치운다.)
 */
/** 날짜 칸(DATE) 판. 빈 날짜는 NULL 이다(zeroDatesToNull) */
const sameDay = (a: string, b: string, alt: string) => `((${a} = ${b}) OR (${a} IS NULL AND ${b} IS NULL AND ${alt}))`;
/** 글자로 적는 날짜 칸 판(지급일). 빈 값은 NULL·'' 둘 다 */
const sameDate = (a: string, b: string, alt: string) => `((NULLIF(${a}, '') = NULLIF(${b}, '')) OR (NULLIF(${a}, '') IS NULL AND NULLIF(${b}, '') IS NULL AND ${alt}))`;

/**
 * 새 인트라넷에서 만든 줄이 아닌 것(예전 인트라넷·구버전 자료)에 붙은 중복 의심을 지운다(markDuplicates 머리말).
 * 출처 기록이 갖춰졌을 때만 부른다. 가져올 것이 없는 회차에도 부른다(sync-job.ts): 그래야 거짓 경보가 다음 덤프까지 남지 않는다.
 */
export async function clearFalseDuplicates(c: PoolConnection, live: string): Promise<number> {
  let n = 0;
  for (const tbl of ["fone_project", "QUOTATION_PAYMENT"] as const)
    n += await affected(c, `DELETE FROM ${t(live, "app_sync_log")} WHERE kind = '중복의심' AND tbl = ? AND NOT ${nativeSql(tbl, "CAST(pk AS UNSIGNED)", live)}`, [tbl]);
  return n;
}

async function markDuplicates(c: PoolConnection, live: string, stage: string, runAt: string): Promise<number> {
  const log = t(live, "app_sync_log");
  const strip = (a: string) => teamNameSql(`REGEXP_REPLACE(COALESCE(${a}, ''), ${ANY_CODE_SQL}, '')`);
  await clearFalseDuplicates(c, live);
  let n = 0;
  const has = async (table: string, col: string) =>
    (await rowsOf(c, "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?", [stage, table, col])).length > 0;
  if ((await has("fone_project", "project_name")) && (await has("fone_project", "project_edate"))) {
    const sameClient = (await has("fone_project", "client")) ? "a.client <=> l.client" : "0";
    n += await affected(
      c,
      `INSERT INTO ${log} (run_at, kind, tbl, pk, detail)
       SELECT ?, '중복의심', 'fone_project', l.pro_num, LEFT(CONCAT('예전 인트라넷 ', MIN(a.pro_num), '번과 행사명·날짜가 같음: ', COALESCE(l.project_name, '')), 500)
       FROM ${t(live, "fone_project")} l JOIN ${t(stage, "fone_project")} a
         ON ${strip("a.project_name")} = ${strip("l.project_name")} AND ${sameDay("a.project_edate", "l.project_edate", sameClient)}
       WHERE ${nativeSql("fone_project", "l.pro_num", live)} AND ${strip("l.project_name")} <> ''
         AND NOT EXISTS (SELECT 1 FROM ${log} g WHERE g.kind = '중복의심' AND g.tbl = 'fone_project' AND g.pk = l.pro_num)
       GROUP BY l.pro_num, l.project_name`,
      [runAt],
  );
  }
  if ((await has("QUOTATION_PAYMENT", "com_name")) && (await has("QUOTATION_PAYMENT", "pay_money")) && (await has("QUOTATION_PAYMENT", "pay_date")) && (await has("QUOTATION_PAYMENT", "pro_num"))) {
    n += await affected(
      c,
      `INSERT INTO ${log} (run_at, kind, tbl, pk, detail)
       SELECT ?, '중복의심', 'QUOTATION_PAYMENT', l.num, LEFT(CONCAT('예전 인트라넷 페이먼트 ', MIN(a.num), '번과 업체·금액·지급일이 같음: ', COALESCE(l.com_name, '')), 500)
       FROM ${t(live, "QUOTATION_PAYMENT")} l JOIN ${t(stage, "QUOTATION_PAYMENT")} a
         ON a.com_name = l.com_name AND a.pay_money = l.pay_money AND ${sameDate("a.pay_date", "l.pay_date", "a.pro_num <=> l.pro_num")}
       WHERE ${nativeSql("QUOTATION_PAYMENT", "l.num", live)} AND COALESCE(l.com_name, '') <> ''
         AND NOT EXISTS (SELECT 1 FROM ${log} g WHERE g.kind = '중복의심' AND g.tbl = 'QUOTATION_PAYMENT' AND g.pk = l.num)
       GROUP BY l.num, l.com_name`,
      [runAt],
  );
  }
  return n;
}

/**
 * 같은 견적 줄을 가리키는 지급요청서가 양쪽에 한 장씩 있으면 기록한다(지우지 않는다. 관리팀 확인용).
 * 화면은 같은 줄에 요청서가 이미 있으면 막지만, 양쪽에서 따로 만든 것은 가져온 뒤에야 알 수 있다.
 */
async function markSameLine(c: PoolConnection, live: string, runAt: string): Promise<number> {
  const P = t(live, "QUOTATION_PAYMENT");
  if (!(await rowsOf(c, "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'QUOTATION_PAYMENT' AND COLUMN_NAME = 'quo_num'", [live])).length) return 0;
  type Row = { num: number; pro_num: number; quo_num: string | null; com_name: string | null };
  const mine = await rowsOf<Row>(c, `SELECT num, pro_num, quo_num, com_name FROM ${P} WHERE ${nativeSql("QUOTATION_PAYMENT", "num", live)} AND COALESCE(quo_num, '') <> ''`);
  if (!mine.length) return 0;
  const pros = [...new Set(mine.map((m) => m.pro_num))];
  const theirs = await rowsOf<Row>(
    c,
    `SELECT num, pro_num, quo_num, com_name FROM ${P} WHERE ${awsSql("QUOTATION_PAYMENT", "num", live)} AND COALESCE(quo_num, '') <> '' AND pro_num IN (${pros.map(() => "?").join(",")})`,
    pros,
  );
  const lines = (s: string | null) => parseQuoNums(s);
  const byLine = new Map<string, number>();
  for (const a of theirs) for (const k of lines(a.quo_num)) if (!byLine.has(`${a.pro_num}:${k}`)) byLine.set(`${a.pro_num}:${k}`, a.num);
  let n = 0;
  for (const m of mine) {
    const hit = lines(m.quo_num).map((k) => byLine.get(`${m.pro_num}:${k}`)).find((x) => x !== undefined);
    if (hit === undefined) continue;
    n += await affected(
      c,
      `INSERT INTO ${t(live, "app_sync_log")} (run_at, kind, tbl, pk, detail)
       SELECT ?, '중복의심', 'QUOTATION_PAYMENT', ?, ? FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM ${t(live, "app_sync_log")} g WHERE g.kind = '중복의심' AND g.tbl = 'QUOTATION_PAYMENT' AND g.pk = ?)`,
      [runAt, String(m.num), `예전 인트라넷 페이먼트 ${hit}번과 같은 견적 항목을 가리킴: ${m.com_name ?? ""}`.slice(0, 500), String(m.num)],
  );
  }
  return n;
}

/**
 * 가져온 뒤 정리: 새 인트라넷이 따로 적어 둔 기록(app_*)을 옛 표의 지금 모습에 맞춘다. 화면에서 같은 일을 할 때 적용하는 규칙과 같다.
 *   - 프로젝트·지급요청이 없어졌으면 거기에 붙은 이월·지급예정일·나눠 둔 계좌·사유·확정 금액을 치운다(번호가 다시 쓰여 다른 건에 붙지 않게)
 *   - 관리팀 승인이 풀린(반려된) 요청의 지급예정일을 치운다
 *   - 반려한 뒤 결재가 예전 인트라넷에서 바뀐 요청의 「반려할 때의 내용」을 치운다(「반려 뒤 바뀐 것」이 지난 반려와 견주지 않게)
 *   - 행사 종료일이 이월한 해 이후로 바뀐 프로젝트의 이월을 푼다
 *   - 예전 인트라넷에서 계좌를 정정한 요청서는 나눠 둔 계좌를 치운다(인쇄본에 이전 계좌가 찍히지 않게).
 *     옛 칸은 45자에서 잘리므로 빈칸을 빼고 앞부분이 같은지로 본다
 *   - 없어진 비용 분류의 「사용 중지」 표시를 치운다(같은 번호로 새로 만든 분류가 처음부터 중지된 채 나오지 않게)
 *   - 페이먼트에 묶은 견적 줄 표(app_payment_line)를 옛 칸에 맞춘다(paymentLines.rebuildPaymentLines)
 * 회계 원장 대조표는 지우지 않는다.
 * 남아 있는 건에서 직원이 정한 값(이월·지급예정일)을 치울 때는 변경 기록에도 적는다(작업 기록만으로는 관리팀이 까닭을 볼 수 없다).
 */
export async function tidyAfterMerge(c: PoolConnection, live: string, log: (m: string) => void, /** 변경 기록에 적을 때. 기록 표가 없으면 null */ audited: string | null): Promise<number> {
  const have = new Set(await tablesOf(c, live));
  if (!have.has("fone_project") || !have.has("QUOTATION_PAYMENT")) return 0;
  const P = t(live, "fone_project"), Q = t(live, "QUOTATION_PAYMENT");
  let n = 0;
  const run = async (table: string, what: string, sql: string) => {
    if (!have.has(table)) return;
    const k = await affected(c, sql);
    if (k) log(`정리: ${what} ${k}건`);
    n += k;
  };
  // 가리키는 곳이 없어진 기록: 전환 뒤 DB 연결 제약이 함께 지울 것과 같은 목록이다(목록이 둘이면 새 표가 한쪽에서 빠진다). 회계 원장 대조표는 지우지 않는다
  for (const r of CUTOVER_CONSTRAINTS) {
    if (r.kind !== "fk" || r.onDelete !== "CASCADE" || r.table === "app_ledger" || !have.has(r.ref)) continue;
    await run(r.table, `가리키는 곳이 없어진 ${r.label}`, `DELETE x FROM ${t(live, r.table)} x LEFT JOIN ${t(live, r.ref)} p ON p.${q(r.refCol)} = x.${q(r.col)} WHERE p.${q(r.refCol)} IS NULL`);
  }
  const released = `FROM ${t(live, "app_project_carry")} x JOIN ${P} p ON p.pro_num = x.pro_num WHERE ${carryReleasedSql("x.to_year", "p.project_edate")}`;
  if (audited && have.has("app_project_carry")) {
    for (const p of await rowsOf<{ pro_num: number; project_name: string | null; to_year: number }>(c, `SELECT p.pro_num, p.project_name, x.to_year ${released}`))
      await noteAudit(c, live, audited, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: p.project_name ?? "", detail: { changes: { carry_year: [String(p.to_year), ""] }, note: `행사 시작일이 바뀌어 이월(${p.to_year}년)을 지움` } });
  }
  await run("app_project_carry", "행사 날짜가 바뀌어 풀린 이월", `DELETE x ${released}`);
  // 지급예정일은 승인요청이 올라온 뒤부터(관리팀 승인 전에도) 저장할 수 있다.
  // 그래서 승인 전이라는 것만으로는 지우지 않고, 반려·임시저장처럼 결재가 진행 중이 아닌 요청의 것만 치운다 (규칙은 rules.ts paymentDueKeptSql 한 곳).
  const unkept = `FROM ${t(live, "app_payment_due")} x JOIN ${Q} q ON q.num = x.pay_num WHERE NOT ${paymentDueKeptSql("q.")}`;
  if (audited && have.has("app_payment_due")) await noteCleared(c, live, audited, "pay_due", "DATE_FORMAT(x.due_date, '%Y.%m.%d')", unkept, "반려되었거나 승인요청이 취소되어 지급예정일을 지움");
  await run("app_payment_due", "반려되었거나 승인요청 전인 요청의 지급예정일", `DELETE x ${unkept}`);
  if (have.has("app_approval_log")) {
    await run(
      "app_payment_reject", "반려한 뒤 예전 인트라넷에서 결재가 바뀐 요청의 반려할 때 내용",
      `DELETE x FROM ${t(live, "app_payment_reject")} x WHERE EXISTS (SELECT 1 FROM ${t(live, "app_approval_log")} g
       WHERE g.target = 'payment' AND g.target_num = x.pay_num AND g.action = '${OLD_INTRANET_ACTION}' AND g.created_at > x.rejected_at)`,
    );
  }
  await run(
    "app_payment_account", "예전 인트라넷에서 계좌를 정정한 요청의 나눠 둔 계좌",
    `DELETE x FROM ${t(live, "app_payment_account")} x JOIN ${Q} q ON q.num = x.pay_num
     WHERE NOT (BINARY REPLACE(COALESCE(q.pay_account, ''), ' ', '')
       <=> BINARY LEFT(REPLACE(CONCAT(x.bank, x.account_no, x.holder), ' ', ''), CHAR_LENGTH(REPLACE(COALESCE(q.pay_account, ''), ' ', ''))))
       OR COALESCE(q.pay_account, '') = ''`,
  );
  // 확정한 공급가·세액은 그때의 지급 금액·세금 구분에 맞춘 값이다. 예전 인트라넷에서 지급 금액·세금 구분을 바꿔 들어오면 치운다
  await run(
    "app_payment_amount", "예전 인트라넷에서 지급 금액·세금 구분을 바꾼 요청의 확정 공급가·세액",
    `DELETE x FROM ${t(live, "app_payment_amount")} x JOIN ${Q} q ON q.num = x.pay_num WHERE NOT ${amountMatchSql("x", "q")}`,
  );
  if (have.has("REPORT_CATEGORY1") && have.has("REPORT_CATEGORY2")) {
    await run("app_cate_off", "없어진 비용 분류의 사용 중지 표시", cateOffOrphanSql(live));
  }
  if (have.has("app_member_auth") && have.has("fone_member")) {
    await run("app_member_auth", "없어진 직원의 비밀번호", `DELETE x FROM ${t(live, "app_member_auth")} x LEFT JOIN ${t(live, "fone_member")} m ON m.neo_id = x.neo_id WHERE m.neo_id IS NULL`);
  }
  // 페이먼트에 묶은 견적 줄 표를 방금 들어온 옛 칸(quo_num)에 맞춘다. 같은 트랜잭션이라 화면이 어긋난 표를 보는 틈이 없다
  if (have.has("app_payment_line") && have.has("QUOTATION_LINE")) {
    const k = await rebuildPaymentLines(c, live);
    if (k) log(`정리: 페이먼트에 묶은 견적 항목 ${k}건 맞춤`);
    n += k;
  }
  return n;
}

/** 없어진 비용 분류(대분류·소분류)에 남은 「사용 중지」 표시를 지우는 SQL. 가져온 뒤 정리와 전환 때 함께 쓴다 */
export const cateOffOrphanSql = (db: string) =>
  `DELETE x FROM ${t(db, "app_cate_off")} x
   LEFT JOIN ${t(db, "REPORT_CATEGORY1")} a ON x.level = 1 AND a.cate_num = x.cate_id
   LEFT JOIN ${t(db, "REPORT_CATEGORY2")} b ON x.level = 2 AND b.NUM = x.cate_id
   WHERE a.cate_num IS NULL AND b.NUM IS NULL`;

/**
 * 반영이 끝난 stage를 base로 올린다(다음 회차의 견줄 기준).
 * 표 옮기기를 RENAME TABLE 한 문장으로 해서 한꺼번에 바뀐다: 도중에 끊겨도 기준은 옛 것 그대로이거나 새 것 전부다
 * (기준이 반쯤 빈 채 남으면 다음 회차가 빠진 줄을 「추가」로 보고 새 인트라넷에서 고친 줄을 덮는다).
 */
export async function promoteStage(c: PoolConnection, names: MergeNames) {
  const old = `${names.base}_old`;
  await c.query(`CREATE DATABASE IF NOT EXISTS ${q(names.base)} DEFAULT CHARACTER SET utf8mb4`);
  await c.query(`DROP DATABASE IF EXISTS ${q(old)}`);
  await c.query(`CREATE DATABASE ${q(old)} DEFAULT CHARACTER SET utf8mb4`);
  const moves = [
    ...(await tablesOf(c, names.base)).map((x) => `${t(names.base, x)} TO ${t(old, x)}`),
    ...(await tablesOf(c, names.stage)).map((x) => `${t(names.stage, x)} TO ${t(names.base, x)}`),
  ];
  if (moves.length) await c.query(`RENAME TABLE ${moves.join(", ")}`);
  await c.query(`DROP DATABASE IF EXISTS ${q(old)}`);
  await c.query(`DROP DATABASE IF EXISTS ${q(names.stage)}`);
}

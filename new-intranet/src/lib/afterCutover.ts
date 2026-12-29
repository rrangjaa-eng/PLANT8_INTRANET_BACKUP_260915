/**
 * 전환 뒤 한 달.
 *   - 전환 직후 옛 표 사진(<DB>_cutover): 전환 마지막에 뜬다. 「전환 뒤 새 인트라넷에서 바뀐 것」 = 사진과 지금(운영 DB)의 차이.
 *     예전 인트라넷으로 되돌아가야 할 때 이 목록(엑셀)을 보고 예전 인트라넷에 다시 입력한다(README 「전환 뒤 되돌리기」).
 *   - 전환에 사용한 예전 인트라넷 자료(<DB>_aws_new, 걸러 받은 덤프 그대로): 전환 뒤에도 남겨 두고, 예전 서버가 새 자료를 보내면
 *     그 자료(<DB>_old_input)와 견준다. 다르면 「전환 뒤 예전 인트라넷에 입력이 있음」(감시).
 *   - 한 달 뒤 정리(가져오기 작업 CLOSE_ROLLBACK=1)가 이 DB들을 지운다.
 * 견주기는 diffTables 한 곳이다(두 쓰임이 같은 규칙: 기본 키로 줄을 맞추고, 칸 값은 글자 대소문자·끝 공백까지 구분).
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { one, pool, type Db } from "./db";
import { isHiddenCol, isLegacyTable, isLocalOnlyCol, isMoneyCol, LEGACY_MONEY, legacyColLabel, legacyLabel } from "./legacyTables";
import { getCutover, getSyncState, syncHealth, syncPaceOf } from "./cutover";
import { sqlMoney, won } from "./money";
import { showStamp } from "./dates";
import { awsSql, cafe24Sql, type OriginTable } from "./origin";

/** 가져오기·전환이 쓰는 DB 이름(한 곳). live = 운영 DB */
export function syncDbs(live: string) {
  return {
    live,
    /** 바뀐 것만 가져오기의 지난 기준 */
    base: `${live}_aws`,
    /** 이번 덤프를 걸러 받은 곳. 전환 뒤에는 「전환에 사용한 예전 인트라넷 자료」로 한 달 남는다 */
    stage: `${live}_aws_new`,
    /** 전환 직후 옛 표 사진 */
    snapshot: `${live}_cutover`,
    /** 전환 뒤 예전 서버가 보낸 자료 가운데 비교를 마친 가장 새 것(화면·엑셀이 본다) */
    oldInput: `${live}_old_input`,
    /** 덤프를 받는 동안만 쓰는 곳. 다 받아 확인한 뒤 위 이름으로 옮긴다(sync-job.ts receiveDump) */
    recv: `${live}_recv`,
  };
}
/** 표를 한꺼번에 옮기는 동안 앞 자료를 잠깐 두는 DB(scripts/syncMerge.ts moveDb). 도중에 끊기면 남는다 */
export const moveTemp = (to: string) => `${to}_old`;
/**
 * 운영 DB 곁에 생길 수 있는 예전 자료 사본 DB 이름 전부(한 곳): 위 이름들, 옮기는 동안의 임시 이름, 옛 버전이 덤프를 받던 _old_input_new.
 * 한 달 뒤 정리(sync-job.ts)와 deploy/stop-sync.sh CLOSE_DBS(시험이 같은지 봄), DB 를 되살린 뒤(afterRestore.ts)가 이것을 지운다. keep: 남길 것
 */
export function copyDbs(live: string, keep: string[] = []): string[] {
  const { live: _, ...copies } = syncDbs(live);
  return [...Object.values(copies).flatMap((n) => [n, moveTemp(n)]), `${live}_old_input_new`].filter((n) => !keep.includes(n));
}
/** 지금 연결의 DB 이름(운영 DB). 이름을 환경 변수에서 따로 읽지 않는다 */
export async function liveDb(db: Db = pool()): Promise<string> {
  return String((await one<{ d: string }>("SELECT DATABASE() d", [], db))?.d ?? "");
}

const q = (s: string) => "`" + s.replace(/`/g, "``") + "`";
const t = (db: string, table: string) => `${q(db)}.${q(table)}`;
async function list<T>(db: Db | PoolConnection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await db.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}

export async function dbExists(name: string, db: Db = pool()): Promise<boolean> {
  return (await list(db, "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [name])).length > 0;
}
/**
 * 비교 기준 DB(base·stage·oldInput)가 온전한가를 정하는 한 곳: 그 DB 안의 표시 표(app_dump_ref)에 적힌 덤프 이름.
 * 다 받아 원본 지문과 맞은 뒤에만 적고(sync-job.ts receiveDump) 표와 함께 옮겨지므로, 표시가 있으면 그 덤프를 온전히 받은 것이다.
 * DB 가 없거나 표시가 없으면(받다 만 것, 이 표시가 없던 버전이 만든 것) null: 가져오기 작업이 그 덤프로 다시 만든다(ensureDump).
 */
const DUMP_MARK = "app_dump_ref";
export async function dumpRefOf(name: string, db: Db = pool()): Promise<string | null> {
  const has = await list(db, "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?", [name, DUMP_MARK]);
  if (!has.length) return null;
  return (await list<{ ref: string }>(db, `SELECT ref FROM ${t(name, DUMP_MARK)}`))[0]?.ref ?? null;
}
export async function markDump(name: string, ref: string, db: Db = pool()) {
  await db.query(`CREATE TABLE ${t(name, DUMP_MARK)} (ref VARCHAR(100) NOT NULL PRIMARY KEY)`);
  await db.query(`INSERT INTO ${t(name, DUMP_MARK)} (ref) VALUES (?)`, [ref]);
}
/** 그 DB의 옛 표 이름(가나다 순) */
export async function legacyTablesOf(dbName: string, db: Db = pool()): Promise<string[]> {
  const r = await list<{ n: string }>(
    db,
    "SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [dbName],
  );
  return r.map((x) => x.n).filter(isLegacyTable);
}
async function columnsOf(dbName: string, table: string, db: Db): Promise<{ name: string; pk: boolean }[]> {
  const r = await list<{ n: string; k: string }>(
    db,
    "SELECT COLUMN_NAME n, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
    [dbName, table],
  );
  return r.map((x) => ({ name: x.n, pk: x.k === "PRI" }));
}

/** 전환 직후 옛 표 사진을 뜬다(있던 사진은 버린다). 옛 표 수를 돌려준다 */
export async function snapshotLegacy(live: string, snapshot: string, db: Db = pool()): Promise<number> {
  await db.query(`DROP DATABASE IF EXISTS ${q(snapshot)}`);
  await db.query(`CREATE DATABASE ${q(snapshot)} DEFAULT CHARACTER SET utf8mb4`);
  const tables = await legacyTablesOf(live, db);
  for (const n of tables) {
    await db.query(`CREATE TABLE ${t(snapshot, n)} LIKE ${t(live, n)}`);
    await db.query(`INSERT INTO ${t(snapshot, n)} SELECT * FROM ${t(live, n)}`);
  }
  return tables.length;
}

export type DiffKind = "추가" | "수정" | "삭제";
export type Cell = string | null;
export type RowDiff = { kind: DiffKind; key: string; cols: string[]; before: Record<string, Cell> | null; after: Record<string, Cell> | null };
export type TableDiff = {
  table: string;
  label: string;
  added: number;
  changed: number;
  deleted: number;
  /** 기본 키로 줄을 맞출 수 없는 표에 붙는 설명(기본 키가 없거나 다름, 한쪽 DB에만 있음). 이때는 줄 내용 전체로 견준다 */
  note: string | null;
  columns: string[];
  rows: RowDiff[];
};
/** 값을 가린 칸에 보이는 글자 */
export const HIDDEN = "(가림)";
const raw = (v: unknown): Cell => (v === null || v === undefined ? null : Buffer.isBuffer(v) ? v.toString("hex") : String(v));
const cell = (table: string, col: string, v: unknown): Cell => (raw(v) !== null && isHiddenCol(table, col) ? HIDDEN : raw(v));

/**
 * before DB와 after DB의 옛 표를 기본 키로 맞춰 견준다. rowLimit = 표마다 돌려줄 줄 수(null 이면 모두, 0 이면 건수만).
 * 어느 한쪽에만 있는 표는 그 표의 줄이 모두 추가(또는 삭제)된 것으로 센다.
 * 기본 키로 맞출 수 없는 표는 내용이 똑같은 줄끼리 짝지어, 짝 없는 줄을 추가·삭제로 센다(건수만 세면 건수가 같을 때 고친 것을 놓친다).
 * onRow: 줄마다 가리기 전의 값으로 부른다(watchDiff 의 지문). 돌려주는 줄에는 가린 값만 있다.
 */
export async function diffTables(before: string, after: string, rowLimit: number | null = 0, db: Db = pool(), onRow?: (what: unknown[]) => void): Promise<TableDiff[]> {
  const names = [...new Set([...(await legacyTablesOf(before, db)), ...(await legacyTablesOf(after, db))])].sort();
  const out: TableDiff[] = [];
  for (const n of names) {
    const bc = await columnsOf(before, n, db);
    const ac = await columnsOf(after, n, db);
    const base: TableDiff = { table: n, label: legacyLabel(n), added: 0, changed: 0, deleted: 0, note: null, columns: (ac.length ? ac : bc).map((c) => c.name), rows: [] };
    const pk = ac.filter((c) => c.pk).map((c) => c.name);
    const pkB = bc.filter((c) => c.pk).map((c) => c.name);
    if (!pk.length || pk.join() !== pkB.join()) {
      base.note = !bc.length ? "전환 때 없던 목록" : !ac.length ? "지금은 없는 목록" : "번호가 없는 목록이라 수정한 건은 삭제 1·추가 1로 셈";
      const same = (ac.length ? ac : bc).map((c) => c.name).filter((c) => !isLocalOnlyCol(n, c) && (!ac.length || !bc.length || bc.some((b) => b.name === c)));
      const read = async (dbName: string, has: boolean) =>
        (has ? await list<Record<string, unknown>>(db, `SELECT * FROM ${t(dbName, n)}`) : [])
          .map((r) => ({ r, sig: JSON.stringify(same.map((c) => raw(r[c]))) }))
          .sort((x, y) => (x.sig < y.sig ? -1 : x.sig > y.sig ? 1 : 0));
      const [bRows, aRows] = [await read(before, !!bc.length), await read(after, !!ac.length)];
      /** a 의 줄 가운데 b 에 짝이 없는 줄(같은 내용이 여러 번이면 남는 만큼) */
      const unpaired = (a: typeof aRows, b: typeof aRows) => {
        const left = new Map<string, number>();
        for (const x of b) left.set(x.sig, (left.get(x.sig) ?? 0) + 1);
        return a.filter(({ sig }) => {
          const k = left.get(sig) ?? 0;
          if (k) left.set(sig, k - 1);
          return !k;
        });
      };
      const [plus, minus] = [unpaired(aRows, bRows), unpaired(bRows, aRows)];
      for (const x of plus) onRow?.([n, "추가", x.sig]);
      for (const x of minus) onRow?.([n, "삭제", x.sig]);
      base.added = plus.length;
      base.deleted = minus.length;
      if (!plus.length && !minus.length) continue;
      const lim = rowLimit === null ? undefined : rowLimit && Math.max(1, Math.floor(rowLimit));
      const vals = (r: Record<string, unknown>) => Object.fromEntries(Object.keys(r).map((c) => [c, cell(n, c, r[c])]));
      const keyOf = (r: Record<string, unknown>) => (ac.length ? pk : pkB).map((k) => String(r[k] ?? "")).join("·");
      for (const { r } of plus.slice(0, lim)) base.rows.push({ kind: "추가", key: keyOf(r), cols: [], before: null, after: vals(r) });
      for (const { r } of minus.slice(0, lim)) base.rows.push({ kind: "삭제", key: keyOf(r), cols: [], before: vals(r), after: null });
      out.push(base);
      continue;
    }
    const common = ac.map((c) => c.name).filter((c) => bc.some((b) => b.name === c));
    // 로그인만 해도 바뀌는 칸은 견주지 않는다(legacyTables.LOCAL_ONLY_COLS)
    const cmp = common.filter((c) => !pk.includes(c) && !isLocalOnlyCol(n, c));
    const on = pk.map((k) => `a.${q(k)} = b.${q(k)}`).join(" AND ");
    const differs = cmp.length ? `NOT (${cmp.map((c) => `BINARY a.${q(c)} <=> BINARY b.${q(c)}`).join(" AND ")})` : "FALSE";
    const missing = (from: string, other: string) => `FROM ${t(from, n)} a WHERE NOT EXISTS (SELECT 1 FROM ${t(other, n)} b WHERE ${on})`;
    const changedFrom = `FROM ${t(after, n)} a JOIN ${t(before, n)} b ON ${on} WHERE ${differs}`;
    base.added = Number((await list<{ n: number }>(db, `SELECT COUNT(*) n ${missing(after, before)}`))[0]?.n ?? 0);
    base.deleted = Number((await list<{ n: number }>(db, `SELECT COUNT(*) n ${missing(before, after)}`))[0]?.n ?? 0);
    base.changed = Number((await list<{ n: number }>(db, `SELECT COUNT(*) n ${changedFrom}`))[0]?.n ?? 0);
    if (!(base.added + base.deleted + base.changed)) continue;
    if (rowLimit !== 0) {
      const lim = rowLimit === null ? "" : ` LIMIT ${Math.max(1, Math.floor(rowLimit))}`;
      const order = ` ORDER BY ${pk.map((k) => `a.${q(k)}`).join(", ")}`;
      const keyOf = (r: Record<string, unknown>, p: string) => pk.map((k) => String(r[`${p}${k}`] ?? "")).join("·");
      const pick = (r: Record<string, unknown>, cols: string[], p: string) => Object.fromEntries(cols.map((c) => [c, cell(n, c, r[`${p}${c}`])]));
      const bCols = bc.map((c) => c.name);
      const aCols = ac.map((c) => c.name);
      const sel = (cols: string[], alias: string, p: string) => cols.map((c) => `${alias}.${q(c)} AS ${q(p + c)}`).join(", ");
      const real = (r: Record<string, unknown>, cols: string[]) => cols.map((c) => [c, raw(r[`a:${c}`])]);
      for (const r of await list<Record<string, unknown>>(db, `SELECT ${sel(aCols, "a", "a:")} ${missing(after, before)}${order}${lim}`)) {
        onRow?.([n, "추가", keyOf(r, "a:"), real(r, aCols.filter((c) => !isLocalOnlyCol(n, c)))]);
        base.rows.push({ kind: "추가", key: keyOf(r, "a:"), cols: [], before: null, after: pick(r, aCols, "a:") });
      }
      for (const r of await list<Record<string, unknown>>(db, `SELECT ${sel(aCols, "a", "a:")}, ${sel(bCols, "b", "b:")} ${changedFrom}${order}${lim}`)) {
        const cols = cmp.filter((c) => {
          const [x, y] = [r[`b:${c}`], r[`a:${c}`]];
          return !(x === y || (x != null && y != null && String(x) === String(y)));
        });
        onRow?.([n, "수정", keyOf(r, "a:"), real(r, cols)]);
        base.rows.push({ kind: "수정", key: keyOf(r, "a:"), cols, before: pick(r, bCols, "b:"), after: pick(r, aCols, "a:") });
      }
      for (const r of await list<Record<string, unknown>>(db, `SELECT ${sel(bCols, "a", "b:")} ${missing(before, after)}${order}${lim}`)) {
        onRow?.([n, "삭제", keyOf(r, "b:")]);
        base.rows.push({ kind: "삭제", key: keyOf(r, "b:"), cols: [], before: pick(r, bCols, "b:"), after: null });
      }
    }
    out.push(base);
  }
  return out;
}
/**
 * 전환 뒤 감시: 무엇이 달라졌는지 한 줄(note)과 내용 지문(sig). 달라진 것이 없으면 null.
 * 건수가 같아도 다른 줄·다른 값이면 지문이 달라진다. 비밀번호·키처럼 화면에서 가리는 칸도 실제 값으로 지문을 낸다(값은 지문 밖으로 나가지 않는다).
 * 로그인만 해도 바뀌는 칸은 넣지 않는다
 */
export async function watchDiff(before: string, after: string, db: Db = pool()): Promise<{ note: string; sig: string } | null> {
  const h = createHash("sha256");
  const d = await diffTables(before, after, null, db, (what) => h.update(JSON.stringify(what)));
  const note = diffSummary(d);
  if (!note) return null;
  h.update(JSON.stringify(d.map((x) => [x.table, x.added, x.changed, x.deleted])));
  return { note, sig: h.digest("hex") };
}

/** 「프로젝트 추가 1·수정 2, 페이먼트 추가 1」 같은 한 줄(바뀐 것이 없으면 "") */
export function diffSummary(d: TableDiff[]): string {
  return d
    .filter((x) => x.added + x.changed + x.deleted)
    .map((x) => `${x.label} ${[["추가", x.added], ["수정", x.changed], ["삭제", x.deleted]].filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join("·")}`)
    .join(", ");
}
/**
 * 엑셀 칸 하나로: 화면과 같은 표기(금액 쉼표·날짜 점), 앞 0이 있거나 긴 숫자 글자(계좌·전화)는 글자로 남게.
 * 수식처럼 보이는 글자(=·+·-·@ 로 시작)는 앞에 ' 를 붙여 막되, 숫자(음수 포함)에는 붙이지 않는다(「'-281680」처럼 보였다).
 */
export function csvCell(table: string, col: string, v: Cell): string {
  let s = v ?? "";
  if (s && isMoneyCol(table, col) && /^-?[\d,]+(\.\d+)?$/.test(s.trim())) s = won(s);
  else if (/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(s)) s = showStamp(s);
  // 엑셀은 앞 0을 지우고 12자리가 넘는 숫자를 1.2E+13 으로 바꾼다: ="…" 로 적어 글자 그대로 보이게
  if (/^\d+$/.test(s) && ((s.length > 1 && s.startsWith("0")) || s.length >= 12)) return `="${s}"`;
  const num = /^-?[\d,]+(\.\d+)?$/.test(s);
  const safe = !num && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * 「전환 뒤 바뀐 것」 엑셀(CSV). 엑셀이 한글을 바로 읽게 BOM을 붙인다.
 * 자료(표)마다 한 덩어리: 제목 줄 → 머리 줄(구분·번호·바뀐 칸·칸 한글 이름들) → 한 건에 한 줄(수정은 전환 직후·지금 두 줄).
 * 예전에는 칸 하나가 한 줄이라 한 건이 20~30줄로 흩어졌고, 칸 이름이 DB 이름이었다. 예전 인트라넷에 다시 입력할 때 화면처럼 읽힌다.
 */
export function diffCsv(d: TableDiff[], note?: string): string {
  const line = (cells: string[]) => cells.join(",");
  const plain = (v: string) => csvCell("", "", v);
  const out: string[] = note ? [plain(note)] : [];
  for (const x of d) {
    if (out.length) out.push("");
    const counts = [["추가", x.added], ["수정", x.changed], ["삭제", x.deleted]].filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(" ·");
    out.push(line([plain(x.label), plain(counts), plain(x.note ?? "")]));
    if (!x.rows.length) continue;
    const cols = x.columns;
    out.push(line(["구분", "번호", "바뀐 칸", ...cols.map((c) => legacyColLabel(x.table, c))].map(plain)));
    const row = (kind: string, r: RowDiff, vals: Record<string, Cell> | null) =>
      line([plain(kind), plain(r.key), plain(r.cols.map((c) => legacyColLabel(x.table, c)).join(",")), ...cols.map((c) => csvCell(x.table, c, vals?.[c] ?? null))]);
    for (const r of x.rows) {
      if (r.kind === "수정") out.push(row("수정 (전환 직후)", r, r.before), row("수정 (지금)", r, r.after));
      else out.push(row(r.kind, r, r.kind === "추가" ? r.after : r.before));
    }
  }
  return "\uFEFF" + out.join("\r\n") + "\r\n";
}

/* ───── 전환 대조표 ───── */

export type Totals = { n: number; sums: { label: string; v: number }[] };
export type ReportRow = {
  table: string;
  label: string;
  /** 전환에 사용한 예전 인트라넷 자료 */
  before: Totals;
  /** 전환 뒤 옛 표 전체 */
  after: Totals;
  /** 전환 뒤 옛 표 가운데 예전 인트라넷에서 온 줄 / cafe24 인트라넷(2025·2026) 자료 줄 (출처를 가를 수 있는 표만) */
  afterOld: Totals | null;
  cafe24: Totals | null;
};
export type CutoverReport = { at: string; ref: string; rows: ReportRow[]; notes: string[] };
const ORIGIN: Record<string, { tbl: OriginTable; col: string }> = {
  fone_project: { tbl: "fone_project", col: "pro_num" },
  QUOTATION_LINE: { tbl: "QUOTATION_LINE", col: "num" },
  QUOTATION_PAYMENT: { tbl: "QUOTATION_PAYMENT", col: "num" },
  CARD_USED: { tbl: "CARD_USED", col: "num" },
};
async function totals(dbName: string, table: string, where: string | null, db: Db): Promise<Totals> {
  const money = LEGACY_MONEY[table] ?? [];
  const cols = await columnsOf(dbName, table, db);
  const has = (c: string) => cols.some((x) => x.name === c);
  const exprs = ["COUNT(*) n", ...money.map((m, i) => (has(m.col) ? `COALESCE(SUM(${sqlMoney(q(m.col))}), 0) s${i}` : `0 s${i}`))];
  const [r] = await list<Record<string, unknown>>(db, `SELECT ${exprs.join(", ")} FROM ${t(dbName, table)}${where ? ` WHERE ${where}` : ""}`);
  return { n: Number(r?.n ?? 0), sums: money.map((m, i) => ({ label: m.label, v: Number(r?.[`s${i}`] ?? 0) })) };
}
/** 전환에 사용한 예전 인트라넷 자료(before)와 전환 뒤 운영 DB(live)의 옛 표 표별 건수·금액 합계 */
export async function cutoverReport(before: string, live: string, ref: string, at: string, notes: string[], db: Db = pool()): Promise<CutoverReport> {
  const names = [...new Set([...(await legacyTablesOf(before, db)), ...(await legacyTablesOf(live, db))])].sort();
  const rows: ReportRow[] = [];
  const empty: Totals = { n: 0, sums: [] };
  const tablesBefore = new Set(await legacyTablesOf(before, db));
  const tablesLive = new Set(await legacyTablesOf(live, db));
  for (const n of names) {
    // 출처 가르기: 번호 기록이 있는 표(ORIGIN)는 그 기록으로. 나머지(직원·업체·클라이언트 등 cafe24 인트라넷 자료가 「없는 것만 추가」한 표)는
    // 전환에 사용한 예전 자료에 같은 기본 키가 있는지로 가른다. 전환 직후 옛 표에는 예전 자료와 cafe24 인트라넷 자료만 있기 때문이다(시험 입력은 전환이 지운다)
    const o = ORIGIN[n];
    let split: [string, string] | null = null;
    if (o) split = [awsSql(o.tbl, q(o.col), live), cafe24Sql(o.tbl, q(o.col), live)];
    else if (tablesBefore.has(n) && tablesLive.has(n)) {
      const pkLive = (await columnsOf(live, n, db)).filter((c) => c.pk).map((c) => c.name);
      const pkBefore = (await columnsOf(before, n, db)).filter((c) => c.pk).map((c) => c.name);
      if (pkLive.length === 1 && pkBefore.join() === pkLive.join()) {
        const k = q(pkLive[0]);
        const inBefore = `${k} IN (SELECT ${k} FROM ${t(before, n)})`;
        split = [inBefore, `NOT (${inBefore})`];
      }
    }
    rows.push({
      table: n,
      label: legacyLabel(n),
      before: tablesBefore.has(n) ? await totals(before, n, null, db) : empty,
      after: tablesLive.has(n) ? await totals(live, n, null, db) : empty,
      afterOld: split ? await totals(live, n, split[0], db) : null,
      cafe24: split ? await totals(live, n, split[1], db) : null,
    });
  }
  return { at, ref, rows, notes };
}

/* ───── 설정 화면 「전환 뒤 바뀐 것」과 엑셀이 함께 쓴다 ───── */

/** live = 전환 뒤 새 인트라넷에서 바뀐 것(전환 직후 사진 → 지금), old = 전환 뒤 예전 인트라넷에 들어온 것(전환에 쓴 자료 → 예전 쪽 가장 새 자료) */
export type AfterPart = "live" | "old";
export const AFTER_PART_LABEL: Record<AfterPart, string> = { live: "전환 뒤 새 인트라넷에서 바뀐 것", old: "전환 뒤 예전 인트라넷에 들어온 것" };
/** 견줄 두 자료가 온전하지 않거나 화면에 적힌 비교 결과와 다른 덤프일 때(비교를 마무리하는 중이거나 운영 DB 만 되살린 때) */
export const oldApart = (next: string) => `비교할 자료를 다시 준비하고 있습니다. ${next} 뒤에 새로고침해 주세요. 계속 이러면 예전 인트라넷 자료 파일이 이미 삭제된 것이니 시스템 담당에게 문의해 주세요.`;
export async function afterCutoverDiff(part: AfterPart, rowLimit: number | null): Promise<{ diff: TableDiff[] } | { why: string }> {
  const names = syncDbs(await liveDb());
  if (part === "live") {
    if (!(await dbExists(names.snapshot))) return { why: "전환 직후 사진이 없습니다(전환 전이거나, 한 달 뒤 정리로 삭제했습니다)." };
    return { diff: await diffTables(names.snapshot, names.live, rowLimit) };
  }
  const [cut, st] = [await getCutover(), await getSyncState()];
  if (cut?.status !== "done" || cut.closed_at) return { why: "전환에 사용한 예전 인트라넷 자료가 없습니다(전환 전이거나, 한 달 뒤 정리로 삭제했습니다)." };
  if (!st?.old_watched_ref) return { why: "전환 뒤 예전 인트라넷에서 온 새 자료가 없습니다." };
  // 온전히 받은 것끼리, 화면에 적힌 비교 결과(old_watched_ref)와 같은 덤프일 때만 보인다. 반쯤 받은 것과 견주면 있던 자료가 모두 새 입력처럼 보인다.
  // 읽는 사이 바뀌었으면 두 자료가 섞였을 수 있어 이것도 보이지 않는다
  const whole = async () =>
    !!cut.dump_ref && (await dumpRefOf(names.stage)) === cut.dump_ref && (await dumpRefOf(names.oldInput)) === st.old_watched_ref && (await getSyncState())?.old_watched_ref === st.old_watched_ref;
  const apart = async () => ({ why: oldApart(syncPaceOf(cut, st, await syncHealth()).next) });
  if (!(await whole())) return apart();
  const diff = await diffTables(names.stage, names.oldInput, rowLimit);
  return (await whole()) ? { diff } : apart();
}

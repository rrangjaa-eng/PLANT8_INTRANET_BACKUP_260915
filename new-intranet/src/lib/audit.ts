/**
 * 변경 기록. 저장 처리(서버)에서 누가·언제·무엇을·어떻게 바꿨는지 app_audit_log 에 남긴다.
 * 옛 인트라넷에는 이런 기록이 없어 누가 지웠는지·고쳤는지 알 길이 없었다.
 * 기록을 남기지 못해도 본래 저장은 그대로 끝나게 한다(오류는 서버 로그에만).
 *
 * 남기는 규칙 (2026-12-17 사용자 결정):
 *   - 비밀번호 칸은 값을 남기지 않는다(SECRET). 계좌 칸(이름에 account 가 들어간 칸)은 숫자 끝 4자리만 남긴다(maskAccountNo). 열람 기록의 메모에는 업체 검색어가 들어가므로 그 안의 긴 숫자도 가린다(maskNumbersIn).
 *   - 지운 자료는 잘리지 않게 통째로 남긴다(기록만으로 되살릴 수 있게). 추가·수정은 화면에 보일 만큼(MAX_VALUE)만.
 *   - 계좌가 보이는 화면(업체 목록·업체 수정)을 열거나 페이먼트를 인쇄하면 「열람」으로 남긴다(auditView).
 *   - 보관: 열람은 1년, 그 밖의 기록은 5년. 지난 것은 로그인할 때 지운다(pruneAudit, KEEP).
 */
import { exec, nowKst, one, rows, txGone, type Db, pool } from "./db";
import { likeOf, orderSql, sqlText, type Sort } from "./sort";
import { errorSummary, logError } from "./log";
import { parseDetail } from "./auditLabels";
import { maskAccountNo, maskNumbersIn } from "./bankAccount";
import { restoreHeld } from "./restoreHold";

export type AuditKind = "project" | "line" | "payment" | "card" | "cardMaster" | "client" | "partner" | "member" | "setting" | "category" | "reserve" | "login";
type Actor = { neo_id: string; neo_name?: string | null };
type RowLike = object | null | undefined;

/** 값을 남기지 않는 칸 (비밀번호) */
const SECRET = new Set(["neo_pass", "pass_hash", "smtpPass", "pass"]);
/** 전후 비교에서 빼는 칸: 저장할 때마다 바뀌는 시각 등 */
/* pass_ver: 비밀번호가 바뀌었는지 가리는 화면 지문용 값(repo/members PASS_VER). 비밀번호를 바꾼 사실은 note 로 남긴다 */
const NOISE = new Set(["pass_ver", "app_date", "modi_date", "enter_date", "updated_at", "write_date", "wdate"]);
/** 저장된 칸이 아니라 화면에 보이려고 읽을 때 만든 글자(repo/lines LINE_COLS). 업체를 고치면 한 번 고친 것이 두 칸 바뀐 것으로 남았다 */
const SHOWN = new Set(["company_text", "remark_text"]);
const MAX_VALUE = 500;
/** 계좌 칸: 업체 account_number, 페이먼트 pay_account·body_account, 나눈 계좌 account_no 등. 새 칸도 이름에 account 가 있으면 저절로 가린다 */
export const isAccountKey = (k: string) => /account/i.test(k);
/** 열람 기록 이름 */
export const VIEW_ACTION = "열람";
/** 보관 기간(년). 열람만 1년, 나머지 기록은 5년 */
export const KEEP = { viewYears: 1, otherYears: 5 } as const;

const text = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const full = (v: unknown): string => text(v).trim();
const cut = (s: string) => (s.length > MAX_VALUE ? s.slice(0, MAX_VALUE) + "…" : s);
/** 기록에 적을 값: 계좌 칸은 끝 4자리만 */
const safe = (k: string, s: string) => (isAccountKey(k) ? maskAccountNo(s) : s);

/** 바뀐 칸만: { 칸: [전, 후] } */
export function diffRows(before: RowLike, after: RowLike): Record<string, [string, string]> {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const out: Record<string, [string, string]> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (NOISE.has(k) || SHOWN.has(k)) continue;
    // 비교는 전체 글자로 한다 (보여 줄 때만 줄인다). 줄인 앞부분이 같으면 뒤쪽이 바뀐 것이다
    if (full(b[k]) === full(a[k])) continue;
    if (SECRET.has(k)) {
      out[k] = ["(가림)", "(바꿈)"];
      continue;
    }
    const x = cut(safe(k, full(b[k]))), y = cut(safe(k, full(a[k])));
    out[k] = [x, x !== y ? y : isAccountKey(k) ? `${y} (가린 자리가 바뀜)` : `${y} (${MAX_VALUE}자 뒤쪽이 바뀜)`];
  }
  return out;
}

/**
 * 값이 있는 칸만: { 칸: 값 } (추가·삭제 때 그 자료의 내용).
 * whole: 지운 자료는 원문 그대로 남긴다. 자르거나 앞뒤 빈칸을 지우지 않고, 등록 시각도 남기고, 빈 글자("")는 값 없음(NULL)과 구분되게 남긴다
 */
export function valuesOf(row: RowLike, whole = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((row ?? {}) as Record<string, unknown>)) {
    if (SECRET.has(k) || SHOWN.has(k)) continue;
    if (whole) {
      if (v !== null && v !== undefined) out[k] = safe(k, text(v));
      continue;
    }
    if (NOISE.has(k)) continue;
    const s = safe(k, full(v));
    if (s) out[k] = cut(s);
  }
  return out;
}

/**
 * 이미 적힌 기록 한 건의 계좌 칸을 가린다(규칙이 생기기 전 기록, 2026-12-17 사용자 결정: 기존 기록도 가림).
 * 바뀐 것이 없으면 null. maskStoredAccounts 가 한 번 돌린다.
 */
export function maskDetail(detail: string | null): string | null {
  if (!detail) return null;
  let d: { changes?: Record<string, [string, string]>; values?: Record<string, string> };
  try {
    d = JSON.parse(detail);
  } catch {
    return null;
  }
  if (!d || typeof d !== "object") return null;
  let hit = false;
  for (const [k, pair] of Object.entries(d.changes ?? {}))
    if (isAccountKey(k) && Array.isArray(pair)) {
      const next = pair.map((x) => maskAccountNo(String(x ?? ""))) as [string, string];
      if (next[0] !== pair[0] || next[1] !== pair[1]) (d.changes![k] = next, hit = true);
    }
  for (const [k, v] of Object.entries(d.values ?? {}))
    if (isAccountKey(k) && typeof v === "string" && maskAccountNo(v) !== v) (d.values![k] = maskAccountNo(v), hit = true);
  return hit ? JSON.stringify(d) : null;
}

type Raw = { query: (sql: string, params?: unknown[]) => Promise<unknown> };
/** 이미 적힌 기록 전부의 계좌 칸을 가린다. 돌려주는 값 = 고친 건수. 표 맞추기(schema DATA_STEPS)가 한 번만 부른다 */
export async function maskStoredAccounts(c: Raw): Promise<number> {
  let last = 0, fixed = 0;
  for (;;) {
    const [list] = (await c.query(
      "SELECT id, detail FROM app_audit_log WHERE id > ? AND detail LIKE '%account%' ORDER BY id LIMIT 500",
      [last],
    )) as [{ id: number; detail: string | null }[]];
    if (!list.length) return fixed;
    for (const r of list) {
      last = Number(r.id);
      const next = maskDetail(r.detail);
      if (next) (await c.query("UPDATE app_audit_log SET detail = ? WHERE id = ?", [next, r.id]), fixed++);
    }
  }
}

/** 이미 적힌 열람 기록의 메모(업체 검색어)에 남은 계좌번호를 가린다. 돌려주는 값 = 고친 건수. 표 맞추기(schema DATA_STEPS)가 한 번만 부른다 */
export async function maskStoredViewNotes(c: Raw): Promise<number> {
  const [list] = (await c.query("SELECT id, detail FROM app_audit_log WHERE action = ? AND detail LIKE '%검색어%'", [VIEW_ACTION])) as [{ id: number; detail: string }[]];
  let fixed = 0;
  for (const r of list) {
    const { note } = parseDetail(r.detail);
    if (!note || maskNumbersIn(note) === note) continue;
    await c.query("UPDATE app_audit_log SET detail = ? WHERE id = ?", [JSON.stringify({ note: maskNumbersIn(note) }), r.id]);
    fixed++;
  }
  return fixed;
}

export type AuditEntry = {
  kind: AuditKind;
  action: string;
  num?: number | null;
  pro?: number | null;
  title: string;
  /** 수정: before + after → 바뀐 칸만. 추가: after만. 삭제: before만 */
  before?: RowLike;
  after?: RowLike;
  note?: string;
};

/**
 * 기록 한 건. 수정인데 바뀐 칸이 없으면 남기지 않는다(false).
 * db 를 넘기면 그 트랜잭션 안에서 쓴다(본 작업이 취소되면 기록도 함께 취소).
 */
export async function audit(actor: Actor, e: AuditEntry, db: Db = pool()): Promise<boolean> {
  try {
    let detail: Record<string, unknown> | null = null;
    if (e.before && e.after) {
      const changes = diffRows(e.before, e.after);
      if (!Object.keys(changes).length && !e.note) return false;
      detail = { changes };
    } else if (e.after) detail = { values: valuesOf(e.after) };
    else if (e.before) detail = { values: valuesOf(e.before, true) };
    // 함께 지운 것·제외한 것의 번호 목록이 들어가므로 자르지 않는다(detail 은 MEDIUMTEXT). 예전엔 1,000자에서 잘려 뒤쪽 번호가 사라졌다
    if (e.note) detail = { ...(detail ?? {}), note: e.note };
    await exec(
      `INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        nowKst(), (actor.neo_id || "-").slice(0, 45), (actor.neo_name ?? "").slice(0, 45) || null, e.kind, e.action.slice(0, 20),
        e.num || null, e.pro || null, (e.title || "").slice(0, 255), detail ? JSON.stringify(detail) : null,
      ],
      db,
    );
    return true;
  } catch (err) {
    // 본 저장의 트랜잭션까지 되돌려진 오류를 삼키면 저장이 사라졌는데 저장됐다고 알린다: 다시 던져 db.tx 가 다시 하거나 알리게 한다
    if (db !== pool() && txGone(err)) throw err;
    logError("audit", "변경 기록을 남기지 못함", err);
    // 기록을 남기지 못한 사실만이라도 남긴다 (관리팀이 변경 기록 화면에서 「기록 실패」로 본다)
    try {
      await exec(
        "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?,?,?,?,?,?,?,?,?)",
        [
          nowKst(), (actor.neo_id || "-").slice(0, 45), (actor.neo_name ?? "").slice(0, 45) || null, e.kind, "기록 실패", e.num || null, e.pro || null,
          (e.title || "").slice(0, 255), JSON.stringify({ note: `「${e.action}」 작업은 처리됐지만 그 내용을 기록하지 못했습니다. (${errorSummary(err).slice(0, 300)})` }),
        ],
        db,
      );
    } catch (e) {
      if (db !== pool() && txGone(e)) throw e;
      /* DB가 아예 닿지 않는 경우: 서버 로그에만 남는다 */
    }
    return false;
  }
}

/** 같은 사람이 같은 것을 이 시간 안에 다시 열면 한 줄로 본다(쪽 넘기기·새로 고침마다 쌓이지 않게) */
const VIEW_SAME_MIN = 10;

/**
 * 계좌가 보이는 화면을 열거나 인쇄한 기록(「열람」). 1년 보관.
 * 남기지 못해도 화면은 그대로 보인다(audit 와 같음). 같은 사람·종류·번호·메모가 10분 안에 또 오면 남기지 않는다.
 */
export async function auditView(actor: Actor, e: { kind: AuditKind; num?: number | null; pro?: number | null; title: string; note?: string }, db: Db = pool()): Promise<boolean> {
  try {
    // DB 를 되살리는 동안 DB 에 적은 것은 곧 사라진다: 로그인과 같이 서버 로그에만 남긴다
    if (await restoreHeld(undefined, db)) {
      console.log(`[audit] 되살리는 중 열람 ${actor.neo_id || "-"} ${e.kind} ${e.num ?? ""}`.trim());
      return false;
    }
    const now = nowKst();
    const note = maskNumbersIn((e.note ?? "").slice(0, 1000));
    const dup = await one(
      `SELECT 1 FROM app_audit_log WHERE actor_id = ? AND action = ? AND kind = ? AND target_num <=> ? AND created_at >= DATE_SUB(?, INTERVAL ${VIEW_SAME_MIN} MINUTE)
         AND detail <=> ? LIMIT 1`,
      [actor.neo_id || "-", VIEW_ACTION, e.kind, e.num || null, now, note ? JSON.stringify({ note }) : null],
      db,
    );
    if (dup) return false;
    return await audit(actor, { kind: e.kind, action: VIEW_ACTION, num: e.num, pro: e.pro, title: e.title, note: note || undefined }, db);
  } catch (err) {
    logError("audit", "열람 기록 실패", err);
    return false;
  }
}

/**
 * 보관 기간이 지난 기록을 지운다(KEEP). 돌려주는 값 = 지운 건수. 로그인할 때마다 부른다(지난 것이 없으면 색인만 보고 끝난다).
 * 한 번에 많이 지우다 로그인이 늦어지지 않게 회마다 2,000건까지만.
 */
export async function pruneAudit(db: Db = pool()): Promise<number> {
  const now = nowKst();
  const a = await exec(`DELETE FROM app_audit_log WHERE action = ? AND created_at < DATE_SUB(?, INTERVAL ${KEEP.viewYears} YEAR) LIMIT 2000`, [VIEW_ACTION, now], db);
  const b = await exec(`DELETE FROM app_audit_log WHERE created_at < DATE_SUB(?, INTERVAL ${KEEP.otherYears} YEAR) LIMIT 2000`, [now], db);
  return a.affectedRows + b.affectedRows;
}

export type AuditRow = {
  id: number;
  created_at: string;
  actor_id: string;
  actor_name: string | null;
  kind: string;
  action: string;
  target_num: number | null;
  pro_num: number | null;
  title: string;
  detail: string | null;
  /** 딸린 프로젝트의 지금 이름 ("[26001] 행사명"). 프로젝트가 지워졌으면 null */
  project_name?: string | null;
};

export type AuditFilter = { kind?: string; action?: string; actor?: string; q?: string; from?: string; to?: string; pro?: number; num?: number; /** 로그인 기록과 열람 기록을 뺀다(변경 기록 화면의 「전체」) */ routineOff?: boolean };

function where(f: AuditFilter) {
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  if (f.kind) (w.push("kind = ?"), p.push(f.kind));
  else if (f.routineOff) (w.push("kind <> 'login' AND action <> ?"), p.push(VIEW_ACTION));
  if (f.action) (w.push("action = ?"), p.push(f.action));
  if (f.actor) (w.push("actor_id = ?"), p.push(f.actor));
  if (f.pro) (w.push("pro_num = ?"), p.push(f.pro));
  if (f.num) (w.push("target_num = ?"), p.push(f.num));
  if (f.q) (w.push("(title LIKE ? OR detail LIKE ?)"), p.push(likeOf(f.q), likeOf(f.q)));
  // 기간을 거꾸로 넣었으면 바꿔서 찾는다
  const [from, to] = f.from && f.to && f.from > f.to ? [f.to, f.from] : [f.from, f.to];
  if (from) (w.push("created_at >= ?"), p.push(`${from} 00:00:00`));
  if (to) (w.push("created_at <= ?"), p.push(`${to} 23:59:59`));
  return { sql: w.join(" AND "), params: p };
}

export const AUDIT_SORT: Record<string, string> = {
  at: "id",
  actor: `COALESCE(${sqlText("actor_name")}, actor_id)`,
  kind: "kind",
  action: sqlText("action"),
};

/** kindOrder: 종류를 화면 이름(한글) 차례로 정렬하려고 넘기는 종류 코드 목록 */
export async function listAudit(f: AuditFilter, offset: number, limit: number, sort?: Sort, kindOrder: string[] = []): Promise<{ list: AuditRow[]; total: number }> {
  const w = where(f);
  const kinds = kindOrder.filter((k) => /^[a-z0-9_]+$/i.test(k));
  const cols = kinds.length ? { ...AUDIT_SORT, kind: `NULLIF(FIELD(kind, ${kinds.map((k) => `'${k}'`).join(", ")}), 0) ;; kind` } : AUDIT_SORT;
  const list = await rows<AuditRow>(`SELECT a.*, (SELECT p.project_name FROM fone_project p WHERE p.pro_num = a.pro_num) project_name FROM app_audit_log a WHERE ${w.sql} ORDER BY ${orderSql(sort, cols, "id DESC")} LIMIT ?, ?`, [...w.params, offset, limit]);
  const total = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM app_audit_log WHERE ${w.sql}`, w.params))?.n ?? 0);
  return { list, total };
}

/** 기록에 나온 사람 (검색 칸) */
export async function auditActors(): Promise<{ actor_id: string; actor_name: string | null }[]> {
  return rows("SELECT actor_id, MAX(actor_name) actor_name FROM app_audit_log GROUP BY actor_id ORDER BY actor_name");
}

/** 「이 프로젝트 기록만」 안내에 쓸 프로젝트 이름. 지워진 프로젝트면 null */
export async function auditProjectName(proNum: number): Promise<string | null> {
  return (await one<{ project_name: string | null }>("SELECT project_name FROM fone_project WHERE pro_num = ?", [proNum]))?.project_name ?? null;
}

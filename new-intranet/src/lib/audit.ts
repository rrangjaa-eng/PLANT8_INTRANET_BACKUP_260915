/**
 * 변경 기록. 저장 처리(서버)에서 누가·언제·무엇을·어떻게 바꿨는지 app_audit_log 에 남긴다.
 * 옛 인트라넷에는 이런 기록이 없어 누가 지웠는지·고쳤는지 알 길이 없었다.
 * 기록을 남기지 못해도 본래 저장은 그대로 끝나게 한다(오류는 서버 로그에만).
 */
import { exec, nowKst, one, rows, type Db, pool } from "./db";
import { likeOf, orderSql, type Sort } from "./sort";
import { errorSummary, logError } from "./log";

export type AuditKind = "project" | "line" | "payment" | "card" | "cardMaster" | "client" | "partner" | "member" | "setting" | "category" | "login";
type Actor = { neo_id: string; neo_name?: string | null };
type RowLike = object | null | undefined;

/** 값을 남기지 않는 칸 (비밀번호) */
const SECRET = new Set(["neo_pass", "pass_hash", "smtpPass", "pass"]);
/** 전후 비교에서 빼는 칸: 저장할 때마다 바뀌는 시각 등 */
const NOISE = new Set(["app_date", "modi_date", "enter_date", "updated_at", "write_date", "wdate"]);
const MAX_VALUE = 500;

const full = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).trim();
const show = (v: unknown): string => {
  const s = full(v);
  return s.length > MAX_VALUE ? s.slice(0, MAX_VALUE) + "…" : s;
};

/** 바뀐 칸만: { 칸: [전, 후] } */
export function diffRows(before: RowLike, after: RowLike): Record<string, [string, string]> {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const out: Record<string, [string, string]> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (NOISE.has(k)) continue;
    // 비교는 전체 글자로 한다 (보여 줄 때만 줄인다). 줄인 앞부분이 같으면 뒤쪽이 바뀐 것이다
    if (full(b[k]) === full(a[k])) continue;
    const x = show(b[k]).trim(), y = show(a[k]).trim();
    out[k] = SECRET.has(k) ? ["(가림)", "(바꿈)"] : [x, x === y ? `${y} (${MAX_VALUE}자 뒤쪽이 바뀜)` : y];
  }
  return out;
}

/** 값이 있는 칸만: { 칸: 값 } (추가·삭제 때 그 자료의 내용) */
export function valuesOf(row: RowLike): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((row ?? {}) as Record<string, unknown>)) {
    if (SECRET.has(k) || NOISE.has(k)) continue;
    const s = show(v).trim();
    if (s) out[k] = s;
  }
  return out;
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
    else if (e.before) detail = { values: valuesOf(e.before) };
    if (e.note) detail = { ...(detail ?? {}), note: e.note.slice(0, 1000) };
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
    } catch {
      /* DB가 아예 닿지 않는 경우: 서버 로그에만 남는다 */
    }
    return false;
  }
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

export type AuditFilter = { kind?: string; action?: string; actor?: string; q?: string; from?: string; to?: string; pro?: number; num?: number; noLogin?: boolean };

function where(f: AuditFilter) {
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  if (f.kind) (w.push("kind = ?"), p.push(f.kind));
  else if (f.noLogin) w.push("kind <> 'login'");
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
  actor: "COALESCE(NULLIF(TRIM(actor_name), ''), actor_id)",
  kind: "kind",
  action: "NULLIF(TRIM(action), '')",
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

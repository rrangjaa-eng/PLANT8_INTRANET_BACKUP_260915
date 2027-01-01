/**
 * 변경 기록. 저장 처리(서버)에서 누가·언제·무엇을·어떻게 바꿨는지 app_audit_log 에 남긴다.
 * 옛 인트라넷에는 이런 기록이 없어 누가 지웠는지·고쳤는지 알 길이 없었다.
 * 기록을 남기지 못해도 본래 저장은 그대로 끝나게 한다(오류는 서버 로그에만).
 *
 * 남기는 규칙 (2026-12-17 사용자 결정):
 *   - 비밀번호 칸은 값을 남기지 않는다(SECRET). 계좌 칸(이름에 account 가 들어간 칸)은 숫자 끝 4자리만 남긴다(maskAccountNo). 열람 기록의 메모에는 업체 검색어가 들어가므로 그 안의 긴 숫자도 가린다(maskNumbersIn).
 *   - 지운 자료는 잘리지 않게 통째로 남긴다(기록만으로 되살릴 수 있게). 추가·수정은 화면에 보일 만큼(MAX_VALUE)만.
 *   - 계좌가 보이는 화면(업체 목록·업체 수정)을 열거나 페이먼트를 인쇄하면 「열람」으로 남긴다(auditView).
 *   - 보관: 열람은 1년, 페이먼트는 증빙과 같은 7년(2026-12-29 결정), 그 밖의 기록은 5년. 지난 것은 로그인할 때 지운다(pruneAudit, KEEP).
 */
import { exec, nowKst, one, rows, snapshot, txGone, type Db, pool } from "./db";
import type { Member } from "./roles";
import { holdMemberRow, holdRole } from "./actorRole";
import { likeOf, orderSql, sqlText, type Sort } from "./sort";
import { errorSummary, logError, logWarn } from "./log";
import { ACTION_LABEL, isDerived, KIND_LABEL, parseDetail, shownDetail } from "./auditLabels";
import { maskAccountNo, maskNumbersIn } from "./bankAccount";
import { FILE_KEEP_YEARS } from "./fileKinds";
import { FILE_NAMES } from "./fileLog";
import { RESTORE_LOST_MARK, restoreHeld } from "./restoreHold";

export type AuditKind = "project" | "line" | "payment" | "card" | "cardMaster" | "client" | "partner" | "member" | "setting" | "category" | "calendar" | "reserve" | "leave" | "login";
type Actor = { neo_id: string; neo_name?: string | null; neo_no?: number };
type RowLike = object | null | undefined;

/** 값을 남기지 않는 칸 (비밀번호) */
const SECRET = new Set(["neo_pass", "pass_hash", "smtpPass", "pass"]);
/** 전후 비교에서 빼는 칸: 저장할 때마다 바뀌는 시각, 사람이 읽을 수 없는 지문(묶인 항목·증빙 파일. 증빙은 올리고 뺄 때 따로 남긴다. 행사 시간은 start_time·end_time 으로 풀어 적는다) 등 */
/* pass_ver: 비밀번호가 바뀌었는지 가리는 화면 지문용 값(repo/members PASS_VER). 비밀번호를 바꾼 사실은 note 로 남긴다 */
const NOISE = new Set(["pass_ver", "body_lines", "body_files", "app_date", "modi_date", "enter_date", "updated_at", "write_date", "wdate"]);
const MAX_VALUE = 500;
/** 자르지 않는 칸: 증빙 파일 이름, 계산서 발행처·메모, 참여 직원(잘리면 무엇이 어떻게 바뀌었는지 알 수 없다) */
const UNCUT = new Set([FILE_NAMES, "invoice_extra", "members"]);
/** 계좌 칸: 업체 account_number, 페이먼트 pay_account·body_account, 나눈 계좌 account_no 등. 새 칸도 이름에 account 가 있으면 저절로 가린다 */
export const isAccountKey = (k: string) => /account/i.test(k);
/** 열람 기록 이름 */
export const VIEW_ACTION = "열람";
/**
 * 있는 직원의 비밀번호를 바꾼 기록의 메모. 값은 남기지 않으므로 이 글이 바꿨다는 유일한 흔적이다.
 * DB 되살리기가 이 글로 「되돌아간 비밀번호」를 찾는다(deploy/common.sh PASS_NOTE. 둘이 같은지와 바꾸는 곳이 모두 쓰는지는 tests/restore-hold.test.ts)
 */
export const PASS_CHANGED_NOTE = "비밀번호를 바꿨습니다(값은 남기지 않음).";
/** 로그인하지 못한 기록의 작업 이름: 비밀번호를 틀림 / 잠긴 계정. 그 아이디를 쓴 적이 있다는 뜻이 아니다(members.idWasUsed) */
export const LOGIN_FAIL = "로그인 실패";
export const LOGIN_LOCKED = "로그인 잠김";
/** 사람이 아니라 앱이 스스로 한 일(자료 가져오기·전환 scripts/sync-job.ts, 보관 기간이 지난 증빙 정리)의 actor_id */
export const SYSTEM_ACTOR = "system";
/** 작업은 처리됐지만 내용을 기록하지 못했을 때의 작업 이름 */
export const LOST_ACTION = "기록 실패";
/** 앱이 스스로 치운 증빙(떨어진 것·보관 기간이 지난 것)의 작업 이름. 사람이 저장한 것도, 페이먼트를 삭제한 것도 아니다(repo/lastEdit 이 뺀다) */
export const FILE_SWEEP_ACTION = "증빙 정리";
/** 회계 원장 대조표 저장의 메모. 종류는 「프로젝트」로 남지만 프로젝트 화면의 내용은 바뀌지 않는다(repo/lastEdit 이 가려낸다) */
export const ledgerNote = (year: number | string) => `${year}년 회계 원장 대조표`;
/** 보관 기간(년). 열람 1년, 페이먼트는 증빙 파일과 같은 기간(파일이 남아 있는 동안 누가 추가·제외했는지도 알 수 있게), 나머지 5년 */
export const KEEP = { viewYears: 1, paymentYears: FILE_KEEP_YEARS, otherYears: 5 } as const;

const text = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const full = (v: unknown): string => text(v).trim();
const cut = (k: string, s: string) => (s.length > MAX_VALUE && !UNCUT.has(k) ? s.slice(0, MAX_VALUE) + "…" : s);
/** 기록에 적을 값: 계좌 칸은 끝 4자리만 */
const safe = (k: string, s: string) => (isAccountKey(k) ? maskAccountNo(s) : s);

/** 바뀐 칸만: { 칸: [전, 후] } */
export function diffRows(before: RowLike, after: RowLike): Record<string, [string, string]> {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const out: Record<string, [string, string]> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (NOISE.has(k)) continue;
    // 비교는 전체 글자로 한다 (보여 줄 때만 줄인다). 줄인 앞부분이 같으면 뒤쪽이 바뀐 것이다
    if (full(b[k]) === full(a[k])) continue;
    if (SECRET.has(k)) {
      out[k] = ["(가림)", "(바꿈)"];
      continue;
    }
    const x = cut(k, safe(k, full(b[k]))), y = cut(k, safe(k, full(a[k])));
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
    if (SECRET.has(k)) continue;
    if (whole) {
      if (v !== null && v !== undefined) out[k] = safe(k, text(v));
      continue;
    }
    if (NOISE.has(k)) continue;
    const s = safe(k, full(v));
    if (s) out[k] = cut(k, s);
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

export { ACTOR_CHANGED, ACTOR_GONE } from "./actorRole";
/**
 * 저장하는 사람의 직원 줄을 저장이 끝날 때까지 잡아 둔다(다른 저장과는 함께 잡을 수 있고, 직원 삭제만 기다린다).
 * 로그인 확인은 저장을 시작하기 전에 한 번뿐이라, 그 뒤 직원이 삭제되면 없는 직원의 기록이 남을 수 있었다.
 * 삭제(repo/members.deleteMember)는 이 잠금이 풀린 뒤 남은 기록을 다시 세므로, 저장이 먼저면 삭제가 막히고 삭제가 먼저면 저장이 취소된다.
 * 트랜잭션 밖(pool)이나 직원이 아닌 작업(가져오기)은 잡지 않는다.
 */
export async function holdActor(actor: Actor, db: Db) {
  if (actor.neo_no && !("getConnection" in db)) await holdMemberRow(actor.neo_no, db);
}
/**
 * 넘겨받은 사람(actor)의 자격이 지금도 같은지 본다. 화면의 저장은 db.tx 가 시작할 때 이미 보지만(actorRole.holdActing),
 * 결재·직원처럼 「누구인가」로 할 수 있는 일이 갈리는 저장은 화면 밖에서 불러도 지키도록 함수 안에서도 부른다
 */
export const holdActorRole = async (actor: Member, db: Db) => {
  if (!("getConnection" in db)) await holdRole(actor, db);
};

/** 교착·연결 끊김이면 DB가 본 저장까지 이미 되돌렸다: 삼키면 저장되지 않은 것을 「저장했습니다」로 알리게 된다. db.tx 가 다시 하거나 알리게 올린다 */
function throwIfUndone(err: unknown, db: Db) {
  if (!("getConnection" in db) && txGone(err)) throw err;
}
/** 화면에 보이려고 읽을 때 만든 칸(isDerived)을 뺀다: 저장하지 않은 값이 「바뀐 칸」으로 남고, 바뀐 것이 없는 저장도 기록된다 */
export const ownCols = (kind: string, row: object) => Object.fromEntries(Object.entries(row).filter(([k]) => !isDerived(kind, k)));
/**
 * DB 를 되살리는 동안에도 받는 두 가지(로그인·열람)는 그 DB 가 통째로 바뀌면서 기록이 함께 사라질 수 있다. 서버 기록에도 한 줄 남긴다
 * (docs/operations.md 「DB 되살리기」). 되살리는 중인지 알 수 없을 때(DB 가 잠깐 없음)도 남긴다. 이름·업체명·계좌는 적지 않는다.
 * 돌려주는 값: 되살리는 중인 것이 확실한가
 */
async function noteWhileRestoring(actor: Actor, e: AuditEntry, db: Db): Promise<boolean> {
  const held = await restoreHeld(undefined, db).catch(() => null);
  if (held !== false) logWarn("audit", `되살리는 중 ${e.kind === "login" ? e.action : `${VIEW_ACTION}(${e.kind})`}: ${actor.neo_id || "-"}${e.num ? ` 번호 ${e.num}` : ""}`);
  return held === true;
}

/**
 * 기록 한 건. 수정인데 바뀐 칸이 없으면 남기지 않는다(false).
 * db 를 넘기면 그 트랜잭션 안에서 쓴다(본 작업이 취소되면 기록도 함께 취소).
 */
export async function audit(actor: Actor, e: AuditEntry, db: Db = pool()): Promise<boolean> {
  // 아래 try 는 기록 오류를 삼키므로, 저장을 취소해야 하는 확인은 그 앞에서 한다
  await holdActor(actor, db);
  if (e.kind === "login" || e.action === VIEW_ACTION) await noteWhileRestoring(actor, e, db);
  return write(actor, e, db);
}
async function write(actor: Actor, e: AuditEntry, db: Db): Promise<boolean> {
  try {
    let detail: Record<string, unknown> | null = null;
    const own = (row: object) => ownCols(e.kind, row);
    if (e.before && e.after) {
      const changes = diffRows(own(e.before), own(e.after));
      if (!Object.keys(changes).length && !e.note) return false;
      detail = { changes };
    } else if (e.after) detail = { values: valuesOf(own(e.after)) };
    else if (e.before) detail = { values: valuesOf(own(e.before), true) };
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
    throwIfUndone(err, db);
    logError("audit", "변경 기록을 남기지 못함", err);
    // 기록을 남기지 못한 사실만이라도 남긴다 (관리팀이 변경 기록 화면에서 「기록 실패」로 본다)
    try {
      await exec(
        "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?,?,?,?,?,?,?,?,?)",
        [
          nowKst(), (actor.neo_id || "-").slice(0, 45), (actor.neo_name ?? "").slice(0, 45) || null, e.kind, LOST_ACTION, e.num || null, e.pro || null,
          (e.title || "").slice(0, 255), JSON.stringify({ note: `「${e.action}」 작업은 처리됐지만 그 내용을 기록하지 못했습니다. (${errorSummary(err).slice(0, 300)})` }),
        ],
        db,
      );
    } catch (again) {
      throwIfUndone(again, db);
      /* DB가 아예 닿지 않는 경우: 서버 로그에만 남는다 */
    }
    return false;
  }
}

/** 같은 사람이 같은 것을 이 시간 안에 다시 열면 한 줄로 본다(쪽 넘기기·새로 고침마다 쌓이지 않게) */
const VIEW_SAME_MIN = 10;

/**
 * 계좌가 보이는 화면을 열거나 인쇄한 기록(「열람」). 1년 보관.
 * 남기지 못해도 화면은 그대로 보인다(audit 와 같음). 같은 사람·종류·번호·프로젝트·메모가 10분 안에 또 오면 남기지 않는다.
 */
export async function auditView(actor: Actor, e: { kind: AuditKind; num?: number | null; pro?: number | null; title: string; note?: string; /** 계좌번호를 파일로 가져간 것처럼 할 때마다 적을 일: 같은 열람이 방금 있었어도 또 적는다 */ each?: boolean }, db: Db = pool()): Promise<boolean> {
  const note = maskNumbersIn((e.note ?? "").slice(0, 1000));
  const entry: AuditEntry = { kind: e.kind, action: VIEW_ACTION, num: e.num, pro: e.pro, title: e.title, note: note || undefined };
  // DB 를 되살리는 동안 DB 에 적은 것은 곧 사라진다: 서버 기록에만 남긴다
  if (await noteWhileRestoring(actor, entry, db)) return false;
  // 앞서 남겼는지 확인하지 못해도(되살리는 동안 DB 가 잠깐 없음 등) 기록은 해 본다: 겹쳐 남는 것이 빠지는 것보다 낫다
  const dup = !e.each && await one(
    `SELECT 1 FROM app_audit_log WHERE actor_id = ? AND action = ? AND kind = ? AND target_num <=> ? AND pro_num <=> ? AND created_at >= DATE_SUB(?, INTERVAL ${VIEW_SAME_MIN} MINUTE)
       AND detail <=> ? LIMIT 1`,
    [actor.neo_id || "-", VIEW_ACTION, e.kind, e.num || null, e.pro || null, nowKst(), note ? JSON.stringify({ note }) : null],
    db,
  ).catch((err) => {
    logError("audit", "앞선 열람 기록을 확인하지 못함", err);
    return undefined;
  });
  return dup ? false : write(actor, entry, db);
}

/**
 * 보관 기간이 지난 기록을 지운다(KEEP). 돌려주는 값 = 지운 건수. 로그인할 때마다 부른다(지난 것이 없으면 색인만 보고 끝난다).
 * 한 번에 많이 지우다 로그인이 늦어지지 않게 회마다 2,000건까지만.
 */
export async function pruneAudit(db: Db = pool()): Promise<number> {
  const now = nowKst();
  const a = await exec(`DELETE FROM app_audit_log WHERE action = ? AND created_at < DATE_SUB(?, INTERVAL ${KEEP.viewYears} YEAR) LIMIT 2000`, [VIEW_ACTION, now], db);
  // 종류를 하나하나 적어 색인(kind, created_at)으로 바로 찾는다: 5~7년 된 페이먼트 기록을 로그인 때마다 훑지 않게
  const old = (kinds: string[], years: number) =>
    exec(`DELETE FROM app_audit_log WHERE kind IN (${kinds.map(() => "?").join(",")}) AND created_at < DATE_SUB(?, INTERVAL ${years} YEAR) LIMIT 2000`, [...kinds, now], db);
  const b = await old(Object.keys(KIND_LABEL).filter((k) => k !== "payment"), KEEP.otherYears);
  const c = await old(["payment"], KEEP.paymentYears);
  return a.affectedRows + b.affectedRows + c.affectedRows;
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

/** 로그인·열람이 아닌 기록(저장한 일)만 고르는 조건과 값. 변경 기록 화면의 「전체」와 recentEditors·lastEdit 가 함께 쓴다 */
export const SAVES_ONLY = { sql: "kind <> 'login' AND action <> ?", params: [VIEW_ACTION] } as const;

/** 지금 자료에 실제로 남아 있는 저장만 고르는 조건. DB 되살리기로 사라진 저장(restoreHold.RESTORE_LOST_MARK 로 다시 넣은 기록)을 더 뺀다. 변경 기록 화면은 쓰지 않는다(거기서는 보여야 한다) */
export const LIVE_SAVES = { sql: `${SAVES_ONLY.sql} AND title NOT LIKE ?`, params: [...SAVES_ONLY.params, `${RESTORE_LOST_MARK}%`] } as const;

/**
 * 다른 프로젝트로 옮긴 기록은 옮겨 간 쪽 번호(pro_num)로 남는다. 떠난 프로젝트는 바뀐 칸의 전 값으로 찾는다(diffRows 의 [전, 후]).
 * 프로젝트를 옮길 수 있는 종류와 그 번호 칸. 변경 기록의 「이 프로젝트 기록만」과 repo/lastEdit 가 함께 쓴다
 */
const PROJECT_COLS = { card: ["event_num"], reserve: ["moved_from", "from_pro_num"], calendar: ["pro_num"] } as const satisfies Partial<Record<AuditKind, readonly string[]>>;
export const movedOut = (pro: number, kinds: readonly (keyof typeof PROJECT_COLS)[] = ["card", "reserve", "calendar"]): { sql: string; params: unknown[] } => {
  const hits = kinds.flatMap((kind) => PROJECT_COLS[kind].map((col) => [kind, `%"${col}":["${pro}",%`]));
  return { sql: `(${hits.map(() => "(kind = ? AND detail LIKE ?)").join(" OR ")})`, params: hits.flat() };
};

function where(f: AuditFilter) {
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  if (f.kind) (w.push("kind = ?"), p.push(f.kind));
  else if (f.routineOff) (w.push(SAVES_ONLY.sql), p.push(...SAVES_ONLY.params));
  if (f.action) (w.push("action = ?"), p.push(f.action));
  if (f.actor) (w.push("actor_id = ?"), p.push(f.actor));
  if (f.pro) {
    const left = movedOut(f.pro);
    w.push(`(pro_num = ? OR ${left.sql})`);
    p.push(f.pro, ...left.params);
  }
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
  action: sqlText(`CASE action ${Object.entries(ACTION_LABEL).map(([a, b]) => `WHEN '${a}' THEN '${b}'`).join(" ")} ELSE action END`),
};

/** 변경 기록 화면의 줄들. 값은 화면 말로 바꿔 준다(auditLabels.shownDetail). kindOrder: 종류를 화면 이름(한글) 차례로 정렬하려고 넘기는 종류 코드 목록 */
export async function listAudit(f: AuditFilter, offset: number, limit: number, sort?: Sort, kindOrder: string[] = []): Promise<{ list: AuditRow[]; total: number }> {
  const w = where(f);
  const kinds = kindOrder.filter((k) => /^[a-z0-9_]+$/i.test(k));
  const cols = kinds.length ? { ...AUDIT_SORT, kind: `NULLIF(FIELD(kind, ${kinds.map((k) => `'${k}'`).join(", ")}), 0) ;; kind` } : AUDIT_SORT;
  // 줄과 건수는 같은 시점에서(db.snapshot)
  return snapshot(async (c) => {
    const list = await rows<AuditRow>(`SELECT a.*, (SELECT p.project_name FROM fone_project p WHERE p.pro_num = a.pro_num) project_name FROM app_audit_log a WHERE ${w.sql} ORDER BY ${orderSql(sort, cols, "id DESC")} LIMIT ?, ?`, [...w.params, offset, limit], c);
    const total = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM app_audit_log WHERE ${w.sql}`, w.params, c))?.n ?? 0);
    return { list: list.map((r) => ({ ...r, detail: shownDetail(r.detail) })), total };
  });
}

/**
 * 최근 몇 분 안에 무언가를 저장했거나 저장을 시도한 사람(이름 차례). 로그인·열람, 되살리기로 사라진 저장, 가져오기 작업(system)은 빼고 저장(추가·수정·삭제·결재 등)만 센다.
 * 변경 기록과 「저장을 시작한 사람」(app_saver, saveGate.enterSave)을 함께 본다: 저장은 됐는데 변경 기록만 못 남긴 사람도 나오게.
 * 저장을 눌렀다가 거절된 사람도 나올 수 있지만, 빠뜨리는 것보다 낫다. 이름은 가장 최근에 적힌 것(이름을 바꿨으면 바꾼 이름)
 * 전환 예약 화면이 「지금 예약하면 이 사람들의 저장이 막힌다」를 보이는 데 쓴다(예약 전 「입력 멈추고 20분 기다리기」를 지켰는지).
 */
export async function recentEditors(minutes: number, db: Db = pool()): Promise<{ id: string; name: string }[]> {
  const list = await rows<{ id: string; name: string }>(
    `SELECT id, COALESCE(name, id) name FROM (
       SELECT id, name, ROW_NUMBER() OVER (PARTITION BY id ORDER BY at DESC, seq DESC) rn FROM (
         SELECT actor_id id, actor_name name, created_at at, id seq FROM app_audit_log
          WHERE created_at >= DATE_SUB(?, INTERVAL ? MINUTE) AND ${LIVE_SAVES.sql} AND actor_id <> ?
         UNION ALL SELECT actor_id, actor_name, at, 0 FROM app_saver WHERE at >= DATE_SUB(?, INTERVAL ? MINUTE)
       ) x
     ) t WHERE rn = 1 ORDER BY name, id`,
    [nowKst(), minutes, ...LIVE_SAVES.params, SYSTEM_ACTOR, nowKst(), minutes],
    db,
  );
  // 이름이 같은 사람은 아이디를 붙여 가린다
  return list.map((r) => (list.some((x) => x.id !== r.id && x.name === r.name) ? { ...r, name: `${r.name}(${r.id})` } : r));
}
/** 사람마다 가장 최근 기록에 적힌 이름 한 줄(이름을 바꿨으면 바꾼 이름). where 는 기록을 고르는 조건 */
const lastNames = (where: string) =>
  `SELECT actor_id, actor_name FROM (
     SELECT actor_id, actor_name, ROW_NUMBER() OVER (PARTITION BY actor_id ORDER BY created_at DESC, id DESC) rn FROM app_audit_log WHERE ${where}
   ) n WHERE rn = 1`;

/** 기록에 나온 사람 (검색 칸) */
export async function auditActors(): Promise<{ actor_id: string; actor_name: string | null }[]> {
  return rows(`${lastNames("1 = 1")} ORDER BY actor_name`);
}

/** 「이 프로젝트 기록만」 안내에 쓸 프로젝트 이름. 지워진 프로젝트면 null */
export async function auditProjectName(proNum: number): Promise<string | null> {
  return (await one<{ project_name: string | null }>("SELECT project_name FROM fone_project WHERE pro_num = ?", [proNum]))?.project_name ?? null;
}

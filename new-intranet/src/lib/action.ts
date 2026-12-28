import "server-only";
import { savesBlocked } from "./cutover";
import { enterSave } from "./saveGate";
import { fromOldData, OLD_DATA } from "./dataEpoch";
import { currentUser } from "./session";
import { RESTORE_HOLD_MSG, restoreHeld } from "./restoreHold";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { DB_LIMITS, exec, nowKst, one, rows } from "./db";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { BAD_ONCE, DuplicateSubmit, OnceMisuse, VOIDED, holdToken, isOnce, onceMode, unusedToken, withOnceSlot, writtenToken } from "./once";
import { FormError, stripMsg, withMsg } from "./form";
import { logError, logSlow } from "./log";
import { SLOW, secText } from "./slow";
import { anyFieldLabel } from "./auditLabels";

/** 저장 동작이 실패했을 때 돌아갈 곳: 폼이 있던 화면(주소 그대로) */
export async function comingFrom(fallback: string): Promise<string> {
  const h = await headers();
  const own = h.get("x-p8-path");
  if (own && own.startsWith("/") && !own.startsWith("//")) return stripMsg(own);
  try {
    const u = new URL(h.get("referer") ?? "");
    return stripMsg(u.pathname + u.search);
  } catch {
    return fallback;
  }
}

/** 쓰던 DB 연결이 끊겼다: 커밋의 답만 못 받았을 수 있어 저장됐는지 모른다 */
const connLost = (e: unknown) => ["PROTOCOL_CONNECTION_LOST", "ETIMEDOUT", "ECONNRESET", "EPIPE"].includes((e as DbErr | null)?.code ?? "");

type DbErr = { errno?: number; code?: string; sqlMessage?: string };

/**
 * DB가 거부한 까닭을 직원이 알아볼 수 있는 말로. 오류 번호(errno)·연결 오류 코드(code)로만 가르고, DB 원문은 보여 주지 않는다
 * (칸 이름만 원문에서 읽어 화면 이름(auditLabels)으로 바꿔 붙인다. 화면 이름이 없는 칸이면 붙이지 않는다). refilled: 화면을 다시 불러 입력값을 채워 주는 저장인가(run). 표의 줄 저장(reply)은 화면을 그대로 둔다.
 */
export function dbMessage(e: unknown, refilled = true): string {
  const d = (e ?? {}) as DbErr;
  const col = /column '([^']+)'/i.exec(d.sqlMessage ?? "")?.[1];
  const label = col ? anyFieldLabel(col) : null;
  const at = label ? ` (칸: ${label})` : "";
  switch (d.errno) {
    case 1406:
      return `입력한 글자가 너무 길어 저장하지 못했습니다${at}. 줄여서 다시 저장해 주세요.`;
    case 1264:
      return `숫자가 너무 커서 저장하지 못했습니다${at}. 금액·수량을 확인해 주세요.`;
    case 1292:
    case 1366:
      return /date|time/i.test(d.sqlMessage ?? "")
        ? `날짜를 읽을 수 없어 저장하지 못했습니다${at}. 달력에 있는 날짜로 다시 넣어 주세요.`
        : `저장할 수 없는 글자나 값이 들어 있습니다${at}. 이모지 같은 그림 글자를 지우고 다시 저장해 주세요.`;
    // 1205: 다른 사람의 저장이 끝나기를 15초(db.DB_LIMITS.lockWaitSec) 기다렸지만 끝나지 않음. 1213: 교착을 한 번 다시 했는데도 또 교착(db.tx)
    case 1205:
      return `다른 사람(또는 15분마다 도는 예전 인트라넷 자료 가져오기)이 같은 자료를 저장하고 있어 ${DB_LIMITS.lockWaitSec}초를 기다렸지만 끝나지 않았습니다. 저장되지 않았으니 잠시 뒤 다시 저장해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
    case 1213:
      return `다른 사람이 같은 자료를 동시에 저장해 두 번 시도했지만 겹쳤습니다. 저장되지 않았으니 잠시 뒤 다시 저장해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
    case 1062:
      return "같은 내용이 이미 등록되어 있습니다.";
    // 전환 뒤 연결 제약(src/lib/constraints.ts): 화면 검사와 저장 사이에 다른 사람이 바꾼 때
    case 1451:
      return "다른 자료가 이 자료를 쓰고 있어 지우거나 바꾸지 못했습니다(예: 페이먼트에 묶인 견적 항목). 화면을 새로 불러와 확인해 주세요.";
    case 1452:
      return "가리키는 자료가 그사이 지워져 저장하지 못했습니다. 화면을 새로 불러와 다시 골라 주세요.";
    // 운영 DB 가 잠깐 없는 때: DB 되살리기(deploy/restore-db.sh)가 비우고 다시 들여오는 몇 분 동안
    case 1049:
      return "서버에서 자료를 찾지 못해 저장하지 못했습니다. 자료를 되살리는 중이면 끝난 뒤 저절로 풀립니다. 계속되면 관리자에게 알려 주세요.";
  }
  // 한 질의 한도(db.DB_LIMITS.queryMs)를 넘긴 때: 그 연결은 버리고, 트랜잭션은 DB가 되돌린다
  // 연결 묶음이 한도(db.DB_LIMITS.acquireMs)까지 다 쓰이고 있던 때(db.takeConn)
  if (d.code === "POOL_WAIT_TIMEOUT")
    return `지금 서버에 일이 몰려 ${DB_LIMITS.acquireMs / 1000}초 안에 처리하지 못했습니다. 저장되지 않았으니 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  // 저장이 몇 분이나 걸려 진행 중 표시가 치워진 때(db.keepGate). 그사이 전환이 시작됐을 수 있어 되돌렸다
  if (d.code === "SAVE_EXPIRED")
    return `저장이 너무 오래 걸려 멈췄습니다. 저장되지 않았으니 다시 저장해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  if (d.code === "PROTOCOL_SEQUENCE_TIMEOUT")
    return `서버가 너무 오래 답하지 않아 멈췄습니다. 저장되지 않았으니 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  if (connLost(e))
    return `서버 연결이 잠깐 끊겨 저장됐는지 확인하지 못했습니다. 저장됐는지 먼저 보고, 되지 않았으면 다시 저장해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  if (["ECONNREFUSED", "ENOENT"].includes(d.code ?? ""))
    return `서버 연결이 잠깐 끊겨 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  return "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요. 계속되면 관리자에게 알려 주세요.";
}

/** 옛 표(utf8mb3)는 이모지 같은 4바이트 글자를 저장하지 못한다 */
const ASTRAL = /[\u{10000}-\u{10FFFF}]/u;
const SKIP = new Set(["pass", "neo_pass", "current", "next", "next2"]);

/**
 * 저장 한 번에 걸린 시간을 잰다. 한도(SLOW.saveMs)를 넘기면 성공·실패와 상관없이 결과(됨·거절·오류)와 화면 주소를 함께 남긴다(경보가 온다).
 * 잠금·연결 기다림으로 모두가 몇 초씩 기다리는 일을 직원 불평보다 먼저 알려고(10명 동시 이용 점검)
 */
export type Outcome = "됨" | "거절" | "오류";
export async function timed<T>(what: string, fn: (done: (o: Outcome) => void) => Promise<T>): Promise<T> {
  const t0 = Date.now();
  let outcome: Outcome = "오류";
  try {
    return await fn((o) => (outcome = o));
  } finally {
    const ms = Date.now() - t0;
    if (ms > SLOW.saveMs) logSlow("action", `${what}에 ${secText(ms)} 걸림(결과: ${outcome})`, { ms, path: await comingFrom("").catch(() => undefined) });
  }
}
/** 화면을 옮기며 끝난 동작의 결과: 오류 안내를 달고 돌아가거나 로그인·권한 안내로 보냈으면 거절 */
const outcomeOf = (url: string): Outcome => (/[?&]error=/.test(url) || /^\/(login|denied)\b/.test(url) ? "거절" : "됨");

/** 저장하는 직원. 로그인하지 않았으면 null(그 저장은 뒤에서 requireUser 가 돌려보낸다). DB 오류는 올린다: 누가 저장하는지 모른 채 저장하지 않는다 */
async function saver() {
  try {
    return await currentUser();
  } catch (e) {
    if (typeof (e as DbErr).code === "string") throw e;
    return null;
  }
}

/** 자료가 통째로 바뀌기 전에 연 화면에서 온 저장(lib/dataEpoch.ts) */
class OldData extends FormError {
  constructor() {
    super(OLD_DATA);
  }
}

/** 저장 관문(saveGate.ts)을 지난다. 막혀 있으면 까닭을 안내한다. 돌려준 함수는 저장이 어떻게 끝나든 부른다 */
async function enter(): Promise<() => Promise<void>> {
  const who = await saver();
  // 물어보는 사이 막힘이 풀렸으면 까닭이 없다: 한 번 더 들어가 본다
  for (let i = 0; i < 2; i++) {
    const leave = await enterSave(who);
    if (leave) {
      // 관문을 지난 뒤에 견준다: 이 저장이 끝나기 전에는 전환이 시작되지 못해 판이 바뀌지 않는다
      const old = await fromOldData().catch(async (e) => {
        await leave();
        throw e;
      });
      if (!old) return leave;
      await leave();
      throw new OldData();
    }
    const blocked = await savesBlocked();
    if (blocked) throw new FormError(blocked);
  }
  throw new FormError("지금 저장할 수 없습니다. 잠시 뒤 다시 저장해 주세요.");
}

/** 등록은 끝났는데(한 번용 표가 확정됨) 뒤이은 일(변경 기록·안내 만들기)이 실패했다. 「저장 안 됨」으로 알리면 다시 저장해 두 번 등록된다 */
const SAVED_BUT = "저장했습니다. 다만 저장한 뒤 처리(변경 기록 등)에서 오류가 났습니다. 다시 등록하지 말고 목록에서 확인해 주세요.";

/**
 * 저장 동작 감싸개. 입력 오류(FormError)·DB 오류가 나도 영어 오류 화면 대신
 * 폼이 있던 화면으로 돌아가 한글 안내를 보여 준다. (입력값은 FormKeeper가 다시 채운다)
 * duringCutover: 전환이 예약됐거나 진행 중이어도 받는다(전환 예약·취소). 되살리는 중에는 이것도 받지 않는다: 되살리면 사라진다.
 * duringRestore: 되살리는 중에도 받는다(로그인만. 막으면 아무도 화면을 볼 수 없다). what: 느림 기록에 적을 이름
 */
export async function run<T>(fd: FormData | null, fn: () => Promise<T>, fallback = "/projects", opts: { duringCutover?: boolean; duringRestore?: boolean; what?: string } = {}): Promise<T> {
  return timed(opts.what ?? "저장", (done) => withOnceSlot("run", async () => {
    let leave: (() => Promise<void>) | undefined;
    try {
      // 전환이 예약됐거나 진행 중이면 저장을 받지 않는다(저장해도 전환 때 사라진다). 로그인·예약 취소만 예외
      if (!opts.duringCutover) {
        leave = await enter();
      } else if (!opts.duringRestore && (await restoreHeld())) throw new FormError(RESTORE_HOLD_MSG);
      if (fd)
        for (const [k, v] of fd.entries())
          if (typeof v === "string" && !SKIP.has(k) && !k.startsWith("$") && ASTRAL.test(v))
            throw new FormError("이모지 같은 그림 글자(😀 등)는 저장할 수 없습니다. 지우고 다시 저장해 주세요.");
      const out = await fn();
      done("됨");
      onceLeftover();
      return out;
    } catch (e) {
      if (isRedirectError(e)) {
        done(outcomeOf(getURLFromRedirectError(e)));
        onceLeftover();
        // 만든 뒤 옮겨 가는 주소를 표에 적어 둔다: 같은 표가 다시 오면 그 화면으로 보낸다(firstTime)
        await noteMade(getURLFromRedirectError(e));
      }
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      // 저장이 실패하면 한 번용 표도 그 트랜잭션과 함께 되돌아갔다(once.ts). 같은 화면에서 고쳐 다시 누를 수 있다
      const back = await comingFrom(fallback);
      if (e instanceof DuplicateSubmit || e instanceof FormError) done("거절");
      if (e instanceof DuplicateSubmit) redirect(await againTo(e.token, back));
      // 있던 화면으로 돌려보내지 않는다: 같은 번호의 다른 자료에 적던 내용이 다시 채워진다
      if (e instanceof OldData) redirect(withMsg("/projects", e.message, "error"));
      if (e instanceof FormError) redirect(withMsg(back, e.message, "error"));
      const saved = !!writtenToken();
      logError("action", saved ? "저장한 뒤 처리 실패" : "저장 실패", e, { path: back });
      redirect(saved ? withMsg(back, SAVED_BUT) : withMsg(back, dbMessage(e), "error"));
    } finally {
      await leave?.();
    }
  }));
}

/**
 * 화면을 옮기지 않고 그 자리에서 답을 돌려주는 저장 동작 감싸개 (표의 줄 「저장」 단추).
 * run 과 같은 검사를 하되, 실패해도 다른 줄에 적던 내용이 남도록 화면을 다시 불러오지 않는다.
 */
/** unknown: 저장됐는지 서버도 모른다. 화면이 표로 묻는다(lib/rowKeep.ts) */
export type Reply = { ok: boolean; msg: string; ver?: string; unknown?: true };
export async function reply<R extends Reply>(values: unknown[], fn: () => Promise<R>): Promise<R | Reply> {
  return timed("항목 저장", (done) => withOnceSlot("reply", async () => {
    let leave: (() => Promise<void>) | undefined;
    try {
      leave = await enter();
      if (values.some((v) => typeof v === "string" && ASTRAL.test(v)))
        throw new FormError("이모지 같은 그림 글자(😀 등)는 저장할 수 없습니다. 지우고 다시 저장해 주세요.");
      const out = await fn();
      done(out.ok ? "됨" : "거절");
      onceLeftover();
      return out;
    } catch (e) {
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      if (e instanceof DuplicateSubmit || e instanceof FormError) done("거절");
      if (e instanceof DuplicateSubmit) return (await tokenRow(e.token))?.voided ? { ok: false, msg: VOIDED } : { ok: true, msg: AGAIN };
      if (e instanceof FormError) return { ok: false, msg: e.message };
      const saved = !!writtenToken();
      logError("action", saved ? "항목을 저장한 뒤 처리 실패" : "항목 저장 실패", e, { path: await comingFrom("") });
      return saved ? { ok: true, msg: SAVED_BUT } : { ok: false, msg: dbMessage(e, false), ...(connLost(e) ? { unknown: true as const } : {}) };
    } finally {
      await leave?.();
    }
  }));
}

/* ───── 같은 등록이 두 번 들어오는 것 막기 (연타·두 번 전송) ───── */

/** 폼에 숨겨 넣는 한 번용 표 */
export const newOnce = () => randomUUID();

/** 같은 표가 두 번 왔을 때의 안내(첫 전송은 저장됨) */
const AGAIN = "이미 저장되었습니다. 저장이 두 번 전송되어 한 번만 저장했습니다.";

/**
 * 두 번 눌림 방지 표의 지난 줄 정리. 표는 화면을 연 뒤 저장할 때까지만 쓰이므로 이틀 지난 것은 지운다.
 * 새 표를 맡길 때마다 같이 지운다: 확률로 가끔 지우지 않고, 가져오기 작업에 맡기지도 않는다(전환 뒤 작업을 멈춰도 표가 쌓이지 않게).
 * 지난 줄은 created_at 색인으로 찾으므로 보통 0줄이고 가볍다. 정리가 실패해도 저장은 막지 않는다(기록만 남김).
 */
async function pruneOnceTokens() {
  try {
    await exec("DELETE FROM app_submit_token WHERE created_at < DATE_SUB(?, INTERVAL 2 DAY)", [nowKst()]);
  } catch (e) {
    logError("once", "지난 한 번용 표를 지우지 못함", e);
  }
}

/** 표를 맡겼는데 어떤 트랜잭션도 가져가지 않았다: 만드는 저장이 트랜잭션(db.tx)을 쓰지 않는 것이라 두 번 저장을 못 막는다 */
function onceLeftover() {
  const t = unusedToken();
  if (!t) return;
  const msg = "[once] firstTime 을 불렀지만 만드는 저장이 db.tx 를 쓰지 않아 표가 적히지 않았다";
  if (process.env.NODE_ENV === "test") throw new OnceMisuse(msg);
  logError("once", msg);
}

/** 이번 요청에서 적힌 표에 만든 자료로 가는 주소를 적는다(안내 문구는 뗀다) */
async function noteMade(url: string) {
  const t = writtenToken();
  if (!t || !url.startsWith("/")) return;
  try {
    await exec("UPDATE app_submit_token SET made_url = ? WHERE token = ?", [stripMsg(url).slice(0, 500), t]);
  } catch (e) {
    logError("once", "만든 화면 주소를 적지 못함", e);
  }
}

const tokenRow = (token: string) => one<{ made_url: string | null; voided: number }>("SELECT made_url, voided FROM app_submit_token WHERE token = ?", [token]);
/** 같은 표가 다시 왔을 때 보낼 곳: 첫 전송이 만든 화면, 아직 모르면(첫 전송이 끝나는 중) 폼이 있던 화면 */
async function againTo(token: string, back: string) {
  const r = await tokenRow(token);
  return r?.voided ? withMsg(back, VOIDED, "error") : withMsg(r?.made_url || back, AGAIN);
}

/**
 * 답을 못 받은 저장이 어떻게 됐는지 정한다. 저장이 끝났으면 true. 끝나지 않았으면 그 표를 취소로 적고 false:
 * 진행 중인 저장(표를 적는 중)이면 끝날 때까지 기다렸다가 답하고, 아직 도착하지 않은 저장이면 뒤늦게 와도 저장하지 못한다.
 * 그래서 「저장되지 않았다」는 답은 나중에 바뀌지 않는다. 물은 화면은 그 표를 다시 쓰지 않는다(lib/rowKeep.ts)
 */
export async function closeToken(token: string): Promise<boolean> {
  if (!isOnce(token)) return false;
  await exec("INSERT IGNORE INTO app_submit_token (token, created_at, voided) VALUES (?, ?, 1)", [token, nowKst()]);
  return !(await tokenRow(token))?.voided;
}

/** 화면을 옮기지 않는 저장(reply)이 보낸 표를 맡긴다. 저장(db.tx) 바로 앞에서 부른다. 이미 쓰인 표면 그 저장이 멈춘다(DuplicateSubmit) */
export async function holdOnce(token: unknown) {
  const t = String(token ?? "");
  if (!isOnce(t)) throw new FormError(BAD_ONCE);
  await pruneOnceTokens();
  holdToken(t);
}

/**
 * 이 폼 전송을 처음 처리하는 것이면 true. 같은 표가 이미 저장에 쓰였으면 false(두 번째 전송).
 * run 안에서는 false 대신 첫 전송이 만든 화면으로 바로 보낸다(그 주소를 아직 모르면 false).
 * 화면에는 <Once />를 넣고, 만드는 저장 바로 앞에서 부른다. 표는 그 요청의 첫 db.tx 가 저장과 함께 적는다(once.ts):
 * 저장이 실패하면 표도 되돌아가고, 동시에 두 번 오면 늦은 쪽이 멈춘다.
 * kept: 전환 때 비우지 않는 자료(리저브 장부)를 만드는 저장이면 준다. 전환이 그 표도 남겨, 전환 전에 연 화면을 다시 보내도 두 번 등록되지 않는다.
 */
export async function firstTime(fd: FormData, opt: { kept?: boolean } = {}): Promise<boolean> {
  const t = String(fd.get("_once") ?? "");
  if (!isOnce(t)) return true;
  const hit = await tokenRow(t);
  if (hit) {
    if (hit.voided) throw new FormError(VOIDED);
    if (hit.made_url && onceMode() === "run") redirect(withMsg(hit.made_url, AGAIN));
    return false;
  }
  await pruneOnceTokens();
  holdToken(t, opt.kept);
  return true;
}

/* ───── 두 사람이 같은 자료를 고칠 때 나중 저장이 앞사람 것을 말없이 덮는 것 막기 ───── */

// 저장 때 견주기는 잠근 뒤에만 한다(fresh.lockFresh). 잠그기 전에 견주던 checkVer 는 없앴다
export { sameVer, STALE_SAVE, verOf } from "./ver";

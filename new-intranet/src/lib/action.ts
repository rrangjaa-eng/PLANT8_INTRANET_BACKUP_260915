import "server-only";
import { createHmac } from "node:crypto";
import { savesBlocked } from "./cutover";
import { enterSave, othersSaving } from "./saveGate";
import { fromOldData, OLD_DATA } from "./dataEpoch";
import { WHO_HEADER } from "./dataEpochHeader";
import { currentUser } from "./session";
import { RESTORE_HOLD_MSG, restoreHeld } from "./restoreHold";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { connLost, DB_LIMITS, exec, isUndone, nowKst, one, rows, type Db } from "./db";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { DuplicateSubmit, MADE_SQL, OnceMisuse, dropToken, heldSig, holdToken, keptResult, madeParams, savedState, tokenUsed, unusedToken, withOnceSlot, writtenToken } from "./once";
import { BusyError, FormError, GoneForm, StaleForm, stripMsg, withMsg, type BadAt } from "./form";
import { logError, logSlow } from "./log";
import { isOnceToken, newOnceToken } from "./onceToken";
import { SLOW, secText } from "./slow";
import { SCREEN_OKS } from "./formMatch";
import { SIMILAR_OK } from "./partnerRules";
import { SAME_OK } from "./reserveRules";
import { anyFieldLabel } from "./auditLabels";
import type { Moved } from "./lineNotes";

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

/** 화면을 다시 불러 입력값을 채워 주는 저장이 실패했을 때 붙이는 말 */
/** 등록이 저장됐는지 모를 때: 같은 표로 다시 보내면 서버가 알아본다 */
const UNREAD = "저장됐는지 확인하지 못했으니 잠시 뒤 다시 저장해 주세요. 두 번 저장되지는 않습니다.";
type DbErr = { errno?: number; code?: string; sqlMessage?: string };

/** 보내던 도중 끊겨 저장됐는지 모르는 오류인가. 되돌려진 것을 아는 저장(db.isUndone)은 아니다 */
const cutOff = (e: unknown) => connLost(e) && !isUndone(e);

/**
 * DB가 거부한 까닭을 직원이 알아볼 수 있는 말로. 오류 번호(errno)·연결 오류 코드(code)로만 가르고, DB 원문은 보여 주지 않는다
 * (칸 이름만 원문에서 읽어 화면 이름(auditLabels)으로 바꿔 붙인다. 화면 이름이 없는 칸이면 붙이지 않는다). 적던 것을 다시 채웠다고 말하지 않는다: 채우는 것은 브라우저(FormKeeper)라 서버는 채웠는지 모른다(팔-06).
 * unread(저장되지 않았다고 단정하는 글은 모두 이것을 본다. 이번에 적은 값을 DB가 거부한 글은 이번 것만 말하므로 그대로다): 등록인데 저장된 것이 없음을 확인하지 못했다(noneMade). 답이 끊긴 앞 전송이 저장됐을 수 있어 저장되지 않았다고 하지 않는다
 */
export function dbMessage(e: unknown, unread = false): string {
  const d = (e ?? {}) as DbErr;
  const col = /column '([^']+)'/i.exec(d.sqlMessage ?? "")?.[1];
  const label = col ? anyFieldLabel(col) : null;
  const at = label ? ` (칸: ${label})` : "";
  const again = (unread ? UNREAD : "저장되지 않았으니 잠시 뒤 다시 시도해 주세요.");
  switch (d.errno) {
    case 1406:
      return `입력한 글자가 너무 길어 저장하지 못했습니다${at}. 줄여서 다시 저장해 주세요.`;
    case 1264:
      return `숫자가 너무 커서 저장하지 못했습니다${at}. 금액·수량을 확인해 주세요.`;
    case 1292:
    case 1366:
      return /date|time/i.test(d.sqlMessage ?? "")
        ? `날짜를 읽을 수 없어 저장하지 못했습니다${at}. 달력에 있는 날짜로 다시 입력해 주세요.`
        : `저장할 수 없는 글자나 값이 포함되어 있습니다${at}. 이모지 같은 그림 문자를 삭제한 뒤 다시 저장해 주세요.`;
    // 1205: 앞선 저장이 끝나기를 15초(db.DB_LIMITS.lockWaitSec) 기다렸지만 끝나지 않음. 1213: 교착을 한 번 다시 했는데도 또 교착(db.tx)
    case 1205:
      return `같은 자료를 바꾸는 다른 저장이나 예전 인트라넷 자료 가져오기를 ${DB_LIMITS.lockWaitSec}초 기다렸지만 끝나지 않았습니다. ${again}`;
    case 1213:
      return `같은 자료를 바꾸는 다른 저장이나 가져오기와 겹쳐 두 번 시도했지만 끝내지 못했습니다. ${again}`;
    case 1062:
      return "같은 내용이 이미 등록되어 있습니다.";
    // 전환 뒤 연결 제약(src/lib/constraints.ts): 화면 검사와 저장 사이에 다른 사람이 바꾼 때
    case 1451:
      return "다른 자료가 이 자료를 사용하고 있어 삭제하거나 바꾸지 못했습니다(예: 페이먼트에 묶인 견적 항목). 화면을 새로 불러와 확인해 주세요.";
    case 1452:
      return "가리키는 자료가 그사이 삭제되어 저장하지 못했습니다. 화면을 새로 불러와 다시 선택해 주세요.";
    // 운영 DB 가 잠깐 없는 때: DB 되살리기(deploy/restore-db.sh)가 비우고 다시 들여오는 몇 분 동안
    case 1049:
      return `서버에서 자료를 찾지 못했습니다. 자료를 되살리는 중이면 끝난 뒤 자동으로 정상화됩니다. ${again} 계속되면 관리팀에 문의해 주세요.`;
  }
  // 한 질의 한도(db.DB_LIMITS.queryMs)를 넘긴 때: 그 연결은 버리고, 트랜잭션은 DB가 되돌린다
  // 연결 묶음이 한도(db.DB_LIMITS.acquireMs)까지 다 쓰이고 있던 때(db.takeConn)
  if (d.code === "POOL_WAIT_TIMEOUT")
    return `현재 서버에 요청이 많아 ${DB_LIMITS.acquireMs / 1000}초 안에 처리하지 못했습니다. ${again}`;
  if (d.code === "COMMIT_UNKNOWN")
    return `저장하는 순간 서버 연결이 끊겨, 저장됐는지 확인하지 못했습니다. 화면을 새로 불러와 저장됐는지 먼저 확인해 주세요.`;
  // 저장이 몇 분이나 걸려 진행 중 표시가 치워진 때(db.keepGate). 그사이 전환이 시작됐을 수 있어 되돌렸다
  if (d.code === "SAVE_EXPIRED")
    return `저장 시간이 초과되어 중단했습니다. ${again}`;
  if (d.code === "PROTOCOL_SEQUENCE_TIMEOUT")
    return `서버가 오래 응답하지 않아 중단했습니다. ${again}`;
  // 보내던 도중 끊겼으면 저장됐는지 모른다. 되돌려진 것을 아는 저장(db.isUndone)과 처음부터 닿지 못한 것은 저장되지 않았다
  if (cutOff(e))
    return `서버 연결이 잠깐 끊겨 저장됐는지 확인하지 못했습니다. 저장됐는지 먼저 보고, 되지 않았으면 다시 저장해 주세요.`;
  if (connLost(e) || ["ECONNREFUSED", "ENOENT"].includes(d.code ?? ""))
    return `서버 연결이 잠깐 끊겼습니다. ${again}`;
  return `서버에 문제가 생겼습니다. ${again} 계속되면 관리팀에 문의해 주세요.`;
}

/** 로그인은 저장이 아니고 비밀번호는 다시 채우지 않는다: 저장·되채우기를 말하는 글(dbMessage)을 쓰지 않는다(칠-05) */
export const LOGIN_ERROR = "서버에 문제가 생겨 로그인하지 못했습니다. 잠시 뒤 다시 로그인해 주세요. 계속되면 관리팀에 문의해 주세요.";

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

/**
 * 저장이 안 된 등록: 보낸 표로 저장된 것이 없음을 지금 읽어 확인했으면 true, 확인하지 못했으면 false, 등록이 아니거나 저장된 것을 이미 아는 표면 null. sent: 아직 맡기지 않은(firstTime 전에 멈춤, 줄 표) 보낸 표.
 * 안내 글(dbMessage 의 unread)과 주소의 표시(free)를 이 판단 하나로 정한다: 예전엔 글이 따로 정해, 확인하지 못한 때에도 「저장되지 않았으니」라고 했다(오-02).
 * run 은 확인했으면 주소에 알린다(free). 답이 끊긴 앞 전송도 없었다는 뜻이라, 화면은 손대지 않은 칸을 새 기본값으로 바꿔도 된다(FormKeeper).
 * 표를 맡긴 것(firstTime)만으로는 알 수 없다: 저장된 표인지 읽다가 실패해도 맡긴 채로 남는다. 앞 전송이 아직 저장하는 중일 수 있어 진행 중인 저장을 먼저 보고
 * (누구의 것인지는 가리지 않는다) 그다음 표를 본다. 읽지 못했거나 그 표를 적는 중이면(NOWAIT) 알리지 않는다: 화면은 보낸 값을 두고 달라진 것을 보인다
 */
async function noneMade(e: unknown, sent?: string): Promise<boolean | null> {
  const t = unusedToken() ?? sent;
  if (!t || !isOnceToken(t) || tokenUsed()) return null;
  if (cutOff(e) || (e as DbErr | null)?.code === "COMMIT_UNKNOWN") return false;
  try {
    return !(await othersSaving()) && !(await one("SELECT token FROM app_submit_token WHERE token = ? FOR SHARE NOWAIT", [t]));
  } catch {
    return false;
  }
}

/** 저장하는 직원. 로그인하지 않았으면 null(그 저장은 뒤에서 requireUser 가 돌려보낸다). DB 오류는 올린다: 누가 저장하는지 모른 채 저장하지 않는다 */
async function saver() {
  try {
    return await currentUser();
  } catch (e) {
    if (typeof (e as DbErr).code === "string") throw e;
    return null;
  }
}

/** 이 화면에서는 저장할 수 없다: 자료가 통째로 바뀌기 전에 연 화면(lib/dataEpoch.ts)이거나 다른 직원이 연 화면이다. 새로 읽어야 하므로 stale 로 답한다 */
class OldData extends StaleForm {}

/**
 * 저장하는 직원이 그 화면을 연 직원인가. 다른 탭에서 다른 직원으로 로그인하면 로그인은 바로 바뀌는데 열어 둔 화면은 앞 직원의 것이라,
 * 앞 직원이 적거나 체크한 것이 새 직원의 이름으로 저장됐다. 번호를 보내지 않은 요청(화면이 켜지기 전에 브라우저가 보낸 폼)은 막 연 화면이다
 */
export async function ownScreen(me: Awaited<ReturnType<typeof saver>>) {
  const sent = (await headers()).get(WHO_HEADER);
  if (me && sent && sent !== String(me.neo_no))
    throw new OldData(`다른 직원이 열어 둔 화면이라 저장하지 않았습니다. 지금은 ${me.neo_name} 님으로 로그인되어 있습니다. 화면을 새로 열었으니 내용을 확인하고 다시 입력해 주세요.`);
}

/** 저장 관문(saveGate.ts)을 지난다. 막혀 있으면 까닭을 안내한다. 돌려준 함수는 저장이 어떻게 끝나든 부른다 */
async function enter(): Promise<() => Promise<void>> {
  const who = await saver();
  await ownScreen(who);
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
      throw new OldData(OLD_DATA);
    }
    const blocked = await savesBlocked();
    if (blocked) throw new BusyError(blocked);
  }
  throw new BusyError("지금 저장할 수 없습니다. 잠시 뒤 다시 저장해 주세요.");
}

/**
 * 저장은 끝났는데 뒤이은 일(안내 만들기 등)이 실패했거나(all), 앞의 것만 저장되고 뒤의 저장이 실패했다(part). 아무것도 저장하지 않았으면 null.
 * 「저장 안 됨」으로 알리면 다시 저장해 두 번 등록되거나, 이미 끝난 결재를 다시 누른다. 저장과 함께 맡긴 결과(once.keepResult)가 있으면 이어 붙인다
 */
function savedBut(e: unknown): { ok: boolean; msg: string } | null {
  const state = savedState();
  if (!state) return null;
  const why = e instanceof FormError ? ` 원인: ${e.message}` : "";
  if (state === "part") return { ok: false, msg: `일부만 저장되었을 수 있습니다. 이어서 저장하다 오류가 났습니다. 화면을 새로 불러와 어디까지 저장됐는지 확인하고, 저장되지 않은 것만 다시 해 주세요.${why}` };
  const made = keptResult()?.msg;
  const look = writtenToken() ? "다시 등록하지 말고 목록에서 확인해 주세요." : "화면을 새로 불러와 저장된 내용을 확인해 주세요.";
  return { ok: true, msg: `저장했습니다. 다만 저장한 뒤 처리에서 오류가 났습니다. ${look}${why}${made ? ` 저장 결과: ${made}` : ""}` };
}

/**
 * 저장 동작 감싸개. 입력 오류(FormError)·DB 오류가 나도 영어 오류 화면 대신
 * 폼이 있던 화면으로 돌아가 한글 안내를 보여 준다. (입력값은 FormKeeper가 다시 채운다)
 * duringCutover: 전환이 예약됐거나 진행 중이어도 받는다(전환 예약·취소). 되살리는 중에는 이것도 받지 않는다: 되살리면 사라진다.
 * duringRestore: 되살리는 중에도 받는다(DB 에 쓰지 않는 로그인만. 막으면 아무도 화면을 볼 수 없다). what: 느림 기록에 적을 이름
 */
export async function run<T>(fd: FormData | null, fn: () => Promise<T>, fallback = "/projects", opts: { duringCutover?: boolean; duringRestore?: boolean; what?: string } = {}): Promise<T> {
  return timed(opts.what ?? "저장", (done) => withOnceSlot(async () => {
    let leave: (() => Promise<void>) | undefined;
    try {
      // 전환이 예약됐거나 진행 중이면 저장을 받지 않는다(저장해도 전환 때 사라진다). 로그인·예약 취소만 예외(duringCutover)
      // DB 되살리기는 따로 본다: 전환 중에 되는 일도 되살리는 동안 저장하면 사라진다(5차 검토 60)
      if (!opts.duringCutover) leave = await enter();
      else if (!opts.duringRestore) {
        await ownScreen(await saver());
        if (await restoreHeld()) throw new FormError(RESTORE_HOLD_MSG);
      }
      if (fd)
        for (const [k, v] of fd.entries())
          if (typeof v === "string" && !SKIP.has(k) && !k.startsWith("$") && ASTRAL.test(v))
            throw new FormError("이모지 같은 그림 문자(😀 등)는 저장할 수 없습니다. 삭제하고 다시 저장해 주세요.");
      const out = await fn();
      done("됨");
      onceLeftover();
      return out;
    } catch (e) {
      if (isRedirectError(e)) {
        done(outcomeOf(getURLFromRedirectError(e)));
        // 만든 뒤 옮겨 가는 주소를 표에 적어 둔다: 같은 표가 다시 오면 그 화면으로 보낸다(firstTime)
        const url = getURLFromRedirectError(e), q = new URLSearchParams(url.split("#")[0].split("?")[1] ?? "");
        // 저장하지 않고 옮긴 것(권한 거절, 로그인 화면)은 표가 남는 것이 맞다
        if (!q.has("error") && !/^\/login\b/.test(url)) onceLeftover();
        await noteMade(url, q.get("msg") ?? q.get("error") ?? "");
      }
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      // 저장이 실패하면 한 번용 표도 그 트랜잭션과 함께 되돌아갔다(once.ts). 같은 화면에서 고쳐 다시 누를 수 있다
      const back = await comingFrom(fallback);
      const saved = savedBut(e);
      if (saved) {
        logError("action", "저장한 뒤 처리 실패", e, { path: back });
        redirect(withMsg(keptResult()?.url ?? back, saved.msg, saved.ok ? "msg" : "error"));
      }
      if (e instanceof DuplicateSubmit || e instanceof FormError) done("거절");
      if (e instanceof DuplicateSubmit) {
        const to = await againTo(e.token, back, !!fd && singles.has(fd)).catch((err) => {
          logError("once", "첫 저장의 결과를 읽지 못함", err, { path: back });
          return withMsg(back, AGAIN_UNREAD, "error");
        });
        redirect(to);
      }
      // 있던 화면으로 돌려보내지 않는다: 같은 번호의 다른 자료에 적던 내용이 다시 채워진다
      if (e instanceof OldData) redirect(withMsg("/projects", e.message, "error"));
      // 비밀번호는 브라우저에 보관하지 않아 다시 채워지지 않는다. 적었던 사람에게만 알린다(빈칸으로 다시 저장하면 바꾸지 않고 끝난다)
      const pass = fd && !back.startsWith("/login") && [...SKIP].some((k) => fd.get(k)) ? " 비밀번호는 다시 채워지지 않으니 한 번 더 입력해 주세요." : "";
      const none = await noneMade(e, String(fd?.get("_once") ?? "")), free = none && unusedToken() ? "&free=1" : "";
      // 그 자료가 없어져 다른 화면으로 돌아가면 비밀번호를 다시 적을 칸도 없다
      if (e instanceof FormError) redirect(withMsg(e instanceof GoneForm ? e.backFrom(back) : back, e instanceof GoneForm ? e.message : e.message + pass, "error", e.at) + free);
      logError("action", "저장 실패", e, { path: back });
      if (opts.what === "로그인") redirect(withMsg(back, LOGIN_ERROR, "error"));
      redirect(withMsg(back, dbMessage(e, none === false) + pass, "error") + free);
    } finally {
      await leave?.();
    }
  }));
}

/**
 * 화면을 옮기지 않고 그 자리에서 답을 돌려주는 저장 동작 감싸개 (표의 줄 「저장」 단추).
 * run 과 같은 검사를 하되, 실패해도 다른 줄에 적던 내용이 남도록 화면을 다시 불러오지 않는다.
 * once: 보낸 한 번용 표(등록이면). 저장이 안 됐을 때 그 표로 저장된 것이 있는지 본다(noneMade)
 */
export type Reply = {
  ok: boolean; msg: string; ver?: string;
  /** 화면이 옛것이라 받지 않았다(남이 고침·지움·승인): 화면이 새 내용을 받아 와야 한다. 저장 앞에서 알았든 잠근 뒤에 알았든 늘 단다(form.StaleForm) */
  stale?: boolean;
  /** 틀린 칸들. 화면이 그 줄의 칸에 표시한다(components/fieldNote.markBad) */
  bad?: BadAt[];
  /** 그대로 다시 해 볼 만한 실패(BusyError·DB가 바쁘거나 끊김). 첨부 파일 주소(lib/fileHttp)가 503 으로 답한다 */
  busy?: boolean;
  /** 만든 자료의 화면 주소(안내 문구 포함). 화면이 그리로 옮긴다 */
  href?: string;
  /** 안내가 가리키는 견적 항목 번호: 검색 조건에 맞지 않아도 표에 보인다(components/LineCells 의 LineBody) */
  line?: number;
  /**
   * 보낸 한 번용 표로 저장된 것을 확인했다. 화면은 이때만 표를 버린다(sendOnce). 없으면(거절·저장 막힘·DB 오류) 이번에 저장하지 않았다는 뜻일 뿐,
   * 답이 끊긴 앞 전송이 저장됐는지·아직 처리 중인지는 모르므로 같은 표로 다시 보내야 한다. reply 한 곳이 단다
   */
  settled?: boolean;
  /** 처음 것은 저장됐고 이번 내용은 그것과 달라 저장하지 않았다. 화면이 하나 더 등록할지 묻는다(useAsk) */
  changed?: boolean;
  /** 항목의 순서를 옮긴 저장: 옮기기 전·후 몇 번째인가(1부터). 같으면 이미 그쪽에 있어 옮기지 않았다 */
  moved?: Moved;
};
export async function reply<T extends Reply = Reply>(values: unknown[], fn: () => Promise<T>, once?: unknown): Promise<(T & Reply) | Reply> {
  return timed("항목 저장", (done) => withOnceSlot(async () => {
    let leave: (() => Promise<void>) | undefined;
    try {
      leave = await enter();
      if (values.some((v) => typeof v === "string" && ASTRAL.test(v)))
        throw new FormError("이모지 같은 그림 문자(😀 등)는 저장할 수 없습니다. 삭제하고 다시 저장해 주세요.");
      const out = await fn();
      done(out.ok ? "됨" : "거절");
      onceLeftover();
      if (out.ok) await noteMade(out.href, out.msg);
      return settle(out);
    } catch (e) {
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      const saved = savedBut(e);
      if (saved) {
        logError("action", "항목을 저장한 뒤 처리 실패", e, { path: await comingFrom("") });
        const made = keptResult();
        return settle({ ...saved, href: made?.url });
      }
      if (e instanceof DuplicateSubmit || e instanceof FormError) done("거절");
      if (e instanceof DuplicateSubmit)
        return againReply(e.token).catch((err) => {
          logError("once", "첫 저장의 결과를 읽지 못함", err);
          return { ok: false, msg: AGAIN_UNREAD };
        });
      if (e instanceof FormError) return settle({ ok: false, msg: e.message, ...(e instanceof StaleForm ? { stale: true } : {}), ...(e instanceof BusyError ? { busy: true } : {}), ...(e.at ? { bad: e.at } : {}) });
      logError("action", "항목 저장 실패", e, { path: await comingFrom("") });
      return settle({ ok: false, msg: dbMessage(e, (await noneMade(e, String(once ?? ""))) === false), busy: true });
    } finally {
      await leave?.();
    }
  }));
}
const settle = <T extends Reply>(r: T): T => (tokenUsed() ? { ...r, settled: true } : r);

/* ───── 같은 등록이 두 번 들어오는 것 막기 (연타·두 번 전송) ───── */

/** 폼에 숨겨 넣는 한 번용 표 */
export const newOnce = newOnceToken;
/** 표가 없거나 모양이 다른 요청: 처음 온 것인지 알 수 없으므로 저장하지 않는다(지문이 빈 저장을 받지 않는 ver.sameVer 와 같은 규칙) */
const NO_TOKEN = "저장 확인 정보가 누락되어 저장하지 않았습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.";

/** 같은 표가 두 번 왔을 때의 안내(첫 전송은 저장됨) */
const AGAIN = "이미 저장되었습니다. 저장이 두 번 전송되어 한 번만 저장했습니다. 그 뒤에 수정한 내용이 있으면 이 화면에서 다시 수정해 주세요.";

/** 이미 저장된 표인데 첫 저장의 결과를 읽지 못했다 */
const AGAIN_UNREAD = `서버 연결이 잠깐 끊겼습니다. ${UNREAD}`;

/** 같은 표가 왔는데 보낸 내용이 첫 전송과 다를 때: 다시 저장하면 두 번 등록되므로 받지 않되, 저장된 것처럼 알리지 않는다 */
export const CHANGED = "처음 보낸 내용은 이미 저장되었습니다. 이번에 보낸 내용은 처음 것과 달라, 두 번 등록되지 않게 저장하지 않았습니다. 저장된 내용을 열어 필요한 곳만 수정해 주세요.";
/** 하나 더 등록할지 묻는 폼에서 「취소」한 뒤에도 할 수 있는 일을 알린다 */
const ONE_MORE = " 이것을 따로 하나 더 등록하려면 다시 눌러 주세요.";

/**
 * 두 번 눌림 방지 표의 지난 줄 정리. 한 화면을 열어 둘 수 있는 가장 긴 때보다 길게 90일 둔다:
 * 예전엔 이틀이라, 사흘 전에 저장되고 답만 끊긴 화면에서 다시 누르면 표가 이미 지워져 두 번 등록됐다(5차 검토 53).
 * 새 표를 맡길 때마다 같이 지운다: 확률로 가끔 지우지 않고, 가져오기 작업에 맡기지도 않는다(전환 뒤 작업을 멈춰도 표가 쌓이지 않게).
 * 지난 줄은 created_at 색인으로 찾으므로 보통 0줄이고 가볍다. 정리가 실패해도 저장은 막지 않는다(기록만 남김).
 */
export async function pruneOnceTokens() {
  try {
    await exec("DELETE FROM app_submit_token WHERE created_at < DATE_SUB(?, INTERVAL 90 DAY)", [nowKst()]);
  } catch (e) {
    logError("once", "지난 한 번용 표를 삭제하지 못함", e);
  }
}

/** 표를 맡겼는데 어떤 트랜잭션도 가져가지 않았다: 만드는 저장이 트랜잭션(db.tx)을 쓰지 않는 것이라 두 번 저장을 못 막는다 */
function onceLeftover() {
  const t = unusedToken();
  if (!t) return;
  const msg = "[once] firstTime 을 불렀지만 만드는 저장이 db.tx 를 사용하지 않아 표가 기록되지 않았다";
  if (process.env.NODE_ENV === "test") throw new OnceMisuse(msg);
  logError("once", msg);
}

/** 이번 요청에서 적힌 표에 첫 저장의 결과를 적는다(저장과 함께 적어야 하는 것은 once.keepResult): 만든 자료로 가는 주소와 안내 글(번호·빠진 것 등은 다시 보낸 사람에게도 알려야 한다) */
async function noteMade(url: string | undefined, msg: string) {
  const t = writtenToken();
  if (!t || (url && !url.startsWith("/"))) return;
  try {
    await exec(MADE_SQL, [...madeParams({ msg, url }), t]);
  } catch (e) {
    logError("once", "첫 저장의 결과를 기록하지 못함", e);
  }
}
type Made = { made_url: string | null; made_msg: string | null; body_sig: string | null };
const madeOf = (token: string) => one<Made>("SELECT made_url, made_msg, body_sig FROM app_submit_token WHERE token = ?", [token]);
/** 첫 전송과 보낸 내용이 다른가. 예전 줄(지문 없음)은 모르므로 같다고 본다: 그때의 안내(AGAIN)가 「고친 내용이 있으면 다시 고쳐 달라」고 함께 적는다 */
const isChanged = (m: Made | undefined) => !!m?.body_sig && !!heldSig() && m.body_sig !== heldSig();
/** 같은 표가 다시 왔을 때의 안내. 첫 저장의 안내 글을 알면 이어 붙인다 */
const againMsg = (m: Made | undefined, single = false) => {
  const head = isChanged(m) ? CHANGED + (single ? "" : ONE_MORE) : AGAIN;
  return m?.made_msg ? `${head} 첫 저장 결과: ${m.made_msg}` : head;
};

/** 한 번만 할 수 있는 저장의 폼(firstTime 의 single) */
const singles = new WeakSet<FormData>();
/**
 * 같은 표가 다시 왔을 때 보낼 곳: 첫 전송이 만든 화면, 아직 모르면(첫 전송이 끝나는 중) 폼이 있던 화면.
 * 고쳐서 다시 보낸 것이면 폼이 있던 화면으로 돌아가 하나 더 등록할지 묻게 한다(again, FormKeeper). 예전엔 처음 것의 화면으로 보내, 고친 것을 등록할 길이 없었다
 */
async function againTo(token: string, back: string, single: boolean) {
  const m = await madeOf(token);
  if (isChanged(m) && !single) return withMsg(back, againMsg(m), "error") + "&again=1";
  return withMsg(m?.made_url ?? back, againMsg(m, single), isChanged(m) ? "error" : "msg");
}
/** againTo 의 그 자리 저장(reply) 판 */
async function againReply(token: string): Promise<Reply> {
  const m = await madeOf(token), msg = againMsg(m), changed = isChanged(m);
  return { ok: !changed, msg, settled: true, ...(changed ? { changed } : {}), href: m?.made_url ? withMsg(m.made_url, msg, changed ? "error" : "msg") : undefined };
}

/**
 * 이 폼 전송을 처음 처리하는 것이면 true. 같은 표가 이미 저장에 쓰였으면 첫 저장의 결과(만든 화면·안내 글)로 답하고 끝낸다(run 은 그 화면으로 옮기고 reply 는 답의 href·msg).
 * 첫 저장이 이제 막 끝나 결과를 아직 모르면 false. 보낸 내용이 첫 전송과 다르면 저장된 것처럼 알리지 않고 고친 내용은 저장되지 않았다고 알린다(5차 검토 51).
 * 화면에는 <Once />를 넣고, 겹침·사용 중지 같은 검사보다 먼저 부른다: 거꾸로면 방금 내가 등록한 것과 겹친다고 잘못 알린다.
 * rows: 줄마다 제 표나 지문이 있는 저장(「일괄 저장」, 견적 항목·법인카드 사용 등록). 첫 저장으로 화면의 줄이 늘고 바뀌거나, 답이 끊긴 뒤 줄을 더 적어 다시 보낸다.
 *   그래서 다르면 거절하지 않고 새 저장으로 본다. 두 번 저장은 줄마다 막는다(고친 줄은 지문, 새 줄은 claimRow·rowsOnce).
 * single: 하나 더 만들 수 없는 저장(이미 페이먼트로 묶인 항목)이면 준다. 고쳐서 다시 와도 하나 더 할지 묻지 않고 처음 것의 화면으로 보낸다.
 * 표는 그 요청의 첫 db.tx 가 저장과 함께 적는다(once.ts): 저장이 실패하면 표도 되돌아가고, 동시에 두 번 오면 늦은 쪽이 멈춘다.
 */
export async function firstTime(fd: FormData, opts: { rows?: boolean; single?: boolean } = {}): Promise<boolean> {
  if (opts.single) singles.add(fd);
  const t = String(fd.get("_once") ?? "");
  if (!isOnceToken(t)) throw new FormError(NO_TOKEN);
  const sig = bodySig(typedOf(fd));
  await pruneOnceTokens();
  holdToken(t, sig);
  const hit = await madeOf(t);
  if (!hit) return true;
  if (opts.rows && isChanged(hit)) {
    dropToken();
    return true;
  }
  if (isChanged(hit) || hit.made_url || hit.made_msg) throw new DuplicateSubmit(t);
  dropToken();
  return false;
}

/**
 * 등록 폼에서 사람이 적고 고른 것. 첫 전송과 같은지는 이것으로 견준다: 사람이 고치지 않았는데 화면이 바꾼 값까지 견주면 「하나 더 등록할까요?」를 물어 두 번 등록하게 된다.
 * 참여 직원은 고른 차례에 뜻이 없어 늘 같은 차례로 놓는다(sameSaved.sameMembers 와 같은 규칙).
 * 빼는 것: 숨은 확인값(_·$ 로 시작), 돌아갈 주소(back), 확인하라고 물을 때만 나오는 칸(ASK_OKS: 첫 전송 뒤 그 프로젝트가 승인되면 다시 누를 때 새로 묻고 채운다). 화면이 미리 넣은 값(오늘 날짜·다음 순서)은 되채우기(FormKeeper)가 보낸 값 그대로 돌려 놓으므로 따로 가리지 않는다.
 */
/** 물을 때만 나오는 확인 칸: 확인 창이 채우는 것과, 겹치는 자료가 있을 때 나오는 체크(「다른 계산서임」·비슷한 이름). 첫 전송이 저장된 뒤 다시 누르면 방금 저장한 그 자료 때문에 새로 나온다 */
const ASK_OKS: readonly string[] = [...SCREEN_OKS, SAME_OK, SIMILAR_OK];
const typedOf = (fd: FormData) => {
  const all = [...fd.entries()].filter(([k]) => !/^[_$]/.test(k) && k !== "back" && !ASK_OKS.includes(k)).map(([k, v]) => [k, typeof v !== "string" ? v.name : v]);
  return [...all.filter(([k]) => k !== "member"), ...all.filter(([k]) => k === "member").sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0))];
};

/** 보낸 내용의 지문. 비밀번호가 든 폼도 있으므로 서버 열쇠로 만든다(지문만 보고 맞혀 볼 수 없게) */
export const bodySig = (v: unknown) => createHmac("sha256", process.env.SESSION_SECRET ?? "").update(JSON.stringify(v)).digest("hex").slice(0, 16);

/**
 * 한 번 저장에 새 자료가 여럿 들어올 때(페이먼트 표의 새 줄): 새 줄마다 제 표를 갖고, 저장하는 트랜잭션 안에서 줄마다 표를 적는다.
 * 줄의 「등록」과 표 전체의 「일괄 저장」이 같은 줄의 같은 표를 쓰므로, 어느 단추로 몇 번 와도 한 번만 등록된다(예전엔 두 단추의 표가 달라 두 번 들어갔다).
 * first 가 false 면 이미 쓴 표다: 그 줄은 건너뛰고, same 이 false 면(첫 전송 뒤 내용을 고침) 고친 것은 저장되지 않았다고 알린다. ref·made 는 첫 저장이 만든 자료와 안내 글(noteRow).
 * sig: 그 줄 내용의 지문(bodySig). 바뀌었는지는 화면이 짐작하지 않고 여기서 견준다(5차 검토 57).
 * 저장이 되돌려지면 표도 함께 되돌아간다. 같은 표가 동시에 오면 앞의 저장이 끝날 때까지 기다렸다 안다.
 * 프로젝트처럼 두 저장이 함께 잠그는 행을 먼저 잠근 뒤 부른다(표를 기다리다 서로 막히지 않게).
 */
export async function claimRow(token: string, c: Db, sig: string): Promise<UsedRow & { first: boolean }> {
  if (!isOnceToken(token)) throw new FormError(NO_TOKEN);
  const r = await exec("INSERT IGNORE INTO app_submit_token (token, created_at, body_sig) VALUES (?, ?, ?)", [token, nowKst(), sig], c);
  if (r.affectedRows > 0) return { first: true, same: true, ref: null };
  return { first: false, ...rowOf(await one<RowMade>(`${ROW_MADE} FOR SHARE`, [token], c), sig) };
}
/** 이미 쓴 줄 표. made: 첫 저장의 안내 글(noteRow 가 적은 것). 답이 끊긴 사람은 풀린 팀장 승인 같은 안내를 아직 듣지 못했다 */
export type UsedRow = { same: boolean; ref: string | null; made?: string };
type RowMade = { body_sig: string | null; made_ref: string | null; made_msg: string | null };
const ROW_MADE = "SELECT body_sig, made_ref, made_msg FROM app_submit_token WHERE token = ?";
const rowOf = (was: RowMade | undefined, sig: string): UsedRow => ({ same: !was?.body_sig || was.body_sig === sig, ref: was?.made_ref ?? null, made: was?.made_msg ?? undefined });
/** 이 줄의 표가 이미 쓰였으면 그 결과(claimRow 와 같은 뜻), 처음이면 null. 적은 값·잠김을 검사하기 전에 묻는다: 이미 등록된 줄을 그 뒤 바뀐 규칙으로 거절하지 않게(firstTime 과 같은 까닭) */
export async function usedRow(token: string, sig: string): Promise<UsedRow | null> {
  if (!isOnceToken(token)) throw new FormError(NO_TOKEN);
  const was = await one<RowMade>(ROW_MADE, [token]);
  return was ? rowOf(was, sig) : null;
}
/** claimRow 로 받은 줄이 만든 자료와 그 저장의 안내 글을 표에 적는다(같은 트랜잭션에서) */
export const noteRow = (token: string, ref: string | number, msg: string, c: Db) =>
  exec("UPDATE app_submit_token SET made_ref = ?, made_msg = ? WHERE token = ?", [String(ref), msg.slice(0, 500) || null, token], c);

/**
 * 이번 전송이 속한 묶음들. 첫 전송의 폼 표가 묶음의 이름이고, 줄 표와 폼 표의 form_token 에 적는다.
 * 「하나 더 등록」에 확인하면 폼의 표는 바뀌지만, 함께 온 줄을 따라 첫 전송의 묶음에 그대로 든다(맨 앞이 이어 적을 묶음)
 */
async function groupsOf(fd: FormData, sent: string[], c: Db): Promise<string[]> {
  const form = String(fd.get("_once") ?? "");
  const was = await rows<{ token: string; g: string }>("SELECT token, form_token g FROM app_submit_token WHERE token IN (?) AND form_token IS NOT NULL", [[form, ...sent]], c);
  return [...new Set([...was.filter((r) => r.token === form), ...was].map((r) => r.g).concat(form))];
}
/** 여러 줄을 함께 보낸 폼이 이번에 등록한 줄들을 적는다(noteRow). 어느 전송에서 등록했는지도 적어 leftRows 가 본다. 등록한 줄이 없어도 부른다 */
export async function noteRows(fd: FormData, sent: string[], made: { token: string; ref: string | number }[], msg: string, c: Db) {
  const [group] = await groupsOf(fd, sent, c);
  for (const m of made) await noteRow(m.token, m.ref, msg, c);
  await exec("UPDATE app_submit_token SET form_token = ? WHERE token IN (?) AND form_token IS NULL", [group, [String(fd.get("_once") ?? ""), ...made.map((m) => m.token)]], c);
}
/**
 * 앞선 전송이 등록했는데 이번에는 오지 않은 줄들이 만든 자료 번호: 답이 끊겨 등록된 줄 모르고 제외하거나 비운 것이다.
 * sent: 이번에 내용을 담아 온 줄의 표. lost: 줄만 따로 등록하다 답이 끊긴 뒤 제외한 줄의 표(화면이 보낸다). 그 자료가 아직 있는지는 부른 쪽이 본다(leftNote)
 */
export async function leftRows(fd: FormData, sent: string[], c: Db, lost: string[] = []): Promise<string[]> {
  const here = new Set(sent);
  return (await rows<{ token: string; ref: string }>("SELECT token, made_ref ref FROM app_submit_token WHERE (form_token IN (?) OR token IN (?)) AND made_ref IS NOT NULL ORDER BY made_ref + 0", [await groupsOf(fd, sent, c), ["", ...lost]], c))
    .filter((r) => !here.has(r.token)).map((r) => r.ref);
}
/** 제외했지만 이미 등록되어 있는 줄들의 안내. names: 그 가운데 아직 있는 자료의 이름과 금액 */
export const leftNote = (names: string[]) =>
  names.length ? `이번에 제외한 ${names.length}건(${names.slice(0, 3).join(", ")}${names.length > 3 ? " 등" : ""})은 앞선 저장에서 이미 등록되었습니다. 필요 없으면 목록에서 삭제해 주세요.` : "";

/**
 * 여러 줄을 한 번에 등록하는 폼(견적 항목·법인카드 사용)의 줄 표. firstTime(rows) 바로 뒤에 부른다. 이미 등록된 줄이면 그 결과, 새로 등록할 줄이면 null.
 * 첫 전송 뒤 내용을 고친 줄이면 하나 더 등록할지 묻게 하고(DuplicateSubmit → againTo), 「확인」해 새 폼 표로 온 것이면 새로 등록한다. 묻는 것은 고친 줄에만 해당하고, 그대로인 줄은 그때도 건너뛴다.
 * 예전엔 폼에만 표가 있어, 답이 끊긴 뒤 줄을 더 적고 「확인」하면 앞 줄까지 또 등록됐다.
 */
export function rowsOnce(fd: FormData) {
  const more = !!unusedToken();
  const seen = (u: UsedRow | null) => {
    if (!u || u.same) return u;
    if (more) return null;
    throw new DuplicateSubmit(String(fd.get("_once") ?? ""));
  };
  return {
    /** 적은 값·잠김을 검사하기 전에 */
    known: async (token: string, sig: string) => seen(await usedRow(token, sig)),
    /** 저장 트랜잭션 안에서, 그 줄을 적기 전에. 하나 더 등록하는 줄은 지문을 새 내용으로 바꿔, 그 뒤 또 끊겨도 한 번만 등록한다 */
    claim: async (token: string, sig: string, c: Db) => {
      const u = await claimRow(token, c, sig);
      if (u.first) return null;
      const was = seen(u);
      if (!was) await exec("UPDATE app_submit_token SET body_sig = ? WHERE token = ?", [sig, token], c);
      return was;
    },
  };
}
/** 이미 등록된 줄을 건너뛰었다는 안내. made: 그 줄들의 첫 저장 안내. 답이 끊긴 사람은 풀린 팀장 승인을 아직 듣지 못했다 */
export const skipNote = (made: (string | undefined)[], what = "") => {
  const said = [...new Set(made)].filter(Boolean);
  return made.length ? `${what}${made.length}건은 이미 등록되어 있어 중복 등록하지 않았습니다.${said.length ? ` 첫 저장 결과: ${said.join(" ")}` : ""}` : "";
};

/* ───── 두 사람이 같은 자료를 고칠 때 나중 저장이 앞사람 것을 말없이 덮는 것 막기 ───── */

// 저장 때 견주기는 잠근 뒤에만 한다(fresh.lockFresh). 잠그기 전에 견주던 checkVer 는 없앴다
export { sameVer, STALE_ROW, STALE_SAVE, verOf } from "./ver";

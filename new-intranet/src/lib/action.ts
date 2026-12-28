import "server-only";
import { savesBlocked } from "./cutover";
import { isOnceToken, newOnceToken } from "./onceToken";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { DB_LIMITS, exec, nowKst, one } from "./db";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { DuplicateSubmit, OnceMisuse, holdToken, onceMode, unusedToken, withOnceSlot, writtenToken } from "./once";
import { FormError, stripMsg, withMsg } from "./form";
import { logError } from "./log";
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
  if (d.code === "PROTOCOL_SEQUENCE_TIMEOUT")
    return `서버가 너무 오래 답하지 않아 멈췄습니다. 저장되지 않았으니 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  if (["ECONNREFUSED", "PROTOCOL_CONNECTION_LOST", "ETIMEDOUT", "ECONNRESET", "ENOENT", "EPIPE"].includes(d.code ?? ""))
    return `서버 연결이 잠깐 끊겼습니다. 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
  return "저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요. 계속되면 관리자에게 알려 주세요.";
}

/** 옛 표(utf8mb3)는 이모지 같은 4바이트 글자를 저장하지 못한다 */
const ASTRAL = /[\u{10000}-\u{10FFFF}]/u;
const SKIP = new Set(["pass", "neo_pass", "current", "next", "next2"]);

/**
 * 저장 동작 감싸개. 입력 오류(FormError)·DB 오류가 나도 영어 오류 화면 대신
 * 폼이 있던 화면으로 돌아가 한글 안내를 보여 준다. (입력값은 FormKeeper가 다시 채운다)
 */
export async function run<T>(fd: FormData | null, fn: () => Promise<T>, fallback = "/projects", opts: { duringCutover?: boolean } = {}): Promise<T> {
  return withOnceSlot("run", async () => {
    try {
      // 전환이 예약됐거나 진행 중이면 저장을 받지 않는다(저장해도 전환 때 사라진다). 로그인·예약 취소만 예외
      if (!opts.duringCutover) {
        const blocked = await savesBlocked();
        if (blocked) throw new FormError(blocked);
      }
      if (fd)
        for (const [k, v] of fd.entries())
          if (typeof v === "string" && !SKIP.has(k) && !k.startsWith("$") && ASTRAL.test(v))
            throw new FormError("이모지 같은 그림 글자(😀 등)는 저장할 수 없습니다. 지우고 다시 저장해 주세요.");
      const out = await fn();
      onceLeftover();
      return out;
    } catch (e) {
      if (isRedirectError(e)) {
        onceLeftover();
        // 만든 뒤 옮겨 가는 주소를 표에 적어 둔다: 같은 표가 다시 오면 그 화면으로 보낸다(firstTime)
        const url = getURLFromRedirectError(e), q = new URLSearchParams(url.split("#")[0].split("?")[1] ?? "");
        await noteMade(url, q.get("msg") ?? q.get("error") ?? "");
      }
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      // 저장이 실패하면 한 번용 표도 그 트랜잭션과 함께 되돌아갔다(once.ts). 같은 화면에서 고쳐 다시 누를 수 있다
      const back = await comingFrom(fallback);
      if (e instanceof DuplicateSubmit) redirect(await againTo(e.token, back));
      if (e instanceof FormError) redirect(withMsg(back, e.message, "error"));
      logError("action", "저장 실패", e, { path: back });
      redirect(withMsg(back, dbMessage(e), "error"));
    }
  });
}

/**
 * 화면을 옮기지 않고 그 자리에서 답을 돌려주는 저장 동작 감싸개 (표의 줄 「저장」 단추).
 * run 과 같은 검사를 하되, 실패해도 다른 줄에 적던 내용이 남도록 화면을 다시 불러오지 않는다.
 */
export type Reply = {
  ok: boolean; msg: string; ver?: string;
  /** 다른 사람이 먼저 고쳐 받지 않았다: 화면이 새 내용을 받아 와야 한다. 저장 앞에서 알았든 잠근 뒤에 알았든 늘 단다 */
  stale?: boolean;
  /** 만든 자료의 화면 주소(안내 문구 포함). 화면이 그리로 옮긴다 */
  href?: string;
};
export async function reply(values: unknown[], fn: () => Promise<Reply>): Promise<Reply> {
  return withOnceSlot("reply", async () => {
    try {
      const blocked = await savesBlocked();
      if (blocked) throw new FormError(blocked);
      if (values.some((v) => typeof v === "string" && ASTRAL.test(v)))
        throw new FormError("이모지 같은 그림 글자(😀 등)는 저장할 수 없습니다. 지우고 다시 저장해 주세요.");
      const out = await fn();
      onceLeftover();
      if (out.ok) await noteMade(out.href, out.msg);
      return out;
    } catch (e) {
      unstable_rethrow(e);
      if (e instanceof OnceMisuse) throw e;
      if (e instanceof DuplicateSubmit) return againReply(e.token);
      if (e instanceof FormError) return { ok: false, msg: e.message };
      logError("action", "항목 저장 실패", e);
      return { ok: false, msg: dbMessage(e, false) };
    }
  });
}

/* ───── 같은 등록이 두 번 들어오는 것 막기 (연타·두 번 전송) ───── */

/** 폼에 숨겨 넣는 한 번용 표 */
export const newOnce = newOnceToken;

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

/** 이번 요청에서 적힌 표에 첫 저장의 결과를 적는다: 만든 자료로 가는 주소와 안내 글(번호·빠진 것 등은 다시 보낸 사람에게도 알려야 한다) */
async function noteMade(url: string | undefined, msg: string) {
  const t = writtenToken();
  if (!t || (url && !url.startsWith("/"))) return;
  try {
    await exec("UPDATE app_submit_token SET made_url = ?, made_msg = ? WHERE token = ?", [url ? stripMsg(url).slice(0, 500) : null, msg.slice(0, 500) || null, t]);
  } catch (e) {
    logError("once", "첫 저장의 결과를 적지 못함", e);
  }
}
type Made = { made_url: string | null; made_msg: string | null };
const madeOf = (token: string) => one<Made>("SELECT made_url, made_msg FROM app_submit_token WHERE token = ?", [token]);
/** 같은 표가 다시 왔을 때의 안내. 첫 저장의 안내 글을 알면 이어 붙인다 */
const againMsg = (m: Made | undefined) => (m?.made_msg ? `${AGAIN} 첫 저장 결과: ${m.made_msg}` : AGAIN);

/** 같은 표가 다시 왔을 때 보낼 곳: 첫 전송이 만든 화면, 아직 모르면(첫 전송이 끝나는 중) 폼이 있던 화면 */
async function againTo(token: string, back: string) {
  const m = await madeOf(token);
  return withMsg(m?.made_url ?? back, againMsg(m));
}
/** againTo 의 그 자리 저장(reply) 판 */
async function againReply(token: string): Promise<Reply> {
  const m = await madeOf(token), msg = againMsg(m);
  return { ok: true, msg, href: m?.made_url ? withMsg(m.made_url, msg) : undefined };
}

/**
 * 이 폼 전송을 처음 처리하는 것이면 true. 같은 표가 이미 저장에 쓰였으면 false(두 번째 전송).
 * 첫 저장의 결과(만든 화면·안내 글)를 알면 false 대신 그것을 돌려준다: run 은 그 화면으로 옮기고 reply 는 답의 href·msg 로(아직 모르면 false).
 * 화면에는 <Once />를 넣고, 만드는 저장 바로 앞에서 부른다. 표는 그 요청의 첫 db.tx 가 저장과 함께 적는다(once.ts):
 * 저장이 실패하면 표도 되돌아가고, 동시에 두 번 오면 늦은 쪽이 멈춘다.
 */
export async function firstTime(fd: FormData): Promise<boolean> {
  const t = String(fd.get("_once") ?? "");
  if (!t) return true; // 표를 넣지 않는 폼(고치는 저장 등)
  // 모양이 틀린 표를 없는 것으로 치면 두 번 저장이 말없이 뚫린다: 저장하지 않고 알린다
  if (!isOnceToken(t)) throw new FormError("화면 정보가 맞지 않아 저장하지 않았습니다. 화면을 새로 불러와 다시 저장해 주세요.");
  const hit = await madeOf(t);
  if (hit) {
    if (hit.made_url && onceMode() === "run") redirect(withMsg(hit.made_url, againMsg(hit)));
    if (hit.made_url || hit.made_msg) throw new DuplicateSubmit(t); // reply 가 첫 저장의 결과(주소·안내)를 답에 담는다
    return false;
  }
  await pruneOnceTokens();
  holdToken(t);
  return true;
}

/* ───── 두 사람이 같은 자료를 고칠 때 나중 저장이 앞사람 것을 말없이 덮는 것 막기 ───── */

// 저장 때 견주기는 잠근 뒤에만 한다(fresh.lockFresh). 잠그기 전에 견주던 checkVer 는 없앴다
export { sameVer, STALE_ROW, STALE_SAVE, verOf } from "./ver";

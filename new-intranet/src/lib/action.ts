import "server-only";
import { savesBlocked } from "./cutover";
import { createHash, randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { exec, nowKst } from "./db";
import { FormError, stripMsg, withMsg } from "./form";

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
 * (칸 이름만 원문에서 읽어 붙인다). refilled: 화면을 다시 불러 입력값을 채워 주는 저장인가(run). 표의 줄 저장(reply)은 화면을 그대로 둔다.
 */
export function dbMessage(e: unknown, refilled = true): string {
  const d = (e ?? {}) as DbErr;
  const col = /column '([^']+)'/i.exec(d.sqlMessage ?? "")?.[1];
  const at = col ? ` (칸: ${col})` : "";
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
    case 1205:
    case 1213:
      return "다른 사람이 같은 자료를 저장하는 중이었습니다. 잠시 뒤 다시 저장해 주세요.";
    case 1062:
      return "같은 내용이 이미 등록되어 있습니다.";
  }
  if (["ECONNREFUSED", "PROTOCOL_CONNECTION_LOST", "ETIMEDOUT", "ECONNRESET", "ENOENT", "EPIPE"].includes(d.code ?? ""))
    return `데이터베이스 연결이 잠깐 끊겼습니다. 잠시 뒤 다시 시도해 주세요.${refilled ? " 입력한 내용은 화면에 다시 채워 두었습니다." : ""}`;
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
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    // 저장이 실패했으면 한 번용 표를 돌려놓는다. 같은 화면에서 고쳐 다시 누를 수 있어야 한다(「이미 등록」이라고 답하지 않게)
    if (fd) await release(fd);
    const back = await comingFrom(fallback);
    if (e instanceof FormError) redirect(withMsg(back, e.message, "error"));
    console.error("[action]", e);
    redirect(withMsg(back, dbMessage(e), "error"));
  }
}

/**
 * 화면을 옮기지 않고 그 자리에서 답을 돌려주는 저장 동작 감싸개 (표의 줄 「저장」 단추).
 * run 과 같은 검사를 하되, 실패해도 다른 줄에 적던 내용이 남도록 화면을 다시 불러오지 않는다.
 */
export type Reply = { ok: boolean; msg: string; ver?: string };
export async function reply(values: unknown[], fn: () => Promise<Reply>): Promise<Reply> {
  try {
    const blocked = await savesBlocked();
    if (blocked) throw new FormError(blocked);
    if (values.some((v) => typeof v === "string" && ASTRAL.test(v)))
      throw new FormError("이모지 같은 그림 글자(😀 등)는 저장할 수 없습니다. 지우고 다시 저장해 주세요.");
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof FormError) return { ok: false, msg: e.message };
    console.error("[action]", e);
    return { ok: false, msg: dbMessage(e, false) };
  }
}

/* ───── 같은 등록이 두 번 들어오는 것 막기 (연타·두 번 전송) ───── */

/** 폼에 숨겨 넣는 한 번용 표 */
export const newOnce = () => randomUUID();

/** 이번 요청이 차지한 한 번용 표. 저장이 실패하면 run 이 이 표만 지운다(앞서 성공한 전송의 표는 건드리지 않는다) */
const claimed = new WeakMap<FormData, string>();
async function release(fd: FormData) {
  const t = claimed.get(fd);
  if (!t) return;
  claimed.delete(fd);
  try {
    await exec("DELETE FROM app_submit_token WHERE token = ?", [t]);
  } catch (e) {
    console.error("[once]", e);
  }
}

/**
 * 두 번 눌림 방지 표의 지난 줄 정리. 표는 화면을 연 뒤 저장할 때까지만 쓰이므로 이틀 지난 것은 지운다.
 * 새 표를 적을 때마다 같이 지운다: 확률로 가끔 지우지 않고(G7-02), 가져오기 작업에 맡기지도 않는다(전환 뒤 작업을 멈춰도 표가 쌓이지 않게).
 * 지난 줄은 created_at 색인으로 찾으므로 보통 0줄이고 가볍다. 정리가 실패해도 저장은 막지 않는다(기록만 남김).
 */
async function pruneOnceTokens() {
  try {
    await exec("DELETE FROM app_submit_token WHERE created_at < DATE_SUB(?, INTERVAL 2 DAY)", [nowKst()]);
  } catch (e) {
    console.error("[once prune]", e);
  }
}

/**
 * 이 폼 전송을 처음 처리하는 것이면 true. 같은 표가 이미 쓰였으면 false(두 번째 전송).
 * 화면에는 <Once />를 넣고, 저장 동작은 run 안에서 이 함수를 부른다. 뒤이은 저장이 실패하면 run 이 표를 돌려놓는다.
 */
export async function firstTime(fd: FormData): Promise<boolean> {
  const t = String(fd.get("_once") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(t)) return true;
  try {
    await exec("INSERT INTO app_submit_token (token, created_at) VALUES (?, ?)", [t, nowKst()]);
    claimed.set(fd, t);
    await pruneOnceTokens();
    return true;
  } catch (e) {
    if ((e as DbErr).errno === 1062) return false;
    throw e;
  }
}

/* ───── 두 사람이 같은 자료를 고칠 때 나중 저장이 앞사람 것을 말없이 덮는 것 막기 ───── */

/** 화면을 열었을 때의 내용 지문. 저장할 때 지금 DB 내용의 지문과 다르면 그사이 누가 고친 것이다. */
export function verOf(row: object | null | undefined, keys: string[]): string {
  if (!row) return "";
  const r = row as Record<string, unknown>;
  const s = keys.map((k) => String(r[k] ?? "")).join("\u0001");
  return createHash("sha1").update(s).digest("hex").slice(0, 16);
}

export function checkVer(fd: FormData, row: object, keys: string[], field = "_ver") {
  const sent = String(fd.get(field) ?? "");
  if (sent && sent !== verOf(row, keys))
    throw new FormError("이 화면을 연 뒤에 다른 사람이 같은 내용을 고쳤습니다. 내가 적던 내용은 다시 채워 두었습니다. 확인하고 한 번 더 저장하면 내 내용으로 저장됩니다.");
}

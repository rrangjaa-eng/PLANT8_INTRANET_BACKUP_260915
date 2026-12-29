/**
 * 두 번 눌림 방지 표(app_submit_token)를 「만드는 저장」과 같은 트랜잭션에 적는다.
 * 예전엔 표를 저장 앞에 따로 적고 실패하면 지웠다. 표의 줄 「등록」(reply)은 실패해도 지우지 않아,
 * 같은 줄을 다시 보내면 아무것도 저장되지 않았는데 「이미 등록되었습니다」가 떴다.
 * 이제 run·reply 가 요청마다 자리를 만들고, firstTime 이 표를 맡겨 두면 그 요청의 첫 트랜잭션(db.tx)이 표를 함께 적는다.
 * 저장이 실패하면 표도 함께 되돌아가고, 같은 표가 동시에 두 번 오면 늦은 쪽 트랜잭션이 DuplicateSubmit 으로 멈춘다.
 * db.ts 와 action.ts 가 함께 쓰므로 DB 를 부르지 않는다.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { stripMsg } from "./form";
import type { Member } from "./roles";

/** 첫 저장의 결과: 안내 글, 만든 화면 주소, 만든 자료의 번호 */
export type Made = { msg: string; url?: string; num?: number };
/** gate: 저장 관문(saveGate.ts)의 진행 중 표시. at = 마지막으로 새로 적은 때(ms) */
type Gate = { id: string; at: number };
/** kept: 전환 때 남는 자료(리저브 장부)를 만드는 저장. 표와 함께 적는다(app_submit_token.kept) */
type Slot = { token?: string; sig?: string; kept?: boolean; written?: string; used?: boolean; made?: Made; actor?: Member; gate?: Gate; saved?: "all" | "part" };
const slots = new AsyncLocalStorage<Slot>();

export class DuplicateSubmit extends Error {
  constructor(public token: string) {
    super("같은 저장이 두 번 전송되었습니다.");
  }
}

/** 코드 실수(시험에서만 던짐): run·reply 가 안내로 바꾸지 않고 그대로 올린다 */
export class OnceMisuse extends Error {}

/** 요청 하나의 자리. run·reply 가 만든다. 화면 밖의 저장(복구 명령·시험)은 이것으로 직접 감싼다 */
export const withOnceSlot = <T>(fn: () => Promise<T>) => slots.run({}, fn);
export const inOnceSlot = () => !!slots.getStore();
/** 이 요청에서 로그인을 확인한 사람. session.requireUser 가 적고, 저장 트랜잭션(db.tx)이 시작할 때 지금 자격과 견준다(actorRole.ts) */
export const noteActing = (m: Member) => {
  const s = slots.getStore();
  if (s) s.actor = m;
};
export const actingMember = () => slots.getStore()?.actor;

/** 이번 요청이 지난 저장 관문. db.ts 가 오래 걸리는 저장의 표시를 새로 적는 데 쓴다 */
export const gate = () => slots.getStore()?.gate;
export function holdGate(id: string) {
  const s = slots.getStore();
  if (s) s.gate = { id, at: Date.now() };
}

/** firstTime 이 표를 맡긴다. run·reply 밖에서 부르면 표가 어디에도 적히지 않으므로 멈춘다 */
export function holdToken(token: string, sig: string, kept = false) {
  const s = slots.getStore();
  if (!s) throw new Error("[once] firstTime 은 run·reply 안에서만 부른다");
  s.token = token;
  s.sig = sig;
  s.kept = kept;
}
/** 이번에 보낸 내용의 지문(action.bodySig). 표와 함께 적고, 같은 표가 다시 왔을 때 견준다 */
export const heldSig = () => slots.getStore()?.sig;
/** 이미 쓴 표였다: 맡긴 것을 거둔다 */
export function dropToken() {
  const s = slots.getStore();
  if (s) { s.token = undefined; s.used = true; }
}
/** 맡긴 표가 전환 때 남는 자료를 만드는 저장의 것인가 */
export const tokenKept = () => !!slots.getStore()?.kept;

/** db.tx 가 트랜잭션을 열 때 한 번 가져간다. 되돌려지면 giveBack 으로 다시 맡긴다 */
export function takeToken(): string | undefined {
  const s = slots.getStore();
  const t = s?.token;
  if (s) s.token = s.made = undefined;
  return t;
}
export function giveBack(token: string) {
  const s = slots.getStore();
  if (s && !s.written) s.token = token;
}
export function tokenWritten(token: string) {
  const s = slots.getStore();
  if (s) s.written = token;
}
/**
 * 이 요청이 저장한 것이 있는가: all 저장됨, part 앞의 트랜잭션은 저장되고 뒤의 것은 실패함(일부만 저장됨), 없으면 아무것도 저장하지 않음.
 * 표가 있든 없든 db.tx 가 적는다: 표로만 알면 고치기·결재는 저장한 뒤 안내를 만들다 실패해도 저장하지 못했다고 알린다.
 */
export const savedState = () => slots.getStore()?.saved;
/** 업무 자료를 적은 트랜잭션이 커밋됐다 */
export function noteSaved() {
  const s = slots.getStore();
  if (s) s.saved ??= "all";
}
/** 트랜잭션이 끝내 실패했다(시작하지 못한 것도) */
export function noteTxFailed() {
  const s = slots.getStore();
  if (s?.saved) s.saved = "part";
}

/**
 * 저장 트랜잭션 안에서 부른다: 그 저장의 결과를 맡기면 db.tx 가 커밋 직전에 표에 함께 적는다. 받은 안내 글을 그대로 돌려준다.
 * 다시 보낸 사람이 꼭 알아야 할 것(새 번호·빠진 항목·풀린 승인)이 있는 저장은 이것을 쓴다: 저장 뒤 따로 적으면(action.noteMade) 그 사이 끊기거나
 * 같은 전송이 동시에 와서 기다리던 쪽은 결과를 읽지 못한다.
 */
export function keepResult(msg: string, url?: string, num?: number): string {
  const s = slots.getStore();
  if (s) s.made = { msg, url, num };
  return msg;
}
/** 결과를 표에 적는 식 (커밋 직전 db.tx, 저장 뒤 action.noteMade 가 함께 쓴다). 번호를 모르는 쪽이 이미 적힌 번호를 지우지 않는다 */
export const MADE_SQL = "UPDATE app_submit_token SET made_url = ?, made_msg = ?, made_ref = COALESCE(?, made_ref) WHERE token = ?";
/** 칸(500자)보다 긴 주소는 자르지 않고 적지 않는다: 잘린 주소로 보내면 조건이 풀린다. 주소가 없으면 폼이 있던 화면으로 답한다 */
const fitUrl = (url?: string) => (url && stripMsg(url).length <= 500 ? stripMsg(url) : null);
export const madeParams = (m: Made) => [fitUrl(m.url), m.msg.slice(0, 500) || null, m.num ? String(m.num) : null];
export const keptResult = () => slots.getStore()?.made;

/** 이번 요청에서 커밋된 표(만든 자료 주소를 적을 때), 맡겼지만 아무 트랜잭션도 가져가지 않은 표 */
export const writtenToken = () => slots.getStore()?.written;
export const unusedToken = () => slots.getStore()?.token;
/** 이 요청의 표가 저장에 쓰인 것을 확인했는가(이번에 저장했거나, 앞서 저장된 표였다) */
export const tokenUsed = () => { const s = slots.getStore(); return !!(s?.written || s?.used); };

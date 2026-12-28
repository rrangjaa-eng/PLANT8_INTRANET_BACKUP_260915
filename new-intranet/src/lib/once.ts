/**
 * 두 번 눌림 방지 표(app_submit_token)를 「만드는 저장」과 같은 트랜잭션에 적는다.
 * 예전엔 표를 저장 앞에 따로 적고 실패하면 지웠다. 표의 줄 「등록」(reply)은 실패해도 지우지 않아,
 * 같은 줄을 다시 보내면 아무것도 저장되지 않았는데 「이미 등록되었습니다」가 떴다.
 * 이제 run·reply 가 요청마다 자리를 만들고, firstTime 이 표를 맡겨 두면 그 요청의 첫 트랜잭션(db.tx)이 표를 함께 적는다.
 * 저장이 실패하면 표도 함께 되돌아가고, 같은 표가 동시에 두 번 오면 늦은 쪽 트랜잭션이 DuplicateSubmit 으로 멈춘다.
 * db.ts 와 action.ts 가 함께 쓰므로 DB 를 부르지 않는다.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** gate: 저장 관문(saveGate.ts)의 진행 중 표시. at = 마지막으로 새로 적은 때(ms) */
type Gate = { id: string; at: number };
/** kept: 전환 때 남는 자료(리저브 장부)를 만드는 저장. 표와 함께 적는다(app_submit_token.kept) */
type Slot = { mode: "run" | "reply"; token?: string; kept?: boolean; written?: string; gate?: Gate };
const slots = new AsyncLocalStorage<Slot>();

export class DuplicateSubmit extends Error {
  constructor(public token: string) {
    super("같은 저장이 두 번 전송되었습니다.");
  }
}

/** 표의 모양(UUID). 모양이 아니면 두 번 전송을 가를 수 없다 */
export const isOnce = (t: string) => /^[0-9a-f-]{36}$/.test(t);
/** 화면이 결과를 물어 취소로 적은 표(action.closeToken)가 늦게 저장하러 왔다. 그 화면은 이미 「저장되지 않았다」고 알렸다 */
export const VOIDED = "이 저장은 화면에서 결과를 확인하면서 취소되었습니다. 저장되지 않았으니 내용을 확인하고 다시 저장해 주세요.";
export const BAD_ONCE = "두 번 저장을 막는 표가 없어 저장하지 않았습니다. 화면을 새로고침한 뒤 다시 저장해 주세요.";

/** 코드 실수(시험에서만 던짐): run·reply 가 안내로 바꾸지 않고 그대로 올린다 */
export class OnceMisuse extends Error {}

export const withOnceSlot = <T>(mode: Slot["mode"], fn: () => Promise<T>) => slots.run({ mode }, fn);
export const onceMode = () => slots.getStore()?.mode;

/** 이번 요청이 지난 저장 관문. db.ts 가 오래 걸리는 저장의 표시를 새로 적는 데 쓴다 */
export const gate = () => slots.getStore()?.gate;
export function holdGate(id: string) {
  const s = slots.getStore();
  if (s) s.gate = { id, at: Date.now() };
}

/** firstTime 이 표를 맡긴다. run·reply 밖에서 부르면 표가 어디에도 적히지 않으므로 멈춘다 */
export function holdToken(token: string, kept = false) {
  const s = slots.getStore();
  if (!s) throw new Error("[once] firstTime 은 run·reply 안에서만 부른다");
  s.token = token;
  s.kept = kept;
}
/** 맡긴 표가 전환 때 남는 자료를 만드는 저장의 것인가 */
export const tokenKept = () => !!slots.getStore()?.kept;

/** db.tx 가 트랜잭션을 열 때 한 번 가져간다. 되돌려지면 giveBack 으로 다시 맡긴다 */
export function takeToken(): string | undefined {
  const s = slots.getStore();
  const t = s?.token;
  if (s) s.token = undefined;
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

/** 이번 요청에서 커밋된 표(만든 자료 주소를 적을 때), 맡겼지만 아무 트랜잭션도 가져가지 않은 표 */
export const writtenToken = () => slots.getStore()?.written;
export const unusedToken = () => slots.getStore()?.token;

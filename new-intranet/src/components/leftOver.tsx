"use client";
import { Fragment, useSyncExternalStore } from "react";
import { Toast } from "./Toast";

/**
 * 다시 채우지 못한 내용 알림. 적던 자료를 그사이 다른 사람이 지웠거나 승인으로 잠가 넣을 칸이 없으면, 적던 내용을 말없이 버리지 않고 여기 남겨 옮겨 적을 수 있게 한다(4차 검토 6·8).
 * 적는 곳: 되채우기(FormKeeper), 딸린 것이 바뀐 덩어리(keepGroup), 팝업이 넘긴 것(Pop).
 * owner: 적은 쪽(되채우기 한 번이 한 쪽이다). 같은 쪽이 다시 부르면 바꿔 적고, 빈 목록이면 지운다(늦게 칸이 생겨 채웠을 때). 다른 쪽이 남긴 것은 건드리지 않는다:
 * 예전엔 폼마다 한 자리라, 버린 예전 계좌를 알린 뒤 같은 폼을 다시 채우면 앞 글이 지워졌다(5차 검토 24).
 * 글이 같아도 합치지 않는다: 서로 다른 항목일 수 있다(5차 검토 63).
 * 지우는 것은 사람이 「닫기」를 누를 때와 로그아웃하거나 다른 사람이 로그인할 때, 전환·되살리기로 자료가 바뀌었을 때뿐이다. 화면을 옮기거나 새로 읽어도 남도록 이 창(sessionStorage)에도 적어 둔다:
 * 예전엔 업체등록을 고치러 옮겨 가기만 해도 옮겨 적을 계좌가 사라졌다.
 */
const WHY = {
  gone: "지금 화면에 그 칸이 없습니다(그사이 이미 입력되었거나, 삭제되었거나, 승인으로 잠겼거나, 목록의 다른 페이지로 넘어갔습니다).",
  form: "입력하던 자료를 지금은 수정할 수 없습니다(그사이 삭제되었거나, 승인으로 잠겼거나, 이미 등록되었거나, 승인요청이 다시 올라왔습니다).",
  locked: "그사이 승인되었거나 페이먼트에 묶여 수정할 수 없는 칸입니다.",
  base: "입력한 뒤에 업체나 그 업체의 등록 계좌, 실행가 등이 바뀌었거나 승인요청이 다시 올라왔습니다. 예전 것에 맞춰 입력한 내용이라 다시 채우지 않았습니다.",
  option: "선택한 것이 그사이 목록에서 제외되었습니다.",
  old: "화면이 새 버전으로 바뀌었거나 입력한 지 두 시간이 지나 다시 채우지 않았습니다.",
  away: "다른 화면에서 입력하던 것이라 여기에는 다시 채우지 않았습니다. 두 시간 안에 그 화면을 다시 열면 채웁니다.",
  pop: "팝업에서 입력하던 것이라 여기에는 다시 채우지 않았습니다.",
};
/** 다시 채우지 못한 까닭. 까닭마다 글이 하나다 */
export type Why = keyof typeof WHY;
/** slot: 어느 폼에 적던 것인가. 그 화면으로 돌아와 채우면 이 글만 지운다(why 가 away 일 때) */
export type Left = { why: Why; text: string; slot?: string };
const left = new Map<unknown, readonly Left[]>();
const hear = new Set<() => void>();
let list: readonly Left[] = [];
const NONE: readonly Left[] = [];

const KEY = "p8left";
/** 팝업은 연 창의 sessionStorage 를 베껴 시작하므로 어느 쪽 창의 것인지 함께 적는다 */
const isPop = () => /^p8pop_/.test(window.name);
/** 누가 적던 것인가 (로그인한 직원 번호) */
let owner = "";
function changed() {
  list = [...left.values()].flat();
  try {
    if (list.length) sessionStorage.setItem(KEY, JSON.stringify({ who: owner, pop: isPop(), list }));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장 공간을 못 쓰는 브라우저에서는 이 화면에만 남는다 */
  }
  hear.forEach((f) => f());
}

export const because = (why: Why, texts: string[]): Left[] => texts.filter(Boolean).map((text) => ({ why, text }));
export function leave(by: unknown, items: readonly Left[]) {
  if (JSON.stringify(left.get(by) ?? []) === JSON.stringify(items)) return;
  if (items.length) left.set(by, items);
  else left.delete(by);
  changed();
}
/** 그 폼의 글이 아직 떠 있는가. 닫았으면 옮겨 적었거나 필요 없는 것이다 */
export const hasLeft = (slot: string) => list.some((x) => x.slot === slot);
/** 그 폼의 글을 지운다 */
export function dropLeft(slot: string) {
  for (const [by, items] of [...left]) leave(by, items.filter((x) => x.slot !== slot));
}
export function clearLeft() {
  if (!left.size) return;
  left.clear();
  changed();
}
/** 창에 적어 둔 것까지 버린다(로그아웃 등, FormKeeper.forgetKept). 새로 열린 화면은 아직 읽어 들이지 않아 clearLeft 로는 남는다 */
export function forgetLeft() {
  left.clear();
  changed();
}
/**
 * 화면이 바뀔 때마다 지금 로그인한 직원(who)을 알린다. 다른 사람이 로그인했으면 앞사람 글을 버린다(공용 PC, 동시-19).
 * 로그인 화면처럼 모르는 화면(who 없음)에서는 두되 보이지 않는다(LeftOver 의 hide).
 */
export function ownLeft(who: string) {
  if (!who || who === owner) return;
  if (owner) clearLeft();
  owner = who;
  try {
    const was = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { who: string; pop: boolean; list: Left[] } | null;
    if (was && was.who === who && was.pop === isPop()) leave("before", was.list.filter((x) => x.why in WHY));
    else if (was && !left.size) sessionStorage.removeItem(KEY);
  } catch {
    /* 읽을 수 없는 것은 버린다 */
  }
}
/** 다시 채울 것(slots)에 없는 폼의 글은 기한이 지난 것으로 바꿔 적는다 */
export function expireLeft(slots: string[]) {
  for (const [by, items] of [...left]) leave(by, items.map((x) => (x.slot && !slots.includes(x.slot) ? { why: "old", text: x.text } : x)));
}
/** 닫힌 팝업이 넘긴 글(left). 채울 것은 팝업과 함께 사라졌으므로 「다시 열면 채웁니다」라고 약속하지 않는다 */
export const leaveFromPop = (left: readonly Left[]) => leave({}, left.map((x) => (x.why === "away" ? { why: "pop", text: x.text } : x)));
/** 지금 남아 있는 것 (팝업이 닫히며 원래 창에 넘긴다) */
export const leftNow = () => list;

export function LeftOver({ hide }: { hide: boolean }) {
  const now = useSyncExternalStore((f) => { hear.add(f); return () => { hear.delete(f); }; }, () => list, () => NONE);
  if (hide || !now.length) return null;
  return (
    <Toast tone="error" className="left-over">
      <b>입력하던 내용 가운데 다시 채우지 못한 것이 있습니다.</b>
      {(Object.keys(WHY) as Why[]).map((why) => {
        const texts = now.filter((x) => x.why === why);
        return texts.length > 0 && <Fragment key={why}> {WHY[why]}<ul>{texts.map((x, i) => <li key={i}>{x.text}</li>)}</ul></Fragment>;
      })}
      필요하면 옮겨 입력한 뒤 닫아 주세요.{" "}
      <button type="button" className="btn small" onClick={clearLeft}>닫기</button>
    </Toast>
  );
}

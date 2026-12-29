import { leaveAsk, leaveHeld, pageHeld, passLeave, UNSAVED_ATTR, UNSAVED_EVENT } from "@/lib/unsaved";
import { isGet } from "./formDom";

/**
 * 적고 저장하지 않은 폼 모음(떠날까요 보호·인쇄 막기). 창에 하나뿐이다.
 * 예전엔 InputGuard 가 화면 조건이 바뀔 때마다 새 모음을 만들어, 그보다 먼저 되채운(FormKeeper) 폼이 빠졌다(5차 검토 16). 화면에서 빠진 폼은 볼 때마다 저절로 빠진다.
 * 바뀔 때마다 「저장 전」 표시(lib/unsaved)를 맞추고, 폼마다 data-dirty 를 단다(시스템 설정처럼 폼이 여럿인 화면이 어느 묶음을 저장하지 않았는지 보인다).
 */
const dirty = new Set<HTMLFormElement>();
/** 「떠날까요?」에 떠난다고 답했다는 알림: 보관해 둔 것(FormKeeper)도 버린다 */
export const DROPPED = "p8:dropped";

/** 떠날까요 보호를 받는 저장 폼인가 */
export const guarded = (form: HTMLFormElement | null): form is HTMLFormElement =>
  !!form && !isGet(form) && location.pathname !== "/login" && form.dataset.enterSubmit === undefined;

export function syncDirty() {
  for (const f of dirty) if (!f.isConnected) dirty.delete(f);
  const on = dirty.size > 0 || pageHeld();
  const html = document.documentElement;
  if (on === html.hasAttribute(UNSAVED_ATTR)) return;
  html.toggleAttribute(UNSAVED_ATTR, on);
  window.dispatchEvent(new Event(UNSAVED_EVENT));
}
export const isDirty = () => {
  syncDirty();
  return dirty.size > 0;
};
export function markDirty(form: HTMLFormElement) {
  if (!guarded(form) || form.dataset.nodirty !== undefined) return;
  form.dataset.dirty = "1";
  dirty.add(form);
  syncDirty();
}
/** form 을 주지 않으면 모두 */
export function unmarkDirty(form?: HTMLFormElement) {
  for (const f of form ? [form] : [...dirty]) {
    delete f.dataset.dirty;
    dirty.delete(f);
  }
  syncDirty();
}
/** 적던 것과 올리던 증빙(holdLeave)을 버리기로 했다. 다른 직원이 로그인해 화면을 옮길 때도 부른다(DataEpoch) */
export function dropDirty() {
  unmarkDirty();
  passLeave();
  window.dispatchEvent(new Event(DROPPED));
}
/** 떠나면 잃는 것이 있는가 */
export const losing = () => !!leaveAsk(isDirty(), leaveHeld());
/** 이 화면을 떠나도 되는가. 잃을 것이 있으면 묻고, 떠난다고 하면 버린다 */
export function leaveOk(): boolean {
  const why = leaveAsk(isDirty(), leaveHeld());
  if (!why) return true;
  if (!window.confirm(why)) return false;
  dropDirty();
  return true;
}

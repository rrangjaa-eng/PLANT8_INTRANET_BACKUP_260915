/**
 * 펼침 목록(DropList)이 다른 도우미에게 알리는 것 두 가지.
 *  1) 목록이 떠 있는 동안 Enter·Esc 는 목록의 것이다: InputGuard 가 다음 칸으로 옮기거나 반려 창을 닫지 않는다.
 *  2) 목록에서 선택한 값도 사람이 입력한 것이다: 코드가 낸 이벤트(isTrusted=false)라 그대로 두면 「저장 전」 표시와 입력 보관에서 빠진다.
 */
let keys: ((key: string) => boolean) | null = null;
export const holdKeys = (f: typeof keys) => { keys = f; };
export const dropTakes = (e: KeyboardEvent) => !!keys?.(e.key);

const chosen = new WeakSet<Event>();
/** 사람이 바꾼 것인가: 직접 입력했거나 펼침 목록에서 선택했다. 되살리기로 채운 값은 아니다 */
export const byHand = (e: Event) => e.isTrusted || chosen.has(e);

/** 목록에서 선택한 값을 칸에 넣고, 직접 선택했을 때와 같은 이벤트를 낸다 */
export function putChosen(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  // React 가 값을 쥔 칸은 원래 설정 함수로 넣어야 바뀐 것을 알아본다
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  for (const type of ["input", "change"]) {
    const e = new Event(type, { bubbles: true });
    chosen.add(e);
    el.dispatchEvent(e);
  }
}

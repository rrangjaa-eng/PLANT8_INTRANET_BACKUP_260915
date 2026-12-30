/** FormKeeper·InputGuard 가 함께 쓰는 폼 판별. 두 도우미가 같은 기준으로 「저장 폼」「검색 폼」을 가린다. */
export type El = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export const isEl = (e: Element | EventTarget | null): e is El =>
  e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement;
/** 검색처럼 주소로 보내는 폼(GET). 저장하지 않는다 */
export const isGet = (f: HTMLFormElement) => (f.getAttribute("method") ?? "").toLowerCase() === "get";
/** 목록 위 검색 칸 묶음 */
export const isFilter = (f: HTMLFormElement | null | undefined): f is HTMLFormElement => !!f && f.classList.contains("filters") && isGet(f);

/** 이벤트마다 받는 꼴이 달라(KeyboardEvent·SubmitEvent…) 넓게 받는다 */
type Handler = (e: any) => void;
/** 이벤트를 한꺼번에 달고, 떼는 함수를 돌려준다(useEffect 정리용). 대상이 없으면(옛 브라우저의 navigation) 건너뛴다 */
export function listen(list: [target: EventTarget | null | undefined, type: string, fn: Handler, capture?: boolean | AddEventListenerOptions][]) {
  for (const [t, type, fn, capture] of list) t?.addEventListener(type, fn, capture);
  return () => {
    for (const [t, type, fn, capture] of list) t?.removeEventListener(type, fn, capture);
  };
}

export const isBox = (type: string) => type === "checkbox";
/** 같은 이름의 라디오 칸들. 하나만 고르는 한 칸으로 다룬다(하나씩 견주면 두 사람이 다른 것을 골랐을 때 겹친 것을 모른다) */
export const radios = (el: El) =>
  Array.from(el.form?.elements ?? []).filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === "radio" && x.name === el.name);
/**
 * 서버가 그려 보낸 값(HTML 에 적힌 값). 첫 화면에서만 쓴다: 화면이 다 켜지기 전에(느린 휴대폰) 적은 글자가 있으면
 * 지금 값은 이미 내 값이라, 그것을 기준값으로 적으면 저장이 거절돼 돌아왔을 때 「내가 안 고친 칸」으로 보여 적은 내용이 사라진다.
 * 이때는 아직 React 가 칸을 고치기 전이라 defaultValue 를 믿을 수 있다.
 */
export const servedOf = (el: El, type: string): string | boolean => {
  if (isBox(type)) return (el as HTMLInputElement).defaultChecked;
  if (type === "radio") return radios(el).find((r) => r.defaultChecked)?.value ?? "";
  if (el instanceof HTMLSelectElement) return (Array.from(el.options).find((o) => o.defaultSelected) ?? el.options[0])?.value ?? "";
  return el.defaultValue;
};

/**
 * 화면이 다 켜지기 전에(느린 휴대폰) 부품이 쥔 칸에 적거나 고른 것. 부품은 서버가 보낸 값으로 시작해 이것을 모른다:
 * 칸에는 보이는데 저장되지 않거나, 옆 칸을 고치는 순간 지워졌다. 켜질 때 폼마다 한 번 모아, 다 켜진 뒤 사람이 지금 적은 것처럼 칸마다 다시 알린다
 * (그 칸의 규칙, 예를 들어 번호를 적으면 PO 여부가 「있음」이 되는 것까지 그대로 돈다).
 */
const looked = new WeakSet<HTMLFormElement>();
const now = (el: El) => (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? el.checked : el.value);
export function typedEarly(form: HTMLFormElement | null): [El, string | boolean, string | boolean][] {
  if (!form || looked.has(form)) return [];
  looked.add(form);
  return Array.from(form.elements).filter((el): el is El => isEl(el) && el.type !== "hidden" && el.type !== "file" && !!el.closest("[data-keep-own]"))
    .map((el): [El, string | boolean, string | boolean] => [el, el instanceof HTMLInputElement && el.type === "radio" ? el.defaultChecked : servedOf(el, el.type), now(el)])
    .filter(([el, was, is]) => was !== is && !(el.type === "radio" && !is));
}
const protoOf = (el: El) => Object.getOwnPropertyDescriptor((el instanceof HTMLInputElement ? HTMLInputElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLTextAreaElement).prototype, "value")!;
export function sayAgain([el, was, is]: [El, string | boolean, string | boolean]) {
  if (!el.isConnected || el.matches(":disabled")) return;
  if (typeof is === "boolean") {
    (el as HTMLInputElement).checked = was as boolean;
    el.click();
    return;
  }
  // React 는 칸에 마지막으로 넣은 값과 다를 때만 알아챈다: 서버 값을 넣어 두고, React 를 거치지 않는 브라우저 본래 방법으로 적은 값을 넣는다
  el.value = was as string;
  protoOf(el).set!.call(el, is);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

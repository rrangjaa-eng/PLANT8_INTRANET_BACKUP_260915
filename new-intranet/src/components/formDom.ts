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
 * 화면이 다 켜지기 전에(느린 휴대폰) 사람이 적거나 고른 것을 칸마다 적어 두는 글(app/layout 의 head 에 넣는다). React 는 그전의 입력을 모른다:
 * 부품이 값을 쥔 칸은 보이는데 저장되지 않거나 옆 칸을 고치는 순간 지워지고, 글이 든 여러 줄 칸은 켜질 때 저장된 글로 돌아간다.
 * 서버 값과 다른지로 짐작하지 않고 실제 입력만 적는다: 브라우저가 옛 값을 다듬은 것(한 줄 칸의 줄바꿈)이나 되살린 것을 사람이 적은 것으로 보지 않게.
 */
export const EARLY_SCRIPT = `(function(){var n=0,f=function(e){var t=e.target;if(t&&t.form&&!/^(hidden|password|file|submit|button|reset)$/.test(t.type))t.p8early=[++n,/^(checkbox|radio)$/.test(t.type)?t.checked:t.value]};addEventListener("input",f,true);addEventListener("change",f,true)})()`;
type Early = El & { p8early?: [order: number, value: string | boolean] };
/** 이 폼의 칸에 켜지기 전 적은 것을 적은 차례대로 꺼낸다(한 번만). 서버 값으로 되돌려 놓은 것은 뺀다 */
export function typedEarly(form: HTMLFormElement | null): [El, string | boolean][] {
  const got = Array.from(form?.elements ?? []).filter((el): el is Early => isEl(el) && !!(el as Early).p8early).map((el) => {
    const [order, value] = el.p8early!;
    delete el.p8early;
    return { el, order, value };
  });
  return got.filter(({ el, value }) => value !== (el.type === "radio" ? (el as HTMLInputElement).defaultChecked : servedOf(el, el.type)))
    .sort((a, b) => a.order - b.order).map(({ el, value }) => [el, value]);
}
const protoOf = (el: El) => Object.getOwnPropertyDescriptor((el instanceof HTMLInputElement ? HTMLInputElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLTextAreaElement).prototype, "value")!;
/** 사람이 지금 적은 것처럼 칸에 넣고 알린다: 그 칸의 규칙(번호를 적으면 PO 여부가 「있음」이 되는 것)까지 그대로 돈다 */
export function sayAgain([el, value]: [El, string | boolean]) {
  if (!el.isConnected || el.matches(":disabled")) return;
  if (typeof value === "boolean") {
    if (el.type === "radio" && !value) return;
    (el as HTMLInputElement).checked = !value;
    el.click();
    return;
  }
  // React 는 칸에 마지막으로 넣은 값과 다를 때만 알아챈다: 서버 값을 넣어 두고, React 를 거치지 않는 브라우저 본래 방법으로 적은 값을 넣는다
  // 적던 중에 켜졌으면 커서도 있던 자리에 둔다(날짜·숫자 칸은 커서 자리가 없다)
  const now = el.value, at = el instanceof HTMLSelectElement || el.ownerDocument?.activeElement !== el ? null : [el.selectionStart, el.selectionEnd];
  el.value = String(servedOf(el, el.type));
  protoOf(el).set!.call(el, value);
  // 앞 칸(대분류)이 바뀌어 고를 것에서 빠졌으면 알리지 않는다
  if (el instanceof HTMLSelectElement && el.value !== value) { el.value = now; return; }
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  if (at && at[0] !== null && el.value === value) (el as HTMLInputElement).setSelectionRange(at[0], at[1]);
}

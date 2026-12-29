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

import { placeY, samePlace, type Place } from "@/lib/keepPlace";
import { withoutFlash } from "@/lib/flashParams";
import { listen } from "./formDom";

/**
 * 저장하면 보던 자리를 지킨다. 계산은 lib/keepPlace, 부르는 곳은 FormKeeper 하나다.
 * 화면 이동(redirect)은 늘 맨 위로 올라가고 스크롤 없이 옮기는 길이 Next 에 없어, 그려질 때마다 되돌린다: 화면 변화 알림은 그리기 앞에 오므로 맨 위가 비치지 않는다.
 * 저장 뒤 화면은 통째로 떼었다 새로 붙으므로 요소가 아니라 이름표(id·data-item·data-drops)로 찾는다.
 */
type Noted = Place & { /** 옆이나 안으로 밀어 둔 표 */ slid: [at: number, left: number, top: number][] };
let place: Noted | null = null;
let stop = () => {};
/** 되돌리던 것을 그만둔다(틀린 칸으로 갈 때) */
export const leavePlace = () => stop();

/** 이름표가 되는 것. 목록의 줄에는 삭제 폼의 data-drops(어느 자료인가)가 있다 */
const TAGGED = ":is([id], [data-item], [data-drops])";
const wraps = () => document.querySelectorAll<HTMLElement>("#main .tbl-wrap");
const shows = (el: Element) => el.getClientRects().length > 0;
/** React 가 매긴 id(useId)는 화면이 새로 서면 다른 것을 가리킬 수 있어 쓰지 않는다 */
const named = (el: Element) => /^[\w가-힣-]+$/.test(el.id) && !/^_r/i.test(el.id);
const keyOf = (el: Element) => {
  if (named(el)) return `#${CSS.escape(el.id)}`;
  const { item, drops } = (el as HTMLElement).dataset;
  return item ? `[data-item="${CSS.escape(item)}"]` : drops ? `[data-drops="${CSS.escape(drops)}"]` : "";
};
const find = (key: string) => [...document.querySelectorAll(`#main ${key}`)].find(shows);

/** 저장을 누르는 순간: 누른 단추가 든 줄·묶음과, 그때 화면에 보이던 것들을 적는다(누른 줄이 지워져도 옆 줄로 자리를 안다) */
export function notePlace(from: Element | null) {
  stop();
  const tops = new Map<string, number>();
  const add = (el: Element | null | undefined) => { if (el && keyOf(el) && el.id !== "main" && el.closest("#main") && shows(el)) tops.set(keyOf(el), el.getBoundingClientRect().top); };
  const own = from?.closest("tr")?.querySelector(TAGGED) ?? from?.closest(TAGGED);
  // 화면보다 큰 묶음(표 전체를 감싼 폼)은 그 안의 줄이 늘고 줄면 높이가 달라진다: 보이는 줄을 앞세운다
  if (own && own.getBoundingClientRect().top >= 0) add(own);
  for (const el of document.querySelectorAll(`#main ${TAGGED}`)) {
    const { top } = el.getBoundingClientRect();
    if (top >= 0 && top < innerHeight) add(el);
  }
  place = {
    path: location.pathname, query: withoutFlash(location.search.slice(1)), y: scrollY,
    spots: [...tops].map(([key, top]) => ({ key, top })),
    slid: [...wraps()].flatMap((w, i) => (w.scrollLeft || w.scrollTop ? [[i, w.scrollLeft, w.scrollTop] as [number, number, number]] : [])),
  };
}

/** 저장의 답이 왔다. 같은 화면이면 다 그려질 때까지 되돌린다. 사람이 움직이면 그만둔다 */
export function keepPlace(standing: () => boolean) {
  const p = place;
  place = null;
  if (!p || !samePlace(p, { path: location.pathname, query: location.search.slice(1), hash: location.hash })) return;
  let frame = 0;
  const put = () => {
    cancelAnimationFrame(frame);
    if (location.pathname !== p.path) return stop();
    if (!standing()) return;
    for (const [i, left, top] of p.slid) wraps()[i]?.scrollTo({ left, top, behavior: "instant" });
    let found = false;
    const topOf = (key: string) => {
      const el = find(key);
      if (el) found = true;
      return el?.getBoundingClientRect().top ?? null;
    };
    // 크게 보는 화면(zoom)에서는 잰 높이와 내린 만큼의 단위가 달라 한 번에 맞지 않는다
    for (let n = 0; n < 3; n++) scrollTo({ top: placeY(p, scrollY, topOf), behavior: "instant" });
    // 틀만 먼저 서고 내용이 늦게 오기도 한다: 보던 것이 아직 없으면 더 기다린다
    if (found) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => stop()); });
  };
  const seen = new MutationObserver(put);
  const off = listen((["wheel", "touchstart", "pointerdown", "keydown"]).map((type) => [window, type, () => stop(), { capture: true, passive: true }] as [EventTarget, string, () => void, AddEventListenerOptions]));
  stop = () => {
    seen.disconnect();
    off();
    cancelAnimationFrame(frame);
    stop = () => {};
  };
  seen.observe(document.body, { childList: true, subtree: true });
  put();
}

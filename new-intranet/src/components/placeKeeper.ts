import { placeY, samePlace, type Place } from "@/lib/keepPlace";
import { withoutFlash } from "@/lib/flashParams";
import { listen } from "./formDom";

/**
 * 저장하면 보던 자리와 누른 단추의 초점을 지키고, 다른 화면이 열렸으면 맨 위에서 시작한다. 계산은 lib/keepPlace, 부르는 곳은 FormKeeper 하나다.
 * 저장의 답으로 옮긴 화면(redirect)이 어느 높이에서 열릴지는 Next 가 정하지 않는다: 맨 위로 가기도 하고 앞 화면에서 내려가 있던 만큼 그대로이기도 하다. 그래서 둘 다 여기서 정한다.
 * 되돌리기는 그려질 때마다 한다: 화면 변화 알림은 그리기 앞에 오므로 맨 위가 비치지 않는다.
 * 저장 뒤 화면은 통째로 떼었다 새로 붙으므로 요소가 아니라 이름표(id·data-item·data-drops)로 찾는다.
 */
type Noted = Place & { /** 옆이나 안으로 밀어 둔 표 */ slid: [at: number, left: number, top: number][]; /** 누른 단추 */ by: Pressed | null };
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

/** 누른 단추를 새 화면에서 찾는 법: 그 단추가 든 줄·묶음의 이름표(없으면 본문 전체)와 단추 이름. 같은 이름이 둘이면 어느 것인지 몰라 적지 않는다 */
type Pressed = { box: string; say: string; /** 짝 단추(위로·아래로)의 이름 */ pair: string };
const sayOf = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
const buttonIn = (box: string, say: string) => {
  const all = [...((box ? find(box) : document.getElementById("main"))?.querySelectorAll("button") ?? [])].filter((b) => shows(b) && sayOf(b) === say);
  return all.length === 1 ? all[0] : undefined;
};
const PAIR: Record<string, string> = { up: "down", down: "up" };
function pressed(from: Element | null, own: Element | null | undefined): Pressed | null {
  if (!(from instanceof HTMLButtonElement)) return null;
  const box = own?.contains(from) && own.id !== "main" ? keyOf(own) : "", say = sayOf(from);
  // 줄을 말하지 못하는 단추(「승인」)는 돌려주지 않는다: 그 줄이 빠지면 다른 줄의 단추에 초점이 가, 한 번 더 누르면 그 줄이 처리된다
  if (!say || (!box && from.closest("tr") && !from.hasAttribute("aria-label")) || buttonIn(box, say) !== from) return null;
  const pair = from.form && PAIR[from.name] ? from.form.querySelector(`button[name="${PAIR[from.name]}"]`) : null;
  return { box, say, pair: pair ? sayOf(pair) : "" };
}
/** 누른 단추로 초점을 돌려준다(끝에 닿아 꺼졌으면 짝 단추). 틀린 칸(markBad)이나 첫 칸(FirstFocus)으로 이미 갔으면 두지 않는다 */
function focusBack({ box, say, pair }: Pressed) {
  const at = document.activeElement;
  if (at && at !== document.body) return;
  const b = buttonIn(box, say);
  (b?.disabled && pair ? buttonIn(box, pair) : b)?.focus({ preventScroll: true });
}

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
    by: pressed(from, own),
  };
}

/**
 * 저장의 답이 왔다. 같은 화면이면 다 그려질 때까지 되돌린다. 사람이 움직이면 그만둔다.
 * 다른 화면(다음 건, 등록한 뒤 열리는 견적서)이면 맨 위로 올린다. 그 뒤에 묶음(ScrollTo)이나 첫 칸(FirstFocus)으로 가는 것은 그대로 간다.
 * 주소가 자리(#)를 가리키면 그 자리를 보이려는 것이니 화면은 움직이지 않는다(같은 화면이면 초점만 돌려준다).
 */
export function keepPlace(standing: () => boolean) {
  const p = place;
  place = null;
  if (!p) return;
  const sent = location.hash.length > 1; // 주소가 보일 자리를 정했다
  if (!samePlace(p, { path: location.pathname, query: location.search.slice(1) })) {
    if (!sent) scrollTo({ top: 0, behavior: "instant" });
    return;
  }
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
    for (let n = 0; n < 3; n++) if (!sent) scrollTo({ top: placeY(p, scrollY, topOf), behavior: "instant" });
    // 틀만 먼저 서고 내용이 늦게 오기도 한다: 보던 것이 아직 없으면 더 기다린다
    if (found || (p.by && buttonIn(p.by.box, p.by.say))) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { stop(); if (p.by) focusBack(p.by); }); });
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

"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { listen, sayAgain, typedEarly } from "./formDom";
import { mergeMine } from "@/lib/mergeMine";
import { because, leave } from "./leftOver";

/**
 * 여러 칸이 한 덩어리인 입력(표의 줄, 계산서 줄, 분류, 세금 구분 표). 칸을 하나씩 이름·차례로 견주면 줄이 지워지거나 늘었을 때
 * 다른 줄에 채워지고, 짝이 있는 칸(대분류·소분류)이 두 사람 값으로 섞인다. 그래서 값을 쥔 부품이 덩어리째 내주고(get) 덩어리째 돌려받는다(put).
 * 두 사람 값을 합치는 것과 겹친 곳 표시(ClashNote)도 그 부품이 한다. FormKeeper 는 이 덩어리의 칸을 건드리지 않는다:
 * 칸을 감싼 곳에 data-keep-own 을 단다.
 */
export type KeepGroup = {
  /** 폼 안에서 이 덩어리의 이름. 표의 줄은 줄 번호를 넣는다(차례로 찾지 않게) */
  key: string;
  form: () => HTMLFormElement | null;
  /** 지금 화면의 연 때의 값(orig)·내 값(mine)·아직 정하지 않은 겹침(open). 보관할 것이 없으면 null. JSON 으로 적을 수 있는 값만. all: 손대지 않은 값도 준다(보낸 등록 폼, keptOf) */
  get: (all?: boolean) => { orig: unknown; mine: unknown; open?: unknown } | null;
  /** 보관했던 것을 되돌려 받는다. 바꾼 것이 있으면 true, 이제 다른 자료라 넣을 수 없으면 null. sent: 답을 못 받은 등록이다. 보낸 값을 넣고, 지금 기본값과 다르면 겹침으로 알린다(lib/mergeMine) */
  put: (orig: unknown, mine: unknown, open?: unknown, sent?: boolean) => boolean | null;
  /** 지금 고칠 수 없게 잠겨 있는가(승인된 자료 등). 잠긴 칸에 채우면 저장도 못 하는 값이 저장된 값처럼 보인다(4차 검토 8) */
  locked?: () => boolean;
  /** 적던 것을 사람이 읽는 글로: 다시 넣지 못하면 이 글을 남긴다(leftOver) */
  tell: () => string;
};

/** 잠긴 폼 묶음(fieldset disabled) 안에 있는가. 칸 하나하나의 disabled 만 보면 묶음째 잠긴 것을 모른다 */
export const inLocked = (el: Element | null) => !!el?.closest("fieldset[disabled]");

/**
 * 부품이 쥔 값을 사람이 고쳤다는 알림(폼을 함께 보낸다). 순서 바꾸기·「그 값으로」처럼 단추로만 바꾼 것은 적기(input)가 일어나지 않아
 * 떠날까요 보호(InputGuard)와 보관(FormKeeper)이 몰랐다(4차 검토 11). 되채워 넣은 것은 FormKeeper 가 스스로 적어 둔다.
 */
export const EDITED = "p8:edited";
const tellEdited = (form: HTMLFormElement | null) => {
  if (form) window.dispatchEvent(new CustomEvent<HTMLFormElement>(EDITED, { detail: form }));
};

/** 보관하는 꼴(FormKeeper 의 Rec.groups). text: 다시 넣지 못할 때 보일 글 */
export type KeptGroup = { key: string; orig: unknown; mine: unknown; open?: unknown; text: string };
/**
 * 등록된 덩어리. 부품이 살아 있는 동안 같은 물건이다: 다시 그려져 새로 선 덩어리인지 가릴 때 쓴다.
 * last: 화면에서 빠질 때 적혀 있던 것(없으면 null). 다른 사람이 그 줄을 지우거나 잠가 부품만 빠져도, 줄 하나만 저장하느라 폼을 보내지 않았어도 FormKeeper 가 이것으로 알린다(4차 검토 6)
 */
export type KeepItem = { readonly now: KeepGroup; last?: KeptGroup | null };
const live = new Set<KeepItem>();
/** 이 덩어리가 아직 화면에 있는가 */
export const isLive = (it: KeepItem) => live.has(it);
/** 덩어리에 적던 것. 화면에서 빠졌으면 빠질 때의 것. all: 손대지 않은 기본값도 담는다(보낸 등록 폼). 적던 것은 아니므로 글(text)은 비운다 */
export function keptOf(it: KeepItem, all = false): KeptGroup | null {
  if (!live.has(it)) return it.last ?? null;
  const mine = it.now.get(), x = mine ?? (all ? it.now.get(true) : null);
  return x && { key: it.now.key, ...x, text: mine ? it.now.tell() : "" };
}

const never = () => () => undefined;
function useTypedEarly(form: () => HTMLFormElement | null) {
  // 서버가 그린 화면을 이어받는 첫 그리기에서만 true
  const serve = useRef(useSyncExternalStore(never, () => false, () => true));
  const list = useRef<ReturnType<typeof typedEarly>>([]);
  useLayoutEffect(() => { if (serve.current) list.current = typedEarly(form()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const typed = list.current;
    list.current = [];
    // 그리는 도중에는 한 칸씩 반영할 수 없다. 한 칸씩 반영해야 다음 칸이 앞 칸의 값을 덮지 않는다
    if (typed.length) setTimeout(() => { for (const x of typed) flushSync(() => sayAgain(x)); });
  }, []);
}

/** 덩어리를 등록한다. 그릴 때마다 최신 값을 보게 한다 */
export function useKeepGroup(g: KeepGroup) {
  useTypedEarly(g.form);
  const ref = useRef(g);
  useLayoutEffect(() => { ref.current = g; }, [g]);
  useLayoutEffect(() => {
    const it: KeepItem = { get now() { return ref.current; } };
    live.add(it);
    return () => {
      it.last = keptOf(it);
      live.delete(it);
    };
  }, []);
}

/**
 * 칸에 다 적었을 때(칸을 떠나거나 고르는 칸을 바꿨을 때) then 을 부른다. on 이 false 면 듣지 않는다.
 * 겹친 칸에 다른 사람 값과 같게 적었으면 정한 것이다. 적는 도중(10,000 을 적다 1,000 을 지날 때)에는 정한 것으로 보지 않는다.
 */
export function useSettled(on: boolean, then: () => void) {
  const [times, setTimes] = useState(0);
  useEffect(() => (on ? listen([[window, "focusout", () => setTimes((n) => n + 1)], [window, "change", () => setTimes((n) => n + 1)]]) : undefined), [on]);
  const run = useRef(then);
  useLayoutEffect(() => { run.current = then; }, [then]);
  // 부품이 새 값으로 다시 그려진 뒤에 본다
  useEffect(() => { if (times) run.current(); }, [times]);
}

type Kept<T, S extends T> = {
  key: string;
  /** 지금 저장된 값(서버가 그려 준 것) */
  now: T;
  /** 저장되는 모습이 같은가(lib/sameSaved) */
  same: (a: T, b: T) => boolean;
  /** 다시 넣지 못할 때 남길 글 */
  tell: (v: T) => string;
  /** 화면에 넣을 때 꼴을 바꿔야 하면(빈 줄 채우기 등) */
  load?: (v: T) => S;
  /** 칸에 미리 넣어 줄 값이 저장된 값과 다르면(지급예정일이 비었을 때의 지급희망일). 다른 사람 값으로 보이는 것은 늘 저장된 값이다 */
  start?: T;
  /** 무엇에 딸린 값인가(계좌·담당자는 그 업체와 고를 등록 계좌 목록, 지급예정일은 그 승인요청). 이것이 바뀌면 적던 값은 다른 것에 딸린 값이라 버리고 새 값으로 시작한다(4차 검토 1) */
  of?: string;
};

/**
 * 한 덩어리로 합치는 값(계산서 줄·분류·세금 구분 표)을 쥔다. 연 때의 값·내 값·겹친 다른 사람 값을 다루는 규칙은 여기 하나다.
 * 지문이 바뀌면 ActionForm 이 폼을 새로 그리므로 저장 뒤에는 now 로 다시 시작한다. 폼을 그대로 둔 채 화면만 다시 불러와 now 가 바뀌어도 같은 규칙으로 합친다.
 * 지문이 없는 폼(지급예정일 칸)은 새로 서지 않으므로, 그 폼의 저장이 끝났다는 알림(FORM_SAVED)에 보낸 값을 저장된 것으로 친다.
 */
export function useKeptValue<T, S extends T = T>({ key, now, same, tell, load = (v) => v as S, start = now, of = "" }: Kept<T, S>) {
  /** kept: 답을 못 받은 등록에서 되돌린, 사람이 고치지 않은 값. 화면이 새 기본값(start)을 보내도 두고, 저장된 것이 없음이 확인되면 새 기본값을 받는다 */
  type Seen = { saved: T; start: T; of: string; kept?: T };
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState<Seen>({ saved: now, start, of });
  const [val, setVal] = useState<S>(() => load(start));
  const [other, setOther] = useState<{ v: T } | null>(null);
  const [lost, setLost] = useState("");
  const clash = other && !same(val, other.v) ? other.v : null;
  const fresh = () => {
    setSeen({ saved: now, start, of });
    setVal(load(start));
    setOther(null);
  };
  const merge = (o: Seen, m: T, open: boolean, sent = false) => {
    const begun = o.kept ?? o.start;
    const r = mergeMine(o.saved, m, now, same, open, begun, start, sent);
    setSeen({ saved: now, start, of, ...(sent && same(m, begun) && { kept: m }) });
    setVal(load(r.value));
    setOther(r.clash === undefined ? null : { v: r.clash });
  };
  const asSent = seen.kept !== undefined && same(val, seen.kept);
  const mine = asSent || !same(val, seen.start) || clash !== null;
  if (of !== seen.of) {
    if (mine) setLost(tell(val));
    fresh();
  } else if (!same(now, seen.saved) || !same(start, seen.start)) merge(seen, val, clash !== null && !asSent, asSent);
  useEffect(() => {
    if (!lost) return;
    leave({}, because("base", [lost]));
    setLost("");
  }, [lost]);
  // 다른 사람 값과 같게 적었다: 정했으므로 겹침을 지운다. 표시만 숨기면 그 뒤 새로 고친 값에도 다시 겹쳤다고 뜬다(2차 검토 8, 3차 검토 7)
  useSettled(other !== null, () => { if (other && clash === null) setOther(null); });
  const form = () => (box.current instanceof HTMLInputElement ? box.current.form : box.current?.closest("form") ?? null);
  // 보낸 값이 저장됐다: 새 기준으로 다시 시작한다. 예전엔 지급예정일을 지우고 저장하면 지운 값을 아직 저장하지 않은 것으로 들고 있어, 그 뒤 다른 사람이 적은 날짜와 겹쳤다고 떴다(4차 검토 5)
  const sent = useRef<{ v: S } | null>(null);
  const saved = useRef(() => {});
  useLayoutEffect(() => {
    saved.current = () => {
      if (sent.current && same(val, sent.current.v)) fresh();
      else setSeen({ saved: now, start, of });
      sent.current = null;
    };
  }, [val, now, start, of]);
  const latest = useRef(val);
  useLayoutEffect(() => { latest.current = val; }, [val]);
  useEffect(() => listen([
    [window, "submit", (e: Event) => { sent.current = e.target === form() ? { v: latest.current } : null; }, true],
    [window, FORM_SAVED, (e: Event) => { if ((e as CustomEvent<HTMLFormElement>).detail === form()) saved.current(); }],
  ]), []);
  useKeepGroup({
    key,
    form,
    get: (all) => (mine || all ? { orig: seen, mine: val, open: clash !== null && !asSent } : null),
    put: (o, m, open, sent = false) => {
      if ((o as Seen).of !== of) return null;
      merge(o as Seen, m as T, !!open, sent);
      return true;
    },
    locked: () => inLocked(box.current),
    tell: () => tell(val),
  });
  const edit = (v: S | ((o: S) => S)) => {
    setVal(v);
    tellEdited(form());
  };
  return { box, val, setVal: edit, clash, take: () => {
      if (clash === null) return;
      edit(load(clash));
      setOther(null);
    },
  };
}

export const groupsOf = (form: HTMLFormElement): { it: KeepItem; g: KeepGroup }[] => [...live].map((it) => ({ it, g: it.now })).filter(({ g }) => g.form() === form);

/** 폼 저장이 끝나 돌아왔다는 알림(폼을 함께 보낸다). FormKeeper 가 보낸다 */
export const FORM_SAVED = "p8:formsaved";

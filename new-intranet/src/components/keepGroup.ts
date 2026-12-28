"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen } from "./formDom";
import { mergeMine } from "@/lib/mergeMine";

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
  /** 지금 화면의 연 때의 값(orig)·내 값(mine)·아직 정하지 않은 겹침(open). 보관할 것이 없으면 null. JSON 으로 적을 수 있는 값만 */
  get: () => { orig: unknown; mine: unknown; open?: unknown } | null;
  /** 보관했던 것을 되돌려 받는다. 바꾼 것이 있으면 true */
  put: (orig: unknown, mine: unknown, open?: unknown) => boolean;
};

/** 등록된 덩어리. 넣은 물건(it)은 부품이 살아 있는 동안 같다: 다시 그려져 새로 선 덩어리인지 가릴 때 쓴다 */
const live = new Set<{ readonly now: KeepGroup }>();

/** 덩어리를 등록한다. 그릴 때마다 최신 값을 보게 한다 */
export function useKeepGroup(g: KeepGroup) {
  const ref = useRef(g);
  useLayoutEffect(() => { ref.current = g; });
  useLayoutEffect(() => {
    const it = { get now() { return ref.current; } };
    live.add(it);
    return () => { live.delete(it); };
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
  useLayoutEffect(() => { run.current = then; });
  // 부품이 새 값으로 다시 그려진 뒤에 본다
  useEffect(() => { if (times) run.current(); }, [times]);
}

/**
 * 한 덩어리로 합치는 값(계산서 줄·분류·세금 구분 표)을 쥔다. 연 때의 값·내 값·겹친 다른 사람 값을 다루는 규칙은 여기 하나다.
 * now: 지금 저장된 값(서버가 그려 준 것). load: 화면에 넣을 때 꼴을 바꿔야 하면(빈 줄 채우기 등).
 * same: 저장되는 모습이 같은가(lib/sameSaved).
 * start: 칸에 미리 넣어 줄 값이 저장된 값과 다르면(지급예정일이 비었을 때의 지급희망일). 다른 사람 값으로 보이는 것은 늘 저장된 값이다.
 * 지문이 바뀌면 ActionForm 이 폼을 새로 그리므로 저장 뒤에는 now 로 다시 시작한다. 폼을 그대로 둔 채 화면만 다시 불러와 now 가 바뀌어도 같은 규칙으로 합친다.
 */
export function useKeptValue<T, S extends T = T>(key: string, now: T, same: (a: T, b: T) => boolean, load: (v: T) => S, start: T = now) {
  type Seen = { saved: T; start: T };
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState<Seen>({ saved: now, start });
  const [val, setVal] = useState<S>(() => load(start));
  const [other, setOther] = useState<{ v: T } | null>(null);
  const clash = other && !same(val, other.v) ? other.v : null;
  const merge = (o: Seen, m: T, open: boolean) => {
    const r = mergeMine(o.saved, m, now, same, open, o.start, start);
    setSeen({ saved: now, start });
    setVal(load(r.value));
    setOther(r.clash === undefined ? null : { v: r.clash });
  };
  if (!same(now, seen.saved) || !same(start, seen.start)) merge(seen, val, clash !== null);
  // 다른 사람 값과 같게 적었다: 정했으므로 겹침을 지운다. 표시만 숨기면 그 뒤 새로 고친 값에도 다시 겹쳤다고 뜬다(2차 검토 8, 3차 검토 7)
  useSettled(other !== null, () => { if (other && clash === null) setOther(null); });
  useKeepGroup({
    key,
    form: () => (box.current instanceof HTMLInputElement ? box.current.form : box.current?.closest("form") ?? null),
    get: () => (same(val, seen.start) && clash === null ? null : { orig: seen, mine: val, open: clash !== null }),
    put: (o, m, open) => {
      merge(o as Seen, m as T, !!open);
      return true;
    },
  });
  return { box, val, setVal, clash, take: () => {
      if (clash === null) return;
      setVal(load(clash));
      setOther(null);
    },
  };
}

export const groupsOf = (form: HTMLFormElement): { it: object; g: KeepGroup }[] => [...live].map((it) => ({ it, g: it.now })).filter(({ g }) => g.form() === form);

/** 폼 저장이 끝나 돌아왔다는 알림(폼을 함께 보낸다). FormKeeper 가 보낸다 */
export const FORM_SAVED = "p8:formsaved";

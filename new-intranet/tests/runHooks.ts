/**
 * 화면 부품(함수)을 브라우저 없이 살려 두고 움직여 보는 시험 도우미. 그린 모습만 보는 renderToStaticMarkup 으로는
 * 칸을 고치거나 화면에 붙었다 떨어질 때 하는 일을 볼 수 없어, 그런 규칙을 원본 글자로 견주고 있었다.
 *
 * 쓰는 법: 시험 파일에서 react 의 훅을 이것으로 바꾼다.
 *   vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
 * 부품 하나의 훅만 돌린다. 안에 든 다른 부품은 그리지 않고 요소(type·props) 그대로 돌려주므로, 그 부품에 무엇을 건넸는지로 본다.
 */
import type { ReactElement } from "react";

type Slot = { v?: unknown; set?: unknown; deps?: readonly unknown[]; off?: (() => void) | void };
type Effect = { slot: Slot; run: () => (() => void) | void; deps?: readonly unknown[] };
type Inst = { slots: Slot[]; at: number; again: boolean; layout: Effect[]; passive: Effect[]; draw: () => void; busy: boolean; gone: boolean };
let now: Inst | null = null;
let together: Set<Inst> | null = null;
/** 한 번에 일어난 일들(되채우기: 묶음·종류 칸·알림)을 브라우저처럼 모아 한 번만 다시 그린다. 저마다 바로 그리면 옛 값을 보고 덮는 것을 못 잡는다 */
export function atOnce(fn: () => void) {
  const all = (together = new Set<Inst>());
  try { fn(); } finally { together = null; }
  for (const me of all) if (!me.gone) me.draw();
}

function slot(make: () => Slot): Slot {
  if (!now) throw new Error("부품 밖에서 훅을 불렀다");
  return (now.slots[now.at++] ??= make());
}
const changed = (a?: readonly unknown[], b?: readonly unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

function useState<T>(first: T | (() => T)) {
  const me = now!;
  const s = slot(() => {
    const it: Slot = { v: typeof first === "function" ? (first as () => T)() : first };
    it.set = (n: T | ((o: T) => T)) => {
      const v = typeof n === "function" ? (n as (o: T) => T)(it.v as T) : n;
      if (Object.is(v, it.v) || me.gone) return;
      it.v = v;
      me.again = true;
      if (together) together.add(me);
      else if (!me.busy) me.draw();
    };
    return it;
  });
  return [s.v as T, s.set as (n: T | ((o: T) => T)) => void] as const;
}
const useRef = <T>(first: T) => slot(() => ({ v: { current: first } })).v as { current: T };
const effect = (list: "layout" | "passive") => (run: Effect["run"], deps?: readonly unknown[]) => {
  now![list].push({ slot: slot(() => ({})), run, deps });
};
/** 넘긴 일을 하고 끝났다고 알릴 때까지 「기다리는 중」이다: endTransitions 로 끝낸다 */
const waiting = new Set<() => void>();
function useTransition() {
  const [pending, set] = useState(false);
  const start = (fn: () => void) => {
    set(true);
    waiting.add(() => set(false));
    fn();
  };
  return [pending, start] as const;
}
export const endTransitions = () => {
  for (const f of [...waiting]) f();
  waiting.clear();
};
/** 지금 이 도우미로 부품을 그리는 중인가 (같은 파일에서 진짜 react 로도 그리는 시험이 가려 쓴다) */
export const mounting = () => now !== null;
/** 여기서는 늘 브라우저에서 새로 연 것으로 본다(서버가 그린 것을 이어받는 모습은 typed-early.test.ts 가 진짜 react 로 본다) */
const useSyncExternalStore = <T>(_sub: unknown, get: () => T) => get();
export const hooks = { useState, useRef, useTransition, useSyncExternalStore, useEffect: effect("passive"), useLayoutEffect: effect("layout") };

type Any = ReactElement<Record<string, any>>;
/** 요소 나무를 펼친다. 안에 든 부품은 열지 않는다 */
function flat(node: unknown): Any[] {
  if (Array.isArray(node)) return node.flatMap(flat);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const el = node as Any;
  return [el, ...flat(el.props.children)];
}

/** 부품을 화면에 붙인다. dom: ref 를 단 요소에 건넬 것(폼 안의 숨은 칸 등) */
export function mount<P extends object>(Part: (p: P) => unknown, props: P, dom: unknown = null) {
  let tree: unknown = null, given = props;
  const me: Inst = { slots: [], at: 0, again: false, layout: [], passive: [], busy: false, gone: false, draw };
  const flush = (list: Effect[]) => {
    const due = list.splice(0).filter((e) => !("deps" in e.slot) || changed(e.slot.deps, e.deps));
    for (const e of due) e.slot.off?.();
    for (const e of due) {
      e.slot.deps = e.deps;
      e.slot.off = e.run();
    }
  };
  function draw() {
    me.busy = true;
    try {
      for (let n = 0; ; n++) {
        if (n > 50) throw new Error("다시 그리기가 끝나지 않는다");
        do {
          Object.assign(me, { at: 0, again: false, layout: [], passive: [] });
          now = me;
          tree = Part(given);
          now = null;
        } while (me.again && n++ < 50);
        for (const el of flat(tree)) if (el.props.ref && typeof el.props.ref === "object") el.props.ref.current = dom;
        flush(me.layout);
        flush(me.passive);
        if (!me.again) return;
      }
    } finally {
      now = null;
      me.busy = false;
    }
  }
  draw();
  return {
    all: () => flat(tree),
    /** 이름(name)으로 찾은 칸 */
    field: (name: string) => {
      const el = flat(tree).find((e) => e.props.name === name);
      if (!el) throw new Error(`${name} 칸이 없다`);
      return el;
    },
    /** 사람이 칸에 적거나 고른 것 */
    type(name: string, value: string) {
      this.field(name).props.onChange({ target: { value } });
    },
    part: (type: unknown) => flat(tree).find((e) => e.type === type),
    /** 서버가 새로 그려 준 값으로 다시 그린다 */
    update(p: P) {
      given = p;
      draw();
    },
    unmount() {
      me.gone = true;
      for (const s of me.slots) s.off?.();
    },
  };
}

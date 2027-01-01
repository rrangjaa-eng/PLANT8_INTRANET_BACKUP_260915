/**
 * 저장이 가 있는 동안에는 보낸 칸과 「그 값으로」를 만지지 못한다 (삼-02).
 * 폼으로 보내는 저장은 ActionForm 이 잠근다(send-lock 시험). 폼을 쓰지 않는 저장은 여기서 본다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const act = vi.hoisted(() => ({ busy: false }));
vi.mock("react", async (real) => ({
  ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks,
  useContext: (c: { _currentValue: unknown }) => c._currentValue, useMemo: (f: () => unknown) => f(), useCallback: (f: unknown) => f, useId: () => "id",
}));
vi.mock("@/components/RowToasts", () => ({ useRowAct: () => ({ busy: act.busy, run: () => {} }) }));
vi.mock("@/app/(app)/projects/lineActions", () => ({}));

import { LineCells, LineRow } from "@/components/LineCells";
import { mount } from "./runHooks";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", { body: {}, activeElement: null, getElementById: () => null });
});
afterEach(() => { act.busy = false; vi.unstubAllGlobals(); });

it("줄 하나를 「수정」으로 저장하는 동안 그 줄 전체가 잠기고, 답이 오면 풀리며 초점이 단추로 돌아온다", () => {
  // 잠긴 줄 안으로는 초점이 옮겨지지 않는다(진짜 화면과 같게)
  const btn = { focus: vi.fn(() => { if (tr().inert) throw new Error("아직 잠긴 줄이다"); }) };
  const row = mount(LineRow, { out: false, children: null }, { querySelector: (s: string) => (s === ".row-save" ? btn : null) });
  const tr = () => row.all().find((e) => e.type === "tr")!.props;
  // 줄이 안의 부품에 건네는 것을 이어 준다(React 가 하는 일)
  const ctx = row.all()[0] as unknown as { type: { _currentValue: unknown }; props: { value: unknown } };
  const was = ctx.type._currentValue;
  ctx.type._currentValue = ctx.props.value;
  const p = { form: "bulk", pro: 1, num: 5, row: "1번째", ver: "v", cate1: 1, cate1Name: "가", cate2Name: "나", price: 1, qty: 1, days: 1, execute: 1, expect: 1, company: "업체", remark: "", adjust: false, canAdjust: true, out: false };
  const cells = mount(LineCells, p);
  expect([tr().inert, tr()["aria-busy"]]).toEqual([false, undefined]);
  act.busy = true;
  cells.update(p);
  expect([tr().inert, tr()["aria-busy"]]).toEqual([true, true]);
  Object.assign(document, { activeElement: document.body });
  act.busy = false;
  cells.update(p);
  expect([tr().inert, btn.focus.mock.calls.length]).toEqual([false, 1]);
  act.busy = true;
  cells.update(p);
  cells.unmount(); // 저장하는 사이 줄 안이 바뀌어도 잠긴 채 남지 않는다
  expect(tr().inert).toBe(false);
  ctx.type._currentValue = was;
});

it("ActionForm 을 쓰지 않는 저장은 여기 적힌 곳뿐이고, 저마다 보내는 동안 적는 칸을 잠근다", () => {
  /** 어떻게 잠그는가. 새 자리가 생기면 여기서 멈춘다: 보내는 동안 적는 칸을 잠그고 적는다 */
  const LOCK: Record<string, RegExp | null> = {
    LineCells: /<tr [^>]*inert=\{busy\}/,
    NewLineRows: /<tr [^>]*inert=\{busy\}/,
    LineOrder: null, // 순서 바꾸기 단추뿐이고 적는 칸이 없다
    ProjectPairs: /<AskDialog\b/, // 작은 창이 묶음째 잠근다
    CopyProject: /<AskDialog\b/,
  };
  const dir = "src/components/", src = (n: string) => readFileSync(`${dir}${n}.tsx`, "utf8");
  const all = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(`${at}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${at}/${e.name}`] : []));
  const uses = all("src").filter((f) => /(?<!function )\b(?:useRowAct|useAsk|asking)(?:<[^>]*>)?\(/.test(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")));
  expect(uses.sort()).toEqual([...Object.keys(LOCK).map((n) => `${dir}${n}.tsx`), `${dir}RowToasts.tsx`, `${dir}useAsk.ts`].sort());
  for (const [n, re] of Object.entries(LOCK)) if (re) expect(src(n), n).toMatch(re); else expect(src(n), n).not.toMatch(/<(?:input|select|textarea|AmountInput)\b/);
  expect(src("AskDialog")).toMatch(/<fieldset [^>]*disabled=\{/);
});

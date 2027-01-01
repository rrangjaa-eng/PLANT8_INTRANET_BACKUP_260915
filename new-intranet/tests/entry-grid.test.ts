/** 견적서와 실행가 화면이 함께 쓰는 입력 표: 같은 칸, 시작 줄 수, 저장 전 합계, ↑·↓ 로 옮기기 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (o) => ({ ...(await o<object>()), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
import { QuoteRows } from "@/components/QuoteRows";
import { LineTotal } from "@/components/LineTotal";
import { gridKey } from "@/components/gridKeys";

const src = (f: string) => readFileSync(`src/${f}`, "utf8");
const quote = (o: object = {}) => renderToStaticMarkup(createElement(QuoteRows, { cate1: [{ cate_num: 3, cate_title: "무대" }], cate2: [{ NUM: 11, CATE_NUM: "3", SUBCATE_TIT: "트러스" }], onces: ["a", "b", "c", "d", "e"], ...o }));
const count = (s: string, r: RegExp) => (s.match(r) ?? []).length;

describe("견적서 입력 표", () => {
  it("견적 항목이 없으면 다섯 줄, 있으면 한 줄로 시작한다", () => {
    expect(count(quote(), / name="price"/g)).toBe(5);
    expect(count(quote({ onces: ["a"] }), / name="price"/g)).toBe(1);
  });
  it("줄마다 보내는 칸이 하나씩이라 짝이 맞고, 소분류는 이름 한 칸이다", () => {
    const html = quote();
    for (const n of ["cate1", "cate1_text", "cate2_text", "price", "qty", "days", "remark", "_row_once"]) expect(count(html, new RegExp(` name="${n}"`, "g")), n).toBe(5);
    expect(html).not.toContain('name="cate2"');
  });
  it("등록하면 팀장 승인이 해제되는 때만 단추에 적는다", () => {
    expect(quote()).toContain(">입력한 항목 모두 등록<");
    expect(quote({ reopens: true })).toContain("팀장 승인 해제");
  });
  it("항목의 칸은 세 곳이 한 부품(EntryCells)을 쓴다: 따로 그리면 다시 두 벌이 된다", () => {
    for (const f of ["QuoteRows", "LineCells", "NewLineRows"]) {
      expect(src(`components/${f}.tsx`), f).toContain("<EntryCells");
      expect(src(`components/${f}.tsx`), f).not.toMatch(/data-l="(대분류|소분류|단가|수량|일|실행가)"/);
    }
  });
});

describe("실행가 표의 합계 줄", () => {
  const total = (expectSum: number, execute: number) => renderToStaticMarkup(createElement("table", null, createElement("tfoot", null, createElement(LineTotal, { expect: expectSum, execute, note: "" })))).replace(/<[^>]+>/g, "|");
  it("실행가를 아직 입력하지 않았으면 수익률을 100% 로 적지 않는다", () => {
    expect(total(1000, 0)).toContain("수익률 —");
    expect(total(1000, 0)).not.toContain("100");
  });
  it("수익률은 견적가에서 실행가를 뺀 몫이다", () => {
    expect(total(1000, 750)).toMatch(/250\|/);
    expect(total(1000, 750)).toMatch(/수익률 25(\.0+)?%/);
  });
});

describe("↑·↓ 로 위·아래 항목의 같은 칸", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** 줄 셋(가운데는 잠긴 줄). 칸 이름은 l */
  const grid = (l: string, attr: Record<string, string> = {}) => {
    class El {}
    class Input extends El {
      type = "text"; disabled = false; readOnly = false; focus = vi.fn(); select = vi.fn();
      constructor(public td: unknown) { super(); }
      closest() { return this.td; }
      getAttribute(k: string) { return attr[k] ?? null; }
    }
    vi.stubGlobal("Element", El); vi.stubGlobal("HTMLInputElement", Input);
    const up = vi.fn(), down = vi.fn(), rows: unknown[] = [], inputs: Input[] = [];
    for (let i = 0; i < 3; i++) {
      const tr = { hidden: false, closest: () => (i === 1 ? {} : null), querySelector: () => ({}), querySelectorAll: (q: string) => (q.includes("line-move") ? [{ click: up }, { click: down }] : [input]) };
      const input: Input = new Input({ dataset: { l }, parentElement: tr, closest: () => ({ rows }) });
      rows.push(tr); inputs.push(input);
    }
    const key = (i: number, k: string, o: object = {}) => {
      const e = { key: k, target: inputs[i], preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...o };
      gridKey(e as never);
      return e.preventDefault.mock.calls.length > 0;
    };
    return { key, inputs, up, down };
  };
  it("잠긴 줄은 건너뛰고, 끝에서는 머문다", () => {
    const g = grid("실행가");
    expect(g.key(0, "ArrowDown")).toBe(true);
    expect([g.inputs[1].focus.mock.calls.length, g.inputs[2].focus.mock.calls.length, g.inputs[2].select.mock.calls.length]).toEqual([0, 1, 1]);
    expect(g.key(2, "ArrowDown")).toBe(true);
    expect(g.inputs[2].focus).toHaveBeenCalledTimes(1);
  });
  it("Alt 를 함께 누르면 항목의 순서를 바꾼다", () => {
    const g = grid("실행가");
    g.key(0, "ArrowDown", { altKey: true });
    expect([g.up.mock.calls.length, g.down.mock.calls.length, g.inputs[2].focus.mock.calls.length]).toEqual([0, 1, 0]);
  });
  it("분류 칸, 업체 목록이 떠 있는 칸, 한글을 적는 중에는 나서지 않는다", () => {
    expect(grid("소분류").key(0, "ArrowDown")).toBe(false);
    expect(grid("업체명", { "aria-expanded": "true" }).key(0, "ArrowDown")).toBe(false);
    expect(grid("업체명").key(0, "ArrowDown", { isComposing: true })).toBe(false);
  });
  it("펼침 목록(DropList)보다 먼저 듣게 모듈을 읽을 때 단다", () => {
    expect(src("components/InputGuard.tsx")).toMatch(/^if \(typeof window !== "undefined"\) window\.addEventListener\("keydown", gridKey, true\);/m);
  });
});

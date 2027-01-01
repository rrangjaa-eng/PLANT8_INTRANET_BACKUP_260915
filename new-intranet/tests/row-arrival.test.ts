/** 항목 링크(#자리): 줄이 아직 화면에 없을 때 눌러도, 새 내용을 받아 줄이 생기면 그리로 간다 (components/rowArrival) */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRow, goRow, rowsChanged } from "@/components/rowArrival";

const cell = { focus: vi.fn() };
const line = () => {
  const cls = new Set<string>();
  return { tagName: "TR", hidden: false, cls, classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c) }, scrollIntoView: vi.fn(), querySelector: () => cell };
};
let rows: Record<string, ReturnType<typeof line>>;
let typing = false;
beforeEach(() => {
  rows = { "line-1": line() };
  typing = false;
  cell.focus.mockClear();
  vi.stubGlobal("document", {
    getElementById: (id: string) => rows[id] ?? null,
    querySelectorAll: () => Object.values(rows).filter((r) => r.cls.has("arrived")),
    get activeElement() { return { matches: () => typing }; },
  });
});
afterEach(() => { forgetRow(); vi.unstubAllGlobals(); });

describe("항목 줄로 옮겨 가기", () => {
  it("줄이 있으면 바로 옮기고, 그 뒤 화면이 바뀌어도 다시 끌고 가지 않는다", () => {
    goRow("#line-1");
    rowsChanged();
    expect(rows["line-1"].scrollIntoView).toHaveBeenCalledTimes(1);
    expect(cell.focus).toHaveBeenCalledTimes(1);
    expect(rows["line-1"].cls.has("arrived")).toBe(true);
  });
  it("줄이 아직 없으면 기다렸다가 생기면 옮긴다", () => {
    goRow("#line-2");
    rowsChanged();
    rows["line-2"] = line();
    rowsChanged();
    expect(rows["line-2"].scrollIntoView).toHaveBeenCalledTimes(1);
    expect(cell.focus).toHaveBeenCalledTimes(1);
  });
  it("검색 조건에 맞지 않아 숨은 줄은 아직 없는 줄로 본다. 보이게 되면 옮긴다", () => {
    rows["line-2"] = { ...line(), hidden: true };
    goRow("#line-2");
    expect(rows["line-2"].scrollIntoView).not.toHaveBeenCalled();
    rows["line-2"].hidden = false;
    rowsChanged();
    expect(rows["line-2"].scrollIntoView).toHaveBeenCalledTimes(1);
  });
  it("숨었던 줄이 보이게 된 때도 알린다. 이미 등록된 것으로 확인된 항목은 검색 조건에 맞지 않아도 보인다", () => {
    const src = (f: string) => readFileSync(`src/components/${f}.tsx`, "utf8");
    expect(src("LineCells")).toMatch(/useEffect\(\(\) => \{ if \(!off\) rowsChanged\(\); \}, \[off\]\)/);
    expect(src("NewLineRows")).toContain("if (r.line) show(r.line);");
  });
  it("기다리는 사이 다른 칸에 적고 있으면 커서와 화면을 두고 줄만 칠한다", () => {
    goRow("#line-2");
    typing = true;
    rows["line-2"] = line();
    rowsChanged();
    expect(rows["line-2"].cls.has("arrived")).toBe(true);
    expect(rows["line-2"].scrollIntoView).not.toHaveBeenCalled();
    expect(cell.focus).not.toHaveBeenCalled();
  });
});

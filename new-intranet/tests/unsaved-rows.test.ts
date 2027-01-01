/** 실행가 표: 저장하지 않은 항목의 수를 「일괄 저장」 단추에 적고 그 줄에 초록 선을 긋는다 (사용자 결정 12-29) */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({ offs: [] as (() => void)[], read: null as null | (() => number) }));
vi.mock("react", async (real) => ({
  ...(await real<typeof import("react")>()),
  useLayoutEffect: (run: () => void | (() => void)) => { const off = run(); h.offs.push(() => off?.()); },
  useSyncExternalStore: (_sub: unknown, get: () => number) => get(),
}));
const { useUnsavedRow, useUnsavedCount } = await import("@/components/unsavedRows");
const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

beforeEach(() => { h.offs.splice(0).forEach((f) => f()); });

test("저장하지 않은 줄만 세고, 저장되거나 빠지면 준다", () => {
  useUnsavedRow(true); useUnsavedRow(false); useUnsavedRow(true);
  expect(useUnsavedCount()).toBe(2);
  h.offs.shift()!();
  expect(useUnsavedCount()).toBe(1);
  h.offs.splice(0).forEach((f) => f());
  expect(useUnsavedCount()).toBe(0);
});

test("고친 줄과 적은 새 줄이 단추 색(data-unsaved)과 같은 기준으로 센다", () => {
  const line = src("src/components/LineCells.tsx"), fresh = src("src/components/NewLineRows.tsx");
  expect(line).toContain("useUnsavedRow(dirty)");
  expect(line).toContain("data-unsaved={dirty ? f : undefined}");
  expect(fresh).toContain("useUnsavedRow(touched)");
  expect(fresh).toContain("data-unsaved={touched ? f : undefined}");
});

test("초록 선은 화면에서만 긋고, 노랑(겹친 칸)을 쓰지 않는다", () => {
  const rule = src("src/app/globals.css").split("\n").find((l) => l.includes("> [data-unsaved]"))!;
  expect(rule).toMatch(/^@media screen/);
  expect(rule).toContain("var(--accent)");
});

/** 팝업 창 이름은 건마다 다르다 (결정 2026-12-28 동시-18). 예전엔 종류마다 하나라 두 번째 건이 첫 창(적던 내용)을 덮었다 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { popName } from "@/components/Pop";

describe("팝업 창 이름", () => {
  it("다른 건은 다른 창, 같은 건은 같은 창이고, 팝업 표시 규칙(p8pop_)을 지킨다", () => {
    const a = popName("pay", "/payments/request?num=101");
    const b = popName("pay", "/payments/request?num=102");
    expect(a).not.toBe(b);
    expect(popName("pay", "/payments/request?num=101")).toBe(a);
    expect(popName("report", "/payments/request?num=101")).not.toBe(a);
    for (const n of [a, b]) expect(n).toMatch(/^p8pop_pay_[0-9a-z]+$/);
  });
  it("저장해 번호가 생긴 창은, 목록·항목 표가 그 페이먼트를 여는 주소와 같은 이름을 갖는다 (1차 검토 18)", () => {
    const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "../src", f), "utf8");
    const at = "/payments/request?num=${";
    expect(read("app/(app)/payments/request/page.tsx")).toContain('<PopIdentity kind="pay" href={`' + at + "existing.num}`} />");
    for (const f of ["components/PayCells.tsx", "app/(app)/projects/[id]/lines/page.tsx"]) expect(read(f)).toMatch(/PopLink kind="pay"[^>]*href=\{`\/payments\/request\?num=\$\{[\w.]+\}`\}/);
  });
  it("창 이름을 종류만으로 짓는 곳이 없다", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../src/components/Pop.tsx"), "utf8");
    expect(src).not.toMatch(/`p8pop_\$\{kind\}`/);
  });
});

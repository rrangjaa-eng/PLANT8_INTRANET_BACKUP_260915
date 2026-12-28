/** 지급예정일을 두 사람이 함께 다룰 때(lib/payDue) */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideDue } from "@/lib/payDue";

describe("지급예정일 저장·승인", () => {
  const A = "2026-12-10", B = "2026-12-20", C = "2026-12-24";
  it("그사이 바뀌지 않았으면 보낸 날짜(지우기 포함)", () => {
    expect(decideDue(A, { iso: B, seen: A, shown: A })).toEqual({ iso: B, kept: false });
    expect(decideDue(A, { iso: "", seen: A, shown: A })).toEqual({ iso: "", kept: false });
    expect(decideDue("", { iso: A, seen: "", shown: A })).toEqual({ iso: A, kept: false }); // 희망일을 미리 넣은 것 그대로 저장
  });
  it("다른 사람이 바꿨고 나는 칸을 안 고쳤으면 새 날짜를 둔다(예전엔 승인만 눌러도 옛 날짜로 되돌렸다)", () => {
    expect(decideDue(B, { iso: A, seen: A, shown: A })).toEqual({ iso: B, kept: true });
    expect(decideDue(B, { iso: A, seen: "", shown: A })).toEqual({ iso: B, kept: true });
    expect(decideDue("", { iso: A, seen: A, shown: A })).toEqual({ iso: "", kept: true });
  });
  it("둘이 다르게 고쳤으면 저장하지 않고 두 날짜를 알린다. 같은 날짜면 그대로 저장", () => {
    expect(() => decideDue(B, { iso: C, seen: A, shown: A })).toThrow(/2026\.12\.20.*2026\.12\.24/);
    expect(() => decideDue(B, { iso: A, seen: "" })).toThrow(/지급예정일/); // 미리 넣은 날짜를 모르면 고친 것으로 본다
    expect(decideDue(B, { iso: B, seen: A, shown: A })).toEqual({ iso: B, kept: false });
  });
  it("지급예정일 칸은 PayDueField 로만 그린다", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const at = walk("src").filter((f) => f.endsWith(".tsx") && fs.readFileSync(f, "utf8").includes('name="due_date"'));
    expect(at.map((f) => path.basename(f))).toEqual(["PayDueField.tsx"]);
  });
});

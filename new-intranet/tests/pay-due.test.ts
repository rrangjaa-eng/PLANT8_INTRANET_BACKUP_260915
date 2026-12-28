/** 지급예정일을 두 사람이 함께 다룰 때(lib/payDue) */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PayDueField } from "@/components/PayDueField";
import { decideDue, dueLateText } from "@/lib/payDue";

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
    expect(decideDue(B, { iso: B, seen: A, shown: A })).toEqual({ iso: B, kept: false });
  });
  it("먼저 끝난 결재: 내가 고친 날짜가 저장되지 않았을 때만 두 날짜를 알린다", () => {
    expect(dueLateText(B, { iso: C, seen: "", shown: A })).toMatch(/2026\.12\.24.*저장하지 않았습니다.*2026\.12\.20/);
    expect(dueLateText(B, { iso: "", seen: A, shown: A })).toMatch(/빈칸.*2026\.12\.20/);
    expect(dueLateText("", { iso: C, seen: A, shown: A })).toMatch(/2026\.12\.24.*빈칸/);
    expect(dueLateText(B, { iso: A, seen: "", shown: A })).toBe(""); // 고치지 않음
    expect(dueLateText(B, { iso: B, seen: "", shown: A })).toBe(""); // 저장된 날짜와 같음
  });
  it("칸에 처음 넣는 날짜는 한 곳(rules.duePrefill, 규칙 시험은 payment-review)이 정하고, 「저장 전」도 칸이 붙인다. 화면이 따로 정하지 않는다", () => {
    const src = (f: string) => fs.readFileSync(f, "utf8");
    for (const f of ["src/components/PayCells.tsx", "src/components/PaymentButtons.tsx", "src/app/(app)/payments/request/page.tsx"]) {
      expect(src(f), f).toMatch(/<PayDueField [^>]*wish=\{duePrefill\(/);
      expect(src(f), f).not.toMatch(/>저장 전</);
    }
  });
  it("여러 건 저장: 고른 줄마다 저장된 날짜를 그 폼으로 함께 보내고, 저장되면 적던 날짜 대신 저장된 날짜를 보인다", () => {
    const html = renderToStaticMarkup(createElement(PayDueField, { seen: "3/", saved: "", wish: A, form: "due-7", bulk: { pick: "pick-7", name: "_due_seen_7", form: "due-many" } }));
    const sent = (name: string) => html.match(/<input type="hidden"[^>]*>/g)!.filter((x) => x.includes(`name="${name}"`));
    for (const [name, form, value] of [["_due_seen", "due-7", "3/"], ["_due_shown", "due-7", A], ["_due_seen_7", "due-many", "3/"]]) {
      expect(sent(name), name).toHaveLength(1);
      expect(sent(name)[0]).toContain(`form="${form}"`);
      expect(sent(name)[0]).toContain(`value="${value}"`); // 미리 넣은 희망일이 아니라 저장된 값
    }
    expect(html).toContain("저장 전");
    expect(fs.readFileSync("src/components/PayDueField.tsx", "utf8")).toMatch(/also: picked/);
    expect(fs.readFileSync("src/components/keepGroup.ts", "utf8")).toMatch(/e\.target === alsoNow\.current\?\.\(\)/);
  });
  it("지급예정일 칸은 PayDueField 로만 그린다", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const at = walk("src").filter((f) => f.endsWith(".tsx") && fs.readFileSync(f, "utf8").includes('name="due_date"'));
    expect(at.map((f) => path.basename(f))).toEqual(["PayDueField.tsx"]);
  });
});

/**
 * 표 한 칸에 번호(또는 적는 칸)와 단추를 함께 둘 때 단추가 아래로 떨어지지 않게 한다(2026-12-29).
 * 법인카드 등록에서 칸 폭을 한 자리 번호로만 재서, 10번째 항목부터 「빼기」가 번호 아래로 떨어지고 그 줄만 높아졌다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CARD_ITEM_MAX } from "@/lib/cardKinds";
import { rulesOf } from "./css-dup.test";

const SRC = path.resolve(__dirname, "../src");
const rules = rulesOf(fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8"));
const val = (sel: string, p: string) => rules.filter((r) => r.ctx === "" && r.sel.includes(sel)).flatMap((r) => r.decls.filter((d) => d.p === p).map((d) => d.v)).at(-1);
/** 줄 번호와 단추가 함께 있는 칸 */
const NUMBERED = /<td\b(?:[^>{]|\{[^}]*\})*>(?:(?!<\/?td\b)[\s\S])*?>\{\w+ \+ 1\}(?:(?!<\/?td\b)[\s\S])*?<\/td>/g;

describe("표 한 칸의 번호와 단추", () => {
  it("줄 번호와 단추가 함께 있는 칸은 줄을 바꾸지 않고, 번호는 .row-no 로 폭을 잡아 둔다", () => {
    const cells = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"))
      .flatMap((f) => [...fs.readFileSync(path.join(SRC, f), "utf8").matchAll(NUMBERED)].map((m) => ({ f, cell: m[0] })))
      .filter((x) => /<(?:button|\w*Button)\b/.test(x.cell));
    expect(cells.map((x) => x.f)).toContain(path.join("app/(app)/cards/CardItems.tsx"));
    for (const { f, cell } of cells) {
      expect(/^<td className="[^"]*\bnowrap\b/.test(cell), `${f}: ${cell.slice(0, 80)}`).toBe(true);
      expect(cell, f).toMatch(/<span className="row-no">\{\w+ \+ 1\}<\/span>/);
    }
    expect(val(".nowrap", "white-space")).toBe("nowrap");
  });
  it("번호 폭은 한 번에 등록할 수 있는 가장 큰 번호가 들어간다", () => {
    expect(val(".row-no", "display")).toBe("inline-block");
    expect(parseInt(val(".row-no", "min-width") ?? "")).toBe(String(CARD_ITEM_MAX).length);
  });
  it("실행가 표에서 적는 칸 옆의 「저장」·「조정」은 같은 줄에 놓이고, 자리가 좁을 때만 줄을 바꾼다", () => {
    for (const box of [".lines-tbl .inline", ".lines-tbl .adjust-remark"]) {
      expect(val(`${box} > input.cell.in`, "flex"), box).toBe("1 1 0");
      const wraps = rules.filter((r) => r.sel.some((x) => x.replace(/:where\(.*\)$/, "") === box)).flatMap((r) => r.decls.filter((d) => d.p === "flex-wrap").map((d) => [r.ctx.includes("@container lines") ? "좁음" : "보통", d.v]));
      expect(wraps.at(-1), box).toEqual(["좁음", "wrap"]);
      expect(wraps.filter((w) => w[0] === "보통").at(-1), box).toEqual(["보통", "nowrap"]);
    }
  });
});

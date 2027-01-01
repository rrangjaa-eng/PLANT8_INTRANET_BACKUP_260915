/**
 * 금액 칸 하나로: 커서가 제자리에 남는가, 다른 화면이 금액 칸을 따로 만들지 않는가.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));

import { AmountInput } from "@/components/AmountInput";
import { editAmount } from "@/lib/money";
import { mount } from "./runHooks";

/** 「|」 자리가 커서. 한 글자 적거나 지운 화면 상태를 그대로 적는다 */
const at = (s: string) => ({ raw: s.replace("|", ""), pos: s.indexOf("|") });
const show = (r: { value: string; caret: number }) => r.value.slice(0, r.caret) + "|" + r.value.slice(r.caret);
const edit = (prev: string, typed: string, neg = false, forward = false) => {
  const { raw, pos } = at(typed);
  return show(editAmount(prev, raw, pos, neg, forward));
};

describe("editAmount: 쉼표를 다시 넣어도 커서는 적던 자리에", () => {
  it("가운데에 숫자를 적으면 그 숫자 바로 뒤", () => {
    expect(edit("1,000", "15|,000")).toBe("15|,000");
    expect(edit("100,000", "1005|,000")).toBe("1,005|,000"); // 쉼표가 하나 늘어남
    expect(edit("1,000", "2|1,000")).toBe("2|1,000");
  });
  it("끝에 적으면 끝", () => {
    expect(edit("1,000", "1,0000|")).toBe("10,000|");
    expect(edit("", "7|")).toBe("7|");
  });
  it("가운데 숫자를 지우면 그 자리", () => {
    expect(edit("1,234,567", "1,23|,567")).toBe("123|,567");
    expect(edit("10,000", "|,000")).toBe("|0"); // 맨 앞 1을 지우면 0,000 → 0
  });
  it("쉼표 뒤에서 지우기를 누르면 그 앞 숫자를 지운다", () => {
    // 「1,|000」에서 지우기 → 브라우저는 쉼표만 지운 「1|000」을 준다
    expect(edit("1,000", "1|000")).toBe("|0");
    expect(edit("12,345", "12|345")).toBe("1|,345");
  });
  it("쉼표 앞에서 Delete 를 누르면 그 뒤 숫자를 지운다", () => {
    // 「12|,345」에서 Delete → 브라우저는 쉼표만 지운 「12|345」를 준다
    expect(edit("12,345", "12|345", false, true)).toBe("1,2|45");
  });
  it("마이너스 칸", () => {
    expect(edit("", "-|", true)).toBe("-|");
    expect(edit("-1,000", "-15|,000", true)).toBe("-15|,000");
  });
  it("금액으로 읽을 수 없는 글자는 그대로, 커서도 그대로", () => {
    expect(edit("1,000", "1,000.|")).toBe("1,000.|");
    expect(edit("500", "500만|")).toBe("500만|");
  });
});

describe("「0」이 든 칸을 누르면 0 을 통째로 고른다(0 앞에 적으면 금액이 10배가 됐다)", () => {
  const click = (value: string, from = 0, to = 0) => {
    const select = vi.fn();
    mount(AmountInput, { value, onValue: () => {}, name: "price" }).field("price").props.onClick({ currentTarget: { selectionStart: from, selectionEnd: to, select } });
    return select.mock.calls.length;
  };
  it("0 만 고른다", () => {
    expect(click("0")).toBe(1);
    for (const v of ["", "10", "1,000"]) expect(click(v), v).toBe(0);
  });
  it("끌어서 고른 것은 그대로 둔다", () => expect(click("0", 0, 1)).toBe(0));
});

const ROOT = path.resolve(__dirname, "..");
const tsx = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? tsx(p) : e.name.endsWith(".tsx") ? [p] : [];
  });

describe("금액 칸은 AmountInput 하나", () => {
  const files = tsx(path.join(ROOT, "src")).filter((f) => !f.endsWith(path.join("components", "AmountInput.tsx")));
  it("다른 화면 코드가 입력 중에 쉼표를 다시 넣지 않는다(커서가 튀던 4벌)", () => {
    for (const f of files) {
      const s = fs.readFileSync(f, "utf8");
      expect(s, path.relative(ROOT, f)).not.toMatch(/tidyAmount\(\s*e\.target/);
      expect(s, path.relative(ROOT, f)).not.toMatch(/onChange=\{[^}]*\btidy\w*\(/);
    }
  });
  it("금액 칸 이름으로 맨 <input> 을 만들지 않는다", () => {
    const names = ["price", "qty", "days", "execute", "supply", "tax_amount", "quotation", "used_money", "sales", "cost", "l_price", "l_qty", "l_days", "l_execute", "n_price", "n_qty", "n_days", "n_execute"];
    for (const f of files) {
      const s = fs.readFileSync(f, "utf8");
      for (const n of names) expect(s, `${path.relative(ROOT, f)} ${n}`).not.toMatch(new RegExp(`<input[^>]*name="${n}"[^>]*onChange`));
    }
  });
});

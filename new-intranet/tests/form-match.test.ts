/**
 * 저장이 되돌아왔을 때 적던 값을 「그 건」의 폼에만 다시 채운다 (2026-12-28 검토).
 * 예전엔 칸 이름과 순번으로만 폼을 찾아, 그사이 앞줄이 처리되면 반려 사유·지급예정일이 다음 건의 폼에 들어갔다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fieldKeys, FORM_KEYS, NOT_KEYS } from "@/lib/formMatch";
import { findForm, identOf } from "@/lib/keepForm";

const due = (num: string) => ({ ident: identOf("", [["num", num], ["back", "/payments"]]), names: ["due_date"] });
const reject = (num: string, ...names: string[]) => ({ ident: identOf("", [["num", num], ["action", "adminReject"], ["back", "/inbox"]]), names });

describe("적던 폼 찾기", () => {
  it("줄 차례가 바뀌어도 같은 건의 폼을 찾고, 그 건이 없으면 다른 건에 채우지 않는다", () => {
    const rec = { ...due("12"), ord: 0 };
    expect(findForm(rec, [due("11"), due("12"), due("13")])).toBe(1);
    expect(findForm(rec, [due("12"), due("13")])).toBe(0);
    expect(findForm(rec, [due("11"), due("13")])).toBe(-1);
  });
  it("같은 건이라도 다른 단추의 폼에는 채우지 않고, 고르면 생기는 칸이 아직 없는 폼은 알아본다", () => {
    const rec = { ...reject("12", "reason", "reason_pick"), ord: 0 };
    expect(findForm(rec, [due("12")])).toBe(-1);
    expect(findForm(rec, [due("12"), reject("12", "reason_pick")])).toBe(1);
    // 같은 건의 폼이 여럿이면 한쪽 칸이 다른 쪽을 담는 것이 하나뿐일 때만
    expect(findForm(rec, [reject("12", "memo"), reject("12", "reason_pick")])).toBe(1);
    expect(findForm(rec, [reject("12", "reason"), reject("12", "reason_pick")])).toBe(-1);
  });
  it("돌아갈 곳 같은 값이 바뀌어도 같은 폼이다", () => {
    expect(identOf("", [["num", "1"], ["action", "x"], ["back", "/a"]])).toBe(identOf("", [["back", "/b?error=x"], ["action", "x"], ["num", "1"]]));
  });
  it("체크 칸은 차례가 아니라 값으로 알아본다", () => {
    const a = fieldKeys(), b = fieldKeys();
    expect([a("pick", "checkbox", "11"), a("pick", "checkbox", "12"), a("money", "text", "1"), a("money", "text", "2")]).toEqual(["pick=11#0", "pick=12#0", "money#0", "money#1"]);
    expect(b("pick", "checkbox", "12")).toBe("pick=12#0");
  });
  it("저장 폼의 숨은 칸 이름은 모두 두 목록 가운데 한 곳에 있다", () => {
    const missing = new Set<string>();
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p);
        else if (/\.tsx$/.test(f.name))
          for (const tag of fs.readFileSync(p, "utf8").match(/<input\b[^>]*type="hidden"[^>]*/g) ?? []) {
            const n = /\bname="([^"_][^"]*)"/.exec(tag)?.[1];
            if (n && !FORM_KEYS.has(n) && !NOT_KEYS.has(n)) missing.add(`${f.name}: ${n}`);
          }
      }
    };
    walk(path.join(__dirname, "../src"));
    expect([...missing]).toEqual([]);
    expect([...FORM_KEYS].filter((k) => NOT_KEYS.has(k))).toEqual([]);
  });
});

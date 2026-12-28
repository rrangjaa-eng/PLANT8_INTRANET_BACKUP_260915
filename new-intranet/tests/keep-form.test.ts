/** 되돌아온 화면에서 적던 폼을 찾는 규칙과 칸 기준값을 새로 적는 때(lib/keepForm, 결정 2026-12-28 동시-12) */
import { describe, expect, it } from "vitest";
import { baseAfter, findForm, identOf, ordOf, type FormMark } from "@/lib/keepForm";

const F = (ident: string, ...names: string[]): FormMark => ({ ident, names });

describe("적던 폼 찾기", () => {
  it("앞 건이 처리돼 목록이 당겨져도 다른 건의 폼에 채우지 않는다", () => {
    const a = identOf("", [["num", "101"], ["back", "/inbox"]]), b = identOf("", [["num", "102"], ["back", "/inbox"]]);
    expect(a).not.toBe(b);
    const want = { ...F(b, "reason"), ord: 0 };
    expect(findForm(want, [F(a, "reason"), F(b, "reason")])).toBe(1);
    expect(findForm(want, [F(b, "reason")])).toBe(0);
    expect(findForm(want, [F(a, "reason")])).toBe(-1);
  });
  it("식별 칸이 아닌 숨은 칸(back·_ver 등)이 달라도 같은 폼", () => {
    expect(identOf("", [["num", "1"], ["_ver", "aa"]])).toBe(identOf("", [["num", "1"], ["_ver", "bb"]]));
    expect(identOf("due-1", [["num", "1"]])).toBe("#due-1");
  });
  it("표식이 같은 폼이 여럿이면 차례로 가리고, 칸이 더 생긴 폼은 하나뿐일 때만 같은 폼으로 본다", () => {
    const two = [F("x", "a"), F("x", "a")];
    expect(ordOf(two, 1)).toBe(1);
    expect(findForm({ ...F("x", "a"), ord: 1 }, two)).toBe(1);
    expect(findForm({ ...F("x", "a"), ord: 1 }, [two[0]])).toBe(-1);
    expect(findForm({ ...F("x", "pick", "reason"), ord: 0 }, [F("x", "pick")])).toBe(0);
    expect(findForm({ ...F("x", "pick"), ord: 0 }, [F("x", "other")])).toBe(-1);
  });
});

describe("기준값을 새로 적는 때", () => {
  const at = (query: string, path = "/p") => ({ path, query });
  it("안내만 주소에서 뗀 것은 같은 화면이라 그대로 둔다", () => {
    expect(baseAfter(at("a=1&error=x"), at("a=1"))).toBe("keep");
    expect(baseAfter(at("a=1"), at("a=1"))).toBe("keep");
  });
  it("저장이 끝나 돌아왔으면 새로 적고, 다른 화면·조건이면 옮겨 간 것", () => {
    expect(baseAfter(at("a=1"), at("a=1&msg=ok"))).toBe("saved");
    expect(baseAfter(at("a=1"), at("a=2"))).toBe("moved");
    expect(baseAfter(at("a=1"), at("a=1", "/q"))).toBe("moved");
    expect(baseAfter(null, at(""))).toBe("moved");
  });
});

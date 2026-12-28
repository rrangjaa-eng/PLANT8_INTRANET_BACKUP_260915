/** 되돌아온 화면에서 적던 폼을 찾는 규칙과 칸 기준값을 새로 적는 때(lib/keepForm, 결정 2026-12-28 동시-12) */
import { describe, expect, it } from "vitest";
import { baseAfter, contentOf, findForm, fromFields, identOf, isEdited, ordOf, type Field, type FormMark } from "@/lib/keepForm";
import { poOf } from "@/lib/po";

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

describe("덩어리로 묶기 전 화면이 적어 둔 칸", () => {
  const po = { names: ["po_gbn", "po_number"], make: (v: Record<string, string>) => poOf(v.po_gbn, v.po_number) };
  it("두 칸을 한 덩어리로 읽는다(번호가 있으면 「있음」)", () => {
    const f: Field[] = [["projectname", 0, "행사", null, ""], ["po_gbn", 0, "N", null, "N"], ["po_number", 0, " KA-1 ", null, ""]];
    expect(fromFields(po, f)).toEqual({ orig: { po_gbn: "N", po_number: "" }, mine: { po_gbn: "Y", po_number: "KA-1" }, open: false });
  });
  it("칸이 하나라도 없으면 읽지 않는다", () => {
    expect(fromFields(po, [["po_gbn", 0, "Y", null, "N"]])).toBeNull();
  });
});

describe("보관할 칸과 보낸 내용", () => {
  it("연 때와 다르거나 겹친 것을 정하지 않은 칸만 고친 칸이다", () => {
    expect(isEdited(["a", 0, "1", null, "1"])).toBe(false);
    expect(isEdited(["a", 0, "2", null, "1"])).toBe(true);
    expect(isEdited(["a", 0, "1", null, "1", true])).toBe(true);
    expect(isEdited(["a", 0, "on", true, true])).toBe(false);
    expect(isEdited(["a", 0, "on", false, true])).toBe(true);
    expect(isEdited(["a", 0, "1", null])).toBe(false);
  });
  it("화면이 붙이는 칸은 견주지 않는다", () => {
    expect(contentOf([["_once", "a"], ["$ACTION", "1"], ["name", "가"]])).toBe(contentOf([["_once", "b"], ["name", "가"], ["_ver", "z"]]));
    expect(contentOf([["name", "가"]])).not.toBe(contentOf([["name", "나"]]));
  });
});

/** 되돌아온 화면에서 적던 폼을 찾는 규칙과 칸 기준값을 새로 적는 때(lib/keepForm, 결정 2026-12-28 동시-12) */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { baseAfter, dueKeep, findForm, identOf, ordOf, type FormMark } from "@/lib/keepForm";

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
    // 지급예정일은 승인 단추가 있으면 승인 폼, 없으면 날짜만 저장하는 폼에 있다: data-keep 이 같으면 같은 폼
    expect(identOf("approve-7", [["num", "7"], ["action", "mgr"]], dueKeep(7))).toBe(identOf("", [["num", "7"]], dueKeep(7)));
    expect(identOf("", [], dueKeep(7))).not.toBe(identOf("", [], dueKeep(8)));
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

describe("다시 채우기 — 코드 검사", () => {
  const src = (p: string) => readFileSync(p, "utf8");
  it("보관한 모양의 판(fmt)이 지금과 다르면 되채우지 않는다: 새 버전이 배포된 뒤 옛 모양이 그대로 들어가지 않게", () => {
    expect(src("src/components/FormKeeper.tsx")).toMatch(/fmt !== FMT/);
  });
  it("보이지 않는 줄의 체크 상자는 그리지 않는다: 거른 뒤 숨은 줄까지 묶어 승인요청되지 않게", () => {
    expect(src("src/app/(app)/projects/[id]/lines/page.tsx")).toMatch(/<WhenShown>\s*<input[^>]*type="checkbox"/);
  });
  it("새 줄을 등록하는 동안 그 줄의 칸을 잠근다: 등록 중에 고친 것이 말없이 사라지지 않게", () => {
    expect(src("src/components/NewLineRows.tsx")).toMatch(/inert=\{busy/);
  });
  it("잠긴 칸(fieldset disabled 안까지)에는 채우지 않고, 채우지 못한 내용은 화면에 남긴다", () => {
    const k = src("src/components/FormKeeper.tsx");
    expect(k).toMatch(/matches\(":disabled"\)/);
    expect(k).not.toMatch(/\bel\.disabled\b/);
    expect(k).toMatch(/<LeftOver \/>/);
  });
  it("덩어리를 쥔 부품은 모두 채우지 못할 때 보일 글(tell)을 준다", () => {
    const users = readdirSync("src/components").filter((f) => /\.tsx$/.test(f) && /useKeptValue[<(]/.test(src(`src/components/${f}`)));
    expect(users.length).toBeGreaterThan(5);
    expect(users.filter((f) => !/\btell\b/.test(src(`src/components/${f}`)))).toEqual([]);
  });
  it("줄에 딸린 값은 무엇에 딸렸는지(of)를 준다: 금액은 실행가 합계, 계좌·담당자는 업체. 남길 글의 업체 이름은 지금 화면이 아니라 그 값의 것을 쓴다", () => {
    expect(src("src/components/TaxMoney.tsx")).toMatch(/key: "money", of: props\.of/);
    expect(src("src/app/(app)/payments/request/page.tsx")).toMatch(/<TaxMoney of=\{String\(sumExec\)\}/);
    for (const f of ["AccountFields", "PayeeFields"]) {
      expect(src(`src/components/${f}.tsx`), f).toMatch(/tell: \(v\) => `\$\{ownerTag\(v\)\}/);
    }
  });
  it("저장하지 않은 것을 완료 안내(msg)로 돌려보내지 않는다: 적던 페이먼트 내용을 저장된 줄 알고 버린다", () => {
    expect(src("src/app/(app)/payments/actions.ts")).not.toMatch(/withMsg\([^;]*LINES_CHANGED|instanceof LinesChanged/);
  });
  it("쥔 값을 고르는 칸은 목록에서 빠진 값도 선택지로 둔다(GoneOption): 첫 선택지가 말없이 저장되지 않게", () => {
    for (const f of ["CategoryPicker", "ReasonPick", "TaxMoney", "ProjectPairs"]) expect(src(`src/components/${f}.tsx`), f).toMatch(/<GoneOption /);
  });
});

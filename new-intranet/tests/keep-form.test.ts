/** 되돌아온 화면에서 적던 폼을 찾는 규칙과 칸 기준값을 새로 적는 때(lib/keepForm, 결정 2026-12-28 동시-12) */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clashNoteName, takeName } from "@/lib/mergeMine";
import { baseAfter, dueKeep, findForm, identOf, inTime, oldTexts, ordOf, type FormMark } from "@/lib/keepForm";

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
  it("같은 폼이 화면 폭에 따라 두 벌이면(넓은 화면 네 칸·좁은 화면 한 칸) 보이는 쪽에 채운다", () => {
    const V = (ident: string, shown: boolean, ...names: string[]): FormMark => ({ ident, names, shown });
    const narrow = [V("x", false, "a"), V("x", true, "a")], wide = [V("x", true, "a"), V("x", false, "a")];
    expect(findForm({ ...F("x", "a"), ord: ordOf(narrow, 1) }, narrow)).toBe(1);
    expect(findForm({ ...F("x", "a"), ord: ordOf(narrow, 1) }, wide)).toBe(0); // 그사이 창 폭이 바뀌었다
    // 「기타」를 골라 칸이 더 생긴 뒤 보냈다
    expect(findForm({ ...F("x", "a", "more"), ord: 0 }, narrow)).toBe(1);
    // 보이는 것이 없거나(닫힌 창) 칸이 꼭 맞는 폼이 숨은 쪽뿐이면 그대로 찾는다
    expect(findForm({ ...F("x", "a"), ord: 0 }, [V("x", false, "a")])).toBe(0);
    expect(findForm({ ...F("x", "a"), ord: 0 }, [V("x", true, "a", "b"), V("x", false, "a")])).toBe(1);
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

describe("그대로 채울 수 없는 옛 보관(5차 검토 12)", () => {
  it("적던 사람이 같으면 글을 그대로 알리고, 다르거나 모르면 내용은 보이지 않고 있었다는 것만 알린다", () => {
    expect(oldTexts({ fmt: 1, who: "7", texts: ["비고: 가", ""] }, "7")).toEqual(["비고: 가"]);
    for (const k of [{ who: "8", texts: ["비고: 가"] }, { texts: ["비고: 가"] }, { fields: [["memo", 0, "가", null]] }, null]) {
      const t = oldTexts(k, "7");
      expect(t).toHaveLength(1);
      expect(t[0]).not.toContain("비고: 가");
    }
    expect(oldTexts({ who: "7", texts: [] }, "7")).toEqual([]);
  });
});

describe("다른 화면에 두고 온 입력의 기한", () => {
  it("폼마다 떠난 때부터 두 시간이다: 다른 폼을 두고 와도 앞의 것이 늘어나지 않는다", () => {
    const min = 60_000, a = { left: 0 }, b = { left: 90 * min };
    expect(inTime([a, b], 100 * min)).toEqual([a, b]);
    expect(inTime([a, b], 130 * min)).toEqual([b]);
    expect(inTime([a, b], 211 * min)).toEqual([]);
    expect(readFileSync("src/components/FormKeeper.tsx", "utf8")).toMatch(/\{ \.\.\.rec, left: now \}/);
  });
});

describe("겹침 안내를 읽어 주는 이름(5차 검토 88)", () => {
  it("칸 이름과 화면에 보이는 단추 글자를 함께 담고, 만드는 곳이 하나다", () => {
    expect(takeName("비고")).toBe("비고 그 값으로");
    expect(clashNoteName("비고")).toContain("비고");
    for (const f of ["FormKeeper", "ClashNote"]) {
      const s = readFileSync(`src/components/${f}.tsx`, "utf8");
      expect(s, f).toMatch(/takeName\(label\)/);
      expect(s, f).toMatch(/clashNoteName\(label\)/);
    }
  });
});

describe("다시 채우기 — 코드 검사", () => {
  const src = (p: string) => readFileSync(p, "utf8");
  it("화면에서 빠진 칸은 FormKeeper 한 곳(held)이 채우거나 알린다: 저장으로 화면이 새로 서는 사이를 「빠졌다」고 하지 않는다(5차 검토 62)", () => {
    const k = src("src/components/FormKeeper.tsx");
    expect(k).toMatch(/if \(waiting \|\| !standing\(\)\) return;/);
    expect(readdirSync("src/components").filter((f) => f !== "keepGroup.ts" && src(`src/components/${f}`).includes("useVanished"))).toEqual([]);
  });
  it("답을 못 받은 저장을 「저장되지 않았다」고 단정하지 않는다(5차 검토 55)", () => {
    expect(src("src/app/error.tsx")).not.toMatch(/저장은 되지 않았/);
    expect(src("src/components/OopsBody.tsx")).not.toMatch(/저장은 되지 않았/);
    expect(src("src/components/OopsBody.tsx").match(/반영되지 않았습니다/g)).toHaveLength(1);
    expect(src("src/components/OopsBody.tsx")).toMatch(/\{notRun \? <p[^>]*>\{STALE_DO\} 방금 요청한 저장은 반영되지 않았습니다/); // 돌지 않은 것이 확실할 때만
  });
  it("비밀번호는 칸 이름만 적고 값은 보관하지 않는다. 비워진 칸에는 말을 붙인다(5차 검토 15)", () => {
    const k = src("src/components/FormKeeper.tsx");
    expect(k).toMatch(/SKIP = new Set\(\[[^\]]*"password"/);
    expect(k).toMatch(/pass\.push\(\[el\.name, labelOf\(el\)\]\)/);
    expect(k).toMatch(/notePass\(el\)/);
  });
  it("못 채운 내용은 글이 같아도 합치지 않는다(5차 검토 63), 칸 이름은 for 로 이은 이름표까지 본다(5차 검토 64)", () => {
    expect(src("src/components/leftOver.tsx")).not.toMatch(/new Set\(\[\.\.\.left/);
    expect(src("src/components/FormKeeper.tsx")).toMatch(/el\.labels/);
  });
  it("휴대폰 맨 위 띠의 이름은 한 줄이고 넘치면 「…」다: 길면 본문 위로 흘렀다(5차 검토 90)", () => {
    expect(src("src/app/globals.css")).toMatch(/line-height: var\(--top-h\); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;/);
  });
  it("저장하지 않은 폼 모음은 창에 하나다: 화면 조건이 바뀔 때 새로 만들면 되채운 폼이 빠졌다(5차 검토 16)", () => {
    expect(src("src/components/dirtyForms.ts")).toMatch(/^const dirty = new Set<HTMLFormElement>\(\);/m);
    expect(src("src/components/InputGuard.tsx")).not.toMatch(/new Set<HTMLFormElement>|DirtyForms/);
  });
  it("겹침 안내: 날짜 글자를 감추는 규칙이 안내에 끊기지 않고, 두 줄 격자에서 입력 칸 아래에 서고, 인쇄하지 않는다(5차 검토 86·87·89)", () => {
    const css = src("src/app/globals.css");
    expect(css).not.toMatch(/\.date-in[^{\n]*\+ \.date-show/);
    expect(css).toMatch(/\.form > \.clash-note \{ grid-column: 2; \}/);
    const hidden = /([^{}]*\.scroll-cue[^{}]*)\{ display: none !important; \}/.exec(css.slice(css.indexOf("@media print")))?.[1] ?? "";
    expect(hidden).toContain(".clash-note");
  });
  it("보관한 모양의 판(fmt)이 지금과 다르면 되채우지 않는다: 새 버전이 배포된 뒤 옛 모양이 그대로 들어가지 않게", () => {
    expect(src("src/components/FormKeeper.tsx")).toMatch(/fmt !== FMT/);
  });
  it("보이지 않는 줄의 체크 상자는 그리지 않는다: 거른 뒤 숨은 줄까지 묶어 승인요청되지 않게", () => {
    expect(src("src/app/(app)/projects/[id]/lines/page.tsx")).toMatch(/<WhenShown>\s*<input[^>]*type="checkbox"/);
  });
  it("새 줄을 등록하는 동안 그 줄의 칸을 잠근다: 등록 중에 고친 것이 말없이 사라지지 않게", () => {
    expect(src("src/components/NewLineRows.tsx")).toMatch(/inert=\{busy/);
  });
  it("줄 「수정」「등록」을 누른 때 로그인이 풀려 옮겨 가는 것을 저장 실패·끊김으로 다루지 않는다(5차 검토 3)", () => {
    for (const f of ["RowToasts.tsx", "useAsk.ts"]) expect(src(`src/components/${f}`), f).toMatch(/catch \(e\) \{\s*if \(movedAway\(e\)\) return;/);
    for (const f of ["LineCells", "NewLineRows", "LineOrder"]) expect(src(`src/components/${f}.tsx`), f).toMatch(/useRowAct\(\)/);
  });
  it("「일괄 저장」이 가 있는 동안 항목 추가 단추도 잠근다: 더한 줄이 되채우기에 밀려 사라지지 않게(5차 검토 7)", () => {
    expect(src("src/components/NewLineRows.tsx")).toMatch(/disabled=\{busy\} onClick=\{\(\) => window\.dispatchEvent\(new Event\(ADD\)\)\}/);
  });
  it("표의 줄 안내는 한 자리(RowToasts)에 쌓는다: 같은 자리에 겹쳐 가리지 않게(5차 검토 65)", () => {
    for (const f of ["LineCells", "NewLineRows"]) expect(src(`src/components/${f}.tsx`), f).not.toMatch(/row-toast/);
  });
  it("잠긴 칸(fieldset disabled 안까지)에는 채우지 않고, 채우지 못한 내용은 화면에 남긴다", () => {
    const k = src("src/components/FormKeeper.tsx");
    expect(k).toMatch(/matches\(":disabled"\)/);
    expect(k).not.toMatch(/\bel\.disabled\b/);
    expect(k).toMatch(/<LeftOver hide=\{pathname === "\/login"\} \/>/);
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
    for (const f of ["LineCells", "NewLineRows", "CategoryPicker", "ReasonPick", "TaxMoney", "ProjectPairs"]) expect(src(`src/components/${f}.tsx`), f).toMatch(/<GoneOption /);
  });
});

describe("확인 글자는 되채우지 않는다 (5차 검토 30)", () => {
  it("전환 예약 폼은 data-nokeep: 대상 자료가 바뀐 화면에 이전 자료를 보고 적은 「전환」을 다시 채우지 않는다", () => {
    const src = readFileSync("src/app/(app)/settings/sync/page.tsx", "utf8");
    const form = src.split("<ActionForm ").find((x) => x.includes('name="confirm"'));
    expect(form).toMatch(/^action=\{requestCutoverAction\} data-nokeep>/);
  });
});

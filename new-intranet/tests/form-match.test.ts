/**
 * 저장이 되돌아왔을 때 적던 값을 「그 건」의 폼에만 다시 채운다 (2026-12-28 검토).
 * 예전엔 칸 이름과 순번으로만 폼을 찾아, 그사이 앞줄이 처리되면 반려 사유·지급예정일이 다음 건의 폼에 들어갔다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionForm } from "@/components/ActionForm";
import { fieldKeys, FORM_KEYS, NOT_KEYS, withoutOf, ownKey } from "@/lib/formMatch";
import { findForm, identOf } from "@/lib/keepForm";
import { ROUND_FIELD } from "@/lib/round";

const src = (f: string) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8");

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
  it("승인요청 차례가 다르면 같은 건이라도 다른 폼이다: 앞 요청에 적던 반려 사유를 새 요청에 채우지 않는다. 같은 차례의 PC·휴대폰 두 벌은 서로 채운다", () => {
    for (const num of ["num", "pro_num"]) {
      const f = (round: string, shown = true, ...names: string[]) => ({ ident: identOf("", [[num, "12"], ["action", "ceoReset"], ["back", "/inbox"], [ROUND_FIELD, round]]), names: names.length ? names : ["reason_pick"], shown });
      const rec = { ...f("3", true, "reason", "reason_pick"), ord: 0 };
      expect(findForm(rec, [f("5")])).toBe(-1);
      expect(findForm(rec, [f("5"), f("3")])).toBe(1);
      expect(findForm(rec, [f("3", false), f("3")])).toBe(1);
      expect(findForm(rec, [f("3"), f("3", false)])).toBe(0);
    }
    // 화면의 폼에서 차례를 읽어 이름표에 넣는다(이름이 _ 로 시작해 다른 숨은 칸과 함께 읽히지 않는다)
    expect(src("components/FormKeeper.tsx")).toMatch(/namedItem\(ROUND_FIELD\);\s*if \(round instanceof HTMLInputElement\) hidden\.push\(\[ROUND_FIELD, round\.value\]\)/);
  });
  it("차례는 ActionForm 의 round 로만 보낸다", () => {
    expect(renderToStaticMarkup(createElement(ActionForm, { round: 3 }))).toContain('name="_round" value="3"');
    for (const [f, act, n] of [["PaymentButtons", "decidePayment", 3], ["ProjectApprove", "projectApprove", 2]] as const) {
      const s = src(`components/${f}.tsx`);
      expect(s, f).not.toMatch(/ROUND_FIELD|"_round"/);
      expect(s.match(new RegExp(`<ActionForm [^>]*round=\\{p\\.round\\} action=\\{${act}\\}`, "g")), f).toHaveLength(n);
      expect(s.match(new RegExp(`action=\\{${act}\\}`, "g")), f).toHaveLength(n);
    }
  });
  it("여러 건을 고르는 칸은 본 차례·날짜까지 이름이다: 바뀐 건은 다시 고르지 않고, 건은 있다는 것을 안다", () => {
    const k = (of: string, n = "12") => fieldKeys()("pick", "checkbox", n, of);
    expect(k("3/")).toBe(k("3/"));
    expect(k("3/")).not.toBe(k("5/"));
    expect(k("3/")).not.toBe(k("3/2026-12-24"));
    expect(withoutOf(k("3/"))).toBe(withoutOf(k("5/")));
    expect(withoutOf(k("3/"))).not.toBe(withoutOf(k("3/", "13")));
    expect(withoutOf("money#1")).toBe("money#1");
    const s = src("components/PayCells.tsx");
    expect(s).toMatch(/<input key=\{dueSeenOf\(p\)\} type="checkbox"[^>]*name="pick"[^>]*data-of=\{dueSeenOf\(p\)\}/); // key: 화면만 다시 읽혀도 고른 표시가 풀린다
    expect(src("components/FormKeeper.tsx")).toMatch(/keyOf\(el\.name, type, el\.value, el\.dataset\.of\)/);
  });
  it("새 등록 양식은 주소로 미리 고른 대상까지 같아야 다시 채운다: 다른 프로젝트의 영수증을 넣지 않는다", () => {
    const f = (pro: string) => ({ ident: identOf("", [["num", ""]], `card-new:${pro}`), names: ["used_date", "event_num"] });
    expect(findForm({ ...f("1"), ord: 0 }, [f("2")])).toBe(-1);
    expect(findForm({ ...f("1"), ord: 0 }, [f("1")])).toBe(0);
    expect(src("app/(app)/cards/CardForm.tsx")).toMatch(/data-keep=\{c \? undefined : `card-new:\$\{eventNum/);
    expect(src("app/(app)/partners/page.tsx")).toMatch(/data-keep=\{edit \? undefined : `partner-new:\$\{q\.new/);
    expect(src("app/(app)/reserve/new/page.tsx")).toMatch(/data-keep=\{`bill-new:\$\{moved/);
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

describe("내가 저장해 바뀐 것과 남이 바꾼 것(불편-2)", () => {
  const key = (of: string) => `pick=7\n${of}#0`;
  it("내가 바꾼 지급예정일이면 새 날짜의 칸을 찾고, 남이 바꾼 것·다른 건이면 이름표 그대로다", () => {
    const own = { box: "pick=7", from: "1/2027-01-05", to: "1/2027-01-09" };
    expect(ownKey(key("1/2027-01-05"), own)).toBe(key("1/2027-01-09"));
    for (const k of [key("1/2027-01-07"), "pick=77\n1/2027-01-05#0"]) expect(ownKey(k, own)).toBe(k);
  });
  it("서버는 이 저장으로 날짜가 실제로 바뀐 때만 표시를 붙인다: 날짜만 저장할 때와 승인하며 저장할 때 모두", () => {
    const s = src("app/(app)/payments/actions.ts"), one = s.slice(s.indexOf("export async function savePayDue("), s.indexOf("export async function savePayDues("));
    expect(s.match(/own=1/g)).toHaveLength(1);
    expect(one.search(/if \(saved\.kept\) redirect/)).toBeGreaterThan(0);
    expect(one.indexOf("OWN_CHANGED")).toBeGreaterThan(one.search(/if \(saved\.before === after\) redirect/));
    expect(s).toContain('if (after === due.iso && after !== (done.dueBefore ?? "")) own = OWN_CHANGED;');
  });
  it("팝업에서 저장하면 원래 창은 닫기를 기다리지 않고 새로 읽는다", () => {
    expect(src("components/Pop.tsx")).toContain("[window, OWN_DUE, reread]");
    expect(src("components/Pop.tsx")).toContain("if (!busy) window.dispatchEvent(new Event(OWN_SEEN))");
  });
});

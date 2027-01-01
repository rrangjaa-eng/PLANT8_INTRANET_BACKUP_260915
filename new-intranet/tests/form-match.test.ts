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
import { fieldKeys, FORM_KEYS, NOT_KEYS } from "@/lib/formMatch";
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
    for (const [f, act, n] of [["PaymentButtons", "decidePayment", 3], ["ProjectApprove", "projectApprove", 4]] as const) {
      const s = src(`components/${f}.tsx`);
      expect(s, f).not.toMatch(/ROUND_FIELD|"_round"/);
      expect(s.match(new RegExp(`<ActionForm [^>]*round=\\{p\\.round\\} action=\\{${act}\\}`, "g")), f).toHaveLength(n);
      expect(s.match(new RegExp(`action=\\{${act}\\}`, "g")), f).toHaveLength(n);
    }
  });
  it("새 등록 양식은 주소로 미리 고른 대상까지 같아야 다시 채운다: 다른 프로젝트의 영수증을 넣지 않는다", () => {
    const f = (pro: string) => ({ ident: identOf("", [["num", ""]], `card-new:${pro}`), names: ["used_date", "event_num"] });
    expect(findForm({ ...f("1"), ord: 0 }, [f("2")])).toBe(-1);
    expect(findForm({ ...f("1"), ord: 0 }, [f("1")])).toBe(0);
    expect(src("app/(app)/cards/CardForm.tsx")).toMatch(/data-keep=\{c \? undefined : `card-new:\$\{eventNum/);
    expect(src("app/(app)/partners/page.tsx")).toMatch(/data-keep=\{edit \? undefined : `partner-new:\$\{q\.new/);
    expect(src("app/(app)/reserve/new/page.tsx")).toMatch(/data-keep=\{`bill-new:\$\{moved/);
  });
  it("연차 화면의 입력 폼은 여백 상자(.panel)와 칸 배치(.form-grid)를 한 요소에 겹치지 않고, 직원마다 다른 이름표가 있고, 이름 없는 머리칸이 없다", () => {
    const at = path.join(__dirname, "../src/app/(app)/leave"), files = (fs.readdirSync(at, { recursive: true }) as string[]).filter((f) => /\.tsx$/.test(f));
    const text = files.map((f) => [f, fs.readFileSync(path.join(at, f), "utf8")] as const), hit = (re: RegExp) => text.filter(([, s]) => re.test(s)).map(([f]) => f);
    expect(hit(/className="[^"]*\bpanel form-grid/)).toEqual([]);
    expect(hit(/<th(\s[^>]*)?\/>|<th[^>]*><\/th>/)).toEqual([]);
    // 적는 칸이 있는데 어느 건의 폼인지 알 것(data-keep 이나 건 번호 칸)이 없는 폼. 본인의 새 신청(askLeave)은 창마다 하나뿐이다
    const bare = text.flatMap(([f, s]) => (s.match(/<ActionForm\b[\s\S]*?<\/ActionForm>/g) ?? []).filter((b) => !/data-keep|name="(id|neo_no|step)"|\{fields\}|askLeave/.test(b)).map((b) => `${f}: ${b.slice(0, 60)}`));
    expect(bare).toEqual([]);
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

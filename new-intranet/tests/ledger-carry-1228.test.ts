/**
 * 2026-12-28 검토: 회계 원장 대조표·이월·변경 기록·설정·금액 칸에서 찾은 것.
 * 서버 동작을 그대로 불러 본다. DB 가 필요한 것은 로컬 DB에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import { dbUp } from "./dbUp";
import { auditView, maskStoredViewNotes, VIEW_ACTION } from "@/lib/audit";
import { ACTIONS, fieldLabel, parseDetail } from "@/lib/auditLabels";
import { maskNumbersIn } from "@/lib/bankAccount";
import { withoutFlash } from "@/lib/flashParams";
import { carryBasis, carrySeen, ledgerStartYear } from "@/lib/carryRules";
import { exec, nowKst, one, pool, rows } from "@/lib/db";
import { invoiceItems } from "@/lib/invoices";
import { canonicalProjectDate } from "@/lib/legacyNormalize";
import { editAmount, readAmount, tidyAmount } from "@/lib/money";
import { newOnceToken } from "@/lib/onceToken";
import { RESTORE_LOST_MARK } from "@/lib/restoreHold";
import { carriedBy, carryStartYear, getCarry, listCarry } from "@/lib/repo/carry";
import { getLedger, LEDGER_NEW, ledgerSig, saveLedger } from "@/lib/repo/ledger";
import type { Member } from "@/lib/roles";
import { readSettingsNow, settingsVer } from "@/lib/settings";
import { SECTION_KEYS } from "@/lib/settingsRules";
import { addLedger, removeLedger, saveLedgerAll } from "@/app/(app)/ledger/actions";
import { carryDecide } from "@/app/(app)/projects/carryActions";
import { saveSettingsAction } from "@/app/(app)/settings/actions";

const P = "__lc1228";
const first: Member = { neo_no: 0, neo_id: "__lc_a", neo_name: "관리하나", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const second: Member = { ...first, neo_id: "__lc_b", neo_name: "관리둘" };
const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

let up = false;
let a = 0, b = 0;
const clean = async () => {
  for (const { pro_num } of await rows<{ pro_num: number }>("SELECT pro_num FROM fone_project WHERE LEFT(project_name, ?) = ?", [P.length, P]))
    for (const t of ["app_project_carry", "app_ledger", "QUOTATION_LINE", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro_num]);
  await exec("DELETE FROM app_audit_log WHERE actor_id IN (?, ?)", [first.neo_id, second.neo_id]);
};
const project = async (name: string) => {
  const id = Number((await exec("INSERT INTO fone_project (project_name, project_date, project_edate) VALUES (?, '2026.05.01', '2026-05-01')", [`${P} ${name}`])).insertId);
  await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_expect, quo_execute) VALUES (?, 1000, 500)", [id]);
  return id;
};
beforeAll(async () => { up = await dbUp(); });
beforeEach(async () => {
  if (!up) return;
  await clean();
  a = await project("가행사");
  b = await project("나행사");
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

async function call(me: Member, action: (fd: FormData) => Promise<unknown>, f: Record<string, string | number | string[]>) {
  who.me = me;
  const fd = new FormData();
  fd.set("_once", newOnceToken());
  for (const [k, v] of Object.entries(f)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, String(x));
  const e = await action(fd).then(() => null, (x: unknown) => x);
  if (!(e instanceof Moved)) throw e ?? new Error("화면 이동이 없다");
  const u = new URL(e.url, "http://x");
  return { undo: u.searchParams.get("undo"), msg: u.searchParams.get("msg") ?? "", error: u.searchParams.get("error") ?? "", find: u.searchParams.get("find") };
}

describe("금액 칸: 붙여넣은 숫자를 자르지 않는다", () => {
  it("앞의 0만 떼고 자릿수는 그대로 둔다", () => {
    expect(tidyAmount("0000000000123456")).toBe("123,456");
    expect(tidyAmount("-0000000000123456", true)).toBe("-123,456");
    expect(tidyAmount("0")).toBe("0");
    expect(tidyAmount("000")).toBe("0");
    expect(editAmount("", "0000000000123456", 16).value).toBe("123,456");
    // 너무 큰 금액은 줄이지 않고 그대로 보내 저장이 거절하게 한다
    expect(readAmount(tidyAmount("12345678901234567"))).toBeGreaterThan(999_999_999_999_999);
    expect(tidyAmount("12345678901234567")).toBe("12,345,678,901,234,567");
  });
});

describe("전환 정리: 읽을 수 없는 종료일을 지우지 않는다", () => {
  it("종료일이 달력에 없거나 해가 벗어나면 원문 그대로", () => {
    for (const v of ["2026.05.01-2026.02.30", "2026-5-1 ~ 9999-05-03"]) expect(canonicalProjectDate(v)).toBe(v);
    expect(canonicalProjectDate("2026-5-1 ~ 2026-5-3")).toBe("2026.05.01-2026.05.03");
    expect(canonicalProjectDate("2026-5-1")).toBe("2026.05.01");
  });
});

describe("변경 기록", () => {
  it("검색어 안의 계좌번호는 끝 4자리만, 짧은 숫자는 그대로", () => {
    expect(maskNumbersIn("검색어 「110-123-456789」 · 2페이지 · 20곳")).toBe("검색어 「***-***-**6789」 · 2페이지 · 20곳");
    expect(maskNumbersIn("검색어 「１１０ 123 456789」")).toBe("검색어 「*** *** **6789」");
    expect(maskNumbersIn("검색어 「2026 축제」 · 1페이지 · 3곳")).toBe("검색어 「2026 축제」 · 1페이지 · 3곳");
    const once = maskNumbersIn("하나 340-910058-15104");
    expect(maskNumbersIn(once)).toBe(once);
  });
  it("열람을 적을 때 가리고, 이미 적힌 것도 한 번에 가린다", async (ctx) => {
    if (!up) return ctx.skip();
    const notes = async () => (await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = ? ORDER BY id", [first.neo_id])).map((r) => parseDetail(r.detail).note);
    const view = { kind: "partner" as const, title: "업체 목록", note: "검색어 「110123456789」 · 1페이지 · 1곳" };
    expect(await auditView(first, view)).toBe(true);
    expect(await auditView(first, view)).toBe(false);
    await exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title, detail) VALUES (?,?,?,?,?,?)", [nowKst(), first.neo_id, "partner", VIEW_ACTION, "옛 열람", JSON.stringify({ note: "검색어 「999-888-7777」 · 1페이지" })]);
    expect(await maskStoredViewNotes(pool())).toBeGreaterThanOrEqual(1);
    expect(await notes()).toEqual(["검색어 「********6789」 · 1페이지 · 1곳", "검색어 「***-***-7777」 · 1페이지"]);
    expect(await maskStoredViewNotes(pool())).toBe(0);
  });
  it("남기는 작업·칸에 화면 이름이 있다", () => {
    expect(ACTIONS).toContain("내 행사 아님");
    expect(fieldLabel("line", "card_num")).toBe("법인카드 사용 번호");
    expect(fieldLabel("card", "used_reason")).toBe("업체");
    expect(fieldLabel("card", "used_remark")).toBe("사용 내용");
    for (const [kind, key] of [["cardMaster", "stopped"], ["category", "stopped"], ["line", "company_text"], ["line", "remark_text"], ["project", "kept_year"]]) expect(fieldLabel(kind, key)).not.toBe(key);
  });
});

describe("설정: 적은 것을 말없이 자르지 않는다", () => {
  it("길면 알리고, 앞에 0이 붙은 수는 전체를 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await rows("SELECT * FROM app_setting ORDER BY 1");
    const ver = async (sec: "teams" | "login") => settingsVer(await readSettingsNow(), SECTION_KEYS[sec]);
    const long = await call(first, saveSettingsAction, { section: "teams", _ver: await ver("teams"), teams: `가팀${"\n".repeat(6000)}나팀` });
    expect(long.error).toContain("줄여서 다시 저장");
    // 앞 10자만 읽으면 0000000006 = 6 으로 통과했다
    expect((await call(first, saveSettingsAction, { section: "login", _ver: await ver("login"), passMin: "0000000006000" })).error).toContain("너무 큽니다");
    expect(await rows("SELECT * FROM app_setting ORDER BY 1")).toEqual(before);
  });
  it("사유 목록은 일마다 따로 저장되고, 화면에 없던 목록은 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await rows("SELECT * FROM app_setting ORDER BY 1");
    const ver = async () => settingsVer(await readSettingsNow(), SECTION_KEYS.payment);
    try {
      const st = await readSettingsNow();
      const base = { section: "payment", taxRules: JSON.stringify(st.taxRules), payDateReasons: st.payDateReasons.join("\n"), rejectReasons: st.rejectReasons.join("\n") };
      expect((await call(first, saveSettingsAction, { ...base, _ver: await ver(), projectRejectReasons: "가짜 사유1\n가짜 사유2", poReasons: "가짜 사유3" })).error).toBeFalsy();
      expect(await readSettingsNow()).toMatchObject({ projectRejectReasons: ["가짜 사유1", "가짜 사유2"], poReasons: ["가짜 사유3"], rejectReasons: st.rejectReasons });
      await call(first, saveSettingsAction, { ...base, _ver: await ver(), rejectReasons: "가짜 사유4" });
      expect(await readSettingsNow()).toMatchObject({ projectRejectReasons: ["가짜 사유1", "가짜 사유2"], poReasons: ["가짜 사유3"], rejectReasons: ["가짜 사유4"] });
    } finally {
      await exec("DELETE FROM app_setting WHERE k IN ('taxRules','payDateReasons','rejectReasons','projectRejectReasons','poReasons')");
      for (const r of before as Record<string, unknown>[]) await exec(`REPLACE INTO app_setting (${Object.keys(r).map((k) => `\`${k}\``).join(",")}) VALUES (${Object.keys(r).map(() => "?").join(",")})`, Object.values(r) as never);
    }
    expect(await rows("SELECT * FROM app_setting ORDER BY 1")).toEqual(before);
  });
  it("묶음을 읽는 코드에 자르는 str(fd, 칸, 길이)가 없다", () => {
    const s = read("src/app/(app)/settings/actions.ts");
    expect(s.slice(s.indexOf("async function readSection"), s.indexOf("const WHEN"))).not.toMatch(/str\(fd, \w+|str\(fd, "\w+", \d/);
  });
});

describe("회계 원장 대조표 (로컬 DB)", () => {
  const v = (sales: number) => ({ sales, cost: null, memo: "" });
  const form = (n: number, sales: string, was: string) => ({ [`sales_${n}`]: sales, [`cost_${n}`]: "", [`memo_${n}`]: "", [`was_${n}`]: was });

  it("겹친 줄을 행사명으로 모두 알리고, 없어진 줄은 따로 알리며, 아무것도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await project("다행사");
    for (const n of [a, b, c]) await saveLedger(2026, n, v(100), first);
    const was = ledgerSig(v(100));
    await saveLedger(2026, a, v(1), second);
    await saveLedger(2026, b, v(2), second);
    const send = { year: 2026, pro: [a, b, c].map(String), ...form(a, "200", was), ...form(b, "200", was), ...form(c, "200", was) };
    const both = await call(first, saveLedgerAll, send);
    expect(both.error).toContain("가행사");
    expect(both.error).toContain("나행사");
    expect(both.error).toContain("다시 채웠습니다");
    expect(both.error).not.toContain("새로 불러와 다시 입력해");
    expect(Number((await getLedger(2026, c))?.sales)).toBe(100);
    await saveLedger(2026, b, v(100), second);
    await saveLedger(2026, a, v(100), second);
    // 다른 해 프로젝트는 금액을 삭제하면 줄이 없어지므로 되채울 칸이 없다
    await exec("UPDATE fone_project SET project_edate = '2025-05-01' WHERE pro_num = ?", [b]);
    await exec("DELETE FROM app_ledger WHERE pro_num = ?", [b]);
    const gone = await call(first, saveLedgerAll, send);
    expect(gone.error).toContain("나행사");
    expect(gone.error).toContain("저장되지 않습니다");
    expect(gone.error).not.toContain("가행사");
    expect(Number((await getLedger(2026, a))?.sales)).toBe(100);
    // 그 해 프로젝트는 금액을 삭제해도 빈 줄로 남으므로 입력한 것을 되채우고 다시 확인하게 한다
    await exec("UPDATE fone_project SET project_edate = '2026-05-01' WHERE pro_num = ?", [b]);
    const blank = await call(first, saveLedgerAll, send);
    expect(blank.error).toContain("나행사");
    expect(blank.error).not.toContain("저장되지 않습니다");
    expect(await getLedger(2026, b)).toBeUndefined();
  });

  it("그 해 프로젝트의 빈 줄을 한 번에 저장하고, 그대로 둔 빈 줄은 건너뛴다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await project("다행사");
    const blank = (n: number) => form(n, "", LEDGER_NEW);
    const send = { year: 2026, pro: [a, b, c].map(String), ...form(a, "100", LEDGER_NEW), ...blank(b), ...form(c, "", LEDGER_NEW), [`cost_${c}`]: "70" };
    expect((await call(first, saveLedgerAll, send)).msg).toBe("저장했습니다. (바뀐 프로젝트 2건)");
    expect(await getLedger(2026, a)).toMatchObject({ sales: 100, cost: null });
    expect(await getLedger(2026, b)).toBeUndefined();
    expect(await getLedger(2026, c)).toMatchObject({ sales: null, cost: 70 });
    // 빈 줄뿐이면 바뀐 것이 없다
    expect((await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...blank(b) })).msg).toBe("바뀐 내용이 없습니다.");
    // 메모만 있거나 지문이 빠졌거나, 입력했던 줄을 비운 것은 행사명으로 알리고 멈춘다
    const memo = await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...blank(b), [`memo_${b}`]: "메모" });
    expect(memo.error).toContain("나행사");
    expect(memo.error).toContain("매출이나 비용을 입력해 주세요");
    expect((await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...form(b, "5", "") })).error).toContain("화면 정보가 누락");
    expect((await call(first, saveLedgerAll, { year: 2026, pro: [String(a)], ...form(a, "", ledgerSig(v(100))) })).error).toContain("매출이나 비용을 입력해 주세요");
    expect((await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...form(b, "글자", LEDGER_NEW) })).error).toContain("나행사」 회계 원장 매출");
    expect(await getLedger(2026, b)).toBeUndefined();
    // 그사이 다른 사람이 먼저 입력한 줄은 덮지 않는다
    await saveLedger(2026, b, v(7), second);
    const late = await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...form(b, "9", LEDGER_NEW) });
    expect(late.error).toContain("나행사");
    expect(Number((await getLedger(2026, b))?.sales)).toBe(7);
    // 저장은 됐는데 응답만 끊겨 같은 값을 다시 보낸 것은 막지 않는다
    expect((await call(first, saveLedgerAll, { year: 2026, pro: [String(b)], ...form(b, "7", LEDGER_NEW) })).error ?? "").toBe("");
  });

  it("금액을 삭제하면 그 해 프로젝트는 금액만, 다른 해 프로젝트는 대조표에서 빠졌다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await saveLedger(2026, a, v(100), first);
    await saveLedger(2027, a, v(100), first);
    const was = ledgerSig(v(100));
    expect((await call(first, removeLedger, { year: 2026, pro_num: a, was })).msg).toBe("회계 원장 금액을 삭제했습니다. 프로젝트 기록은 그대로입니다.");
    expect((await call(first, removeLedger, { year: 2027, pro_num: a, was })).msg).toBe("대조표에서 제외했습니다. 프로젝트 기록은 그대로입니다.");
    expect([await getLedger(2026, a), await getLedger(2027, a)]).toEqual([undefined, undefined]);
  });

  it("「미입력만」 보기: 그 해 프로젝트 가운데 매출이나 비용이 빈 줄", () => {
    const s = read("src/app/(app)/ledger/page.tsx");
    expect(s).toContain("const todo = (l: Line) => l.c.own && (l.r.sales === null || l.r.cost === null);");
    expect(s).toMatch(/type="checkbox" name="blank" value="1" defaultChecked=\{!!blank\}/);
    expect(s).toContain("const view = { year, search, blank, ...sortParams(sort) };");
    expect(s).not.toContain("입력한 프로젝트만 표시됩니다");
  });

  it("추가한 뒤 찾기를 연 채 돌아오고, 늦은 추가·제외는 제 사정에 맞게 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const add = { year: 2026, pro_num: a, sales: "100", cost: "", memo: "", back: `/ledger?year=2026&find=${encodeURIComponent(P)}` };
    const ok = await call(first, addLedger, add);
    expect(ok.msg).toContain("추가했습니다");
    expect(ok.find).toBe(P);
    const late = await call(second, addLedger, { ...add, sales: "300" });
    expect(late.error).toContain("이미 대조표에 추가된 프로젝트입니다");
    const was = ledgerSig(v(100));
    await saveLedger(2026, a, v(5), second);
    const del = await call(first, removeLedger, { year: 2026, pro_num: a, was });
    expect(del.error).toContain("삭제하지 않았습니다");
    expect(await getLedger(2026, a)).toBeDefined();
  });
  it("찾기·검색 양식이 서로의 조건을 지킨다", () => {
    const s = read("src/app/(app)/ledger/page.tsx");
    expect(s).toMatch(/const back = "\/ledger" \+ qs\(\{ \.\.\.view, find \}\)/);
    expect(s).toMatch(/name="find" value=\{find\}/);
    expect(s).toMatch(/name="search" value=\{search\}/);
  });
});

describe("이월 (로컬 DB)", () => {
  const rowOf = async (year: number, n = a) => (await listCarry(year)).find((r) => r.pro_num === n);
  const basisOf = async (year: number) => {
    const r = (await rowOf(year))!;
    return carryBasis(Number(r.expect_total), invoiceItems(r), year, 2026, []);
  };
  const press = async (me: Member, act: string, from: number, basis?: string) =>
    call(me, carryDecide, { pro_num: a, carry_act: act, from_year: from, back: "/projects/carry", _carry_seen: carrySeen(await getCarry(a)), ...(basis === undefined ? {} : { _basis: basis }) });
  const lastLog = async () => parseDetail((await one<{ detail: string }>("SELECT detail FROM app_audit_log WHERE pro_num = ? ORDER BY id DESC LIMIT 1", [a]))!.detail);

  it("후보 화면을 연 뒤 계산서가 발행되면 옛 화면의 이월 확정·이월 안 함을 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const seen = await basisOf(2026);
    await exec(`UPDATE fone_project SET invoice_money = '["1,000"]', invoice_date = '["2026.06.01"]', invoice_price = 1000 WHERE pro_num = ?`, [a]);
    for (const act of ["carry", "keep"]) expect((await press(first, act, 2026, seen)).error).toContain("견적금액이나 계산서가 바뀌었습니다");
    expect((await press(first, "carry", 2026, "")).error).not.toBe("");
    expect(await getCarry(a)).toBeUndefined();
    expect((await press(first, "carry", 2026, await basisOf(2026))).msg).toContain("2027년으로 이월했습니다");
  });

  it("이월 확정·이월 안 함은 묻지 않고 처리하고, 안내 줄에 되돌리기를 낼 프로젝트를 주소에 싣는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const [act, back, from] of [["carry", "undo", 2027], ["keep", "unkeep", 2026]] as const) {
      expect((await press(first, act, 2026)).undo).toBe(String(a));
      // 이미 정한 것을 다시 누른 답에는 없다: 방금 한 일이 아니다
      expect((await press(first, act, 2026)).undo).toBeNull();
      expect((await press(first, back, from)).undo).toBeNull();
    }
    // 프로젝트 수정 화면에서 이월한 것에는 싣지 않는다(그 화면에 되돌리기 단추가 있다)
    const r = await call(first, carryDecide, { pro_num: a, carry_act: "carry", from_year: 2026, back: `/projects/${a}/edit`, _carry_seen: carrySeen(await getCarry(a)) });
    expect([r.undo, r.msg.includes("이월했습니다")]).toEqual([null, true]);
    // 되돌리기는 저장 결과 안내의 일부라 안내와 함께 주소에서 떼어진다
    expect(withoutFlash(`year=2026&msg=x&undo=${a}`)).toBe("year=2026");
    const page = read("src/app/(app)/projects/carry/page.tsx");
    expect(page).not.toContain("ConfirmButton");
    expect(page).toMatch(/<Flash stick q=\{q\} act=\{/);
    expect(page).toContain("<SteadyBody ");
  });

  it("네 가지 결정 모두 앞뒤 값이 남고, 이월을 되돌리며 함께 지워진 「이월 안 함」도 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await press(first, "keep", 2026);
    expect((await lastLog()).changes).toEqual({ kept_year: ["", "2026"] });
    await press(first, "unkeep", 2026);
    expect((await lastLog()).changes).toEqual({ kept_year: ["2026", ""] });
    await press(first, "carry", 2026);
    expect((await lastLog()).changes).toEqual({ carry_year: ["", "2027"] });
    await exec("UPDATE app_project_carry SET kept_year = 2026 WHERE pro_num = ?", [a]);
    await press(first, "undo", 2027);
    expect((await lastLog()).changes).toEqual({ carry_year: ["2027", ""], kept_year: ["2026", ""] });
  });

  it("다음 해에 다른 사람이 정해도 앞 해의 확정자는 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    await press(first, "carry", 2026);
    await press(second, "keep", 2027);
    expect((await carriedBy([a], 2026)).get(a)?.by_name).toBe("관리하나");
    await press(second, "unkeep", 2027);
    await press(second, "carry", 2027);
    await press(second, "undo", 2028);
    expect((await carriedBy([a], 2026)).get(a)?.by_name).toBe("관리하나");
    expect((await carriedBy([a], 2027)).get(a)?.by_name).toBe("관리둘");
    expect(await carriedBy([], 2026)).toEqual(new Map());
    // DB 되살리기로 사라진 확정은 지금 자료에 없다(점검 24)
    await exec("UPDATE app_audit_log SET title = CONCAT(?, title) WHERE kind = 'project' AND pro_num = ?", [RESTORE_LOST_MARK, a]);
    expect((await carriedBy([a], 2026)).size).toBe(0);
  });

  it("목록은 그 해에 속한 것과 그 해를 지나 이월된 것만, 견적 합계와 함께 낸다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(Number((await rowOf(2026))?.expect_total)).toBe(1000);
    expect(await rowOf(2027)).toBeUndefined();
    await press(first, "carry", 2026);
    expect((await rowOf(2026))?.to_year).toBe(2027);
    expect(Number((await rowOf(2027))?.expect_total)).toBe(1000);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num IN (?, ?)", [a, b]);
    expect(await rowOf(2026)).toBeDefined();
    expect(await rowOf(2027)).toBeUndefined();
    expect(await rowOf(2026, b)).toBeUndefined();
    expect(read("src/lib/repo/carry.ts")).not.toMatch(/FROM QUOTATION_LINE GROUP BY/);
  });

  it("마지막 해에서는 이월할 수 없다고 바르게 알리고, 화면도 단추를 내지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET project_edate = '2100-05-01', project_date = '2100.05.01' WHERE pro_num = ?", [a]);
    expect((await press(first, "carry", 2100)).error).toContain("2100년 뒤로는 이월할 수 없습니다");
    expect(read("src/app/(app)/projects/carry/page.tsx")).toMatch(/canCarry && act\(x, "carry"/);
  });
});

describe("연초에 처음 여는 해", () => {
  it("대조표는 1~3월에 지난해로 연다", () => {
    expect(["2027-01-01", "2027-03-31", "2027-04-01", "2027-12-31"].map(ledgerStartYear)).toEqual([2026, 2026, 2027, 2027]);
    const s = read("src/app/(app)/ledger/page.tsx");
    expect(s).toContain("const start = ledgerStartYear();");
    expect(s).toContain("years.includes(q.year) ? Number(q.year) : start");
  });

  it("이월 후보는 아직 정하지 않은 후보가 남은 가장 최근의 지난해, 다 정했으면 올해", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET project_edate = '2090-05-01', project_date = '2090.05.01' WHERE pro_num = ?", [a]);
    await exec("UPDATE fone_project SET project_edate = '2092-05-01', project_date = '2092.05.01' WHERE pro_num = ?", [b]);
    // 올해(2092) 후보는 아직 이르므로 세지 않는다
    expect(await carryStartYear(2092)).toBe(2090);
    await call(first, carryDecide, { pro_num: a, carry_act: "carry", from_year: 2090, back: "/projects/carry", _carry_seen: carrySeen(await getCarry(a)) });
    // 넘어간 해에도 미발행이 남아 있으면 그 해의 후보다
    expect(await carryStartYear(2092)).toBe(2091);
    await call(first, carryDecide, { pro_num: a, carry_act: "keep", from_year: 2091, back: "/projects/carry", _carry_seen: carrySeen(await getCarry(a)) });
    expect([2090, 2091]).not.toContain(await carryStartYear(2092));
    // 남은 것이 없으면 올해 (이월을 쓰기 시작한 해보다 앞은 보지 않는다)
    expect(await carryStartYear(2026)).toBe(2026);
    expect(await carryStartYear(2020)).toBe(2026);
    expect(read("src/app/(app)/projects/carry/page.tsx")).toContain("await carryStartYear(thisYear)");
  });
});

describe("휴대폰 화면", () => {
  it("관리 칸·대조표 메모 줄의 삭제도 누르기 쉬운 크기이고, 긴 행사명이 폭을 넓히지 않는다", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/\.m-cards :is\(td\.m-acts, \.memo-row\) \.del \{ min-height: var\(--touch\)/);
    expect(css).toMatch(/\.m-cards :is\(td\.m-del, td\.m-acts, \.memo-row\) \.del \.sr \{ position: static/);
    expect(css).toMatch(/\.stat \{ overflow-wrap: anywhere/);
  });
});

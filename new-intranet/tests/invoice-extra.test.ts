import { readFileSync } from "node:fs";
/**
 * 계산서 항목의 발행처·메모(sql/107)와 「전환이 끝나면 금액만」(사용자 결정 2026-12-30).
 * 붙이는 규칙은 lib/invoices.attachExtra 한 곳: 예전 인트라넷에서 항목이 바뀌어 들어와도 남의 발행처가 붙지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { applySchema } from "@/lib/schema";
import { exec, one, pool } from "@/lib/db";
import { diffRows, valuesOf } from "@/lib/audit";
import { extraChange, extraText, invoiceExtra, invoiceItems, invoiceTotalOf, readInvoices } from "@/lib/invoices";
import { invoiceView } from "@/lib/invoiceView";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";

const who = vi.hoisted(() => ({ me: null as unknown, done: false }));
vi.mock("@/lib/session", async (o) => ({ ...(await o<object>()), requireUser: async () => who.me, getUser: async () => who.me }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/cutover", async (o) => ({ ...(await o<object>()), cutoverDone: async () => who.done }));

const src = (l: [string, string][], extra: string | null = null) => ({ invoice_money: JSON.stringify(l.map((x) => x[0])), invoice_date: JSON.stringify(l.map((x) => x[1])), invoice_price: 0, invoice_extra: extra });
const saved = invoiceExtra([
  { money: "1,000", date: "2026.01.01", issuer: "가", memo: "선금" },
  { money: "2,000", date: "2026.02.01" },
  { money: "3,000", date: "2026.03.01", issuer: "다" },
]);
const issuers = (l: [string, string][]) => invoiceItems(src(l, saved)).map((i) => i.issuer ?? "");

describe("발행처·메모 붙이기", () => {
  const A: [string, string] = ["1,000", "2026.01.01"], B: [string, string] = ["2,000", "2026.02.01"], C: [string, string] = ["3,000", "2026.03.01"];
  it("그대로면 제자리에, 쉼표·날짜 표기만 달라도 붙는다", () => {
    expect(invoiceItems(src([A, B, C], saved))).toEqual([{ money: "1,000", date: "2026.01.01", issuer: "가", memo: "선금" }, { money: "2,000", date: "2026.02.01" }, { money: "3,000", date: "2026.03.01", issuer: "다" }]);
    expect(issuers([["1000", "2026-1-1"], B, C])).toEqual(["가", "", "다"]);
  });
  it("예전 인트라넷에서 앞 항목을 지우거나 끼워 넣어도 제 항목을 따라간다", () => {
    expect(issuers([B, C])).toEqual(["", "다"]);
    expect(issuers([C])).toEqual(["다"]);
    expect(issuers([["9", "2026.09.09"], A, B, C])).toEqual(["", "가", "", "다"]);
  });
  it("금액이나 발행일 한쪽만 바뀌면 남고, 둘 다 바뀌면 다른 계산서로 본다", () => {
    expect(issuers([["1,500", A[1]], B, C])).toEqual(["가", "", "다"]);
    expect(issuers([[A[0], "2026.01.09"], B, C])).toEqual(["가", "", "다"]);
    expect(issuers([["7", "2026.07.07"], B, C])).toEqual(["", "", "다"]);
  });
  it("앞 항목이 지워지고 뒤 항목이 바뀌면 지운 항목의 발행처가 붙지 않는다", () => {
    const x = invoiceExtra([{ money: "5,000", date: "2026.12.01", issuer: "가" }, { money: "3,000", date: "2026.12.01", issuer: "나" }]);
    expect(invoiceItems(src([["3,500", "2026.12.01"]], x))).toEqual([{ money: "3,500", date: "2026.12.01" }]);
    expect(invoiceItems(src([["3,500", "2026.12.01"], ["9,000", "2026.12.01"]], x)).every((i) => !i.issuer)).toBe(true);
  });
  it("변경 기록에는 발행처·메모가 바뀐 항목만 남는다", () => {
    const a = { money: "1,000", date: "2026.01.01", issuer: "가", memo: "선금" }, b = { money: "2,000", date: "2026.01.01", issuer: "나", memo: "" };
    const ch = (x: Item[], y: Item[]) => extraChange(invoiceExtra(x), invoiceExtra(y));
    type Item = { money: string; date: string; issuer?: string; memo?: string };
    expect(ch([a], [a, { money: "3", date: "" }])).toEqual(["", ""]);
    expect(ch([a, b], [{ ...a, date: "2026.01.02" }, { ...b, money: "7" }])).toEqual(["", ""]);
    expect(ch([a, b], [a, { ...b, memo: "잔금" }])).toEqual(["2,000 (2026.01.01): 발행처 나", "2,000 (2026.01.01): 발행처 나, 메모 잔금"]);
    expect(ch([a, b], [b])).toEqual(["1,000 (2026.01.01): 발행처 가, 메모 선금", ""]);
    // 금액·발행일이 같은 항목이 둘일 때 하나의 발행일만 바꿔도 발행처는 그대로다
    expect(ch([a, { ...a, issuer: "", memo: "" }], [{ ...a, date: "2026.02.01" }, { ...a, issuer: "", memo: "" }])).toEqual(["", ""]);
    // 두 항목의 발행처를 서로 바꾼 것도 바뀐 것이다
    expect(ch([a, b], [{ ...a, issuer: "나", memo: "" }, { ...b, issuer: "가", memo: "선금" }])[0]).toContain("발행처 가");
  });
  it("계산서 칸의 자리는 폭마다 배치도 하나로 정하고, 배치도마다 네 칸이 모두 있다", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    const rules = [...css.matchAll(/([^{}\n]*\.invoice-row[^{}]*)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const plans = rules.filter((r) => r.body.includes("grid-template:"));
    expect(plans).toHaveLength(5);
    for (const p of plans) {
      const names = [...p.body.matchAll(/"([^"]+)"/g)].flatMap((m) => m[1].split(" "));
      expect(names).toEqual(expect.arrayContaining(["money", "date", "issuer", "memo", ...(p.sel.includes(".adv") ? ["adv"] : [])]));
    }
    // 폭별 예외로 자리를 옮기는 규칙이 다시 생기지 않게: 자리를 정하는 규칙은 칸 이름 다섯과 안내 한 줄뿐이다
    expect(rules.filter((r) => /grid-(area|row|column):/.test(r.body)).map((r) => r.body.match(/grid-(?:area|row|column): ([^;]+)/)![1])).toEqual(["money", "date", "issuer", "memo", "adv", "1 / -1"]);
  });
  it("항목이 많아도 변경 기록이 잘리지 않는다", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ money: `${i + 1},000`, date: "2026.01.01", issuer: "가".repeat(60), memo: "" }));
    const [x, y] = extraChange(invoiceExtra(many), null);
    expect(diffRows({ invoice_extra: x }, { invoice_extra: y }).invoice_extra).toEqual([x, ""]);
    expect(valuesOf({ invoice_extra: x }).invoice_extra).toBe(x);
  });
  it("같은 금액·발행일이 둘이면 하나에만 붙는다", () => {
    const x = invoiceExtra([{ money: "1", date: "2026.01.01", issuer: "가" }]);
    expect(invoiceItems(src([["1", "2026.01.01"], ["1", "2026.01.01"]], x)).map((i) => i.issuer ?? "")).toEqual(["가", ""]);
  });
  it("적은 것이 없으면 저장하지 않고, 읽을 수 없는 값은 계산서를 막지 않는다. 합계는 달라지지 않는다", () => {
    expect(invoiceExtra([{ money: "1", date: "", issuer: " ", memo: "" }])).toBeNull();
    for (const bad of ["{", "3", "[null,1]", '[{"money":1}]']) expect(readInvoices(src([A], bad)).items).toEqual([{ money: "1,000", date: "2026.01.01" }]);
    expect(invoiceTotalOf(src([A, B, C], saved))).toBe(6000);
  });
  it("보기 표와 변경 기록의 글", () => {
    expect(invoiceView({ money: "1(카결)", date: "", issuer: "가", memo: "나" })).toMatchObject({ amount: "1", memo: "(카결)", issuer: "가", note: "나" });
    expect(extraText(saved!)).toBe("1,000 (2026.01.01): 발행처 가, 메모 선금 / 3,000 (2026.03.01): 발행처 다");
    expect(extraText('[{"money":"1,0…')).toBe('[{"money":"1,0…');
  });
});

describe("저장", () => {
  let up = false, pro = 0;
  const NAME = "[26998] __t_invoice_extra 리저브";
  const boss = { neo_id: "zqx", neo_name: "시험", neo_auth: 1, neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_no: 0, neo_mail: null } as unknown as Member;
  beforeAll(async () => {
    if (!(up = await dbUp())) return;
    await applySchema(pool());
    who.me = boss;
    await exec("INSERT INTO fone_client (partner_id, partner_name) VALUES ('__ix', '__ix')");
    pro = (await exec("INSERT INTO fone_project (project_name, writeid, client, client_kor, team, subteam, project_date, project_edate) VALUES (?, 'zqx', '__ix', '__ix', '경영관리', '관리팀', '2026.12.20', '2026-12-20')", [NAME])).insertId;
  });
  afterAll(async () => {
    if (!up) return;
    await exec("DELETE FROM app_invoice_extra WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM fone_client WHERE partner_id = '__ix'");
  });
  type Row = [money: string, date: string, issuer?: string, memo?: string];
  const ver = async () => {
    const { getProject, PROJECT_VER } = await import("@/lib/repo/projects");
    return verOf((await getProject(pro))!, PROJECT_VER);
  };
  const send = async (list: Row[], o: { ver?: string; old?: boolean } = {}) => {
    const { saveProject } = await import("@/app/(app)/projects/actions");
    const { getProject } = await import("@/lib/repo/projects");
    const fd = new FormData();
    const v = { pro_num: String(pro), _ver: o.ver ?? (await ver()), client: "__ix", subteam: "관리팀", projectname: "__t_invoice_extra 리저브", start_date: "2026-12-20", end_date: "", quotation: "0", po_gbn: "N", common_project: "team" };
    for (const [k, x] of Object.entries(v)) fd.set(k, x);
    for (const [m, d, issuer = "", memo = ""] of list) {
      fd.append("invoice_money", m); fd.append("invoice_date", d); fd.append("invoice_raw", "");
      if (!o.old) (fd.append("invoice_issuer", issuer), fd.append("invoice_memo", memo));
    }
    let error = "";
    try {
      error = ((await saveProject(fd)) as { error?: string } | undefined)?.error ?? "";
    } catch (e) {
      const to = String((e as { digest?: string }).digest ?? "");
      if (!to.startsWith("NEXT_REDIRECT")) throw e;
      error = new URLSearchParams(to.split(";")[2].split("?")[1] ?? "").get("error") ?? "";
    }
    return { error, items: invoiceItems((await getProject(pro))!) };
  };

  it("발행처·메모를 저장하고, 변경 기록에 남고, 리저브의 기존 수기 입력분에도 보인다. 비우면 행이 없어진다", async (ctx) => {
    if (!up) return ctx.skip();
    who.done = false;
    const r = await send([["1000(카결 5)", "2026-12-01", "가나 주식회사", "선금"], ["2000", "2026-12-02"]]);
    expect(r).toEqual({ error: "", items: [{ money: "1,000(카결 5)", date: "2026.12.01", issuer: "가나 주식회사", memo: "선금" }, { money: "2,000", date: "2026.12.02" }] });
    const log = await one<{ changes: unknown }>("SELECT * FROM app_audit_log WHERE pro_num = ? ORDER BY id DESC LIMIT 1", [pro]);
    expect(JSON.stringify(log)).toContain("invoice_extra");
    const { manualReserveLines } = await import("@/lib/repo/reserve");
    const line = (await manualReserveLines()).find((x) => x.pro_num === pro)!;
    expect(line.items.map((i) => [i.amount, i.issuer, i.memo])).toEqual([[1000, "가나 주식회사", "선금"], [2000, undefined, undefined]]);
    expect((await send([["1000", "2026-12-01"]])).items).toEqual([{ money: "1,000", date: "2026.12.01" }]);
    expect(await one("SELECT 1 x FROM app_invoice_extra WHERE pro_num = ?", [pro])).toBeUndefined();
  });
  it("금액 없이 발행처·메모만 있거나, 그 칸이 없던 옛 화면이거나, 그사이 남이 메모를 바꿨으면 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    who.done = false;
    const base = await send([["1000", "2026-12-01", "가"]]);
    expect(base.error).toBe("");
    expect((await send([["", "", "가"]])).error).toMatch(/금액을 입력/);
    expect((await send([["1000", "2026-12-01"]], { old: true })).error).toMatch(/칸 수/);
    const old = await ver();
    await send([["1000", "2026-12-01", "나"]]);
    const late = await send([["1000", "2026-12-01", "다"]], { ver: old });
    expect(late.error).not.toBe("");
    expect(late.items[0].issuer).toBe("나");
    expect((await send([["1000", "2026-12-01", "가".repeat(101)]])).error).toMatch(/100자/);
  });
  it("전환이 끝나면 금액 칸에 메모를 새로 붙일 수 없고, 이미 붙은 금액은 저장된 개수만큼 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    who.done = false;
    await send([["1000(카결 5)", "2026-12-01"], ["2000", "2026-12-01"]]);
    who.done = true;
    expect(await send([["1,000(카결 5)", "2026-12-02", "", "추가"], ["3000", "2026-12-01"]])).toEqual({ error: "", items: [{ money: "1,000(카결 5)", date: "2026.12.02", memo: "추가" }, { money: "3,000", date: "2026.12.01" }] });
    expect((await send([["1,000(카결 5)", "2026-12-02"], ["3000(메모)", ""]])).error).toMatch(/금액만/);
    expect((await send([["1,000(카결 6)", "2026-12-02"]])).error).toMatch(/금액만/);
    expect((await send([["1,000(카결 5)", "2026-12-02"], ["1,000(카결 5)", ""]])).error).toMatch(/금액만/);
    expect((await send([["900", "2026-12-02", "", "카결 5"]])).items).toEqual([{ money: "900", date: "2026.12.02", memo: "카결 5" }]);
    // 그사이 남이 메모 붙은 금액을 고쳤으면, 손대지 않은 칸이 잘못되었다고 하지 않고 바뀌었다고 알린다
    await send([["1000", "2026-12-02"]]);
    who.done = false;
    await send([["1000(카결 5)", "2026-12-02"]]);
    who.done = true;
    const old = await ver();
    await send([["900", "2026-12-02"]]);
    expect((await send([["1,000(카결 5)", "2026-12-02"]], { ver: old })).error).toMatch(/화면을 연 뒤/);
    who.done = false;
  });
});

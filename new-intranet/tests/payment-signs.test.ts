/**
 * 결재자에게 보이는 표시(repo/paymentSigns·paymentReject)와 옛 계좌 글자(accounts.paymentAccount).
 * 2026-12-28 코덱스 검토 27~30, 32~35, 48번. 로컬 DB 로 돌리고, 만든 줄만 번호로 지운다(DB 에 닿지 않으면 건너뛴다).
 */
import { createElement, type ReactNode } from "react";
import { Writable } from "node:stream";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Error(`redirect ${decodeURIComponent(u)}`); },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }), usePathname: () => "/payments/request", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
/** 화면이 자료를 읽는 도중에 다른 사람의 저장이 끝난 것처럼, 그 읽기 바로 앞에서 한 번 한다 */
const midway = vi.hoisted(() => ({ lines: null as null | (() => Promise<unknown>), signs: null as null | (() => Promise<unknown>) }));
const once = vi.hoisted(() => async (k: "lines" | "signs") => { const run = midway[k]; midway[k] = null; await run?.(); });
vi.mock("@/lib/repo/lines", async (real) => {
  const m = await real<typeof import("@/lib/repo/lines")>();
  return { ...m, getLines: async (...a: Parameters<typeof m.getLines>) => { await once("lines"); return m.getLines(...a); } };
});
vi.mock("@/lib/repo/paymentSigns", async (real) => {
  const m = await real<typeof import("@/lib/repo/paymentSigns")>();
  return { ...m, listSigns: async (...a: Parameters<typeof m.listSigns>) => { await once("signs"); return m.listSigns(...a); },
    payMarks: async (...a: Parameters<typeof m.payMarks>) => { await once("signs"); return m.payMarks(...a); } };
});
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me }));

import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { exec, one, pool, tx, type Db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import type { Member } from "@/lib/roles";
import { PayLeadCells } from "@/components/PayCells";
import { insertLine } from "@/lib/repo/lines";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { applyPaymentAction, getPayment, getPayments, PAYMENT_BODY, type PaymentRow } from "@/lib/repo/payments";
import { verOf } from "@/lib/action";
import { DraftSection, ReturnedSection } from "@/app/(app)/inbox/parts";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { paymentAccount, savePartnerAccount, savePaymentAccount } from "@/lib/repo/accounts";
import { accountEdited, listSigns } from "@/lib/repo/paymentSigns";
import { changedSinceReject, keepRejected } from "@/lib/repo/paymentReject";
import RequestPage from "@/app/(app)/payments/request/page";
import PaymentsPage from "@/app/(app)/payments/page";
import { loadInbox } from "@/app/(app)/inbox/load";

const T = "__s표시팀";
const base = { neo_no: 0, neo_id: "__s_staff", neo_name: "표시직원", neo_team: "기획실", neo_subteam: T, neo_manager: "", neo_auth: 1, neo_mail: null } as Member;
const other = { ...base, neo_id: "__s_other", neo_name: "표시동료" } as Member;
const admin = { ...base, neo_id: "__s_admin", neo_name: "표시관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as Member;
const today = kstTodayIso();

let up = false, pro = 0, seq = 0;
const made = { pays: [] as number[], lines: [] as number[], partners: [] as number[], members: [] as number[] };
/** 시험마다 다른 업체명: 다른 시험의 페이먼트가 섞이지 않게 */
const co = (t: string) => `__s${t}${process.pid}_${++seq}`;
async function partner(company: string, account = "111-22-3333") {
  const id = (await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [company])).insertId;
  made.partners.push(id);
  await savePartnerAccount(id, { bank: "KB국민은행", account, holder: "예금주가" });
  return id;
}
async function line(company: string) {
  const n = await insertLine(pro, { cate1: 43, cate2: 1000, cate1_text: "분류", cate2_text: "항목", price: 100, qty: 2, days: 1, execute: 200, company } as never, base.neo_id, pool());
  made.lines.push(n);
  return n;
}
/** 승인요청되어 아직 아무도 승인하지 않은 페이먼트 */
async function pay(company: string, o: { money?: string; at?: string; by?: Member; account?: string; lines?: number[] } = {}) {
  const lines = o.lines ?? [await line(company)];
  const n = (await exec(
    `INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, paywrite_name, pay_money, pay_account, remark, com_name, tax, app_date, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
     VALUES (?,?,?,?,?,'시험',?,'없음',?,'Y','N','N','N')`,
    [pro, (o.by ?? base).neo_id, (o.by ?? base).neo_name, o.money ?? "200", o.account ?? "", company, o.at ?? `${today} 09:00:00`])).insertId;
  made.pays.push(n);
  await setPaymentLines(n, lines, pool());
  return n;
}
const log = (n: number, action: string, at: string, reason: string | null = null) =>
  exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('payment', ?, ?, ?, 'x', 'x', ?, ?)", [n, pro, action, reason, at]);
async function rejectNow(n: number) {
  await log(n, "leaderReject", `${today} 10:00:00`, "확인");
  await keepRejected((await getPayment(n))!, pool());
}
/** 업체를 바꾼 기록을 그 시각에 남긴다 */
async function edited(num: number, title: string, at: string, e: object) {
  await audit(base, { kind: "partner", num, title, ...e } as never);
  await exec("UPDATE app_audit_log SET created_at = ? WHERE kind = 'partner' AND target_num = ? ORDER BY id DESC LIMIT 1", [at, num]);
}
/** 스스로 DB 를 읽는 부품(LastEdit·SyncDropNote)까지 다 그린 뒤의 글자. 이어진 글 사이에 끼는 표시(<!-- -->)는 뺀다 */
const htmlOf = (el: ReactNode) => new Promise<string>((done, fail) => {
  const parts: Buffer[] = [];
  const out = new Writable({ write(b, _e, next) { parts.push(Buffer.from(b)); next(); }, final(next) { done(Buffer.concat(parts).toString("utf8").replaceAll("<!-- -->", "")); next(); } });
  const s = renderToPipeableStream(el, { onAllReady: () => s.pipe(out), onError: fail, onShellError: fail });
});
const page = async (n: number, me: Member) => {
  who.me = me;
  return htmlOf(await RequestPage({ searchParams: Promise.resolve({ num: String(n) }) }));
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  for (const m of [base, other, admin])
    made.members.push((await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager])).insertId);
  await makeClient("__s", "표시고객");
  pro = (await insertProject(
    { client: "__s", client_kor: "표시고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: "2026.01.05", end_date: "", project_place: "", project_target: "", project_name: "__표시행사",
      po_gbn: "N", po_number: "", description: "", common_project: "team" }, base.neo_id, [], "2026-01-01 10:00:00")).id;
});
afterAll(async () => {
  if (!up) return;
  for (const n of made.pays) {
    for (const t of ["app_payment_reject", "app_payment_line", "app_payment_account"]) await exec(`DELETE FROM ${t} WHERE pay_num = ?`, [n]);
    await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [n]);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [n]);
  }
  for (const n of made.lines) await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [n]);
  for (const n of made.partners) {
    await exec("DELETE FROM app_audit_log WHERE kind = 'partner' AND target_num = ?", [n]);
    await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [n]);
    await exec("DELETE FROM fone_partners WHERE num = ?", [n]);
  }
  if (pro) await deleteProject(pro);
  for (const n of made.members) await exec("DELETE FROM fone_member WHERE neo_no = ?", [n]);
  await dropClient("__s");
});

describe("업체 계좌 바뀜", () => {
  it("같은 날이라도 페이먼트를 만든 뒤에 업체를 새로 등록했으면 알리고, 등록한 뒤 처음 올린 것이면 알리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("재등록"), b = co("처음");
    await pay(a, { at: `${today} 09:00:00` });
    await edited(await partner(a), a, `${today} 14:00:00`, { action: "추가", after: { company: a } });
    expect(await accountEdited(a)).toMatchObject({ kind: "added" });
    await edited(await partner(b), b, `${today} 08:00:00`, { action: "추가", after: { company: b } });
    await pay(b, { at: `${today} 09:00:00` });
    expect(await accountEdited(b)).toBeNull();
  });
});

describe("반려 뒤 바뀐 것", () => {
  it("실행가가 그대로여도 단가·수량·업체가 바뀌면 줄 번호와 함께 보이고, 분류와 실행가가 함께 바뀌면 둘 다 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("줄"), a = await line(c), b = await line(c), n = await pay(c, { lines: [a, b] });
    await rejectNow(n);
    expect(await changedSinceReject((await getPayment(n))!)).toEqual([]);
    await exec("UPDATE QUOTATION_LINE SET quo_price = 200, quo_soo = 1 WHERE num = ?", [a]);
    await exec("UPDATE QUOTATION_LINE SET quo_company = '딴업체', cate2_name = '새항목', quo_execute = 900 WHERE num = ?", [b]);
    const name = (await one<{ x: string }>("SELECT CONCAT(cate1_name, ' / ', cate2_name) x FROM QUOTATION_LINE WHERE num = ?", [a]))!.x;
    const got = (await changedSinceReject((await getPayment(n))!))!;
    expect(got.filter((x) => x.label.includes(`(${a}번`))).toEqual([
      { label: `단가 (${a}번 ${name})`, before: "100", after: "200" }, { label: `수량 (${a}번 ${name})`, before: "2", after: "1" },
    ]);
    expect(got.filter((x) => x.label.includes(`(${b}번`)).map((x) => x.label.split(" (")[0])).toEqual(["항목 분류", "업체", "실행가"]);
  });
  it("예전 사본(분류·실행가만)은 그대로 읽고, 그때 적지 않은 칸은 바뀌었다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("옛사본"), a = await line(c), n = await pay(c, { lines: [a] });
    await rejectNow(n);
    const { snap } = (await one<{ snap: string }>("SELECT snap FROM app_payment_reject WHERE pay_num = ?", [n]))!;
    const old = JSON.parse(snap);
    old.lines[a] = { name: old.lines[a].name, execute: "150" };
    await exec("UPDATE app_payment_reject SET snap = ? WHERE pay_num = ?", [JSON.stringify(old), n]);
    const got = (await changedSinceReject((await getPayment(n))!))!;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ before: "150", after: "200" });
  });
});

describe("목록 표시", () => {
  it("요청서와 같은 규칙으로 붙이고, 건수가 늘어도 질의 수는 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("계좌"), b = co("같은"), c = co("반려"), d = co("없음");
    await edited(await partner(a), a, `${today} 08:00:00`, { action: "수정", before: { account: "111-22-3333" }, after: { account: "999-88-7777" } });
    const l = await line(c);
    const [pa, pb, pb2, pc, pd] = [await pay(a), await pay(b), await pay(b), await pay(c, { lines: [l] }), await pay(d)];
    await rejectNow(pc);
    await exec("UPDATE QUOTATION_LINE SET quo_soo = 3 WHERE num = ?", [l]);
    const run = async (nums: number[]) => {
      let n = 0;
      const signs = await tx(async (x) => {
        const db = { query: (...q: unknown[]) => (n++, (x as unknown as { query: (...q: unknown[]) => unknown }).query(...q)) } as unknown as Db;
        return listSigns(await getPayments(nums), today, db);
      });
      return { n, signs };
    };
    const all = await run([pa, pb, pb2, pc, pd]);
    // 같은 업체에 같은 금액(pb·pb2)은 단가가 같으면 늘 있는 일이라 표시하지 않는다
    expect(Object.fromEntries(all.signs)).toEqual({ [pa]: ["계좌 바뀜"], [pc]: ["반려 뒤 바뀜"] });
    const [e, f] = [await pay(a), await pay(c, { lines: [l], money: "300" })];
    await rejectNow(f);
    expect((await run([pa, pb, pb2, pc, pd, e, f])).n).toBe(all.n);
    // 반려된 채인 건은 결재할 것이 아니다
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'R' WHERE num = ?", [pc]);
    expect((await run([pc])).signs.get(pc)).toBeUndefined();
    expect(await listSigns([])).toEqual(new Map());
  });
  it("업체 칸에 요청서를 여는 링크로 붙고, PC 의 한 줄 말줄임에 잘리지 않는다", () => {
    const row = { num: 7, pro_num: 1, com_name: "가업체", project_name: "[26001] 행사", project_date: "2026.12.01", app_date: "2026-12-01" } as PaymentRow;
    const html = (signs?: string[]) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(PayLeadCells, { p: row, signs })))));
    expect(html(["계좌 바뀜", "반려 뒤 바뀜"])).toMatch(/가업체<\/a>\s*<span class="sub signs"><a href="\/payments\/request\?num=7"[^>]*>계좌 바뀜 · 반려 뒤 바뀜<\/a><\/span><\/td>/);
    expect(html()).not.toContain("signs");
    expect(fs.readFileSync("src/app/globals.css", "utf8")).toMatch(/td \.sub\.signs \{[^}]*white-space: normal/);
  });
});

describe("요청서 화면", () => {
  it("옛 한 칸 계좌는 확실히 나뉠 때만 복사 단추를 두고, 아니면 원문을 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("옛계좌"), odd = "국민 010-1234-5678 / 123456-78-901234 예금주나";
    const bad = await pay(c, { account: odd }), good = await pay(c, { account: "국민 123456-78-901234 예금주나" });
    expect(paymentAccount((await getPayment(bad))!).sure).toBe(false);
    const h = await page(bad, admin);
    expect(h).toContain(odd);
    expect(h).toContain("계좌번호를 확실히 가려내지 못했습니다");
    expect(h).not.toContain("계좌번호 복사");
    expect(h).toMatch(/입금 계좌 +국민 010-1234-5678 \/ 123456-78-901234 예금주나/); // 「등록 계좌와 다름」도 원문으로
    expect(await page(good, admin)).toContain("계좌번호 복사");
    await savePaymentAccount(bad, { bank: "KB국민은행", account: "123456-78-901234", holder: "예금주나" });
    expect(paymentAccount((await getPayment(bad))!).sure).toBe(true);
  });
  it("항목의 업체가 바뀌면 저장된 업체와 저장된 계좌를 짝지어 견주고, 계좌를 다시 확인하라고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("전업체"), b = co("새업체"), l = await line(a);
    await partner(a, "111-22-3333");
    await partner(b, "444-55-6666");
    const n = await pay(a, { lines: [l] });
    await savePaymentAccount(n, { bank: "KB국민은행", account: "777-88-9999", holder: "예금주가" });
    await exec("UPDATE QUOTATION_LINE SET quo_company = ? WHERE num = ?", [b, l]);
    const h = await page(n, admin);
    expect(h).toMatch(/등록 계좌와 다름<\/span> 입금 계좌 KB국민은행 777-88-9999 예금주가\s*· 업체 등록 계좌: KB국민은행 111-22-3333/);
    expect(h).toContain(`바뀌기 전 업체 「${a}」의 계좌입니다`);
  });
  it("같은 업체·금액의 다른 건이 있어도 알리지 않고, 다음 결재 건은 무슨 차례인지 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("같은금액"), n = await pay(c), twin = await pay(c);
    const h = await page(n, admin);
    expect(h).not.toMatch(/같은 업체|같은 금액/);
    expect(h).not.toContain(`P.NO ${twin}`);
    expect(h.replace(/<\/?span[^>]*>/g, "")).toMatch(/다음 결재 건 \(대기 기간이 긴 순, \d+건\)/); // 휴대폰에서는 가운데 말을 감춘다(pc-only)
  });
});

describe("한 화면은 한 때의 값만 보인다(점검 15·17·18·19)", () => {
  /** 화면이 쓰는 한 시점 읽기 밖의 연결로 바로 쓴다: 다른 사람의 저장 */
  const outside = async (list: [string, unknown[]][]) => {
    const c = await pool().getConnection();
    try { for (const [sql, p] of list) await c.query(sql, p); } finally { c.release(); }
  };
  it("요청서를 여는 사이 금액·계좌·지급예정일이 바뀌어도 옛 금액에 새 계좌·새 날짜가 섞이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(co("한때"));
    await savePaymentAccount(n, { bank: "KB국민은행", account: "111-22-3333", holder: "옛예금주" });
    await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, '2031-05-05', 'x', '2026-12-28 00:00:00')", [n]);
    try {
      midway.lines = () => outside([
        ["UPDATE QUOTATION_PAYMENT SET pay_money = '900' WHERE num = ?", [n]],
        ["UPDATE app_payment_account SET account_no = '999-88-7777', holder = '새예금주' WHERE pay_num = ?", [n]],
        ["UPDATE app_payment_due SET due_date = '2031-06-06' WHERE pay_num = ?", [n]],
      ]);
      const h = await page(n, admin);
      expect(midway.lines).toBeNull();
      expect(h).toContain("111-22-3333");
      expect(h).not.toMatch(/999-88-7777|새예금주/);
      expect(h).toMatch(/2031[.-]05[.-]05/);
      expect(h).not.toMatch(/2031[.-]06[.-]06/);
      expect(await page(n, admin)).toMatch(/999-88-7777/); // 다시 열면 새 값
    } finally {
      await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [n]);
    }
  });
  it("목록·결재 대기: 줄을 읽은 뒤 바뀐 내용으로 「반려 뒤 바뀜」을 붙이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("목록한때"), n = await pay(c);
    await rejectNow(n);
    const list = async () => { who.me = admin; return htmlOf(await PaymentsPage({ searchParams: Promise.resolve({ company: c }) })); };
    const edit = (to: string) => () => outside([["UPDATE QUOTATION_PAYMENT SET remark = ? WHERE num = ?", [to, n]]]);
    midway.signs = edit("바뀐 내용");
    expect(await list()).not.toContain("반려 뒤 바뀜");
    expect(midway.signs).toBeNull();
    expect(await list()).toContain("반려 뒤 바뀜");
    await edit("시험")();
    midway.signs = edit("바뀐 내용");
    const box = await loadInbox(admin, { key: "num", dir: "desc" } as never);
    expect(box.pays.some((x) => x.p.num === n)).toBe(true);
    expect(box.signs.get(n)).toBeUndefined();
    expect((await loadInbox(admin, { key: "num", dir: "desc" } as never)).signs.get(n)).toEqual(["반려 뒤 바뀜"]);
  });
  it("고칠 수 없는 화면은 저장된 금액을 그대로 보인다: 세금 구분이 비어도 지급 금액 칸에 실행가가 나오지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(co("빈세금"), { money: "440,000" });
    await exec("UPDATE QUOTATION_PAYMENT SET tax = '', REQ_MANAGER = 'Y', REQ_ADMIN = 'Y', REQ_CEO = 'Y' WHERE num = ?", [n]);
    const h = await page(n, admin);
    expect(h).toMatch(/<input(?=[^>]*name="pay_money")(?=[^>]*value="440,000")/);
    expect(h).not.toContain("저장하면 위 금액으로 바뀝니다");
    expect(h).not.toContain("공급가 그대로");
  });
});

describe("맨 위 지급 금액 띠", () => {
  const ceo = { ...base, neo_id: "__s_ceo", neo_name: "표시대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" } as Member;
  /** 띠의 글자와 이동 링크. 링크가 가리키는 자리가 화면에 하나 있는지도 본다 */
  const band = async (n: number, me: Member) => {
    const h = await page(n, me), b = /<div class="sum-band noprint">[\s\S]*?<\/div>/.exec(h)![0];
    const a = /<a class="btn primary" href="#([\w-]+)">([^<]*?) </.exec(b);
    if (a) expect(h.match(new RegExp(` id="${a[1]}"`, "g"))).toHaveLength(1);
    return { text: b.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), go: a ? `${a[2]} ${a[1]}` : "", saved: /<input(?=[^>]*name="pay_money")[^>]*value="([^"]*)"/.exec(h)![1] };
  };
  it("결재할 사람은 「결재」, 고칠 수 있는 등록자는 「증빙·저장」으로 가고, 보기만 하는 사람에게는 이동 단추가 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(co("띠"));
    expect((await band(n, admin)).go).toBe("결재 pay-sign"); // 고칠 수도 있지만 결재가 먼저다
    expect((await band(n, base)).go).toBe("증빙·저장 pay-files");
    expect((await band(n, ceo)).go).toBe("증빙·저장 pay-files"); // 아직 대표 차례가 아니다
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'Y', REQ_ADMIN = 'Y' WHERE num = ?", [n]);
    expect((await band(n, ceo)).go).toBe("결재 pay-sign");
    for (const m of [admin, base]) expect((await band(n, m)).go).toBe(""); // 승인이 난 뒤의 등록자와 관리팀은 보기만 한다
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_CEO = 'Y' WHERE num = ?", [n]);
    expect((await band(n, ceo)).go).toBe("");
  });
  it("금액은 저장된 지급 금액 그대로다: 실행가가 바뀌어 입력 칸이 다시 계산되어도 저장하기 전에는 바뀌지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("띠금액"), l = await line(c), n = await pay(c, { lines: [l], money: "1,234,567" });
    const step = (v: string) => exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = ?, REQ_ADMIN = ? WHERE num = ?", [v, v, n]);
    await step("Y");
    const seen = await band(n, base);
    expect([seen.text, seen.saved]).toEqual([`지급 금액 1,234,567 원 업체 ${c} 지급예정일 -`, "1,234,567"]);
    await step("N");
    await exec("INSERT INTO app_payment_amount (pay_num, supply, tax_amount, line_sum, updated_at, pay_money, tax) VALUES (?, 1234567, 0, 200, NOW(), '1,234,567', '없음')", [n]);
    try {
      await exec("UPDATE QUOTATION_LINE SET quo_execute = 900 WHERE num = ?", [l]);
      const b = await band(n, base);
      expect([b.text.slice(0, 15), b.saved]).toEqual(["지급 금액 1,234,567", "900"]);
    } finally { await exec("DELETE FROM app_payment_amount WHERE pay_num = ?", [n]); }
  });
});

describe("묶인 실행가 항목이 삭제된 페이먼트", () => {
  const lead = { ...base, neo_id: "__s_lead", neo_name: "표시팀장", neo_manager: T } as Member;
  const ceo = { ...base, neo_id: "__s_ceo", neo_name: "표시대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" } as Member;
  // 팀장이 직원 자료에 있어야 팀장 차례가 생긴다
  beforeAll(async () => {
    if (up) made.members.push((await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [lead.neo_id, lead.neo_name, lead.neo_team, lead.neo_subteam, lead.neo_manager])).insertId);
  });
  const drop = (n: number) => exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [n]);
  const ask = async (n: number, a: "leaderApprove" | "adminApprove" | "ceoApprove" | "leaderReject" | "adminReject", m: Member) =>
    applyPaymentAction(n, a, m, a.endsWith("Reject") ? "항목 없음" : "", verOf((await getPayment(n))!, PAYMENT_BODY));
  /** 화면의 승인 단추들: 꺼졌는가 */
  const approvals = (html: string) => [...html.matchAll(/<button\b([^>]*\bapprove\b[^>]*)>/g)].map((m) => /\bdisabled\b/.test(m[1]));

  it("팀장·관리팀·대표 누구도 승인하지 못하고 반려는 된다: 하나만 삭제되어도 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("삭제"), a = await line(c), b = await line(c), some = await pay(c, { lines: [a, b] }), all = await pay(c), ok = await pay(c);
    expect((await getPayments([some, all, ok], pool())).map((p) => Number(p.lines_gone))).toEqual([0, 0, 0]);
    await drop(b); await drop(made.lines.at(-2)!);
    const gone = async (n: number) => Number((await getPayment(n))!.lines_gone);
    expect([await gone(some), await gone(all), await gone(ok)]).toEqual([1, 1, 0]);
    for (const [act, who_, set] of [["leaderApprove", lead, ""], ["adminApprove", admin, "REQ_MANAGER = 'Y'"], ["ceoApprove", ceo, "REQ_ADMIN = 'Y'"]] as const) {
      if (set) await exec(`UPDATE QUOTATION_PAYMENT SET ${set} WHERE num IN (?, ?)`, [some, all]);
      for (const n of [some, all]) await expect(ask(n, act, who_)).rejects.toThrow("항목이 삭제되어 승인할 수 없습니다");
    }
    expect(await one("SELECT COUNT(*) AS n FROM app_approval_log WHERE target = 'payment' AND target_num IN (?, ?)", [some, all])).toMatchObject({ n: 0 });
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'N', REQ_ADMIN = 'N' WHERE num IN (?, ?)", [some, all]);
    expect(await ask(ok, "leaderApprove", lead)).not.toBeNull();
    expect(await ask(some, "leaderReject", lead)).not.toBeNull();
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'Y' WHERE num = ?", [all]);
    expect(await ask(all, "adminReject", admin)).not.toBeNull();
  });

  it("다른 프로젝트의 항목 번호나 묶인 번호가 없는 것도 삭제된 것으로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await pay(co("없음")), m = await pay(co("남의것"));
    await exec("DELETE FROM app_payment_line WHERE pay_num = ?", [n]);
    await exec("UPDATE QUOTATION_LINE SET pro_num = 0 WHERE num = ?", [made.lines.at(-1)!]);
    expect((await getPayments([n, m], pool())).map((p) => Number(p.lines_gone))).toEqual([1, 1]);
    // 묶인 번호가 없어도 요청서가 열려 까닭이 보인다: 결재자는 반려만, 등록자는 삭제만 된다
    const doc = await page(n, lead);
    expect(approvals(doc)).toEqual([true]);
    expect(doc).toContain("이 페이먼트에 묶인 항목이 없습니다.");
    expect(doc).toContain("팀장 반려 보내기");
    // 삭제할 수 없는 사람에게는 삭제하라고 하지 않고, 모르는 공급가를 0으로 보이지 않는다(화면·인쇄본)
    expect(doc).not.toContain("삭제하고 다시 만들어");
    expect(doc.match(/확인할 수 없음/g)).toHaveLength(2);
    await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'N' WHERE num = ?", [n]);
    const own = await page(n, base);
    const saves = [...own.matchAll(/<button\b([^>]*\bname="intent"[^>]*)>/g)].map((m) => /\bdisabled\b/.test(m[1]));
    expect(saves).toEqual([true, true]);
    expect(own).toContain("페이먼트를 삭제하고 다시 만들어 주세요.");
    expect(own).toMatch(/<button\b[^>]*>(?:(?!<\/button>).)*삭제/s);
  });

  it("요청서·페이먼트 목록·결재 대기에서 「승인」이 꺼지고, 목록에는 「항목 삭제됨」이 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("화면"), a = await line(c), b = await line(c), n = await pay(c, { lines: [a, b] });
    const list = async () => { who.me = lead; return htmlOf(await PaymentsPage({ searchParams: Promise.resolve({ company: c, gyear: "all" }) })); };
    expect([approvals(await page(n, lead)), approvals(await list())]).toEqual([[false], [false]]);
    await drop(b);
    const doc = await page(n, lead), rows = await list();
    expect([approvals(doc), approvals(rows)]).toEqual([[true], [true]]);
    expect(rows).toContain("항목 삭제됨");
    expect(doc).toContain("팀장 반려 보내기");
    expect((await loadInbox(lead)).signs.get(n)).toEqual(["항목 삭제됨"]);
  });
});

describe("승인이 끝났지만 아직 보낼 건의 계좌 표시 (보고서 6번)", () => {
  it("관리팀 목록에는 지급예정일이 지나지 않은 승인 완료 건에도 「등록 계좌와 다름」「계좌 바뀜」이 남고, 지난 건과 직원 목록에는 없다. 인쇄본에는 계좌번호 옆에 찍힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = co("보낼계좌"), id = await partner(c);
    const same = { bank: "KB국민은행", account: "111-22-3333", holder: "예금주가" };
    const n = await pay(c);
    await savePaymentAccount(n, same);
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'Y', REQ_ADMIN = 'Y', REQ_CEO = 'Y' WHERE num = ?", [n]);
    await log(n, "ceoApprove", `${today} 10:00:00`);
    const list = async (me: Member) => { who.me = me; return htmlOf(await PaymentsPage({ searchParams: Promise.resolve({ company: c }) })); };
    const due = async (d: string) => { await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [n]); await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, ?, 'x', ?)", [n, d, `${today} 10:00:00`]); };
    const print = (doc: string) => doc.slice(doc.indexOf('<h2>입금 계좌</h2>'), doc.indexOf('<h2>지급 항목</h2>'));
    try {
      await due(today);
      expect(await list(admin)).not.toContain("등록 계좌와 다름");
      expect(print(await page(n, admin))).not.toContain("등록 계좌와 다름");
      // 승인이 끝난 뒤 업체 계좌가 바뀌었다
      await savePartnerAccount(id, { ...same, account: "999-88-7777" });
      await edited(id, c, `${today} 11:00:00`, { action: "수정", before: { account_number: "111-22-3333" }, after: { account_number: "999-88-7777" } });
      const html = await list(admin);
      expect(html).toContain("등록 계좌와 다름");
      expect(html).toContain("계좌 바뀜");
      expect(print(await page(n, admin))).toMatch(/111-22-3333<small> \(등록 계좌와 다름\)<\/small>/);
      // 돈을 보내지 않는 사람의 목록은 그대로다
      const own = await list(base);
      expect(own).toContain(`>${c}<`);
      expect(own).not.toContain("등록 계좌와 다름");
      // 이미 보낸(지급예정일이 지난) 건에는 붙이지 않는다: 끝난 건까지 표시하면 묻힌다
      await due(addDaysIso(today, -1));
      expect(await list(admin)).not.toMatch(/등록 계좌와 다름|계좌 바뀜/);
    } finally {
      await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [n]);
    }
  });
});

describe("결재 대기의 내 페이먼트", () => {
  it("승인요청 전 건에는 「승인요청」, 반려된 건에는 「수정」이 요청서로 이어지고, 항목이 삭제된 건은 표시한다", async (ctx) => {
    if (!up) return ctx.skip();
    const me = { ...base, neo_id: "__s_draft" } as Member, c = co("내것");
    const nums: number[] = [];
    for (let i = 0; i < 6; i++) nums.push(await pay(c, { by: me }));
    await exec(`UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'N' WHERE num IN (${nums.map(() => "?").join()})`, nums);
    const back = await pay(c, { by: me });
    await applyPaymentAction(back, "adminReject", admin, "금액 확인", "");
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [made.lines.at(-2)!]);
    const box = await loadInbox(me);
    // 새것부터 다섯 건만: 결재할 것이 아래로 밀리지 않게
    expect([box.drafts.total, box.drafts.list.map((p) => Number(p.num)), box.returned.list.map((p) => Number(p.num))]).toEqual([6, nums.slice(1).reverse(), [back]]);
    const drafts = renderToStaticMarkup(DraftSection({ me, box })), returned = renderToStaticMarkup(ReturnedSection({ me, box }));
    expect(drafts).toMatch(new RegExp(`<a[^>]*href="/payments/request\\?num=${nums[4]}"[^>]*>승인요청`));
    expect(drafts.match(/항목 삭제됨/g)).toHaveLength(1);
    // 고칠 수 없는 건은 「승인요청」이 아니라 「보기」다
    expect(drafts).toMatch(new RegExp(`<a[^>]*href="/payments/request\\?num=${nums[5]}"[^>]*class="btn mini"[^>]*>보기`));
    expect([drafts.match(/<a[^>]*class="btn mini primary"/g)?.length, drafts.match(/print-drop/g)?.length]).toEqual([4, 7]);
    expect(drafts).toContain("confirm=N");
    expect(returned).toMatch(new RegExp(`<a[^>]*href="/payments/request\\?num=${back}"[^>]*>수정`));
    // 다른 사람에게는 보이지 않는다
    expect((await loadInbox(other)).drafts.total).toBe(0);
    // 결재할 것이 있는 사람에게는 반려된 건도 다섯 건까지만 위에 놓는다. 건수는 그대로다
    for (const n of nums) await exec("UPDATE QUOTATION_PAYMENT SET PAY_STATUS = 'R' WHERE num = ?", [n]);
    const shown = async (m: Member) => { const r = (await loadInbox(m)).returned; expect(renderToStaticMarkup(ReturnedSection({ me: m, box: { returned: r } as never })).includes("confirm=R")).toBe(r.total > r.list.length); return [r.total, r.list.length]; };
    expect(await shown(me)).toEqual([7, 7]);
    // 같은 사람이 그 팀의 팀장이 된다
    const chief = { ...me, neo_manager: T } as Member;
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = '__s_lead'");
    made.members.push((await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [chief.neo_id, chief.neo_name, chief.neo_team, chief.neo_subteam, chief.neo_manager])).insertId);
    await pay(co("결재할것"), { by: other });
    expect(await shown(chief)).toEqual([7, 5]);
  });
});

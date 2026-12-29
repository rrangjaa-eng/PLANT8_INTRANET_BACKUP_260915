/**
 * 업체·입금 계좌 (전체 검토 2026-12-28): 이름 바꾸기와 승인이 겹칠 때, 업체와 계좌를 함께 읽기, 옛 계좌 글자 지키기,
 * 삭제 지문, 같은 업체명의 여러 등록을 업체명 전체로 판단하기. 서버 동작을 그대로 불러 보고 만든 자료는 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const who = vi.hoisted(() => ({ me: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/partners?new=1" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me }));

import { newOnceToken } from "@/lib/onceToken";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { dbUp } from "./dbUp";
import type { Member } from "@/lib/roles";
import { STALE_DELETE, verOf } from "@/lib/ver";
import { getPartner, holdPartner, insertPartner, listPartners, PARTNER_VER, partnerLineCount, partnerRenamePreview, setPartnerOff, stoppedPartnerNote } from "@/lib/repo/masters";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PayeeFields } from "@/components/PayeeFields";
import { accountMismatch, partnerAccounts, payeesOf, savePartnerAccount } from "@/lib/repo/accounts";
import { removePartner, savePartner, togglePartner } from "@/app/(app)/partners/actions";
import PartnersPage from "@/app/(app)/partners/page";
import { likeStart } from "./likeStart";

const admin: Member = { neo_no: 0, neo_id: "__p28_admin", neo_name: "업체시험", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const T = "__p28";
let PRO = 0;
const BIZ = "2208162517";

async function send(act: (fd: FormData) => Promise<unknown>, v: Record<string, string>): Promise<{ msg: string; error: string }> {
  const fd = new FormData();
  fd.set("_once", newOnceToken());
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  try { await act(fd); } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const p = new URL(e.url, "http://x").searchParams;
    return { msg: p.get("msg") ?? "", error: p.get("error") ?? "" };
  }
  throw new Error("이동하지 않음");
}
const make = (company: string, acc = { bank: "", account: "", holder: "" }, biz_no = "") =>
  insertPartner({ company, contact_name: "", contact_phone: "", contact_hphone: "", account_number: `${acc.bank} ${acc.account} ${acc.holder}`.trim(), biz_no, no_biz: !biz_no }, acc);
const A = (no: string) => ({ bank: "신한은행", account: no, holder: "예금" });
const ver = async (n: number) => verOf(await getPartner(n), PARTNER_VER);
/** 수정 화면이 보낼 칸 그대로 + 바꾼 것 */
const edit = async (n: number, v: Record<string, string>) => {
  const p = (await getPartner(n))!;
  return send(savePartner, {
    num: String(n), _ver: verOf(p, PARTNER_VER), company: p.company ?? "", biz_no: p.biz_no, ...(Number(p.no_biz) ? { no_biz: "1" } : {}),
    contact_name: p.contact_name ?? "", contact_phone: p.contact_phone ?? "", contact_hphone: p.contact_hphone ?? "", bank: p.bank, account_no: p.account_no, holder: p.holder, ...v,
  });
};
const line = async (company: string, more = "") =>
  (await exec(`INSERT INTO QUOTATION_LINE (pro_num, quo_remark, quo_company, pay_status, app_date) VALUES (?, ?, ?, ?, '2026-12-28 00:00:00')`, [PRO, T, company, more || "페이먼트등록"])).insertId;
const companyOf = async (n: number) => (await one<{ c: string }>("SELECT quo_company c FROM QUOTATION_LINE WHERE num = ?", [n]))!.c;
const lastAudit = async (n: number) => (await one<{ title: string; detail: string; action: string }>("SELECT title, detail, action FROM app_audit_log WHERE kind = 'partner' AND target_num = ? AND action <> '열람' ORDER BY id DESC LIMIT 1", [n]))!;

let up = false;
const clean = async () => {
  await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [T]);
  await exec("DELETE FROM fone_project WHERE pro_num = ?", [PRO]);
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [likeStart("__p28")]);
  await exec("DELETE A FROM app_partner_info A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [likeStart("__p28")]);
  await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart("__p28")]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = '__p28_admin'");
};
beforeAll(async () => {
  who.me = admin;
  up = await dbUp();
  if (!up) return;
  await clean();
  PRO = (await exec("INSERT INTO fone_project (project_name, confirm_admin, confirm_ceo) VALUES (?, 'N', 'N')", [T])).insertId;
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

describe("이름 바꾸기와 프로젝트 승인", () => {
  it("승인하는 중이면 기다렸다가, 승인이 끝난 프로젝트의 항목은 예전 이름 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}승인`), l = await line(`${T}승인`);
    let done!: () => void, ready!: () => void;
    const gate = new Promise<void>((r) => (done = r)), started = new Promise<void>((r) => (ready = r));
    const approve = tx(async (c) => {
      await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [PRO], c);
      ready();
      await gate;
      await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [PRO], c);
    });
    await started;
    const save = edit(n, { company: `${T}승인새이름`, similar_ok: "" });
    await new Promise((r) => setTimeout(r, 500));
    done();
    await approve;
    const r = await save;
    await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [PRO]);
    expect(r.error).toBe("");
    expect(r.msg).toContain("항목 1건은 예전 업체명 그대로");
    expect(await companyOf(l)).toBe(`${T}승인`);
  });
  it("항목 저장과 엇갈려 서로 기다리게 되어도 둘 다 저장된다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}교차`), l = await line(`${T}교차`);
    let ready!: () => void, tries = 0;
    const started = new Promise<void>((r) => (ready = r));
    const save = tx(async (c) => {
      tries++;
      await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [PRO], c);
      ready();
      if (tries === 1) await new Promise((r) => setTimeout(r, 500));
      await one("SELECT num FROM fone_partners WHERE num = ? FOR SHARE", [n], c);
      await exec("UPDATE QUOTATION_LINE SET cate2_name = '저장됨' WHERE num = ?", [l], c);
    });
    await started;
    const [, r] = await Promise.all([save, edit(n, { company: `${T}교차바뀐이름` })]);
    expect(r).toMatchObject({ error: "" });
    expect(await companyOf(l)).toBe(`${T}교차바뀐이름`);
    expect((await one<{ c: string }>("SELECT cate2_name c FROM QUOTATION_LINE WHERE num = ?", [l]))!.c).toBe("저장됨");
  });
  it("대소문자만 바꿔도 다른 계좌 등록과 견적 항목이 함께 바뀌고, 이미 새 이름인 항목은 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}acme`, A("111-1111-1111"), BIZ), twin = await make(`${T}acme`, A("222-2222-2222"), BIZ);
    const l = await line(`${T}acme`);
    await line(`${T}ACME`);
    await setPartnerOff(twin, true, "x");
    expect(await partnerRenamePreview((await getPartner(n))!)).toMatchObject({ twins: 0, accounts: [twin] });
    const r = await edit(n, { company: `${T}ACME` });
    expect(r.msg).toContain("견적 항목 1건의 업체명도");
    expect(await companyOf(l)).toBe(`${T}ACME`);
    expect((await getPartner(twin))?.company).toBe(`${T}ACME`);
    // 함께 바뀐 등록의 기록에는 업체명만 남는다(계좌·사용 중지가 이 사람이 바꾼 것으로 적히지 않는다)
    expect(Object.keys(JSON.parse((await lastAudit(twin)).detail).changes)).toEqual(["company"]);
  });
});

describe("계좌", () => {
  it("자동으로 나누지 못한 옛 계좌는 다른 칸만 고치면 그대로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}옛계좌`);
    const raw = "신한 1234567 홍길동";
    await exec("UPDATE fone_partners SET account_number = ? WHERE num = ?", [raw, n]);
    const rawOf = async () => (await one<{ a: string }>("SELECT account_number a FROM fone_partners WHERE num = ?", [n]))!.a;
    expect((await edit(n, { contact_phone: "02-1234-5678" })).msg).toContain("저장했습니다");
    expect(await rawOf()).toBe(raw);
    expect((await partnerAccounts([n])).get(n)).toMatchObject({ sure: 0, raw });
    expect((await edit(n, { bank: "신한은행", account_no: "123-4567", holder: "홍길동" })).msg).toContain("저장했습니다");
    expect((await partnerAccounts([n])).get(n)).toMatchObject({ sure: 1, account: "123-4567" });
  });
  it("글자를 바꾸지 않고 확인만 해도 변경 기록에 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}확인`, A("333-3333-3333"));
    await exec("UPDATE app_partner_account SET sure = 0 WHERE partner_num = ?", [n]);
    await edit(n, {});
    expect((await lastAudit(n)).detail).toContain("예전 계좌를 확인함");
  });
  it("예전 계좌 칸에서 영문 대소문자만 바뀌어도 새 값으로 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}대소`, { bank: "신한은행", account: "444-4444-4444", holder: "ABC" });
    await exec("UPDATE fone_partners SET account_number = '신한은행 444-4444-4444 abc' WHERE num = ?", [n]);
    expect((await partnerAccounts([n])).get(n)?.holder).toBe("abc");
  });
  it("DB 가 같다고 보는 업체명(Café·Cafe)은 계좌도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await make(`${T}Café`, A("555-5555-5555"));
    expect((await payeesOf(`${T}Cafe`)).payees).toHaveLength(1);
    expect([...(await accountMismatch([{ num: 990000028, com_name: `${T}CAFE`, pay_account: "신한 555-5555-5555 예금" }]))]).toEqual([]);
  });
  it("사용 중인 등록에 계좌가 없으면 중지한 등록의 계좌를 쓰고, 있으면 그것만 쓴다. 확인만 남았으면 확인부터 하게 한다", async (ctx) => {
    if (!up) return ctx.skip();
    const live = await make(`${T}두등록`), off = await make(`${T}두등록`, A("666-6666-6666"));
    await setPartnerOff(off, true, "x");
    expect((await payeesOf(`${T}두등록`)).payees.map((p) => p.num)).toEqual([off]);
    await savePartnerAccount(live, A("777-7777-7777"));
    expect((await payeesOf(`${T}두등록`)).payees.map((p) => p.num)).toEqual([live]);
    await exec("UPDATE app_partner_account SET sure = 0 WHERE partner_num = ?", [live]);
    expect(await payeesOf(`${T}두등록`)).toMatchObject({ payees: [], problem: expect.stringContaining("확인이 필요") });
  });
  it("계좌 칸을 비워도 같은 업체명의 다른 등록에 계좌가 있으면 페이먼트를 못 만든다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}안내`, A("888-8888-8888"));
    await make(`${T}안내`, A("888-8888-0000"));
    const r = await edit(n, { holder: "" });
    expect(r.msg).not.toContain("페이먼트를 만들 수 없습니다");
    expect(r.msg).toContain("다른 등록에 있는 계좌는 사용할 수 있습니다");
  });
});

describe("삭제·사용 중지", () => {
  it("목록을 연 뒤 바뀐 업체는 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}삭제`, A("121-2121-2121"));
    const seen = await ver(n);
    expect(verOf((await listPartners({ q: `${T}삭제` }))[0], PARTNER_VER)).toBe(seen); // 목록이 보내는 지문
    await savePartnerAccount(n, { ...A("121-2121-2121"), holder: "바뀜" });
    expect((await send(removePartner, { num: String(n), _ver: seen })).error).toBe(STALE_DELETE);
    expect((await send(removePartner, { num: String(n) })).error).toBe(STALE_DELETE);
    expect((await send(removePartner, { num: String(n), _ver: await ver(n) })).msg).toContain("삭제했습니다");
  });
  it("쓰인 업체명의 마지막 쓸 수 있는 계좌는 지우지 않고, 계좌 없는 쪽은 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const good = await make(`${T}마지막`, A("131-3131-3131")), bare = await make(`${T}마지막`);
    await line(`${T}마지막`);
    expect((await send(removePartner, { num: String(good), _ver: await ver(good) })).error).toContain("사용할 수 있는 계좌가 없어");
    expect((await send(removePartner, { num: String(bare), _ver: await ver(bare) })).msg).toContain("삭제했습니다");
  });
  it("법인카드 줄의 카드번호는 업체를 쓴 것으로 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await line(`${T}7564`, "법카사용");
    expect(await partnerLineCount(`${T}7564`)).toBe(0);
  });
  it("같은 업체명의 다른 등록이 사용 중이면 계속 고를 수 있다고 알리고, 이름은 잠근 뒤의 이름으로 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}중지`, A("141-4141-4141")), m = await make(`${T}중지`, A("151-5151-5151"));
    expect((await send(togglePartner, { num: String(n), stop: "1" })).msg).toContain("다른 등록 1건이 사용 중이라 새 견적 항목에서 계속 선택할 수 있습니다");
    expect(await stoppedPartnerNote(`${T}중지`)).toBe("");
    expect(JSON.parse((await lastAudit(n)).detail).note).toContain("계속 선택할 수 있음");
    const r = await send(togglePartner, { num: String(m), stop: "1" });
    expect(r.msg).toContain("새 견적 항목에서만 선택할 수 없습니다");
    await expect(tx((c) => holdPartner(`${T}중지`, c))).rejects.toThrow("사용 중지한 업체");
    let name = "";
    await exec("UPDATE fone_partners SET company = ? WHERE num = ?", [`${T}중지새이름`, m]);
    await setPartnerOff(m, false, "x", async (_c, x) => { name = x.name; });
    expect(name).toBe(`${T}중지새이름`);
  });
});

describe("등록 검사와 찾기", () => {
  it("사업자등록번호 칸은 뒤를 잘라 맞는 번호로 만들지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(savePartner, { company: `${T}번호`, biz_no: `1234567891${"-".repeat(20)}1` })).error).not.toBe("");
    expect(await rows("SELECT num FROM fone_partners WHERE company = ?", [`${T}번호`])).toHaveLength(0);
  });
  it("페이먼트에 들어가지 않는 긴 업체명은 새로 받지 않고, 예전부터 긴 이름은 그대로 고칠 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const long = T + "가".repeat(46 - T.length);
    expect((await send(savePartner, { company: long, no_biz: "1" })).error).toContain("45자까지");
    const n = await make(long);
    expect((await edit(n, { contact_name: "담당" })).msg).toContain("저장했습니다");
  });
  it("업체 담당자·전화도 페이먼트 칸(45자)까지만 새로 받고, 예전부터 긴 값은 그대로 두며, 페이먼트에는 들어갈 만큼만 채우고 알린다(점검 22)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}긴담당`, A("90817264")), long = "가".repeat(46), tel = "02-123-4567 ".repeat(5).trim();
    expect((await edit(n, { contact_name: long })).error).toContain("45자까지");
    expect((await edit(n, { contact_phone: tel })).error).toContain("45자까지");
    expect((await edit(n, { contact_hphone: tel })).error).toContain("45자까지");
    expect((await payeesOf(`${T}긴담당`)).payees[0]).toMatchObject({ cut: false });
    await exec("UPDATE fone_partners SET contact_name = ?, contact_phone = ? WHERE num = ?", [long, tel, n]);
    expect((await edit(n, { contact_hphone: "010-1234-5678" })).msg).toContain("저장했습니다");
    const p = (await payeesOf(`${T}긴담당`)).payees[0];
    expect(p).toMatchObject({ name: "가".repeat(45), cut: true });
    expect(p.phone.length).toBeLessThanOrEqual(45);
    const field = (cut: boolean) => renderToStaticMarkup(createElement(PayeeFields, { of: "가", name: p.name, phone: p.phone, bank: "", account: "", holder: "", cut, choices: [] }));
    expect(field(true)).toContain("앞부분만 채웠습니다");
    expect(field(false)).not.toContain("앞부분만");
  });
  it("이름이 함께 바뀌는 등록의 옛 계좌 글자 안에 이미 있는 번호가 들어 있어도 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const no = "1248100998";
    const n = await make(`${T}옮김`, A("161-6161-6161"), no), along = await make(`${T}옮김`, undefined, no);
    await exec("UPDATE fone_partners SET account_number = '신한 123456789012 홍길동 87654321' WHERE num = ?", [along]);
    await make(`${T}받는곳`, A("87654321"));
    expect((await edit(n, { company: `${T}받는곳` })).error).toContain("계좌번호와 같아");
  });
  it("확인된 계좌는 계좌번호로만 찾고, 전화의 + 와 전각 숫자로도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make(`${T}찾기`, { bank: "신한은행", account: "90817263", holder: "Studio54" });
    await exec("UPDATE fone_partners SET contact_phone = '+82 10 9081 5500' WHERE num = ?", [n]);
    const has = async (q: string) => (await listPartners({ q }, 0, 1000)).some((p) => p.num === n);
    expect(await has("726354")).toBe(false);
    expect(await has("9081-7263")).toBe(true);
    expect(await has("９０８１７２６３")).toBe(true);
    expect(await has("+82-10-9081-5500")).toBe(true);
    expect(await has("010-9081-5500")).toBe(false);
  });
  it("없는 쪽을 열어 마지막 쪽으로 옮겨도 열려 있던 양식은 그대로 연다", async (ctx) => {
    if (!up) return ctx.skip();
    const go = async (v: Record<string, string>) => PartnersPage({ searchParams: Promise.resolve({ page: "99999", ...v }) }).then(() => "", (e) => { if (e instanceof Moved) return e.url; throw e; });
    expect(await go({ new: "1" })).toContain("new=1");
    expect(await go({ edit: "5" })).toContain("edit=5");
  });
});

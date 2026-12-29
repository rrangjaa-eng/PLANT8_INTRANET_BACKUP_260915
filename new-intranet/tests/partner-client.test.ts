/**
 * 업체·클라이언트 등록의 규칙을 서버 동작 그대로 불러 본다: 비슷한 이름 묻기, 사업자등록번호, 사용 중지, 이름을 바꿀 때 함께 바뀌는 프로젝트,
 * 번호로 찾기, 목록의 건수와 눌러서 연 목록이 맞는지. 로그인은 시험 직원으로 바꿔 끼우고, 만든 자료는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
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
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, requireMgmt: async () => who.me, requireAdminTeam: async () => who.me, currentUser: async () => who.me }));

import { newOnceToken as newToken } from "@/lib/onceToken";
import { exec, one, pool, rows } from "@/lib/db";
import { dbUp } from "./dbUp";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";
import { CLIENT_VER, clientByCode, clientRenamePreview, countPartners, deletePartner, getClient, getPartner, listClients, listPartners, PARTNER_VER, partnerNames, partnerRenamePreview, stoppedPartnerNote } from "@/lib/repo/masters";
import { partnerAccounts, payeesOf, savePartnerAccount, usableAccount } from "@/lib/repo/accounts";
import { listPayments, paymentCounts } from "@/lib/repo/payments";
import { deleteProject, insertProject, listProjects, projectScope } from "@/lib/repo/projects";
import { removePartner, savePartner, togglePartner } from "@/app/(app)/partners/actions";
import { saveClient } from "@/app/(app)/clients/actions";
import { SIMILAR_OK, similarMark } from "@/lib/partnerRules";
import { likeStart } from "./likeStart";

const admin: Member = { neo_no: 0, neo_id: "__pc_admin", neo_name: "업체시험", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
const CO = "__pc가나다라";
const CODE = "__pc_code";
/** 검증 숫자가 맞는 시험 번호 */
const BIZ = "1234567891";
const BIZ2 = "2208162517";

/** 저장하고 돌아온 안내 글 */
async function send(act: (fd: FormData) => Promise<unknown>, v: Record<string, string>): Promise<{ msg: string; error: string }> {
  const fd = new FormData();
  fd.set("_once", newToken());
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  try { await act(fd); } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const p = new URL(e.url, "http://x").searchParams;
    return { msg: p.get("msg") ?? "", error: p.get("error") ?? "" };
  }
  throw new Error("이동하지 않음");
}
const numOf = async (company: string) => Number((await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ? ORDER BY num DESC LIMIT 1", [company]))?.num ?? 0);
/** 지금 내용의 지문으로 지운다 */
const drop = async (n: number) => deletePartner(n, verOf(await getPartner(n), PARTNER_VER));
const acc = (no: string) => ({ bank: "신한은행", account_no: no, holder: "예금" });
const clean = async () => {
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE pay_wirteid = '__pc_admin'");
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [likeStart("__pc")]);
  await exec("DELETE A FROM app_partner_info A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [likeStart("__pc")]);
  await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart("__pc")]);
  await exec("DELETE FROM fone_client WHERE partner_id LIKE ?", [likeStart("__pc")]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = '__pc_admin'");
};

let up = false;
const pros: number[] = [];
beforeAll(async () => {
  who.me = admin;
  up = await dbUp();
  if (up) await clean();
});
afterAll(async () => {
  if (up) {
    for (const n of pros) {
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE pro_num = ?", [n]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [n]);
      await exec("UPDATE fone_project SET confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [n]);
      await deleteProject(n);
    }
    await exec("DELETE FROM app_project_code_seq WHERE prefix = '95'");
    await clean();
  }
  await pool().end();
});

describe("업체 등록", () => {
  it("새 등록은 사업자등록번호나 「사업자 아님」이 있어야 하고, 번호가 틀리면 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(savePartner, { company: CO })).error).toContain("사업자등록번호를 입력해 주세요");
    expect((await send(savePartner, { company: CO, biz_no: "123-45-67890" })).error).toContain("맞지 않습니다");
    expect((await send(savePartner, { company: CO, biz_no: BIZ, no_biz: "1" })).error).toContain("체크를 해제해");
    expect((await send(savePartner, { company: CO, biz_no: "123-45-67891", ...acc("110-999-888777") })).msg).toContain("등록했습니다");
    expect((await getPartner(await numOf(CO)))?.biz_no).toBe(BIZ);
  });
  it("같은 번호가 다른 이름으로 있으면 막고, 같은 업체의 다른 계좌면 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(savePartner, { company: "__pc전혀다른곳", biz_no: BIZ })).error).toContain(`이미 「${CO}」`);
    expect((await send(savePartner, { company: CO, biz_no: BIZ, ...acc("110-999-111222") })).msg).toContain("등록했습니다");
    await drop(await numOf(CO));
  });
  it("같은 사업자의 다른 계좌 등록은 이름이 함께 바뀌고, 한 번호가 두 업체명에 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const ko = "__pc쌍둥이", neo = "__pc쌍둥이새이름", no = BIZ2;
    expect((await send(savePartner, { company: ko, biz_no: no, ...acc("110-777-000001") })).msg).toContain("등록했습니다");
    expect((await send(savePartner, { company: ko, biz_no: no, ...acc("110-777-000002") })).msg).toContain("등록했습니다");
    const n = await numOf(ko);
    // 미리 안내: 번호를 그대로 두면 다른 계좌 등록이 따라 바뀌고, 번호도 바꾸면 따라 바뀌지 않는 같은 이름의 다른 등록이 된다
    expect(await partnerRenamePreview((await getPartner(n))!)).toMatchObject({ twins: 0, accounts: [expect.any(Number)], apart: { twins: 1, accounts: [], moved: 0, locked: 0 } });
    const r = await send(savePartner, { num: String(n), company: neo, biz_no: no, ...acc("110-777-000002"), _ver: verOf((await getPartner(n))!, PARTNER_VER) });
    expect(r.msg).toContain("다른 계좌 등록 1건의 업체명도 함께");
    const left = await rows<{ num: number; company: string }>("SELECT P.num, P.company FROM fone_partners P JOIN app_partner_info I ON I.partner_num = P.num WHERE I.biz_no = ?", [no]);
    expect(left.map((x) => x.company)).toEqual([neo, neo]);
    for (const x of left) await drop(x.num);
  });
  it("함께 이름이 바뀌는 다른 계좌 등록도 그 이름에 이미 있는 계좌와 겹치면 막고, 계좌만 바꿔 겹치는 것도 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const ko = "__pc가람상사", neo = "__pc누리기획", bare = "__pc다온";
    for (const [company, no] of [[ko, "110-666-000001"], [ko, "110-666-000002"]])
      expect((await send(savePartner, { company, biz_no: BIZ2, ...acc(no) })).msg).toContain("등록했습니다");
    expect((await send(savePartner, { company: neo, no_biz: "1", ...acc("110-666-000001") })).msg).toContain("등록했습니다");
    const n = await numOf(ko);
    const save = async (v: Record<string, string>) => send(savePartner, { num: String(n), company: ko, biz_no: BIZ2, ...acc("110-666-000002"), _ver: verOf((await getPartner(n))!, PARTNER_VER), ...v });
    expect((await save({ company: neo })).error).toContain("계좌번호와 같아");
    expect((await save(acc("110-666-000001"))).error).toContain("같은 계좌번호로 이미");
    expect((await save({ company: bare, ...acc("110-666-000001") })).error).toContain("같은 계좌번호로 이미");
    // 번호가 다른 번호 안에 들어 있을 뿐이면 다른 계좌다. 한 칸에 섞여 있던 예전 글자는 그 안에 있는지 본다
    expect((await save(acc("666-000001"))).msg).toContain("저장했습니다");
    expect((await save(acc("110-666-000002"))).msg).toContain("저장했습니다");
    expect((await rows("SELECT num FROM fone_partners WHERE company = ?", [ko])).length).toBe(2);
    // 계좌를 비운 등록도 이미 있는 이름으로 따라가지 못한다
    const first = Number((await one<{ num: number }>("SELECT MIN(num) num FROM fone_partners WHERE company = ?", [ko]))!.num);
    await savePartnerAccount(first, { bank: "", account: "", holder: "" });
    expect((await save({ company: neo })).error).toContain("모두 입력되어 있지 않아");
    expect((await save({ contact_name: "담당" })).msg).toContain("저장했습니다");
    for (const x of await rows<{ num: number }>("SELECT num FROM fone_partners WHERE company IN (?, ?)", [ko, neo])) await drop(x.num);
  });
  it("비슷한 이름이 있으면 멈추고, 그 업체를 보고 확인했을 때만 등록한다", async (ctx) => {
    if (!up) return ctx.skip();
    const first = await numOf(CO);
    const v = { company: `(주)${CO} `, no_biz: "1" };
    expect((await send(savePartner, v)).error).toContain(`「${CO}」`);
    expect((await send(savePartner, { ...v, [SIMILAR_OK]: "1" })).error).toContain("비슷한 이름의 업체");
    expect((await send(savePartner, { ...v, [SIMILAR_OK]: similarMark([{ num: first, name: CO }]) })).msg).toContain("등록했습니다");
    await drop(await numOf(`(주)${CO}`));
  });
  it("계좌번호·사업자등록번호는 - 를 어떻게 적어도 찾고, 업체명 검색은 번호까지 걸리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await numOf(CO);
    for (const q of ["110999888777", "999-8887", "123-45-67891", "1234567891"])
      expect((await listPartners({ q }, 0, 1000)).map((p) => p.num), q).toContain(n);
    expect(await countPartners({ q: "110-999-888777" })).toBe(1);
  });
  it("입금 계좌 없는 업체만: 빈 칸이 있는 업체만 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(savePartner, { company: "__pc빈계좌", no_biz: "1" })).msg).toContain("페이먼트를 만들 수 없습니다");
    const list = (await listPartners({ noAcc: true }, 0, 100000)).map((p) => p.num);
    expect(list).toContain(await numOf("__pc빈계좌"));
    expect(list).not.toContain(await numOf(CO));
    expect(await countPartners({ noAcc: true })).toBe(list.length);
  });
  it("나눠 둔 계좌가 낡았으면(예전 인트라넷에서 바뀜) 지금 계좌로 거르고 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await numOf(CO);
    const raw = (await one<{ a: string }>("SELECT account_number a FROM fone_partners WHERE num = ?", [n]))!.a;
    const noAcc = async () => (await listPartners({ noAcc: true }, 0, 100000)).some((p) => p.num === n);
    try {
      await exec("UPDATE fone_partners SET account_number = '국민은행 123456-04-567890 새예금주' WHERE num = ?", [n]);
      expect((await listPartners({ q: "새예금주" }, 0, 1000)).map((p) => p.num)).toContain(n);
      expect((await listPartners({ q: "110999888777" }, 0, 1000)).map((p) => p.num)).not.toContain(n);
      const now = (await partnerAccounts([n])).get(n)!;
      expect(await noAcc()).toBe(!usableAccount(now));
      await exec("UPDATE fone_partners SET account_number = '계좌 확인중' WHERE num = ?", [n]);
      expect(await noAcc()).toBe(true);
    } finally {
      await exec("UPDATE fone_partners SET account_number = ? WHERE num = ?", [raw, n]);
    }
    expect(await noAcc()).toBe(false);
  });
  it("「사업자 아님」으로 등록한 업체는 표시와 번호를 함께 비울 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await numOf("__pc빈계좌");
    expect((await send(savePartner, { num: String(n), company: "__pc빈계좌", _ver: verOf((await getPartner(n))!, PARTNER_VER) })).error).toContain("사업자등록번호를 입력해 주세요");
  });
  it("적힌 사업자등록번호는 비울 수 없고, 연 뒤에 남이 번호를 고쳤으면 저장을 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await numOf(CO);
    const base = { num: String(n), company: CO, ...acc("110-999-888777"), _ver: verOf((await getPartner(n))!, PARTNER_VER) };
    expect((await send(savePartner, base)).error).toContain("사업자등록번호를 입력해 주세요");
    expect((await send(savePartner, { ...base, biz_no: BIZ2 })).msg).toContain("저장했습니다");
    expect((await send(savePartner, { ...base, biz_no: BIZ })).error).toBeTruthy();
    expect((await getPartner(n))?.biz_no).toBe(BIZ2);
  });
  it("사용 중지: 새 항목에서 고를 수 없고, 이미 적힌 항목은 그대로 쓰며 계좌도 남는다. 다시 사용하면 돌아온다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await numOf(CO);
    expect((await send(togglePartner, { num: String(n), stop: "1" })).msg).toContain("사용 중지했습니다");
    expect(await partnerNames(CO)).not.toContain(CO);
    expect(await partnerNames(CO, 30, true), "업체 등록 화면의 검색은 중지한 업체도 추천한다").toContain(CO);
    expect(await stoppedPartnerNote(CO)).toContain("사용 중지한 업체");
    expect(await stoppedPartnerNote(` ${CO}`)).toContain("사용 중지한 업체");
    expect(await stoppedPartnerNote(CO, CO)).toBe("");
    expect(await stoppedPartnerNote("__pc등록에 없는 이름")).toBe("");
    expect((await payeesOf(CO)).payees.map((p) => p.num)).toEqual([n]);
    expect((await send(togglePartner, { num: String(n), stop: "0" })).msg).toContain("다시 사용");
    expect(await stoppedPartnerNote(CO)).toBe("");
    expect(await partnerNames(CO)).toContain(CO);
  });
});

describe("클라이언트 이름 바꾸기와 건수", () => {
  const add = async (name: string, kor: string) => {
    const { id } = await insertProject({
      client: CODE, client_kor: kor, client_name: "", team: "기획실", subteam: "기획1팀", project_quotation: 0, start_date: "2095.03.05", end_date: "",
      project_place: "", project_target: "", project_name: name, po_gbn: "N", po_number: "", description: "", common_project: "team",
    }, admin.neo_id, null, "2095-03-01 09:00:00");
    pros.push(id);
    return id;
  };
  it("이름을 바꾸면 승인이 안 끝난 프로젝트는 새 이름으로, 끝난 것은 그대로 두고 몇 건인지 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(saveClient, { partner_name: "__pc고객하나", partner_id: CODE })).msg).toContain("등록했습니다");
    const id = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [CODE]))!.num);
    const [a, b, d] = [await add("__pc행사1", ""), await add("__pc행사2", ""), await add("__pc행사3", "")];
    await exec("UPDATE fone_project SET client_kor = '__pc옛이름' WHERE pro_num = ?", [b]); // 등록 때 이름이 달리 적힌 프로젝트
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [d]);
    const cur = (await getClient(id))!;
    expect(await clientRenamePreview(cur)).toEqual({ shared: false, open: 2, locked: 1 });
    const r = await send(saveClient, { num: String(id), partner_name: "__pc새고객", partner_id: CODE, _ver: verOf(cur, CLIENT_VER) });
    expect(r.msg).toContain("새 이름으로 2건");
    expect(r.msg).toContain("1건은 예전 이름 그대로");
    const kor = async (n: number) => (await one<{ k: string }>("SELECT client_kor k FROM fone_project WHERE pro_num = ?", [n]))?.k;
    expect([await kor(a), await kor(b), await kor(d)]).toEqual(["__pc새고객", "__pc새고객", "__pc고객하나"]);
    // 목록의 건수 = 눌러서 연 목록의 건수
    const row = (await listClients("__pc새고객", undefined, projectScope(admin)))[0];
    expect(Number(row.projects)).toBe(3);
    expect((await listProjects({ client_id: CODE, gyear: "all" }, admin, 0, 100)).total).toBe(3);
  });
  it("비슷한 이름·같은 이름의 클라이언트는 묻거나 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await send(saveClient, { partner_name: "__pc 새고객", partner_id: "__pc_x" })).error).toContain("이미 등록된 클라이언트");
    expect((await send(saveClient, { partner_name: "__pc새고객사", partner_id: "__pc_x" })).error).toContain("비슷한 이름의 클라이언트");
    expect((await send(saveClient, { partner_name: "__pc전혀다름", partner_id: CODE })).error).toContain("이미 「__pc새고객」");
    // 자기 자신이 먼저 걸려도 같은 코드의 다른 클라이언트를 놓치지 않고, 코드 끝 탭도 같은 코드로 본다
    await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES ('__pc딴이름', ?)", [`${CODE}\t`]);
    const mine = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ? ORDER BY num LIMIT 1", [CODE]))!.num);
    expect((await clientByCode(CODE, mine))?.partner_name).toBe("__pc딴이름");
    await exec("DELETE FROM fone_client WHERE partner_name = '__pc딴이름'");
  });
  it("페이먼트에 쓰인 업체는 지울 수 없고, 목록의 페이먼트 건수는 눌러서 연 목록과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, com_name, pay_wirteid, app_date) VALUES (?, ?, ?, NOW()), (?, ?, ?, NOW())", [pros[0], CO, admin.neo_id, pros[0], `${CO} `, admin.neo_id]);
    const count = await paymentCounts([CO, "__pc없는업체"], admin);
    expect([count(CO), count("__pc없는업체")]).toEqual([2, 0]);
    expect((await listPayments({ company: CO, gyear: "all" }, admin, 0, 100)).total).toBe(2);
    const r = await send(removePartner, { num: String(await numOf(CO)) });
    expect(r.error).toContain("페이먼트 2건에 사용 중이어서");
    expect(r.error).toContain("사용 중지");
    expect(await numOf(CO)).toBeGreaterThan(0);
  });
});

/**
 * 전체 찾기(불편-82, repo/search.ts): 찾는 칸·총 건수·「모두 보기」 주소와 열람 범위.
 * 시험 자료는 이름에 MARK 를 넣고 끝에 지운다. 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { anyOf } from "@/lib/sort";
import { listCardUses } from "@/lib/repo/cards";
import { listPayments } from "@/lib/repo/payments";
import { listProjects } from "@/lib/repo/projects";
import { SEARCH_EACH, searchable, searchAll } from "@/lib/repo/search";
import { likeStart } from "./likeStart";

const MARK = "__t찾기82";
const MONEY = 918273645;
const m = (o: Partial<Member>): Member => ({ neo_no: 0, neo_id: "__t82x", neo_name: "시험", neo_team: "기획실", neo_subteam: "__t팀A", neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
const admin = m({ neo_id: "__t82adm", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" });
const mine = m({ neo_id: "__t82a" });
const other = m({ neo_id: "__t82b", neo_subteam: "__t팀B" });

let up = false;
let pro = 0, pay = 0;
const clear = async () => {
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE pay_wirteid LIKE ?", [likeStart("__t82")]);
  await exec("DELETE FROM CARD_USED WHERE writeID LIKE ?", [likeStart("__t82")]);
  await exec("DELETE FROM fone_project WHERE writeid LIKE ?", [likeStart("__t82")]);
  await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart("__t찾기82")]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await clear();
  const addPro = async (name: string, client = "") =>
    (await exec("INSERT INTO fone_project (project_name, client_kor, writeid, subteam, common_project, project_date) VALUES (?, ?, '__t82a', '__t팀A', 'team', '2019.01.01')", [name, client])).insertId;
  pro = await addPro(`[98765] ${MARK} 행사`);
  await addPro("[98766] 다른 이름", `${MARK}클라이언트`);
  pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid) VALUES (?, '', ?, '918,273,645', '__t82a')", [pro, `${MARK} 업체`])).insertId;
  for (let i = 0; i < SEARCH_EACH + 2; i++)
    await exec("INSERT INTO CARD_USED (neo_subteam, writeID, gubun, used_name, used_reason, used_remark, used_money, used_date) VALUES ('__t팀A', '__t82a', '접대비', '홍길동82', ?, '', ?, '2019.01.01')", [`${MARK} 식당`, i ? 1000 : MONEY]);
  await exec("INSERT INTO fone_partners (company, contact_name, account_number) VALUES (?, '담당', '신한 110-000-000000 예금주')", [`${MARK} 업체`]);
});
afterAll(async () => {
  if (up) await clear();
  await pool().end();
});
const find = async (q: string, me: Member) => (await searchAll(q, me))!;

describe("찾는 말", () => {
  it("빈칸을 빼고 두 글자 미만이면 찾지 않는다", async () => {
    expect([searchable(""), searchable(" 가 "), searchable("가 나"), searchable("26")]).toEqual([false, false, true, true]);
    expect(await searchAll("가", admin)).toBeNull();
  });
  it("찾을 칸이 하나도 없으면 전부가 아니라 한 건도 나오지 않는 조건", () => {
    expect(anyOf([null])).toEqual({ sql: "1=0", params: [] });
  });
});

describe("찾기 결과 (로컬 DB)", () => {
  it("이름으로: 네 묶음에서 찾고, 10건까지만 보이고 총 건수는 전체", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await find("__T 찾기82", mine); // 띄어쓰기·대소문자 무시
    expect(r.projects.total).toBe(2); // 행사명 하나, 클라이언트 하나
    expect(r.payments.list.map((p) => Number(p.num))).toEqual([pay]);
    expect(r.partners.total).toBe(1);
    expect(r.cards.total).toBe(SEARCH_EACH + 2);
    expect(r.cards.list.length).toBe(SEARCH_EACH);
    expect(JSON.stringify(r.partners.list)).not.toContain("110-000"); // 업체 결과에 계좌를 싣지 않는다
  });
  it("프로젝트: 클라이언트 담당자·PO 번호·장소로도, 낱말 차례가 달라도 찾는다. 「모두 보기」로 연 목록도 같다(D-01)", async (ctx) => {
    if (!up) return ctx.skip();
    const ids: number[] = [];
    for (const [i, name] of ["신차 발표회", "정기 모임"].entries()) ids.push((await exec(
      "INSERT INTO fone_project (project_name, client_kor, client_name, po_number, project_place, writeid, subteam, common_project, project_date) VALUES (?, ?, ?, ?, ?, '__t82a', '__t팀A', 'team', '2019.01.01')",
      [`[9877${i}] ${MARK} ${name}`, `__t가나다${i}`, i ? "__t시험담당 과장" : "__t시험담당 대리", `__tPO-82-01${i}`, `__t시험홀 ${i}층`])).insertId);
    const [a, b] = ids;
    const nums = async (q: string, me = mine) => (await find(q, me)).projects.list.map((p) => Number(p.pro_num)).sort((x, y) => x - y);
    expect(await nums("__t시험담당")).toEqual([a, b]);
    expect(await nums("__t시험담당 과장")).toEqual([b]);
    expect(await nums("po-82-010")).toEqual([a]);
    expect(await nums("__t시험홀")).toEqual([a, b]);
    expect(await nums("__t가나다0 신차")).toEqual([a]);
    expect(await nums(`발표회 ${MARK}  신차`)).toEqual([a]);
    expect(await nums("__t시험홀 과장 정기")).toEqual([b]); // 낱말마다 다른 칸에서 맞아도 된다
    expect(await nums("신차 __t시험담당 과장")).toEqual([]); // 낱말은 모두 맞아야 한다
    expect(await nums("__t시험담당", other)).toEqual([]); // 볼 수 있는 것만
    const r = await find("__t시험홀 과장", mine), q = new URLSearchParams(r.projects.href.split("?")[1]);
    expect((await listProjects({ gyear: q.get("gyear")!, any: q.get("any")! }, mine, 0, 50)).list.map((p) => p.pro_num)).toEqual([b]);
    await exec("DELETE FROM fone_project WHERE pro_num IN (?)", [[a, b]]);
  });
  it("계좌번호 일부로는 업체를 찾을 수 없다(아직 나누지 못한 옛 계좌 한 줄도). 예금주로는 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_partners SET account_number = '신한 110-987-654321 예금주찾기82' WHERE company = ?", [`${MARK} 업체`]);
    for (const q of ["110-987", "987-654321", "신한 110-987", "110"]) expect((await find(q, admin)).partners.list.map((p) => p.company), q).not.toContain(`${MARK} 업체`);
    // 저절로 나눈 예금주 칸에 못 나눈 계좌번호가 섞여 있어도 같다. 사람이 확인한 예금주면 숫자로도 찾는다
    const num = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [`${MARK} 업체`]))!.num;
    const hold = (sure: number) => exec("REPLACE INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, updated_at) SELECT num, '', '', '3333-01-7654321 카카오', account_number, ?, '2026-12-28 00:00:00' FROM fone_partners WHERE num = ?", [sure, num]);
    const hit = async (q: string) => (await find(q, admin)).partners.list.some((p) => p.company === `${MARK} 업체`);
    await hold(0);
    expect([await hit("3333-01"), await hit("카카오")]).toEqual([false, true]);
    await hold(1);
    expect(await hit("3333-01")).toBe(true);
    await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [num]);
    // 숫자 없는 말이면 옛 한 줄에서도 예금주를 찾는다
    await exec("UPDATE fone_partners SET account_number = '신한 110-987-654321 홍길동찾기' WHERE company = ?", [`${MARK} 업체`]);
    expect((await find("홍길동찾기", admin)).partners.list.map((p) => p.company)).toContain(`${MARK} 업체`);
  });
  it("「내 등록」 법인카드: 이름이 같은 다른 직원이 있으면 내가 등록한 것만 내 것이다", async (ctx) => {
    if (!up) return ctx.skip();
    const name = "홍길동82";
    const me = m({ neo_id: "__t82me", neo_name: name });
    const count = async () => (await listCardUses({ year: "all", mine: true, any: MARK }, me, 0, 1)).total;
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__t82")]);
    try {
      expect(await count()).toBe(SEARCH_EACH + 2); // 사용자 이름이 나
      await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES ('__t82twin', ?, '기획실', '__t팀A', '', 1)", [name]);
      expect(await count()).toBe(0);
    } finally {
      await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__t82")]);
    }
  });
  it("프로젝트 번호·금액·P.NO·사용자로", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await find("98765", mine)).projects.list.map((p) => p.pro_num)).toEqual([pro]);
    for (const q of [String(MONEY), "918,273,645", "918,273,645원"]) {
      const r = await find(q, mine);
      expect([r.payments.total, r.cards.total], q).toEqual([1, 1]);
    }
    for (const q of [`P.NO ${pay}`, `#${pay}`]) expect((await find(q, mine)).payments.list.map((p) => Number(p.num)), q).toEqual([pay]);
    // 숫자가 섞인 말은 P.NO 로 읽지 않는다
    expect((await find(`${pay} 없는말`, mine)).payments.total).toBe(0);
    expect((await find("길동82", mine)).cards.total).toBe(SEARCH_EACH + 2);
  });
  it("다른 팀 직원에게는 남의 팀 프로젝트·페이먼트·법인카드가 나오지 않고 건수에도 들지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const q of [MARK, "98765", String(MONEY), `P.NO ${pay}`, "홍길동82"]) {
      const r = await find(q, other);
      expect([r.projects.total, r.payments.total, r.cards.total], q).toEqual([0, 0, 0]);
      expect([...r.projects.list, ...r.payments.list, ...r.cards.list], q).toEqual([]);
    }
    // 같은 팀 다른 직원: 프로젝트는 보이고, 남이 올린 페이먼트는 보이지 않는다(목록과 같은 규칙)
    const mate = await find(MARK, m({ neo_id: "__t82c" }));
    expect([mate.projects.total, mate.payments.total]).toEqual([2, 0]);
    const all = await find(MARK, admin);
    expect([all.projects.total, all.payments.total, all.cards.total]).toEqual([2, 1, SEARCH_EACH + 2]);
  });
  it("「모두 보기」 주소의 조건으로 연 목록과 건수가 같고, 다른 검색 조건과 함께 걸린다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await find(MARK, admin);
    const q = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(q(r.projects.href)).toEqual({ gyear: "all", any: MARK });
    expect((await listProjects(q(r.projects.href), admin, 0, 1)).total).toBe(r.projects.total);
    expect((await listPayments(q(r.payments.href), admin, 0, 1)).total).toBe(r.payments.total);
    expect((await listCardUses(q(r.cards.href), admin, 0, 1)).total).toBe(r.cards.total);
    expect((await listCardUses({ any: MARK, money: String(MONEY) }, admin, 0, 1)).total).toBe(1);
    expect((await listProjects({ gyear: "all", any: MARK, client: MARK }, admin, 0, 1)).total).toBe(1);
  });
});

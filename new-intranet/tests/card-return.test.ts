/**
 * 법인카드 사용: 영수증마다 사용일·사용자를 따로 적기, 미리 채울 카드, 「내 행사 아님」으로 돌려보내기.
 * DB 시험은 로컬 DB에 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { isOrphanCardLine, lockLineForEdit } from "@/lib/repo/lineLock";
import { deleteLine, getLine } from "@/lib/repo/lines";
import type { Member } from "@/lib/roles";
import { CARD_USER_ETC, cardUserName, cardUserPick } from "@/lib/cardKinds";
import { canReturnCardUse } from "@/lib/rules";
import { verOf } from "@/lib/ver";
import { CARD_VER, cardUserNames, deleteCardUse, getCardReturn, getCardUse, insertCardUses, lastCardOf, listCardUses, returnCardUse, updateCardUse, type CardUseInput } from "@/lib/repo/cards";

const T = "__t_ret";
const base: Member = { neo_no: 0, neo_id: "", neo_name: "", neo_team: "기획실", neo_subteam: "__t팀가", neo_manager: "", neo_auth: 1, neo_mail: null };
const owner: Member = { ...base, neo_id: `${T}_owner`, neo_name: "프로젝트등록자" };
const user: Member = { ...base, neo_id: `${T}_user`, neo_name: "카드등록자", neo_subteam: "__t팀나" };
const other: Member = { ...base, neo_id: `${T}_other`, neo_name: "다른사람" };

describe("사용자 고르기", () => {
  const names = ["김하나", "이두리"];
  it("직원이면 고른 이름, 아니면 외부 사람으로 열린다", () => {
    expect(cardUserPick("김 하나", names)).toEqual({ pick: "김하나", typed: "" });
    expect(cardUserPick("박외부", names)).toEqual({ pick: CARD_USER_ETC, typed: "박외부" });
    expect(cardUserPick(null, names)).toEqual({ pick: "", typed: "" });
  });
  it("목록에 없는 값은 받지 않고, 직접 적은 이름이 직원이면 목록 이름으로 맞춘다", () => {
    expect(cardUserName("이두리", "", names)).toBe("이두리");
    expect(cardUserName("없는이름", "", names)).toBe("");
    expect(cardUserName("", "박외부", names)).toBe("");
    expect(cardUserName(CARD_USER_ETC, "박외부", names)).toBe("박외부");
    expect(cardUserName(CARD_USER_ETC, " 이 두리 ", names)).toBe("이두리");
    expect(cardUserName(CARD_USER_ETC, "", names)).toBe("");
  });
});

describe("「내 행사 아님」 규칙", () => {
  const p = { writeid: owner.neo_id, confirm_admin: null, confirm_ceo: null };
  it("프로젝트 등록자가 남이 붙인 것만, 관리팀·대표 승인 전까지", () => {
    expect(canReturnCardUse(owner, { writeID: user.neo_id }, p)).toBe(true);
    expect(canReturnCardUse(owner, { writeID: owner.neo_id }, p)).toBe(false);
    expect(canReturnCardUse(other, { writeID: user.neo_id }, p)).toBe(false);
    expect(canReturnCardUse(owner, { writeID: user.neo_id }, { ...p, confirm_admin: "Y" })).toBe(false);
    expect(canReturnCardUse(owner, { writeID: user.neo_id }, null)).toBe(false);
  });
});

describe("영수증마다 따로 저장·돌려보내기 (로컬 DB)", () => {
  let up = false;
  const pros: number[] = [];
  let v: CardUseInput;
  const item = { used_date: "2026.11.20", used_name: "카드등록자", reason: "식대", money: 30000, remark: "" };
  const lines = (n: number) => rows<{ pro_num: number; e: number; w: string }>("SELECT pro_num, quo_execute e, writeID w FROM QUOTATION_LINE WHERE card_num = ?", [n]);
  const cleanup = async () => {
    await exec("DELETE L FROM QUOTATION_LINE L JOIN CARD_USED C ON C.num = L.card_num WHERE C.writeID LIKE ?", [`${T}%`]);
    await exec("DELETE L FROM QUOTATION_LINE L JOIN fone_project P ON P.pro_num = L.pro_num WHERE P.writeid LIKE ?", [`${T}%`]);
    await exec("DELETE R FROM app_card_return R JOIN CARD_USED C ON C.num = R.card_use_num WHERE C.writeID LIKE ?", [`${T}%`]);
    await exec("DELETE FROM CARD_USED WHERE writeID LIKE ?", [`${T}%`]);
    await exec("DELETE FROM fone_project WHERE writeid LIKE ?", [`${T}%`]);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
  };
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    await cleanup();
    await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t카드', ?)", [T]);
    for (const n of ["가", "나"])
      pros.push((await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, ?, 'team', '2026.11.20')", [`${T}${n}`, owner.neo_id, `__t팀${n}`])).insertId);
    const c = (await one<{ cate1: string; cate2: number }>("SELECT CATE_NUM cate1, NUM cate2 FROM REPORT_CATEGORY2 B WHERE EXISTS (SELECT 1 FROM REPORT_CATEGORY1 A WHERE A.cate_num = B.CATE_NUM) LIMIT 1"))!;
    v = { cate1: Number(c.cate1), cate2: Number(c.cate2), cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "__t팀나", card_gbn: T, event_num: pros[0], event_tit: `${T}가`, event_date: "2026.11.20", writer: user.neo_name };
  });
  afterAll(async () => { if (up) await cleanup(); await pool().end(); });

  it("한 번에 등록해도 사용일·사용자가 줄마다 따로 저장되고, 지난번 쓴 카드를 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await lastCardOf(user.neo_id)).toBeNull();
    const ids = await insertCardUses(v, [item, { ...item, used_date: "2026.11.21", used_name: "외부사람", reason: "택시" }], user);
    const got = await Promise.all(ids.map((n) => getCardUse(n)));
    expect(got.map((c) => [c?.used_date, c?.used_name, c?.used_reason])).toEqual([["2026.11.20", "카드등록자", "식대"], ["2026.11.21", "외부사람", "택시"]]);
    expect(await lastCardOf(user.neo_id)).toBe(T);
    for (const n of ids) await deleteCardUse(n);
  });

  it("돌려보내면 견적 항목이 빠지고, 등록한 사람이 다시 고르면 새 프로젝트에 항목이 생긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses(v, [item], user);
    const seen = verOf(await getCardUse(n), CARD_VER);
    await expect(returnCardUse(n, pros[0], other)).rejects.toThrow("프로젝트 등록자만");
    expect(await lines(n)).toHaveLength(1);
    // 변경 기록이 실패하면 아무것도 바뀌지 않는다
    await expect(returnCardUse(n, pros[0], owner, async () => { throw new Error("기록 실패"); })).rejects.toThrow("기록 실패");
    expect((await getCardUse(n))?.event_num).toBe(pros[0]);

    await returnCardUse(n, pros[0], owner);
    const c = await getCardUse(n);
    expect([c?.event_num, c?.event_tit]).toEqual([null, `${T}가`]);
    expect(await lines(n)).toEqual([]);
    expect(await getCardReturn(n)).toMatchObject({ pro_num: pros[0], returned_by: owner.neo_name });
    // 이미 뗀 것은 다시 떼지 않고, 떼기 전에 열어 둔 수정 화면의 저장도 막는다
    await expect(returnCardUse(n, pros[0], owner)).rejects.toThrow("그사이");
    await expect(updateCardUse(n, seen, v, item, user)).rejects.toThrow();

    expect((await listCardUses({ returned: "1" }, user, 0, 10)).list.map((x) => [x.num, x.returned_by, x.returned_from])).toEqual([[n, owner.neo_name, `${T}가`]]);
    expect((await listCardUses({ returned: "1" }, owner, 0, 10)).total).toBe(0);

    await updateCardUse(n, verOf(c, CARD_VER), { ...v, event_num: pros[1], event_tit: `${T}나` }, { ...item, money: 31000 }, user);
    expect(await lines(n)).toEqual([{ pro_num: pros[1], e: 31000, w: user.neo_id }]);
    expect(await getCardReturn(n)).toBeUndefined();
    // 다시 고쳐도 항목은 하나
    await updateCardUse(n, verOf(await getCardUse(n), CARD_VER), { ...v, event_num: pros[1], event_tit: `${T}나` }, { ...item, money: 32000 }, user);
    expect((await lines(n)).map((l) => l.e)).toEqual([32000]);
  });

  it("돌아온 내역을 지우면 표시도 지우고, 승인이 끝난 프로젝트에서는 떼지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = await insertCardUses(v, [item, item], user);
    await returnCardUse(a, pros[0], owner);
    expect(await deleteCardUse(a, user)).toBe(true);
    expect(await getCardReturn(a)).toBeUndefined();
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pros[0]]);
    await expect(returnCardUse(b, pros[0], owner)).rejects.toThrow("승인");
    expect(await lines(b)).toHaveLength(1);
  });

  it("팀장 승인 뒤 카드 사용을 붙이고·고치고·옮기고·지우고·돌려보내면 팀장 승인이 풀린다. 메모만 고치면 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const admin: Member = { ...base, neo_id: `${T}_admin`, neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" };
    const approve = () => exec(`UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num IN (?, ?)`, pros);
    const leader = async () => (await rows<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num IN (?, ?) ORDER BY pro_num", pros)).map((r) => r.k).join("");
    const ver = async (n: number) => verOf(await getCardUse(n), CARD_VER);
    let told = false;
    const note = async (_c: unknown, _b: unknown, reopened: boolean) => { told = reopened; };
    await approve();
    const [n] = await insertCardUses(v, [item], user, note);
    expect([await leader(), told]).toEqual(["NY", true]);
    await approve();
    await updateCardUse(n, await ver(n), v, { ...item, remark: "메모" }, admin, note);
    expect([await leader(), told]).toEqual(["YY", false]);
    await updateCardUse(n, await ver(n), v, { ...item, money: 31000 }, admin, note);
    expect([await leader(), told]).toEqual(["NY", true]);
    // 항목이 지워져 있던 내역은 메모만 고쳐도 항목이 다시 생겨 실행가가 는다
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ?", [n]);
    await approve();
    await updateCardUse(n, await ver(n), v, { ...item, money: 31000, remark: "메모2" }, admin, note);
    expect([(await lines(n)).length, await leader(), told]).toEqual([1, "NY", true]);
    await approve();
    await updateCardUse(n, await ver(n), { ...v, event_num: pros[1] }, { ...item, money: 31000 }, admin, note);
    expect([await leader(), told]).toEqual(["NN", true]);
    await approve();
    await returnCardUse(n, pros[1], owner, note);
    expect([await leader(), told]).toEqual(["YN", true]);
    const [m] = await insertCardUses(v, [item], user);
    await approve();
    expect(await deleteCardUse(m, admin, note)).toBe(true);
    expect([await leader(), told]).toEqual(["NY", true]);
    const log = await rows<{ reason: string }>("SELECT reason FROM app_approval_log WHERE target = 'project' AND pro_num IN (?, ?) AND action = 'reopen' ORDER BY id", pros);
    expect(new Set(log.map((l) => l.reason))).toEqual(new Set(["법인카드 사용 추가", "법인카드 사용 수정", "법인카드 사용 내 행사 아님", "법인카드 사용 삭제"]));
    await exec("DELETE FROM app_approval_log WHERE pro_num IN (?, ?)", pros);
    await deleteCardUse(n);
  });

  it("지울 견적 항목이 없던 내역을 지우거나 돌려보내면 팀장 승인을 풀지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const leader = async () => (await one<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num = ?", [pros[1]]))?.k;
    let told = true;
    const note = async (_c: unknown, _b: unknown, reopened: boolean) => { told = reopened; };
    const ids = await insertCardUses({ ...v, event_num: pros[1] }, [item, item], user);
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num IN (?, ?)", ids);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pros[1]]);
    await returnCardUse(ids[0], pros[1], owner, note);
    expect([await leader(), told]).toEqual(["Y", false]);
    told = true;
    await deleteCardUse(ids[1], { ...base, neo_id: `${T}_admin`, neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" }, note);
    expect([await leader(), told]).toEqual(["Y", false]);
    await deleteCardUse(ids[0]);
  });

  it("항목이 없던 프로젝트에서 옮기면, 견적이 그대로인 원래 프로젝트의 팀장 승인은 두고 새 프로젝트만 푼다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses({ ...v, event_num: pros[1] }, [item], user);
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ?", [n]);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num IN (?, ?)", pros);
    await updateCardUse(n, verOf(await getCardUse(n), CARD_VER), v, item, { ...base, neo_id: `${T}_admin`, neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" });
    const k = async (p: number) => (await one<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num = ?", [p]))?.k;
    expect([(await k(pros[0])) === "Y", await k(pros[1])]).toEqual([false, "Y"]);
    await exec("UPDATE fone_project SET confirm_manager = 'N', confirm_kuckjang = 'N' WHERE pro_num IN (?, ?)", pros);
    await exec("DELETE FROM app_approval_log WHERE pro_num IN (?, ?)", pros);
    await deleteCardUse(n);
  });

  it("다른 프로젝트에 같은 카드 번호로 남은 옛 항목은 건드리지 않고, 그 견적에서 관리팀이 지울 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET confirm_manager = 'N', confirm_kuckjang = 'N', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num IN (?, ?)", pros);
    const at1 = { ...v, event_num: pros[1] };
    const stray = async (n: number) => {
      const r = await exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, quo_execute, card_num, pay_status) VALUES (?, ?, 777, ?, '법카사용')", [user.neo_id, pros[0], n]);
      return (await getLine(r.insertId))!;
    };
    const kept = async (n: number) => (await lines(n)).filter((l) => l.pro_num === pros[0]).map((l) => Number(l.e));
    // 고치기·돌려보내기·지우기 모두 카드가 붙은 프로젝트의 항목만 바꾼다. 남은 항목의 프로젝트는 그사이 승인이 끝났다
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pros[0]]);
    const [a, b] = await insertCardUses(at1, [item, item], user);
    const old = [await stray(a), await stray(b)];
    await updateCardUse(a, verOf(await getCardUse(a), CARD_VER), at1, { ...item, money: 5 }, user);
    expect((await lines(a)).map((l) => [l.pro_num, Number(l.e)]).sort()).toEqual([[pros[0], 777], [pros[1], 5]].sort());
    await returnCardUse(a, pros[1], owner);
    await deleteCardUse(b, user);
    expect([await kept(a), await kept(b)]).toEqual([[777], [777]]);
    expect(await Promise.all(old.map((l) => isOrphanCardLine(l)))).toEqual([true, true]);
    const drop = (l: (typeof old)[0], mgmt: boolean) => tx(async (c) => deleteLine(await lockLineForEdit(l, c, { forDelete: true, mayDropOrphanCard: mgmt }), c));
    await expect(drop(old[0], true)).rejects.toThrow("승인");
    await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [pros[0]]);
    await expect(drop(old[1], false)).rejects.toThrow();
    await drop(old[1], true);
    expect(await lines(b)).toEqual([]);
    // 남은 항목이 있는 프로젝트로 옮기면 그 항목이 짝이 된다: 같은 사용이 두 번 더해지지 않는다
    await updateCardUse(a, verOf(await getCardUse(a), CARD_VER), v, { ...item, money: 9 }, user);
    expect((await lines(a)).map((l) => [l.pro_num, Number(l.e)])).toEqual([[pros[0], 9]]);
    const mine = (await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE card_num = ?", [a]))[0].num;
    expect(await isOrphanCardLine((await getLine(mine))!)).toBe(false);
    await deleteCardUse(a);
  });

  it("고르는 이름은 로그인할 수 있는 직원뿐이다", async (ctx) => {
    if (!up) return ctx.skip();
    const names = await cardUserNames();
    const off = await rows<{ n: string }>("SELECT neo_name n FROM fone_member GROUP BY neo_name HAVING MAX(COALESCE(neo_auth, 1)) = 0");
    expect(names.length).toBeGreaterThan(0);
    expect(names.some((x) => off.some((o) => o.n === x))).toBe(false);
  });
});

/* 화면: 저장한 뒤 보던 목록으로 돌아가고, 공통 사용일·사용자 칸이 다시 생기지 않는다 */
describe("등록 화면", async () => {
  const fs = await import("node:fs");
  const read = (f: string) => fs.readFileSync(`src/app/(app)/cards/${f}`, "utf8");
  it("목록 주소(back)를 넘기고 저장한 뒤 그 주소로 간다", () => {
    expect(read("page.tsx")).toMatch(/\/cards\/new\$\{qs\(\{[^}]*back/);
    expect(read("actions.ts")).not.toMatch(/`\/cards\?/);
  });
  it("사용일·사용자 칸은 줄 부품에만 있다", () => {
    expect(read("CardForm.tsx")).not.toMatch(/name="used_(date|name)"/);
    expect(read("CardItems.tsx")).toMatch(/name="used_date"/);
  });
});

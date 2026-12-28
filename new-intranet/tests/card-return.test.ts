/**
 * 법인카드 사용: 영수증마다 사용일·사용자를 따로 적기, 미리 채울 카드, 「내 행사 아님」으로 돌려보내기.
 * DB 시험은 로컬 DB에 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { isOrphanCardLine, lockLineForEdit } from "@/lib/repo/lineLock";
import { deleteLine, getLine, LINE_DELETE_VER } from "@/lib/repo/lines";
import { NOT_SEEN } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";
import { CARD_USER_ETC, cardUserName, cardUserPick } from "@/lib/cardKinds";
import { canReturnCardUse } from "@/lib/rules";
import { verOf } from "@/lib/ver";
import { CARD_VER, cardDeleteSeen, cardUserNames, cardUsesForProject, deleteCardUse, getCardReturn, getCardUse, insertCardUses, lastCardOf, listCardUses, returnCardUse, updateCardUse, type CardUseInput } from "@/lib/repo/cards";

const T = "__t_ret";
/** LIKE 에서 「_」는 아무 글자 하나라, 그대로 쓰면 이름이 비슷한 남의 자료까지 지운다 */
const LIKE_T = `${T.replace(/_/g, "\\_")}%`;
const base: Member = { neo_no: 0, neo_id: "", neo_name: "", neo_team: "기획실", neo_subteam: "__t팀가", neo_manager: "", neo_auth: 1, neo_mail: null };
const owner: Member = { ...base, neo_id: `${T}_owner`, neo_name: "프로젝트등록자" };
const user: Member = { ...base, neo_id: `${T}_user`, neo_name: "카드등록자", neo_subteam: "__t팀나" };
const other: Member = { ...base, neo_id: `${T}_other`, neo_name: "다른사람" };
const ver = async (n: number) => verOf(await getCardUse(n), CARD_VER);
/** 삭제 단추가 보내는 지문: 내역과 딸린 견적 항목 */
const delVer = async (n: number) => (await cardDeleteSeen([(await getCardUse(n))!])).get(n)!;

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
    await exec("DELETE L FROM QUOTATION_LINE L JOIN CARD_USED C ON C.num = L.card_num WHERE C.writeID LIKE ?", [LIKE_T]);
    await exec("DELETE L FROM QUOTATION_LINE L JOIN fone_project P ON P.pro_num = L.pro_num WHERE P.writeid LIKE ?", [LIKE_T]);
    await exec("DELETE R FROM app_card_return R JOIN CARD_USED C ON C.num = R.card_use_num WHERE C.writeID LIKE ?", [LIKE_T]);
    await exec("DELETE FROM CARD_USED WHERE writeID LIKE ?", [LIKE_T]);
    await exec("DELETE FROM fone_project WHERE writeid LIKE ?", [LIKE_T]);
    await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [LIKE_T]);
  };
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    await cleanup();
    await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__t카드', ?)", [T]);
    // 카드에 적는 팀은 로그인할 수 있는 직원이 있는 팀이어야 한다(repo/teamGate)
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, ?, '', 1)", [user.neo_id, user.neo_name, user.neo_team, user.neo_subteam]);
    for (const n of ["가", "나"])
      pros.push((await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date) VALUES (?, ?, ?, 'common', '2026.11.20')", [`${T}${n}`, owner.neo_id, `__t팀${n}`])).insertId);
    const c = (await one<{ cate1: string; cate2: number }>("SELECT CATE_NUM cate1, NUM cate2 FROM REPORT_CATEGORY2 B WHERE EXISTS (SELECT 1 FROM REPORT_CATEGORY1 A WHERE A.cate_num = B.CATE_NUM) LIMIT 1"))!;
    v = { cate1: Number(c.cate1), cate2: Number(c.cate2), cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "__t팀나", card_gbn: T, event_num: pros[0], writer: user.neo_name };
  });
  afterAll(async () => { if (up) await cleanup(); await pool().end(); });

  it("한 번에 등록해도 사용일·사용자가 줄마다 따로 저장되고, 지난번 쓴 카드를 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await lastCardOf(user.neo_id)).toBeNull();
    const ids = await insertCardUses(v, [item, { ...item, used_date: "2026.11.21", used_name: "외부사람", reason: "택시" }], user);
    const got = await Promise.all(ids.map((n) => getCardUse(n)));
    expect(got.map((c) => [c?.used_date, c?.used_name, c?.used_reason])).toEqual([["2026.11.20", "카드등록자", "식대"], ["2026.11.21", "외부사람", "택시"]]);
    expect(await lastCardOf(user.neo_id)).toBe(T);
    for (const n of ids) await deleteCardUse(n, await delVer(n));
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

    await updateCardUse(n, verOf(c, CARD_VER), { ...v, event_num: pros[1] }, { ...item, money: 31000 }, user);
    expect(await lines(n)).toEqual([{ pro_num: pros[1], e: 31000, w: user.neo_id }]);
    expect(await getCardReturn(n)).toBeUndefined();
    // 다시 고쳐도 항목은 하나
    await updateCardUse(n, verOf(await getCardUse(n), CARD_VER), { ...v, event_num: pros[1] }, { ...item, money: 32000 }, user);
    expect((await lines(n)).map((l) => l.e)).toEqual([32000]);
  });

  it("돌아온 내역을 지우면 표시도 지우고, 승인이 끝난 프로젝트에서는 떼지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = await insertCardUses(v, [item, item], user);
    await returnCardUse(a, pros[0], owner);
    expect(await deleteCardUse(a, await delVer(a), user)).toBe(true);
    expect(await getCardReturn(a)).toBeUndefined();
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pros[0]]);
    await expect(returnCardUse(b, pros[0], owner)).rejects.toThrow("승인");
    expect(await lines(b)).toHaveLength(1);
  });

  it("팀장 승인은 직원이 프로젝트에 새로 붙여 실행가가 바뀐 때만 풀린다(사용자 결정 2026-12-28)", async (ctx) => {
    if (!up) return ctx.skip();
    const admin: Member = { ...base, neo_id: `${T}_admin`, neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" };
    const approve = () => exec(`UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num IN (?, ?)`, pros);
    const leader = async () => (await rows<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num IN (?, ?) ORDER BY pro_num", pros)).map((r) => r.k).join("");
    let told = false;
    const note = async (_c: unknown, _b: unknown, r: { reopened: boolean }) => { told = r.reopened; };
    const to1 = { ...v, event_num: pros[1] };
    // 직원의 새 등록만 푼다
    await approve();
    const [n] = await insertCardUses(v, [item], user, note);
    expect([await leader(), told]).toEqual(["NY", true]);
    // 관리팀: 등록·금액 수정·다른 프로젝트로 옮기기·삭제 모두 그대로
    await approve();
    const [m] = await insertCardUses(v, [item], admin, note);
    expect([await leader(), told]).toEqual(["YY", false]);
    await updateCardUse(n, await ver(n), v, { ...item, money: 31000 }, admin, note);
    expect([await leader(), told]).toEqual(["YY", false]);
    await updateCardUse(n, await ver(n), to1, { ...item, money: 31000 }, admin, note);
    expect([(await lines(n)).map((l) => l.pro_num), await leader(), told]).toEqual([[pros[1]], "YY", false]);
    expect(await deleteCardUse(m, await delVer(m), admin, note)).toBe(true);
    expect([await leader(), told]).toEqual(["YY", false]);
    // 「내 행사 아님」으로 빠질 때도 그대로, 돌려받은 직원이 다른 프로젝트에 다시 붙이면 붙은 쪽만 풀린다
    await returnCardUse(n, pros[1], owner, note);
    expect([await leader(), told]).toEqual(["YY", false]);
    await updateCardUse(n, await ver(n), v, { ...item, money: 31000 }, user, note);
    expect([await leader(), told]).toEqual(["NY", true]);
    const log = await rows<{ reason: string }>("SELECT reason FROM app_approval_log WHERE target = 'project' AND pro_num IN (?, ?) AND action = 'reopen' ORDER BY id", pros);
    expect(log.map((l) => l.reason)).toEqual(["법인카드 사용 추가", "법인카드 사용 수정"]);
    await exec("DELETE FROM app_approval_log WHERE pro_num IN (?, ?)", pros);
    await deleteCardUse(n, await delVer(n));
  });

  it("직원이 아직 승인요청 전인 프로젝트에서 팀장 승인된 프로젝트로 옮기면 붙은 쪽만, 실행가가 그대로면 아무것도 풀지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const k = async () => (await rows<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num IN (?, ?) ORDER BY pro_num", pros)).map((r) => r.k).join("");
    await exec("UPDATE fone_project SET confirm_manager = 'N', confirm_kuckjang = 'N', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pros[0]]);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pros[1]]);
    const [n] = await insertCardUses(v, [item], user);
    await updateCardUse(n, await ver(n), v, { ...item, reason: "이름만" }, user);
    expect(await k()).toBe("NY");
    await updateCardUse(n, await ver(n), { ...v, event_num: pros[1] }, item, user);
    expect(await k()).toBe("NN");
    await exec("DELETE FROM app_approval_log WHERE pro_num IN (?, ?)", pros);
    await deleteCardUse(n, await delVer(n));
  });

  it("지울 견적 항목이 없던 내역을 지우거나 돌려보내면 팀장 승인을 풀지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const leader = async () => (await one<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num = ?", [pros[1]]))?.k;
    let told = true;
    const note = async (_c: unknown, _b: unknown, r: { reopened: boolean }) => { told = r.reopened; };
    const ids = await insertCardUses({ ...v, event_num: pros[1] }, [item, item], user);
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num IN (?, ?)", ids);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pros[1]]);
    await returnCardUse(ids[0], pros[1], owner, note);
    expect([await leader(), told]).toEqual(["Y", false]);
    told = true;
    await deleteCardUse(ids[1], await delVer(ids[1]), { ...base, neo_id: `${T}_admin`, neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" }, note);
    expect([await leader(), told]).toEqual(["Y", false]);
    await deleteCardUse(ids[0], await delVer(ids[0]));
  });

  it("항목이 없던 프로젝트에서 옮기면, 관리팀이 옮긴 것이라 두 프로젝트의 팀장 승인을 그대로 두고 새 프로젝트에 항목이 생긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const [n] = await insertCardUses({ ...v, event_num: pros[1] }, [item], user);
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ?", [n]);
    await exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num IN (?, ?)", pros);
    await updateCardUse(n, verOf(await getCardUse(n), CARD_VER), v, item, { ...base, neo_id: `${T}_admin`, neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" });
    const k = async (p: number) => (await one<{ k: string }>("SELECT confirm_kuckjang k FROM fone_project WHERE pro_num = ?", [p]))?.k;
    expect([await k(pros[0]), await k(pros[1]), (await lines(n)).map((l) => l.pro_num)]).toEqual(["Y", "Y", [pros[0]]]);
    await exec("UPDATE fone_project SET confirm_manager = 'N', confirm_kuckjang = 'N' WHERE pro_num IN (?, ?)", pros);
    await exec("DELETE FROM app_approval_log WHERE pro_num IN (?, ?)", pros);
    await deleteCardUse(n, await delVer(n));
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
    await deleteCardUse(b, await delVer(b), user);
    expect([await kept(a), await kept(b)]).toEqual([[777], [777]]);
    expect(await Promise.all(old.map((l) => isOrphanCardLine(l)))).toEqual([true, true]);
    const drop = (l: (typeof old)[0], mgmt: boolean) => tx(async (c) => deleteLine(await lockLineForEdit(l, c, { forDelete: true, mayDropOrphanCard: mgmt, seen: verOf(l, LINE_DELETE_VER) }), c));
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
    await deleteCardUse(a, await delVer(a));
  });

  /* 다른 사람이 먼저 프로젝트를 고치는 중(잠금)일 때 카드 저장이 기다리다 이어지는 상황을 그대로 만든다 */
  const whileWaiting = async (change: string, params: unknown[], save: () => Promise<unknown>) => {
    const c = await pool().getConnection();
    let saved: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await c.beginTransaction();
      await c.query(change, params);
      let done = false;
      saved = Promise.allSettled([save().finally(() => { done = true; })]);
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false); // 아직 잠금을 기다린다
      await c.commit();
    } finally {
      await c.rollback();
      c.release();
    }
    const [r] = await saved;
    if (r.status === "rejected") throw r.reason;
    return r.value;
  };

  it("옛 화면에서 지우면, 다른 프로젝트로 옮겨졌거나 돌려보내졌거나 고쳐진 내역은 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const admin: Member = { ...base, neo_id: `${T}_admin`, neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" };
    const [n] = await insertCardUses(v, [item], user);
    // 견적 화면·법인카드 목록이 보내는 지문은 잠근 행의 지문과 같다(칸이 빠지면 늘 막힌다)
    expect(verOf((await cardUsesForProject(pros[0])).get(n), CARD_VER)).toBe(await ver(n));
    expect(verOf((await listCardUses({ event_num: String(pros[0]) }, admin, 0, 100)).list.find((c) => c.num === n), CARD_VER)).toBe(await ver(n));

    let seen = await ver(n), delSeen = await delVer(n);
    const stale = async (at: number | null) => {
      await expect(deleteCardUse(n, delSeen, admin)).rejects.toThrow("그래서 지우지 않았습니다");
      expect((await getCardUse(n))?.event_num).toBe(at);
      expect((await lines(n)).map((l) => l.pro_num)).toEqual(at === null ? [] : [at]);
      [seen, delSeen] = [await ver(n), await delVer(n)];
    };
    await updateCardUse(n, seen, { ...v, event_num: pros[1] }, item, admin);
    await stale(pros[1]);
    await returnCardUse(n, pros[1], owner);
    await stale(null);
    await updateCardUse(n, seen, v, item, user);
    await stale(pros[0]);
    await updateCardUse(n, seen, v, { ...item, money: 31000 }, user);
    await stale(pros[0]);
    await expect(deleteCardUse(n, "", admin)).rejects.toThrow("그래서 지우지 않았습니다");
    expect(await deleteCardUse(n, delSeen, admin)).toBe(true);
    expect(await deleteCardUse(n, delSeen, admin)).toBe(false);
  });

  it("저장을 기다리는 사이 프로젝트 이름·행사일이 바뀌면 새 값으로 적는다(등록·수정·옮기기)", async (ctx) => {
    if (!up) return ctx.skip();
    const copy = async (n: number) => { const c = await getCardUse(n); return [c?.event_tit, c?.event_date]; };
    const rename = (p: number, name: string, date: string, save: () => Promise<unknown>) =>
      whileWaiting("UPDATE fone_project SET project_name = ?, project_date = ? WHERE pro_num = ?", [name, date, p], save);
    try {
      const [n] = (await rename(pros[0], `${T}가2`, "2026.12.01", () => insertCardUses(v, [item], user))) as number[];
      expect(await copy(n)).toEqual([`${T}가2`, "2026.12.01"]);
      let seen = await ver(n);
      await rename(pros[0], `${T}가3`, "2026.12.02", () => updateCardUse(n, seen, v, item, user));
      expect(await copy(n)).toEqual([`${T}가3`, "2026.12.02"]);
      seen = await ver(n);
      await rename(pros[1], `${T}나2`, "2026.12.03", () => updateCardUse(n, seen, { ...v, event_num: pros[1] }, item, user));
      expect(await copy(n)).toEqual([`${T}나2`, "2026.12.03"]);
      await deleteCardUse(n, await delVer(n));
    } finally {
      await exec("UPDATE fone_project SET project_name = ?, project_date = '2026.11.20' WHERE pro_num = ?", [`${T}가`, pros[0]]);
      await exec("UPDATE fone_project SET project_name = ?, project_date = '2026.11.20' WHERE pro_num = ?", [`${T}나`, pros[1]]);
    }
  });

  it("저장을 기다리는 사이 고른 프로젝트가 다른 팀 것으로 바뀌면 붙이지 않는다(등록·옮기기). 관리팀은 그대로 저장한다", async (ctx) => {
    if (!up) return ctx.skip();
    const admin: Member = { ...base, neo_id: `${T}_admin`, neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀" };
    const hide = (save: () => Promise<unknown>) => whileWaiting("UPDATE fone_project SET common_project = 'team' WHERE pro_num = ?", [pros[0]], save);
    const open = () => exec("UPDATE fone_project SET common_project = 'common' WHERE pro_num = ?", [pros[0]]);
    const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM CARD_USED WHERE event_num = ?", [pros[0]]))?.n);
    try {
      const was = await count();
      await expect(hide(() => insertCardUses(v, [item], user))).rejects.toThrow(NOT_SEEN);
      expect(await count()).toBe(was);
      await open();
      const [n] = await insertCardUses({ ...v, event_num: pros[1] }, [item], user);
      const seen = await ver(n);
      await expect(hide(() => updateCardUse(n, seen, v, item, user))).rejects.toThrow(NOT_SEEN);
      expect((await getCardUse(n))?.event_num).toBe(pros[1]);
      expect((await lines(n)).map((l) => l.pro_num)).toEqual([pros[1]]);
      await updateCardUse(n, seen, v, item, admin);
      expect((await getCardUse(n))?.event_num).toBe(pros[0]);
      await deleteCardUse(n, await delVer(n));
    } finally {
      await open();
    }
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
  it("법인카드 사용을 지우는 단추는 모두 화면이 보여 준 지문을 보낸다", () => {
    expect(read("page.tsx")).toMatch(/<ActionForm action=\{removeCardUse\} ver=\{delVer\.get\(c\.num\) \?\? ""\}/);
    expect(read("../projects/[id]/lines/page.tsx")).toMatch(/ver=\{use \? cardVer\.get\(Number\(use\.num\)\) \?\? "" : verOf\(l, LINE_DELETE_VER\)\} action=\{use \? removeCardUse/);
    expect(read("actions.ts")).toMatch(/deleteCardUse\(c\.num, str\(fd, "_ver"/);
  });
  it("사용일·사용자 칸은 줄 부품에만 있다", () => {
    expect(read("CardForm.tsx")).not.toMatch(/name="used_(date|name)"/);
    expect(read("CardItems.tsx")).toMatch(/name="used_date"/);
  });
});

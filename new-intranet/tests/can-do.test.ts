/**
 * 지금 할 수 있는가(canDo.ts): 화면 단추가 보는 답과 서버가 잠근 뒤 보는 답이 같은지.
 * 법인카드 내역의 등록·수정·삭제, 프로젝트 승인요청 취소, 저장하면 팀장 승인이 풀리는지, 올릴 항목. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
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
  redirect: (u: string) => {
    throw new Moved(u);
  },
  unstable_rethrow: (e: unknown) => {
    if (e instanceof Moved) throw e;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me }));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const { DEFAULTS } = await import("@/lib/settingsRules");
  return { ...real, getSettings: async () => DEFAULTS };
});

import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { likeStart } from "./likeStart";
import { exec, one, pool, rows, tx } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { canCancelProjectRequest, cardUseBlock, payTodo, payTodoSql, saveLabel, saveReopens, saveReopensCard } from "@/lib/canDo";
import { LINE_STATUS, REOPEN_NOTE } from "@/lib/rules";
import { ROUND_FIELD, roundSql } from "@/lib/round";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { verOf } from "@/lib/ver";
import {
  approvalLog, cancelProjectRequest, deleteProject, getProject, insertProject, listProjects, openProjectsFor, projectSeen, PROJECT_VER, reopenLeaderReview, setProjectFlag, updateProject, type ProjectInput,
} from "@/lib/repo/projects";
import { CARD_VER, cardDeleteSeen, getCardUse, insertCardUses, type CardUseInput } from "@/lib/repo/cards";
import { projectApprove } from "@/app/(app)/projects/actions";
import { removeCardUse, saveCardUse } from "@/app/(app)/cards/actions";
import { cardReopens } from "@/app/(app)/cards/CardSave";
import { reopening } from "@/app/(app)/cards/reopens";

const T = "__d검사팀", CARD = "__d0000";
const base = { neo_no: 0, neo_team: "기획실", neo_subteam: T, neo_manager: "", neo_auth: 1, neo_mail: null };
const staff = { ...base, neo_id: "__d_staff", neo_name: "디직원" } as Member;
const mate = { ...base, neo_id: "__d_mate", neo_name: "디동료" } as Member;
const lead = { ...base, neo_id: "__d_lead", neo_name: "디팀장", neo_manager: T } as Member;
const admin = { ...base, neo_id: "__d_admin", neo_name: "디관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as Member;
const ceo = { ...base, neo_id: "__d_ceo", neo_name: "디대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" } as Member;
const outsider = { ...base, neo_id: "__d_out", neo_name: "디남", neo_subteam: "__d남의팀" } as Member;
const everyone = [staff, mate, lead, admin, ceo, outsider];
/** 승인 네 칸(담당·팀장·관리팀·대표)의 모든 조합 */
const ALL16 = Array.from({ length: 16 }, (_, i) => [8, 4, 2, 1].map((b) => (i & b ? "Y" : "N")).join(""));

let up = false;
let pro = 0, other = 0;
const input = (over: Partial<ProjectInput> = {}): ProjectInput => ({
  client: "__d", client_kor: "디고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: "2026.01.05", end_date: "", project_place: "", project_target: "",
  project_name: "__디행사", po_gbn: "N", po_number: "", description: "", common_project: "team", ...over,
}) as ProjectInput;
const flags = (n: number, s: string) =>
  exec("UPDATE fone_project SET confirm_manager=?, confirm_kuckjang=?, confirm_admin=?, confirm_ceo=? WHERE pro_num = ?", [...s, n]);
const flagsOf = async (n: number) => {
  const p = (await getProject(n))!;
  return [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].map((v) => (v === "Y" ? "Y" : "N")).join("");
};
const roundOf = async (n: number) => String((await one<{ r: number }>(`SELECT ${roundSql("project", "?")} AS r`, [n]))!.r);
const seenOf = async (n: number) => (await projectSeen([(await getProject(n))!])).get(n)!;
const pver = async (n: number) => verOf((await getProject(n))!, PROJECT_VER);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__d_")]);
  for (const m of everyone)
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  await makeClient("__d", "디고객");
  await exec("DELETE FROM fone_card WHERE card_num = ?", [CARD]);
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__d카드', ?)", [CARD]);
  pro = (await insertProject(input(), staff.neo_id, [], "2026-01-01 10:00:00")).id;
  other = (await insertProject(input(), staff.neo_id, [], "2026-01-01 10:00:00")).id;
});
const wipe = async (n: number) => {
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [n]);
  await exec("DELETE FROM CARD_USED WHERE event_num = ?", [n]);
  await exec("DELETE FROM app_approval_log WHERE target = 'project' AND target_num = ?", [n]);
};
afterAll(async () => {
  if (up) {
    for (const n of [pro, other]) {
      await wipe(n);
      await flags(n, "NNNN");
      await deleteProject(n);
      await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [n]);
    }
    await exec("DELETE FROM fone_card WHERE card_num = ?", [CARD]);
    await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__d_")]);
    await dropClient("__d");
  }
  await pool().end();
});
beforeEach(async () => {
  if (!up) return;
  for (const n of [pro, other]) {
    await wipe(n);
    await flags(n, "NNNN");
  }
  await exec("UPDATE fone_project SET project_date = '2026.01.05', project_edate = '2026-01-05', subteam = ?, writeid = ? WHERE pro_num IN (?, ?)", [T, staff.neo_id, pro, other]);
  await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_id LIKE ?", [likeStart("__d_")]);
});

async function call(action: (fd: FormData) => Promise<unknown>, me: Member, v: Record<string, string>): Promise<{ error?: string; msg?: string }> {
  who.me = me;
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  try {
    await action(fd);
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined };
  }
  throw new Error("화면을 옮기지 않았다");
}

describe("법인카드 내역: 등록할 수 있는 동안에는 등록한 사람이 수정·삭제도 한다", () => {
  const cat = async () => (await one<{ cate1: string; cate2: number }>("SELECT CATE_NUM cate1, NUM cate2 FROM REPORT_CATEGORY2 B WHERE EXISTS (SELECT 1 FROM REPORT_CATEGORY1 A WHERE A.cate_num = B.CATE_NUM) LIMIT 1"))!;
  const item = { used_date: "2026.01.05", used_name: "디직원", reason: "식대", money: 30000, remark: "" };
  const add = async (to = pro, me = staff) => {
    const c = await cat();
    const v: CardUseInput = { gubun: "", cate1: Number(c.cate1), cate2: Number(c.cate2), cate1_text: "", cate2_text: "", neo_team: "기획실", neo_subteam: T, card_gbn: CARD, event_num: to };
    return (await insertCardUses(v, [item], me))[0];
  };
  const edit = async (me: Member, n: number, money: number, to = pro) => {
    const c = (await getCardUse(n))!;
    return call(saveCardUse, me, { num: String(n), _ver: verOf(c, CARD_VER), back: "/cards", event_num: String(to), card_gbn: CARD, cate1: String(c.cate1_num), cate2: String(c.cate2_num), neo_subteam: T,
      used_date: "2026-01-05", used_name: "디직원", used_name_text: "", used_reason: "식대", used_money: String(money), used_remark: "" });
  };
  const del = async (me: Member, n: number) => call(removeCardUse, me, { num: String(n), back: "/cards", _ver: (await cardDeleteSeen([(await getCardUse(n))!])).get(n)! });
  const moneyOf = async (n: number) => Number((await getCardUse(n))?.used_money ?? 0);

  it("승인 칸 모든 조합에서 등록할 수 있는 프로젝트와 등록한 사람이 고칠 수 있는 내역이 같고, 서버의 저장·삭제도 같다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const s of ALL16) {
      await flags(pro, "NNNN");
      const a = await add(), b = await add();
      await flags(pro, s);
      // 기대값은 승인 칸 글자에서 따로 셈한다: 관리팀·대표 승인이 둘 다 없을 때만
      const want = s[2] === "N" && s[3] === "N";
      const p = (await getProject(pro))!, c = (await getCardUse(a))!;
      expect([s, (await openProjectsFor(staff)).some((x) => x.pro_num === pro), cardUseBlock(staff, c, p, "수정할") === null, cardUseBlock(staff, c, p, "삭제할") === null]).toEqual([s, want, want, want]);
      expect([s, !(await edit(staff, a, 31000)).error, await moneyOf(a)]).toEqual([s, want, want ? 31000 : 30000]);
      expect([s, !(await del(staff, b)).error, !(await getCardUse(b))]).toEqual([s, want, want]);
      await wipe(pro);
    }
  });

  it("팀장 승인 뒤 등록한 사람이 금액을 고치거나 지우면 팀장 승인이 풀리고 알린다. 금액이 그대로면 그대로다. 관리팀이 하면 풀지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await add(), m = await add();
    await flags(pro, "YYNN");
    expect([(await edit(staff, n, 30000)).msg?.includes(REOPEN_NOTE), await flagsOf(pro)]).toEqual([false, "YYNN"]);
    expect([(await edit(staff, n, 45000)).msg?.includes(REOPEN_NOTE), await flagsOf(pro)]).toEqual([true, "YNNN"]);
    await flags(pro, "YYNN");
    expect([(await del(staff, n)).msg?.includes(REOPEN_NOTE), await flagsOf(pro)]).toEqual([true, "YNNN"]);
    await flags(pro, "YYNN");
    expect([(await edit(admin, m, 46000)).error, await flagsOf(pro)]).toEqual([undefined, "YYNN"]);
    expect([(await del(admin, m)).error, await flagsOf(pro)]).toEqual([undefined, "YYNN"]);
    expect((await approvalLog("project", pro)).map((x) => [x.action, x.reason])).toEqual([["reopen", "법인카드 사용 수정"], ["reopen", "법인카드 사용 삭제"]]);
  });

  it("등록한 사람이 다른 프로젝트로 옮기면 실행가가 바뀐 두 프로젝트의 팀장 승인이 모두 풀린다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await add();
    await flags(pro, "YYNN"), await flags(other, "YYNN");
    expect((await edit(staff, n, 30000, other)).msg).toContain(REOPEN_NOTE);
    expect([await flagsOf(pro), await flagsOf(other)]).toEqual(["YNNN", "YNNN"]);
  });

  it("남이 등록한 내역은 같은 팀 직원·팀장도, 볼 수 없는 직원도 고치거나 지우지 못한다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await add();
    await flags(pro, "YNNN");
    for (const m of [mate, lead, outsider]) {
      expect([(await edit(m, n, 1)).error !== undefined, (await del(m, n)).error !== undefined]).toEqual([true, true]);
      expect(cardUseBlock(m, (await getCardUse(n))!, (await getProject(pro))!, "수정할")).not.toBeNull();
    }
    expect(await moneyOf(n)).toBe(30000);
  });

  it("관리팀 승인과 함께 눌러도 승인된 뒤에는 바뀌지 않는다: 승인이 프로젝트를 잡은 사이 누른 수정·삭제는 승인 뒤에 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const act of [(n: number) => edit(staff, n, 99000), (n: number) => del(staff, n)]) {
      await flags(pro, "NNNN");
      const n = await add();
      await flags(pro, "YYNN");
      let late!: Promise<{ error?: string }>;
      await tx(async (c) => {
        await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro], c);
        late = act(n); // 승인 전 모습을 보고 누른 것이 이 잠금을 기다린다
        await new Promise((r) => setTimeout(r, 300));
        await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [pro], c);
      });
      expect((await late).error).toMatch(/관리팀 승인이 끝난/);
      expect([await moneyOf(n), await flagsOf(pro)]).toEqual([30000, "YYYN"]);
      await wipe(pro);
    }
  });
});

describe("프로젝트 승인요청 취소", () => {
  beforeEach(async () => { // 견적 항목이 있어야 승인요청할 수 있다
    if (up) await exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_benefit, quo_company) VALUES (?, ?, 1, 1, 100000, 1, 1, 100000, 0, 0, '')", [staff.neo_id, pro]);
  });
  const request = (me = staff) => setProjectFlag(pro, "manager", me, "", undefined, undefined, "구두 발주");
  const row = async (me: Member) => (await listProjects({ gyear: "all", client_id: "__d" }, me, 0, 50)).list.find((x) => x.pro_num === pro);
  const leaderId = async () => (await one<{ a: number }>("SELECT neo_auth a FROM fone_member WHERE neo_id = ?", [lead.neo_id]))?.a ? lead.neo_id : null;
  const canPress = async (me: Member) => {
    const p = await row(me);
    return !!p && canCancelProjectRequest(me, p, await leaderId(), !!Number(p.writer_gone));
  };
  const press = async (me: Member, round?: string) => call(projectApprove, me, { pro_num: String(pro), action: "requestCancel", back: "/projects", [ROUND_FIELD]: round ?? (await roundOf(pro)) });

  it("아무도 승인하지 않은 요청은 담당자가 취소하고 기록에 남는다. 다시 누르면 이미 취소됐다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await canPress(staff)).toBe(false);
    expect(await request()).toBe(true);
    expect(await canPress(staff)).toBe(true);
    expect((await press(staff)).msg).toMatch(/승인요청을 취소했습니다/);
    expect([await flagsOf(pro), await canPress(staff)]).toEqual(["NNNN", false]);
    expect((await approvalLog("project", pro)).map((x) => [x.action, x.actor_id])).toEqual([["manager", staff.neo_id], ["requestCancel", staff.neo_id]]);
    expect((await press(staff)).msg).toMatch(/이미 승인요청이 취소된/);
    // 취소한 것은 반려가 아니므로 「반려된 건」이 아니라 요청 전으로 돌아간다
    expect((await listProjects({ gyear: "all", client_id: "__d", confirm: "R" }, staff, 0, 50)).total).toBe(0);
    expect((await listProjects({ gyear: "all", client_id: "__d", confirm: "E" }, staff, 0, 50)).list.map((x) => x.pro_num)).toContain(pro);
    expect(await request()).toBe(true);
  });

  it("승인 칸 모든 조합과 사람마다 단추와 서버가 같은 답이다: 담당자만, 담당자 승인요청뿐일 때만", async (ctx) => {
    if (!up) return ctx.skip();
    for (const s of ALL16)
      for (const m of everyone) {
        await flags(pro, s);
        const want = s === "YNNN" && m === staff;
        const shown = await canPress(m);
        const done = m === outsider ? false : await cancelProjectRequest(pro, m);
        expect([s, m.neo_id, shown, done, await flagsOf(pro)]).toEqual([s, m.neo_id, want, want, want ? "NNNN" : s]);
      }
    await expect(cancelProjectRequest(pro, outsider)).rejects.toThrow(/권한이 없습니다/);
  });

  it("담당자가 팀장이라 함께 통과한 승인은 남의 승인이 아니다. 팀장이 따로 승인했으면 취소할 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [lead.neo_id, pro]);
    expect(await setProjectFlag(pro, "manager", lead, await seenOf(pro), undefined, undefined, "구두 발주")).toBe(true);
    expect([await flagsOf(pro), await canPress(lead), await cancelProjectRequest(pro, lead), await flagsOf(pro)]).toEqual(["YYNN", true, true, "NNNN"]);
    await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [staff.neo_id, pro]);
    await request();
    await setProjectFlag(pro, "leader", lead, await seenOf(pro));
    expect([await canPress(staff), (await press(staff)).error]).toEqual([false, expect.stringMatching(/이미 승인되어 요청을 취소할 수 없습니다/)]);
    expect(await flagsOf(pro)).toBe("YYNN");
  });

  it("등록자가 퇴사한 건은 대신 요청할 수 있는 팀장·관리팀이 취소한다", async (ctx) => {
    if (!up) return ctx.skip();
    await request();
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = ?", [staff.neo_id]);
    expect([await canPress(mate), await canPress(lead), await canPress(admin), await canPress(ceo)]).toEqual([false, true, true, false]);
    expect([await cancelProjectRequest(pro, mate), await cancelProjectRequest(pro, admin), await flagsOf(pro)]).toEqual([false, true, "NNNN"]);
  });

  it("팀장 승인과 함께 눌러도 하나만 된다", async (ctx) => {
    if (!up) return ctx.skip();
    for (let i = 0; i < 6; i++) {
      await flags(pro, "NNNN");
      await request();
      const seen = await seenOf(pro), cancel = () => cancelProjectRequest(pro, staff), ok = () => setProjectFlag(pro, "leader", lead, seen);
      const [a, b] = await Promise.all(i % 2 ? [cancel(), ok()] : [ok(), cancel()].reverse());
      expect([Number(a) + Number(b), await flagsOf(pro)]).toEqual([1, a ? "NNNN" : "YYNN"]);
    }
  });

  it("옛 화면에서 누른 취소는 다시 올린 요청에 들어가지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await request();
    const old = await roundOf(pro);
    await cancelProjectRequest(pro, staff, old);
    await request();
    expect((await press(staff, old)).error).toMatch(/그사이 요청이 취소되었다가/);
    expect(await flagsOf(pro)).toBe("YNNN");
  });

  it("승인요청한 프로젝트의 행사일을 아직 끝나지 않은 날로 바꿔 저장하면 요청도 취소한다. 지난 날로 바꾸면 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const later = addDaysIso(kstTodayIso(), 30).replaceAll("-", ".");
    const keep = { po_gbn: "N", po_number: "" };
    for (const s of ["YNNN", "YYNN"]) {
      await exec("UPDATE fone_project SET project_date = '2026.01.05', project_edate = '2026-01-05' WHERE pro_num = ?", [pro]);
      await flags(pro, "NNNN");
      await request();
      await flags(pro, s);
      const a = await updateProject(pro, await pver(pro), input({ ...keep, start_date: "2026.01.06" }), null, staff);
      expect([a.requestOff, await flagsOf(pro)]).toEqual([false, "YNNN"]);
      await flags(pro, s);
      const b = await updateProject(pro, await pver(pro), input({ ...keep, start_date: later }), null, staff);
      expect([b.requestOff, b.reopened, await flagsOf(pro)]).toEqual([true, false, "NNNN"]);
      expect((await approvalLog("project", pro)).at(-1)?.action).toBe("requestCancel");
    }
    // 관리팀 승인이 끝난 건은 관리팀이 행사일을 바꿔도 승인을 건드리지 않는다
    await exec("UPDATE fone_project SET project_date = '2026.01.05', project_edate = '2026-01-05' WHERE pro_num = ?", [pro]);
    await flags(pro, "YYYN");
    const c = await updateProject(pro, await pver(pro), input({ ...keep, start_date: later }), null, admin);
    expect([c.requestOff, await flagsOf(pro)]).toEqual([false, "YYYN"]);
  });
});

describe("저장하면 팀장 승인이 풀리는가: 저장 단추 이름이 보는 답과 저장이 실제로 하는 것이 같다", () => {
  it("승인 칸 모든 조합", async (ctx) => {
    if (!up) return ctx.skip();
    for (const s of ALL16) {
      await flags(pro, s);
      const p = (await getProject(pro))!;
      const did = await tx((c) => reopenLeaderReview(pro, staff, "시험", c));
      expect([s, saveReopens(p), did]).toEqual([s, s === "YYNN", s === "YYNN"]);
      expect(saveLabel(saveReopens(p))).toBe(s === "YYNN" ? "저장(팀장 승인 해제)" : "저장");
      expect([saveReopensCard(staff, p), saveReopensCard(admin, p), saveReopensCard(ceo, p)]).toEqual([s === "YYNN", false, false]);
    }
  });
  it("법인카드 양식: 고를 수 있는 프로젝트 가운데 팀장 승인이 난 것만 단추에 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YYNN");
    expect(await reopening(staff, [pro, other])).toEqual([pro]);
    expect(await reopening(admin, [pro, other])).toEqual([]);
    expect(await reopening(staff, [])).toEqual([]);
  });
  it("법인카드 저장: 승인 난 프로젝트의 금액이 달라질 때만", () => {
    const off = [5];
    // 새로 등록
    expect(cardReopens(off, { event: 5, money: "1,000" })).toBe(true);
    expect(cardReopens(off, { event: 4, money: "1,000" })).toBe(false);
    expect(cardReopens(off, { event: 0, money: "1,000" })).toBe(false);
    // 수정: 금액을 그대로 두면 풀리지 않고, 다른 프로젝트로 옮기면 나가는 쪽도 들어가는 쪽도 달라진다
    expect(cardReopens(off, { event: 5, money: "1,000" }, { event: 5, money: "1,000" })).toBe(false);
    expect(cardReopens(off, { event: 5, money: "2,000" }, { event: 5, money: "1,000" })).toBe(true);
    expect(cardReopens(off, { event: 4, money: "1,000" }, { event: 5, money: "1,000" })).toBe(true);
    expect(cardReopens(off, { event: 5, money: "1,000" }, { event: 4, money: "1,000" })).toBe(true);
    expect(cardReopens(off, { event: 4, money: "2,000" }, { event: 4, money: "1,000" })).toBe(false);
  });
});

describe("페이먼트로 올릴 항목: 실행가가 0이면 세지 않는다", () => {
  it("JS 판과 SQL 판이 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (money: number | null, status: string | null, card: number | null = null) =>
      exec("INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, quo_price, quo_soo, quo_day, quo_expect, quo_execute, quo_benefit, card_num, quo_company, pay_status) VALUES (?, ?, 1, 1, 0, 0, 0, 0, ?, 0, ?, '', ?)", [staff.neo_id, pro, money, card, status]);
    const want: Record<number, boolean> = {};
    for (const [money, status, card, yes] of [
      [1000, LINE_STATUS.registered, null, true], [500, null, null, true], [-500, LINE_STATUS.registered, null, false], [0, LINE_STATUS.registered, null, false],
      [1000, LINE_STATUS.card, 987654, false],
    ] as const) want[(await add(money, status, card)).insertId] = yes;
    const list = await rows<Parameters<typeof payTodo>[0] & { num: number; sql_says: number }>(`SELECT l.*, ${payTodoSql("l.")} AS sql_says FROM QUOTATION_LINE l WHERE l.pro_num = ? ORDER BY l.num`, [pro]);
    expect(list.map((l) => [l.num, payTodo(l, null), !!Number(l.sql_says)])).toEqual(Object.entries(want).map(([n, y]) => [Number(n), y, y]));
    expect((await listProjects({ gyear: "all", client_id: "__d" }, staff, 0, 50)).list.find((x) => x.pro_num === pro)?.todo_n).toBe(2);
  });
});

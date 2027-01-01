/**
 * 프로젝트 승인·반려·삭제와 법인카드 등록이 화면을 연 뒤 바뀐 것을 잠근 값으로 다시 보는지, 못 했을 때 지금 상태를 알리는지.
 * 서버 동작을 그대로 부른다(action-checks.test.ts 와 같은 방법). 로컬 DB 에 닿지 않으면 건너뛴다.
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

import fs from "node:fs";
import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { exec, one, pool, tx } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { DEFAULT_PO_REASONS, DEFAULT_PROJECT_REJECT_REASONS, DEFAULT_REJECT_REASONS, REASON_ETC } from "@/lib/reasons";
import { OLD_INTRANET_ACTION, projectActions, projectLinesGo, REQUEST_AGAIN, type ProjectAction } from "@/lib/rules";
import { ROUND_FIELD, roundSql } from "@/lib/round";
import { approvalLog, approvalStepLabel, deleteProject, getProject, insertProject, listProjects, logApproval, projectDeleteSeen, projectSeen, setProjectFlag, updateProject } from "@/lib/repo/projects";
import { insertLine } from "@/lib/repo/lines";
import { CARD_VER, cardDeleteSeen, deleteCardUse, getCardUse, insertCardUses, updateCardUse } from "@/lib/repo/cards";
import { STALE_DELETE, verOf } from "@/lib/ver";
import { PROJECT_VER } from "@/lib/repo/projects";
import { projectApprove, removeProject, saveProject } from "@/app/(app)/projects/actions";
import { likeStart } from "./likeStart";

const T = "__r검사팀", CARD = "__r0000";
const staff = { neo_no: 0, neo_id: "__r_staff", neo_name: "알직원", neo_team: "기획실", neo_subteam: T, neo_manager: "", neo_auth: 1, neo_mail: null } as Member;
const lead = { ...staff, neo_id: "__r_lead", neo_name: "알팀장", neo_manager: T } as Member;
const lead2 = { ...staff, neo_id: "__r_lead2", neo_name: "알새팀장" } as Member;
const admin = { ...staff, neo_id: "__r_admin", neo_name: "알관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as Member;
const ceo = { ...staff, neo_id: "__r_ceo", neo_name: "알대표", neo_team: "대표", neo_subteam: "대표", neo_manager: "ceo" } as Member;
const cat = { cate1: 43, cate2: 1000, cate1_text: "__r분류", cate2_text: "__r항목" };

let up = false;
let pro = 0, other = 0;
const dropMembers = () => exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("__r_")]);
const make = async () =>
  (await insertProject({ client: "__r", client_kor: "알고객", client_name: "", team: "기획실", subteam: T, project_quotation: 0, start_date: "2026.01.05", end_date: "", project_place: "", project_target: "",
    project_name: "__알행사", po_gbn: "N", po_number: "", description: "", common_project: "team" }, staff.neo_id, [], "2026-01-01 10:00:00")).id;
/** 승인 네 칸(담당·팀장·관리팀·대표) */
const flags = (n: number, s: string) =>
  exec("UPDATE fone_project SET confirm_manager=?, confirm_kuckjang=?, confirm_admin=?, confirm_ceo=? WHERE pro_num = ?", [...s, n]);
const flagsOf = async (n: number) => {
  const p = (await getProject(n))!;
  return [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].map((v) => (v === "Y" ? "Y" : "N")).join("");
};
const roundOf = async (n: number) => String((await one<{ r: number }>(`SELECT ${roundSql("project", "?")} AS r`, [n]))!.r);
const seenOf = async (n: number) => (await projectSeen([(await getProject(n))!])).get(n)!;

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await dropMembers();
  for (const m of [staff, lead, lead2, admin, ceo])
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1)", [m.neo_id, m.neo_name, m.neo_team, m.neo_subteam, m.neo_manager]);
  await makeClient("__r", "알고객");
  await exec("DELETE FROM fone_card WHERE card_num = ?", [CARD]);
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES ('__r카드', ?)", [CARD]);
  pro = await make();
  other = await make();
});
afterAll(async () => {
  if (up) {
    for (const n of [pro, other]) {
      await exec("DELETE FROM CARD_USED WHERE event_num = ?", [n]);
      await exec("DELETE FROM app_approval_log WHERE target = 'project' AND target_num = ?", [n]);
      await deleteProject(n);
      await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [n]);
    }
    await exec("DELETE FROM fone_card WHERE card_num = ?", [CARD]);
    await dropMembers();
    await dropClient("__r");
  }
  await pool().end();
});
beforeEach(async () => {
  if (!up) return;
  await flags(pro, "NNNN");
  // 견적 항목이 없으면 승인요청이 서지 않는다
  await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
  await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, pay_status) VALUES (?, '시험', '조정')", [pro]);
  await exec("DELETE FROM app_approval_log WHERE target = 'project' AND target_num = ?", [pro]);
  await exec("UPDATE fone_project SET project_date = '2026.01.05', subteam = ?, writeid = ? WHERE pro_num IN (?, ?)", [T, staff.neo_id, pro, other]);
});

/** 서버 동작이 화면을 옮긴 주소의 안내(error/msg) */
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
const approve = async (me: Member, action: ProjectAction, v: Record<string, string> = {}) =>
  call(projectApprove, me, { pro_num: String(pro), action, back: "/projects", _seen: await seenOf(pro), [ROUND_FIELD]: await roundOf(pro), ...(action === "manager" ? { po_reason: "구두 발주" } : {}), ...v }); // 시험 프로젝트는 PO 가 없다
const why = { reason_pick: DEFAULT_REJECT_REASONS[0] };

describe("프로젝트 목록의 바로가기: 승인으로 잠겨 할 일이 없으면 「실행가·페이먼트 등록」을 끄고(12-31 사용자 결정), 「견적」은 늘 켠다(2027-01-01 사용자 결정)", () => {
  const go = async (m: Member) => {
    const p = (await listProjects({ gyear: "all", client_id: "__r" }, m, 0, 50)).list.find((x) => x.pro_num === pro)!;
    return projectLinesGo(m, p, Number(p.payable) === 1);
  };
  it("기획팀은 관리팀·대표 승인 뒤 꺼지고, 승인이 취소되면 다시 켜진다. 관리팀·대표는 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const s of ["YYYN", "YYYY"]) {
      await flags(pro, s);
      for (const m of [staff, lead]) expect(await go(m)).toEqual(false);
      for (const m of [admin, ceo]) expect(await go(m)).toEqual(true);
    }
    for (const s of ["YYNN", "NNNN"]) {
      await flags(pro, s);
      expect(await go(staff)).toEqual(true);
    }
  });
  it("올릴 페이먼트가 남았으면 「실행가·페이먼트 등록」은 켜 둔다. 업체명이 비었거나 조정 항목이면 올릴 수 없으니 끈다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YYYN");
    const num = await insertLine(pro, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: "__r업체" } as never, staff.neo_id, pool());
    try {
      expect(await go(staff)).toEqual(true);
      await exec("UPDATE QUOTATION_LINE SET quo_company = ' ' WHERE pro_num = ?", [pro]);
      expect(await go(staff)).toBe(false);
      await exec("UPDATE QUOTATION_LINE SET quo_company = '__r업체', pay_status = '조정' WHERE pro_num = ?", [pro]);
      expect(await go(staff)).toBe(false);
      await exec("UPDATE QUOTATION_LINE SET pay_status = '대표승인' WHERE pro_num = ?", [pro]);
      expect(await go(staff)).toBe(false);
    } finally {
      expect(num).toBeTruthy();
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    }
  });
});

describe("안내와 기록에는 저장한 뒤의 프로젝트 이름을 적는다", () => {
  const nameOf = async () => (await getProject(pro))!.project_name!;
  it("이름을 바꿔 저장하면 안내 글과 변경 기록 제목이 새 이름이다", async (ctx) => {
    if (!up) return ctx.skip();
    const p = (await getProject(pro))!;
    try {
      const r = await call(saveProject, staff, { pro_num: String(pro), _ver: verOf(p, PROJECT_VER), client: "__r", projectname: "__알새이름", start_date: "2026-01-05", end_date: "", po_gbn: "N", common_project: "team" });
      expect(await nameOf()).toContain("__알새이름");
      expect(r.msg).toBe(`프로젝트를 수정했습니다. (${await nameOf()})`);
      expect((await one<{ t: string }>("SELECT title t FROM app_audit_log WHERE kind = 'project' AND action = '수정' AND target_num = ? ORDER BY id DESC LIMIT 1", [pro]))?.t).toBe(await nameOf());
    } finally {
      await exec("UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [p.project_name, pro]);
    }
  });
  it("승인요청을 누른 순간 남이 이름을 바꿨으면 안내는 바뀐 이름이다", async (ctx) => {
    if (!up) return ctx.skip();
    const was = await nameOf(), neo = `${was} 바뀜`;
    let going!: ReturnType<typeof approve>;
    try {
      await tx(async (c) => {
        await exec("UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [neo, pro], c);
        going = approve(staff, "manager");
        await new Promise((r) => setTimeout(r, 500)); // 옛 이름을 읽고 줄 잠금을 기다리게
      });
      expect((await going).msg).toBe(`승인요청했습니다. (${neo})`);
    } finally {
      await exec("UPDATE fone_project SET project_name = ? WHERE pro_num = ?", [was, pro]);
    }
  });
});

describe("프로젝트 승인은 잠근 뒤 지금 규칙으로 다시 본다", () => {
  it("팀장이 바뀌었으면 앞 팀장의 승인은 서지 않고, 앞 팀장이 올린 요청에 팀장 승인이 따라붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [lead.neo_id]);
    await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_id = ?", [T, lead2.neo_id]);
    try {
      await flags(pro, "YNNN");
      expect(await setProjectFlag(pro, "leader", lead, await seenOf(pro))).toBe(false);
      expect(await flagsOf(pro)).toBe("YNNN");
      await flags(pro, "NNNN");
      await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [lead.neo_id, pro]);
      expect(await setProjectFlag(pro, "manager", lead, await seenOf(pro), undefined, undefined, "PO 없는 행사")).toBe(true);
      expect(await flagsOf(pro)).toBe("YNNN");
      // 지금 팀장이 담당자면 팀장 승인까지 함께
      await flags(pro, "NNNN");
      await exec("UPDATE fone_project SET writeid = ? WHERE pro_num = ?", [lead2.neo_id, pro]);
      expect(await setProjectFlag(pro, "manager", lead2, await seenOf(pro), undefined, undefined, "PO 없는 행사")).toBe(true);
      expect(await flagsOf(pro)).toBe("YYNN");
    } finally {
      await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_id = ?", [T, lead.neo_id]);
      await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [lead2.neo_id]);
    }
  });
  it("PO 번호가 없으면 사유를 적어야 승인요청되고, 사유는 결재 기록과 목록에 남는다. 번호가 있으면 묻지도 적지도 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const row = async () => (await listProjects({ gyear: "all" }, admin, 0, 1000)).list.find((p) => p.pro_num === pro)!;
    await flags(pro, "NNNN");
    expect((await approve(staff, "manager", { po_reason: "  " })).error).toContain("PO 없음 사유를 입력해 주세요");
    expect(await flagsOf(pro)).toBe("NNNN");
    await approve(staff, "manager", { po_reason: "구두 발주" });
    expect(await flagsOf(pro)).toBe("YNNN");
    expect((await approvalLog("project", pro)).at(-1)).toMatchObject({ action: "manager", reason: "구두 발주" });
    expect(await row()).toMatchObject({ po_reason: "구두 발주" });
    // 팀장이 승인한 뒤에도 요청 때의 사유가 보인다
    expect(await setProjectFlag(pro, "leader", lead, await seenOf(pro), await roundOf(pro))).toBe(true);
    expect(await row()).toMatchObject({ po_reason: "구두 발주", last_action: "leader" });
    // 예전 인트라넷에서 다시 올라온 요청에는 사유가 없다: 가져오기가 적은 「승인요청」을 사유로 읽지 않는다
    await logApproval("project", pro, pro, OLD_INTRANET_ACTION, staff, REQUEST_AGAIN);
    expect(await row()).toMatchObject({ po_reason: null });
    await flags(pro, "NNNN");
    await exec("UPDATE fone_project SET po_gbn = 'Y', po_number = 'KA-1, KA-2' WHERE pro_num = ?", [pro]);
    try {
      await approve(staff, "manager", { po_reason: "그사이 번호가 들어옴" });
      expect(await flagsOf(pro)).toBe("YNNN");
      expect((await approvalLog("project", pro)).at(-1)?.reason).toBeNull();
      // 요청한 뒤 번호를 모두 지우는 저장은 막는다: 받으면 사유 없는 「없음」이 결재된다
      const p = (await getProject(pro))!, v = { client: p.client!, client_kor: "", client_name: "", team: "", subteam: p.subteam!, project_quotation: 0, start_date: "", end_date: "", project_place: "", project_target: "",
        project_name: "__알행사", description: "", common_project: "team" };
      await expect(updateProject(pro, verOf(p, PROJECT_VER), { ...v, po_gbn: "N", po_number: "" }, null, staff)).rejects.toThrow("「없음」으로 바꿀 수 없습니다");
      await updateProject(pro, verOf(p, PROJECT_VER), { ...v, po_gbn: "Y", po_number: "KA-3" }, null, staff);
      expect((await getProject(pro))?.po_number).toBe("KA-3");
      // 대표 승인까지 끝난 건은 취소부터 하라고 알린다
      await flags(pro, "YYYY");
      await expect(updateProject(pro, verOf((await getProject(pro))!, PROJECT_VER), { ...v, po_gbn: "N", po_number: "" }, null, admin)).rejects.toThrow("대표 승인을 취소한 뒤");
      // 「없음」과 사유로 요청한 뒤 잘못 입력한 번호는 다시 「없음」으로 되돌릴 수 있다
      await flags(pro, "NNNN");
      await exec("UPDATE fone_project SET po_gbn = 'N', po_number = '' WHERE pro_num = ?", [pro]);
      await approve(staff, "manager", { po_reason: "구두 발주" });
      await updateProject(pro, verOf((await getProject(pro))!, PROJECT_VER), { ...v, po_gbn: "Y", po_number: "KA-9" }, null, staff);
      await updateProject(pro, verOf((await getProject(pro))!, PROJECT_VER), { ...v, po_gbn: "N", po_number: "" }, null, staff);
      expect(await row()).toMatchObject({ po_number: "", po_reason: "구두 발주" });
    } finally {
      await exec("UPDATE fone_project SET po_gbn = 'N', po_number = '' WHERE pro_num = ?", [pro]);
      await flags(pro, "NNNN");
    }
  });
  it("PO 번호도 「없음」도 없으면 저장되지 않고, 여러 번호는 한 칸에 이어 저장된다", async (ctx) => {
    if (!up) return ctx.skip();
    const p = (await getProject(pro))!;
    const base = { pro_num: String(pro), _ver: verOf(p, PROJECT_VER), client: "__r", projectname: "__알행사", start_date: "2026-01-05", end_date: "", common_project: "team" };
    expect((await call(saveProject, staff, base)).error).toContain("PO 번호를 입력하거나 「없음」에 체크해 주세요");
    expect((await call(saveProject, staff, { ...base, po_number: "가".repeat(46) })).error).toContain("45자까지");
    expect((await getProject(pro))?.po_number ?? "").toBe("");
    const long = Array.from({ length: 5 }, (_, i) => `PO-2026-${i}-${"0".repeat(20)}`).join(",");
    await call(saveProject, staff, { ...base, po_number: long });
    expect(await getProject(pro)).toMatchObject({ po_gbn: "Y", po_number: long.replaceAll(",", ", ") });
    await exec("UPDATE fone_project SET po_gbn = 'N', po_number = '' WHERE pro_num = ?", [pro]);
  });
  it("등록자도 대신 요청할 사람도 아니면 승인요청이 서지 않고, 팀장이 없는 팀은 요청을 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await setProjectFlag(pro, "manager", admin)).toBe(false);
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [lead.neo_id]);
    try {
      await expect(setProjectFlag(pro, "manager", staff)).rejects.toThrow(/팀장이 없어 승인요청할 수 없습니다/);
    } finally {
      await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_id = ?", [T, lead.neo_id]);
    }
    expect(await flagsOf(pro)).toBe("NNNN");
  });
  it("관리팀 칸이 비어 있는 옛 대표 승인도 대표가 취소할 수 있다(단추와 저장이 같은 조건)", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YYNY");
    expect(projectActions(ceo, (await getProject(pro))!, lead.neo_id)).toContain("ceoCancel");
    expect((await approve(ceo, "ceoCancel", why)).msg).toMatch(/승인을 취소했습니다/);
    expect(await flagsOf(pro)).toBe("NNNN");
  });
});

describe("처리하지 못한 프로젝트 결재의 안내", () => {
  it("누른 대로 이미 처리돼 있을 때만 완료 쪽 안내이고, 처리되지 않았으면 오류다", async (ctx) => {
    if (!up) return ctx.skip();
    // 이미 팀장 승인됨(다음 결재 대기)
    await flags(pro, "YYNN");
    expect(await approve(lead, "leader")).toEqual({ msg: expect.stringMatching(/^이미 처리된 결재입니다/), error: undefined });
    // 요청 칸이 비어 있을 뿐 반려된 적이 없다: 반려된 것처럼 보이지 않는다
    await flags(pro, "NNNN");
    expect(await approve(lead, "leaderReject", why)).toEqual({ msg: undefined, error: expect.any(String) });
    expect(await approve(lead, "leader")).toEqual({ msg: undefined, error: expect.any(String) });
    // 정말 반려되어 돌아온 것을 옛 화면에서 다시 반려하면 안내다
    expect((await approve(staff, "manager")).msg).toMatch(/승인요청했습니다/);
    expect((await approve(lead, "leaderReject", why)).msg).toMatch(/반려했습니다/);
    expect(await approve(lead, "leaderReject", why)).toEqual({ msg: expect.any(String), error: undefined });
    expect(await flagsOf(pro)).toBe("NNNN");
  });
  it("다른 사람이 먼저 반려했거나 내가 다른 사유로 다시 반려하면, 고른 사유는 저장되지 않았다고 오류로 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const other = { error: expect.stringMatching(/이미 반려된 건입니다.*방금 선택한 반려 사유는 저장하지 않았습니다/), msg: undefined };
    expect((await approve(staff, "manager")).msg).toMatch(/승인요청했습니다/);
    expect((await approve(lead, "leader")).msg).toMatch(/승인했습니다/);
    expect((await approve(admin, "adminReject", why)).msg).toMatch(/반려했습니다/);
    expect((await approve(admin, "adminReject", why)).error).toBeUndefined(); // 두 번 보낸 같은 반려
    const before = (await approvalLog("project", pro)).length;
    expect(await approve({ ...admin, neo_id: ceo.neo_id }, "adminReject", why)).toEqual(other);
    expect(await approve(admin, "adminReject", { reason_pick: DEFAULT_REJECT_REASONS[1] })).toEqual(other);
    expect((await approvalLog("project", pro)).length).toBe(before);
  });
});

describe("프로젝트 승인요청 차례(round)", () => {
  const moved = /취소되었다가 다시 올라왔습니다/;
  it("옛 화면의 승인·반려·승인 취소는 거둬졌다가 다시 올라온 요청에 들어가지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await approve(staff, "manager")).msg).toMatch(/승인요청했습니다/);
    const old = { [ROUND_FIELD]: await roundOf(pro) };
    expect((await approve(lead, "leaderReject", why)).msg).toMatch(/반려했습니다/);
    expect((await approve(staff, "manager")).msg).toMatch(/승인요청했습니다/);
    expect((await approve(lead, "leader", old)).error).toMatch(moved);
    expect((await approve(lead, "leaderReject", { ...why, ...old })).error).toMatch(moved);
    expect((await approve(lead, "leader", { [ROUND_FIELD]: "" })).error).toMatch(moved);
    expect(await flagsOf(pro)).toBe("YNNN");
    await flags(pro, "YYYY");
    expect((await approve(ceo, "ceoCancel", { ...why, ...old })).error).toMatch(moved);
    expect(await flagsOf(pro)).toBe("YYYY");
    expect((await approve(ceo, "ceoCancel", why)).msg).toMatch(/승인을 취소했습니다/);
  });
  it("목록이 주는 차례가 저장이 보는 차례와 같고, 폼 셋이 모두 보낸다", async (ctx) => {
    const form = fs.readFileSync("src/components/ProjectApprove.tsx", "utf8");
    // 차례는 ActionForm 의 round 로 보낸다(숨은 칸은 ActionForm 이 그린다): 승인·반려 폼이 하나도 빠지지 않게
    const forms = form.match(/<ActionForm [^\n]*/g) ?? [];
    expect(forms).toHaveLength(3);
    for (const f of forms) expect(f).toMatch(/round=\{p\.round\}/);
    if (!up) return ctx.skip();
    const row = async () => String((await listProjects({ gyear: "all", client: "__r" }, admin, 0, 50)).list.find((p) => p.pro_num === pro)?.round);
    expect(await row()).toBe("0");
    await approve(staff, "manager");
    expect(await row()).toBe(await roundOf(pro));
    expect(await row()).not.toBe("0");
  });
});

describe("승인요청 뒤 행사일이 미래로 바뀐 프로젝트", () => {
  const future = () => exec("UPDATE fone_project SET project_date = '2099.01.05' WHERE pro_num = ?", [pro]);
  it("승인은 까닭을 알리고 막고, 반려는 된다", async (ctx) => {
    if (!up) return ctx.skip();
    await approve(staff, "manager");
    await future();
    for (const [f, m, a] of [["YNNN", lead, "leader"], ["YYNN", admin, "admin"], ["YYYN", ceo, "ceo"]] as const) {
      await flags(pro, f);
      expect((await approve(m, a)).error).toMatch(/행사일이 바뀌어/);
      expect(await flagsOf(pro)).toBe(f);
    }
    expect((await approve(ceo, "ceoReject", why)).msg).toMatch(/반려했습니다/);
  });
  it("예전 인트라넷에서 요청했거나 요청 기록이 없는 옛 건은 그대로 승인한다", async (ctx) => {
    if (!up) return ctx.skip();
    await future();
    await flags(pro, "YNNN");
    expect((await approve(lead, "leader")).msg).toMatch(/승인했습니다/);
    await logApproval("project", pro, pro, OLD_INTRANET_ACTION, staff, REQUEST_AGAIN);
    expect((await approve(admin, "admin")).msg).toMatch(/승인했습니다/);
  });
});

describe("승인은 견적 줄을 잠그고 본 내용과 견준다", () => {
  it("업체 이름 바꾸기가 아직 끝나지 않았으면 기다렸다가, 바뀐 줄을 보고 승인하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await insertLine(pro, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: "__r업체" } as never, staff.neo_id, pool());
    try {
      await flags(pro, "YYNN");
      const seen = await seenOf(pro);
      let going: Promise<unknown> | undefined;
      await tx(async (c) => {
        // masters.renameCopies 처럼 프로젝트 행은 잠그지 않고 줄만 바꾼다
        await exec("UPDATE QUOTATION_LINE SET quo_company = '__r업체기획' WHERE pro_num = ?", [pro], c);
        going = setProjectFlag(pro, "admin", admin, seen, await roundOf(pro)).then((v) => v, (e: Error) => e.message);
        const first = await Promise.race([going, new Promise((r) => setTimeout(() => r("기다림"), 700))]);
        expect(first).toBe("기다림");
      }, undefined, { readCommitted: true });
      expect(await going).toMatch(/견적이 바뀌었습니다/);
      expect(await flagsOf(pro)).toBe("YYNN");
    } finally {
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    }
  });
});

describe("프로젝트 결재 안내", () => {
  it("승인 기록은 변경 기록과 같은 이름표로 보이고 안쪽 동작 이름을 내보내지 않는다", () => {
    expect(approvalStepLabel(OLD_INTRANET_ACTION)).toBe("예전 인트라넷에서 결재 상태나 내용이 바뀜");
    for (const a of ["manager", "leader", "admin", "ceo", "leaderReject", "ceoCancel", "reopen", "모르는것", "toString"]) expect(approvalStepLabel(a)).toMatch(/^[가-힣 ]+$/);
    expect(fs.readFileSync("src/app/(app)/projects/[id]/edit/page.tsx", "utf8")).toMatch(/approvalStepLabel\(l\.action\)/);
  });
  it("단추가 있는 승인 칸은 인쇄할 글자를 함께 낸다", () => {
    const btn = fs.readFileSync("src/app/(app)/projects/page.tsx", "utf8").split("const btn =")[1].split("const returned")[0];
    expect(btn).toMatch(/<span className="printonly">\{show\.includes\("manager"\) \? "요청 전" : show\.includes\("ceoCancel"\) \? "승인" : "대기"\}/);
  });
  it("프로젝트 반려 사유 목록에서 고르고, 덧붙일 말은 사유 뒤에 이어 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YNNN");
    await approve(lead, "leaderReject", { reason_pick: DEFAULT_PROJECT_REJECT_REASONS[0], reason_more: " 무대 실행가 빠짐 " });
    expect(await flagsOf(pro)).toBe("NNNN");
    expect((await approvalLog("project", pro)).at(-1)).toMatchObject({ action: "leaderReject", reason: `${DEFAULT_PROJECT_REJECT_REASONS[0]} · 무대 실행가 빠짐` });
  });
  it("PO 없음 사유도 목록에서 고를 수 있고, 목록에 없는 값은 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "NNNN");
    expect((await approve(staff, "manager", { po_reason_pick: "", po_reason: "" })).error).toContain("PO 없음 사유를 선택해 주세요");
    expect((await approve(staff, "manager", { po_reason_pick: "없는 사유", po_reason: "" })).error).toContain("「없는 사유」");
    expect(await flagsOf(pro)).toBe("NNNN");
    await approve(staff, "manager", { po_reason_pick: DEFAULT_PO_REASONS[0], po_reason: "", po_reason_more: "1월 말 예정" });
    expect((await approvalLog("project", pro)).at(-1)).toMatchObject({ action: "manager", reason: `${DEFAULT_PO_REASONS[0]} · 1월 말 예정` });
  });
  it("승인 취소는 「취소 사유」, 반려는 「반려 사유」로 묻는다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YYYY");
    expect((await approve(ceo, "ceoCancel")).error).toBe("취소 사유를 선택해 주세요.");
    expect((await approve(ceo, "ceoCancel", { reason_pick: REASON_ETC })).error).toBe("취소 사유를 입력해 주세요.");
    await flags(pro, "YNNN");
    expect((await approve(lead, "leaderReject")).error).toBe("반려 사유를 선택해 주세요.");
  });
  it("반려 안내는 다시 요청할 사람을 알린다: 등록자가 없으면 담당 팀 팀장이나 관리팀", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YNNN");
    expect((await approve(lead, "leaderReject", why)).msg).toMatch(/담당자가 수정해 다시 승인요청합니다/);
    await flags(pro, "YNNN");
    await exec("UPDATE fone_project SET writeid = '__r_없는사람' WHERE pro_num = ?", [pro]);
    const r = await approve(lead, "leaderReject", why);
    expect(r.msg).toMatch(/담당 팀 팀장이나 관리팀이 수정해 다시 승인요청합니다/);
    expect(r.msg).not.toMatch(/담당자가/);
  });
  it("늦게 누른 단추에는 지금 상태를 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await flags(pro, "YYNN");
    expect((await approve(lead, "leader")).msg).toMatch(/관리팀 승인 대기 중인/); // 이미 승인됨
    expect((await approve(lead, "leaderReject", why)).error).toMatch(/관리팀 승인 대기 중인/);
    expect((await approve(admin, "adminReject", why)).msg).toMatch(/반려했습니다/);
    expect((await approve(admin, "admin")).error).toMatch(/관리팀 반려.*다시 승인요청해야 하는/);
    // 차례는 그대로인데 담당이 아니면 그렇다고 알린다
    await flags(pro, "YNNN");
    expect((await approve(lead2, "leader")).error).toMatch(/팀장 승인 대기 중인.*맡은 사람만/);
    await flags(pro, "YYYY");
    expect((await approve(admin, "adminReject", why)).error).toMatch(/대표 승인까지 끝난/);
    expect((await approvalLog("project", pro)).filter((x) => x.action === "admin")).toHaveLength(0);
  });
});

describe("프로젝트 삭제는 목록에서 본 내용일 때만", () => {
  it("목록의 삭제 칸이 본 내용 지문을 보낸다", () => {
    const form = fs.readFileSync("src/app/(app)/projects/page.tsx", "utf8").split("action={removeProject}")[1].split("</ActionForm>")[0];
    expect(form).toMatch(/ver=\{del\.ver\}/);
  });
  it("화면을 연 뒤 견적 항목이 늘었으면 지우지 않고, 지문이 비어도 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await make();
    const delSeen = async () => (await projectDeleteSeen([(await getProject(n))!])).get(n)!.ver;
    const old = await delSeen();
    await insertLine(n, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: "__r업체" } as never, staff.neo_id, pool());
    const del = (seen: string) => call(removeProject, staff, { pro_num: String(n), back: "/projects", _ver: seen });
    expect((await del(old)).error).toContain(STALE_DELETE);
    expect((await del("")).error).toContain(STALE_DELETE);
    expect(await getProject(n)).toBeTruthy();
    // 함께 지워지는 이월 표시·대조표 값도 본 것과 같아야 한다
    let was = await delSeen();
    await exec("INSERT INTO app_project_carry (pro_num, to_year, kept_year, by_id, by_name, updated_at) VALUES (?, 2027, NULL, 'x', 'x', '2026-01-01 00:00:00')", [n]);
    expect((await del(was)).error).toContain(STALE_DELETE);
    await exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, by_id, by_name, updated_at) VALUES (?, 2026, 1, 1, '', 'x', 'x', '2026-01-01 00:00:00')", [n]);
    was = await delSeen();
    await exec("UPDATE app_ledger SET sales = 2 WHERE pro_num = ?", [n]);
    // 대조표가 있는 프로젝트는 관리팀만 지운다: 등록자가 관리팀인 때 (삭제도 잠근 뒤 직원 표의 지금 팀으로 본다)
    const role = (m: Member) => exec("UPDATE fone_member SET neo_team = ?, neo_subteam = ?, neo_manager = ? WHERE neo_id = ?", [m.neo_team, m.neo_subteam, m.neo_manager, staff.neo_id]);
    await role(admin);
    try {
      expect((await call(removeProject, { ...admin, neo_id: staff.neo_id }, { pro_num: String(n), back: "/projects", _ver: was })).error).toContain(STALE_DELETE);
    } finally {
      await role(staff);
    }
    await exec("DELETE FROM app_ledger WHERE pro_num = ?", [n]);
    expect((await del(await delSeen())).msg).toMatch(/견적 항목 1건도 함께/);
    expect(await getProject(n)).toBeUndefined();
    await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [n]);
  });
});

describe("법인카드 사용은 지금 볼 수 있는 프로젝트에만 붙인다", () => {
  const v = (event_num: number) => ({ ...cat, gubun: "", neo_team: "기획실", neo_subteam: T, card_gbn: CARD, event_num, event_tit: "t", event_date: "t", used_date: "2026.01.05", used_name: staff.neo_name });
  const item = { used_date: "2026.12.01", used_name: "x", reason: "식대", money: 1000, remark: "" };
  const gone = /담당 팀이나 공통 여부가 바뀌어/;
  const move = (n: number) => exec("UPDATE fone_project SET subteam = '__r다른팀' WHERE pro_num = ?", [n]);
  it("화면을 연 뒤 담당 팀이 바뀐 프로젝트에는 등록도, 옮기기도 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [id] = await insertCardUses(v(pro), [item], staff);
    const ver = async () => verOf(await getCardUse(id), CARD_VER);
    await move(other);
    await expect(insertCardUses(v(other), [item], staff)).rejects.toThrow(gone);
    await expect(updateCardUse(id, await ver(), v(other), item, staff)).rejects.toThrow(gone);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM CARD_USED WHERE event_num = ?", [other]))?.n).toBe(0);
    expect(Number((await getCardUse(id))?.event_num)).toBe(pro);
    // 관리팀은 팀과 상관없이 볼 수 있다
    await updateCardUse(id, await ver(), v(other), item, admin);
    expect(await deleteCardUse(id, (await cardDeleteSeen([(await getCardUse(id))!])).get(id)!, admin)).toBe(true);
  });
});

/**
 * 시험이 없던 핵심 흐름을 서버 동작 그대로 로컬 DB 에서 돌린다.
 *   비밀번호 바꾸기(내 정보) · 반려 메일 · 직원 추가·수정·삭제(자기 계정·마지막 관리팀 보호) · 관리팀 복구.
 *   전환 본체는 tests/cutover-body.test.ts. 로그인 정책은 12-16 결정대로라 여기서 보지 않는다.
 * 로그인은 시험 직원으로 바꿔 끼우고(session), 화면 이동(redirect)은 주소를 담은 오류로 받는다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const who = vi.hoisted(() => ({
  me: null as unknown,
  over: {} as Record<string, unknown>,
  started: [] as number[],
  /** 이 기기 로그인을 이어 주지 못했을 때 저장 안내 뒤에 붙는 말 */
  resumeSays: "",
  cuts: [] as number[],
  /** 메일 서버 흉내: 보낸 편지를 모은다. fail 이 있으면 그 까닭으로 실패한다 */
  smtp: { sent: [] as { opts: Record<string, unknown>; mail: Record<string, unknown> }[], fail: "" },
}));
// 실제 메일 서버 대신(검사 서버는 메일 포트를 열 수 없다) 보내는 곳만 바꿔 끼운다. 포트 검사·설정 읽기·기록은 실제 코드 그대로
vi.mock("nodemailer", () => ({
  default: {
    createTransport: (opts: Record<string, unknown>) => ({
      sendMail: async (mail: Record<string, unknown>) => {
        if (who.smtp.fail) throw new Error(who.smtp.fail);
        who.smtp.sent.push({ opts, mail });
        return { messageId: "fake" };
      },
    }),
  },
}));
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
vi.mock("@/lib/session", () => ({
  requireUser: async () => who.me,
  requireMgmt: async () => who.me,
  requireAdminTeam: async () => who.me,
  currentUser: async () => who.me,
  startSession: async (no: number, cut: number) => void (who.started.push(no), who.cuts.push(cut)),
  resumeSession: async (no: number, cut: number) => {
    who.started.push(no);
    who.cuts.push(cut);
    return who.resumeSays;
  },
}));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const { DEFAULTS } = await import("@/lib/settingsRules");
  // 기본 설정에서 한 칸씩 바꾼다(로컬 DB 설정값·배포 환경 변수에 따라 답이 바뀌지 않게)
  return { ...real, getSettings: async () => ({ ...DEFAULTS, ...who.over }), readSettingsNow: async () => ({ ...DEFAULTS, ...who.over }) };
});

import { newOnceToken as newToken } from "@/lib/onceToken";
import { exec, one, pool, rows } from "@/lib/db";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { dropClient, makeClient } from "./clientFixture";
import { ACTOR_CHANGED } from "@/lib/audit";
import { ADMIN_SUBTEAM, type Member } from "@/lib/roles";
import { adminTeamSql, activeSql } from "@/lib/roleSql";
import { deleteMember, getMemberById, getMemberByNo, insertMember, MEMBER_VER, passwordMatches, PROFILE_VER, updateMember } from "@/lib/repo/members";
import { STALE_SAVE, verOf } from "@/lib/ver";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { insertLine } from "@/lib/repo/lines";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { getPayment, savePayment } from "@/lib/repo/payments";
import { requestTransition } from "@/lib/rules";
import { DEFAULT_REJECT_REASONS } from "@/lib/reasons";
import { likeText } from "./likeStart";

const P = "__c_";
const IDS = [`${P}me`, `${P}other`, `${P}new`, `${P}staff`, `${P}lead`, `${P}rec`, `${P}recnew`];
const CO = "__c업체";
const TEAM = "__c시험팀";
const cat = { cate1: 43, cate2: 1000, cate1_text: "검사대분류", cate2_text: "검사소분류" };

let up = false;
let me: Member;
const memberOf = async (id: string) => (await getMemberById(id))!;
const auditOf = (id: string) =>
  rows<{ action: string; detail: string; actor_id: string }>("SELECT action, detail, actor_id FROM app_audit_log WHERE kind = 'member' AND title LIKE ? ORDER BY id", [`%(${id})`]);
const hashOf = async (id: string) => (await one<{ h: string }>("SELECT pass_hash h FROM app_member_auth WHERE neo_id = ?", [id]))?.h;
const cutOf = async (id: string) => (await one<{ t: number }>("SELECT cut_at t FROM app_session_cut WHERE neo_id = ?", [id]))?.t;

async function clean() {
  const marks = IDS.map(() => "?").join(",");
  await exec(`DELETE FROM app_audit_log WHERE kind = 'member' AND (${IDS.map(() => "title LIKE ?").join(" OR ")})`, IDS.map((i) => `%(${likeText(i)})`));
  // 시험 아이디가 남긴 기록도 지운다: 기록이 있는 아이디는 다시 등록되지 않는다(불편-31)
  await exec(`DELETE FROM app_audit_log WHERE actor_id IN (${marks})`, IDS);
  await exec(`DELETE FROM app_approval_log WHERE actor_id IN (${marks})`, IDS);
  await exec(`DELETE FROM app_member_auth WHERE neo_id IN (${marks})`, IDS);
  await exec(`DELETE FROM app_session_cut WHERE neo_id IN (${marks})`, IDS);
  await exec(`DELETE FROM fone_member WHERE neo_id IN (${marks})`, IDS);
}
async function addMember(id: string, name: string, subteam: string, manager = "", pass = "first-pass-1") {
  await insertMember({ neo_id: id, neo_name: name, neo_team: "", neo_subteam: subteam, neo_manager: manager, neo_auth: 1, neo_mail: "" }, pass);
  return memberOf(id);
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await clean();
  me = await addMember(`${P}me`, "시험관리", ADMIN_SUBTEAM);
});
afterAll(async () => {
  if (up) await clean();
  if (up) await dropClient("__c");
  await pool().end();
});
beforeEach(() => {
  who.me = me;
  who.over = {};
  who.started = [];
  who.resumeSays = "";
  who.cuts = [];
  who.smtp = { sent: [], fail: "" };
});

async function moved(p: Promise<unknown>): Promise<{ error?: string; msg?: string }> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof Moved)) throw e;
    const q = new URL(e.url, "http://x").searchParams;
    return { error: q.get("error") ?? undefined, msg: q.get("msg") ?? undefined };
  }
  throw new Error("화면을 옮기지 않았다");
}
const form = (v: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  return fd;
};

describe("비밀번호 바꾸기 (내 정보)", () => {
  const profile = async (v: Record<string, string>) => {
    const { saveProfile } = await import("@/app/(app)/profile/actions");
    return moved(saveProfile(form({ neo_name: "시험관리", _ver: verOf(await memberOf(me.neo_id), PROFILE_VER), ...v })));
  };
  it("지금 비밀번호가 틀리면 아무것도 바꾸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const h = await hashOf(me.neo_id);
    expect((await profile({ neo_name: "바뀐이름", current: "wrong-pass", next: "new-pass-12", next2: "new-pass-12" })).error).toMatch(/현재 비밀번호가 맞지/);
    expect(await hashOf(me.neo_id)).toBe(h);
    expect((await memberOf(me.neo_id)).neo_name).toBe("시험관리");
  });
  it("새 비밀번호 두 칸이 다르거나 짧으면 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await profile({ current: "first-pass-1", next: "new-pass-12", next2: "new-pass-13" })).error).toMatch(/서로 다릅니다/);
    who.over = { passMin: 20 };
    expect((await profile({ current: "first-pass-1", next: "new-pass-12", next2: "new-pass-12" })).error).toMatch(/20자 이상/);
  });
  it("맞으면 이름·비밀번호·로그인 끊기·변경 기록이 함께 저장되고, 이 기기는 이어 준다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [me.neo_id]);
    const r = await profile({ neo_name: "시험관리2", current: "FIRST-PASS-1", next: "new-pass-12", next2: "new-pass-12" });
    expect(r.msg).toMatch(/비밀번호를 바꿨습니다/);
    expect(await passwordMatches(me.neo_id, "new-pass-12")).toBe(true);
    expect(await passwordMatches(me.neo_id, "first-pass-1")).toBe(false);
    expect(await cutOf(me.neo_id)).toBeGreaterThan(0);
    expect(who.started).toEqual([me.neo_no]);
    expect(who.cuts).toEqual([await cutOf(me.neo_id)]); // 이 저장이 올린 끊기 판 번호로 이어 준다
    expect((await memberOf(me.neo_id)).neo_name).toBe("시험관리2");
    const log = (await auditOf(me.neo_id)).at(-1)!;
    expect(log.action).toBe("수정");
    expect(log.detail).toMatch(/비밀번호를 바꿨습니다/);
    expect(log.detail).not.toMatch(/new-pass-12/);
  });
  it("화면을 연 뒤 직원 현황에서 이름이 바뀌었으면 덮지 않고, 비밀번호도 바꾸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveProfile } = await import("@/app/(app)/profile/actions");
    const seen = verOf(await memberOf(me.neo_id), PROFILE_VER);
    await exec("UPDATE fone_member SET neo_name = '다른사람이고침' WHERE neo_no = ?", [me.neo_no]);
    const h = await hashOf(me.neo_id);
    const r = await moved(saveProfile(form({ neo_name: "내가고침", _ver: seen, current: "new-pass-12", next: "new-pass-34", next2: "new-pass-34" })));
    expect(r.error).toContain(STALE_SAVE);
    expect((await memberOf(me.neo_id)).neo_name).toBe("다른사람이고침");
    expect(await hashOf(me.neo_id)).toBe(h);
    await exec("UPDATE fone_member SET neo_name = '시험관리' WHERE neo_no = ?", [me.neo_no]);
  });
});

describe("직원 추가·수정·삭제", () => {
  const save = async (v: Record<string, string>) => {
    const { saveMember } = await import("@/app/(app)/members/actions");
    // 새 직원 폼에는 두 번 등록 막기 표가 있다(화면의 <Once />)
    return moved(saveMember(form({ neo_leader: "N", neo_auth: "1", neo_mail: "", ...(v.neo_no ? {} : { _once: newToken() }), ...v })));
  };
  const remove = async (no: number) => {
    const { removeMember } = await import("@/app/(app)/members/actions");
    return moved(removeMember(form({ neo_no: String(no), _ver: verOf(await getMemberByNo(no), MEMBER_VER) })));
  };

  it("추가: 아이디·비밀번호가 있어야 하고, 같은 아이디는 받지 않으며, 저장하면 비밀번호·변경 기록이 함께 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await save({ neo_name: "새직원", neo_id: `${P}new`, neo_subteam: "기획1팀" })).error).toMatch(/아이디와 비밀번호/);
    expect((await save({ neo_name: "새직원", neo_id: `${P}new`, neo_subteam: "기획1팀", neo_pass: "ab" })).error).toMatch(/4자 이상/);
    expect((await save({ neo_name: "새직원", neo_id: `${P}new`, neo_subteam: "기획1팀", neo_pass: "new-member-1", neo_mail: "메일아님" })).error).toMatch(/메일 주소 형식/);
    const r = await save({ neo_name: "새직원", neo_id: `${P}new`, neo_subteam: "기획1팀", neo_pass: "new-member-1" });
    expect(r.msg).toMatch(/등록했습니다/);
    const m = await memberOf(`${P}new`);
    expect(m).toMatchObject({ neo_name: "새직원", neo_subteam: "기획1팀", neo_team: "기획실", neo_manager: "" });
    expect(await passwordMatches(`${P}new`, "new-member-1")).toBe(true);
    expect((await auditOf(`${P}new`)).map((x) => x.action)).toEqual(["추가"]);
    expect((await auditOf(`${P}new`))[0].detail).not.toMatch(/new-member-1/);
    // 「팀장」과 「차단」을 함께 고르면 「팀장아님」으로 저장되고, 변경 기록도 저장된 대로다
    expect((await save({ neo_name: "차단직원", neo_id: `${P}staff`, neo_subteam: "기획1팀", neo_pass: "new-member-1", neo_leader: "Y", neo_auth: "0" })).msg).toMatch(/등록했습니다/);
    const values = JSON.parse((await auditOf(`${P}staff`))[0].detail).values;
    expect([(await memberOf(`${P}staff`)).neo_manager, values.neo_manager, values.neo_auth]).toEqual(["", undefined, "0"]);
    expect((await remove((await memberOf(`${P}staff`)).neo_no)).msg).toMatch(/차단직원 직원을 삭제했습니다/);
    expect((await save({ neo_name: "또직원", neo_id: `${P}new`, neo_subteam: "기획2팀", neo_pass: "new-member-2" })).error).toMatch(/이미 있는 아이디/);
  });
  it("추가: 이미 저장된 전송을 다시 보내면 「이미 있는 아이디」가 아니라 첫 결과로 답하고, 두 번 등록하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const v = { neo_name: "두번직원", neo_id: `${P}recnew`, neo_subteam: "기획1팀", neo_pass: "twice-pass-1", _once: newToken() };
    const first = await save(v);
    expect(first.msg).toMatch(/등록했습니다/);
    const again = await save(v);
    expect(again.error).toBeUndefined();
    expect(again.msg).toContain("등록했습니다");
    expect((await auditOf(v.neo_id)).length).toBe(1);
    expect((await remove((await memberOf(v.neo_id)).neo_no)).error).toBeUndefined();
    await exec("DELETE FROM app_audit_log WHERE kind = 'member' AND title LIKE ?", [`%(${likeText(v.neo_id)})`]);
  });
  it("수정: 화면을 연 뒤 바뀌었으면 덮지 않는다. 비밀번호를 바꾸면 그 직원의 로그인이 끊긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const m = await memberOf(`${P}new`);
    const ver = verOf(m, MEMBER_VER);
    await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [m.neo_id]);
    const ok = await save({ neo_no: String(m.neo_no), _ver: ver, neo_name: "새직원2", neo_id: m.neo_id, neo_subteam: "기획2팀", neo_pass: "new-member-3" });
    expect(ok.msg).toMatch(/저장했습니다.*비밀번호도 바꿨습니다/);
    expect(await memberOf(m.neo_id)).toMatchObject({ neo_name: "새직원2", neo_subteam: "기획2팀" });
    expect(await passwordMatches(m.neo_id, "new-member-3")).toBe(true);
    expect(await cutOf(m.neo_id)).toBeGreaterThan(0);
    // 남의 비밀번호를 바꿨으면 내 로그인은 그대로 둔다
    expect(who.started).toEqual([]);
    // 옛 지문(처음 연 화면)으로 다시 저장하면 받지 않는다
    const stale = await save({ neo_no: String(m.neo_no), _ver: ver, neo_name: "옛화면", neo_id: m.neo_id, neo_subteam: "기획1팀" });
    expect(stale.error).toContain(STALE_SAVE);
    expect((await memberOf(m.neo_id)).neo_name).toBe("새직원2");
  });
  it("자기 계정은 막거나 관리팀 밖으로 옮기거나 삭제할 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const m = await memberOf(me.neo_id);
    const base = { neo_no: String(m.neo_no), _ver: verOf(m, MEMBER_VER), neo_name: m.neo_name ?? "", neo_id: m.neo_id };
    expect((await save({ ...base, neo_subteam: ADMIN_SUBTEAM, neo_auth: "0" })).error).toMatch(/자기 계정은 로그인을 막거나/);
    expect((await save({ ...base, neo_subteam: "기획1팀" })).error).toMatch(/자기 계정은 로그인을 막거나/);
    expect((await remove(m.neo_no)).error).toMatch(/자기 계정은 삭제할 수 없습니다/);
    expect(await memberOf(me.neo_id)).toMatchObject({ neo_subteam: ADMIN_SUBTEAM, neo_auth: 1 });
  });
  it("마지막 관리팀 계정은 막거나 옮기거나 삭제할 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const other = await addMember(`${P}other`, "다른관리", ADMIN_SUBTEAM);
    // 로그인할 수 있는 관리팀이 「나」와 other 둘뿐인 모습을 만든다(다른 관리팀 계정은 잠깐 막았다가 되돌린다)
    const others = await rows<{ neo_no: number; neo_auth: number | null }>(
      `SELECT neo_no, neo_auth FROM fone_member WHERE ${adminTeamSql("neo_subteam")} AND ${activeSql("")} AND neo_id NOT IN (?, ?)`, [me.neo_id, other.neo_id]);
    try {
      for (const o of others) await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_no = ?", [o.neo_no]);
      // 나와 other 둘이 남았을 때: other 를 막아도 내가 남으므로 된다
      const block = { neo_no: String(other.neo_no), _ver: verOf(other, MEMBER_VER), neo_name: "다른관리", neo_id: other.neo_id, neo_subteam: ADMIN_SUBTEAM, neo_auth: "0" };
      expect((await save(block)).msg).toMatch(/저장했습니다/);
      await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_no = ?", [other.neo_no]);
      // 내가 막혔으면(막히기 전에 연 화면에서 요청을 보냄) 저장하는 순간의 자격으로 보아 아무것도 고치지 못한다
      await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_no = ?", [me.neo_no]);
      const last = await memberOf(other.neo_id);
      const base = { neo_no: String(last.neo_no), _ver: verOf(last, MEMBER_VER), neo_name: "다른관리", neo_id: last.neo_id };
      expect((await save({ ...base, neo_name: "막힌내가고침", neo_subteam: ADMIN_SUBTEAM })).error).toBe(ACTOR_CHANGED);
      expect((await save({ neo_name: "새직원", neo_id: `${P}staff`, neo_subteam: "기획1팀", neo_pass: "new-member-1" })).error).toBe(`${ACTOR_CHANGED} 비밀번호는 다시 채워지지 않으니 한 번 더 입력해 주세요.`);
      expect((await remove(last.neo_no)).error).toBe(ACTOR_CHANGED);
      expect(await getMemberById(`${P}staff`)).toBeUndefined();
      // other 하나만 남았을 때 other 를 막거나 옮기거나 지우면 아무도 남지 않는다: 저장하는 사람과 상관없이 저장 함수가 막는다
      const v = { neo_name: "다른관리", neo_team: "", neo_subteam: ADMIN_SUBTEAM, neo_manager: "", neo_auth: 1, neo_mail: "" };
      await expect(updateMember(last.neo_no, base._ver, { ...v, neo_subteam: "기획1팀" })).rejects.toThrow(/하나도 남지 않게/);
      await expect(updateMember(last.neo_no, base._ver, { ...v, neo_auth: 0 })).rejects.toThrow(/하나도 남지 않게/);
      await expect(deleteMember(last.neo_no, base._ver)).rejects.toThrow(/하나도 남지 않게/);
      expect(await memberOf(other.neo_id)).toMatchObject({ neo_name: "다른관리", neo_subteam: ADMIN_SUBTEAM, neo_auth: 1 });
      // 내가 로그인할 수 있는 상태여도 비밀번호를 틀려 잠겨 있으면 남는 관리팀으로 세지 않는다 (5차 검토 44)
      await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_no = ?", [me.neo_no]);
      await exec("INSERT INTO app_member_auth (neo_id, pass_hash, fail_count, locked_at, updated_at) VALUES (?, 'x', 5, '2026-01-01 00:00:00', '2026-01-01 00:00:00') ON DUPLICATE KEY UPDATE locked_at = VALUES(locked_at)", [me.neo_id]);
      expect((await remove(last.neo_no)).error).toMatch(/하나도 남지 않게/);
      await exec("UPDATE app_member_auth SET locked_at = NULL WHERE neo_id = ?", [me.neo_id]);
      // 이름만 고치는 것은 된다(관리팀으로 남으므로)
      await updateMember(last.neo_no, base._ver, { ...v, neo_name: "다른관리2" });
      expect((await memberOf(other.neo_id)).neo_name).toBe("다른관리2");
    } finally {
      for (const o of others) await exec("UPDATE fone_member SET neo_auth = ? WHERE neo_no = ?", [o.neo_auth, o.neo_no]);
      await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_no = ?", [me.neo_no]);
    }
  });
  it("화면을 연 뒤 다른 사람이 정한 팀장은 말없이 바꾸지 않고, 새로 불러온 화면(지금 팀장을 보임)에서는 바꾼다", async (ctx) => {
    if (!up) return ctx.skip();
    // 진짜 팀의 팀장을 건드리지 않게 시험 팀에 둔다: 목록에 없는 팀이어도 지금 팀 그대로 두는 저장은 된다
    const [lead, a] = [await addMember(`${P}lead`, "먼저팀장", TEAM, TEAM), await addMember(`${P}staff`, "팀원", TEAM)];
    const base = { neo_no: String(a.neo_no), _ver: verOf(a, MEMBER_VER), neo_name: "팀원", neo_id: a.neo_id, neo_subteam: TEAM, neo_leader: "Y" };
    for (const _leaders of [undefined, "{}", "깨진 글자", JSON.stringify({ [TEAM]: [a.neo_no] })])
      expect((await save({ ...base, ...(_leaders === undefined ? {} : { _leaders }) })).error, String(_leaders)).toMatch(/팀장이 먼저팀장 님으로 바뀌었습니다/);
    expect([(await memberOf(lead.neo_id)).neo_manager, (await memberOf(a.neo_id)).neo_manager]).toEqual([TEAM, ""]);
    expect((await save({ ...base, _leaders: JSON.stringify({ [TEAM]: [lead.neo_no] }) })).msg).toMatch(/먼저팀장 님은 「팀장 아님」이 됐습니다/);
    expect([(await memberOf(lead.neo_id)).neo_manager, (await memberOf(a.neo_id)).neo_manager]).toEqual(["", TEAM]);
    for (const m of [lead, a]) await exec("DELETE FROM fone_member WHERE neo_no = ?", [m.neo_no]);
    await exec("DELETE FROM app_session_cut WHERE neo_id IN (?, ?)", [lead.neo_id, a.neo_id]);
  });
  it("삭제: 직원 줄·비밀번호가 함께 지워지고 변경 기록이 남는다. 두 번 눌러도 한 번만", async (ctx) => {
    if (!up) return ctx.skip();
    const m = await memberOf(`${P}new`);
    expect((await remove(m.neo_no)).msg).toMatch(/새직원2 직원을 삭제했습니다/);
    expect(await getMemberById(m.neo_id)).toBeUndefined();
    expect(await hashOf(m.neo_id)).toBeUndefined();
    expect((await auditOf(m.neo_id)).map((x) => x.action)).toContain("삭제");
    expect((await remove(m.neo_no)).msg).toMatch(/이미 삭제된 직원/);
  });
});

describe("관리팀 복구 명령", () => {
  it("없는 아이디면 관리팀 계정을 새로 만들고, 있으면 관리팀으로 되돌리며 비밀번호를 새로 정하고 로그인을 끊는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recoverAdmin } = await import("../scripts/recover-admin");
    await expect(recoverAdmin("잘못된 아이디", "recover-pass-1")).rejects.toThrow(/영문·숫자/);
    await expect(recoverAdmin(`${P}recnew`, "short")).rejects.toThrow(/8자 이상/);

    expect(await recoverAdmin(`${P}recnew`, "recover-pass-1")).toEqual({ created: true });
    expect(await memberOf(`${P}recnew`)).toMatchObject({ neo_subteam: ADMIN_SUBTEAM, neo_team: "경영관리", neo_manager: "admin", neo_auth: 1 });
    expect(await passwordMatches(`${P}recnew`, "recover-pass-1")).toBe(true);
    expect((await auditOf(`${P}recnew`)).map((x) => [x.action, x.actor_id])).toEqual([["추가", "(복구 명령)"]]);

    // 막히고 다른 팀으로 옮겨진 계정
    await addMember(`${P}rec`, "옮겨진관리", "기획1팀", "기획1팀");
    await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = ?", [`${P}rec`]);
    await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [`${P}rec`]);
    const r = await recoverAdmin(`${P}rec`, "recover-pass-2");
    expect(r).toMatchObject({ created: false, before: { neo_subteam: "기획1팀", neo_auth: 0 } });
    expect(await memberOf(`${P}rec`)).toMatchObject({ neo_name: "옮겨진관리", neo_subteam: ADMIN_SUBTEAM, neo_team: "경영관리", neo_manager: "admin", neo_auth: 1 });
    expect(await passwordMatches(`${P}rec`, "recover-pass-2")).toBe(true);
    expect(await passwordMatches(`${P}rec`, "first-pass-1")).toBe(false);
    expect(await cutOf(`${P}rec`)).toBeGreaterThan(0);
    const log = (await auditOf(`${P}rec`)).at(-1)!;
    expect([log.action, log.actor_id]).toEqual(["수정", "(복구 명령)"]);
    expect(log.detail).not.toMatch(/recover-pass-2/);
    expect(r.vacant).toBeUndefined(); // 막혀 있던 계정이라 비운 자리가 없다
  });
  it("그 계정이 하나뿐인 팀장이어도 되돌리고, 비게 된 팀장 자리를 알려 준다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recoverAdmin } = await import("../scripts/recover-admin");
    const [lead, a] = [await addMember(`${P}lead`, "혼자팀장", TEAM, TEAM), await addMember(`${P}staff`, "팀원", TEAM)];
    expect(await recoverAdmin(lead.neo_id, "recover-pass-3")).toMatchObject({ created: false, vacant: TEAM });
    expect(await memberOf(lead.neo_id)).toMatchObject({ neo_subteam: ADMIN_SUBTEAM, neo_auth: 1 });
    expect((await memberOf(a.neo_id)).neo_manager).toBe("");
    for (const m of [lead, a]) for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [m.neo_id]);
    await exec("DELETE FROM app_audit_log WHERE title LIKE ?", [`%(${likeText(lead.neo_id)})`]);
  });
});

describe("반려 메일 (팀장 반려 서버 동작)", () => {
  let proNum = 0;
  let staff: Member;
  let lead: Member;
  beforeAll(async () => {
    if (!up) return;
    staff = await addMember(`${P}staff`, "메일직원", TEAM);
    lead = await addMember(`${P}lead`, "메일팀장", TEAM, TEAM);
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
    const r = await exec("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [CO]);
    await savePartnerAccount(Number((r as { insertId: number }).insertId), { bank: "KB국민은행", account: "111-22-555", holder: "메일업체" });
    await makeClient("__c", "메일고객");
    proNum = (await insertProject(
      { client: "__c", client_kor: "메일고객", client_name: "", team: "기획실", subteam: TEAM, project_quotation: 0, start_date: "2026.12.20", end_date: "",
        project_place: "", project_target: "", project_name: "__반려메일", po_gbn: "N", po_number: "", description: "", common_project: "team" },
      staff.neo_id, [], "2026-12-17 10:00:00",
    )).id;
  });
  afterAll(async () => {
    if (!up) return;
    if (proNum) {
      await exec("DELETE FROM app_mail_log WHERE payment_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)", [proNum]);
      await dropPayments("pro_num = ?", [proNum]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum]);
      await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [proNum]);
      await deleteProject(proNum);
    }
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
  });

  /** 직원이 승인요청한 페이먼트 하나를 만들어, 팀장이 화면에서 반려한다 */
  async function rejectOne(): Promise<{ msg?: string; error?: string; num: number }> {
    const l = await insertLine(proNum, { ...cat, price: 100000, qty: 1, days: 1, execute: 100000, company: CO }, staff.neo_id, pool());
    const num = await savePayment({
      existing: undefined, proNum, lineNums: [l], writer: staff, leaderId: lead.neo_id, actor: staff, payeeCompany: CO, request: () => requestTransition(staff, lead.neo_id),
      input: { pay_money: "100,000", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "반려 메일 시험" },
    });
    const { decidePayment } = await import("@/app/(app)/payments/actions");
    who.me = lead;
    const r = await moved(decidePayment(form({ num: String(num), action: "leaderReject", _round: String((await getPayment(num))!.round), reason_pick: DEFAULT_REJECT_REASONS[0], back: "/payments" })));
    expect(await one("SELECT num FROM QUOTATION_PAYMENT WHERE num = ? AND PAY_STATUS = 'R'", [num])).toBeTruthy();
    return { ...r, num };
  }
  const logOf = (num: number) => rows<{ to_addr: string | null; status: string; error: string | null; subject: string }>("SELECT to_addr, status, error, subject FROM app_mail_log WHERE payment_num = ?", [num]);
  const SMTP_ENV = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"];
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => {
    for (const k of SMTP_ENV) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterAll(() => {
    for (const k of SMTP_ENV) if (saved[k] !== undefined) process.env[k] = saved[k];
  });

  it("꺼 두었으면 보내지도 기록하지도 않고, 반려는 된다", async (ctx) => {
    if (!up) return ctx.skip();
    who.over = { mailOn: false };
    const r = await rejectOne();
    expect(r.msg).toMatch(/반려 메일 발송이 꺼져 있어/);
    expect(await logOf(r.num)).toEqual([]);
  });
  it("작성자 메일이 없으면 「안 보냄」으로 기록하고 화면에 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_member SET neo_mail = '' WHERE neo_id = ?", [staff.neo_id]);
    const r = await rejectOne();
    expect(r.msg).toMatch(/메일 주소가 등록되어 있지 않아/);
    expect(await logOf(r.num)).toMatchObject([{ to_addr: null, status: "skipped", error: expect.stringMatching(/메일 주소 미입력/) }]);
  });
  it("메일 서버 설정이 없으면 「안 보냄」으로 기록한다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_member SET neo_mail = 'writer@example.com' WHERE neo_id = ?", [staff.neo_id]);
    const r = await rejectOne();
    expect(r.msg).toMatch(/메일 발송 설정이 아직 없어/);
    expect(await logOf(r.num)).toMatchObject([{ to_addr: "writer@example.com", status: "skipped", error: "SMTP 설정 없음" }]);
  });
  it("메일 서버가 거절하면 「실패」로 기록하고, 반려는 그대로 된다", async (ctx) => {
    if (!up) return ctx.skip();
    who.over = { smtpHost: "smtp.example.com", smtpPort: 587, smtpUser: "", smtpPass: "", mailFrom: "intranet@example.com" };
    who.smtp.fail = "connect ECONNREFUSED";
    const r = await rejectOne();
    expect(r.msg).toMatch(/메일 발송에 실패했습니다/);
    expect(await logOf(r.num)).toMatchObject([{ to_addr: "writer@example.com", status: "failed", error: "connect ECONNREFUSED" }]);
  });
  it("메일 포트가 허용 목록 밖이면 보내지 않고 「실패」로 기록한다", async (ctx) => {
    if (!up) return ctx.skip();
    who.over = { smtpHost: "smtp.example.com", smtpPort: 2525, smtpUser: "", smtpPass: "", mailFrom: "intranet@example.com" };
    const r = await rejectOne();
    expect(r.msg).toMatch(/메일 발송에 실패했습니다/);
    expect(await logOf(r.num)).toMatchObject([{ status: "failed", error: expect.stringMatching(/메일 포트는/) }]);
    expect(who.smtp.sent).toEqual([]);
  });
  it("메일 서버가 받으면 「보냄」으로 기록하고, 반려 사유가 담긴 메일이 작성자에게 간다", async (ctx) => {
    if (!up) return ctx.skip();
    who.over = { smtpHost: "smtp.example.com", smtpPort: 465, smtpUser: "u", smtpPass: "p", mailFrom: "intranet@example.com" };
    const r = await rejectOne();
    expect(r.msg).toMatch(/반려 메일을 보냈습니다/);
    expect(await logOf(r.num)).toMatchObject([{ to_addr: "writer@example.com", status: "sent" }]);
    expect(who.smtp.sent).toHaveLength(1);
    expect(who.smtp.sent[0].opts).toMatchObject({ host: "smtp.example.com", port: 465, secure: true, auth: { user: "u", pass: "p" } });
    expect(who.smtp.sent[0].mail).toMatchObject({ from: "intranet@example.com", to: "writer@example.com" });
    expect(String(who.smtp.sent[0].mail.text)).toContain(DEFAULT_REJECT_REASONS[0]);
  });
});

/**
 * 직원 삭제·아이디 다시 쓰기·팀장 자리 이어받기·같은 이름(불편-30·31·35), 「내 정보」 보기(불편-34)와 사용설명서(불편-57).
 * 서버 함수를 로컬 DB 에서 그대로 돌린다. DB 에 닿지 않으면 DB 시험만 건너뛴다.
 */
import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => undefined, unstable_rethrow: () => undefined, usePathname: () => "/profile", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/session", () => ({ currentUser: async () => user.now, requireUser: async () => user.now, requireAdminTeam: async () => user.now }));

import { ACTOR_GONE, audit, LOGIN_FAIL, LOGIN_LOCKED, type AuditKind } from "@/lib/audit";
import { exec, one, pool, tx } from "@/lib/db";
import { rows } from "@/lib/db";
import { dbUp } from "./dbUp";
import { ADMIN_SUBTEAM, CEO_SUBTEAM, keepsSeat, ROLE_CEO, type Member } from "@/lib/roles";
import { activeSql, ceoTeamSql } from "@/lib/roleSql";
import { verOf } from "@/lib/ver";
import {
  deleteMember, getMemberById, HAS_RECORDS, idsWithRecords, insertMember, leaderIdForSubteam, leaderSeat, MEMBER_VER, NEEDS_NEXT, NEXT_LATER,
  personLabels, personNames, updateMember, USED_ID, WORK_BY_ID, type MemberInput,
  DUP_ID, ONLY_CEO, ONLY_LEADER, passwordMatches, PROFILE_VER, renameSubteam, saveOwnProfile, setPassword, soleLead, teamLeaders, verifyLogin,
} from "@/lib/repo/members";
import { TEAM_GONE } from "@/lib/repo/teamGate";
import { GET as manual } from "@/app/(app)/manual/route";
import { GET as openGuide } from "@/app/(app)/manual/[guide]/route";
import { manualsFor } from "@/lib/manuals";
import * as settings from "@/lib/settings";
import ProfilePage from "@/app/(app)/profile/page";
import MembersPage from "@/app/(app)/members/page";
import { LeaderSave } from "@/components/LeaderSave";

const up = await dbUp();
const P = "__mr_";
const TEAM = "__mr시험팀";
const v = (id: string, o: Partial<MemberInput> = {}): MemberInput => ({ neo_name: `이름${id}`, neo_id: P + id, neo_team: "", neo_subteam: TEAM, neo_manager: "", neo_auth: 1, neo_mail: `${id}@example.com`, ...o });
const get = async (id: string) => (await getMemberById(P + id))!;
const save = async (id: string, o: Partial<MemberInput>, next?: number | typeof NEXT_LATER) => {
  const m = await get(id);
  return updateMember(m.neo_no, verOf(m as never, MEMBER_VER), { ...v(id), neo_manager: m.neo_manager ?? "", ...o }, { next });
};
/** 삭제 단추: 지금 화면이 보낸 지문으로 */
const del = async (id: string) => { const m = await get(id); return deleteMember(m.neo_no, verOf(m as never, MEMBER_VER)); };
const wipe = async () => {
  await exec("DELETE FROM app_audit_log WHERE LEFT(actor_id, 5) = ?", [P]);
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE LEFT(neo_id, 5) = ?`, [P]);
};
/** 「내 정보」 보기 화면의 팀장 칸 */
const myLeader = async (id: string) => {
  user.now = await get(id);
  const { type, props } = ((await ProfilePage({ searchParams: Promise.resolve({}) })) as { type: (p: unknown) => Promise<React.ReactElement>; props: unknown });
  return /팀장<\/span><span>(.*?)<\/span>/.exec(renderToStaticMarkup(await type(props)))?.[1];
};
/** 직원 현황 목록에서 그 직원의 줄 */
const listRow = (html: string, id: string) => html.split("<tr>").find((r) => r.includes(`data-l="아이디">${P}${id}</td>`)) ?? "";
/** 시험하는 동안 원래 있던 대표들을 잠깐 막는다: 시험 직원만 로그인할 수 있는 대표가 되게 */
async function onlyMyCeos(fn: () => Promise<void>) {
  const others = await rows<{ neo_no: number; neo_auth: number | null }>(`SELECT neo_no, neo_auth FROM fone_member WHERE ${ceoTeamSql("neo_subteam")} AND ${activeSql("")} AND LEFT(neo_id, 5) <> ?`, [P]);
  try {
    for (const o of others) await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_no = ?", [o.neo_no]);
    await fn();
  } finally {
    for (const o of others) await exec("UPDATE fone_member SET neo_auth = ? WHERE neo_no = ?", [o.neo_auth, o.neo_no]);
  }
}
const did = (id: string, kind: AuditKind, action: string, name = "그때이름") => audit({ neo_id: P + id, neo_name: name }, { kind, action, num: 1, title: "시험" });

afterAll(async () => {
  if (up) await pool().end();
});

describe("같은 이름의 직원(불편-35)", () => {
  const p = (neo_id: string, neo_name: string, neo_subteam: string | null) => ({ neo_id, neo_name, neo_subteam });
  it("이름이 하나뿐이면 이름만, 겹치면 팀, 팀까지 겹치면 아이디를 붙인다", () => {
    expect(personLabels([p("a", "김하나", "기획1팀"), p("b", "이두리", "기획1팀")]).map((x) => x.label)).toEqual(["김하나", "이두리"]);
    expect(personLabels([p("a", "김하나", "기획1팀"), p("b", " 김하나", "기획2팀")]).map((x) => x.label)).toEqual(["김하나 (기획1팀)", "김하나 (기획2팀)"]);
    expect(personLabels([p("a", "김하나", "기획1팀"), p("b", "김하나", "기획1팀")]).map((x) => x.label)).toEqual(["김하나 (기획1팀, a)", "김하나 (기획1팀, b)"]);
    expect(personLabels([p("a", "김하나", null), p("b", "김하나", "기획1팀")]).map((x) => x.label)).toEqual(["김하나 (a)", "김하나 (기획1팀)"]);
    expect(personLabels([p("a", "", null)])[0].label).toBe("a");
  });
});

describe.skipIf(!up)("직원 기록과 팀장 자리 (DB)", () => {
  beforeAll(wipe);
  beforeEach(wipe);
  afterAll(wipe);

  it("일한 기록이 있는 직원은 삭제되지 않고, 로그인·열람만 한 직원은 삭제된다(불편-30)", async () => {
    await insertMember(v("work"), "Passw0rd!");
    await insertMember(v("idle"), "Passw0rd!");
    await did("work", "client", "수정");
    await did("idle", "login", "로그인");
    await did("idle", "payment", "열람");
    const ids = await idsWithRecords();
    expect([ids.has(`${P}work`), ids.has(`${P}idle`)]).toEqual([true, false]);
    await expect(del("work")).rejects.toThrow(HAS_RECORDS);
    expect(await get("work")).toBeTruthy();
    expect((await del("idle"))?.neo_id).toBe(`${P}idle`);
    // 한 번이라도 로그인한 아이디는 다른 사람이 다시 쓸 수 없다
    await expect(insertMember(v("idle", { neo_name: "새사람" }), "Passw0rd!")).rejects.toThrow(USED_ID);
    expect(await one("SELECT 1 FROM app_member_auth WHERE neo_id = ?", [`${P}idle`])).toBeFalsy();
  });
  it("로그인한 적 있는 아이디는 로그인 기록이 지워진 뒤에도 다시 쓸 수 없고, 한 번도 쓰지 않은 아이디는 다시 등록할 수 있다", async () => {
    await insertMember(v("used"), "Passw0rd!");
    await exec("UPDATE fone_member SET enter_date = NOW() WHERE neo_id = ?", [`${P}used`]); // 로그인하면 남는 시각. 변경 기록은 보관 기간이 지나 없다
    await del("used");
    await expect(insertMember(v("used"), "Passw0rd!")).rejects.toThrow(USED_ID);
    await insertMember(v("typo"), "Passw0rd!");
    await del("typo");
    await insertMember(v("typo", { neo_name: "바른이름" }), "Passw0rd!");
    expect((await get("typo")).neo_name).toBe("바른이름");
  });
  it("저장하는 사이 삭제하면: 저장이 먼저면 삭제가 기다렸다 막히고, 삭제가 먼저면 저장이 취소된다", async () => {
    await insertMember(v("race"), "Passw0rd!");
    const me = await get("race");
    let gone!: Promise<unknown>;
    let done = false;
    await tx(async (c) => {
      await audit(me, { kind: "client", action: "추가", num: 1, title: "시험" }, c);
      gone = deleteMember(me.neo_no, verOf(me as never, MEMBER_VER)).then(() => null, (e: Error) => e).finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false); // 저장이 끝날 때까지 기다린다
    });
    expect(((await gone) as Error)?.message).toBe(HAS_RECORDS);
    await insertMember(v("late"), "Passw0rd!");
    const late = await get("late");
    await deleteMember(late.neo_no, verOf(late as never, MEMBER_VER));
    await expect(tx(async (c) => {
      await exec("INSERT INTO app_session_cut (neo_id, cut_at) VALUES (?, 1)", [`${P}mark`], c);
      await audit(late, { kind: "client", action: "추가", num: 1, title: "시험" }, c);
    })).rejects.toThrow(ACTOR_GONE);
    expect(await one("SELECT 1 FROM app_session_cut WHERE neo_id = ?", [`${P}mark`])).toBeFalsy(); // 앞서 쓴 것도 함께 취소
  });
  it("직원 아이디를 적는 새 표의 칸은 모두 「남긴 기록」으로 센다", async () => {
    const cols = await rows<{ t: string; c: string }>(
      "SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LEFT(TABLE_NAME, 4) = 'app_' AND COLUMN_NAME REGEXP '^(by_id|actor_id|updated_by|requested_by|.*_by|.*_by_id|writer_id)$'");
    const listed = new Set(WORK_BY_ID.map(([t, c]) => `${t}.${c}`));
    // 변경 기록은 로그인·열람을 가려 세느라 따로 본다(DID_SQL). 가져오기 경고 「확인함」 칸은 아이디가 아니라 「이름 (아이디)」 글이고, 누른 일은 변경 기록에 남는다.
    // 「내 행사 아님」으로 돌려보낸 사람(returned_by)도 화면에 보일 이름이고, 돌려보낸 일은 변경 기록에 아이디로 남는다
    // 저장을 시작한 때(app_saver)는 전환 예약 화면이 최근 20분만 보는 것이고, 저장이 되지 않았어도 적힌다: 남긴 기록이 아니다
    const apart = ["app_audit_log.actor_id", "app_saver.actor_id", "app_sync_state.old_input_ack_by", "app_card_return.returned_by"];
    expect(cols.map((x) => `${x.t}.${x.c}`).filter((x) => !listed.has(x) && !apart.includes(x))).toEqual([]);
    await insertMember(v("due"), "Passw0rd!");
    await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('__mr_k', '1', NOW(), ?)", [`${P}due`]);
    try {
      await expect(del("due")).rejects.toThrow(HAS_RECORDS);
    } finally {
      await exec("DELETE FROM app_setting WHERE k = '__mr_k'");
    }
  });
  it("팀장이 다른 팀 팀장으로 가고 후임도 정하면, 두 팀의 바뀐 사람이 각각 맞게 돌아온다", async () => {
    const T2 = "__mr시험2팀";
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a", { neo_name: "같은이름" }), "Passw0rd!");
    await insertMember(v("b", { neo_name: "같은이름" }), "Passw0rd!");
    await insertMember(v("old2", { neo_subteam: T2, neo_manager: T2 }), "Passw0rd!");
    // 이름이 같은 후보는 아이디로 가른다
    expect((await leaderSeat(await get("lead")))?.next.map((n) => n.label)).toEqual([`같은이름 (${TEAM}, ${P}a)`, `같은이름 (${TEAM}, ${P}b)`]);
    const r = await save("lead", { neo_subteam: T2, neo_manager: T2 }, (await get("a")).neo_no);
    expect(r.demoted.map((d) => [d.neo_id, d.key, d.to])).toEqual([[`${P}old2`, T2, "이름lead"]]);
    expect([r.next?.neo_id, r.next?.key]).toEqual([`${P}a`, TEAM]);
  });
  it("이미 없어진 직원은 그때 이름으로 보인다", async () => {
    await did("gone", "client", "수정", "떠난사람");
    expect((await personNames([`${P}gone`])).get(`${P}gone`)?.name).toBe("떠난사람");
    expect((await personNames([`${P}none`])).get(`${P}none`)?.name).toBe(`${P}none`);
  });
  it("팀장이 자리를 비우면 다음 팀장을 정해야 하고, 고른 직원이 같은 저장에서 팀장이 된다(불편-31)", async () => {
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a"), "Passw0rd!");
    await insertMember(v("off", { neo_auth: 0 }), "Passw0rd!");
    const seat = await leaderSeat(await get("lead"));
    expect(seat?.next.map((n) => n.name)).toEqual(["이름a"]); // 로그인이 막힌 직원은 이어받을 수 없다
    // 다음 팀장을 안 정했거나 팀에 없는 사람이면 아무것도 바뀌지 않는다
    await expect(save("lead", { neo_auth: 0 })).rejects.toThrow(NEEDS_NEXT);
    await expect(save("lead", { neo_auth: 0 }, (await get("off")).neo_no)).rejects.toThrow("로그인할 수 있는 직원이 아닙니다");
    expect(Number((await get("lead")).neo_auth)).toBe(1);
    expect(await leaderIdForSubteam(TEAM)).toBe(`${P}lead`);
    const r = await save("lead", { neo_auth: 0 }, (await get("a")).neo_no);
    expect(r.next?.neo_id).toBe(`${P}a`);
    expect(await leaderIdForSubteam(TEAM)).toBe(`${P}a`);
    // 막힌 직원은 팀장으로 남지 않는다: 다시 풀어도 팀장이 둘이 되지 않는다
    expect((await get("lead")).neo_manager).toBe("");
  });
  it("팀장인 채로 메일만 고칠 때는 묻지 않고, 「나중에」를 고르면 팀장 없이 저장된다", async () => {
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a"), "Passw0rd!");
    await save("lead", { neo_mail: "new@example.com" });
    expect(await leaderIdForSubteam(TEAM)).toBe(`${P}lead`);
    await save("lead", { neo_manager: "" }, NEXT_LATER);
    expect(await leaderIdForSubteam(TEAM)).toBeNull();
  });
  it("「내 정보」 보기: 내 팀·팀장 이름·내 메일만 보이고, 다른 직원의 메일·아이디와 고치는 칸은 없다(불편-34)", async () => {
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a"), "Passw0rd!");
    user.now = (await get("a")) as Member;
    const { type, props } = ((await ProfilePage({ searchParams: Promise.resolve({}) })) as { type: (p: unknown) => Promise<React.ReactElement>; props: unknown });
    const html = renderToStaticMarkup(await type(props));
    for (const s of [TEAM, "이름lead", "a@example.com"]) expect(html).toContain(s);
    for (const s of ["lead@example.com", `${P}lead`, "<input", "<form"]) expect(html).not.toContain(s);
  });
});

describe.skipIf(!up)("동시 저장·화면이 본 값·대표 자리 (DB)", () => {
  beforeEach(wipe);
  afterAll(wipe);

  it("같은 새 아이디를 두 사람이 동시에 등록하면 한 명만 등록되고, 비밀번호는 등록된 사람 것이다", async () => {
    const r = await Promise.allSettled([
      insertMember(v("twin", { neo_name: "하나" }), "first-pass-1"),
      insertMember(v("twin", { neo_name: "둘", neo_id: `${P}TWIN` }), "second-pass-2"), // 대소문자만 달라도 같은 아이디
    ]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toBe(DUP_ID);
    const list = await rows<{ neo_id: string; neo_name: string }>("SELECT neo_id, neo_name FROM fone_member WHERE LOWER(neo_id) = ?", [`${P}twin`]);
    expect(list.map((x) => x.neo_name)).toEqual([r[0].status === "fulfilled" ? "하나" : "둘"]);
    expect(await passwordMatches(list[0].neo_id, r[0].status === "fulfilled" ? "first-pass-1" : "second-pass-2")).toBe(true);
  });

  it("화면에 보인 팀장이 아니면 「팀장 아님」으로 바꾸지 않는다: 옮겨 가는 팀·다음 팀장을 정하는 팀·새 직원 모두", async () => {
    const T2 = "__mr시험2팀";
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a"), "Passw0rd!");
    await insertMember(v("lead2", { neo_subteam: T2, neo_manager: T2 }), "Passw0rd!");
    // 팀장 값만 남고 로그인이 막힌 옛 자료: 자리는 lead 하나지만, 다음 팀장을 정하면 이 사람도 「팀장 아님」이 된다
    await insertMember(v("old"), "Passw0rd!");
    await exec("UPDATE fone_member SET neo_manager = ?, neo_auth = 0 WHERE neo_id = ?", [TEAM, `${P}old`]);
    const no = Object.fromEntries(await Promise.all(["lead", "a", "lead2", "old"].map(async (x) => [x, Number((await get(x)).neo_no)])));
    const lead = await get("lead");
    const move = (shown: Record<string, number[]>) =>
      updateMember(lead.neo_no, verOf(lead as never, MEMBER_VER), { ...v("lead"), neo_subteam: T2, neo_manager: T2 }, { next: no.a, shown });
    const mgr = async () => Promise.all(["lead", "a", "lead2", "old"].map(async (x) => (await get(x)).neo_manager));
    await expect(move({ [TEAM]: [no.lead, no.old] })).rejects.toThrow(`${T2} 팀장이 이름lead2 님으로`); // 새 팀의 팀장을 못 봄
    await expect(move({ [T2]: [no.lead2], [TEAM]: [no.lead] })).rejects.toThrow(`${TEAM} 팀장이 이름old 님으로`); // 비우는 팀에서 바뀔 사람을 못 봄
    await expect(insertMember(v("new", { neo_manager: TEAM }), "Passw0rd!", undefined, { shown: { [TEAM]: [no.lead] } })).rejects.toThrow("이름old");
    expect(await getMemberById(`${P}new`)).toBeUndefined();
    expect(await mgr()).toEqual([TEAM, "", T2, TEAM]); // 막힌 저장은 아무것도 바꾸지 않는다
    // 화면이 보내는 목록(teamLeaders) 그대로면 저장된다
    const shown = Object.fromEntries(Object.entries(await teamLeaders()).map(([k, l]) => [k, l.map((x) => x.no)]));
    await move(shown);
    expect(await mgr()).toEqual([T2, TEAM, "", ""]);
  });

  it("「저장」 단추는 확인 창에 쓰는 팀장 목록의 번호를 그대로 보낸다", () => {
    const html = renderToStaticMarkup(LeaderSave({ edit: true, selfNo: 1, leaders: { 가팀: [{ no: 7, name: "김" }, { no: 9, name: "이" }] } }));
    const sent = /name="_leaders" value="([^"]*)"/.exec(html)![1].replaceAll("&quot;", '"');
    expect(JSON.parse(sent)).toEqual({ 가팀: [7, 9] });
  });

  it("대표는 「팀장 아님」으로 바꿔도 자리가 비지 않고, 마지막 대표가 떠날 때만 자리가 빈다", async () => {
    expect(keepsSeat(ROLE_CEO, { subteam: CEO_SUBTEAM, leader: false, allowed: true })).toBe(true);
    expect(keepsSeat(ROLE_CEO, { subteam: CEO_SUBTEAM, leader: true, allowed: false })).toBe(false);
    expect(keepsSeat(TEAM, { subteam: TEAM, leader: false, allowed: true })).toBe(false);
    await onlyMyCeos(async () => {
      await insertMember(v("ceo", { neo_subteam: CEO_SUBTEAM, neo_manager: ROLE_CEO }), "Passw0rd!");
      const ceo = async (o: Partial<MemberInput>, gapSeen?: boolean) => {
        const m = await get("ceo");
        return updateMember(m.neo_no, verOf(m as never, MEMBER_VER), { ...v("ceo"), neo_subteam: CEO_SUBTEAM, ...o }, { gapSeen });
      };
      // 「팀장 아님」: 자리가 비지 않으므로 안내를 보지 않은 저장도 된다. 그래도 대표 자리는 이 사람 하나다
      await ceo({ neo_manager: "" }, false);
      expect(await leaderSeat(await get("ceo"))).toMatchObject({ key: ROLE_CEO, next: [] });
      await expect(del("ceo")).rejects.toThrow(ONLY_CEO);
      // 다른 대표가 있으면(「팀장」 표시가 없어도) 떠날 수 있다
      await insertMember(v("ceo2", { neo_subteam: CEO_SUBTEAM }), "Passw0rd!");
      expect(await leaderSeat(await get("ceo"))).toBeNull();
      // 화면을 연 뒤 그 대표가 떠나 마지막이 됐으면, 결재가 멈춘다는 안내를 본 저장일 때만 비운다
      await exec("UPDATE fone_member SET neo_auth = 0 WHERE neo_id = ?", [`${P}ceo2`]);
      await expect(ceo({ neo_subteam: TEAM }, false)).rejects.toThrow("마지막 대표");
      expect((await get("ceo")).neo_subteam).toBe(CEO_SUBTEAM);
      await ceo({ neo_subteam: TEAM }, true);
      expect((await get("ceo")).neo_subteam).toBe(TEAM);
    });
  });

  it("관리팀·대표 팀의 하나뿐인 「팀장」을 알아낸다(승인은 이어지지만 그 팀 건의 팀장 결재를 받을 사람이 없어진다)", async () => {
    await onlyMyCeos(async () => {
      await insertMember(v("ceo", { neo_subteam: CEO_SUBTEAM, neo_manager: ROLE_CEO }), "Passw0rd!");
      await insertMember(v("ceo2", { neo_subteam: CEO_SUBTEAM }), "Passw0rd!");
      expect([await leaderSeat(await get("ceo")), await soleLead(await get("ceo")), await soleLead(await get("ceo2"))]).toEqual([null, CEO_SUBTEAM, null]);
      await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_id = ?", [ROLE_CEO, `${P}ceo2`]);
      expect(await soleLead(await get("ceo"))).toBeNull();
    });
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    expect(await soleLead(await get("lead"))).toBeNull(); // 기획 팀은 leaderSeat 이 본다
  });

  it("옛 자료: 로그인 칸이 빈 직원은 로그인되고 직원 현황에 「허용」으로, 아이디가 없는 직원은 이름표·팀장·후임에서 빠진다", async () => {
    await insertMember(v("adm", { neo_subteam: ADMIN_SUBTEAM }), "Passw0rd!");
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await exec("UPDATE fone_member SET neo_auth = NULL WHERE neo_id = ?", [`${P}lead`]);
    const none = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (NULL, '아이디없음', '', ?, ?, 1)", [TEAM, TEAM])).insertId;
    try {
      expect((await verifyLogin(`${P}lead`, "Passw0rd!")).ok).toBe(true);
      user.now = await get("adm");
      expect(listRow(renderToStaticMarkup(await MembersPage({ searchParams: Promise.resolve({}) })), "lead")).toContain("허용");
      expect([...(await personNames([])).values()].some((p) => p.name === "아이디없음")).toBe(false);
      expect(await leaderSeat(await get("lead"))).toMatchObject({ key: TEAM, next: [] });
      await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [`${P}lead`]);
      expect(await leaderIdForSubteam(TEAM)).toBeNull();
    } finally {
      await exec("DELETE FROM fone_member WHERE neo_no = ?", [none]);
    }
  });

  it("로그인에 실패한 기록만 있는 아이디는 지운 뒤 다시 등록할 수 있다", async () => {
    await insertMember(v("fail"), "Passw0rd!");
    await did("fail", "login", LOGIN_FAIL);
    await did("fail", "login", LOGIN_LOCKED);
    await del("fail");
    await did("fail", "login", LOGIN_FAIL);
    await insertMember(v("fail", { neo_name: "다시" }), "Passw0rd!");
    expect((await get("fail")).neo_name).toBe("다시");
    // 한 번이라도 로그인했으면 다시 쓸 수 없다
    await did("fail", "login", "로그인");
    await del("fail");
    await expect(insertMember(v("fail"), "Passw0rd!")).rejects.toThrow(USED_ID);
  });

  it("직원 현황: 혼자 팀장(대표)인 직원과 내 계정에는 삭제 단추가 없고, 대표는 「팀장」 표시가 없어도 결재 역할이 보인다", async () => {
    await onlyMyCeos(async () => {
      await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
      await insertMember(v("a"), "Passw0rd!");
      await insertMember(v("ceo", { neo_subteam: CEO_SUBTEAM }), "Passw0rd!");
      await insertMember(v("adm", { neo_subteam: ADMIN_SUBTEAM }), "Passw0rd!");
      user.now = await get("adm");
      const html = renderToStaticMarkup(await MembersPage({ searchParams: Promise.resolve({}) }));
      const hasDel = (id: string) => listRow(html, id).includes(`aria-label="이름${id} 삭제"`);
      expect(["lead", "a", "ceo", "adm"].map((x) => [x, listRow(html, x) !== "", hasDel(x)])).toEqual([["lead", true, false], ["a", true, true], ["ceo", true, false], ["adm", true, false]]);
      expect(listRow(html, "lead")).toContain("다른 팀장을 정한 뒤 삭제");
      expect(listRow(html, "ceo")).toContain("다른 대표를 정한 뒤 삭제");
      expect(listRow(html, "ceo")).toContain("대표 (팀장 아님)");
    });
    await expect(del("lead")).rejects.toThrow(ONLY_LEADER); // 서버 검사는 그대로
  });

  it("직원 현황: 「로그인 차단」은 차단이 선택된 수정 화면을 열고, 차단한 직원은 맨 아래에 흐리게 보인다. 내 계정에는 없다", async () => {
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("a", { neo_auth: 0 }), "Passw0rd!");
    await insertMember(v("adm", { neo_subteam: ADMIN_SUBTEAM }), "Passw0rd!");
    user.now = await get("adm");
    const draw = async (q: Record<string, string>) => renderToStaticMarkup(await MembersPage({ searchParams: Promise.resolve(q) }));
    const html = await draw({}), no = (await get("lead")).neo_no, at = (id: string) => html.indexOf(`data-l="아이디">${P}${id}</td>`);
    expect(listRow(html, "lead")).toContain(`href="/members?edit=${no}&amp;block=1" aria-label="이름lead 로그인 차단"`);
    expect(listRow(html, "adm")).not.toContain("로그인 차단");
    expect(at("a")).toBeGreaterThan(Math.max(at("lead"), at("adm")));
    expect(html.slice(html.lastIndexOf("<tr", at("a")), at("a"))).toContain('class="done"');
    const auth = (h: string) => h.slice(h.indexOf('id="mb-auth"'), h.indexOf("</select>", h.indexOf('id="mb-auth"')));
    expect(auth(await draw({ edit: String(no), block: "1" }))).toMatch(/<option value="0" selected="">차단 \(팀장 해제\)</);
    expect(auth(await draw({ edit: String(no) }))).toMatch(/<option value="1" selected="">/);
    // 팀장이 아니면 해제할 것이 없다. 내 계정은 주소로 열어도 차단이 선택되지 않는다
    const mine = auth(await draw({ edit: String((await get("adm")).neo_no), block: "1" }));
    expect(mine).toMatch(/<option value="1" selected="">/);
    expect(mine).toMatch(/<option value="0" disabled="">차단</);
  });

  it("팀장이 둘인 옛 자료: 「내 정보」의 팀장은 결재가 실제로 가는 한 명이고, 그 사람에게만 「본인」이다", async () => {
    await insertMember(v("lead", { neo_manager: TEAM }), "Passw0rd!");
    await insertMember(v("lead2"), "Passw0rd!");
    await insertMember(v("a"), "Passw0rd!");
    await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_id = ?", [TEAM, `${P}lead2`]);
    expect(await leaderIdForSubteam(TEAM)).toBe(`${P}lead`);
    expect([await myLeader("lead"), await myLeader("lead2"), await myLeader("a")]).toEqual(["본인", "이름lead", "이름lead"]);
  });

  it("내 비밀번호를 바꾸는 사이 관리팀이 새 비밀번호를 정했으면, 옛 비밀번호로 덮지 못한다", async () => {
    await insertMember(v("me"), "old-pass-1");
    const me = await get("me");
    let mine!: Promise<unknown>;
    await tx(async (c) => {
      await setPassword(me.neo_id, "admin-pass-2", c);
      mine = saveOwnProfile(me.neo_no, verOf(me as never, PROFILE_VER), "바뀐이름", { pass: { current: "old-pass-1", next: "mine-pass-3" } }).then(() => null, (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 500));
    });
    expect(await mine).toBe("현재 비밀번호가 맞지 않습니다.");
    expect(await passwordMatches(me.neo_id, "admin-pass-2")).toBe(true);
    expect((await get("me")).neo_name).toBe("이름me");
  });

  it("팀 이름을 바꾸는 동안 온 직원 저장은 기다렸다가 바뀐 팀 목록으로 보고, 목록에 없는 팀으로는 저장하지 않는다", async () => {
    await insertMember(v("adm", { neo_subteam: ADMIN_SUBTEAM }), "Passw0rd!");
    const by = await get("adm");
    const teams = () => rows("SELECT k, v FROM app_setting WHERE k = 'teams'");
    const was = await teams();
    let add!: Promise<unknown>;
    let done = false;
    await tx(async (c) => {
      await renameSubteam("__mr없는팀", "__mr없는팀2", c);
      add = insertMember(v("late", { neo_subteam: ADMIN_SUBTEAM }), "Passw0rd!", undefined, { by }).then(() => null, (e: Error) => e).finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 600));
      expect(done).toBe(false);
    }, undefined, { readCommitted: true });
    expect(await add).toBeNull();
    expect(await teams()).toEqual(was); // 줄을 잠그려고 넣은 것이 남지 않는다
    await expect(insertMember(v("gone"), "Passw0rd!", undefined, { by })).rejects.toThrow(TEAM_GONE);
    const late = await get("late");
    await expect(updateMember(late.neo_no, verOf(late as never, MEMBER_VER), v("late"), { by })).rejects.toThrow(TEAM_GONE);
  });
});

describe("사용설명서(불편-57)", () => {
  const m = (o: Partial<Member>) => ({ neo_no: 1, neo_id: "x", neo_name: "x", neo_team: "", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
  const guide = (name: string) => openGuide(new Request(`http://x/manual/${name}`), { params: Promise.resolve({ guide: name }) });
  it("자격에 맞는 판을 연다", async () => {
    for (const [o, name] of [[{}, "기획팀용"], [{ neo_manager: "기획1팀" }, "기획팀용"], [{ neo_subteam: "관리팀" }, "관리팀용"], [{ neo_subteam: "대표", neo_manager: "ceo" }, "대표용"]] as const) {
      user.now = m(o);
      const r = await manual();
      expect(r.headers.get("content-type")).toBe("application/pdf");
      expect(decodeURIComponent(r.headers.get("content-disposition")!)).toContain(name);
      expect(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    }
  });
  it("「신규기능」 안내는 기획팀·대표에게만 보이고 열린다. 리저브 메뉴를 닫아도 그대로다", async () => {
    const on = await settings.getSettings();
    const spy = vi.spyOn(settings, "getSettings");
    try {
      const LEAVE = ["leave", "연차", "신규기능_연차.pdf"], RESERVE = ["reserve", "리저브", "신규기능_리저브.pdf"];
      for (const [o, reserveOn, sees] of [
        [{}, true, [RESERVE, LEAVE]], [{ neo_manager: "기획1팀" }, true, [RESERVE, LEAVE]], [{ neo_subteam: "대표", neo_manager: "ceo" }, true, [RESERVE, LEAVE]],
        [{ neo_subteam: "관리팀" }, true, []], [{}, false, [RESERVE, LEAVE]], [{ neo_subteam: "대표", neo_manager: "ceo" }, false, [RESERVE, LEAVE]], [{ neo_subteam: "관리팀" }, false, []],
      ] as [Partial<Member>, boolean, string[][]][]) {
        spy.mockResolvedValue({ ...on, reserveOn });
        user.now = m(o);
        expect(manualsFor(m(o)).map((x) => [x.group, x.label])).toEqual([[undefined, "사용설명서"], ...sees.map(([, label]) => ["신규기능", label])]);
        expect(new Set(manualsFor(m(o)).map((x) => x.icon)).size).toBe(sees.length ? 2 : 1); // 접힌 메뉴는 그림만 보인다: 사용설명서와 안내는 그림이 다르다
        for (const [name, , saveAs] of [LEAVE, RESERVE, ["없는이름", "", ""], ["..", "", ""]]) {
          const r = await guide(name);
          // 메뉴에 없는 문서를 주소로 열면 자기 사용설명서로 간다
          if (!sees.some(([n]) => n === name)) { expect([r.status, r.headers.get("location")]).toEqual([307, "/manual"]); continue; }
          expect(decodeURIComponent(r.headers.get("content-disposition")!)).toContain(saveAs);
          expect(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
        }
      }
    } finally { spy.mockRestore(); }
  });
  it("로그인이 풀렸으면 로그인 화면으로 가고, 로그인하면 보려던 문서로 돌아온다", async () => {
    user.now = null as never;
    expect((await manual()).headers.get("location")).toBe("/login?next=%2Fmanual");
    expect((await guide("reserve")).headers.get("location")).toBe("/login?next=%2Fmanual%2Freserve");
    expect((await guide("leave")).headers.get("location")).toBe("/login?next=%2Fmanual%2Fleave");
  });
  it("배포하는 이미지에 설명서 파일이 들어간다", () => {
    expect(fs.readFileSync("Dockerfile", "utf8")).toMatch(/^COPY --from=build .*\/manuals \.\/manuals$/m);
    expect(fs.existsSync(".dockerignore") ? fs.readFileSync(".dockerignore", "utf8") : "").not.toMatch(/^(manuals|\*\.pdf)/m);
  });
});

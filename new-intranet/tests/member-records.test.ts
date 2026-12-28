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

import { ACTOR_GONE, audit, type AuditKind } from "@/lib/audit";
import { exec, one, pool, tx } from "@/lib/db";
import { rows } from "@/lib/db";
import { dbUp } from "./dbUp";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";
import {
  deleteMember, getMemberById, HAS_RECORDS, idsWithRecords, insertMember, leaderIdForSubteam, leaderSeat, MEMBER_VER, NEEDS_NEXT, NEXT_LATER,
  personLabels, personNames, updateMember, USED_ID, WORK_BY_ID, type MemberInput,
} from "@/lib/repo/members";
import { GET as manual } from "@/app/(app)/manual/route";
import ProfilePage from "@/app/(app)/profile/page";

const up = await dbUp();
const P = "__mr_";
const TEAM = "__mr시험팀";
const v = (id: string, o: Partial<MemberInput> = {}): MemberInput => ({ neo_name: `이름${id}`, neo_id: P + id, neo_team: "", neo_subteam: TEAM, neo_manager: "", neo_auth: 1, neo_mail: `${id}@example.com`, ...o });
const get = async (id: string) => (await getMemberById(P + id))!;
const save = async (id: string, o: Partial<MemberInput>, next?: number | typeof NEXT_LATER) => {
  const m = await get(id);
  return updateMember(m.neo_no, verOf(m as never, MEMBER_VER), { ...v(id), neo_manager: m.neo_manager ?? "", ...o }, { next });
};
const wipe = async () => {
  await exec("DELETE FROM app_audit_log WHERE LEFT(actor_id, 5) = ?", [P]);
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE LEFT(neo_id, 5) = ?`, [P]);
};
const did = (id: string, kind: AuditKind, action: string, name = "그때이름") => audit({ neo_id: P + id, neo_name: name }, { kind, action, num: 1, title: "시험" });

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
  afterAll(async () => {
    await wipe();
    await pool().end();
  });

  it("일한 기록이 있는 직원은 삭제되지 않고, 로그인·열람만 한 직원은 삭제된다(불편-30)", async () => {
    await insertMember(v("work"), "Passw0rd!");
    await insertMember(v("idle"), "Passw0rd!");
    await did("work", "client", "수정");
    await did("idle", "login", "로그인");
    await did("idle", "payment", "열람");
    const ids = await idsWithRecords();
    expect([ids.has(`${P}work`), ids.has(`${P}idle`)]).toEqual([true, false]);
    await expect(deleteMember((await get("work")).neo_no)).rejects.toThrow(HAS_RECORDS);
    expect(await get("work")).toBeTruthy();
    expect((await deleteMember((await get("idle")).neo_no))?.neo_id).toBe(`${P}idle`);
    // 한 번이라도 로그인한 아이디는 다른 사람이 다시 쓸 수 없다
    await expect(insertMember(v("idle", { neo_name: "새사람" }), "Passw0rd!")).rejects.toThrow(USED_ID);
    expect(await one("SELECT 1 FROM app_member_auth WHERE neo_id = ?", [`${P}idle`])).toBeFalsy();
  });
  it("로그인한 적 있는 아이디는 로그인 기록이 지워진 뒤에도 다시 쓸 수 없고, 한 번도 쓰지 않은 아이디는 다시 등록할 수 있다", async () => {
    await insertMember(v("used"), "Passw0rd!");
    await exec("UPDATE fone_member SET enter_date = NOW() WHERE neo_id = ?", [`${P}used`]); // 로그인하면 남는 시각. 변경 기록은 보관 기간이 지나 없다
    await deleteMember((await get("used")).neo_no);
    await expect(insertMember(v("used"), "Passw0rd!")).rejects.toThrow(USED_ID);
    await insertMember(v("typo"), "Passw0rd!");
    await deleteMember((await get("typo")).neo_no);
    await insertMember(v("typo", { neo_name: "바른이름" }), "Passw0rd!");
    expect((await get("typo")).neo_name).toBe("바른이름");
  });
  it("저장하는 사이 삭제하면: 저장이 먼저면 삭제가 기다렸다 막히고, 삭제가 먼저면 저장이 취소된다", async () => {
    await insertMember(v("race"), "Passw0rd!");
    const me = await get("race");
    let del!: Promise<unknown>;
    let done = false;
    await tx(async (c) => {
      await audit(me, { kind: "client", action: "추가", num: 1, title: "시험" }, c);
      del = deleteMember(me.neo_no).then(() => null, (e: Error) => e).finally(() => (done = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false); // 저장이 끝날 때까지 기다린다
    });
    expect(((await del) as Error)?.message).toBe(HAS_RECORDS);
    await insertMember(v("late"), "Passw0rd!");
    const late = await get("late");
    await deleteMember(late.neo_no);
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
    // 변경 기록은 로그인·열람을 가려 세느라 따로 본다(DID_SQL). 가져오기 경고 「확인함」 칸은 아이디가 아니라 「이름 (아이디)」 글이고, 누른 일은 변경 기록에 남는다
    const apart = ["app_audit_log.actor_id", "app_sync_state.old_input_ack_by"];
    expect(cols.map((x) => `${x.t}.${x.c}`).filter((x) => !listed.has(x) && !apart.includes(x))).toEqual([]);
    await insertMember(v("due"), "Passw0rd!");
    await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('__mr_k', '1', NOW(), ?)", [`${P}due`]);
    try {
      await expect(deleteMember((await get("due")).neo_no)).rejects.toThrow(HAS_RECORDS);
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

describe("사용설명서(불편-57)", () => {
  const m = (o: Partial<Member>) => ({ neo_no: 1, neo_id: "x", neo_name: "x", neo_team: "", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
  it("자격에 맞는 판을 연다", async () => {
    for (const [o, name] of [[{}, "기획팀용"], [{ neo_manager: "기획1팀" }, "기획팀용"], [{ neo_subteam: "관리팀" }, "관리팀용"], [{ neo_subteam: "대표", neo_manager: "ceo" }, "대표용"]] as const) {
      user.now = m(o);
      const r = await manual();
      expect(r.headers.get("content-type")).toBe("application/pdf");
      expect(decodeURIComponent(r.headers.get("content-disposition")!)).toContain(name);
      expect(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    }
  });
  it("배포하는 이미지에 설명서 파일이 들어간다", () => {
    expect(fs.readFileSync("Dockerfile", "utf8")).toMatch(/^COPY --from=build .*\/manuals \.\/manuals$/m);
    expect(fs.existsSync(".dockerignore") ? fs.readFileSync(".dockerignore", "utf8") : "").not.toMatch(/^(manuals|\*\.pdf)/m);
  });
});

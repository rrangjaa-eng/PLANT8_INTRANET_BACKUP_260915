/**
 * 직원·로그인·설정을 두 사람이 함께 다룰 때 (5차 검토 19·26·27·31·37·38·41·44·79·82).
 * 로컬 DB에서 실제로 엇갈리게 돌린다. 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, tx } from "@/lib/db";
import { deleteMember, getMemberById, getMemberByNo, insertMember, lockedLogins, MEMBER_VER, setPassword, updateMember, verifyLogin, LOGIN_LOCK_AT } from "@/lib/repo/members";
import { holdTeams, TEAM_GONE, teamGate } from "@/lib/repo/teamGate";
import { sameTeamPick } from "@/lib/sameSaved";
import { ONLY_HERE, sessionEndText } from "@/lib/sessionEnd";
import { secretMark } from "@/lib/secretBox";
import { mergeTaxRules, sameTaxRules, type TaxRule } from "@/lib/taxFormula";
import { copyProject } from "@/lib/repo/projects";
import { STALE_DELETE, STALE_SAVE, verOf } from "@/lib/ver";
import { likeStart } from "./likeStart";

process.env.SESSION_SECRET ??= "test-only-".repeat(4);

const ID = "__t_acct", TEAM = "__t계정팀";
const row = (over: object = {}) => ({ neo_id: ID, neo_name: "계정시험", neo_team: "", neo_subteam: TEAM, neo_manager: "", neo_auth: 1, neo_mail: "", ...over });
const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../src", p), "utf8");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let up = false;
async function clean() {
  for (const t of ["app_member_auth", "app_session_cut", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_acct")]);
}
beforeAll(async () => { up = await dbUp(); });
beforeEach(async () => { if (up) await clean(); });
afterAll(async () => { if (up) await clean(); await pool().end(); });

describe("화면 규칙 (DB 없음)", () => {
  it("팀과 팀장 여부는 한 덩어리로 견준다: 하나만 달라도 다른 값이다 (19)", () => {
    expect(sameTeamPick({ team: "기획1팀", leader: "Y" }, { team: "기획1팀", leader: "Y" })).toBe(true);
    expect(sameTeamPick({ team: "기획1팀", leader: "" }, { team: "기획1팀", leader: "Y" })).toBe(false);
    expect(sameTeamPick({ team: "기획1팀", leader: "Y" }, { team: "기획2팀", leader: "Y" })).toBe(false);
    const page = src("app/(app)/members/page.tsx");
    expect(page).toMatch(/<TeamFields /);
    expect(page).not.toMatch(/name="neo_(leader|subteam)"/); // 따로 합쳐지는 칸을 다시 두지 않는다
  });
  it("리저브 등록 양식의 미리 넣은 금액은 StartMoney 가 맡는다 (26)", () => {
    for (const p of ["app/(app)/reserve/[id]/page.tsx", "app/(app)/reserve/bill/[id]/page.tsx"]) expect(src(p)).toMatch(/<StartMoney [^>]*start=/);
  });
  it("같은 내용의 새 세금 구분은 이미 있는 구분을 이어받고, 다르면 새 번호를 받는다 (27)", () => {
    const cur: TaxRule[] = [{ id: "t1", name: "사업소득", mode: "식", formula: "0.033" } as unknown as TaxRule];
    const same = mergeTaxRules(cur, [{ id: "", name: "사업소득", mode: cur[0].mode, formula: cur[0].formula }]);
    expect(same).toHaveLength(1);
    expect(same[0].id).toBe("t1");
    const other = mergeTaxRules(cur, [{ id: "t1", name: "사업소득", mode: cur[0].mode, formula: cur[0].formula }, { id: "", name: "사업소득", mode: cur[0].mode, formula: cur[0].formula }]);
    expect(new Set(other.map((r) => r.id)).size).toBe(2); // 한 번호를 두 줄이 갖지 않는다
    expect(sameTaxRules(cur, [{ ...cur[0], id: undefined } as TaxRule])).toBe(true);
    expect(sameTaxRules(cur, [{ ...cur[0], id: "t2" }])).toBe(false);
  });
  it("비밀 값의 지문 표시는 값이 바뀌면 달라지고 값을 드러내지 않는다 (41)", () => {
    const a = secretMark("mail-pass-1");
    expect(a).toBe(secretMark("mail-pass-1"));
    expect(a).not.toBe(secretMark("mail-pass-2"));
    expect(a).not.toContain("mail-pass-1");
  });
  it("다시 로그인하라는 글은 시간 만료만을 까닭으로 말하지 않는다 (82)", () => {
    expect(sessionEndText("24")).toMatch(/24시간이 지나/);
    expect(sessionEndText("cut")).toBe("로그아웃되었습니다. 다시 로그인해 주세요.");
    expect(sessionEndText(ONLY_HERE)).toContain("이 기기에서 로그아웃되었습니다");
    expect(src("app/login/page.tsx")).toMatch(/sessionEndText\(q\.expired\)/);
  });
  it("팀을 적는 저장과 팀 목록을 바꾸는 저장은 모두 팀 문을 지난다 (38)", () => {
    // 저장 함수가 스스로 지난다: 화면이 넘겨주기를 기다리면 새 화면이 빠뜨린다
    const body = (f: string, name: string) => src(`lib/repo/${f}.ts`).split(/\nexport /).find((b) => new RegExp(`^async function ${name}[(<]`).test(b)) ?? "";
    for (const [f, ...names] of [["members", "insertMember", "updateMember"], ["projects", "insertProject", "updateProject"], ["cards", "insertCardUses", "updateCardUse"]])
      for (const n of names) expect(body(f, n), n).toMatch(/await teamGate\((c|conn)\)/);
    expect(body("members", "renameSubteam")).toMatch(/await holdTeams\(c\)/);
    expect(src("app/(app)/settings/actions.ts")).toMatch(/async function assertTeamsEmpty\([^)]*\) \{\s*await holdTeams\(c\);/);
  });
});

describe("두 사람이 같은 직원을 다룰 때 (로컬 DB)", () => {
  it("같은 아이디를 동시에 등록하면 한 명만 된다 (37)", async (ctx) => {
    if (!up) return ctx.skip();
    const out = await Promise.allSettled(["pass-aaaa", "pass-bbbb"].map((p) => insertMember(row(), p)));
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_member WHERE neo_id = ?", [ID]))?.n).toBe(1);
    // 진 쪽의 비밀번호가 남의 계정에 들어가지 않는다
    const won = out[0].status === "fulfilled" ? "pass-aaaa" : "pass-bbbb";
    expect((await verifyLogin(ID, won)).ok).toBe(true);
  });

  it("화면을 연 뒤 비밀번호만 바뀌어도 저장·삭제가 멈춘다. 로그인 잠금·성공으로는 막히지 않고, 지문에 비밀번호가 드러나지 않는다 (31·41)", async (ctx) => {
    if (!up) return ctx.skip();
    const { no } = await insertMember(row(), "first-pass");
    const seen = verOf(await getMemberByNo(no), MEMBER_VER);
    await verifyLogin(ID, "wrong");
    await verifyLogin(ID, "first-pass");
    expect(verOf(await getMemberByNo(no), MEMBER_VER)).toBe(seen);
    await setPassword(ID, "second-pass");
    const { pass_hash } = (await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [ID]))!;
    expect(JSON.stringify(await getMemberByNo(no))).not.toContain(pass_hash);
    await expect(updateMember(no, seen, row({ neo_name: "바뀐이름" }))).rejects.toThrow(STALE_SAVE);
    await expect(deleteMember(no, seen)).rejects.toThrow(STALE_DELETE);
    expect((await getMemberById(ID))?.neo_name).toBe("계정시험");
    expect(await deleteMember(no, verOf(await getMemberByNo(no), MEMBER_VER))).not.toBeNull();
  });

  it("비밀번호를 견주는 사이 새 비밀번호가 정해지면 옛 결과로 세거나 들이지 않는다 (44)", async (ctx) => {
    if (!up) return ctx.skip();
    await insertMember(row(), "first-pass");
    for (let i = 0; i < LOGIN_LOCK_AT - 1; i++) await verifyLogin(ID, "wrong");
    const [r] = await Promise.all([verifyLogin(ID, "first-pass"), setPassword(ID, "second-pass")]);
    expect((await lockedLogins()).has(ID)).toBe(false);
    // 옛 비밀번호로 들어왔더라도 그 로그인은 새 비밀번호를 정할 때 끊긴다
    const cut = (await one<{ cut_at: number }>("SELECT cut_at FROM app_session_cut WHERE neo_id = ?", [ID]))!.cut_at;
    if (r.ok) expect(r.cut).not.toBe(cut);
    expect((await verifyLogin(ID, "first-pass")).ok).toBe(false);
    expect((await verifyLogin(ID, "second-pass")).ok).toBe(true);
  });

  it("끊은 바로 그 초에 다시 로그인해도 새 로그인은 살고, 앞의 로그인만 끊긴다 (44)", async (ctx) => {
    if (!up) return ctx.skip();
    await insertMember(row(), "first-pass");
    const before = await verifyLogin(ID, "first-pass");
    const cut = await setPassword(ID, "second-pass");
    const after = await verifyLogin(ID, "second-pass");
    if (!before.ok || !after.ok) throw new Error("로그인이 되어야 한다");
    expect(before.cut).not.toBe(cut);
    expect(after.cut).toBe(cut);
  });
});

describe("팀 문 (로컬 DB, 38)", () => {
  const gate = (team: string, keep?: string | null) => tx(async (c) => (await teamGate(c))(team, keep));
  it("목록에 없는 팀은 받지 않고, 그 자료에 적혀 있던 팀과 직원이 있는 팀은 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(gate(TEAM)).rejects.toThrow(TEAM_GONE);
    await gate(TEAM, TEAM);
    await insertMember(row(), "first-pass");
    await gate(TEAM);
  });
  it("팀 목록을 바꾸는 저장이 끝날 때까지 기다린 뒤 본다. 팀을 적는 저장끼리는 기다리지 않는다. 문 줄이 없던 처음에도 막히지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM app_setting WHERE k = 'teamsGate'");
    await insertMember(row(), "first-pass"); // 이 직원 덕에 고를 수 있는 팀
    await gate(TEAM);
    const log: string[] = [];
    const rename = tx(async (c) => {
      await holdTeams(c);
      log.push("이름 바꾸기 시작");
      await wait(400);
      await exec("UPDATE fone_member SET neo_subteam = '__t새이름' WHERE neo_id = ?", [ID], c);
      log.push("이름 바꾸기 끝");
    });
    await wait(100);
    await expect(gate(TEAM)).rejects.toThrow(TEAM_GONE); // 옛 이름은 이제 없다
    log.push("저장 거절");
    await rename;
    expect(log).toEqual(["이름 바꾸기 시작", "이름 바꾸기 끝", "저장 거절"]);
    // 함께 잡는 쪽끼리
    let second = false;
    await tx(async (c) => { await (await teamGate(c))("__t새이름"); await gate("__t새이름"); second = true; });
    expect(second).toBe(true);
  });
  it("프로젝트 복사도 팀 이름 바꾸기가 끝나기를 기다렸다가 새 이름으로 만든다(옛 팀 이름을 되살리지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = (await exec("INSERT INTO fone_project (project_name, project_date, project_edate, subteam) VALUES ('__t_팀복사', '2026.12.01', '2026-12-01', ?)", [TEAM])).insertId;
    let copy = 0;
    try {
      const rename = tx(async (c) => {
        await holdTeams(c);
        await wait(300);
        await exec("UPDATE fone_project SET subteam = '__t새이름' WHERE pro_num = ?", [pro], c);
      });
      await wait(100);
      copy = (await copyProject(pro, { neo_id: ID, neo_name: "시험", neo_subteam: "관리팀", neo_manager: "" } as never, { start_date: "2026.12.01", end_date: "" })).id;
      await rename;
      expect((await one<{ s: string }>("SELECT subteam s FROM fone_project WHERE pro_num = ?", [copy]))!.s).toBe("__t새이름");
    } finally {
      await exec("DELETE FROM fone_project WHERE pro_num IN (?, ?)", [pro, copy]);
    }
  });
});

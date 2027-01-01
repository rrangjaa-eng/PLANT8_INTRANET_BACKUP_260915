/**
 * 저장하는 순간의 자격(actorRole)은 db.tx 한 곳에서 본다: 로그인 확인 뒤 관리팀이 팀·결재 역할·로그인 허용을 바꾸면 어떤 저장도 옛 자격으로 되지 않는다.
 * 팀 목록·직원·프로젝트를 함께 잡는 저장들이 정한 차례를 지키는가도 여기서 겹쳐 본다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import type { PoolConnection } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { exec, one, pool, tx } from "@/lib/db";
import { ACTOR_CHANGED, ACTOR_GONE, holdActing } from "@/lib/actorRole";
import { noteActing, withOnceSlot } from "@/lib/once";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";
import { deleteMember, getMemberByNo, holdMembersInOrder, insertMember, MEMBER_VER, renameSubteam } from "@/lib/repo/members";
import { copyProject, getProject, PROJECT_VER, setProjectFlag, projectSeen, updateProject } from "@/lib/repo/projects";
import { holdTeams } from "@/lib/repo/teamGate";

const [ME, LEAD] = ["__t_act_me", "__t_act_lead"];
const NEW = "__t_act_new";
const [A, B] = ["__t자격A", "__t자격B"];
let up = false;
let pro = 0;
const who = async (id: string) => (await one<Member>("SELECT * FROM fone_member WHERE neo_id = ?", [id]))!;
/** 화면에서 한 저장처럼: 로그인을 확인한 사람을 적고 저장한다 */
const as = <T>(m: Member, fn: () => Promise<T>) => withOnceSlot(async () => { noteActing(m); return fn(); });
const clean = async () => {
  await exec("DELETE FROM app_approval_log WHERE actor_id IN (?)", [[ME, LEAD]]);
  await exec("DELETE FROM app_audit_log WHERE actor_id IN (?)", [[ME, LEAD]]);
  await dropPayments("pay_wirteid = ?", [ME]);
  await exec("DELETE FROM fone_project WHERE writeid = ?", [ME]);
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id IN (?)`, [[ME, LEAD, NEW]]);
};

beforeAll(async () => { up = await dbUp(); });
beforeEach(async () => {
  if (!up) return;
  await clean();
  const add = (id: string, team: string, mgr: string) =>
    exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '시험', '기획실', ?, ?, 1)", [id, team, mgr]);
  await add(ME, A, "");
  await add(LEAD, A, A);
  pro = (await exec("INSERT INTO fone_project (writeid, project_name, subteam, project_date, project_edate) VALUES (?, '__t자격', ?, '2026.12.01', '2026-12-01')", [ME, A])).insertId;
});
afterAll(async () => {
  if (up) await clean();
  await pool().end();
});

describe("저장하는 순간의 자격은 db.tx 가 본다", () => {
  for (const [how, sql, msg] of [
    ["다른 팀으로 옮김", `UPDATE fone_member SET neo_subteam = '${B}' WHERE neo_id = '${ME}'`, ACTOR_CHANGED],
    ["로그인을 막음", `UPDATE fone_member SET neo_auth = 0 WHERE neo_id = '${ME}'`, ACTOR_CHANGED],
    ["삭제함", `DELETE FROM fone_member WHERE neo_id = '${ME}'`, ACTOR_GONE],
  ] as const)
    it(`관리팀이 그사이 ${how} → 아무 저장이나 시작도 못 한다`, async (ctx) => {
      if (!up) return ctx.skip();
      const me = await who(ME);
      let ran = false;
      await exec(sql);
      await expect(as(me, () => tx(async () => { ran = true; }))).rejects.toThrow(msg);
      expect(ran).toBe(false);
    });
  it("자격이 그대로면 저장되고, 사람이 없는 작업(가져오기)은 묻지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const me = await who(ME);
    expect(await as(me, () => tx(async () => 1))).toBe(1);
    expect(await tx(async () => 2)).toBe(2);
  });
  it("차례 때문에 뒤로 미루는 저장(actorLater)은 모두 안에서 직접 본다. 트랜잭션은 db.tx 로만 연다", () => {
    const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join("src", f));
    const opens = files.filter((f) => /\bbeginTransaction\(/.test(fs.readFileSync(f, "utf8")));
    expect(opens.sort()).toEqual(["src/lib/db.ts", "src/lib/repo/paymentLines.ts"]); // 뒤의 것은 가져오기 작업
    for (const f of files) {
      const s = fs.readFileSync(f, "utf8");
      if (f.endsWith("lib/db.ts")) continue;
      const later = s.match(/actorLater: true/g)?.length ?? 0;
      const holds = s.match(/\bawait (holdActing|holdActorRole)\(/g)?.length ?? 0;
      expect(holds, f).toBeGreaterThanOrEqual(later);
    }
  });
});

describe("팀 목록 → 직원 → 프로젝트 차례", () => {
  const values = async () => {
    const p = (await getProject(pro))!;
    return { p, seen: verOf(p, PROJECT_VER) };
  };
  // 번호가 빠른 직원(ME)을 누가 잡고 있는 동안, 번호가 늦은 직원(LEAD)을 먼저 잡고 기다리면 서로 기다리다 막힌다
  const keepsOrder = async (start: () => Promise<unknown>) => {
    const [me, lead] = [await who(ME), await who(LEAD)];
    expect(me.neo_no).toBeLessThan(lead.neo_no);
    let run!: Promise<unknown>;
    await tx(async (c) => {
      await exec("SELECT 1 FROM fone_member WHERE neo_no = ? FOR UPDATE", [me.neo_no], c);
      run = start().then(() => "끝", (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 400));
      await exec("SELECT 1 FROM fone_member WHERE neo_no = ? FOR UPDATE NOWAIT", [lead.neo_no], c);
    });
    expect(await run).toBe("끝");
  };
  it("누른 사람과 등록자를 함께 잡을 때 직원 번호 순서로 잡는다", async (ctx) => {
    if (!up) return ctx.skip();
    await keepsOrder(() => tx((c) => holdMembersInOrder([LEAD, ME], c), undefined, { readCommitted: true }));
  });
  it("새 직원 등록도 누른 사람부터 잡지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_member SET neo_subteam = '관리팀', neo_manager = 'admin' WHERE neo_id = ?", [LEAD]);
    const by = await who(LEAD);
    await keepsOrder(() => insertMember({ neo_id: NEW, neo_name: "시험", neo_team: "", neo_subteam: "관리팀", neo_manager: "", neo_auth: 1, neo_mail: "" }, "Passw0rd!", undefined, { by }));
  });
  it("팀 이름 바꾸기도 누른 사람과 바꿀 직원을 번호 순서로 잡는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 누른 사람(ME)은 관리팀이라 이름이 바뀌지 않는다. 바꿀 직원(LEAD)보다 번호가 빠르다
    await exec("UPDATE fone_member SET neo_subteam = '관리팀' WHERE neo_id = ?", [ME]);
    const by = await who(ME);
    await keepsOrder(() => as(by, () => tx(async (c) => { await renameSubteam(A, B, c); await holdActing(c); }, undefined, { readCommitted: true, actorLater: true })));
    expect((await who(LEAD)).neo_subteam).toBe(B);
  });
  it("직원 삭제는 팀 목록을 먼저 기다린다(직원 줄을 쥔 채 팀 이름 바꾸기를 기다리지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const [me, lead] = [await who(ME), await who(LEAD)];
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_no = ?", [lead.neo_no]);
    let run!: Promise<unknown>;
    await tx(async (c) => {
      await holdTeams(c);
      run = deleteMember(lead.neo_no, verOf((await getMemberByNo(lead.neo_no)) as never, MEMBER_VER), undefined, me).then((m) => m?.neo_id, (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 400));
      expect(await one("SELECT 1 FROM fone_member WHERE neo_no = ? FOR UPDATE NOWAIT", [lead.neo_no], c)).toBeTruthy();
    }, undefined, { readCommitted: true });
    expect(await run).toBe(LEAD);
  });
  it("프로젝트를 고치는 사이 그 팀이 목록에서 빠지면 없는 팀으로 저장되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const me = await who(ME);
    const { p, seen } = await values();
    await expect(as(me, () => updateProject(pro, seen, { ...p, subteam: "__t없는팀" } as never, null, me))).rejects.toThrow(/팀/);
    expect((await getProject(pro))!.subteam).toBe(A);
  });
  it("팀 이름 바꾸기와 프로젝트 수정이 겹쳐도 교착 없이 차례로 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    const me = await who(ME);
    const { p, seen } = await values();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const started = new Promise<void>((r) => (ready = r));
    const rename = tx(async (c: PoolConnection) => {
      await holdTeams(c);
      await renameSubteam(A, B, c);
      ready();
      await gate;
    });
    await started;
    const save = as(me, () => updateProject(pro, seen, { ...p, project_name: "__t자격2" } as never, null, me)).then(() => "저장", (e: Error) => e.message);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await rename;
    expect(await save).toBe(ACTOR_CHANGED); // 이름이 바뀐 팀은 화면을 새로 불러와야 한다
    expect((await getProject(pro))!.subteam).toBe(B);
  });
});

describe("견적 항목·법인카드 → 클라이언트 차례", () => {
  const CO = "__t_act_co";
  let client = 0;
  beforeEach(async () => {
    if (!up) return;
    client = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [CO, CO])).insertId;
    await exec("UPDATE fone_project SET client = ? WHERE pro_num = ?", [CO, pro]);
  });
  afterEach(async () => {
    if (!up) return;
    await exec("DELETE FROM fone_client WHERE partner_id = ?", [CO]);
    await exec("DELETE FROM CARD_USED WHERE used_remark = ?", [CO]);
    await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [CO]);
  });
  /** 가져오기처럼 table 의 줄을 먼저 쥔 쪽이 뒤이어 클라이언트를 잡을 수 있어야 한다: 저장이 클라이언트를 먼저 쥐고 기다리면 서로 막힌다 */
  const clientFree = async (table: string, num: number, start: () => Promise<unknown>) => {
    let run!: Promise<unknown>;
    await tx(async (c) => {
      await exec(`SELECT 1 FROM ${table} WHERE num = ? FOR UPDATE`, [num], c);
      run = start().then(() => "끝", (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 400));
      await exec("SELECT 1 FROM fone_client WHERE num = ? FOR UPDATE NOWAIT", [client], c);
    });
    expect(await run).toBe("끝");
  };
  it("프로젝트 수정은 그 행사의 법인카드 내역을 클라이언트보다 먼저 잡는다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = (await exec("INSERT INTO CARD_USED (event_num, used_remark) VALUES (?, ?)", [pro, CO])).insertId;
    const p = (await getProject(pro))!;
    await clientFree("CARD_USED", card, () => updateProject(pro, verOf(p, PROJECT_VER), { ...p, project_place: "시험" } as never, null));
  });
  it("프로젝트 복사는 원본 견적 항목을 클라이언트보다 먼저 잡는다", async (ctx) => {
    if (!up) return ctx.skip();
    const line = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, app_date) VALUES (?, ?, '2026-12-01 00:00:00')", [pro, CO])).insertId;
    const me = await who(ME);
    await clientFree("QUOTATION_LINE", line, () => copyProject(pro, me, { start_date: "2026.12.31", end_date: "" }));
  });
});

describe("프로젝트 승인요청은 지금 담당 팀의 팀장을 본다", () => {
  it("화면을 연 뒤 팀장이 없어지면 승인요청이 서지 않는다(결재할 사람 없이 멈추지 않게)", async (ctx) => {
    if (!up) return ctx.skip();
    const me = await who(ME);
    await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark) VALUES (?, '시험')", [pro]);
    const seen = (await projectSeen([(await getProject(pro))!])).get(pro) ?? "";
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_id = ?", [LEAD]);
    await expect(as(me, () => setProjectFlag(pro, "manager", me, seen))).rejects.toThrow(/팀장/);
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
    expect((await getProject(pro))!.confirm_manager).not.toBe("Y");
  });
});

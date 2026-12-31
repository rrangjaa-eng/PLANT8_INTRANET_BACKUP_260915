import type { PoolConnection } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";

// 다른 DB 테스트와 같이 로컬 접속 정보를 읽는다 (없으면 접속이 거부되어 실패했다)
import { exec, one, pool, rows, tx } from "@/lib/db";
import { ACTOR_CHANGED } from "@/lib/audit";
import { listCardUses } from "@/lib/repo/cards";
import { isMgmt, roleOf, sameId, type Member } from "@/lib/roles";
import { applyPaymentAction, canSeePayment, deletePayment, getPayment, listPayments, PAYMENT_BODY, PAYMENT_DELETE_VER, PAYMENT_VER, saveDueChecked, savePayment, visiblePaymentNums } from "@/lib/repo/payments";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { getProject, projectSeen, rejectProject, setProjectFlag } from "@/lib/repo/projects";
import { renameSubteam } from "@/lib/repo/members";
import { paymentActions } from "@/lib/rules";
import { verOf } from "@/lib/ver";
import { dueSeenOf } from "@/lib/round";
import { likeStart } from "./likeStart";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});

// DB 연결은 파일의 모든 시험이 끝난 뒤에 닫는다(먼저 닫으면 뒤 시험이 DB 없음으로 건너뛴다)
afterAll(async () => { await pool().end(); });

describe("페이먼트 열람 범위 (규칙)", () => {
  // 승인요청이 올라와 팀장 결재를 기다리는 건. 전사 공통 프로젝트이고 담당 팀은 기획1팀, 지금 팀장은 bear
  const pay = { pay_wirteid: "kim", REQ_MANAGER_ID: "bear", PAY_STATUS: "Y", REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", leader_now: "bear", see_team: "기획1팀", project_team: "기획1팀", pro_common: "common", due_date: null, last_action: null };
  it("경영관리는 전부", () => expect(canSeePayment(m({ neo_team: "경영관리", neo_subteam: "관리팀", neo_id: "x" }), { ...pay, project_team: "기획2팀" })).toBe(true));
  it("일반 직원은 자기가 올린 것만, 다른 팀으로 옮겨도 자기 것은 보인다", () => {
    expect(canSeePayment(m({ neo_id: "kim" }), pay)).toBe(true);
    expect(canSeePayment(m({ neo_id: "KIM ", neo_subteam: "기획2팀" }), pay)).toBe(true);
    expect(canSeePayment(m({ neo_id: "lee" }), pay)).toBe(false);
  });
  it("팀장은 자기 팀 프로젝트의 것, 자기 팀이 결재할 것, 자기 결재를 기다리는 것", () => {
    const boss1 = m({ neo_id: "boss", neo_manager: "기획1팀" });
    const boss2 = m({ neo_id: "boss2", neo_manager: "기획2팀", neo_subteam: "기획2팀" });
    expect(canSeePayment(boss1, pay)).toBe(true);
    expect(canSeePayment(boss2, pay)).toBe(false);
    // 전사 공통 프로젝트에 기획2팀 직원이 올린 건: 결재한 팀(기획2팀)의 팀장과 프로젝트 담당 팀장 둘 다
    const common = { ...pay, REQ_MANAGER: "Y", REQ_ADMIN: "Y", see_team: "기획2팀" };
    expect(canSeePayment(boss2, common)).toBe(true);
    expect(canSeePayment(boss1, common)).toBe(true);
    expect(canSeePayment(m({ neo_id: "bear", neo_manager: "기획2팀", neo_subteam: "기획2팀" }), pay)).toBe(true);
    // 공통이 풀려 결재한 팀이 프로젝트를 볼 수 없으면 페이먼트도 열리지 않는다(목록·화면과 같게). 담당 팀장과 등록자는 그대로 본다
    const closed = { ...common, pro_common: "team" };
    expect(canSeePayment(boss2, closed)).toBe(false);
    expect(canSeePayment(boss1, closed)).toBe(true);
    expect(canSeePayment(m({ neo_id: "kim", neo_subteam: "기획2팀" }), closed)).toBe(true);
    expect([...visiblePaymentNums(boss2, [{ ...common, num: 1 }, { ...closed, num: 2 }])]).toEqual([1]);
  });
  // 결재 칸(REQ_MANAGER_ID)에 내 이름이 남아 있어도 권한이 아니다. 지금 팀장(leader_now)만 결재·열람한다
  it("예전 팀장: 팀장 결재 칸에 이름이 남아 있어도 보이지 않는다", () => {
    const old = m({ neo_id: "bear", neo_manager: "", neo_subteam: "기획2팀" }); // 지금은 직원
    for (const leader_now of ["helen", null]) {
      expect(canSeePayment(old, { ...pay, leader_now })).toBe(false); // 팀장 결재 전
      expect(canSeePayment(old, { ...pay, REQ_MANAGER: "Y", leader_now })).toBe(false); // 내가 승인했고 관리팀 승인 전
      expect(canSeePayment(old, { ...pay, REQ_MANAGER: "Y", REQ_ADMIN: "Y", leader_now })).toBe(false);
      expect(canSeePayment(old, { ...pay, PAY_STATUS: "R", leader_now })).toBe(false);
    }
    // 지금 팀장은 예전 팀장이 승인한 건도 관리팀 승인 전이면 보고 취소할 수 있다
    expect(canSeePayment(m({ neo_id: "helen", neo_manager: "기획3팀", neo_subteam: "기획3팀" }), { ...pay, REQ_MANAGER: "Y", leader_now: "helen" })).toBe(true);
  });
});

describe("팀장 결재를 할 팀 (roles.approverSubteam, 2026-12-17 결정)", () => {
  const pro = { subteam: "기획1팀", common_project: "team" };
  it("작성자가 프로젝트를 볼 수 있으면 작성자 팀", async () => {
    const { approverSubteam } = await import("@/lib/roles");
    expect(approverSubteam(m({ neo_subteam: "기획1팀" }), pro)).toBe("기획1팀");
    expect(approverSubteam(m({ neo_subteam: "기획2팀" }), { ...pro, common_project: "common" })).toBe("기획2팀");
  });
  it("다른 팀으로 옮겨 프로젝트를 볼 수 없거나 계정이 없으면 프로젝트 담당 팀", async () => {
    const { approverSubteam } = await import("@/lib/roles");
    expect(approverSubteam(m({ neo_subteam: "기획2팀" }), pro)).toBe("기획1팀");
    expect(approverSubteam(m({ neo_subteam: "" }), pro)).toBe("기획1팀");
    expect(approverSubteam(undefined, pro)).toBe("기획1팀");
  });
});

describe("지급요청 열람 범위 (로컬 DB)", () => {
  // DB에 닿지 않으면 다른 DB 시험처럼 건너뛴다(GitHub 자동 검사에는 DB가 없다)
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  it("목록과 한 건 판단이 같은 결과를 낸다", async (ctx) => {
    if (!up) return ctx.skip();
    const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage')");
    expect(members.length).toBe(4);
    let staffChecked = 0;
    for (const me of members) {
      const { list, total } = await listPayments({}, me, 0, 100000);
      expect(list.length).toBe(total);
      const vis = visiblePaymentNums(me, list);
      expect(vis.size).toBe(list.length); // 목록에 나온 건 모두 열 수 있다
      // 권한 판단은 roles.ts 를 그대로 쓴다(저장된 국 칸·결재 역할 칸을 시험이 따로 견주던 복사본을 없앰)
      if (isMgmt(me) || roleOf(me).leader) continue;
      // 팀장이 아닌 직원은 지금 팀장이 아니므로 자기가 올린 것만 본다 (팀장 결재 칸에 이름이 남아 있어도)
      for (const p of list) expect(sameId(p.pay_wirteid, me.neo_id), String(p.num)).toBe(true);
      staffChecked++;
    }
    expect(staffChecked).toBeGreaterThan(0); // 위 확인이 한 번도 안 돌고 통과하지 않게
  });

  it("직원이 팀을 옮기면: 본인 것은 계속 보이고, 지난 건은 프로젝트 담당 팀 팀장에게 남고, 새 팀장에게는 보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const ids = ["__t_mv", "__t_mvA", "__t_mvB"];
    const clean = () => exec(`DELETE FROM fone_member WHERE neo_id IN (${ids.map(() => "?").join(",")})`, ids);
    await clean();
    const add = (id: string, team: string, mgr: string) =>
      exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '시험', '기획실', ?, ?, 1)", [id, team, mgr]);
    await add("__t_mv", "__t팀B", ""); // 팀A에서 팀B로 옮긴 직원
    await add("__t_mvA", "__t팀A", "__t팀A");
    await add("__t_mvB", "__t팀B", "__t팀B");
    const pro = (await exec("INSERT INTO fone_project (project_name, subteam, common_project) VALUES ('__t29', '__t팀A', 'team')")).insertId;
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '', '__t29', '1000', '__t_mv', 'Y', 'Y', 'Y', 'Y')", [pro])).insertId;
    try {
      const seen = async (id: string) => {
        const me = (await one<Member>("SELECT * FROM fone_member WHERE neo_id = ?", [id]))!;
        const { list } = await listPayments({}, me, 0, 1000);
        const row = list.find((x) => Number(x.num) === pay);
        expect(visiblePaymentNums(me, list).size).toBe(list.length);
        expect(canSeePayment(me, (await getPayment(pay))!)).toBe(!!row); // 한 건 판단 = 목록
        return row;
      };
      expect((await seen("__t_mv"))?.project_open).toBe(false); // 본인 페이먼트는 보이지만 프로젝트는 열 수 없다
      expect((await seen("__t_mvA"))?.project_open).toBe(true);
      expect(await seen("__t_mvB")).toBeUndefined();
    } finally {
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
      await clean();
    }
  });

  it("전사 공통 프로젝트: 팀장 승인이 난 건은 등록자가 팀을 옮겨도 결재한 팀의 팀장에게만 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const ids = ["__t_cw", "__t_cwA", "__t_cwB"];
    const [A, B] = ["__t공A", "__t공B"];
    const clean = () => exec("DELETE FROM fone_member WHERE neo_id IN (?,?,?)", ids);
    await clean();
    const add = (id: string, team: string, mgr: string) =>
      exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '시험', '기획실', ?, ?, 1)", [id, team, mgr]);
    const who = async (id: string) => (await one<Member>("SELECT * FROM fone_member WHERE neo_id = ?", [id]))!;
    await add("__t_cw", A, "");
    await add("__t_cwA", A, A);
    await add("__t_cwB", B, B);
    const pro = (await exec("INSERT INTO fone_project (project_name, subteam, common_project) VALUES ('__t공통', '__t공C', 'common')")).insertId;
    const mk = async (o: string, mgrId: string | null) =>
      (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid, PAY_STATUS, REQ_MANAGER, REQ_MANAGER_ID, REQ_ADMIN, REQ_CEO) VALUES (?, '', '__t공통', '1000', '__t_cw', 'Y', ?, ?, 'N', 'N')", [pro, o, mgrId])).insertId;
    const pay = await mk("N", "__t_cwA"), waiting = await mk("N", "__t_cwA"), old = await mk("Y", "__t_cwA"), lost = await mk("Y", "__t_none");
    await setPaymentLines(pay, [(await exec("INSERT INTO QUOTATION_LINE (pro_num) VALUES (?)", [pro])).insertId], pool());
    const seen = async (id: string) => {
      const me = await who(id);
      const got = (await listPayments({}, me, 0, 1000)).list.map((x) => Number(x.num));
      for (const n of [pay, waiting, old, lost]) expect(canSeePayment(me, (await getPayment(n))!), `${id} ${n}`).toBe(got.includes(n));
      return [pay, waiting, old, lost].filter((n) => got.includes(n));
    };
    try {
      const p = (await getPayment(pay))!;
      expect(await applyPaymentAction(pay, "leaderApprove", await who("__t_cwA"), "", verOf(p, PAYMENT_BODY))).toBeTruthy();
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_ADMIN = 'Y', REQ_CEO = 'Y' WHERE num IN (?,?,?)", [pay, old, lost]);
      await exec("UPDATE fone_member SET neo_subteam = ? WHERE neo_id = '__t_cw'", [B]);
      // 결재한 팀(A): 승인 난 건과, 기록이 없어도 승인한 팀장이 지금도 이끄는 팀의 옛 건
      expect(await seen("__t_cwA")).toEqual([pay, old]);
      // 새 팀(B): 아직 팀장 승인 전이라 이제 B 팀장이 결재할 건만
      expect(await seen("__t_cwB")).toEqual([waiting]);
      // 본인은 모두. 결재한 팀을 모르는 옛 건(lost)은 본인·담당 팀장·관리팀만
      expect(await seen("__t_cw")).toEqual([pay, waiting, old, lost]);
      // 팀 이름을 바꾸면 적어 둔 팀도 따라간다
      await tx((c) => renameSubteam(A, "__t공D", c));
      expect(await seen("__t_cwA")).toEqual([pay, old]);
    } finally {
      await exec("DELETE FROM app_payment_line WHERE pay_num = ?", [pay]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM app_payment_team WHERE pay_num IN (?,?,?,?)", [pay, waiting, old, lost]);
      await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM app_audit_log WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
      await clean();
    }
  });

  it("작성자 아이디가 「 kim」처럼 빈칸·대소문자가 다르게 적힌 옛 페이먼트도 본인 목록·한 건 판단에 같이 나온다", async (ctx) => {
    if (!up) return ctx.skip();
    const ID = "__t_kim19";
    await exec("DELETE FROM fone_member WHERE neo_id = ?", [ID]);
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '시험', '기획실', '__t팀19', '', 1)", [ID]);
    const pro = (await exec("INSERT INTO fone_project (project_name, subteam, common_project) VALUES ('__t19', '__t팀19', 'team')")).insertId;
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid) VALUES (?, '', '__t19', '1000', ?)", [pro, ` ${ID.toUpperCase()}\t`])).insertId;
    try {
      const me = (await one<Member>("SELECT * FROM fone_member WHERE neo_id = ?", [ID]))!;
      const { list } = await listPayments({}, me, 0, 1000);
      expect(list.map((p) => Number(p.num))).toContain(pay);
      expect((visiblePaymentNums(me, list)).has(pay)).toBe(true);
      // 작성자 검색 칸도 같은 비교
      expect((await listPayments({ writer: ID }, m({ neo_id: "manage", neo_team: "경영관리", neo_subteam: "관리팀" }), 0, 1000)).list.map((p) => Number(p.num))).toContain(pay);
    } finally {
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM fone_member WHERE neo_id = ?", [ID]);
    }
  });
});

describe("법인카드 열람 범위 (사용자 결정 2026-11-25, 로컬 DB)", () => {
  // 화면 목록(listCardUses)이 실제로 거르는 결과로 본다. 시험용 행사 없는 내역 3건을 넣고 끝에 지운다
  const MARK = "__t_scope_card";
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { if (up) await exec("DELETE FROM CARD_USED WHERE used_reason LIKE ?", [likeStart(MARK)]); });
  it("행사 없는 내역: 같은 팀·등록한 본인·경영관리, 「대표」 팀 내역은 경영관리만", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (tag: string, subteam: string, writer: string) =>
      exec("INSERT INTO CARD_USED (neo_subteam, writeID, gubun, used_reason, used_money, used_date) VALUES (?, ?, '일반관리비', ?, 1000, '2026.11.01')",
        [subteam, writer, `${MARK}_${tag}`]);
    await add("same", "기획2팀", "zz");
    await add("own", "기획1팀", "kelly");
    await add("ceo", "대표", "kelly");
    const seen = async (me: Member) =>
      (await listCardUses({ text: MARK }, me, 0, 100)).list.map((r) => (r.used_reason ?? "").slice(MARK.length + 1)).sort();
    const staff = m({ neo_id: "kelly", neo_subteam: "기획2팀" });
    const other = m({ neo_id: "x", neo_subteam: "기획1팀" });
    const admin = m({ neo_id: "manage", neo_team: "경영관리", neo_subteam: "관리팀" });
    expect(await seen(staff)).toEqual(["own", "same"]);
    expect(await seen(other)).toEqual(["own"]); // 기획1팀이 쓴 내역(등록은 kelly)은 기획1팀 직원도 본다
    expect(await seen(admin)).toEqual(["ceo", "own", "same"]);
  });
});

describe("금액으로 찾기·내가 등록하거나 쓴 법인카드(불편-80, 로컬 DB)", () => {
  const MARK = "__t_money80";
  let up = false;
  const clean = async () => {
    await exec("DELETE FROM CARD_USED WHERE used_reason = ?", [MARK]);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE com_name = ?", [MARK]);
    await exec("DELETE FROM fone_project WHERE project_name = ?", [MARK]);
  };
  beforeAll(async () => { up = await dbUp(); if (up) await clean(); });
  afterAll(async () => { if (up) await clean(); });
  const admin = m({ neo_id: "manage", neo_team: "경영관리", neo_subteam: "관리팀" });
  it("쉼표·원이 있어도 똑같은 금액만 찾고, 숫자가 아닌 금액은 0건이다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = (await exec("INSERT INTO fone_project (project_name, subteam, common_project) VALUES (?, '기획1팀', 'team')", [MARK])).insertId;
    for (const v of ["1,234,567", "11,234,567"]) await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid) VALUES (?, '', ?, ?, 'zz')", [pro, MARK, v]);
    for (const v of [1234567, 11234567]) await exec("INSERT INTO CARD_USED (neo_subteam, writeID, used_name, gubun, used_reason, used_money, used_date) VALUES ('기획1팀', 'zz', '__t남', '일반관리비', ?, ?, '2026.11.01')", [MARK, v]);
    for (const money of ["1234567", "1,234,567", "1,234,567원"]) {
      expect((await listPayments({ partner: MARK, money }, admin, 0, 100)).list.map((x) => String(x.pay_money)), money).toEqual(["1,234,567"]);
      expect((await listCardUses({ text: MARK, money }, admin, 0, 100)).list.map((x) => Number(x.used_money)), money).toEqual([1234567]);
    }
    expect((await listPayments({ partner: MARK, money: "백만원" }, admin, 0, 100)).total).toBe(0);
  });
  it("법인카드 「내 등록」은 내가 등록했거나 내가 쓴 것", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (writer: string, used: string, money: number) =>
      exec("INSERT INTO CARD_USED (neo_subteam, writeID, used_name, gubun, used_reason, used_money, used_date) VALUES ('기획1팀', ?, ?, '일반관리비', ?, ?, '2026.11.01')", [writer, used, MARK, money]);
    await add("__t_me80", "__t남", 1);
    await add("zz", " __t나", 2);
    await add("zz", "__t남", 3);
    const me = m({ neo_id: "__t_me80", neo_name: "__t나" });
    const got = (await listCardUses({ text: MARK, mine: true }, me, 0, 100)).list.map((x) => Number(x.used_money)).sort();
    expect(got).toEqual([1, 2]);
    // 이름이 비어 있는 옛 직원: 오류 없이 등록한 것만. 사용자 이름이 빈 다른 사람의 내역을 내 것으로 보지 않는다
    await add("zz", "", 4);
    for (const neo_name of [null, "", " "]) {
      const nameless = m({ neo_id: "__t_me80", neo_name: neo_name as string });
      expect((await listCardUses({ text: MARK, mine: true }, nameless, 0, 100)).list.map((x) => Number(x.used_money)), String(neo_name)).toEqual([1]);
    }
  });
});

describe("결재 대기 목록(mine)과 결재 단추가 같은 규칙 (로컬 DB)", () => {
  let up = false;
  const made: number[] = [];
  let ownPro = 0;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => {
    if (!up) return;
    if (made.length) await exec(`DELETE FROM QUOTATION_PAYMENT WHERE num IN (${made.join(",")})`);
    if (ownPro) await exec("DELETE FROM fone_project WHERE pro_num = ?", [ownPro]);
    await exec("DELETE FROM fone_member WHERE neo_id = '__t_noleader'");
  });
  it("단계마다 SQL로 고른 건 = 단추 규칙(paymentActions)으로 고른 건", async (ctx) => {
    if (!up) return ctx.skip();
    // 팀장이 없는 팀의 작성자(예: 팀장이 내려간 팀): 팀장 결재 칸에 예전 팀장이 남아 있어도 「팀장 없음」으로 멈춘다
    await exec("DELETE FROM fone_member WHERE neo_id = '__t_noleader'");
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES ('__t_noleader', '시험', '기획실', '__t팀장없는팀', '', 1)");
    const pro = await one<{ pro_num: number }>("SELECT pro_num FROM fone_project WHERE TRIM(COALESCE(common_project, '')) <> 'common' AND TRIM(COALESCE(subteam, '')) <> '' ORDER BY pro_num DESC LIMIT 1");
    if (!pro) return ctx.skip();
    // 팀장이 없는 팀이 맡은 프로젝트: 그 팀 작성자(__t_noleader)의 건은 결재할 팀장이 없다
    ownPro = (await exec("INSERT INTO fone_project (writeid, project_name, subteam, common_project) VALUES ('__t_noleader', '[시험] 팀장 없는 팀', '__t팀장없는팀', 'team')")).insertId;
    // 단계 조합: 요청 전·팀장 대기·관리팀 선승인·팀장 승인·둘 다 승인·대표 승인·반려
    const states = [["N", "N", "N", "N"], ["Y", "N", "N", "N"], ["Y", "N", "Y", "N"], ["Y", "Y", "N", "N"], ["Y", "Y", "Y", "N"], ["Y", "Y", "Y", "Y"], ["R", "N", "N", "N"]];
    // __t_gone: 계정이 없어진 작성자 → 프로젝트 담당 팀의 팀장이 결재한다(승인요청 stepFor 와 같은 규칙)
    // 다른 팀 작성자(그 프로젝트를 볼 수 없음, 예: 승인 전에 다른 팀으로 옮김) → 프로젝트 담당 팀의 지금 팀장 (2026-12-17 결정)
    const cases: [number, string][] = [
      ...["kelly", "dlsrb388", "helen", "manage", "bear", "__t_gone", "__t_noleader"].map((w) => [pro.pro_num, w] as [number, string]),
      [ownPro, "__t_noleader"],
    ];
    for (const [proNum, writer] of cases)
      for (const leaderCol of ["helen", "bear", null])
        for (const [st, mg, ad, ce] of states) {
          const r = await exec(
            "INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, pay_wirteid, REQ_MANAGER_ID, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '', '1000', ?, ?, ?, ?, ?, ?)",
            [proNum, writer, leaderCol, st, mg, ad, ce],
          );
          made.push(r.insertId);
        }
    const steps = [["K", "leaderApprove"], ["A", "adminApprove"], ["Y", "ceoApprove"]] as const;
    const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage','buster')");
    let compared = 0;
    for (const me of members)
      for (const [confirm, approve] of steps) {
        const all = (await listPayments({ confirm }, me, 0, 100000)).list;
        const byRule = all.filter((p) => paymentActions(me, p).includes(approve)).map((p) => p.num).sort((a, b) => a - b);
        const { list, total } = await listPayments({ confirm, mine: true }, me, 0, 100000);
        expect(total).toBe(list.length);
        expect(list.map((p) => p.num).sort((a, b) => a - b), `${me.neo_id} ${confirm}`).toEqual(byRule);
        compared += byRule.length;
      }
    expect(compared).toBeGreaterThan(0);
    // 결재 대기함(awaitsMe) = 세 단계 「내 결재」 목록을 합친 것, 한 건씩 (대기함이 다시 읽어 거르던 것을 SQL 한 번으로)
    for (const me of members) {
      const union = new Set<number>();
      for (const [confirm] of steps) for (const p of (await listPayments({ confirm, mine: true }, me, 0, 100000)).list) union.add(p.num);
      const { list, total } = await listPayments({ awaitsMe: true, gyear: "all" }, me, 0, 100000);
      const fromAll = (await listPayments({ gyear: "all" }, me, 0, 1000000)).list
        .filter((p) => paymentActions(me, p).some((a) => a === "leaderApprove" || a === "adminApprove" || a === "ceoApprove"))
        .map((p) => p.num).sort((a, b) => a - b);
      expect(total).toBe(list.length);
      expect(new Set(list.map((p) => p.num)).size).toBe(list.length);
      expect(list.map((p) => p.num).sort((a, b) => a - b), `${me.neo_id} awaitsMe`).toEqual([...union].sort((a, b) => a - b));
      expect(list.map((p) => p.num).sort((a, b) => a - b), `${me.neo_id} awaitsMe=규칙`).toEqual(fromAll);
      // 페이먼트 목록의 「결재 대기」 탭(불편-79) = 결재 대기 + 반려되어 내가 다시 올릴 건
      const back = (await listPayments({ confirm: "R", writer: me.neo_id, gyear: "all" }, me, 0, 100000)).list.map((p) => p.num);
      const turn = (await listPayments({ myTurn: true, gyear: "all" }, me, 0, 100000)).list.map((p) => p.num);
      expect(turn.sort((a, b) => a - b), `${me.neo_id} 내 차례`).toEqual([...new Set([...fromAll, ...back])].sort((a, b) => a - b));
      if (["kelly", "helen", "manage", "bear"].includes(me.neo_id)) expect(back.length).toBeGreaterThan(0);
    }
    // 관리팀 결재 대기의 「팀장 없음」: SQL로 고른 건 = paymentStuckNoLeader 로 고른 건
    const { paymentStuckNoLeader } = await import("@/lib/rules");
    const admin = members.find((x) => x.neo_id === "manage")!;
    const every = (await listPayments({ gyear: "all" }, admin, 0, 1000000)).list;
    const stuck = (await listPayments({ noLeader: true, gyear: "all" }, admin, 0, 1000000)).list;
    expect(stuck.length).toBeGreaterThan(0);
    // 팀장 없는 팀이 맡은 프로젝트의 건은 늘 멈춘다 (다른 건은 그 프로젝트 팀에 팀장이 있는지에 따라 다르다)
    expect(stuck.some((p) => p.pro_num === ownPro)).toBe(true);
    expect(stuck.map((p) => p.num).sort((a, b) => a - b)).toEqual(every.filter(paymentStuckNoLeader).map((p) => p.num).sort((a, b) => a - b));
    // 지금 팀장(leader_now)은 팀장 결재 칸의 사람이 아니라 「팀」의 팀장이다. 팀장 승인 전이면 roles.approverSubteam(승인요청 stepFor 와 같은 규칙)의 팀,
    // 팀장 승인이 난 뒤에는 결재한 팀이다. 이 건들은 결재한 팀을 적어 두지 않은 옛 건이라, 승인한 사람(REQ_MANAGER_ID)이 지금도 이끄는 팀으로 본다
    const { leaderIdForSubteam } = await import("@/lib/repo/members");
    const { approverSubteam } = await import("@/lib/roles");
    const projLeader = await leaderIdForSubteam((await one<{ subteam: string | null }>("SELECT subteam FROM fone_project WHERE pro_num = ?", [pro.pro_num]))?.subteam ?? null);
    const ledTeam = async (id: string | null) => {
      const who = id ? await one<Member>("SELECT * FROM fone_member WHERE neo_id = ? ORDER BY neo_no LIMIT 1", [id]) : undefined;
      return who && Number(who.neo_auth) !== 0 && roleOf(who).leader ? who.neo_subteam : null;
    };
    let moved = 0, kept = 0, none = 0;
    for (const p of every.filter((x) => made.includes(x.num))) {
      const proj = (await one<{ subteam: string | null; common_project: string | null }>("SELECT subteam, common_project FROM fone_project WHERE pro_num = ?", [p.pro_num]))!;
      const w = await one<Member>("SELECT * FROM fone_member WHERE neo_id = ? ORDER BY neo_no LIMIT 1", [p.pay_wirteid]);
      const approved = p.REQ_MANAGER === "Y";
      const team = approved ? await ledTeam(p.REQ_MANAGER_ID) : approverSubteam(w, proj);
      expect(p.leader_now ?? null, `${p.pay_wirteid} ${p.pro_num} ${p.REQ_MANAGER} ${p.REQ_MANAGER_ID}`).toBe(await leaderIdForSubteam(team));
      // 「팀장 없음」 안내가 말하는 팀(approver_team)도 같은 규칙이다 (예전엔 「작성자 팀」이라고만 썼다)
      expect((p.approver_team ?? "").trim(), `${p.pay_wirteid} ${p.pro_num} 결재할 팀`).toBe((approverSubteam(w, proj) ?? "").trim());
      if (approved) {
        if (p.leader_now) kept++;
        else none++;
        continue;
      }
      if (p.pay_wirteid === "__t_gone") expect(p.leader_now ?? null).toBe(projLeader);
      // 다른 팀 작성자의 건은 프로젝트 담당 팀의 팀장에게 가고, 그 팀장의 결재 대기·열람에 들어간다
      if (p.pay_wirteid === "__t_noleader" && p.pro_num !== ownPro) {
        expect(p.leader_now ?? null).toBe(projLeader);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
    expect([kept, none].every((n) => n > 0), `결재한 팀을 아는 건 ${kept}, 모르는 건 ${none}`).toBe(true);
    if (projLeader) {
      const leader = (await rows<Member>("SELECT * FROM fone_member WHERE neo_id = ? ORDER BY neo_no LIMIT 1", [projLeader]))[0];
      const mine = (await listPayments({ confirm: "K", mine: true, gyear: "all" }, leader, 0, 1000000)).list.filter((p) => p.pay_wirteid === "__t_noleader");
      expect(mine.length).toBeGreaterThan(0);
      expect([...(visiblePaymentNums(leader, mine))].length).toBe(mine.length);
    }
  });
  it("프로젝트 결재 대기(awaitsMe)·「팀장 없음」 SQL = 승인 단추 규칙(projectActions·stuckNoLeader)", async (ctx) => {
    if (!up) return ctx.skip();
    const { projectActions, stuckNoLeader } = await import("@/lib/rules");
    const { listProjects } = await import("@/lib/repo/projects");
    const { leaderMap, leaderOf } = await import("@/lib/repo/members");
    // 팀장 없는 팀이 맡고 승인요청만 된 프로젝트: 팀장 단계에서 멈춘다
    await exec("DELETE FROM fone_member WHERE neo_id = '__t_noleader'");
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES ('__t_noleader', '시험', '기획실', '__t팀장없는팀', '', 1)");
    const stuckPro = (await exec("INSERT INTO fone_project (writeid, project_name, subteam, common_project, confirm_manager) VALUES ('__t_noleader', '[시험] 팀장 없음 대기', '__t팀장없는팀', 'team', 'Y')")).insertId;
    try {
      const leaders = await leaderMap();
      const members = await rows<Member>("SELECT * FROM fone_member WHERE neo_id IN ('bear','helen','kelly','manage','buster','dlsrb388')");
      let compared = 0;
      for (const me of members) {
        const all = (await listProjects({ gyear: "all" }, me, 0, 1000000)).list;
        const byRule = all
          .filter((p) => projectActions(me, p, leaderOf(leaders, p.subteam), Number(p.writer_gone) === 1).some((a) => a === "leader" || a === "admin" || a === "ceo"))
          .map((p) => p.pro_num).sort((a, b) => a - b);
        const { list, total } = await listProjects({ awaitsMe: true, gyear: "all" }, me, 0, 1000000);
        expect(total).toBe(list.length);
        expect(list.map((p) => p.pro_num).sort((a, b) => a - b), me.neo_id).toEqual(byRule);
        compared += byRule.length;
      }
      expect(compared).toBeGreaterThan(0);
      const admin = members.find((x) => x.neo_id === "manage")!;
      const every = (await listProjects({ gyear: "all" }, admin, 0, 1000000)).list;
      const stuck = (await listProjects({ noLeader: true, gyear: "all" }, admin, 0, 1000000)).list;
      expect(stuck.some((p) => p.pro_num === stuckPro)).toBe(true);
      expect(stuck.map((p) => p.pro_num).sort((a, b) => a - b)).toEqual(
        every.filter((p) => stuckNoLeader(p, leaderOf(leaders, p.subteam))).map((p) => p.pro_num).sort((a, b) => a - b),
      );
    } finally {
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [stuckPro]);
    }
  });
});

describe("결재한 팀·저장하는 순간의 자격·변경 기록 묶음 (2026-12-28 2차 검토, 로컬 DB)", () => {
  const [A, B] = ["__t결A", "__t결B"];
  const IDS = { staff: "__t_q_staff", leadA: "__t_q_leadA", leadB: "__t_q_leadB", admin: "__t_q_admin", ceo: "__t_q_ceo" } as const;
  type Who = keyof typeof IDS;
  const CO = "__t결재업체";
  let up = false;
  let pro = 0, line = 0, pay = 0;

  const who = async (k: Who) => (await one<Member>("SELECT * FROM fone_member WHERE neo_id = ?", [IDS[k]]))!;
  const clean = async () => {
    for (const { pro_num: n } of await rows<{ pro_num: number }>("SELECT pro_num FROM fone_project WHERE project_name = '__t결재'")) {
      for (const t of ["app_payment_team", "app_payment_due", "app_payment_reject", "app_payment_line"]) await exec(`DELETE FROM ${t} WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE pro_num = ?)`, [n]);
      if (pay) for (const t of ["app_payment_team", "app_payment_due", "app_payment_reject", "app_payment_line"]) await exec(`DELETE FROM ${t} WHERE pay_num = ?`, [pay]);
      for (const t of ["app_approval_log", "app_audit_log", "QUOTATION_PAYMENT", "QUOTATION_LINE", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [n]);
    }
    await exec("DELETE FROM app_audit_log WHERE actor_id IN (?)", [Object.values(IDS)]);
    await exec("DELETE FROM fone_member WHERE neo_id IN (?)", [Object.values(IDS)]);
  };
  beforeAll(async () => { up = await dbUp(); });
  beforeEach(async () => {
    if (!up) return;
    await clean();
    const add = (k: Who, team: string, mgr: string) =>
      exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '시험', '기획실', ?, ?, 1)", [IDS[k], team, mgr]);
    await add("staff", A, "");
    await add("leadA", A, A);
    await add("leadB", B, B);
    await add("admin", "관리팀", "");
    await add("ceo", "대표", "");
    pro = (await exec("INSERT INTO fone_project (writeid, project_name, subteam, common_project) VALUES (?, '__t결재', '__t결C', 'common')", [IDS.staff])).insertId;
    line = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company, quo_execute, pay_status, app_date) VALUES (?, ?, 1000, '승인요청', '2026-12-28 00:00:00')", [pro, CO])).insertId;
    pay = (await exec(
      "INSERT INTO QUOTATION_PAYMENT (pro_num, com_name, pay_money, remark, pay_wirteid, PAY_STATUS, REQ_MANAGER, REQ_MANAGER_ID, REQ_ADMIN, REQ_CEO) VALUES (?, ?, '1,000', '처음', ?, 'Y', 'N', ?, 'N', 'N')",
      [pro, CO, IDS.staff, IDS.leadA])).insertId;
    await setPaymentLines(pay, [line], pool());
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    if (up) await clean();
  });

  /** 이 건에 딸린 모든 것: 저장이 막혔으면 앞뒤가 똑같아야 한다 */
  const state = async () => {
    const of = (sql: string, id: number) => rows<Record<string, unknown>>(sql, [id]);
    return {
      project: await of("SELECT * FROM fone_project WHERE pro_num = ?", pro),
      lines: await of("SELECT * FROM QUOTATION_LINE WHERE pro_num = ? ORDER BY num", pro),
      payments: await of("SELECT * FROM QUOTATION_PAYMENT WHERE pro_num = ? ORDER BY num", pro),
      team: await of("SELECT * FROM app_payment_team WHERE pay_num = ?", pay),
      due: await of("SELECT * FROM app_payment_due WHERE pay_num = ?", pay),
      rejected: await of("SELECT * FROM app_payment_reject WHERE pay_num = ?", pay),
      bound: await of("SELECT * FROM app_payment_line WHERE pay_num = ?", pay),
      approvals: await of("SELECT action, actor_id FROM app_approval_log WHERE pro_num = ? ORDER BY id", pro),
      audits: await of("SELECT action, actor_id, detail FROM app_audit_log WHERE pro_num = ? ORDER BY id", pro),
    };
  };

  /** 자격이 걸린 저장들. run 은 화면을 열 때 읽은 사람(me)과 지문으로 부르고, done 은 저장된 모습 */
  const SAVES: { name: string; by: Who; ready?: () => Promise<unknown>; seen: () => Promise<string>; run: (me: Member, seen: string) => Promise<unknown>; done: () => Promise<unknown>; want: unknown }[] = [
    {
      name: "페이먼트 저장(savePayment)", by: "staff",
      seen: async () => verOf(await getPayment(pay), PAYMENT_VER),
      run: async (me, ver) => {
        const existing = await getPayment(pay);
        return savePayment({
          existing, proNum: pro, lineNums: [line], writer: me, leaderId: null, actor: me, payeeCompany: CO, ver,
          input: { pay_money: "1,000", tax: "", pay_name: "", pay_phone: "", pay_date: "", pay_account: "", remark: "고침" },
        });
      },
      done: async () => (await getPayment(pay))?.remark, want: "고침",
    },
    {
      name: "팀장 승인(applyPaymentAction)", by: "leadA",
      seen: async () => verOf(await getPayment(pay), PAYMENT_BODY),
      run: (me, seen) => applyPaymentAction(pay, "leaderApprove", me, "", seen),
      done: async () => (await getPayment(pay))?.REQ_MANAGER, want: "Y",
    },
    {
      name: "페이먼트 삭제(deletePayment)", by: "staff",
      seen: async () => verOf(await getPayment(pay), PAYMENT_DELETE_VER), run: (me, seen) => deletePayment(pay, me, seen, "0:0"),
      done: async () => await getPayment(pay), want: undefined,
    },
    {
      name: "지급예정일(saveDueChecked)", by: "admin",
      seen: async () => dueSeenOf((await getPayment(pay))!), run: (me, seen) => saveDueChecked(pay, { iso: "2099-12-01", seen, shown: "" }, me),
      done: async () => (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [pay]))?.d, want: "2099-12-01",
    },
    {
      name: "프로젝트 승인(setProjectFlag)", by: "admin",
      ready: () => exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y' WHERE pro_num = ?", [pro]),
      seen: async () => (await projectSeen([(await getProject(pro))!])).get(pro) ?? "",
      run: (me, seen) => setProjectFlag(pro, "admin", me, seen),
      done: async () => (await getProject(pro))?.confirm_admin, want: "Y",
    },
    {
      name: "대표 승인 취소(rejectProject)", by: "ceo",
      ready: () => exec("UPDATE fone_project SET confirm_manager = 'Y', confirm_kuckjang = 'Y', confirm_admin = 'Y', confirm_ceo = 'Y' WHERE pro_num = ?", [pro]),
      seen: async () => "", run: (me) => rejectProject(pro, "ceoCancel", me, "시험"),
      done: async () => (await getProject(pro))?.confirm_ceo, want: "N",
    },
  ];
  /** 관리팀이 직원 현황에서 할 수 있는 바꾸기 */
  const CHANGES: [string, string][] = [
    ["다른 팀으로 옮김", `neo_subteam = '${B}', neo_manager = ''`],
    ["로그인을 막음", "neo_auth = 0"],
  ];

  it("팀장 승인만 난 전사 공통 프로젝트 건: 등록자가 다른 팀으로 옮겨도 결재한 팀의 팀장만 보고 반려한다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await applyPaymentAction(pay, "leaderApprove", await who("leadA"), "", verOf(await getPayment(pay), PAYMENT_BODY))).toBeTruthy();
    await exec("UPDATE fone_member SET neo_subteam = ? WHERE neo_id = ?", [B, IDS.staff]);
    const [a, b] = [await who("leadA"), await who("leadB")];
    const listed = async (me: Member) => (await listPayments({ gyear: "all" }, me, 0, 1000)).list.some((x) => Number(x.num) === pay);
    const p = (await getPayment(pay))!;
    expect([p.see_team, p.leader_now, p.approver_team]).toEqual([A, IDS.leadA, B]); // 등록자의 지금 팀은 B지만 결재한 팀은 A
    expect([canSeePayment(a, p), await listed(a), paymentActions(a, p)]).toEqual([true, true, ["leaderReject"]]);
    expect([canSeePayment(b, p), await listed(b), paymentActions(b, p)]).toEqual([false, false, []]);
    // B팀장이 화면을 거치지 않고 바로 보내도 아무것도 바뀌지 않는다
    const before = await state();
    expect(await applyPaymentAction(pay, "leaderReject", b, "시험", "")).toBeNull();
    expect(await state()).toEqual(before);
    expect(await applyPaymentAction(pay, "leaderReject", a, "시험", "")).toBeTruthy();
    const back = (await getPayment(pay))!;
    expect([back.PAY_STATUS, back.REQ_MANAGER]).toEqual(["R", "N"]);
    // 반려된 뒤 다시 올리면 등록자의 지금 팀(B)이 결재한다: 결재한 팀은 승인이 살아 있는 동안만 쓴다
    expect([back.see_team, back.leader_now]).toEqual([B, IDS.leadB]);
  });

  for (const s of SAVES)
    it(`(대조) ${s.name}: 자격이 그대로면 저장되고 변경 기록이 함께 남는다`, async (ctx) => {
      if (!up) return ctx.skip();
      await s.ready?.();
      await s.run(await who(s.by), await s.seen());
      expect(await s.done()).toBe(s.want);
      expect((await state()).audits.length).toBe(1);
    });

  for (const s of SAVES)
    for (const [how, set] of CHANGES)
      it(`${s.name}: 저장을 누른 뒤 관리팀이 그 직원을 ${how} → 그 저장을 기다렸다가 막고, 아무것도 안 바뀐다`, async (ctx) => {
        if (!up) return ctx.skip();
        await s.ready?.();
        const me = await who(s.by); // 화면을 열 때(로그인 확인 때) 읽은 자격
        const seen = await s.seen();
        const before = await state();
        let go!: () => void, changed!: () => void;
        const gate = new Promise<void>((r) => (go = r)), started = new Promise<void>((r) => (changed = r));
        const change = tx(async (c) => {
          await exec(`UPDATE fone_member SET ${set} WHERE neo_no = ?`, [me.neo_no], c);
          changed();
          await gate;
        });
        await started;
        let settled = false;
        const save = s.run(me, seen).then(() => "저장됨", (e: Error) => e.message).finally(() => (settled = true));
        await new Promise((r) => setTimeout(r, 200));
        const waited = !settled; // 바꾸는 중인 직원 줄을 기다린다(옛 자격으로 먼저 저장하지 않는다)
        go();
        await change;
        expect(await save).toBe(ACTOR_CHANGED);
        expect(waited).toBe(true);
        expect(await state()).toEqual(before);
      });

  it("팀장을 내려놓은 사람은 같은 팀에 남아 있어도 옛 화면의 팀장 승인이 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const me = await who("leadA");
    const seen = verOf(await getPayment(pay), PAYMENT_BODY);
    const before = await state();
    await exec("UPDATE fone_member SET neo_manager = '' WHERE neo_no = ?", [me.neo_no]);
    await expect(applyPaymentAction(pay, "leaderApprove", me, "", seen)).rejects.toThrow(ACTOR_CHANGED);
    expect(await state()).toEqual(before);
  });

  /** 변경 기록을 적는 순간 교착(1213)이 times 번 난다: InnoDB 처럼 그 트랜잭션을 통째로 되돌린 뒤 오류를 낸다 */
  function deadlockOnAudit(times: number) {
    const hit = { n: 0 };
    const p = pool();
    const real = p.getConnection.bind(p);
    vi.spyOn(p, "getConnection").mockImplementation(async () => {
      const c = await real();
      const query = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = async (...a) => {
        const sql = typeof a[0] === "string" ? a[0] : (a[0] as { sql: string }).sql;
        if (hit.n < times && /INSERT INTO app_audit_log/.test(sql)) {
          hit.n++;
          await query("ROLLBACK");
          throw Object.assign(new Error("Deadlock found when trying to get lock"), { code: "ER_LOCK_DEADLOCK", errno: 1213 });
        }
        return query(...a);
      };
      return c as PoolConnection;
    });
    return hit;
  }
  for (const s of SAVES) {
    it(`${s.name}: 변경 기록에서 교착이 나면 처음부터 다시 해 저장과 기록이 함께 남는다`, async (ctx) => {
      if (!up) return ctx.skip();
      await s.ready?.();
      const me = await who(s.by), seen = await s.seen();
      const hit = deadlockOnAudit(1);
      await s.run(me, seen);
      vi.restoreAllMocks();
      expect(hit.n).toBe(1);
      expect(await s.done()).toBe(s.want);
      const { audits, approvals } = await state();
      expect(audits.length).toBe(1);
      expect(approvals.length).toBeLessThanOrEqual(1); // 되돌린 첫 번째 것이 남지 않는다
    });
    it(`${s.name}: 두 번 모두 교착이면 오류로 알리고 본 저장도 되돌아간다`, async (ctx) => {
      if (!up) return ctx.skip();
      await s.ready?.();
      const me = await who(s.by), seen = await s.seen();
      const before = await state();
      const hit = deadlockOnAudit(2);
      const got = await s.run(me, seen).then(() => "저장됨", (e: { errno?: number }) => e.errno);
      vi.restoreAllMocks();
      expect(hit.n).toBe(2);
      expect(got).toBe(1213); // 예전엔 기록 오류를 삼켜, 되돌아간 저장을 「저장했습니다」로 알렸다
      expect(await state()).toEqual(before);
    });
  }
});

/**
 * 리저브 장부(계산서 1장 + 봉투 + 쓴 기록). 규칙은 lib/reserveRules.ts, 읽기·쓰기는 lib/repo/reserve.ts.
 * 앞쪽은 DB 없이 규칙만, 뒤쪽은 로컬 DB(옛 덤프를 올린 MySQL)에서 실제로 적어 본다. 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { makeClient, dropClient } from "./clientFixture";

import { exec, one, pool } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { getSettings, readSettingsNow, saveSettings } from "@/lib/settings";
import { NATIVE_ID_START } from "@/lib/paymentTables";
import { childCounts } from "@/lib/repo/projects";
import { projectChildBlockSql } from "@/lib/rules";
import {
  checkAmountEdit, checkSplit, checkUse, closeBlock, clientKeptOnCutover, plannedOf, RESERVE_CLOSED, reserveLeft, reserveStatus, CLIENT_NATIVE_WAIT,
} from "@/lib/reserveRules";
import {
  addReserve, addUse, clientSums, deleteBill, deleteReserve, deleteUse, getReserve, insertBill, ledgerTotals, listReserves, projectSums,
  reserveBillsOfClient, setUseState, updateReserve,
} from "@/lib/repo/reserve";

describe("리저브 규칙 (DB 없음)", () => {
  const uses = [
    { kind: "사용", amount: 3_000_000, state: "확정" },
    { kind: "사용", amount: 1_000_000, state: "예정" },
    { kind: "조정", amount: -500_000, state: "확정" },
  ];
  it("남은 돈 = 봉투 금액 − 쓴 기록 합(조정 마이너스는 남은 돈을 늘린다), 사용 예정은 예정인 사용만", () => {
    expect(reserveLeft(10_000_000, uses)).toBe(6_500_000);
    expect(reserveLeft("10000000", [])).toBe(10_000_000);
    expect(plannedOf(uses)).toBe(1_000_000);
  });
  it("상태: 쓴 기록이 없으면 지정 대기, 남은 몫이 있으면 남은 몫 지정 대기, 0원이면 다 씀", () => {
    expect(reserveStatus(1000, [])).toBe("지정 대기");
    expect(reserveStatus(1000, [{ kind: "사용", amount: 400, state: "예정" }])).toBe("남은 몫 지정 대기");
    expect(reserveStatus(1000, [{ kind: "사용", amount: 1000, state: "확정" }])).toBe("다 씀");
  });
  it("계산서 나눔: 봉투 합이 계산서 금액을 넘으면 막는다(같으면 통과, 미정 몫만 나눠 작아도 통과)", () => {
    expect(checkSplit(1000, [600, 400])).toBe("");
    expect(checkSplit(1000, [600])).toBe("");
    expect(checkSplit(1000, [600, 401])).toContain("계산서 금액");
  });
  it("쓴 기록 검사: 사용은 행사 필수, 다른 종류는 행사 금지, 0원 금지, 조정만 마이너스, 남은 돈 넘기 금지", () => {
    expect(checkUse({ kind: "사용", amount: 100, proNum: 5 }, 100)).toBe("");
    expect(checkUse({ kind: "사용", amount: 100, proNum: null }, 100)).toContain("행사");
    expect(checkUse({ kind: "돌려줌", amount: 100, proNum: 5 }, 100)).toContain("「사용」에만");
    expect(checkUse({ kind: "돌려줌", amount: 0, proNum: null }, 100)).toContain("금액");
    expect(checkUse({ kind: "돌려줌", amount: -5, proNum: null }, 100)).toContain("조정");
    expect(checkUse({ kind: "조정", amount: -5, proNum: null }, 0)).toBe("");
    expect(checkUse({ kind: "사용", amount: 101, proNum: 5 }, 100)).toContain("남은 돈");
    expect(checkUse({ kind: "조정", amount: 101, proNum: null }, 100)).toContain("남은 돈");
    expect(checkUse({ kind: "나눔", amount: 1, proNum: null }, 100)).toContain("종류");
  });
  it("봉투 금액 고치기: 이미 나간 돈보다 작게 못 줄인다", () => {
    expect(checkAmountEdit(4_000_000, uses)).toBe("");
    expect(checkAmountEdit(3_400_000, uses)).toContain("이미 나간 돈");
    expect(checkAmountEdit(0, [])).toContain("0보다");
  });
  it("메뉴 닫기: 남은 돈도 사용 예정도 없을 때만 닫힌다", () => {
    expect(closeBlock({ left: 0, leftCount: 0, planned: 0, plannedCount: 0 })).toBe("");
    expect(closeBlock({ left: 500, leftCount: 1, planned: 0, plannedCount: 0 })).toContain("남은 돈");
    expect(closeBlock({ left: 0, leftCount: 0, planned: 300, plannedCount: 2 })).toContain("사용 예정 2건");
  });
  it("전환 전 고를 수 있는 클라이언트: 예전 인트라넷 번호만", () => {
    expect(clientKeptOnCutover(41)).toBe(true);
    expect(clientKeptOnCutover(NATIVE_ID_START)).toBe(false);
    expect(clientKeptOnCutover(0)).toBe(false);
  });
});

const ME = { neo_id: "__t_reserve", neo_name: "시험관리" };
const CODE = "__t_reserve_c";
const NATIVE_CLIENT = NATIVE_ID_START + 987_654;
const noop = async () => undefined;
let up = false;
let clientNum = 0;
let proA = 0;
let proB = 0;
let wasOn = false;
const bills: number[] = [];

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  wasOn = (await readSettingsNow()).reserveOn;
  await makeClient(CODE, "__시험리저브클라이언트");
  clientNum = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [CODE]))?.num);
  await exec("DELETE FROM fone_client WHERE num = ?", [NATIVE_CLIENT]);
  await exec("INSERT INTO fone_client (num, partner_name, partner_id) VALUES (?, '__시험새클라이언트', '__t_reserve_n')", [NATIVE_CLIENT]);
  // 사용할 행사: 예전 인트라넷에서 넘어온(번호가 작은) 프로젝트 둘. 읽기만 하고 고치지 않는다
  const ps = await pool().query(`SELECT pro_num FROM fone_project WHERE pro_num < ${NATIVE_ID_START} ORDER BY pro_num LIMIT 2`);
  const got = ps[0] as { pro_num: number }[];
  proA = Number(got[0].pro_num);
  proB = Number(got[1].pro_num);
});
afterAll(async () => {
  if (up) {
    for (const b of bills) {
      await exec("DELETE u FROM app_reserve_use u JOIN app_reserve r ON r.id = u.reserve_id WHERE r.bill_id = ?", [b]);
      await exec("DELETE FROM app_reserve WHERE bill_id = ?", [b]);
      await exec("DELETE FROM app_reserve_bill WHERE id = ?", [b]);
    }
    await saveSettings({ reserveOn: wasOn }, ME, undefined, null);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ME.neo_id]);
    await dropClient(CODE);
    await exec("DELETE FROM fone_client WHERE num = ?", [NATIVE_CLIENT]);
  }
  await pool().end();
});

const setOn = (on: boolean) => saveSettings({ reserveOn: on }, ME, undefined, null);

describe("리저브 장부 (로컬 DB)", () => {
  it("메뉴가 닫혀 있으면 아무것도 적지 않는다(처음 배포 값은 닫힘)", async (ctx) => {
    if (!up) return ctx.skip();
    await setOn(false);
    expect((await getSettings()).reserveOn).toBe(false);
    await expect(insertBill(ME, { client_num: clientNum, issue_date: "2026-12-01", total: 1000, memo: "" }, [], noop)).rejects.toThrow(RESERVE_CLOSED);
  });

  it("계산서 1장 + 봉투 둘, 사용·확정·돌려줌을 적으면 SQL과 JS가 같은 남은 돈을 센다", async (ctx) => {
    if (!up) return ctx.skip();
    await setOn(true);
    const id = await insertBill(ME, { client_num: clientNum, issue_date: "2026-12-01", total: 10_000_000, memo: "섞인 계산서 미정 몫" }, [
      { po_no: "PO-1", amount: 6_000_000, from_pro_num: proA, memo: "" },
      { po_no: "PO-2", amount: 3_000_000, from_pro_num: null, memo: "" },
    ], noop);
    bills.push(id);
    const [r1, r2] = await listReserves({ bill: id });
    expect([r1.po_no, r2.po_no].sort()).toEqual(["PO-1", "PO-2"]);
    const big = r1.po_no === "PO-1" ? r1 : r2;
    const small = big === r1 ? r2 : r1;

    // 봉투를 더해 계산서 금액을 넘기면 막는다
    await expect(addReserve(ME, id, { po_no: "PO-3", amount: 1_000_001, from_pro_num: null, memo: "" }, noop)).rejects.toThrow("계산서 금액");

    const u1 = await addUse(ME, big.id, { kind: "사용", amount: 2_500_000, pro_num: proB, state: "예정", basis: "견적 근거" }, noop);
    await addUse(ME, small.id, { kind: "돌려줌", amount: 1_000_000, pro_num: null, state: "예정", basis: "환불" }, noop);
    // 남은 돈을 넘는 사용은 막는다
    await expect(addUse(ME, big.id, { kind: "사용", amount: 3_500_001, pro_num: proB, state: "예정", basis: "" }, noop)).rejects.toThrow("남은 돈");

    const b2 = (await getReserve(big.id))!;
    expect(b2.left).toBe(reserveLeft(6_000_000, [{ kind: "사용", amount: 2_500_000, state: "예정" }]));
    expect(b2.left).toBe(3_500_000);
    expect(b2.planned).toBe(2_500_000);
    const s2 = (await getReserve(small.id))!;
    expect(s2.left).toBe(2_000_000); // 돌려줌은 늘 확정
    expect(s2.planned).toBe(0);

    const mine = (await clientSums()).find((c) => c.client_num === clientNum)!;
    expect(mine).toMatchObject({ n: 2, amount: 9_000_000, used: 3_500_000, planned: 2_500_000, left: 5_500_000 });
    const fromA = (await projectSums()).find((p) => p.pro_num === proA)!;
    expect(fromA.from_amount).toBeGreaterThanOrEqual(6_000_000);

    expect(await setUseState(u1, "확정", noop)).toBe(true);
    expect(await setUseState(u1, "확정", noop)).toBe(false);
    expect((await getReserve(big.id))!.planned).toBe(0);
  });

  it("남은 돈이나 사용 예정이 있으면 메뉴를 닫을 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = await ledgerTotals();
    expect(t.left).toBeGreaterThan(0);
    expect(closeBlock(t)).toContain("닫을 수 없습니다");
  });

  it("쓴 기록이 있는 봉투·계산서는 못 지우고, 봉투 금액은 나간 돈보다 작게 못 줄인다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = bills[0];
    const big = (await listReserves({ bill: id })).find((r) => r.po_no === "PO-1")!;
    await expect(deleteReserve(big.id, noop)).rejects.toThrow("쓴 기록");
    await expect(deleteBill(id, noop)).rejects.toThrow("쓴 기록");
    await expect(updateReserve(big.id, { po_no: "PO-1", amount: 2_000_000, from_pro_num: proA, memo: "" }, noop)).rejects.toThrow("이미 나간 돈");
    // 프로젝트·클라이언트 지우기 막기에 쓰는 수
    expect((await childCounts(proA)).reserve).toBeGreaterThanOrEqual(1);
    expect((await childCounts(proB)).reserve).toBeGreaterThanOrEqual(1);
    // 15분 가져오기·전환 정리가 쓰는 SQL 판도 같은 답(리저브가 가리키는 프로젝트는 지우지 않음)
    const sql = projectChildBlockSql("p", { reserve: "app_reserve", reserveUse: "app_reserve_use" });
    const got = await pool().query(`SELECT p.pro_num, ${sql} blocked FROM fone_project p WHERE p.pro_num IN (?, ?)`, [proA, proB]);
    expect((got[0] as { blocked: number }[]).map((r) => Number(r.blocked))).toEqual([1, 1]);
    expect(await reserveBillsOfClient(clientNum, pool())).toBe(1);
  });

  it("쓴 기록을 모두 지우면 봉투·계산서를 지울 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = bills[0];
    for (const r of await listReserves({ bill: id })) {
      const list = await pool().query("SELECT id FROM app_reserve_use WHERE reserve_id = ?", [r.id]);
      for (const u of list[0] as { id: number }[]) expect(await deleteUse(u.id, noop)).not.toBeNull();
    }
    expect(await deleteBill(id, noop)).toBe(true);
    expect(await listReserves({ bill: id })).toEqual([]);
  });

  it("전환 전에는 새 인트라넷에서만 만든 클라이언트를 고를 수 없다(전환 때 없어짐)", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(insertBill(ME, { client_num: NATIVE_CLIENT, issue_date: "2026-12-01", total: 1000, memo: "" }, [], noop)).rejects.toThrow(CLIENT_NATIVE_WAIT);
  });

  it("장부를 다 비우면 메뉴를 닫을 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await clientSums()).find((c) => c.client_num === clientNum)).toBeUndefined();
    expect(closeBlock(await ledgerTotals())).toBe("");
  });
});

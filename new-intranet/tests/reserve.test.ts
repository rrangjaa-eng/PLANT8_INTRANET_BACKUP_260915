/**
 * 리저브 장부(계산서 1장 + PO별 리저브 + 사용 내역). 규칙은 lib/reserveRules.ts, 읽기·쓰기는 lib/repo/reserve.ts.
 * 앞쪽은 DB 없이 규칙만, 뒤쪽은 로컬 DB(옛 덤프를 올린 MySQL)에서 실제로 적어 본다. 닿지 않으면 건너뛴다. 만든 자료는 끝에 지운다.
 */
import fs from "node:fs";
import path from "node:path";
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
  BILL_CHANGED, removalEffect, TARGET_CHANGED, checkAmountEdit, checkSplit, checkUseRemoval, LAST_RESERVE, RESERVE_PROJECT_REFS, checkUse, closeBlock, clientKeptOnCutover, plannedOf, RESERVE_CLOSED, reserveLeft, reserveStatus,
} from "@/lib/reserveRules";
import {
  addReserve, addUse, billDeleteVer, billTargetVer, billVer, listUses, reserveTargetVer, verOfUse, clientSums, deleteBill, deleteReserve, deleteUse, getBill, getReserve, insertBill, ledgerTotals, listReserves, projectSums,
  reserveBillsOfClient, reserveVer, setUseState, updateBill, updateReserve,
} from "@/lib/repo/reserve";
import { STALE_DELETE, STALE_SAVE } from "@/lib/ver";

describe("리저브 규칙 (DB 없음)", () => {
  const uses = [
    { kind: "사용", amount: 3_000_000, state: "확정" },
    { kind: "사용", amount: 1_000_000, state: "예정" },
    { kind: "조정", amount: -500_000, state: "확정" },
  ];
  it("잔액 = 배정액 − 사용 내역 합(조정 마이너스는 잔액을 늘린다), 사용 예정은 예정인 사용만", () => {
    expect(reserveLeft(10_000_000, uses)).toBe(6_500_000);
    expect(reserveLeft("10000000", [])).toBe(10_000_000);
    expect(plannedOf(uses)).toBe(1_000_000);
  });
  it("상태: 사용 내역이 없으면 지정 대기, 잔액이 있으면 잔액 지정 대기, 0원이면 다 씀", () => {
    expect(reserveStatus(1000, [])).toBe("지정 대기");
    expect(reserveStatus(1000, [{ kind: "사용", amount: 400, state: "예정" }])).toBe("잔액 지정 대기");
    expect(reserveStatus(1000, [{ kind: "사용", amount: 1000, state: "확정" }])).toBe("소진");
  });
  it("계산서 나눔: PO별 리저브 합이 계산서 금액을 넘으면 막는다(같으면 통과, 미정 몫만 나눠 작아도 통과)", () => {
    expect(checkSplit(1000, [600, 400])).toBe("");
    expect(checkSplit(1000, [600])).toBe("");
    expect(checkSplit(1000, [600, 401])).toContain("계산서 금액");
  });
  it("사용 내역 검사: 사용은 프로젝트 필수, 다른 종류는 프로젝트 금지, 0원 금지, 조정만 마이너스, 잔액 넘기 금지", () => {
    expect(checkUse({ kind: "사용", amount: 100, proNum: 5 }, 100)).toBe("");
    expect(checkUse({ kind: "사용", amount: 100, proNum: null }, 100)).toContain("프로젝트");
    expect(checkUse({ kind: "환불", amount: 100, proNum: 5 }, 100)).toContain("「사용」에만");
    expect(checkUse({ kind: "환불", amount: 0, proNum: null }, 100)).toContain("금액");
    expect(checkUse({ kind: "환불", amount: -5, proNum: null }, 100)).toContain("조정");
    expect(checkUse({ kind: "조정", amount: -5, proNum: null }, 0)).toBe("");
    expect(checkUse({ kind: "사용", amount: 101, proNum: 5 }, 100)).toContain("잔액");
    expect(checkUse({ kind: "조정", amount: 101, proNum: null }, 100)).toContain("잔액");
    expect(checkUse({ kind: "나눔", amount: 1, proNum: null }, 100)).toContain("종류");
  });
  it("배정액 고치기: 이미 사용액보다 작게 못 줄인다", () => {
    expect(checkAmountEdit(4_000_000, uses)).toBe("");
    expect(checkAmountEdit(3_400_000, uses)).toContain("이미 사용액");
    expect(checkAmountEdit(0, [])).toContain("0보다");
  });
  it("사용 내역 지우기: 늘려 준 조정(마이너스)을 지워 잔액이 0 밑이 되면 막는다", () => {
    // PO별 리저브 1,000,000 · 조정 −500,000 · 사용 1,400,000 에서 조정을 지우면 잔액 −400,000
    expect(checkUseRemoval(1_000_000, [{ kind: "사용", amount: 1_400_000, state: "확정" }])).toContain("-400,000원");
    expect(checkUseRemoval(1_000_000, [{ kind: "사용", amount: 900_000, state: "확정" }])).toBe("");
  });
  it("메뉴 닫기: 잔액도 사용 예정도 없을 때만 닫힌다", () => {
    expect(closeBlock({ left: 0, leftCount: 0, planned: 0, plannedCount: 0 })).toBe("");
    expect(closeBlock({ left: 500, leftCount: 1, planned: 0, plannedCount: 0 })).toContain("잔액");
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
const noop = async () => undefined;
let up = false;
let clientNum = 0;
let proA = 0;
let proB = 0;
let wasOn = false;
/** 시험 전에 장부에 이미 있던 합계(같은 DB를 화면 확인에도 쓰므로 0이라고 가정하지 않는다) */
let before: Awaited<ReturnType<typeof ledgerTotals>> | null = null;
const bills: number[] = [];

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  wasOn = (await readSettingsNow()).reserveOn;
  before = await ledgerTotals();
  await makeClient(CODE, "__시험리저브클라이언트");
  clientNum = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [CODE]))?.num);
  // 사용할 프로젝트: 예전 인트라넷에서 넘어온(번호가 작은) 프로젝트 둘. 읽기만 하고 고치지 않는다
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
  }
  await pool().end();
});

/** 계산서 화면이 삭제 단추와 함께 보내는 지문 */
const billSeen = async (id: number) => billDeleteVer((await getBill(id))!, await listReserves({ bill: id }));
const setOn = (on: boolean) => saveSettings({ reserveOn: on }, ME, undefined, null);

describe("리저브 장부 (로컬 DB)", () => {
  it("메뉴가 닫혀 있으면 아무것도 적지 않는다(처음 배포 값은 닫힘)", async (ctx) => {
    if (!up) return ctx.skip();
    await setOn(false);
    expect((await getSettings()).reserveOn).toBe(false);
    await expect(insertBill(ME, { client_num: clientNum, issue_date: "2026-12-01", total: 1000, memo: "", moved_from: null }, [], noop)).rejects.toThrow(RESERVE_CLOSED);
  });

  it("계산서 1장 + PO별 리저브 둘, 사용·확정·환불을 적으면 SQL과 JS가 같은 잔액을 센다", async (ctx) => {
    if (!up) return ctx.skip();
    await setOn(true);
    const id = await insertBill(ME, { client_num: clientNum, issue_date: "2026-12-01", total: 10_000_000, memo: "섞인 계산서 미정 몫", moved_from: null }, [
      { po_no: "PO-1", amount: 6_000_000, from_pro_num: proA, memo: "" },
      { po_no: "PO-2", amount: 3_000_000, from_pro_num: null, memo: "" },
    ], noop);
    bills.push(id);
    const [r1, r2] = await listReserves({ bill: id });
    expect([r1.po_no, r2.po_no].sort()).toEqual(["PO-1", "PO-2"]);
    const big = r1.po_no === "PO-1" ? r1 : r2;
    const small = big === r1 ? r2 : r1;

    // PO별 리저브를 더해 계산서 금액을 넘기면 막는다
    await expect(addReserve(ME, id, billTargetVer((await getBill(id))!), { po_no: "PO-3", amount: 1_000_001, from_pro_num: null, memo: "" }, noop)).rejects.toThrow("계산서 금액");

    const u1 = await addUse(ME, big.id, reserveTargetVer(big), { kind: "사용", amount: 2_500_000, pro_num: proB, state: "예정", basis: "견적 근거" }, noop);
    await addUse(ME, small.id, reserveTargetVer(small), { kind: "환불", amount: 1_000_000, pro_num: null, state: "예정", basis: "환불" }, noop);
    // 잔액을 넘는 사용은 막는다
    await expect(addUse(ME, big.id, reserveTargetVer(big), { kind: "사용", amount: 3_500_001, pro_num: proB, state: "예정", basis: "" }, noop)).rejects.toThrow("잔액");

    const b2 = (await getReserve(big.id))!;
    expect(b2.left).toBe(reserveLeft(6_000_000, [{ kind: "사용", amount: 2_500_000, state: "예정" }]));
    expect(b2.left).toBe(3_500_000);
    expect(b2.planned).toBe(2_500_000);
    const s2 = (await getReserve(small.id))!;
    expect(s2.left).toBe(2_000_000); // 환불은 늘 확정
    expect(s2.planned).toBe(0);

    const mine = (await clientSums()).find((c) => c.client_num === clientNum)!;
    expect(mine).toMatchObject({ n: 2, amount: 9_000_000, used: 3_500_000, planned: 2_500_000, left: 5_500_000 });
    const fromA = (await projectSums()).find((p) => p.pro_num === proA)!;
    expect(fromA.from_amount).toBeGreaterThanOrEqual(6_000_000);

    expect(await setUseState(u1, "확정", noop)).toBe(true);
    expect(await setUseState(u1, "확정", noop)).toBe(false);
    expect((await getReserve(big.id))!.planned).toBe(0);
  });

  it("이관 원본의 번호가 발생 프로젝트보다 커도 번호가 작은 프로젝트부터 잠근다(15분 가져오기와 서로 기다리지 않게)", async (ctx) => {
    if (!up) return ctx.skip();
    const [lo, hi] = [proA, proB].sort((x, y) => x - y);
    const me = await pool().getConnection();
    try {
      await me.beginTransaction();
      await me.query("SELECT 1 FROM fone_project WHERE pro_num = ? FOR UPDATE", [lo]);
      const saving = insertBill(ME, { client_num: clientNum, issue_date: "2026-12-02", total: 1000, memo: "", moved_from: hi }, [{ po_no: "PO-L", amount: 1000, from_pro_num: lo, memo: "" }], noop);
      saving.catch((e) => e); // 아래에서 결과를 단언한다. 기다리는 사이 「처리 안 된 거절」로 멈추지 않게만 한다
      await new Promise((r) => setTimeout(r, 800));
      // 작은 번호를 기다리는 동안 큰 번호는 아직 잡지 않았다. 잡고 있으면 NOWAIT 가 바로 실패한다
      await expect(me.query("SELECT 1 FROM fone_project WHERE pro_num = ? FOR UPDATE NOWAIT", [hi])).resolves.toBeTruthy();
      await me.commit();
      const id = await saving;
      bills.push(id);
      await deleteBill(id, await billSeen(id), noop);
    } finally {
      await me.rollback();
      me.release();
    }
  });

  it("PO별 리저브 추가·계산서 수정·PO별 리저브 수정·사용 등록도 프로젝트부터 잠근다: 프로젝트를 기다리는 동안 장부 행을 잡고 있지 않다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertBill(ME, { client_num: clientNum, issue_date: "2026-12-03", total: 1000, memo: "", moved_from: null }, [{ po_no: "PO-O", amount: 500, from_pro_num: null, memo: "" }], noop);
    bills.push(id);
    const [r] = await listReserves({ bill: id });
    const b = (await getBill(id))!;
    const writes: [string, () => Promise<unknown>][] = [
      ["addReserve", () => addReserve(ME, id, billTargetVer(b), { po_no: "PO-O2", amount: 100, from_pro_num: proA, memo: "" }, noop)],
      ["updateBill", () => updateBill(id, billVer(b), { client_num: b.client_num, issue_date: b.issue_date, total: b.total, memo: b.memo, moved_from: proA }, noop)],
      ["updateReserve", () => updateReserve(r.id, reserveVer(r), { po_no: r.po_no, amount: r.amount, from_pro_num: proA, memo: "" }, noop)],
      ["addUse", () => addUse(ME, r.id, reserveTargetVer(r), { kind: "사용", amount: 100, pro_num: proA, state: "예정", basis: "" }, noop)],
    ];
    const me = await pool().getConnection();
    try {
      for (const [name, run] of writes) {
        await me.beginTransaction();
        await me.query("SELECT 1 FROM fone_project WHERE pro_num = ? FOR UPDATE", [proA]);
        let done = false;
        const saving = run().finally(() => (done = true));
        saving.catch((e) => e); // 아래에서 결과를 단언한다. 기다리는 사이 「처리 안 된 거절」로 멈추지 않게만 한다
        await new Promise((x) => setTimeout(x, 600));
        expect(done, `${name}: 프로젝트를 기다린다`).toBe(false);
        // 프로젝트 지우기(childCounts)가 하듯 프로젝트를 쥔 채 장부를 본다. 저장이 장부 행을 쥐고 있으면 NOWAIT 가 바로 실패한다
        for (const [t, n] of [["app_reserve_bill", id], ["app_reserve", r.id]] as const)
          await expect(me.query(`SELECT 1 FROM ${t} WHERE id = ? FOR UPDATE NOWAIT`, [n]), `${name} ${t}`).resolves.toBeTruthy();
        await me.commit();
        await saving;
      }
    } finally {
      await me.rollback();
      me.release();
    }
    const now = await listReserves({ bill: id });
    expect((await getBill(id))!.moved.pro_num).toBe(proA);
    expect(now.find((x) => x.id === r.id)).toMatchObject({ from_pro_num: proA, planned: 100 });
    expect(now).toHaveLength(2);
    await exec("DELETE FROM app_reserve_use WHERE reserve_id = ?", [r.id]);
    expect(await deleteBill(id, await billSeen(id), noop)).toBe(true);
  });

  it("잔액이나 사용 예정이 있으면 메뉴를 닫을 수 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = await ledgerTotals();
    expect(t.left).toBeGreaterThan(0);
    expect(closeBlock(t)).toContain("닫을 수 없습니다");
  });

  it("사용 내역이 있는 PO별 리저브·계산서는 못 지우고, 배정액은 사용액보다 작게 못 줄인다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = bills[0];
    const big = (await listReserves({ bill: id })).find((r) => r.po_no === "PO-1")!;
    await expect(deleteReserve(big.id, reserveVer(big), noop)).rejects.toThrow("사용 내역");
    await expect(deleteBill(id, await billSeen(id), noop)).rejects.toThrow("사용 내역");
    await expect(updateReserve(big.id, reserveVer(big), { po_no: "PO-1", amount: 2_000_000, from_pro_num: proA, memo: "" }, noop)).rejects.toThrow("이미 사용액");
    // 화면을 연 뒤 누가 고쳤으면(지문이 다르면) 저장하지 않는다
    await expect(updateReserve(big.id, "0000000000000000", { po_no: "PO-1", amount: big.amount, from_pro_num: proA, memo: "x" }, noop)).rejects.toThrow(STALE_SAVE);
    const bill = (await getBill(id))!;
    await expect(updateBill(id, "0000000000000000", { client_num: bill.client_num, issue_date: bill.issue_date, total: bill.total, memo: "x", moved_from: null }, noop)).rejects.toThrow(STALE_SAVE);
    await updateBill(id, billVer(bill), { client_num: bill.client_num, issue_date: bill.issue_date, total: bill.total, memo: bill.memo, moved_from: bill.moved.pro_num }, noop);
    // 프로젝트·클라이언트 지우기 막기에 쓰는 수
    expect((await childCounts(proA)).reserve).toBeGreaterThanOrEqual(1);
    expect((await childCounts(proB)).reserve).toBeGreaterThanOrEqual(1);
    // 15분 가져오기·전환 정리가 쓰는 SQL 판도 같은 답(리저브가 가리키는 프로젝트는 지우지 않음)
    const sql = projectChildBlockSql("p", { reserves: RESERVE_PROJECT_REFS });
    const got = await pool().query(`SELECT p.pro_num, ${sql} blocked FROM fone_project p WHERE p.pro_num IN (?, ?)`, [proA, proB]);
    expect((got[0] as { blocked: number }[]).map((r) => Number(r.blocked))).toEqual([1, 1]);
    expect(await reserveBillsOfClient(clientNum, pool())).toBe(1);
  });

  it("사용 내역을 모두 지우면 PO별 리저브·계산서를 지울 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = bills[0];
    for (const r of await listReserves({ bill: id })) {
      for (const u of await listUses({ reserve: r.id })) expect(await deleteUse(u.id, verOfUse(u), noop)).not.toBeNull();
    }
    // 계산서의 마지막 PO별 리저브는 따로 지우지 않는다(계산서째 지운다)
    const left = await listReserves({ bill: id });
    for (const r of left.slice(1)) expect(await deleteReserve(r.id, reserveVer(r), noop)).not.toBeNull();
    await expect(deleteReserve(left[0].id, reserveVer(left[0]), noop)).rejects.toThrow(LAST_RESERVE);
    expect(await deleteBill(id, await billSeen(id), noop)).toBe(true);
    expect(await listReserves({ bill: id })).toEqual([]);
  });

  it("화면을 연 뒤 남이 바꾼 것: 삭제는 멈추고, 번호·클라이언트가 바뀐 대상에는 등록하지 않는다. 남이 사용을 먼저 등록한 것은 막지 않는다 (5차 검토 31·43)", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertBill(ME, { client_num: clientNum, issue_date: "2026-12-02", total: 1_000_000, memo: "", moved_from: null }, [{ po_no: "PO-가", amount: 500_000, from_pro_num: null, memo: "" }], noop);
    bills.push(id);
    const seenBill = await billSeen(id), seenTarget = billTargetVer((await getBill(id))!);
    const r = (await listReserves({ bill: id }))[0];
    const two = await addReserve(ME, id, seenTarget, { po_no: "PO-나", amount: 100_000, from_pro_num: null, memo: "" }, noop);
    // 계산서 지우기: 그사이 더한 PO까지 함께 지우지 않는다
    await expect(deleteBill(id, seenBill, noop)).rejects.toThrow(STALE_DELETE);
    expect(await listReserves({ bill: id })).toHaveLength(2);
    // PO별 리저브 지우기: 그사이 금액을 고쳤으면 멈춘다
    const b = (await getReserve(two))!;
    await updateReserve(two, reserveVer(b), { po_no: "PO-나", amount: 200_000, from_pro_num: null, memo: "" }, noop);
    await expect(deleteReserve(two, reserveVer(b), noop)).rejects.toThrow(STALE_DELETE);
    // 사용 등록: 남이 먼저 사용을 등록해 잔액만 바뀐 것은 막지 않는다
    const minus = await addUse(ME, r.id, reserveTargetVer(r), { kind: "조정", amount: -1000, pro_num: null, state: "확정", basis: "" }, noop);
    const plan = await addUse(ME, r.id, reserveTargetVer(r), { kind: "사용", amount: 1000, pro_num: proA, state: "예정", basis: "" }, noop);
    const u = (await listUses({ reserve: r.id })).find((x) => x.id === plan)!;
    await setUseState(plan, "확정", noop);
    await expect(deleteUse(plan, verOfUse(u), noop)).rejects.toThrow(STALE_DELETE);
    // PO 번호가 바뀌었으면 옛 화면의 사용 등록을 받지 않는다
    await updateReserve(r.id, reserveVer(r), { po_no: "PO-다른것", amount: 500_000, from_pro_num: null, memo: "" }, noop);
    await expect(addUse(ME, r.id, reserveTargetVer(r), { kind: "환불", amount: 1, pro_num: null, state: "확정", basis: "" }, noop)).rejects.toThrow(TARGET_CHANGED);
    // 계산서 발행일이 바뀌었으면 옛 화면의 PO 추가를 받지 않는다
    const bill = (await getBill(id))!;
    await updateBill(id, billVer(bill), { client_num: clientNum, issue_date: "2026-12-03", total: 1_000_000, memo: "", moved_from: null }, noop);
    await expect(addReserve(ME, id, seenTarget, { po_no: "PO-라", amount: 1, from_pro_num: null, memo: "" }, noop)).rejects.toThrow(BILL_CHANGED);
    for (const x of await listUses({ reserve: r.id })) await deleteUse(x.id, verOfUse(x), noop);
    expect(minus).toBeGreaterThan(0);
    expect(await deleteBill(id, await billSeen(id), noop)).toBe(true);
  });

  it("사용 내역을 지울 때의 글: 늘려 준 조정(마이너스)을 지우면 줄어든다고 하고, 확인 글과 결과 글이 같은 함수를 쓴다 (5차 검토 81)", () => {
    expect(removalEffect(1000)).toEqual({ will: "늘어납니다", done: "늘었습니다" });
    expect(removalEffect(-1000)).toEqual({ will: "줄어듭니다", done: "줄었습니다" });
    const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../src/app/(app)/reserve", p), "utf8");
    expect(src("[id]/page.tsx")).toMatch(/removalEffect\(u\.amount\)\.will/);
    expect(src("actions.ts")).toMatch(/removalEffect\(gone\.amount\)\.done/);
    // 지워진 자료의 주소는 까닭과 함께 목록으로
    expect(src("[id]/page.tsx")).toMatch(/if \(!r\) redirect\(withMsg\("\/reserve\?tab=each", RESERVE_GONE/);
    expect(src("bill/[id]/page.tsx")).toMatch(/if \(!b\) redirect\(withMsg\("\/reserve\?tab=each", BILL_GONE/);
  });

  it("시험 기록을 다 지우면 장부 합계가 시험 전으로 돌아오고, 비어 있으면 메뉴를 닫을 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await clientSums()).find((c) => c.client_num === clientNum)).toBeUndefined();
    const now = await ledgerTotals();
    expect(now).toEqual(before);
    if (now.left === 0 && now.plannedCount === 0) expect(closeBlock(now)).toBe("");
  });
});

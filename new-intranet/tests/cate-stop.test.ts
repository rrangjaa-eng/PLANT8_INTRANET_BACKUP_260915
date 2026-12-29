/**
 * 비용 분류 「사용 중지」: 중지해도 이미 적은 줄은 그대로, 새로 고르는 칸에서만 빠지고, 다시 사용으로 되돌릴 수 있다.
 * 로컬 DB(옛 덤프를 올린 MySQL)에 닿지 않으면 DB 시험은 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { verOf } from "@/lib/ver";

import { exec, one, pool } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { cateOffOrphanSql } from "../scripts/syncMerge";
import { CATE1_ETC, CATE2_ETC, CATE2_NONE } from "@/lib/cateRules";
import {
  CATE1_VER, CATE2_VER, cateChoiceProblem, deleteCate1, deleteCate2, findCate2ByName, getCate1, getCate2, insertCate1, insertCate2, listCate1, listCate2, pickable,
  setCateOff, cateChoiceNote, usageOfCate,
} from "@/lib/repo/masters";

describe("고를 수 있는 분류 거르기 (pickable)", () => {
  const c1 = [{ cate_num: 1, stopped: 0 }, { cate_num: 2, stopped: 1 }];
  const c2 = [
    { NUM: 11, CATE_NUM: "1", stopped: 0 }, { NUM: 12, CATE_NUM: "1", stopped: 1 },
    { NUM: 21, CATE_NUM: "2", stopped: 0 }, { NUM: 22, CATE_NUM: "2", stopped: 0 },
  ];
  const nums = (r: { c1: { cate_num: number }[]; c2: { NUM: number }[] }) => [r.c1.map((c) => c.cate_num), r.c2.map((x) => x.NUM)];
  it("중지한 대분류, 중지한 소분류, 중지한 대분류 아래 소분류를 뺀다", () => {
    expect(nums(pickable(c1, c2))).toEqual([[1], [11]]);
  });
  it("고치는 내역에 이미 적힌 분류는 중지했어도 남긴다", () => {
    expect(nums(pickable(c1, c2, { cate1: 2, cate2: 21 }))).toEqual([[1, 2], [11, 21]]);
    expect(nums(pickable(c1, c2, { cate1: 1, cate2: 12 }))).toEqual([[1], [11, 12]]);
    expect(nums(pickable(c1, c2, { cate1: null, cate2: null }))).toEqual([[1], [11]]);
  });
});

describe("새로 저장하는 분류 검사 하나로 (cateChoiceProblem)", () => {
  const c1 = [
    { cate_num: 1, cate_title: "가", stopped: 0 }, { cate_num: 2, cate_title: "나", stopped: 0 },
    { cate_num: CATE1_ETC, cate_title: "기타", stopped: 0 },
  ];
  const c2 = [{ NUM: 11, CATE_NUM: "1", SUBCATE_TIT: "가1", SUBCATE_ALIGN: 1, stopped: 0 }, { NUM: 21, CATE_NUM: "2", SUBCATE_TIT: "나1", SUBCATE_ALIGN: 1, stopped: 0 }];
  const check = (a: number, b: number, keep?: { cate1?: number; cate2?: number }) => cateChoiceProblem(c1, c2, a, b, keep);
  it("분류표에 있고 짝이 맞는 분류, 직접 적는 소분류는 된다", () => {
    expect(check(1, 11)).toBe("");
    expect(check(1, CATE2_NONE)).toBe("");
    expect(check(1, CATE2_ETC)).toBe("");
    expect(check(CATE1_ETC, CATE2_NONE)).toBe("");
  });
  it("없는 대분류·없는 소분류·다른 대분류의 소분류는 막는다", () => {
    expect(check(999, CATE2_NONE)).toContain("삭제되었습니다");
    expect(check(1, 999)).toContain("삭제되었습니다");
    expect(check(1, 21)).toContain("그 대분류 아래의 것이 아닙니다");
    expect(check(CATE1_ETC, 11)).toContain("직접 입력합니다");
  });
  it("고치는 내역에 이미 적힌 짝(옛 자료)은 그대로 둘 수 있다", () => {
    expect(check(999, 998, { cate1: 999, cate2: 998 })).toBe("");
    expect(check(1, 21, { cate1: 1, cate2: 21 })).toBe("");
    expect(check(1, 21, { cate1: 1, cate2: 11 })).toContain("그 대분류 아래의 것이 아닙니다");
  });
});

const T1 = "__t_중지대분류";
let up = false;
let a = 0, a1 = 0, a2 = 0, lineId = 0;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
});
afterAll(async () => {
  if (up) {
    if (lineId) await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [lineId]);
    await exec("DELETE FROM app_cate_off WHERE (level = 1 AND cate_id IN (SELECT cate_num FROM REPORT_CATEGORY1 WHERE cate_title = ?)) OR (level = 2 AND cate_id IN (SELECT NUM FROM REPORT_CATEGORY2 WHERE CATE_TIT = ?))", [T1, T1]);
    await exec("DELETE FROM REPORT_CATEGORY2 WHERE CATE_TIT = ?", [T1]);
    await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_title = ?", [T1]);
  }
  await pool().end();
});

describe("비용 분류 사용 중지 (로컬 DB)", () => {
  it("소분류 중지·다시 사용이 상태만 바꾸고 이미 적은 줄은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    a = (await insertCate1(T1)).insertId;
    const parent = (await getCate1(a))!;
    a1 = (await insertCate2(parent, "__t_소1", 1)).insertId;
    a2 = (await insertCate2(parent, "__t_소2", 2)).insertId;
    lineId = (await exec("INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate2_num, cate1_name, cate2_name) VALUES (0, ?, ?, ?, '__t_소1')", [a, a1, T1])).insertId;
    expect(Number(parent.stopped)).toBe(0);
    expect(Number((await getCate2(a1))?.stopped)).toBe(0);

    expect(await setCateOff(2, a1, true, "__t_admin")).toBe(true);
    expect(await setCateOff(2, a1, true, "__t_admin")).toBe(false); // 이미 중지
    expect(Number((await getCate2(a1))?.stopped)).toBe(1);
    expect(Number((await getCate2(a2))?.stopped)).toBe(0);
    expect(Number((await getCate1(a))?.stopped)).toBe(0); // 번호가 같아도 대분류 표시와 섞이지 않는다
    let ok = pickable(await listCate1(), await listCate2());
    expect(ok.c1.some((c) => c.cate_num === a)).toBe(true);
    expect(ok.c2.some((x) => x.NUM === a1)).toBe(false);
    expect(ok.c2.some((x) => x.NUM === a2)).toBe(true);
    // 이미 적은 줄은 그대로
    expect(await usageOfCate(2, a1)).toBe(1);
    expect(await one("SELECT cate1_num, cate2_num, cate1_name, cate2_name FROM QUOTATION_LINE WHERE num = ?", [lineId])).toEqual({ cate1_num: a, cate2_num: a1, cate1_name: T1, cate2_name: "__t_소1" });

    // 새로 고르면 막히고, 이미 그 분류가 적힌 내역에서는 그대로 둘 수 있다
    expect(await cateChoiceNote(a, a1)).toContain("사용 중지한 분류");
    expect(await cateChoiceNote(a, a1, { cate1: a, cate2: a1 })).toBe("");
    expect(await cateChoiceNote(a, a2)).toBe("");
    expect(await cateChoiceNote(a, CATE2_NONE)).toBe("");
    // 이름으로 적는 칸: 중지한 이름은 안내, 쓰는 이름은 찾고, 없는 이름은 직접 적은 것
    expect((await findCate2ByName(a, "__t_소1")).note).toContain("사용 중지한 분류");
    expect((await findCate2ByName(a, "__t_소1", { cate1: a, cate2: a1 })).hit?.NUM).toBe(a1);
    expect((await findCate2ByName(a, "__t_소2")).hit?.NUM).toBe(a2);
    expect(await findCate2ByName(a, "__t_없는이름")).toEqual({ note: "" });

    expect(await setCateOff(2, a1, false, "__t_admin")).toBe(true);
    expect(await setCateOff(2, a1, false, "__t_admin")).toBe(false); // 이미 사용 중
    ok = pickable(await listCate1(), await listCate2());
    expect(ok.c2.some((x) => x.NUM === a1)).toBe(true);
    expect(await cateChoiceNote(a, a1)).toBe("");
  });

  it("대분류를 중지하면 그 아래 소분류도 함께 고를 수 없고, 다시 사용하면 함께 돌아온다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = { n1: (await listCate1()).length, n2: (await listCate2()).length };
    expect(await setCateOff(1, a, true, "__t_admin")).toBe(true);
    expect(Number((await getCate1(a))?.stopped)).toBe(1);
    expect(Number((await getCate2(a1))?.stopped)).toBe(0); // 소분류 자체 표시는 그대로
    // 목록의 줄 수는 그대로(관리 화면에는 모두 보인다)
    expect((await listCate1()).length).toBe(before.n1);
    expect((await listCate2()).length).toBe(before.n2);
    let ok = pickable(await listCate1(), await listCate2());
    expect(ok.c1.some((c) => c.cate_num === a)).toBe(false);
    expect(ok.c2.some((x) => x.NUM === a1 || x.NUM === a2)).toBe(false);
    expect(await cateChoiceNote(a, CATE2_NONE)).toContain("대분류");
    expect(await cateChoiceNote(a, a1, { cate1: a, cate2: a1 })).toBe("");
    // 그 대분류가 적힌 줄에서 소분류만 다른 것으로 바꾸는 것은 안 된다(함께 중지)
    const under = await cateChoiceNote(a, a2, { cate1: a, cate2: a1 });
    expect(under).toContain("그 아래 소분류는 새로 선택할 수 없습니다");
    expect(under).not.toContain("「__t_소2」");
    expect((await findCate2ByName(a, "__t_소2", { cate1: a, cate2: a1 })).note).toBe(under);
    expect(await usageOfCate(1, a)).toBe(1);

    expect(await setCateOff(1, a, false, "__t_admin")).toBe(true);
    ok = pickable(await listCate1(), await listCate2());
    expect(ok.c1.some((c) => c.cate_num === a)).toBe(true);
    expect(ok.c2.filter((x) => x.NUM === a1 || x.NUM === a2).length).toBe(2);
  });

  it("없어진 분류에 남은 중지 표시만 치운다 (가져온 뒤 정리·전환)", async (ctx) => {
    if (!up) return ctx.skip();
    const GONE = 987654321;
    await setCateOff(1, a, true, "__t_admin");
    await setCateOff(2, a2, true, "__t_admin");
    await exec("INSERT INTO app_cate_off (level, cate_id, off_at, off_by) VALUES (1, ?, NOW(), '__t'), (2, ?, NOW(), '__t')", [GONE, GONE]);
    const r = await exec(cateOffOrphanSql(process.env.DB_NAME || "PLANT8_INTRANET"));
    expect(r.affectedRows).toBeGreaterThanOrEqual(2);
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_cate_off WHERE cate_id = ?", [GONE]))?.n)).toBe(0);
    expect(Number((await getCate1(a))?.stopped)).toBe(1);
    expect(Number((await getCate2(a2))?.stopped)).toBe(1);
    await setCateOff(1, a, false, "__t_admin");
    await setCateOff(2, a2, false, "__t_admin");
  });

  it("분류를 지우면 중지 표시도 함께 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [lineId]);
    lineId = 0;
    await setCateOff(2, a1, true, "__t_admin");
    await setCateOff(1, a, true, "__t_admin");
    await deleteCate2(a1, verOf(await getCate2(a1), CATE2_VER), async () => "");
    await deleteCate2(a2, verOf(await getCate2(a2), CATE2_VER), async () => "");
    await deleteCate1(a, verOf(await getCate1(a), CATE1_VER), async () => "");
    expect(await getCate1(a)).toBeUndefined();
    expect(await getCate2(a1)).toBeUndefined();
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_cate_off WHERE (level = 1 AND cate_id = ?) OR (level = 2 AND cate_id = ?)", [a, a1]))?.n)).toBe(0);
  });
});

/**
 * 예전 인트라넷 수정이 버려진 건을 그 건 화면 띠로 알린다 (결정 2026-12-28 동시-17): 최근 7일의 「양쪽수정」만, 그 건 것만.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, pool } from "@/lib/db";
import { syncDropsFor } from "@/lib/cutover";
import { dropField, dropFixes, dropLine, dropLines, FIX_ASK, FIX_HERE, HELD_BY_CARD, HELD_BY_LINE, HELD_BY_PAY, lineDropFix, payDropFix, projectDropFix } from "@/lib/syncDrop";

describe("띠 글", () => {
  it("글이 같은 기록은 하나로 줄이되 몇 건인지 적는다", () => {
    const d = (pk: string) => ({ run_at: "2026-12-28 14:15", tbl: "L", pk, detail: "금액 칸: …" });
    const refs = ["1", "2", "3"].map((pk) => ({ tbl: "L", pk, what: pk === "3" ? "「나」 항목" : "「가」 항목" }));
    const out = dropLines([d("1"), d("2"), d("3")], refs);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/「가」 항목.*\(2건\)$/);
    expect(out[1]).not.toMatch(/건\)$/);
  });
  it("DB 칸 이름은 화면 이름으로, 묶음 이름은 그대로, 모르는 칸 이름은 내보내지 않는다", () => {
    expect(dropField("금액 칸: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠 (…)")).toBe("금액 칸");
    expect(dropField("quo_company: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠")).not.toMatch(/quo_company/);
    expect(dropField("zz_unknown_col: …")).toBe("한 칸");
    expect(dropLine("2026-12-28 14:15", "이 프로젝트", "행사일 칸: …")).toBe(
      "2026.12.28 14:15 예전 인트라넷에서 이 프로젝트의 「행사일 칸」을 수정했지만, 새 인트라넷에서도 수정한 칸이라 새 인트라넷 값을 두었습니다.",
    );
  });
});

let up = false;
const T = "__t_drop";
beforeAll(async () => {
  up = await dbUp();
  if (up) await exec("DELETE FROM app_sync_log WHERE tbl = ?", [T]);
});
afterAll(async () => {
  if (up) await exec("DELETE FROM app_sync_log WHERE tbl = ?", [T]);
  await pool().end();
});

describe("기록 찾기 (로컬 DB)", () => {
  it("이 건의 최근 7일 「양쪽수정」만 새것부터", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (ago: number, kind: string, pk: string, detail: string) =>
      exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (DATE_SUB(NOW(), INTERVAL ? DAY), ?, ?, ?, ?)", [ago, kind, T, pk, detail]);
    // 가져오기 기록은 시간 순서로 쌓인다(오래된 것부터 넣음).
    await add(10, "양쪽수정", "7", "c: 오래됨");
    await add(3, "양쪽수정", "7", "b: 조금 전");
    await add(1, "양쪽수정", "7", "a: 최근");
    await add(1, "중복의심", "7", "d: 다른 종류");
    await add(1, "양쪽수정", "8", "e: 다른 건");
    const got = await syncDropsFor([{ tbl: T, pk: 7 }]);
    expect(got.map((d) => d.detail)).toEqual(["a: 최근", "b: 조금 전"]);
    expect(await syncDropsFor([])).toEqual([]);
  });
  it("한 칸이 회차마다 되풀이돼도 다른 칸의 알림이 밀려나지 않는다(칸마다 가장 최근 것)", async (ctx) => {
    if (!up) return ctx.skip();
    const add = (detail: string) => exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (NOW(), '양쪽수정', ?, '9', ?)", [T, detail]);
    await add("place: 먼저 버려진 칸");
    for (let i = 1; i <= 60; i++) await add(`memo: ${i}번째`);
    expect((await syncDropsFor([{ tbl: T, pk: 9 }])).map((d) => d.detail)).toEqual(["memo: 60번째", "place: 먼저 버려진 칸"]);
  });
});

describe("까닭과 고치는 방법 (5차 검토 83)", () => {
  const at = "2026-12-28 14:15";
  const drop = (tbl: string, pk: string, detail: string) => ({ run_at: at, tbl, pk, detail });
  it("짝인 자료 때문에 받지 않은 것은 「새 인트라넷에서도 고친 칸」이라고 하지 않는다", () => {
    const both = dropLine(at, "이 항목", "quo_remark: 양쪽에서 다르게 고쳐 새 인트라넷 값을 둠");
    expect(both).toContain("새 인트라넷에서도 수정한 칸이라");
    for (const [d, why] of [
      [`항목 상태: ${HELD_BY_PAY} 항목 상태도 받지 않음 (…)`, HELD_BY_PAY],
      [`금액·계좌·결재 칸: ${HELD_BY_LINE} 결재도 받지 않음 (…)`, HELD_BY_LINE],
      [`금액 칸: ${HELD_BY_CARD} 항목도 받지 않음 (…)`, HELD_BY_CARD],
    ]) {
      expect(dropLine(at, "이 건", d)).toContain(`${why} 함께 받지 않았습니다.`);
      expect(dropLine(at, "이 건", d)).not.toContain("수정한 칸이라");
    }
  });
  it("고칠 수 있는 건·화면에서만 「이 화면에서 다시 고쳐」라고 한다", () => {
    const project = (o: Parameters<typeof projectDropFix>[0], head: string) =>
      dropFixes([drop("fone_project", "1", `${head}: …`)], [{ tbl: "fone_project", pk: 1, what: "이 프로젝트", ...projectDropFix(o) }]);
    expect(project({ can: true, here: true, invoice: false }, "project_place")).toEqual([FIX_HERE]);
    expect(project({ can: true, here: false, invoice: false }, "project_place")[0]).toMatch(/프로젝트 수정 화면에서/);
    expect(project({ can: false, here: true, invoice: false }, "project_place")[0]).toMatch(/관리팀에 수정을 요청해/);
    expect(project({ can: true, here: true, invoice: false }, "계산서 칸")[0]).toMatch(/^계산서는 관리팀이/);
    expect(project({ can: true, here: true, invoice: true }, "계산서 칸")).toEqual([FIX_HERE]);
    expect(project({ can: true, here: true, invoice: true }, "승인 칸")).toEqual([FIX_ASK]);
    expect(lineDropFix(null)).toBe(FIX_HERE);
    for (const w of ["locked", "card", "stuck"] as const) expect(lineDropFix(w)).not.toMatch(/이 화면/);
    expect(payDropFix({ open: true, mine: true })).toBe(FIX_HERE);
    for (const o of [{ open: false, mine: true }, { open: true, mine: false }]) expect(payDropFix(o)).not.toMatch(/이 화면/);
  });
  it("항목 상태는 직접 적는 칸이 아니고, 같은 안내는 한 번만 보인다", () => {
    const refs = ["1", "2"].map((pk) => ({ tbl: "QUOTATION_LINE", pk, what: "항목", fix: FIX_HERE }));
    expect(dropFixes([drop("QUOTATION_LINE", "1", "금액 칸: …"), drop("QUOTATION_LINE", "2", "quo_remark: …"), drop("QUOTATION_LINE", "2", `항목 상태: ${HELD_BY_PAY}`)], refs)).toEqual([FIX_HERE, FIX_ASK]);
  });
});

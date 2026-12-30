/**
 * 해·설정·역할이 바뀔 때의 동작:
 * 세금 구분 이름·식 바꾸기, 팀 이름 바꾸기, 분류 이름 바꾸기, 행사일 없는 프로젝트의 해, 년도 칸, 팀장 한 명, 결재란 이름 굳히기.
 * 로컬 DB(옛 덤프를 올린 MySQL)에 닿지 않으면 DB 시험은 건너뛴다. 만든 자료는 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { rebuildPaymentLines, setPaymentLines } from "@/lib/repo/paymentLines";

import { exec, one, pool, rows, tx } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { baseYearOf } from "@/lib/carryRules";
import { payGap } from "@/lib/payAmount";
import { DEFAULTS, parseSettings, encodeSetting } from "@/lib/settingsRules";
import { findRule, mergeTaxRules, rulesOf, taxCalcBy, taxCalcChanged, taxInputsOf, taxNameOf, type TaxRule } from "@/lib/taxFormula";
import type { Member } from "@/lib/roles";
import { cardYearOptions, listCardUses } from "@/lib/repo/cards";
import { listCarry } from "@/lib/repo/carry";
import { CATE1_VER, CATE2_VER, getCate1, getCate2, insertCate1, insertCate2, renameCate1, updateCate2 } from "@/lib/repo/masters";
import { getMemberByNo, MEMBER_VER, NEXT_LATER, renameSubteam, teamLeaders, updateMember } from "@/lib/repo/members";
import { verOf } from "@/lib/ver";
/** 직원 수정 화면이 보내는 지문(_ver) */
const mver = async (no: number) => verOf(await getMemberByNo(no), MEMBER_VER);
import { dropFrozenCalc, freezePayCalcs, frozenCalcs, frozenPayOf, OLD_INTRANET_SIGN, signers } from "@/lib/repo/payments";
import { listProjects, projectYears } from "@/lib/repo/projects";

const admin: Member = { neo_no: 0, neo_id: "__t_adm", neo_name: "시험관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };

describe("세금 구분: 이름을 바꿔도 예전 이름으로 적힌 페이먼트가 같은 식을 쓴다", () => {
  const rules: TaxRule[] = [
    { name: "사업소득(3.3%)", mode: "pay", formula: "공급가 * 0.967", was: ["3.3%(사업소득)"] },
    { name: "계산서", mode: "add", formula: "공급가 * 0.1" },
  ];
  it("지금 이름·예전 이름 모두 같은 규칙을 찾는다", () => {
    expect(findRule(rules, "사업소득(3.3%)").formula).toBe("공급가 * 0.967");
    expect(findRule(rules, " 3.3%(사업소득) ").name).toBe("사업소득(3.3%)");
    expect(taxCalcBy(rules, "3.3%(사업소득)", 1_000_000).pay).toBe(967_000);
  });
  it("어디에도 없는 이름은 계산 없음 (이름에서 짐작하지 않는다)", () => {
    expect(findRule(rules, "없는구분").mode).toBe("none");
  });
  it("설정에 저장했다 읽어도 예전 이름이 남는다", () => {
    expect(rulesOf(JSON.parse(JSON.stringify(rules)))).toEqual(rules.map((r) => ({ id: `n:${r.name}`, ...r })));
    expect(rulesOf([{ name: "가", mode: "none", was: [" ", "나 "] }])).toEqual([{ id: "n:가", name: "가", mode: "none", formula: "", was: ["나"] }]);
  });
});

describe("세금 구분은 이름이 아니라 번호로 이어진다", () => {
  const cur = rulesOf([
    { name: "없음", mode: "none" },
    { name: "부가세", mode: "add", formula: "반올림(공급가 * 10%)" },
    { name: "사업소득", mode: "pay", formula: "공급가 * 0.967" },
  ])!;
  it("이름을 바꾸면 서버가 번호로 알아내 예전 이름을 남긴다 (화면이 보낸 예전 이름은 받지 않는다)", () => {
    const inputs = taxInputsOf([
      { id: "n:없음", name: "없음", mode: "none", was: ["가짜"] },
      { id: "n:부가세", name: "계산서", mode: "add", formula: "반올림(공급가 * 10%)" },
      { id: "n:사업소득", name: "사업소득", mode: "pay", formula: "공급가 * 0.967" },
    ])!;
    expect(inputs[0]).toEqual({ id: "n:없음", name: "없음", mode: "none", formula: "" });
    const next = mergeTaxRules(cur, inputs);
    expect(next[1]).toEqual({ id: "n:부가세", name: "계산서", mode: "add", formula: "반올림(공급가 * 10%)", was: ["부가세"] });
    expect(findRule(next, "부가세").name).toBe("계산서");
    expect(findRule(next, "가짜").mode).toBe("none");
    // 이름만 바뀌면 바꾸기 전 금액을 적어 둘 필요가 없다 (페이먼트에 적힌 이름 기준)
    expect(taxCalcChanged(cur, next, ["부가세", "사업소득", "없음", ""])).toBe(false);
    // 어떤 이름이 쓰였는지 모르면 새 이름 「계산서」로 적힌 옛 페이먼트도 있을 수 있다고 본다(계산이 없음 → 부가세로 바뀜)
    expect(taxCalcChanged(cur, next)).toBe(true);
  });
  it("지운 구분은 고를 수 없게 남기고, 그 이름으로 저장된 페이먼트는 지우기 전 식을 쓴다", () => {
    const next = mergeTaxRules(cur, taxInputsOf([{ id: "n:없음", name: "없음", mode: "none" }, { id: "n:부가세", name: "부가세", mode: "add", formula: "반올림(공급가 * 10%)" }])!);
    expect(next.find((r) => r.name === "사업소득")).toMatchObject({ off: true, formula: "공급가 * 0.967" });
    expect(parseSettings({ taxRules: encodeSetting("taxRules", next) }).taxOptions).toEqual(["없음", "부가세"]);
    expect(taxCalcBy(next, "사업소득", 1_000_000).pay).toBe(967_000);
    // 지운 구분도 식은 그대로 남으므로 계산은 바뀌지 않는다
    expect(taxCalcChanged(cur, next)).toBe(false);
  });
  it("지운 이름으로 새 구분을 만들면 새 것이 이기고, 새 구분은 새 번호를 받는다", () => {
    const gone = mergeTaxRules(cur, taxInputsOf([{ id: "n:없음", name: "없음", mode: "none" }])!);
    const back = mergeTaxRules(gone, taxInputsOf([{ id: "n:없음", name: "없음", mode: "none" }, { id: "", name: "사업소득", mode: "pay", formula: "공급가 * 0.912" }])!);
    expect(back.filter((r) => r.name === "사업소득")).toEqual([{ id: "t1", name: "사업소득", mode: "pay", formula: "공급가 * 0.912" }]);
    expect(taxCalcBy(back, "사업소득", 1_000_000).pay).toBe(912_000);
  });
  it("식을 바꾸면 계산이 바뀐 것으로 본다", () => {
    const next = mergeTaxRules(cur, taxInputsOf(cur.map((r) => (r.name === "사업소득" ? { ...r, formula: "공급가 * 0.912" } : r)))!);
    expect(taxCalcChanged(cur, next)).toBe(true);
  });
  it("이름을 바꾸고 같은 저장에서 옛 이름으로 새 구분을 만들면 계산이 바뀐 것으로 본다", () => {
    const vat: TaxRule[] = [{ id: "t1", name: "부가세", mode: "add", formula: "반올림(공급가 * 10%)" }];
    const next = mergeTaxRules(vat, taxInputsOf([{ id: "t1", name: "부가세(10%)", mode: "add", formula: "반올림(공급가 * 10%)" }, { id: "", name: "부가세", mode: "add", formula: "반올림(공급가 * 5%)" }])!);
    // 옛 「부가세」 페이먼트(공급가 1,000,000)는 이제 5% 식으로 계산된다
    expect(taxCalcBy(vat, "부가세", 1_000_000).pay).toBe(1_100_000);
    expect(taxCalcBy(next, "부가세", 1_000_000).pay).toBe(1_050_000);
    expect(taxCalcChanged(vat, next)).toBe(true);
  });
  it("처음 설치 때 표에만 있던 이름으로 새 구분을 만들면 계산이 바뀐 것으로 본다", () => {
    const cur: TaxRule[] = [{ id: "t1", name: "없음", mode: "none", formula: "" }];
    // 설정엔 없지만 「기타소득」으로 적힌 옛 페이먼트는 처음 표의 식(0.78)으로 계산되고 있었다
    const next = mergeTaxRules(cur, taxInputsOf([{ id: "t1", name: "없음", mode: "none" }, { id: "", name: "기타소득", mode: "pay", formula: "공급가 * 0.9" }])!);
    expect(taxCalcChanged(cur, next)).toBe(true);
    // 같은 식으로 만들면 계산은 그대로다
    const same = mergeTaxRules(cur, taxInputsOf([{ id: "t1", name: "없음", mode: "none" }, { id: "", name: "기타소득", mode: "pay", formula: "공급가 * 0.78" }])!);
    expect(taxCalcChanged(cur, same)).toBe(false);
  });
  it("어떤 이름이든 계산 결과가 달라지면 바뀐 것으로 본다 (성질 시험)", () => {
    const pool: TaxRule[] = [
      { id: "a", name: "가", mode: "add", formula: "공급가 * 0.1" },
      { id: "b", name: "나", mode: "pay", formula: "공급가 * 0.967", was: ["다"] },
      { id: "c", name: "라", mode: "none", formula: "" },
    ];
    const edits: { id: string; name: string; mode: "add" | "pay" | "none"; formula: string }[][] = [
      [{ id: "a", name: "다", mode: "add", formula: "공급가 * 0.1" }, { id: "b", name: "나", mode: "pay", formula: "공급가 * 0.967" }, { id: "c", name: "라", mode: "none", formula: "" }],
      [{ id: "a", name: "가", mode: "add", formula: "공급가 * 0.1" }, { id: "", name: "다", mode: "add", formula: "공급가 * 0.2" }],
      [{ id: "b", name: "가", mode: "pay", formula: "공급가 * 0.967" }, { id: "", name: "나", mode: "pay", formula: "공급가 * 0.967" }],
      [{ id: "a", name: "가2", mode: "add", formula: "공급가 * 0.1" }, { id: "b", name: "나", mode: "pay", formula: "공급가 * 0.967" }, { id: "c", name: "라", mode: "none", formula: "" }],
      [{ id: "c", name: "원천징수세액(당사자)", mode: "none", formula: "" }],
    ];
    const names = ["가", "나", "다", "라", "가2", "없음", "부가세", "기타소득", "원천징수세액(당사자)", "없는이름"];
    for (const e of edits) {
      const next = mergeTaxRules(pool, taxInputsOf(e)!);
      const differs = names.some((n) => taxCalcBy(pool, n, 1_234_567).pay !== taxCalcBy(next, n, 1_234_567).pay);
      expect(taxCalcChanged(pool, next), JSON.stringify(e)).toBe(differs);
    }
  });
  it("세금 구분 빈 값은 한 곳에서 「없음」으로 읽는다", () => {
    for (const v of ["", "  ", null, undefined]) expect(taxNameOf(v)).toBe("없음");
    expect(taxNameOf(" 부가세 ")).toBe("부가세");
  });
});

describe("실행가와 다름: 세금 식을 바꾸기 전에 적어 둔 금액과 견준다", () => {
  const before: TaxRule[] = [{ name: "사업", mode: "pay", formula: "공급가 * 0.967" }];
  const after: TaxRule[] = [{ name: "사업", mode: "pay", formula: "공급가 * 0.912" }];
  it("식을 바꾸면 예전 건이 다르다고 나오지만, 적어 둔 금액이 있으면 그대로다", () => {
    expect(payGap(before, "사업", 1_000_000, "967,000")).toBe(0);
    expect(payGap(after, "사업", 1_000_000, "967,000")).toBe(55_000);
    expect(payGap(after, "사업", 1_000_000, "967,000", 967_000)).toBe(0);
  });
  it("적어 둔 금액은 줄의 실행가 합계가 그때와 같을 때만 쓴다", () => {
    expect(frozenPayOf({ line_sum: 1_000_000, calc_pay: 967_000 }, 1_000_000)).toBe(967_000);
    expect(frozenPayOf({ line_sum: 1_000_000, calc_pay: 967_000 }, 1_200_000)).toBeNull();
    expect(frozenPayOf(undefined, 1_000_000)).toBeNull();
    expect(frozenPayOf({ line_sum: 1_000_000, calc_pay: 967_000 }, null)).toBeNull();
  });
});

describe("프로젝트의 해: 행사 시작일이 없으면 번호 앞 두 자리", () => {
  it("baseYearOf", () => {
    expect(baseYearOf("2027.03.02", "[26001] 가")).toBe(2027);
    expect(baseYearOf("", "[26001] 가")).toBe(2026);
    expect(baseYearOf(null, "[27012] 나")).toBe(2027);
    expect(baseYearOf(null, "번호 없음")).toBeNull();
    expect(baseYearOf(null, "[123] 짧은 번호")).toBeNull();
  });
});

describe("설정 기본값", () => {
  it("메일 제목 머리말을 따로 정하지 않으면 회사 이름을 따라간다", () => {
    expect(parseSettings({}).mailPrefix).toBe(`[${DEFAULTS.siteName} 인트라넷]`);
    expect(parseSettings({ siteName: encodeSetting("siteName", "새회사") }).mailPrefix).toBe("[새회사 인트라넷]");
    expect(parseSettings({ siteName: encodeSetting("siteName", "새회사"), mailPrefix: encodeSetting("mailPrefix", "[직접]") }).mailPrefix).toBe("[직접]");
  });
  it("변경 기록 줄 수: 기본 50, 5~200 밖은 기본값", () => {
    expect(parseSettings({}).perAudit).toBe(50);
    expect(parseSettings({ perAudit: encodeSetting("perAudit", 20) }).perAudit).toBe(20);
    expect(parseSettings({ perAudit: "9999" }).perAudit).toBe(50);
  });
});

/* ───────── 로컬 DB ───────── */

const TAG = "__t_해설정";
const TEAM_A = "__t_팀가";
const TEAM_B = "__t_팀나";
let up = false;
const made = { pros: [] as number[], lines: [] as number[], pays: [] as number[], cards: [] as number[], members: [] as number[], cate1: 0 };
let frozenBefore = new Set<number>();

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  frozenBefore = new Set((await rows<{ pay_num: number }>("SELECT pay_num FROM app_payment_calc")).map((r) => Number(r.pay_num)));
});
afterAll(async () => {
  if (up) {
    const del = async (sql: string, ids: number[]) => { if (ids.length) await exec(`${sql} (${ids.map(() => "?").join(",")})`, ids); };
    await del("DELETE FROM QUOTATION_PAYMENT WHERE num IN", made.pays);
    await del("DELETE FROM QUOTATION_LINE WHERE num IN", made.lines);
    await del("DELETE FROM CARD_USED WHERE num IN", made.cards);
    await del("DELETE FROM app_project_carry WHERE pro_num IN", made.pros);
    await del("DELETE FROM fone_project WHERE pro_num IN", made.pros);
    await del("DELETE FROM fone_member WHERE neo_no IN", made.members);
    await exec("DELETE FROM app_approval_log WHERE actor_id = ?", [admin.neo_id]);
    if (made.cate1) {
      await exec("DELETE FROM REPORT_CATEGORY2 WHERE CATE_NUM = ?", [String(made.cate1)]);
      await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [made.cate1]);
    }
    // freezePayCalcs 가 이 시험에서 새로 적은 것만 지운다
    const now = (await rows<{ pay_num: number }>("SELECT pay_num FROM app_payment_calc")).map((r) => Number(r.pay_num)).filter((n) => !frozenBefore.has(n));
    for (let i = 0; i < now.length; i += 1000) await del("DELETE FROM app_payment_calc WHERE pay_num IN", now.slice(i, i + 1000));
  }
  await pool().end();
});

const newProject = async (name: string, edate: string | null, extra: Record<string, string> = {}) => {
  const cols = { project_name: name, project_edate: edate, ...extra };
  const keys = Object.keys(cols);
  const id = (await exec(`INSERT INTO fone_project (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, Object.values(cols))).insertId;
  made.pros.push(id);
  return id;
};
const newLine = async (pro: number, execute: number, more = "", vals: (string | number)[] = []) => {
  const id = (await exec(`INSERT INTO QUOTATION_LINE (pro_num, quo_expect, quo_execute${more ? ", " + more : ""}) VALUES (?, ?, ?${vals.map(() => ", ?").join("")})`, [pro, execute * 2, execute, ...vals])).insertId;
  made.lines.push(id);
  return id;
};

describe("세금 식을 바꾸기 전 금액 적어 두기 (로컬 DB)", () => {
  it("freezePayCalcs 가 그때 식으로 적고, 줄이 바뀌거나 다시 저장하면 쓰지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await newProject(`${TAG} 세금`, "2026.05.01");
    const line = await newLine(pro, 1_000_000);
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, com_name, pay_money, tax, pay_wirteid) VALUES (?, ?, '967000', '사업', ?)", [pro, TAG, admin.neo_id])).insertId;
    await setPaymentLines(pay, [line], pool());
    made.pays.push(pay);
    const before: TaxRule[] = [{ name: "사업", mode: "pay", formula: "공급가 * 0.967" }];
    expect(await freezePayCalcs(before)).toBeGreaterThan(0);
    const f = (await frozenCalcs([pay])).get(pay);
    expect(Number(f?.line_sum)).toBe(1_000_000);
    expect(Number(f?.calc_pay)).toBe(967_000);
    // 한 번 더 불러도(식을 또 바꿔도) 줄이 그대로면 처음 적은 값을 지킨다
    await freezePayCalcs([{ name: "사업", mode: "pay", formula: "공급가 * 0.5" }]);
    expect(Number((await frozenCalcs([pay])).get(pay)?.calc_pay)).toBe(967_000);
    // 줄의 실행가가 바뀌면 적어 둔 값은 쓰지 않는다
    expect(frozenPayOf((await frozenCalcs([pay])).get(pay), 1_200_000)).toBeNull();
    await dropFrozenCalc(pay);
    expect((await frozenCalcs([pay])).get(pay)).toBeUndefined();
  });
  it("묶인 줄이 하나라도 지워진 페이먼트: 목록 합계 없음·적어 두기 안 함 (목록과 같은 규칙)", async (ctx) => {
    if (!up) return ctx.skip();
    const { listPayments } = await import("@/lib/repo/payments");
    const pro = await newProject(`${TAG} 지운 줄`, "2026.05.01");
    const a = await newLine(pro, 300_000);
    const b = await newLine(pro, 700_000);
    // 같은 번호가 두 번 적힌 옛 자료도 한 번만 더한다(옛 칸에서 연결 표를 맞추는 규칙 그대로)
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, tax, pay_wirteid) VALUES (?, ?, ?, '1000000', '사업', ?)", [pro, `${a}, ${b},${a}`, TAG, admin.neo_id])).insertId;
    await rebuildPaymentLines();
    made.pays.push(pay);
    const sumOf = async () => (await listPayments({ gyear: "all", search: String(pay) }, admin, 0, 1000)).list.find((p) => p.num === pay)?.exec_sum;
    expect(await sumOf()).toBe(1_000_000);
    await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [b]);
    expect(await sumOf()).toBeNull();
    await freezePayCalcs([{ name: "사업", mode: "pay", formula: "공급가 * 0.967" }]);
    expect((await frozenCalcs([pay])).get(pay)).toBeUndefined();
  });
  it("설정 저장과 한 트랜잭션: 설정 저장이 실패하면 적어 둔 금액도 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await newProject(`${TAG} 세금2`, "2026.05.01");
    const line = await newLine(pro, 2_000_000);
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, com_name, pay_money, tax, pay_wirteid) VALUES (?, ?, '1934000', '사업', ?)", [pro, TAG, admin.neo_id])).insertId;
    await setPaymentLines(pay, [line], pool());
    made.pays.push(pay);
    await expect(tx(async (c) => {
      await freezePayCalcs([{ name: "사업", mode: "pay", formula: "공급가 * 0.967" }], c);
      throw new Error("설정 저장 실패");
    })).rejects.toThrow("설정 저장 실패");
    expect((await frozenCalcs([pay])).get(pay)).toBeUndefined();
  });
});

describe("팀 이름 바꾸기 (로컬 DB)", () => {
  it("직원 팀·팀장 역할·프로젝트·법인카드의 팀 이름을 함께 바꾼다", async (ctx) => {
    if (!up) return ctx.skip();
    const base = Number((await one<{ n: number }>("SELECT COALESCE(MAX(neo_no), 0) n FROM fone_member"))?.n) + 1000;
    for (const [i, mgr] of [[0, TEAM_A], [1, ""]] as const) {
      await exec("INSERT INTO fone_member (neo_no, neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, '기획실', ?, ?, 1)", [base + i, `__t_m${i}`, `시험${i}`, TEAM_A, mgr]);
      made.members.push(base + i);
    }
    const pro = await newProject(`${TAG} 팀`, "2026.05.01", { subteam: TEAM_A });
    const card = (await exec("INSERT INTO CARD_USED (neo_subteam, used_reason, used_money, used_date) VALUES (?, ?, 1000, '2026.05.01')", [TEAM_A, TAG])).insertId;
    made.cards.push(card);

    expect(await tx((c) => renameSubteam(TEAM_A, TEAM_B, c))).toEqual({ members: 2, leaders: 1, projects: 1, payments: 0, cards: 1, events: 0, leaves: 0 });
    expect((await one<{ t: string }>("SELECT subteam t FROM fone_project WHERE pro_num = ?", [pro]))?.t).toBe(TEAM_B);
    expect((await one<{ t: string }>("SELECT neo_subteam t FROM CARD_USED WHERE num = ?", [card]))?.t).toBe(TEAM_B);
    expect((await teamLeaders())[TEAM_B]?.map((l) => l.no)).toEqual([base]);
    expect((await teamLeaders())[TEAM_A]).toBeUndefined();
  });

  it("팀장은 팀에 한 명: 새 팀장을 정하면 먼저 있던 팀장은 팀장이 아니게 된다", async (ctx) => {
    if (!up) return ctx.skip();
    const [first, second] = made.members;
    // 옛 자료처럼 팀장이 둘 적혀 있어도(가져오기로 들어온 값) 둘 다 팀장으로 센다
    await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_no = ?", [TEAM_B, second]);
    expect((await teamLeaders())[TEAM_B]?.length).toBe(2);
    // 직원 저장으로 팀장을 정하면 같은 트랜잭션에서 먼저 있던 팀장을 「팀장아님」으로 바꾼다
    const v = { neo_name: "시험1", neo_team: "", neo_subteam: TEAM_B, neo_manager: TEAM_B, neo_auth: 1, neo_mail: "" };
    const out = (await updateMember(second, await mver(second), v)).demoted;
    expect(out.map((o) => o.neo_no)).toEqual([first]);
    expect((await teamLeaders())[TEAM_B]?.map((l) => l.no)).toEqual([second]);
    // 국은 팀에서 계산해 적는다
    expect((await one<{ t: string }>("SELECT neo_team t FROM fone_member WHERE neo_no = ?", [second]))?.t).toBe("기획실");
    // 관리팀·대표 역할은 여러 명일 수 있어 건드리지 않고, 팀장 아님으로 저장하면 아무도 바뀌지 않는다
    expect((await updateMember(second, await mver(second), { ...v, neo_manager: "" }, { next: NEXT_LATER })).demoted).toEqual([]);
    expect((await teamLeaders())[TEAM_B]).toBeUndefined();
  });

  it("확인 창 목록(teamLeaders)과 저장 때 「팀장아님」으로 바뀌는 사람이 같다 (로그인 막힌 직원·빈칸 붙은 값 포함)", async (ctx) => {
    if (!up) return ctx.skip();
    const [first, second] = made.members;
    // first: 로그인이 막혔고 팀장 값이 「\t팀나 」처럼 적힌 옛 자료
    await exec("UPDATE fone_member SET neo_manager = ?, neo_auth = 0 WHERE neo_no = ?", [`\t${TEAM_B} `, first]);
    const shown = (await teamLeaders())[TEAM_B]?.map((l) => l.no) ?? [];
    expect(shown).toEqual([first]);
    const v = { neo_name: "시험1", neo_team: "", neo_subteam: TEAM_B, neo_manager: TEAM_B, neo_auth: 1, neo_mail: "" };
    const out = (await updateMember(second, await mver(second), v)).demoted;
    expect(out.map((o) => o.neo_no)).toEqual(shown);
    expect((await teamLeaders())[TEAM_B]?.map((l) => l.no)).toEqual([second]);
    await exec("UPDATE fone_member SET neo_auth = 1 WHERE neo_no = ?", [first]);
  });

  it("팀 이름 바꾸기는 탭·대소문자만 다르게 적힌 옛 값도 함께 바꾼다", async (ctx) => {
    if (!up) return ctx.skip();
    const [first] = made.members;
    await exec("UPDATE fone_member SET neo_subteam = ? WHERE neo_no = ?", [`\t${TEAM_B}`, first]);
    const n = await tx((c) => renameSubteam(TEAM_B, TEAM_A, c));
    expect(n.members).toBe(2);
    expect((await one<{ t: string }>("SELECT neo_subteam t FROM fone_member WHERE neo_no = ?", [first]))?.t).toBe(TEAM_A);
    await tx((c) => renameSubteam(TEAM_A, TEAM_B, c));
  });
});

describe("분류 이름 바꾸기 (로컬 DB)", () => {
  it("줄에 적힌 이름도 함께 바꾸되, 최종 승인된 프로젝트와 직접 적은 이름은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    made.cate1 = (await insertCate1(`${TAG}대`)).insertId;
    const cate1 = (await getCate1(made.cate1))!;
    // 화면이 읽어 둔 이름이 옛것이어도 잠근 뒤의 지금 이름을 복사해 적는다 (1차 검토 15)
    const c2 = (await insertCate2({ ...cate1, cate_title: "그사이 바뀌기 전 이름" }, `${TAG}소`, 1)).insertId;
    expect((await one<{ t: string }>("SELECT CATE_TIT t FROM REPORT_CATEGORY2 WHERE NUM = ?", [c2]))?.t).toBe(cate1.cate_title);
    const open = await newProject(`${TAG} 열림`, "2026.05.01", { confirm_ceo: "N" });
    const done = await newProject(`${TAG} 끝남`, "2026.05.01", { confirm_ceo: "Y" });
    const cols = "cate1_num, cate2_num, cate1_name, cate2_name";
    const l1 = await newLine(open, 100, cols, [made.cate1, c2, `${TAG}대`, `${TAG}소`]);
    const l2 = await newLine(done, 100, cols, [made.cate1, c2, `${TAG}대`, `${TAG}소`]);
    const l3 = await newLine(open, 100, cols, [made.cate1, c2, "손으로 적음", "손으로 적음"]);
    const name = async (id: number) => one<{ a: string; b: string }>("SELECT cate1_name a, cate2_name b FROM QUOTATION_LINE WHERE num = ?", [id]);

    expect((await renameCate1(made.cate1, verOf(await getCate1(made.cate1), CATE1_VER), `${TAG}대2`)).moved).toBe(1);
    expect((await updateCate2(c2, made.cate1, verOf(await getCate2(c2), CATE2_VER), `${TAG}소2`, 1)).moved).toBe(1);
    expect((await updateCate2(c2, made.cate1, verOf(await getCate2(c2), CATE2_VER), `${TAG}소2`, 2)).moved).toBe(0); // 순서만 바꾸면 줄은 건드리지 않는다
    expect(await name(l1)).toEqual({ a: `${TAG}대2`, b: `${TAG}소2` });
    expect(await name(l2)).toEqual({ a: `${TAG}대`, b: `${TAG}소` });
    expect(await name(l3)).toEqual({ a: "손으로 적음", b: "손으로 적음" });
    expect((await one<{ t: string }>("SELECT CATE_TIT t FROM REPORT_CATEGORY2 WHERE NUM = ?", [c2]))?.t).toBe(`${TAG}대2`);
  });
});

describe("년도 칸과 프로젝트의 해 (로컬 DB, 03·04·06)", () => {
  it("행사 시작일이 없는 프로젝트는 번호 앞 두 자리의 해에 들어간다 (목록·이월 후보)", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await newProject(`[41901] ${TAG} 행사일 없음`, null);
    await newLine(pro, 500_000);
    expect((await listCarry(2041)).some((r) => r.pro_num === pro)).toBe(true);
    expect((await listCarry(2040)).some((r) => r.pro_num === pro)).toBe(false);
    const hit = await listProjects({ gyear: "2041", search: TAG }, admin, 0, 50);
    expect(hit.list.some((p) => p.pro_num === pro)).toBe(true);
    // 프로젝트가 있는 해는 설정의 마지막 해보다 뒤라도 년도 칸에 나온다
    const years = await projectYears(2026);
    expect(years).toContain("2041");
    expect(years).toContain("2026");
    expect(years).not.toContain("2040");
    expect(await projectYears(2026, "2039")).toContain("2039");
  });

  it("법인카드 년도 칸: 사용일의 해로 거르고, 목록에는 내역이 있는 해와 올해만", async (ctx) => {
    if (!up) return ctx.skip();
    const id = (await exec("INSERT INTO CARD_USED (neo_subteam, used_name, used_reason, used_money, used_date) VALUES ('관리팀', ?, ?, 1000, '2043.02.03')", [TAG, TAG])).insertId;
    made.cards.push(id);
    const years = await cardYearOptions(admin, 2026);
    expect(years).toContain("2043");
    expect(years).toContain("2026");
    expect(years).not.toContain("2042");
    expect(await cardYearOptions(admin, 2026, "2042")).toContain("2042");
    const has = async (year?: string) => (await listCardUses({ year, user: TAG }, admin, 0, 50)).list.some((c) => c.num === id);
    expect(await has("2043")).toBe(true);
    expect(await has("2042")).toBe(false);
    expect(await has(undefined)).toBe(true);
    expect(await has("all")).toBe(true);
  });
});

describe("결재란 이름 (로컬 DB,  →)", () => {
  it("결재 기록 없이 승인된 건은 지금 역할자 이름을 짐작하지 않고 「예전 인트라넷 승인」, 새로 승인하면 실제 승인자 이름", async (ctx) => {
    if (!up) return ctx.skip();
    const pro = await newProject(`${TAG} 결재란`, "2026.05.01");
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '0', ?, '1000', ?, 'Y', 'Y', 'Y')", [pro, TAG, admin.neo_id])).insertId;
    made.pays.push(pay);
    expect(await signers(pay, { admin: true, ceo: true })).toEqual({ leader: "", admin: OLD_INTRANET_SIGN, ceo: OLD_INTRANET_SIGN });
    expect(await signers(pay)).toEqual({ leader: "", admin: "", ceo: "" });
    // 결재 기록에 실제 승인자가 있으면 그 이름
    await exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('payment', ?, ?, 'adminApprove', ?, ?, '', NOW())", [pay, pro, admin.neo_id, admin.neo_name]);
    expect(await signers(pay, { admin: true, ceo: true })).toEqual({ leader: "", admin: admin.neo_name, ceo: OLD_INTRANET_SIGN });
    await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [pay]);
  });
});

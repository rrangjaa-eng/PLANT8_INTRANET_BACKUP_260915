/**
 * 가져오기(scripts/syncMerge.ts)가 묶음마다 지난 기준·예전 인트라넷·새 인트라넷 값의 모든 조합을 바르게 가르는가,
 * 그리고 가져오는 동안 직원이 저장하면 그 저장이 남는가(실제 연결 두 개로 겹쳐 본다).
 * 로컬 MySQL 에 시험용 DB 세 개를 만들어 돌리고 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import type { PoolConnection } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { pool, tx } from "@/lib/db";
import { projectDateKeySql } from "@/lib/dates";
import { canonicalProjectDate } from "@/lib/legacyNormalize";
import { LINE_STATUS, lineStatusOf } from "@/lib/rules";
import { createTableSql } from "@/lib/schema";
import { dropFixes, dropLines, FIX_HERE } from "@/lib/syncDrop";
import { mergeAws } from "../scripts/syncMerge";

const names = { live: "__t_syncu_live", base: "__t_syncu_base", stage: "__t_syncu_new" };
const T = (d: keyof typeof names, x: string) => `\`${names[d]}\`.${x}`;
let c: PoolConnection | undefined;
let up = false;
const run = (sql: string, p: unknown[] = []) => c!.query(sql, p);
const all = async <R>(sql: string) => (await c!.query(sql))[0] as unknown as R[];
const dropAll = async () => { for (const d of Object.values(names)) await run(`DROP DATABASE IF EXISTS \`${d}\``); };
async function setup(tables: Record<string, string>) {
  await dropAll();
  for (const d of Object.keys(names) as (keyof typeof names)[]) {
    await run(`CREATE DATABASE \`${names[d]}\` DEFAULT CHARACTER SET utf8mb4`);
    for (const [t, ddl] of Object.entries(tables)) await run(`CREATE TABLE ${T(d, t)} ${ddl}`);
  }
  for (const x of ["app_sync_log", "app_project_gone", "app_cafe24_row", "app_sync_take", "app_approval_log", "app_line_order", "app_payment_due"]) await run(createTableSql(x, names.live));
}
/** 세 DB 에 같은 줄을 넣는다 */
const seed = async (t: string, values: string) => { for (const d of Object.keys(names) as (keyof typeof names)[]) await run(`INSERT INTO ${T(d, t)} VALUES ${values}`); };
const merge = (conn = c!) => mergeAws(conn, names, { originKnown: true });
const logs = () => all<{ kind: string; tbl: string; pk: string }>(`SELECT kind, tbl, pk FROM ${T("live", "app_sync_log")} ORDER BY tbl, pk, id`);

beforeAll(async () => {
  up = await dbUp();
  if (up) c = await pool().getConnection();
});
afterAll(async () => {
  if (up) await dropAll();
  c?.release();
  if (up) await pool().end();
});

type V = (string | number | null)[];
/** 값마다 [이름, 칸 값]. 이름의 첫 글자가 같으면 모양만 다른 같은 뜻이다(a 와 a2) */
type Unit = { unit: string; table: string; pk: string; ddl: string; cols: string[]; values: [string, V][] };
const UNITS: Unit[] = [
  { unit: "PO", table: "fone_project", pk: "pro_num", ddl: "po_gbn VARCHAR(45), po_number VARCHAR(45)", cols: ["po_gbn", "po_number"],
    values: [["a", ["N", "A"]], ["a2", ["Y", "A"]], ["b", ["Y", "B"]], ["c", ["N", ""]], ["c2", [null, null]], ["d", ["Y", ""]]] },
  { unit: "행사일", table: "fone_project", pk: "pro_num", ddl: "project_date VARCHAR(50), project_edate VARCHAR(20)", cols: ["project_date", "project_edate"],
    values: [["a", ["2026-4-6 ~ 2026-4-7", "2026-04-06"]], ["a2", ["2026.04.06-2026.04.07", "2026-04-06"]], ["b", ["2026.04.06-2026.04.09", "2026-04-06"]], ["c", ["2027.04.06-2027.04.07", "2027-04-06"]], ["d", ["", null]], ["e", ["미정", null]]] },
  { unit: "승인", table: "fone_project", pk: "pro_num", ddl: "confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1)", cols: ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"],
    values: [["a", [null, "", null, ""]], ["a2", ["N", "N", "N", "N"]], ["b", ["Y", "N", "N", "N"]], ["c", ["Y", "Y", "N", "N"]], ["d", ["Y", "Y", "Y", ""]], ["d2", ["Y", "Y", "Y", "N"]]] },
  { unit: "계산서", table: "fone_project", pk: "pro_num", ddl: "invoice_money VARCHAR(200), invoice_date VARCHAR(200), invoice_price INT", cols: ["invoice_money", "invoice_date", "invoice_price"],
    values: [["a", [null, null, 0]], ["a2", ['[""]', '["",""]', null]], ["b", ['["500"]', '["2026.12.01"]', 500]], ["c", ['["500"]', '["2026.12.02"]', 500]], ["d", ['["700"]', '["2026.12.01"]', 700]]] },
  { unit: "항목 금액", table: "QUOTATION_LINE", pk: "num", ddl: "quo_price INT, quo_soo INT, quo_expect INT", cols: ["quo_price", "quo_soo", "quo_expect"],
    values: [["a", [100, 1, 100]], ["b", [100, 2, 200]], ["c", [200, 1, 200]], ["d", [100, 2, 100]]] },
  { unit: "페이먼트 결재", table: "QUOTATION_PAYMENT", pk: "num", ddl: "pay_money VARCHAR(45), REQ_MANAGER VARCHAR(2), PAY_STATUS VARCHAR(2)", cols: ["pay_money", "REQ_MANAGER", "PAY_STATUS"],
    values: [["a", ["100", "", ""]], ["a2", ["100", "N", "N"]], ["b", ["100", "Y", "N"]], ["c", ["200", "N", "N"]], ["d", ["100", "N", "R"]]] },
  { unit: "한 칸", table: "fone_project", pk: "pro_num", ddl: "description VARCHAR(45)", cols: ["description"],
    values: [["a", ["가"]], ["b", ["나"]], ["c", [null]], ["d", [""]]] },
];

describe("묶음마다 지난 기준·예전 인트라넷·새 인트라넷 값의 모든 조합", () => {
  /** 규칙표. 같은 뜻인가(=)로만 가른다: 기준=예전 이면 받을 것이 없다(모양만 바뀐 것은 새 DB 가 기준 모양 그대로일 때만 따라간다) */
  const expected = (b: string, n: string, l: string): { take: "예전" | "새"; note: boolean } => {
    const m = (x: string) => x[0];
    if (m(b) === m(n)) return { take: l === b ? "예전" : "새", note: false };
    if (m(l) === m(b)) return { take: "예전", note: false }; // 예전 쪽만 고침
    return { take: "새", note: m(l) !== m(n) }; // 새 쪽도 고침: 뜻이 다르면 양쪽수정
  };
  it.for(UNITS)("$unit", async (u, ctx) => {
    if (!up) return ctx.skip();
    await setup({ [u.table]: `(${u.pk} INT PRIMARY KEY, ${u.ddl})` });
    const cases: { b: string; n: string; l: string; want: V; note: boolean }[] = [];
    const rows: Record<keyof typeof names, V[]> = { base: [], stage: [], live: [] };
    for (const [b, bv] of u.values) for (const [n, nv] of u.values) for (const [l, lv] of u.values) {
      const e = expected(b, n, l), i = cases.length + 1;
      cases.push({ b, n, l, want: e.take === "예전" ? nv : lv, note: e.note });
      rows.base.push([i, ...bv]); rows.stage.push([i, ...nv]); rows.live.push([i, ...lv]);
    }
    for (const d of Object.keys(names) as (keyof typeof names)[]) await run(`INSERT INTO ${T(d, u.table)} (${[u.pk, ...u.cols].join()}) VALUES ?`, [rows[d]]);
    await merge();
    const got = await all<Record<string, string | number | null>>(`SELECT ${u.cols.join()} FROM ${T("live", u.table)} ORDER BY ${u.pk}`);
    const noted = new Set((await logs()).filter((x) => x.kind === "양쪽수정").map((x) => Number(x.pk)));
    expect(got).toHaveLength(u.values.length ** 3);
    expect(got.map((g, i) => ({ ...cases[i], want: u.cols.map((k) => g[k]), note: noted.has(i + 1) }))).toEqual(cases);
  });
});

describe("견적 항목의 실행가와 「조정」(화면 병합과 같은 한 묶음)", () => {
  const LINE_DDL = "(num INT PRIMARY KEY, pro_num INT, card_num INT, quo_price INT, quo_execute INT, pay_status VARCHAR(45))";
  type L = { x: number; s: string | null };
  const adj = (v: L) => lineStatusOf({ pay_status: v.s, quo_execute: v.x, card_num: null }) === LINE_STATUS.adjust;
  const put = (d: keyof typeof names, rows: V[]) => run(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES ?`, [rows]);
  const details = () => all<{ pk: string; detail: string }>(`SELECT pk, detail FROM ${T("live", "app_sync_log")} WHERE tbl = 'QUOTATION_LINE' AND kind = '양쪽수정' ORDER BY pk + 0, id`);

  it("어느 쪽이 무엇을 고쳤든, 실행가를 받은 쪽의 조정 여부와 같다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup({ QUOTATION_LINE: LINE_DDL });
    const vals: L[] = [100, 200, -100].flatMap((x) => [null, "조정", "임시저장"].map((st) => ({ x, s: st })));
    const cases: { b: L; n: L; l: L }[] = [];
    for (const b of vals) for (const n of vals) for (const l of vals) cases.push({ b, n, l });
    const row = (v: L, i: number): V => [i + 1, 1, null, 10, v.x, v.s];
    await put("base", cases.map((k, i) => row(k.b, i)));
    await put("stage", cases.map((k, i) => row(k.n, i)));
    await put("live", cases.map((k, i) => row(k.l, i)));
    await merge();
    const got = await all<{ x: number; s: string | null }>(`SELECT quo_execute x, pay_status s FROM ${T("live", "QUOTATION_LINE")} ORDER BY num`);
    const noted = new Set((await details()).map((x) => Number(x.pk)));
    const bad = cases.map((k, i) => ({ i: i + 1, ...k, got: got[i] })).filter(({ i, b, n, l, got: g }) => {
      const mixed = ![n, l].some((v) => v.x === g.x && adj(v) === adj(g));
      const lost = (n.x !== b.x && g.x !== n.x) || (n.s !== b.s && g.s !== n.s); // 예전 쪽 수정을 버렸으면 기록이 있어야 한다
      const onlyOld = l.x === b.x && l.s === b.s && (g.x !== n.x || g.s !== n.s); // 예전 쪽만 고쳤으면 그대로 받는다
      return mixed || onlyOld || (lost && !noted.has(i));
    });
    expect(bad).toEqual([]);
  });

  it("양쪽이 다른 칸을 고치면 새 인트라넷 값을 두고, 그 항목 화면에 까닭을 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup({ QUOTATION_LINE: LINE_DDL });
    const same: V[] = [[1, 1, null, 10, 100, ""], [2, 1, null, 10, 100, ""], [3, 1, null, 10, 100, ""]];
    await put("base", same);
    // 1: 예전은 실행가를 200, 새 인트라넷은 「조정」을 켬. 2: 그 반대. 3: 예전은 조정, 새 인트라넷은 비고 같은 상관없는 일
    await put("stage", [[1, 1, null, 10, 200, ""], [2, 1, null, 10, 100, "조정"], [3, 1, null, 10, 100, "조정"]]);
    await put("live", [[1, 1, null, 10, 100, "조정"], [2, 1, null, 10, 200, ""], [3, 1, null, 10, 100, ""]]);
    await merge();
    expect(await all(`SELECT num, quo_execute x, pay_status s FROM ${T("live", "QUOTATION_LINE")} ORDER BY num`)).toEqual([
      { num: 1, x: 100, s: "조정" }, { num: 2, x: 200, s: "" }, { num: 3, x: 100, s: "조정" },
    ]);
    const d = await details();
    expect(d.map((x) => x.pk)).toEqual(["1", "2"]);
    const drops = d.map((x) => ({ run_at: "2026-12-29 10:05", tbl: "QUOTATION_LINE", ...x }));
    const refs = d.map((x) => ({ tbl: "QUOTATION_LINE", pk: x.pk, what: "이 항목", fix: FIX_HERE }));
    expect(dropLines(drops, refs)).toEqual([
      "2026.12.29 10:05 예전 인트라넷에서 이 항목의 「금액 칸」을 수정했지만, 이 항목의 조정 여부를 새 인트라넷 값으로 두어 함께 받지 않았습니다.",
      "2026.12.29 10:05 예전 인트라넷에서 이 항목의 「조정·항목 상태」를 수정했지만, 이 항목의 실행가를 새 인트라넷 값으로 두어 함께 받지 않았습니다.",
    ]);
    expect(dropFixes(drops, refs)).toEqual([FIX_HERE]);
  });

  it("조정이 되어 상태를 받지 않은 항목의 페이먼트 결재도 함께 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup({ QUOTATION_LINE: LINE_DDL, QUOTATION_PAYMENT: "(num INT PRIMARY KEY, pro_num INT, quo_num VARCHAR(45), REQ_MANAGER VARCHAR(2), PAY_STATUS VARCHAR(2), com_name VARCHAR(45), pay_money VARCHAR(45), pay_date VARCHAR(45))" });
    const pay = (d: keyof typeof names, rows: V[]) => run(`INSERT INTO ${T(d, "QUOTATION_PAYMENT")} (num, pro_num, quo_num, REQ_MANAGER, PAY_STATUS) VALUES ?`, [rows]);
    for (const d of ["base", "live"] as const) await pay(d, [[1, 1, "1", "N", "R"], [2, 1, "2", "N", "R"]]);
    await pay("stage", [[1, 1, "1", "N", "N"], [2, 1, "2", "N", "N"]]);
    // 예전: 반려된 두 건을 다시 올림. 새 인트라넷: 1 항목의 실행가를 마이너스로(조정)
    await put("base", [[1, 1, null, 10, 100, ""], [2, 1, null, 10, 100, ""]]);
    await put("stage", [[1, 1, null, 10, 100, "임시저장"], [2, 1, null, 10, 100, "임시저장"]]);
    await put("live", [[1, 1, null, 10, -100, ""], [2, 1, null, 10, 100, ""]]);
    await merge();
    expect(await all(`SELECT num, quo_execute x, pay_status s FROM ${T("live", "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1, x: -100, s: "" }, { num: 2, x: 100, s: "임시저장" }]);
    expect(await all(`SELECT num, PAY_STATUS s FROM ${T("live", "QUOTATION_PAYMENT")} ORDER BY num`)).toEqual([{ num: 1, s: "R" }, { num: 2, s: "N" }]);
  });
});

describe("행사일 글자 견주기", () => {
  it("SQL(projectDateKeySql)과 옛 값 정리(canonicalProjectDate)가 같은 날짜로 보는 글자가 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const texts = ["2026-4-6 ~ 2026-4-7", "2026.04.06-2026.04.07", " 2026/4/6-2026/04/7 ", "2026.4.6", "2026-04-06", "2026.04.16", "2026.04.06-", "미정", " 미정", "2026년 4월 6일", "2026.04.06-2026.04.07 예정", ""];
    const keys: string[] = [];
    for (const x of texts) keys.push((await all<{ k: string }>(`SELECT ${projectDateKeySql(pool().escape(x))} k`))[0].k);
    const same = (v: string[]) => v.map((a) => v.map((b) => a === b));
    expect(same(keys)).toEqual(same(texts.map(canonicalProjectDate)));
  });
});

describe("모양만 다른 PO", () => {
  it("삭제·번호 겹침·지운 줄 기록·대조에서도 고친 것으로 보지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup({ fone_project: "(pro_num INT PRIMARY KEY, description VARCHAR(45), po_gbn VARCHAR(45), po_number VARCHAR(45))" });
    const put = (d: keyof typeof names, n: number, gbn: string, desc = "행사") => run(`INSERT INTO ${T(d, "fone_project")} VALUES (?, ?, ?, 'KA-1')`, [n, desc, gbn]);
    // 1: 예전 쪽에서 지움, 새 쪽은 모양만 다름 → 지운다
    await put("base", 1, "N"); await put("live", 1, "Y");
    // 2: 기준에 없는 번호가 양쪽에 있고 모양만 다름 → 번호가 겹친 다른 자료가 아니다(새 쪽 모양도 그대로)
    await put("stage", 2, "N"); await put("live", 2, "Y");
    // 3: 새 쪽에서 지움, 예전 쪽은 모양만 바뀜 → 「고쳤지만 넣지 않음」이 아니다
    await put("base", 3, "N"); await put("stage", 3, "Y");
    // 4: 정말 다른 자료가 같은 번호를 씀 → 예전 인트라넷 자료로 바꾸고 기록한다
    await put("stage", 4, "N", "예전 행사"); await put("live", 4, "Y", "새 행사");
    const r = await merge();
    expect(await all(`SELECT pro_num, description, po_gbn FROM ${T("live", "fone_project")} ORDER BY pro_num`)).toEqual([
      { pro_num: 2, description: "행사", po_gbn: "Y" }, { pro_num: 4, description: "예전 행사", po_gbn: "N" }]);
    expect(await logs()).toEqual([{ kind: "번호겹침", tbl: "fone_project", pk: "4" }]);
    expect(r.differing).toBe(0);
  });
});

/** ms 안에 끝나면 그 값, 아니면 "기다림" */
const within = <R>(p: Promise<R>, ms: number) => Promise.race([p, new Promise<"기다림">((r) => setTimeout(() => r("기다림"), ms))]);
/** 가져오기가 at 에 맞는 문장을 처음 보내기 직전에 job 을 끼운다. job 이 잠겨 기다리면 0.4초 뒤 가져오기를 이어 간다. 돌려주는 값: 그때 job 이 끝났는가 */
async function mergeWhile(at: RegExp, job: () => Promise<unknown>) {
  const real = c!.query.bind(c!) as (...a: unknown[]) => Promise<unknown>;
  let saved: Promise<unknown> | undefined, first: unknown;
  const conn = new Proxy(c!, {
    get(target, key) {
      if (key === "query") return async (...a: unknown[]) => {
        const sql = typeof a[0] === "string" ? a[0] : (a[0] as { sql: string }).sql;
        if (!saved && at.test(sql)) { saved = job(); first = await within(saved.then(() => "끝남"), 400); }
        return real(...a);
      };
      const v = Reflect.get(target, key) as unknown;
      return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(target) : v;
    },
  });
  const [merged, job1] = [await Promise.allSettled([merge(conn)]), await Promise.allSettled([saved])];
  for (const r of [...merged, ...job1]) if (r.status === "rejected") throw r.reason;
  expect(saved).toBeDefined(); // 끼울 자리를 못 찾은 시험은 아무것도 확인하지 못한다
  return { first };
}
const PROJECT = "(pro_num INT PRIMARY KEY, project_name VARCHAR(100), description VARCHAR(45), po_gbn VARCHAR(45), po_number VARCHAR(45), confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1))";
const LINE = "(num INT PRIMARY KEY, pro_num INT, quo_remark VARCHAR(50), quo_price INT, quo_soo INT)";
const PAY = "(num INT PRIMARY KEY, pro_num INT, remark VARCHAR(50), pay_money VARCHAR(45), REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), REQ_CEO VARCHAR(2), PAY_STATUS VARCHAR(2))";
const TAKE = /^\s*UPDATE .*app_sync_take/s;

describe("가져오는 동안의 저장", () => {
  const base = async () => {
    await setup({ fone_project: PROJECT, QUOTATION_LINE: LINE, QUOTATION_PAYMENT: PAY });
    await seed("fone_project", "(5,'[26005] 가','설명','Y','A','N','N','N','N'),(6,'[26006] 나','설명','Y','A','N','N','N','N')");
    await seed("QUOTATION_LINE", "(1,5,'항목',100,1),(2,6,'항목',100,1)");
    await seed("QUOTATION_PAYMENT", "(1,5,'비고','100','Y','N','N','N'),(2,6,'비고','100','Y','N','N','N')");
  };
  it.for<[string, string, string, string, string]>([
    ["프로젝트의 묶음(PO)", "fone_project", "pro_num = 5", "po_gbn = 'N', po_number = ''", "po_number = 'B'"],
    ["프로젝트의 한 칸", "fone_project", "pro_num = 5", "description = '직원'", "description = '예전'"],
    ["항목의 묶음(금액)", "QUOTATION_LINE", "num = 1", "quo_price = 300", "quo_soo = 2"],
    ["항목의 한 칸", "QUOTATION_LINE", "num = 1", "quo_remark = '직원'", "quo_remark = '예전'"],
    ["페이먼트의 한 칸", "QUOTATION_PAYMENT", "num = 1", "remark = '직원'", "remark = '예전'"],
  ])("받을 것을 정한 뒤 바꾸기 전에 저장해도 직원의 값이 남는다: %s", async ([, table, where, staff, old], ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`UPDATE ${T("stage", table)} SET ${old} WHERE ${where}`);
    const { first } = await mergeWhile(TAKE, () => tx((o) => o.query(`UPDATE ${T("live", table)} SET ${staff} WHERE ${where}`)));
    expect(first).toBe("기다림");
    const cond = staff.split(", ").join(" AND ");
    expect(await all(`SELECT COUNT(*) n FROM ${T("live", table)} WHERE ${where} AND ${cond}`)).toEqual([{ n: 1 }]);
  });
  it("가져오기가 줄을 잠그기 직전에 저장한 값은 지키고 「양쪽수정」으로 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`UPDATE ${T("stage", "fone_project")} SET po_number = 'B' WHERE pro_num = 5`);
    const { first } = await mergeWhile(/fone_project.*FOR UPDATE/s, () => tx((o) => o.query(`UPDATE ${T("live", "fone_project")} SET po_gbn = 'N', po_number = '' WHERE pro_num = 5`)));
    expect(first).toBe("끝남");
    expect(await all(`SELECT po_gbn, po_number FROM ${T("live", "fone_project")} WHERE pro_num = 5`)).toEqual([{ po_gbn: "N", po_number: "" }]);
    expect(await logs()).toEqual([{ kind: "양쪽수정", tbl: "fone_project", pk: "5" }]);
  });
  it("상관없는 줄의 저장은 막지도 기다리지도 않고, 그 사이의 결재를 「예전 인트라넷에서 바뀜」으로 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`UPDATE ${T("stage", "fone_project")} SET description = '예전' WHERE pro_num = 5`);
    await run(`UPDATE ${T("stage", "QUOTATION_LINE")} SET quo_remark = '예전' WHERE num = 1`);
    // 끝에 하는 정리(없어진 페이먼트·프로젝트·항목의 기록 치우기)도 딸린 기록이 있는 줄을 기다리지 않는다
    await run(`INSERT INTO ${T("live", "app_payment_due")} (pay_num, due_date, updated_at) VALUES (2, '2026-12-30', NOW()), (9, '2026-12-30', NOW())`);
    await run(`INSERT INTO ${T("live", "app_line_order")} (num, pro_num, pos) VALUES (2, 6, 1), (9, 6, 2)`);
    // 다른 저장이 6번 프로젝트와 그 항목을 쥐고 있는 동안에도 가져오기가 끝난다
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const held = new Promise<void>((r) => (ready = r));
    const other = tx(async (o) => {
      await o.query(`SELECT 1 FROM ${T("live", "fone_project")} WHERE pro_num = 6 FOR UPDATE`);
      await o.query(`SELECT 1 FROM ${T("live", "QUOTATION_LINE")} WHERE num = 2 FOR UPDATE`);
      await o.query(`SELECT 1 FROM ${T("live", "QUOTATION_PAYMENT")} WHERE num = 2 FOR UPDATE`);
      ready();
      await gate;
    });
    await held;
    const p = merge();
    const done = await within(p, 5000);
    release();
    await Promise.all([p, other]);
    expect(done).not.toBe("기다림");
    expect(await all(`SELECT pay_num FROM ${T("live", "app_payment_due")}`)).toEqual([{ pay_num: 2 }]);
    expect(await all(`SELECT num FROM ${T("live", "app_line_order")}`)).toEqual([{ num: 2 }]);
    // 가져오는 동안 6번을 결재
    await run(`UPDATE ${T("stage", "fone_project")} SET description = '예전2' WHERE pro_num = 5`);
    await run(`UPDATE ${T("base", "fone_project")} SET description = '예전' WHERE pro_num = 5`);
    const { first } = await mergeWhile(TAKE, () => tx((o) => o.query(`UPDATE ${T("live", "fone_project")} SET confirm_manager = 'Y' WHERE pro_num = 6`)));
    expect(first).toBe("끝남");
    expect(await all(`SELECT target_num FROM ${T("live", "app_approval_log")}`)).toEqual([]);
  });
  it("번호가 다시 쓰인 항목: 순서를 정하는 저장은 가져오기가 끝나기를 기다린다(앞 항목의 순서가 남지 않게)", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (3,5,'옛 항목',1,1)`);
    await run(`INSERT INTO ${T("live", "QUOTATION_LINE")} VALUES (3,5,'새 항목',1,1)`);
    // 순서 저장(lineOrder)과 같은 차례: 프로젝트를 잠그고 지금 항목을 읽어 적는다
    let seen: unknown;
    const { first } = await mergeWhile(/^\s*UPDATE .*JOIN .*QUOTATION_LINE/s, () => tx(async (o) => {
      await o.query(`SELECT 1 FROM ${T("live", "fone_project")} WHERE pro_num = 5 FOR UPDATE`);
      [seen] = await o.query(`SELECT quo_remark FROM ${T("live", "QUOTATION_LINE")} WHERE num = 3 FOR UPDATE`);
      await o.query(`INSERT INTO ${T("live", "app_line_order")} (num, pro_num, pos) VALUES (3, 5, 1)`);
    }, undefined, { readCommitted: true }));
    expect(first).toBe("기다림");
    expect(seen).toEqual([{ quo_remark: "옛 항목" }]);
  });
});

describe("새 인트라넷에서 지운 프로젝트의 견적 항목", () => {
  const base = async () => {
    await setup({ fone_project: PROJECT, QUOTATION_LINE: LINE });
    await seed("fone_project", "(5,'[26005] 가','','N','','N','N','N','N'),(6,'[26006] 나','','N','','N','N','N','N')");
    await seed("QUOTATION_LINE", "(1,6,'항목',100,1)");
  };
  const removeProject = async (o: PoolConnection) => {
    await o.query(`SELECT 1 FROM ${T("live", "fone_project")} WHERE pro_num = 5 FOR UPDATE`);
    await o.query(`DELETE FROM ${T("live", "fone_project")} WHERE pro_num = 5`);
    await o.query(`INSERT INTO ${T("live", "app_project_gone")} (pro_num, project_name, noted_at) VALUES (5,'가',NOW())`);
  };
  const lines = () => all(`SELECT num, pro_num FROM ${T("live", "QUOTATION_LINE")} ORDER BY num`);

  it("추가된 항목은 넣지 않고, 옮긴 항목은 옮기지 않으며, 둘 다 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await tx(removeProject);
    await run(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (2,5,'추가',1,1),(3,6,'추가',1,1)`);
    await run(`UPDATE ${T("stage", "QUOTATION_LINE")} SET pro_num = 5, quo_remark = '고침' WHERE num = 1`);
    await merge();
    expect(await lines()).toEqual([{ num: 1, pro_num: 6 }, { num: 3, pro_num: 6 }]);
    expect(await all(`SELECT quo_remark FROM ${T("live", "QUOTATION_LINE")} WHERE num = 1`)).toEqual([{ quo_remark: "고침" }]);
    expect(await logs()).toEqual([{ kind: "수정안함", tbl: "QUOTATION_LINE", pk: "1" }, { kind: "수정안함", tbl: "QUOTATION_LINE", pk: "2" }]);
  });
  it("삭제가 진행 중이면 끝나기를 기다렸다가 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (2,5,'추가',1,1)`);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let ready!: () => void;
    const started = new Promise<void>((r) => (ready = r));
    const removing = tx(async (o) => { await removeProject(o); ready(); await gate; });
    await started;
    const m = merge();
    const first = await within(m, 500);
    release();
    await Promise.all([m, removing]);
    expect(first).toBe("기다림");
    expect(await lines()).toEqual([{ num: 1, pro_num: 6 }]);
  });
  it("가져오기가 먼저면 삭제가 기다린다: 이번에 들어간 항목까지 보고 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (2,5,'추가',1,1)`);
    const { first } = await mergeWhile(/^\s*INSERT INTO .*QUOTATION_LINE/s, () => tx(async (o) => {
      await removeProject(o);
      await o.query(`DELETE FROM ${T("live", "QUOTATION_LINE")} WHERE pro_num = 5`);
    }, undefined, { readCommitted: true }));
    expect(first).toBe("기다림");
    expect(await lines()).toEqual([{ num: 1, pro_num: 6 }]);
  });
  it("이번 회차에 함께 새로 온 프로젝트의 항목은 넣는다", async (ctx) => {
    if (!up) return ctx.skip();
    await base();
    await run(`INSERT INTO ${T("stage", "fone_project")} VALUES (7,'[26007] 다','','N','','N','N','N','N')`);
    await run(`INSERT INTO ${T("stage", "QUOTATION_LINE")} VALUES (2,7,'추가',1,1)`);
    await merge();
    expect(await lines()).toEqual([{ num: 1, pro_num: 6 }, { num: 2, pro_num: 7 }]);
    expect(await logs()).toEqual([]);
  });
});

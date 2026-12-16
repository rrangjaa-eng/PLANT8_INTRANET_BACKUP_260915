import { exec, nowKst, one, rows, type Db, pool } from "../db";
import { lineAmounts } from "../rules";
import { resolveCategory } from "./masters";
import { looseOf, looseSql, orderSql, sqlText, type Sort } from "../sort";

export type Line = {
  num: number;
  pro_num: number;
  cate1_num: number | null;
  cate1_name: string | null;
  cate2_num: number | null;
  cate2_name: string | null;
  // 옛 자료에는 숫자 칸이 비어(NULL) 있는 줄이 있다
  quo_price: number | null;
  quo_soo: number | null;
  quo_day: number | null;
  quo_expect: number | null;
  quo_execute: number | null;
  quo_benefit: number | null;
  quo_company: string | null;
  quo_remark: string | null;
  app_date: string | null;
  card_num: number | null;
  writeID: string | null;
  pay_status: string | null;
};

export type LineFilter = { cate1?: string; cate2?: string; company?: string };

/** 페이먼트·견적 표 머리글 정렬 */
export const LINE_SORT: Record<string, string> = {
  cate1: sqlText("cate1_name"),
  cate2: sqlText("cate2_name"),
  price: "COALESCE(quo_price, 0)",
  qty: "COALESCE(quo_soo, 0)",
  day: "COALESCE(quo_day, 0)",
  expect: "COALESCE(quo_expect, 0)",
  execute: "COALESCE(quo_execute, 0)",
  // 매출이익은 화면 어디서나 견적가 − 실행가로 보인다 (lineBenefit). 정렬도 같은 값으로
  benefit: "(COALESCE(quo_expect, 0) - COALESCE(quo_execute, 0))",
  company: sqlText("quo_company"),
  status: sqlText("pay_status"),
};

export async function listLines(proNum: number, f: LineFilter = {}, sort?: Sort) {
  const w = ["pro_num = ?"];
  const p: unknown[] = [proNum];
  if (f.cate1) {
    if (/^\d+$/.test(f.cate1)) (w.push("cate1_num = ?"), p.push(Number(f.cate1)));
    else (w.push("cate1_name = ?"), p.push(f.cate1));
  }
  if (f.cate2) {
    if (/^\d+$/.test(f.cate2)) (w.push("cate2_num = ?"), p.push(Number(f.cate2)));
    else (w.push("cate2_name = ?"), p.push(f.cate2));
  }
  if (f.company) (w.push(looseSql("quo_company")), p.push(looseOf(f.company)));
  return rows<Line>(`SELECT * FROM QUOTATION_LINE WHERE ${w.join(" AND ")} ORDER BY ${orderSql(sort, LINE_SORT, "num ASC")}`, p);
}

export const getLine = (num: number, db: Db = pool()) => one<Line>("SELECT * FROM QUOTATION_LINE WHERE num = ?", [num], db);

export const getLines = (proNum: number, nums: number[], db: Db = pool()) =>
  nums.length
    ? rows<Line>(`SELECT * FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (${nums.map(() => "?").join(",")}) ORDER BY num ASC`, [
        proNum,
        ...nums,
      ], db)
    : Promise.resolve([] as Line[]);

/** 이 프로젝트 줄에 쓰인 분류 (실행 견적 화면 거르개) */
export const usedCategories = (proNum: number) =>
  rows<{ cate1_name: string; cate2_name: string }>(
    "SELECT DISTINCT cate1_name, cate2_name FROM QUOTATION_LINE WHERE pro_num = ? AND (cate1_name <> '' OR cate2_name <> '')",
    [proNum],
  );

export type LineInput = {
  cate1: number;
  cate2: number;
  cate1_text: string;
  cate2_text: string;
  price: number;
  qty: number;
  days: number;
  execute?: number;
  company?: string;
  remark?: string;
};

async function values(v: LineInput, db: Db = pool()) {
  const c = await resolveCategory(v.cate1, v.cate2, v.cate1_text.trim(), v.cate2_text.trim(), db);
  const a = lineAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.execute });
  return { c, a };
}

export async function insertLine(proNum: number, v: LineInput, writer: string, db: Db = pool()): Promise<number> {
  const { c, a } = await values(v, db);
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate2_num, cate2_name, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, '페이먼트등록')`,
    [
      proNum, v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, nowKst(),
    ],
    db,
  );
  return r.insertId;
}

/**
 * 옛 줄 가운데는 저장된 견적가·매출이익이 계산식과 다른 것이 있다(승인이 끝난 값이라 그대로 둔다).
 * 단가·수량·일수를 건드리지 않았으면 저장된 견적가를, 실행가도 그대로면 저장된 매출이익을 그대로 둔다.
 */
function keepStored(cur: Line | undefined, a: ReturnType<typeof lineAmounts>) {
  if (!cur) return a;
  if (a.price !== Number(cur.quo_price ?? 0) || a.qty !== Number(cur.quo_soo ?? 0) || a.days !== Number(cur.quo_day ?? 0)) return a;
  const expect = cur.quo_expect === null ? a.expect : Number(cur.quo_expect);
  const benefit = a.execute === Number(cur.quo_execute ?? 0) && cur.quo_benefit !== null ? Number(cur.quo_benefit) : expect - a.execute;
  return { ...a, expect, benefit };
}

export async function updateLine(num: number, v: LineInput, writer: string, db: Db = pool()) {
  const { c, a: calc } = await values(v, db);
  const a = keepStored(await getLine(num, db), calc);
  await exec(
    `UPDATE QUOTATION_LINE SET cate1_num=?, cate1_name=?, cate2_num=?, cate2_name=?, quo_price=?, quo_soo=?, quo_day=?,
       quo_expect=?, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark=?, writeID=? WHERE num = ?`,
    [
      v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, num,
    ],
    db,
  );
}

/** 표에서 바로 고치기: 분류는 그대로 두고 금액·업체·비고만 바꾼다 */
export async function updateLineCells(
  num: number,
  v: { price: number; qty: number; days: number; execute: number; company: string; remark: string },
  writer: string,
  db: Db = pool(),
) {
  const a = keepStored(await getLine(num, db), lineAmounts(v));
  await exec(
    `UPDATE QUOTATION_LINE SET quo_price=?, quo_soo=?, quo_day=?, quo_expect=?, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark=?, writeID=?
     WHERE num = ?`,
    [a.price, a.qty, a.days, a.expect, a.execute, a.benefit, v.company.trim(), v.remark.trim(), writer, num],
    db,
  );
}

/** 줄 내용 지문에 쓰는 칸 (두 사람이 같은 줄을 고칠 때 덮어쓰기 막기) */
export const LINE_VER = ["cate1_num", "cate1_name", "cate2_num", "cate2_name", "quo_price", "quo_soo", "quo_day", "quo_execute", "quo_company", "quo_remark", "pay_status"];

/** 업체명만 고친다 (승인이 끝난 프로젝트의 줄). 화면에서 본 업체명(was)이 그사이 바뀌었으면 false */
export async function fixLineCompany(num: number, was: string, company: string, writer: string): Promise<boolean> {
  const r = await exec(
    "UPDATE QUOTATION_LINE SET quo_company = ?, writeID = ? WHERE num = ? AND TRIM(COALESCE(quo_company, '')) = ?",
    [company, writer, num, was.trim()],
  );
  return r.affectedRows > 0;
}

export const deleteLine = (num: number, db: Db = pool()) => exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [num], db);

export async function setLineStatus(proNum: number, nums: number[], status: string, db: Db = pool()) {
  if (!nums.length) return;
  await exec(
    `UPDATE QUOTATION_LINE SET pay_status = ? WHERE pro_num = ? AND num IN (${nums.map(() => "?").join(",")})`,
    [status, proNum, ...nums],
    db,
  );
}

export async function lineSums(proNum: number) {
  const r = await one<{ expect: number; execute: number }>(
    "SELECT COALESCE(SUM(quo_expect),0) expect, COALESCE(SUM(quo_execute),0) execute FROM QUOTATION_LINE WHERE pro_num = ?",
    [proNum],
  );
  return { expect: Number(r?.expect ?? 0), execute: Number(r?.execute ?? 0) };
}

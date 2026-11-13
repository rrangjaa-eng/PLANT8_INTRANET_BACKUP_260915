import { exec, nowKst, one, rows, type Db, pool } from "../db";
import { lineAmounts } from "../rules";
import { resolveCategory } from "./masters";

export type Line = {
  num: number;
  pro_num: number;
  cate1_num: number | null;
  cate1_name: string | null;
  cate2_num: number | null;
  cate2_name: string | null;
  quo_price: number;
  quo_soo: number;
  quo_day: number;
  quo_expect: number;
  quo_execute: number;
  quo_benefit: number;
  quo_company: string | null;
  quo_remark: string | null;
  app_date: string | null;
  card_num: number | null;
  writeID: string | null;
  pay_status: string | null;
};

export type LineFilter = { cate1?: string; cate2?: string; company?: string };

export async function listLines(proNum: number, f: LineFilter = {}) {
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
  if (f.company) (w.push("quo_company LIKE ?"), p.push(`%${f.company}%`));
  return rows<Line>(`SELECT * FROM QUOTATION_LINE WHERE ${w.join(" AND ")} ORDER BY num DESC`, p);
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
  price: unknown;
  qty: unknown;
  days: unknown;
  execute?: unknown;
  company?: string;
  remark?: string;
};

async function values(v: LineInput) {
  const c = await resolveCategory(v.cate1, v.cate2, v.cate1_text.trim(), v.cate2_text.trim());
  const a = lineAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.execute });
  return { c, a };
}

export async function insertLine(proNum: number, v: LineInput, writer: string): Promise<number> {
  const { c, a } = await values(v);
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate2_num, cate2_name, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, '페이먼트등록')`,
    [
      proNum, v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, nowKst(),
    ],
  );
  return r.insertId;
}

export async function updateLine(num: number, v: LineInput, writer: string) {
  const { c, a } = await values(v);
  await exec(
    `UPDATE QUOTATION_LINE SET cate1_num=?, cate1_name=?, cate2_num=?, cate2_name=?, quo_price=?, quo_soo=?, quo_day=?,
       quo_expect=?, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark=?, writeID=? WHERE num = ?`,
    [
      v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, num,
    ],
  );
}

export const deleteLine = (num: number) => exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [num]);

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

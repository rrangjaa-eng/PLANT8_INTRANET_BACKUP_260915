import { audit } from "../audit";
import { exec, nowKst, one, rows, type Db } from "../db";
import { yes } from "../flags";
import { amountMatchSql } from "../paymentTables";
import type { Member } from "../roles";
import { adjustPickedSql, adjustStatusOf, cardLineSql, lineAmounts, lineSumSql, lineTotals, projectLocked, type ProjectFlags } from "../rules";
import { getLine, lineTitle } from "./lines";

/**
 * 완료 승인으로 잠긴 프로젝트의 실행가를 실제로 지급하는 금액에 맞춘다 (2027-01-01 사용자 결정. 「조정 항목은 관리팀만 넣는다」의 예외).
 * 잠긴 뒤에는 항목의 실행가를 고칠 수 없어, 반려 뒤 금액을 고쳐 다시 승인한 페이먼트가 있으면 실행금액과 매출이익이 지급한 금액과 달랐다.
 * 대표 최종 승인과 같은 트랜잭션에서 모자라거나 남는 만큼만 조정 항목 하나로 넣는다. 부르는 곳은 projects.logApproval 하나다.
 *  - 견주는 금액은 지급 금액이 아니라 공급가다: 실행가는 부가세를 더하거나 원천징수를 빼기 전 금액이다
 *  - 이 페이먼트의 조정이 이미 있으면(비고에 그 P.NO. 관리팀이 직접 넣은 것도) 그만큼 빼고 차이만 넣는다: 다시 승인해도 겹치지 않는다
 *  - 반려된 동안에는 그대로 두고, 다시 승인될 때 맞춘다. 페이먼트를 삭제하면 넣었던 만큼 되돌린다
 *  - 모르면 넣지 않는다: 확정한 공급가가 없는 예전 페이먼트, 묶인 항목이 삭제된 페이먼트
 */
export const adjustReason = (payNum: number) => `P.NO ${payNum} 금액 정정`;
/** 조정 항목의 비고가 가리키는 페이먼트 번호. 여럿이 적혀 있으면 첫 번호로 본다(같은 조정을 두 번 빼지 않게) */
export const adjustedPay = (remark: string | null | undefined): number | null => Number(/P\.?\s*NO\.?\s*(\d+)/i.exec(remark ?? "")?.[1]) || null;

const marks = (n: number[]) => n.map(() => "?").join(",");

/** 항목을 함께 담은 페이먼트 모두(자신 포함)와 그 항목들. 예전 자료에는 한 항목을 여러 페이먼트로 나눠 지급한 것이 있다 */
async function together(payNum: number, c: Db): Promise<{ pays: number[]; lines: number[] }> {
  let pays = [payNum], lines: number[] = [];
  for (;;) {
    lines = (await rows<{ n: number }>(`SELECT DISTINCT line_num n FROM app_payment_line WHERE pay_num IN (${marks(pays)}) ORDER BY n`, pays, c)).map((r) => Number(r.n));
    if (!lines.length) return { pays, lines };
    const more = (await rows<{ n: number }>(`SELECT DISTINCT pay_num n FROM app_payment_line WHERE line_num IN (${marks(lines)}) ORDER BY n`, lines, c)).map((r) => Number(r.n));
    if (more.length <= pays.length) return { pays, lines };
    pays = more;
  }
}

/** 실행가를 더 넣어야 할 금액과, 분류·업체를 베낄 항목. 넣을 것이 없거나 알 수 없으면 null. 프로젝트·항목·페이먼트는 부른 쪽이 잠갔다 */
async function gapOf(payNum: number, proNum: number, c: Db): Promise<{ gap: number; like: number } | null> {
  const project = await one<ProjectFlags>("SELECT confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo FROM fone_project WHERE pro_num = ?", [proNum], c);
  if (!project) return null;
  const { pays, lines } = await together(payNum, c);
  const had = (await rows<{ num: number; quo_execute: unknown; quo_remark: string | null }>(
    `SELECT num, quo_execute, quo_remark FROM QUOTATION_LINE WHERE pro_num = ? AND ${adjustPickedSql()} ORDER BY num`, [proNum], c)).filter((l) => pays.includes(adjustedPay(l.quo_remark) ?? 0));
  if (!projectLocked(project) && !had.length) return null;
  const done = lineTotals(had).execute;
  const list = await rows<{ num: number; REQ_CEO: string | null; supply: number | null }>(
    `SELECT Q.num, Q.REQ_CEO, (SELECT X.supply FROM app_payment_amount X WHERE X.pay_num = Q.num AND ${amountMatchSql("X", "Q")}) supply FROM QUOTATION_PAYMENT Q WHERE Q.num IN (${marks(pays)})`, pays, c);
  // 삭제한 페이먼트: 지급이 없어졌으니 넣었던 조정을 되돌린다
  if (!list.some((p) => Number(p.num) === payNum)) return done ? { gap: -done, like: Number(had[0].num) } : null;
  if (!lines.length || list.some((p) => !yes(p.REQ_CEO) || p.supply === null)) return null;
  const sum = await one<{ n: number; e: number }>(`SELECT COUNT(*) n, ${lineSumSql("quo_execute")} e FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (${marks(lines)}) AND NOT ${cardLineSql()}`, [proNum, ...lines], c);
  if (Number(sum!.n) !== lines.length) return null;
  const gap = list.reduce((s, p) => s + Number(p.supply), 0) - Number(sum!.e) - done;
  return Math.abs(gap) > 1 ? { gap, like: lines[0] } : null; // 1원은 반올림으로 본다(payAmount.payGap 과 같다)
}

export async function settleExecGap(payNum: number, proNum: number, actor: Member, c: Db): Promise<number> {
  const x = await gapOf(payNum, proNum, c);
  if (!x) return 0;
  const a = lineAmounts({ price: 0, qty: 1, days: 1, execute: x.gap });
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     SELECT pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, ?, ?, ?, ?, ?, ?, quo_company, ?, ?, ?, ? FROM QUOTATION_LINE WHERE num = ?`,
    [a.price, a.qty, a.days, a.expect, a.execute, a.benefit, adjustReason(payNum), actor.neo_id, nowKst(), adjustStatusOf(true, a.execute), x.like], c);
  const made = await getLine(r.insertId, c);
  await audit(actor, { kind: "line", action: "추가", num: r.insertId, pro: proNum, title: lineTitle(made), after: made, note: `P.NO ${payNum}의 금액이 실행가와 달라 자동으로 추가한 조정 항목` }, c);
  return x.gap;
}

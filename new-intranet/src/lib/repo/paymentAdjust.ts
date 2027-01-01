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
 * 대표 최종 승인과 같은 트랜잭션에서 모자라거나 남는 만큼만 조정 항목 하나로 넣는다. 넣는 일은 projects.logApproval, 되돌리는 일은 payments.deletePayment 만 부른다.
 *  - 견주는 금액은 지급 금액이 아니라 공급가다: 실행가는 부가세를 더하거나 원천징수를 빼기 전 금액이다
 *  - 시스템이 넣은 조정은 app_line_auto 표로 알아본다(비고의 글로 짐작하지 않는다)
 *  - 잠긴 프로젝트: 그 P.NO의 조정이 이미 있으면(관리팀이 비고에 P.NO를 적어 직접 넣은 것도) 그만큼 빼고 차이만 넣는다: 다시 승인해도 겹치지 않는다
 *  - 잠기지 않은(승인 취소된) 프로젝트: 시스템이 넣은 조정의 합이 남아 있을 때만 맞춘다. 상쇄돼 0이거나 사람이 넣은 환불만 있으면 아무것도 넣지 않는다
 *  - 시스템이 넣은 금액을 표에 적어 둔다: 그 뒤 사람이 항목을 고치면 적어 둔 금액까지만 시스템 것이고, 더 적은 것은 사람이 넣은 것이다(systemPart)
 *  - 반려된 동안에는 그대로 두고, 다시 승인될 때 맞춘다. 페이먼트를 삭제하면 시스템이 넣은 만큼만 되돌린다(undoExecGap)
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

/** 항목의 지금 금액 가운데 시스템이 넣은 몫. 사람이 더 적은 것(−50,000 → −250,000)은 사람 것, 줄이거나 0으로 바꾼 것은 남은 만큼만 */
export const systemPart = (put: number, now: number) => (put < 0 ? Math.min(0, Math.max(put, now)) : Math.max(0, Math.min(put, now)));
type Adjust = { num: number; /** 이 페이먼트들 때문에 넣은 금액(시스템 + 비고에 P.NO를 적은 사람) */ quo_execute: number; /** 그 가운데 시스템이 넣은 몫과 페이먼트 번호 */ sys: number; auto: number | null };
/** 이 페이먼트들 때문에 넣은 조정 항목. 시스템이 넣은 것은 표로, 사람이 넣은 것은 비고의 P.NO로 찾는다 */
const adjustsOf = async (pays: number[], proNum: number, c: Db): Promise<Adjust[]> =>
  (await rows<{ num: number; quo_execute: unknown; quo_remark: string | null; auto: number | null; put: unknown }>(
    `SELECT Q.num, Q.quo_execute, Q.quo_remark, A.pay_num auto, A.amount put FROM QUOTATION_LINE Q LEFT JOIN app_line_auto A ON A.num = Q.num
     WHERE Q.pro_num = ? AND ${adjustPickedSql("Q.")} ORDER BY Q.num`, [proNum], c))
    .map((l): Adjust => {
      const now = lineTotals([l]).execute, all = l.auto === null ? 0 : systemPart(Number(l.put), now), mine = l.auto !== null && pays.includes(Number(l.auto));
      const sys = mine ? all : 0, by = pays.includes(adjustedPay(l.quo_remark) ?? 0) ? now - all : 0;
      return { num: l.num, quo_execute: sys + by, sys, auto: mine ? Number(l.auto) : null };
    })
    .filter((l) => l.auto || l.quo_execute);

/** 실행가를 더 넣어야 할 금액과, 분류·업체를 베낄 항목. 넣을 것이 없거나 알 수 없으면 null. 프로젝트·항목·페이먼트는 부른 쪽이 잠갔다 */
async function gapOf(payNum: number, proNum: number, c: Db): Promise<{ gap: number; like: number } | null> {
  const project = await one<ProjectFlags>("SELECT confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo FROM fone_project WHERE pro_num = ?", [proNum], c);
  if (!project) return null;
  const { pays, lines } = await together(payNum, c);
  const had = await adjustsOf(pays, proNum, c);
  if (!projectLocked(project) && !had.reduce((s, l) => s + l.sys, 0)) return null;
  const list = await rows<{ num: number; REQ_CEO: string | null; supply: number | null }>(
    `SELECT Q.num, Q.REQ_CEO, (SELECT X.supply FROM app_payment_amount X WHERE X.pay_num = Q.num AND ${amountMatchSql("X", "Q")}) supply FROM QUOTATION_PAYMENT Q WHERE Q.num IN (${marks(pays)})`, pays, c);
  if (!lines.length || list.length !== pays.length || list.some((p) => !yes(p.REQ_CEO) || p.supply === null)) return null;
  const sum = await one<{ n: number; e: number }>(`SELECT COUNT(*) n, ${lineSumSql("quo_execute")} e FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (${marks(lines)}) AND NOT ${cardLineSql()}`, [proNum, ...lines], c);
  if (Number(sum!.n) !== lines.length) return null;
  const gap = list.reduce((s, p) => s + Number(p.supply), 0) - Number(sum!.e) - lineTotals(had).execute;
  return Math.abs(gap) > 1 ? { gap, like: lines[0] } : null; // 1원은 반올림으로 본다(payAmount.payGap 과 같다)
}

/** 시스템 조정 항목 하나를 넣는다. 분류·업체는 like 항목에서 베낀다. 조정 항목을 시스템이 만드는 곳은 여기 하나다 */
async function addAuto(x: { payNum: number; proNum: number; execute: number; like: number; note: string }, actor: Member, c: Db) {
  const a = lineAmounts({ price: 0, qty: 1, days: 1, execute: x.execute });
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     SELECT pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, ?, ?, ?, ?, ?, ?, quo_company, ?, ?, ?, ? FROM QUOTATION_LINE WHERE num = ?`,
    [a.price, a.qty, a.days, a.expect, a.execute, a.benefit, adjustReason(x.payNum), actor.neo_id, nowKst(), adjustStatusOf(true, a.execute), x.like], c);
  await exec("INSERT INTO app_line_auto (num, pay_num, amount) VALUES (?, ?, ?)", [r.insertId, x.payNum, a.execute], c);
  const made = await getLine(r.insertId, c);
  await audit(actor, { kind: "line", action: "추가", num: r.insertId, pro: x.proNum, title: lineTitle(made), after: made, note: x.note }, c);
}

/** 대표 최종 승인 뒤: 지급하는 금액과 실행가의 차이를 조정 항목으로 넣는다 */
export async function settleExecGap(payNum: number, proNum: number, actor: Member, c: Db) {
  const x = await gapOf(payNum, proNum, c);
  if (x) await addAuto({ payNum, proNum, execute: x.gap, like: x.like, note: `P.NO ${payNum}의 금액이 실행가와 달라 자동으로 추가한 조정 항목` }, actor, c);
}

/**
 * 페이먼트를 삭제하기 바로 앞: 시스템이 넣은 조정을 같은 금액만큼 되돌린다. 사람이 넣은 조정은 그대로 둔다.
 * 지우고 나면 어느 페이먼트와 항목을 함께 담았는지 알 수 없어, 지우기 전에 부른다. 나눠 지급한 건은 어느 쪽을 지워도 함께 넣은 조정이 되돌아간다.
 * 반환: 실행금액이 달라진 만큼(삭제 안내에 적는다)
 */
export async function undoExecGap(payNum: number, proNum: number, actor: Member, c: Db): Promise<number> {
  const { pays } = await together(payNum, c);
  let undone = 0;
  const auto = (await adjustsOf(pays, proNum, c)).filter((l) => l.auto);
  for (const of of [...new Set(auto.map((l) => l.auto!))].sort((a, b) => a - b)) {
    const mine = auto.filter((l) => l.auto === of), sum = mine.reduce((s, l) => s + l.sys, 0);
    if (!sum) continue;
    await addAuto({ payNum: of, proNum, execute: -sum, like: Number(mine.at(-1)!.num), note: `P.NO ${payNum} 삭제로 되돌린 조정 항목` }, actor, c);
    undone -= sum;
  }
  return undone;
}

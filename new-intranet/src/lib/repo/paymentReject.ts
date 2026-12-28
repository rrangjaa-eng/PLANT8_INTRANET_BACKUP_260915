import { exec, one, pool, rows, type Db } from "../db";
import { showDate } from "../dates";
import { won } from "../money";
import { lastRejectOf } from "../rules";
import { getLines } from "./lines";
import { parts } from "./paymentAudit";
import type { Payment } from "./payments";

/**
 * 「반려 뒤 바뀐 것」(여러 명이 쓸 때 보고서 11번): 반려할 때의 내용을 app_payment_reject 에 적어 두고, 다시 올라오면 결재 화면이 지금과 견준다.
 * 대표 승인까지 끝나면 지운다. 보이기만 하고 승인을 막지 않는다.
 */
const SNAP_LABEL: Record<string, string> = {
  company: "업체명", money: "지급 금액", tax: "세금 구분", supply: "공급가", taxAmount: "세액",
  name: "업체 담당자", phone: "연락처", account: "입금 계좌", date: "지급희망일", reason: "지급희망일 사유", remark: "세부사항",
};
type Snap = { v: Record<string, string>; lines: Record<string, { name: string; execute: string }> };

async function snapOf(p: Payment, db: Db): Promise<Snap> {
  const [supply = "", taxAmount = ""] = parts(p.body_amount);
  const account = parts(p.body_account).filter(Boolean).join(" ") || (p.pay_account ?? "").trim();
  const t = (x: string | null) => (x ?? "").trim();
  const lines: Snap["lines"] = {};
  for (const l of await getLines(p.pro_num, p.line_nums, db)) lines[l.num] = { name: `${l.cate1_name ?? ""} / ${l.cate2_name ?? ""}`, execute: won(l.quo_execute ?? 0) };
  return {
    v: {
      company: t(p.com_name), money: won(p.pay_money ?? ""), tax: t(p.tax), supply: supply && won(supply), taxAmount: taxAmount && won(taxAmount),
      name: t(p.pay_name), phone: t(p.pay_phone), account, date: showDate(p.pay_date), reason: parts(p.body_reason)[0] ?? "", remark: t(p.remark),
    },
    lines,
  };
}

/** 반려하는 트랜잭션 안에서, 반려 기록을 남긴 바로 뒤에 그때 내용을 적어 둔다 (전에 적은 것은 바꾼다). rejected_at 은 그 반려 기록의 때와 같다: 어느 반려의 사본인지 이것으로 안다 */
export async function keepRejected(p: Payment, db: Db) {
  await exec(
    `REPLACE INTO app_payment_reject (pay_num, snap, rejected_at)
     SELECT target_num, ?, created_at FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id DESC LIMIT 1`,
    [JSON.stringify(await snapOf(p, db)), p.num],
    db,
  );
}
export const dropRejected = (num: number, db: Db) => exec("DELETE FROM app_payment_reject WHERE pay_num = ?", [num], db);

export type Changed = { label: string; before: string; after: string };
/** 마지막 반려 때와 지금이 다른 칸. 반려한 적이 없거나, 사본이 마지막 반려(반려 안내와 같은 규칙: rules.lastRejectOf)의 것이 아니면 null. 바뀐 것이 없으면 빈 배열 */
export async function changedSinceReject(p: Payment, db: Db = pool()): Promise<Changed[] | null> {
  const r = await one<{ snap: string; rejected_at: string }>("SELECT snap, rejected_at FROM app_payment_reject WHERE pay_num = ?", [p.num], db);
  if (!r) return null;
  const log = await rows<{ action: string; reason: string | null; created_at: string }>(
    "SELECT action, reason, created_at FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id ASC", [p.num], db);
  if (String(lastRejectOf(log)?.created_at) !== String(r.rejected_at)) return null;
  const was = JSON.parse(r.snap) as Snap;
  const now = await snapOf(p, db);
  const out: Changed[] = [];
  for (const [k, label] of Object.entries(SNAP_LABEL))
    if ((was.v[k] ?? "") !== (now.v[k] ?? "")) out.push({ label, before: was.v[k] ?? "", after: now.v[k] ?? "" });
  for (const n of new Set([...Object.keys(was.lines), ...Object.keys(now.lines)])) {
    const b = was.lines[n], a = now.lines[n];
    if (b?.execute !== a?.execute) out.push({ label: `실행가 (${(a ?? b).name})`, before: b?.execute ?? "", after: a?.execute ?? "항목 지워짐" });
    else if (b && a && b.name !== a.name) out.push({ label: "항목 분류", before: b.name, after: a.name });
  }
  return out;
}

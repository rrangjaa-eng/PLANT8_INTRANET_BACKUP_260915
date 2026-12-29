import { pool, rows, type Db } from "../db";
import { addDaysIso, kstTodayIso, showDate } from "../dates";
import { isAccountKey, LIVE_SAVES } from "../audit";
import { parseDetail } from "../auditLabels";
import { sqlMoney, toInt } from "../money";
import { nameKey, sameName, teamName, type Member } from "../roles";
import { teamNameSql } from "../roleSql";
import { isRequestSql } from "../round";
import { paymentStage } from "../rules";
import { DUE_WITH_APPROVAL } from "./paymentAudit";
import { changedSinceRejects } from "./paymentReject";
import { getPayments, visiblePaymentNums, type Payment } from "./payments";

/**
 * 결재 화면이 결재자·등록자에게 알려 주는 것들(여러 명이 쓸 때 보고서 6·14·25번. 11번 「반려 뒤 바뀐 것」은 paymentReject.ts). 모두 보이기만 하고 승인을 막지 않는다.
 *  - 지급예정일·업체 계좌가 바뀜: 따로 적지 않고 변경 기록(app_audit_log)에서 읽는다
 *  - 같은 업체·금액이 다른 건에도 있음
 * 규칙은 여러 건을 한 번에 읽는 함수 하나씩이다: 요청서 화면은 한 건으로, 목록(listSigns)은 보이는 건 모두로 부른다.
 */

/** 지급예정일이 바뀐 것을 담당자에게 보이는 날 수, 업체 계좌가 바뀐 것을 결재자에게 보이는 날 수 */
export const DUE_NOTE_DAYS = 7;
export const ACCOUNT_NOTE_DAYS = 30;

/* ───── 변경 기록에서 읽는 것 ───── */

type Logged = { target_num: number; actor_name: string | null; actor_id: string; created_at: string; action: string; detail: string | null };
const marks = (n: number) => Array(n).fill("?").join(",");
// 잘린 옛 기록은 빈 것으로 읽는다(parseDetail): 읽을 수 없으면 보이지 않는다
const changesOf = (detail: string | null): Record<string, [string, string]> => parseDetail(detail).changes ?? {};
const noteOf = (detail: string | null) => parseDetail(detail).note;
/** DB 되살리기로 사라진 저장은 지금 자료에 없으므로 뺀다(LIVE_SAVES) */
const recentEdits = (kind: "payment" | "partner", nums: number[], days: number, today: string, db: Db, added = false) =>
  rows<Logged>(
    `SELECT target_num, actor_name, actor_id, created_at, action, detail FROM app_audit_log
      WHERE kind = ? AND action IN ('수정'${added ? ", '추가'" : ""}) AND target_num IN (${marks(nums.length)}) AND created_at >= ? AND ${LIVE_SAVES.sql} ORDER BY id DESC`,
    [kind, ...nums, addDaysIso(today, -days), ...LIVE_SAVES.params],
    db,
  );

/** 지급예정일을 바꾼 기록을 적는 곳은 paymentAudit 하나 */
export { auditDue } from "./paymentAudit";

/** before: 보이는 기간의 처음 날짜 */
export type DueChange = { before: string; after: string; at: string };
/**
 * 최근(DUE_NOTE_DAYS)에 바뀐 지급예정일: 페이먼트 번호 → 그 기간의 처음 날짜·지금 날짜. 여러 번 바뀌었어도 처음과 지금만 견준다:
 * 되돌아왔으면 바뀐 것이 아니고, 지웠다 다시 적은 것(반려 뒤 다시 올라온 건 포함)은 한 번 바뀐 것이다. 처음 적은 것(전이 빈 값)은 바뀐 것이 아니다.
 * 마지막 기록이 지금 날짜와 맞지 않으면 뺀다. 반려·요청 취소로 지워져 비어 있는 동안도 뺀다.
 */
export async function dueChanges(pays: { num: number; due_date: string | null }[], today = kstTodayIso(), db: Db = pool()): Promise<Map<number, DueChange>> {
  const out = new Map<number, DueChange>();
  if (!pays.length) return out;
  const now = new Map(pays.map((p) => [Number(p.num), showDate(p.due_date)]));
  const cleared = new Set<number>();
  for (const l of (await recentEdits("payment", pays.map((p) => p.num), DUE_NOTE_DAYS, today, db)).reverse()) {
    const n = Number(l.target_num), c = changesOf(l.detail).pay_due;
    if (!c) continue;
    out.set(n, { before: out.get(n)?.before || c[0] || c[1], after: c[1], at: l.created_at });
    const note = noteOf(l.detail);
    if (!c[1] && note && note !== DUE_WITH_APPROVAL) cleared.add(n);
    else cleared.delete(n);
  }
  for (const [n, x] of out) if (x.after !== now.get(n) || x.before === x.after || cleared.has(n)) out.delete(n);
  return out;
}

/** kind: account 등록 계좌를 고침, added 업체를 (지우고) 새로 등록, renamed 다른 업체의 이름을 이 업체명으로 바꿈(before = 예전 이름) */
export type AccountEdit = { kind: "account" | "added" | "renamed"; who: string; at: string; before: string; after: string };
/**
 * 이 업체명들로 돈을 보낼 등록 계좌가 최근(ACCOUNT_NOTE_DAYS)에 누구 손으로 달라졌나(열쇠는 roles.nameKey). 같은 이름의 업체가 여럿이면 모두 본다. 계좌번호는 기록에 가려진 대로(끝 4자리).
 * 계좌 칸을 고친 것만 보면, 업체를 지우고 다시 등록하거나 다른 업체의 이름을 바꿔 계좌를 갈아 끼운 것은 보이지 않는다.
 * 그 두 가지는 이 업체명으로 그때보다 먼저 만든 페이먼트가 있던 때만 알린다(처음 거래하는 업체의 등록은 늘 있는 일이다). 같은 날이라도 시각으로 견준다.
 */
export async function accountEdits(companies: (string | null)[], today = kstTodayIso(), db: Db = pool()): Promise<Map<string, AccountEdit>> {
  const out = new Map<string, AccountEdit>();
  const names = new Map(companies.filter((c) => teamName(c)).map((c) => [nameKey(c), teamName(c)]));
  if (!names.size) return out;
  const partners = (await rows<{ num: number; company: string }>(`SELECT num, company FROM fone_partners WHERE ${teamNameSql("company")} IN (${marks(names.size)})`, [...names.values()], db))
    .filter((x) => names.has(nameKey(x.company)));
  if (!partners.length) return out;
  const edits = await recentEdits("partner", partners.map((x) => x.num), ACCOUNT_NOTE_DAYS, today, db, true);
  if (!edits.length) return out;
  const keyOf = new Map(partners.map((x) => [Number(x.num), nameKey(x.company)]));
  const first = await firstPaidAt([...new Set(edits.map((l) => names.get(keyOf.get(Number(l.target_num))!)!))], db);
  for (const l of edits) {
    const k = keyOf.get(Number(l.target_num))!;
    if (out.has(k)) continue;
    const c = changesOf(l.detail), by = { who: l.actor_name || l.actor_id, at: l.created_at };
    const hit = Object.entries(c).find(([x]) => isAccountKey(x));
    const renamed = l.action === "수정" && c.company && sameName(c.company[1], k) && !sameName(c.company[0], k);
    const paidBefore = first.has(k) && first.get(k)! < String(l.created_at);
    if ((renamed || l.action === "추가") && paidBefore) out.set(k, { ...by, kind: renamed ? "renamed" : "added", before: renamed ? c.company[0] : "", after: "" });
    else if (l.action === "수정" && hit) out.set(k, { ...by, kind: "account", before: hit[1][0], after: hit[1][1] });
  }
  return out;
}
export const accountEdited = async (company: string, today = kstTodayIso(), db: Db = pool()): Promise<AccountEdit | null> =>
  (await accountEdits([company], today, db)).get(nameKey(company)) ?? null;

/** 업체명마다 첫 페이먼트를 만든 때 */
const firstPaidAt = async (companies: string[], db: Db) =>
  new Map((await rows<{ k: string; at: string | null }>(
    `SELECT ${teamNameSql("A.com_name")} k, MIN(A.app_date) at FROM QUOTATION_PAYMENT A WHERE ${teamNameSql("A.com_name")} IN (${marks(companies.length)}) GROUP BY k`, companies, db))
    .flatMap((x) => (x.at ? [[nameKey(x.k), String(x.at)] as const] : [])));

/* ───── 같은 업체·금액 ───── */

/** list: 볼 수 있는 건 모두(새것부터, 몇 개를 보일지는 화면이 정한다), hidden: 볼 수 없는 건 수 */
export type SameMoney = { list: { num: number; project_name: string | null; app_date: string | null }[]; hidden: number };
type Money = Pick<Payment, "num" | "com_name" | "pay_money">;
/**
 * 업체와 지급 금액이 같은 다른 페이먼트의 번호(승인요청 전·반려된 것 포함). 나눠 낸 것일 수도 있어 막지 않고 보이기만 한다.
 * 최근 1년에 만들었거나 승인요청한 것만(매달 같은 금액을 내는 업체의 옛 건이 쌓여 표시가 뜻을 잃지 않게. 오래 임시저장했다 최근에 올린 건은 든다).
 */
async function sameMoneyNums(pays: Money[], today: string, db: Db): Promise<Map<number, number[]>> {
  const list = pays.filter((p) => teamName(p.com_name) && toInt(p.pay_money));
  if (!list.length) return new Map();
  const names = [...new Set(list.map((p) => teamName(p.com_name)))], sums = [...new Set(list.map((p) => toInt(p.pay_money)))], from = addDaysIso(today, -365);
  const keyOf = (com: string | null, money: number) => `${money}|${nameKey(com)}`;
  const byKey = new Map<string, number[]>();
  for (const r of await rows<{ num: number; com_name: string | null; money: number }>(
    `SELECT A.num, A.com_name, ${sqlMoney("A.pay_money")} money FROM QUOTATION_PAYMENT A
      WHERE ${teamNameSql("A.com_name")} IN (${marks(names.length)}) AND ${sqlMoney("A.pay_money")} IN (${marks(sums.length)})
        AND (A.app_date >= ? OR EXISTS (SELECT 1 FROM app_approval_log LQ WHERE LQ.target = 'payment' AND LQ.target_num = A.num AND ${isRequestSql("payment", "LQ.")} AND LQ.created_at >= ?))
      ORDER BY A.num DESC`,
    [...names, ...sums, from, from], db)) {
    const k = keyOf(r.com_name, Number(r.money));
    byKey.set(k, [...(byKey.get(k) ?? []), Number(r.num)]);
  }
  return new Map(list.map((p) => [Number(p.num), (byKey.get(keyOf(p.com_name, toInt(p.pay_money))) ?? []).filter((n) => n !== Number(p.num))]));
}
/** 볼 수 있는 건만 번호를 보이고 나머지는 수만 센다. 찾은 뒤 그사이 지워진 건은 뺀다 */
export async function sameMoneyOf(me: Member, p: Money, today = kstTodayIso(), db: Db = pool()): Promise<SameMoney> {
  const nums = (await sameMoneyNums([p], today, db)).get(Number(p.num)) ?? [];
  const all = nums.length ? await getPayments(nums, db) : [];
  if (!all.length) return { list: [], hidden: 0 };
  const see = await visiblePaymentNums(me, all);
  const names = new Map((await rows<{ pro_num: number; project_name: string | null }>(
    `SELECT pro_num, project_name FROM fone_project WHERE pro_num IN (${marks(all.length)})`, all.map((x) => x.pro_num), db)).map((x) => [Number(x.pro_num), x.project_name]));
  const list = all.filter((x) => see.has(x.num)).sort((a, b) => b.num - a.num).map((x) => ({ num: x.num, project_name: names.get(Number(x.pro_num)) ?? null, app_date: x.app_date }));
  return { list, hidden: all.length - list.length };
}

/* ───── 목록 ───── */

/** 표시 이름: 요청서 화면과 목록이 같은 말을 쓴다 */
export const SIGN = { account: "계좌 바뀜", same: "같은 업체·금액", changed: "반려 뒤 바뀜" } as const;
/**
 * 목록에서 바로 승인할 수 있는 건에 붙일 표시(페이먼트 번호 → 이름들). 요청서를 열지 않고 승인해도 놓치지 않게 요청서 화면과 같은 규칙으로 본다.
 * 표시가 없는 건은 넣지 않는다. 질의 수는 건수와 상관없다.
 */
export async function listSigns(pays: (Money & Parameters<typeof paymentStage>[0])[], today = kstTodayIso(), db: Db = pool()): Promise<Map<number, string[]>> {
  if (!pays.length) return new Map();
  const [edits, same, changed] = await Promise.all([
    accountEdits(pays.map((p) => p.com_name), today, db),
    sameMoneyNums(pays, today, db),
    rows<{ n: number }>(`SELECT pay_num n FROM app_payment_reject WHERE pay_num IN (${marks(pays.length)})`, pays.map((p) => p.num), db)
      // 목록 줄에는 따로 둔 내용(body_*)이 없을 수 있어 다시 읽는다
      .then(async (x) => (x.length ? changedSinceRejects((await getPayments(x.map((r) => r.n), db)).filter((p) => paymentStage(p) === "open"), db) : new Map<number, unknown[]>())),
  ]);
  const out = new Map<number, string[]>();
  for (const p of pays) {
    const n = Number(p.num);
    const signs = [edits.has(nameKey(p.com_name)) && SIGN.account, !!same.get(n)?.length && SIGN.same, !!changed.get(n)?.length && SIGN.changed].filter((x) => x !== false);
    if (signs.length) out.set(n, signs);
  }
  return out;
}

import { one, pool, rows, type Db } from "../db";
import { addDaysIso, kstTodayIso, showDate } from "../dates";
import { audit, isAccountKey } from "../audit";
import { sqlMoney, toInt } from "../money";
import { sameName, teamName, type Member } from "../roles";
import { teamNameSql } from "../roleSql";
import { getPayments, visiblePaymentNums, type Payment } from "./payments";

/**
 * 결재 화면이 결재자·등록자에게 알려 주는 것들(여러 명이 쓸 때 보고서 6·14·25번. 11번 「반려 뒤 바뀐 것」은 paymentReject.ts). 모두 보이기만 하고 승인을 막지 않는다.
 *  - 지급예정일·업체 계좌가 바뀜: 따로 적지 않고 변경 기록(app_audit_log)에서 읽는다
 *  - 같은 업체·금액이 다른 건에도 있음
 */

/** 지급예정일이 바뀐 것을 담당자에게 보이는 날 수, 업체 계좌가 바뀐 것을 결재자에게 보이는 날 수 */
export const DUE_NOTE_DAYS = 7;
export const ACCOUNT_NOTE_DAYS = 30;

/* ───── 변경 기록에서 읽는 것 ───── */

type Logged = { target_num: number; actor_name: string | null; actor_id: string; created_at: string; action: string; detail: string | null };
const changesOf = (detail: string | null): Record<string, [string, string]> => {
  try {
    return (JSON.parse(detail ?? "{}") as { changes?: Record<string, [string, string]> }).changes ?? {};
  } catch {
    return {}; // 잘린 옛 기록: 읽을 수 없으면 보이지 않는다
  }
};
const recentEdits = (kind: "payment" | "partner", nums: number[], days: number, today: string, db: Db, added = false) =>
  rows<Logged>(
    `SELECT target_num, actor_name, actor_id, created_at, action, detail FROM app_audit_log
      WHERE kind = ? AND action IN ('수정'${added ? ", '추가'" : ""}) AND target_num IN (${nums.map(() => "?").join(",")}) AND created_at >= ? ORDER BY id DESC`,
    [kind, ...nums, addDaysIso(today, -days)],
    db,
  );

/** 지급예정일을 바꾼 기록. 저장(savePayDue)·관리팀 승인·여러 건 저장이 모두 이 모양으로 적고, 아래 dueChanges 가 이것을 읽는다 */
export const auditDue = (me: Member, p: Pick<Payment, "num" | "pro_num" | "com_name">, before: string, after: string, db: Db = pool()) =>
  audit(me, { kind: "payment", action: "수정", num: p.num, pro: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""}`, before: { pay_due: showDate(before) }, after: { pay_due: showDate(after) } }, db);

export type DueChange = { before: string; after: string; at: string };
/**
 * 최근에(DUE_NOTE_DAYS) 바뀐 지급예정일: 페이먼트 번호 → 전·후. 처음 적은 것(전이 빈 값)은 바뀐 것이 아니다.
 * 지금 날짜와 맞지 않는 기록(그 뒤 반려돼 지워짐)은 뺀다.
 */
export async function dueChanges(pays: { num: number; due_date: string | null }[], today = kstTodayIso(), db: Db = pool()): Promise<Map<number, DueChange>> {
  const out = new Map<number, DueChange>();
  if (!pays.length) return out;
  const now = new Map(pays.map((p) => [Number(p.num), showDate(p.due_date)]));
  const seen = new Set<number>();
  for (const l of await recentEdits("payment", pays.map((p) => p.num), DUE_NOTE_DAYS, today, db)) {
    const n = Number(l.target_num), c = changesOf(l.detail).pay_due;
    if (!c || seen.has(n)) continue;
    seen.add(n); // 가장 새 기록 하나만 본다
    if (c[0] && c[1] === now.get(n)) out.set(n, { before: c[0], after: c[1], at: l.created_at });
  }
  return out;
}

/** kind: account 등록 계좌를 고침, added 업체를 (지우고) 새로 등록, renamed 다른 업체의 이름을 이 업체명으로 바꿈(before = 예전 이름) */
export type AccountEdit = { kind: "account" | "added" | "renamed"; who: string; at: string; before: string; after: string };
/**
 * 이 업체명으로 돈을 보낼 등록 계좌가 최근(ACCOUNT_NOTE_DAYS)에 누구 손으로 달라졌나. 같은 이름의 업체가 여럿이면 모두 본다. 계좌번호는 기록에 가려진 대로(끝 4자리).
 * 계좌 칸을 고친 것만 보면, 업체를 지우고 다시 등록하거나 다른 업체의 이름을 바꿔 계좌를 갈아 끼운 것은 보이지 않는다.
 * 그 두 가지는 이 업체명으로 전부터 페이먼트가 있던 때만 알린다(처음 거래하는 업체의 등록은 늘 있는 일이다).
 */
export async function accountEdited(company: string, today = kstTodayIso(), db: Db = pool()): Promise<AccountEdit | null> {
  if (!teamName(company)) return null;
  const ids = await rows<{ num: number }>(`SELECT num FROM fone_partners WHERE ${teamNameSql("company")} = ?`, [teamName(company)], db);
  if (!ids.length) return null;
  for (const l of await recentEdits("partner", ids.map((x) => x.num), ACCOUNT_NOTE_DAYS, today, db, true)) {
    const c = changesOf(l.detail), by = { who: l.actor_name || l.actor_id, at: l.created_at };
    const hit = Object.entries(c).find(([k]) => isAccountKey(k));
    const renamed = l.action === "수정" && c.company && sameName(c.company[1], company) && !sameName(c.company[0], company);
    if ((renamed || l.action === "추가") && (await paidBefore(company, l.created_at, db)))
      return { ...by, kind: renamed ? "renamed" : "added", before: renamed ? c.company[0] : "", after: "" };
    if (l.action === "수정" && hit) return { ...by, kind: "account", before: hit[1][0], after: hit[1][1] };
  }
  return null;
}

/** 이 업체명의 페이먼트가 그날보다 앞서 있었나 */
const paidBefore = async (company: string, at: string, db: Db) =>
  !!(await one(`SELECT 1 x FROM QUOTATION_PAYMENT A WHERE ${teamNameSql("A.com_name")} = ? AND A.app_date < ? LIMIT 1`, [teamName(company), at.slice(0, 10)], db));

/* ───── 같은 업체·금액 ───── */

export type SameMoney = { list: { num: number; project_name: string | null; app_date: string | null }[]; hidden: number };
/**
 * 업체와 지급 금액이 같은 다른 페이먼트(승인요청 전·반려된 것 포함). 나눠 낸 것일 수도 있어 막지 않고 보이기만 한다.
 * 볼 수 있는 건만 번호를 보이고 나머지는 수만 센다. 최근 1년 것만(매달 같은 금액을 내는 업체의 옛 건이 쌓여 표시가 뜻을 잃지 않게).
 */
export async function sameMoneyOf(me: Member, p: Payment, today = kstTodayIso(), db: Db = pool()): Promise<SameMoney> {
  const amount = toInt(p.pay_money);
  if (!teamName(p.com_name) || !amount) return { list: [], hidden: 0 };
  const nums = await rows<{ num: number }>(
    `SELECT A.num FROM QUOTATION_PAYMENT A WHERE ${teamNameSql("A.com_name")} = ? AND ${sqlMoney("A.pay_money")} = ? AND A.num <> ? AND A.app_date >= ? ORDER BY A.num DESC LIMIT 50`,
    [teamName(p.com_name), amount, p.num, addDaysIso(today, -365)],
    db,
  );
  if (!nums.length) return { list: [], hidden: 0 };
  const all = await getPayments(nums.map((x) => x.num), db);
  const see = await visiblePaymentNums(me, all);
  const names = new Map((await rows<{ pro_num: number; project_name: string | null }>(
    `SELECT pro_num, project_name FROM fone_project WHERE pro_num IN (${all.map(() => "?").join(",")})`, all.map((x) => x.pro_num), db)).map((x) => [Number(x.pro_num), x.project_name]));
  const list = all.filter((x) => see.has(x.num)).map((x) => ({ num: x.num, project_name: names.get(Number(x.pro_num)) ?? null, app_date: x.app_date }));
  return { list, hidden: all.length - list.length };
}

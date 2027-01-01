import { pool, rows, type Db } from "../db";
import { addDaysIso, kstTodayIso, showDate } from "../dates";
import { isAccountKey, LIVE_SAVES } from "../audit";
import { parseDetail } from "../auditLabels";
import { isMgmt, nameKey, sameName, teamName, type Member } from "../roles";
import { teamNameSql } from "../roleSql";
import { paymentActions, paymentStage } from "../rules";
import { accountMismatch } from "./accounts";
import { ALONG_NOTE, companyNow, PAY_COMPANY, PAY_PARTNER_JOIN } from "./paymentPartner";
import { dueByApproval } from "./paymentAudit";
import { changedSinceRejects } from "./paymentReject";
import { getPayments, paymentUnfinished, type Payment, type PaymentRow } from "./payments";

/**
 * 결재 화면이 결재자·등록자에게 알려 주는 것들(여러 명이 쓸 때 보고서 6·14·25번. 11번 「반려 뒤 바뀐 것」은 paymentReject.ts). 모두 보이기만 하고 승인을 막지 않는다.
 *  - 지급예정일·업체 계좌가 바뀜: 따로 적지 않고 변경 기록(app_audit_log)에서 읽는다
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
    if (!c[1] && note && !dueByApproval(note)) cleared.add(n);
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
 * 「이 이름으로 지급한 적이 있는가」는 「지금 어느 업체의 페이먼트인가」(건수·삭제)와 다른 물음이다: 적힌 이름과 지금 이름을 모두 본다. 지금 이름만 보면 쓰던 업체명을 비켜 놓고 그 이름에 다른 계좌를 넣은 것이 보이지 않는다.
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
  const together = renamedTogether(edits);
  for (const l of edits) {
    const k = keyOf.get(Number(l.target_num))!;
    if (out.has(k)) continue;
    const c = changesOf(l.detail), by = { who: l.actor_name || l.actor_id, at: l.created_at };
    const hit = Object.entries(c).find(([x]) => isAccountKey(x));
    const renamed = l.action === "수정" && c.company && sameName(c.company[1], k) && !sameName(c.company[0], k);
    // 이름을 바꾼 것이면 그 저장에서 함께 바뀐 등록들이 예전 이름으로 올린 페이먼트는 뺀다: 계좌가 그대로라 갈아 끼운 것이 아니다
    const paidBefore = first.some((x) => (x.written === k || x.now === k) && !!x.at && x.at < String(l.created_at) && !(renamed && x.written !== k && together.get(l)?.has(Number(x.partner))));
    if ((renamed || l.action === "추가") && paidBefore) out.set(k, { ...by, kind: renamed ? "renamed" : "added", before: renamed ? c.company[0] : "", after: "" });
    else if (l.action === "수정" && hit) out.set(k, { ...by, kind: "account", before: hit[1][0], after: hit[1][1] });
  }
  return out;
}
export const accountEdited = async (company: string, today = kstTodayIso(), db: Db = pool()): Promise<AccountEdit | null> =>
  (await accountEdits([company], today, db)).get(nameKey(company)) ?? null;

/** 업체명을 바꾼 기록 → 그 저장에서 함께 바뀐 등록 번호들. 같은 사업자등록번호의 다른 계좌 등록은 한 저장에서 따라 바뀌고 기록은 등록마다 하나씩 남는다(ALONG_NOTE 가 붙고, 직접 고친 등록의 기록이 맨 뒤). edits 는 새것부터다 */
function renamedTogether(edits: Logged[]): Map<Logged, Set<number>> {
  const out = new Map<Logged, Set<number>>(), open = new Map<string, Set<number>>();
  for (const l of edits) {
    const c = changesOf(l.detail).company;
    if (!c) continue;
    const key = JSON.stringify(c.map(nameKey)), lead = open.get(key);
    const set = noteOf(l.detail) === ALONG_NOTE && lead ? lead : new Set<number>();
    open.set(key, set.add(Number(l.target_num)));
    out.set(l, set);
  }
  return out;
}

/** 이 업체명들로 페이먼트를 처음 만든 때. 적힌 이름(written)·이어진 등록의 지금 이름(now)·등록(partner)마다 따로 */
const firstPaidAt = async (companies: string[], db: Db) =>
  (await rows<{ written: string; now: string; partner: number | null; at: string | null }>(
    `SELECT written, now_name now, partner, MIN(at) at FROM (SELECT ${teamNameSql("A.com_name")} written, ${PAY_COMPANY} now_name, PP.num partner, A.app_date at FROM QUOTATION_PAYMENT A ${PAY_PARTNER_JOIN}) N
     WHERE now_name IN (${marks(companies.length)}) OR written IN (${marks(companies.length)}) GROUP BY written, now_name, partner`, [...companies, ...companies], db))
    .map((x) => ({ ...x, written: nameKey(x.written), now: nameKey(x.now) }));

/* ───── 목록 ───── */

/** 표시 이름: 요청서 화면과 목록이 같은 말을 쓴다 */
export const SIGN = { gone: "항목 삭제됨", account: "계좌 바뀜", changed: "반려 뒤 바뀜" } as const;
/**
 * 목록에서 바로 승인할 수 있는 건에 붙일 표시(페이먼트 번호 → 이름들). 요청서를 열지 않고 승인해도 놓치지 않게 요청서 화면과 같은 규칙으로 본다.
 * 표시가 없는 건은 넣지 않는다. 질의 수는 건수와 상관없다.
 */
export async function listSigns(pays: (Pick<Payment, "num" | "com_name" | "lines_gone"> & Parameters<typeof paymentStage>[0])[], today = kstTodayIso(), db: Db = pool()): Promise<Map<number, string[]>> {
  if (!pays.length) return new Map();
  const co = await companyNow(pays, db); // 업체명을 바꾼 업체도 지금 이름으로 본다
  const [edits, changed] = await Promise.all([
    accountEdits([...co.values()], today, db),
    rows<{ n: number }>(`SELECT pay_num n FROM app_payment_reject WHERE pay_num IN (${marks(pays.length)})`, pays.map((p) => p.num), db)
      // 목록 줄에는 따로 둔 내용(body_*)이 없을 수 있어 다시 읽는다
      .then(async (x) => (x.length ? changedSinceRejects((await getPayments(x.map((r) => r.n), db)).filter((p) => paymentStage(p) === "open"), db) : new Map<number, unknown[]>())),
  ]);
  const out = new Map<number, string[]>();
  for (const p of pays) {
    const n = Number(p.num);
    const signs = [!!Number(p.lines_gone) && SIGN.gone, edits.has(nameKey(co.get(n))) && SIGN.account, !!changed.get(n)?.length && SIGN.changed].filter((x) => x !== false);
    if (signs.length) out.set(n, signs);
  }
  return out;
}
/**
 * 페이먼트 목록과 엑셀에 붙일 계좌 확인 표시: 등록 계좌와 다름(accDiff), 요청서의 표시(signs). 지금 결재할 수 있는 건과, 돈을 보내는 관리팀·대표에게는 승인이 끝나고 아직 보낼 건.
 * 승인 뒤에 업체 계좌가 바뀌면 이체할 때 알아야 한다. 이미 보낸 옛 건까지 표시하면 경고가 묻힌다
 */
export async function payMarks(me: Member, list: PaymentRow[]): Promise<{ accDiff: Awaited<ReturnType<typeof accountMismatch>>; signs: Map<number, string[]> }> {
  const approvable = list.filter((p) => paymentActions(me, p).some((a) => a.endsWith("Approve")));
  const toSend = isMgmt(me) ? list.filter((p) => paymentStage(p) === "done" && paymentUnfinished(p)) : [];
  const sending = new Set(toSend.map((p) => p.num)), all = [...approvable, ...toSend];
  const [accDiff, signs] = await Promise.all([accountMismatch(all), listSigns(all)]);
  // 승인이 끝난 건에는 이체에 쓰는 「계좌 바뀜」만 (결재할 때 볼 표시는 끝났다)
  return { accDiff, signs: new Map([...signs].flatMap(([n, s]) => { const show = sending.has(n) ? s.filter((x) => x === SIGN.account) : s; return show.length ? [[n, show] as const] : []; })) };
}

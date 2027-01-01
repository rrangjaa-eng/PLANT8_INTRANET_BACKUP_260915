/**
 * 리저브 장부 읽기·쓰기. 규칙은 lib/reserveRules.ts, 표는 sql/080_reserve.sql.
 * 쓰기는 모두 리저브 잠금 안에서 한다(settings.inMenuLock): 메뉴 닫기가 잔액을 세는 동안 새 기록이 끼어들지 않고,
 * 같은 PO별 리저브를 두 사람이 동시에 지정해도 차례로 돌아 잔액을 넘지 않는다. 잠근 뒤 지금 값으로 다시 검사한다.
 */
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, pool, rows, type Db } from "../db";
import type { Member } from "../roles";
import { FormError, GoneForm } from "../form";
import { inMenuLock } from "../settings";
import { audit } from "../audit";
import { cutoverDone } from "../cutover";
import { baseYearOf, movesMark, YEAR_ASK, yearMoves, type ReserveUsed, type SettledUse } from "../carryRules";
import { yes, yesSql } from "../flags";
import { billedTotalSql, invoiceExtraSql, invoiceItems, readInvoices, type InvoiceItem, type InvoiceRead } from "../invoices";
import { leadingAmount, won } from "../money";
import { isoOf, parseYmd } from "../dates";
import { shownName } from "../projectCode";
import { checkSeen, lockFresh } from "../fresh";
import { STALE_DELETE, verJoin, verOf } from "../ver";
import {
  BILL_CHANGED, TARGET_CHANGED, checkAmountEdit, checkSplit, checkUse, checkUseRemoval, LAST_RESERVE, RESERVE_CLIENT_REFS, RESERVE_CLOSED, reserveLeft, reserveLeftSql,
  DONE_ASK, type Party, SAME_ASK, sameBills, sameLeft, type SameAt, type SameBill, reserveWordSql, type ReserveUse, type UseKind, type UseState,
  BILL_GONE, MOVE_CHANGED, MOVE_FIX, MOVE_ONLY, RESERVE_GONE, USE_SETTLED,
} from "../reserveRules";
import { getProject, updateInvoices, type Project } from "./projects";

export type ProjectRef = { pro_num: number | null; project_name: string | null; subteam: string | null; common_project: string | null; gone: number };
export type Bill = {
  id: number; client_num: number; client_name: string | null; client_code: string; client_gone: number; issue_date: string; total: number; memo: string;
  by_name: string; created_at: string; reserved: number;
} & { moved: ProjectRef };
export type Reserve = {
  id: number; bill_id: number; po_no: string; amount: number; memo: string; from_pro_num: number | null; by_name: string; created_at: string;
  client_num: number; client_name: string | null; client_code: string; issue_date: string; used: number; planned: number; planned_n: number; left: number; use_n: number;
} & { from: ProjectRef };
export type Use = { id: number; reserve_id: number; kind: UseKind; amount: number; state: UseState; basis: string; by_name: string; created_at: string; /** 대표가 승인한 금액(승인 뒤 정정했을 때만) */ was_amount: number | null; fix_why: string } & { project: ProjectRef };

const num = (v: unknown) => Math.trunc(Number(v ?? 0)) || 0;
const day = (col: string) => `DATE_FORMAT(${col}, '%Y-%m-%d')`;

/** 지워진 리저브 자료의 화면은 목록으로 보낸다(reserve/[id]·reserve/bill/[id] 화면과 같은 곳) */
const billGone = (id: number) => new GoneForm(BILL_GONE, `/reserve/bill/${id}`, "/reserve?tab=each");
const reserveGone = (id: number) => new GoneForm(RESERVE_GONE, `/reserve/${id}`, "/reserve?tab=each");
/** 고치기 전에 아직 있는지 먼저 본다: 적은 값을 먼저 검사하면, 이미 지워진 자료인데 「금액을 적어 주세요」처럼 고쳐도 소용없는 안내가 나온다. 저장할 때는 잠근 뒤 다시 본다 */
export async function needBill(id: number) {
  if (!(await getBill(id))) throw billGone(id);
}
export async function needReserve(id: number) {
  if (!(await getReserve(id))) throw reserveGone(id);
}

/** 고치기 화면의 지문 칸(fresh.lockFresh). 잠그고 읽는 칸(…_FRESH_COLS)과 화면이 지문을 만드는 값(billVer·reserveVer)이 같은 모양이어야 한다 */
export const BILL_VER = ["client_num", "issue_date", "total", "memo", "moved_from"] as const;
const BILL_FRESH_COLS = `client_num, ${day("issue_date")} issue_date, total, memo, moved_from`;
export const billVer = (b: Bill) => verOf({ client_num: b.client_num, issue_date: b.issue_date, total: b.total, memo: b.memo, moved_from: b.moved.pro_num }, [...BILL_VER]);
export const RESERVE_VER = ["po_no", "amount", "from_pro_num", "memo"] as const;
const RESERVE_FRESH_COLS = "bill_id, po_no, amount, from_pro_num, memo";
export const reserveVer = (r: Reserve) => verOf({ po_no: r.po_no, amount: r.amount, from_pro_num: r.from_pro_num, memo: r.memo }, [...RESERVE_VER]);
/**
 * 등록 양식의 지문: 무엇에 등록하는지를 알리는 칸만. 예전엔 지문이 없어 그사이 번호나 클라이언트가 바뀐 대상에 그대로 등록됐다(5차 검토 43).
 * 금액·잔액은 넣지 않는다: 다른 사람이 먼저 사용을 등록한 것은 막지 않고, 잔액은 저장할 때 다시 센다.
 */
const RESERVE_TARGET = ["po_no", "client_num"];
export const reserveTargetVer = (r: Reserve) => verOf(r, RESERVE_TARGET);
const BILL_TARGET = ["client_num", "issue_date"];
export const billTargetVer = (b: Bill) => verOf(b, BILL_TARGET);
/** 계산서 삭제의 지문: 계산서와 함께 지워지는 PO별 리저브까지. 예전엔 화면을 연 뒤 더한 PO도 함께 지웠다(5차 검토 31) */
export const billDeleteVer = (b: Bill, list: readonly Reserve[]) => verJoin([billVer(b), ...list.map((r) => `${r.id}:${reserveVer(r)}`).sort()]);
export const USE_VER = ["kind", "amount", "pro_num", "state", "basis"];
const snapOfUse = (u: Use) => ({ ...u, pro_num: u.project.pro_num });
export const verOfUse = (u: Use) => verOf(snapOfUse(u), USE_VER);
const stamp = (col: string) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i')`;

/** 프로젝트 칸 묶음: 삭제된 프로젝트도 번호는 남긴다(gone=1) */
const projCols = (col: string, p: string) =>
  `${col} AS ${p}_pro_num, ${p}.project_name AS ${p}_name, ${p}.subteam AS ${p}_subteam, ${p}.common_project AS ${p}_common, (${col} IS NOT NULL AND ${p}.pro_num IS NULL) AS ${p}_gone`;
const projOf = (r: Record<string, unknown>, p: string): ProjectRef => ({
  pro_num: r[`${p}_pro_num`] === null || r[`${p}_pro_num`] === undefined ? null : num(r[`${p}_pro_num`]),
  project_name: (r[`${p}_name`] as string | null) ?? null,
  subteam: (r[`${p}_subteam`] as string | null) ?? null,
  common_project: (r[`${p}_common`] as string | null) ?? null,
  gone: num(r[`${p}_gone`]),
});

const PLANNED = "(SELECT COALESCE(SUM(u.amount), 0) FROM app_reserve_use u WHERE u.reserve_id = r.id AND u.kind = '사용' AND u.state = '예정')";
const RESERVE_SQL = `
  SELECT r.id, r.bill_id, r.po_no, r.amount, r.memo, r.from_pro_num, r.by_name, ${stamp("r.created_at")} created_at,
         b.client_num, c.partner_name client_name, c.partner_id client_code, ${day("b.issue_date")} issue_date,
         (r.amount - ${reserveLeftSql("r")}) used, ${PLANNED} planned,
         (SELECT COUNT(*) FROM app_reserve_use u WHERE u.reserve_id = r.id AND u.kind = '사용' AND u.state = '예정') planned_n,
         ${reserveLeftSql("r")} AS left_amt, (SELECT COUNT(*) FROM app_reserve_use u WHERE u.reserve_id = r.id) use_n,
         ${projCols("r.from_pro_num", "f")}
  FROM app_reserve r JOIN app_reserve_bill b ON b.id = r.bill_id
  LEFT JOIN fone_client c ON c.num = b.client_num
  LEFT JOIN fone_project f ON f.pro_num = r.from_pro_num`;
const reserveOf = (r: Record<string, unknown>): Reserve => ({
  id: num(r.id), bill_id: num(r.bill_id), po_no: String(r.po_no ?? ""), amount: num(r.amount), memo: String(r.memo ?? ""),
  from_pro_num: r.from_pro_num === null ? null : num(r.from_pro_num), by_name: String(r.by_name ?? ""), created_at: String(r.created_at ?? ""),
  client_num: num(r.client_num), client_name: (r.client_name as string | null) ?? null, client_code: String(r.client_code ?? ""), issue_date: String(r.issue_date ?? ""),
  used: num(r.used), planned: num(r.planned), planned_n: num(r.planned_n), left: num(r.left_amt), use_n: num(r.use_n), from: projOf(r, "f"),
});

/** PO별 리저브 목록. client: 그 클라이언트만, bill: 그 계산서만 */
export async function listReserves(f: { client?: number; bill?: number } = {}, db: Db = pool()): Promise<Reserve[]> {
  const w: string[] = [], p: unknown[] = [];
  if (f.client) (w.push("b.client_num = ?"), p.push(f.client));
  if (f.bill) (w.push("r.bill_id = ?"), p.push(f.bill));
  const list = await rows<Record<string, unknown>>(`${RESERVE_SQL}${w.length ? ` WHERE ${w.join(" AND ")}` : ""} ORDER BY b.issue_date DESC, r.id DESC`, p, db);
  return list.map(reserveOf);
}
export async function getReserve(id: number, db: Db = pool()): Promise<Reserve | undefined> {
  const r = await one<Record<string, unknown>>(`${RESERVE_SQL} WHERE r.id = ?`, [id], db);
  return r ? reserveOf(r) : undefined;
}

const BILL_SQL = `
  SELECT b.id, b.client_num, c.partner_name client_name, c.partner_id client_code, (c.num IS NULL) client_gone, ${day("b.issue_date")} issue_date, b.total, b.memo, b.by_name,
         ${stamp("b.created_at")} created_at, (SELECT COALESCE(SUM(r.amount), 0) FROM app_reserve r WHERE r.bill_id = b.id) reserved,
         ${projCols("b.moved_from", "m")}
  FROM app_reserve_bill b LEFT JOIN fone_client c ON c.num = b.client_num LEFT JOIN fone_project m ON m.pro_num = b.moved_from`;
const billOf = (r: Record<string, unknown>): Bill => ({
  id: num(r.id), client_num: num(r.client_num), client_name: (r.client_name as string | null) ?? null, client_code: String(r.client_code ?? ""), client_gone: num(r.client_gone),
  issue_date: String(r.issue_date ?? ""), total: num(r.total), memo: String(r.memo ?? ""), by_name: String(r.by_name ?? ""),
  created_at: String(r.created_at ?? ""), reserved: num(r.reserved), moved: projOf(r, "m"),
});
/** 리저브 계산서 모두(전환 전에 지워질 입력을 받을 때) */
export const listBills = async (db: Db = pool()): Promise<Bill[]> =>
  (await rows<Record<string, unknown>>(`${BILL_SQL} ORDER BY b.issue_date DESC, b.id DESC`, [], db)).map(billOf);
export async function getBill(id: number, db: Db = pool()): Promise<Bill | undefined> {
  const r = await one<Record<string, unknown>>(`${BILL_SQL} WHERE b.id = ?`, [id], db);
  return r ? billOf(r) : undefined;
}

const USE_SQL = `
  SELECT u.id, u.reserve_id, u.kind, u.amount, u.was_amount, u.state, u.basis, u.fix_why, u.by_name, ${stamp("u.created_at")} created_at, ${projCols("u.pro_num", "p")}
  FROM app_reserve_use u LEFT JOIN fone_project p ON p.pro_num = u.pro_num`;
const useOf = (r: Record<string, unknown>): Use => ({
  id: num(r.id), reserve_id: num(r.reserve_id), kind: r.kind as UseKind, amount: num(r.amount), state: r.state as UseState,
  basis: String(r.basis ?? ""), by_name: String(r.by_name ?? ""), created_at: String(r.created_at ?? ""), project: projOf(r, "p"),
  was_amount: r.was_amount === null ? null : num(r.was_amount), fix_why: String(r.fix_why ?? ""),
});
export async function listUses(f: { reserve?: number; project?: number } = {}, db: Db = pool()): Promise<Use[]> {
  const w: string[] = [], p: unknown[] = [];
  if (f.reserve) (w.push("u.reserve_id = ?"), p.push(f.reserve));
  if (f.project) (w.push("u.pro_num = ?"), p.push(f.project));
  return (await rows<Record<string, unknown>>(`${USE_SQL}${w.length ? ` WHERE ${w.join(" AND ")}` : ""} ORDER BY u.created_at, u.id`, p, db)).map(useOf);
}

/** 프로젝트 화면의 「리저브 사용」 줄: 이 프로젝트에 쓴 리저브. 전환이 끝나기 전에는 없다(reserveUsedSql 과 같은 조건) */
export type ProjectUse = { id: number; reserve_id: number; po_no: string; issue_date: string; amount: number; state: UseState; was_amount: number | null; fix_why: string };
export async function projectUses(proNum: number, db: Db = pool()): Promise<ProjectUse[]> {
  const list = await rows<Record<string, unknown>>(
    `SELECT u.id, u.reserve_id, r.po_no, ${day("b.issue_date")} issue_date, u.amount, u.state, u.was_amount, u.fix_why
     FROM app_reserve_use u JOIN app_cutover x ON x.id = 1 AND x.status = 'done' JOIN app_reserve r ON r.id = u.reserve_id JOIN app_reserve_bill b ON b.id = r.bill_id
     WHERE u.kind = '사용' AND u.pro_num = ? ORDER BY b.issue_date, u.id`,
    [proNum], db,
  );
  return list.map((u) => ({
    id: num(u.id), reserve_id: num(u.reserve_id), po_no: String(u.po_no ?? ""), issue_date: String(u.issue_date ?? ""), amount: num(u.amount), state: u.state as UseState,
    was_amount: u.was_amount === null ? null : num(u.was_amount), fix_why: String(u.fix_why ?? ""),
  }));
}

/** 계산서 1장에서 대표 완료 승인으로 확정된 사용: 발행일을 고치면 매출의 해가 옮겨지는 것을 가린다. 전환이 끝나기 전에는 없다. lock: 그사이 커밋된 승인까지 지금 값으로 */
export async function settledUses(billId: number, db: Db = pool(), lock = false): Promise<SettledUse[]> {
  const list = await rows<{ pro_num: number; project_name: string | null; project_edate: string | null; to_year: number | null; amount: number }>(
    `SELECT u.pro_num, p.project_name, p.project_edate, k.to_year, u.amount
     FROM app_reserve_use u JOIN app_cutover x ON x.id = 1 AND x.status = 'done' JOIN app_reserve r ON r.id = u.reserve_id
     LEFT JOIN fone_project p ON p.pro_num = u.pro_num LEFT JOIN app_project_carry k ON k.pro_num = u.pro_num
     WHERE r.bill_id = ? AND u.kind = '사용' AND u.state = '확정' ORDER BY u.id${lock ? " FOR SHARE OF u" : ""}`, [billId], db,
  );
  return list.map((u) => ({ name: shownName(u.project_name) || `삭제된 프로젝트(#${u.pro_num})`, event: u.to_year ?? baseYearOf(u.project_edate, u.project_name), amount: num(u.amount) }));
}
/** 계산서 1장에 이어진 프로젝트 번호(PO별 리저브의 발생 프로젝트와 사용 프로젝트). 이관 원본은 계산서 자신의 칸이다 */
export const linkedPros = async (billId: number, db: Db = pool()): Promise<string[]> =>
  (await rows<{ n: number }>("SELECT from_pro_num n FROM app_reserve WHERE bill_id = ? AND from_pro_num IS NOT NULL UNION SELECT u.pro_num FROM app_reserve_use u JOIN app_reserve r ON r.id = u.reserve_id WHERE r.bill_id = ? AND u.pro_num IS NOT NULL", [billId, billId], db)).map((x) => String(x.n));
/** 프로젝트에 이어진 리저브 계산서(이관 원본·발생·사용)의 클라이언트들 */
export const billClientsOf = async (proNum: number, db: Db = pool()): Promise<Party[]> =>
  (await rows<{ partner_id: string | null; partner_name: string | null }>(
    `SELECT DISTINCT c.partner_id, c.partner_name FROM app_reserve_bill b JOIN fone_client c ON c.num = b.client_num
     WHERE b.moved_from = ? OR EXISTS (SELECT 1 FROM app_reserve r LEFT JOIN app_reserve_use u ON u.reserve_id = r.id WHERE r.bill_id = b.id AND (r.from_pro_num = ? OR u.pro_num = ?))`, [proNum, proNum, proNum], db,
  )).map((c) => ({ code: c.partner_id ?? "", name: c.partner_name ?? "" }));

/** 프로젝트마다 쓴 리저브 목록(이월·매출 규칙 carryRules 이 읽는다). nums 가 없으면 모든 프로젝트. 전환이 끝나기 전에는 없다 */
export async function usesOf(nums: number[] | null, db: Db = pool()): Promise<Map<number, ReserveUsed[]>> {
  const out = new Map<number, ReserveUsed[]>();
  if (nums && !nums.length) return out;
  const list = await rows<Record<string, unknown>>(
    `SELECT u.pro_num, ${day("b.issue_date")} issue_date, u.amount, u.state
     FROM app_reserve_use u JOIN app_cutover x ON x.id = 1 AND x.status = 'done' JOIN app_reserve r ON r.id = u.reserve_id JOIN app_reserve_bill b ON b.id = r.bill_id
     WHERE u.kind = '사용' AND ${nums ? `u.pro_num IN (${nums.map(() => "?").join(",")})` : "u.pro_num IS NOT NULL"} ORDER BY b.issue_date, u.id`,
    nums ?? [], db,
  );
  for (const u of list) out.set(num(u.pro_num), [...(out.get(num(u.pro_num)) ?? []), { date: String(u.issue_date ?? ""), amount: num(u.amount), done: u.state === "확정" }]);
  return out;
}
/** 읽은 프로젝트 줄에 쓴 리저브(reserve)를 붙인다. 줄이 많아 번호를 나열하지 않고 모두 읽는다(리저브 사용은 수가 적다) */
export async function withUses<T extends { pro_num: number }>(list: T[], db: Db = pool()): Promise<T[]> {
  const uses = list.length ? await usesOf(null, db) : new Map<number, ReserveUsed[]>();
  return list.map((r) => ({ ...r, reserve: uses.get(num(r.pro_num)) ?? [] }));
}

/** 프로젝트마다 쓴 리저브의 합(예정 포함). 승인 지문이 쓴다. lock: 프로젝트를 잠근 트랜잭션에서 커밋된 지금 값으로 */
export async function reserveUsedOf(nums: number[], db: Db, lock = false): Promise<Map<number, number>> {
  if (!nums.length || !(await cutoverDone(db))) return new Map();
  const list = await rows<{ pro_num: number; amount: number }>(`SELECT pro_num, amount FROM app_reserve_use WHERE kind = '사용' AND pro_num IN (${nums.map(() => "?").join(",")})${lock ? " FOR SHARE" : ""}`, nums, db);
  const out = new Map<number, number>();
  for (const u of list) out.set(num(u.pro_num), (out.get(num(u.pro_num)) ?? 0) + num(u.amount));
  return out;
}

/**
 * 프로젝트의 리저브 사용을 확정하거나(대표 완료 승인) 예정으로 되돌린다(승인 취소). 프로젝트를 잠근 결재 트랜잭션 안에서 부른다.
 * 전환이 끝나기 전에는 아무것도 하지 않는다. 메뉴가 닫혀 있어도 한다: 프로젝트 화면의 계산서 합계에 들어 있는 금액이다.
 */
export async function settleUses(proNum: number, to: UseState, actor: Member, c: Db): Promise<void> {
  if (!(await cutoverDone(c))) return;
  const list = await rows<{ id: number; amount: number; state: string }>("SELECT id, amount, state FROM app_reserve_use WHERE kind = '사용' AND pro_num = ? AND state <> ? ORDER BY id FOR UPDATE", [proNum, to], c);
  for (const u of list) {
    // 예정으로 돌아가면 승인한 금액이 없어진다: 다음 승인이 그때 금액을 새로 승인한다
    await exec("UPDATE app_reserve_use SET state = ?, was_amount = NULL, fix_why = '', updated_at = ? WHERE id = ?", [to, nowKst(), u.id], c);
    await audit(actor, { kind: "reserve", action: "수정", num: num(u.id), pro: proNum, title: "리저브 사용", before: { state: u.state }, after: { state: to }, note: to === "확정" ? "대표 완료 승인으로 확정" : "완료 승인이 취소되어 예정으로 되돌림" }, c);
  }
}

/** 등록된 계산서 전부(같은 계산서인지 관리팀이 확인할 목록의 재료, reserveRules.sameBills). 전환이 끝나기 전에는 없다 */
export async function sameBillList(db: Db = pool()): Promise<SameBill[]> {
  if (!(await cutoverDone(db))) return [];
  const list = await rows<Record<string, unknown>>(
    `SELECT b.id, b.client_num, c.partner_id, c.partner_name, ${day("b.issue_date")} issue_date, b.total, b.moved_from, m.project_name moved_name, r.po_no, r.amount, r.from_pro_num, f.project_name from_name
     FROM app_reserve_bill b LEFT JOIN app_reserve r ON r.bill_id = b.id LEFT JOIN fone_client c ON c.num = b.client_num
     LEFT JOIN fone_project m ON m.pro_num = b.moved_from LEFT JOIN fone_project f ON f.pro_num = r.from_pro_num ORDER BY b.id, r.id`,
    [], db,
  );
  const out = new Map<number, SameBill>();
  for (const r of list) {
    const pro = num(r.moved_from) || num(r.from_pro_num);
    const b = out.get(num(r.id)) ?? { id: num(r.id), client_num: num(r.client_num), client_code: String(r.partner_id ?? ""), client: String(r.partner_name ?? "") || `삭제된 클라이언트(#${num(r.client_num)})`, date: String(r.issue_date ?? ""), total: num(r.total), reserves: [], pros: [], from: "" };
    if (r.amount !== null) b.reserves.push({ po: String(r.po_no ?? ""), amount: num(r.amount) });
    for (const n of [num(r.moved_from), num(r.from_pro_num)]) if (n && !b.pros.includes(n)) b.pros.push(n);
    if (pro && !b.from) b.from = `${shownName((num(r.moved_from) ? r.moved_name : r.from_name) as string | null) || `삭제된 프로젝트(#${pro})`}${num(r.moved_from) ? "에서 이관" : "에서 발생"}`;
    out.set(b.id, b);
  }
  return [...out.values()].map((b) => ({ ...b, from: b.from || "직접 등록" }));
}
/** 저장하는 순간의 확인: 리저브 이름 잠금 안에서 부른다(그래야 확인한 뒤 새 계산서가 끼어들지 못한다). ok: 화면에서 표시하고 보낸 값(sameMark) */
export async function askSame(c: Db, ask: { at: SameAt; ok: string; was?: SameAt; self?: number }[]): Promise<void> {
  const list = await sameBillList(c);
  if (ask.some((x) => sameLeft(sameBills(list, x.at, x.was, x.self), x.ok).length)) throw new FormError(SAME_ASK);
}

/** 클라이언트별(지갑): PO별 리저브에서 매번 센다 */
export type ClientSum = { client_num: number; client_name: string | null; n: number; amount: number; used: number; planned: number; left: number };
export async function clientSums(db: Db = pool()): Promise<ClientSum[]> {
  const list = await rows<Record<string, unknown>>(
    `SELECT b.client_num, MAX(c.partner_name) client_name, COUNT(*) n, SUM(r.amount) amount, SUM(r.amount - ${reserveLeftSql("r")}) used,
            SUM(${PLANNED}) planned, SUM(${reserveLeftSql("r")}) left_amt
     FROM app_reserve r JOIN app_reserve_bill b ON b.id = r.bill_id LEFT JOIN fone_client c ON c.num = b.client_num
     GROUP BY b.client_num ORDER BY left_amt DESC, client_name`,
    [], db,
  );
  return list.map((r) => ({
    client_num: num(r.client_num), client_name: (r.client_name as string | null) ?? null, n: num(r.n), amount: num(r.amount),
    used: num(r.used), planned: num(r.planned), left: num(r.left_amt),
  }));
}

/** 프로젝트별: 이 프로젝트에서 리저브 전환액(발생 프로젝트)과 지정되어 사용액(사용). 둘 다 기록에서 센다 */
export type ProjectSum = ProjectRef & { from_amount: number; from_n: number; used_planned: number; used_done: number };
export async function projectSums(db: Db = pool()): Promise<ProjectSum[]> {
  const list = await rows<Record<string, unknown>>(
    `SELECT x.pro, SUM(x.from_amount) from_amount, SUM(x.from_n) from_n, SUM(x.planned) used_planned, SUM(x.done) used_done,
            MAX(p.project_name) p_name, MAX(p.subteam) p_subteam, MAX(p.common_project) p_common, (MAX(p.pro_num) IS NULL) p_gone
     FROM (
       SELECT r.from_pro_num pro, r.amount from_amount, 1 from_n, 0 planned, 0 done FROM app_reserve r WHERE r.from_pro_num IS NOT NULL
       UNION ALL
       SELECT u.pro_num, 0, 0, IF(u.state = '예정', u.amount, 0), IF(u.state = '확정', u.amount, 0) FROM app_reserve_use u WHERE u.kind = '사용'
     ) x LEFT JOIN fone_project p ON p.pro_num = x.pro
     GROUP BY x.pro ORDER BY x.pro DESC`,
    [], db,
  );
  return list.map((r) => ({
    ...projOf({ ...r, p_pro_num: r.pro }, "p"), from_amount: num(r.from_amount), from_n: num(r.from_n), used_planned: num(r.used_planned), used_done: num(r.used_done),
  }));
}

/** 장부 전체 잔액·사용 예정 (메뉴 닫기 검사·현황 머리) */
export async function ledgerTotals(db: Db = pool()): Promise<{ left: number; leftCount: number; planned: number; plannedCount: number }> {
  const r = await one<Record<string, unknown>>(
    `SELECT COALESCE(SUM(GREATEST(${reserveLeftSql("r")}, 0)), 0) left_amt, COALESCE(SUM(${reserveLeftSql("r")} > 0), 0) left_n,
            (SELECT COALESCE(SUM(u.amount), 0) FROM app_reserve_use u WHERE u.kind = '사용' AND u.state = '예정') planned,
            (SELECT COUNT(*) FROM app_reserve_use u WHERE u.kind = '사용' AND u.state = '예정') planned_n
     FROM app_reserve r`,
    [], db,
  );
  return { left: num(r?.left_amt), leftCount: num(r?.left_n), planned: num(r?.planned), plannedCount: num(r?.planned_n) };
}

/** 가리키는 클라이언트·프로젝트가 없어진 기록 수 (예전 인트라넷에서 지워져 들어온 경우. 관리팀이 고친다) */
export async function orphanCounts(db: Db = pool()): Promise<{ bills: number; fromGone: number; usesGone: number }> {
  const r = await one<Record<string, unknown>>(
    `SELECT (SELECT COUNT(*) FROM app_reserve_bill b LEFT JOIN fone_client c ON c.num = b.client_num LEFT JOIN fone_project p ON p.pro_num = b.moved_from
             WHERE c.num IS NULL OR (b.moved_from IS NOT NULL AND p.pro_num IS NULL)) bills,
            (SELECT COUNT(*) FROM app_reserve r LEFT JOIN fone_project p ON p.pro_num = r.from_pro_num WHERE r.from_pro_num IS NOT NULL AND p.pro_num IS NULL) from_gone,
            (SELECT COUNT(*) FROM app_reserve_use u LEFT JOIN fone_project p ON p.pro_num = u.pro_num WHERE u.pro_num IS NOT NULL AND p.pro_num IS NULL) uses_gone`,
    [], db,
  );
  return { bills: num(r?.bills), fromGone: num(r?.from_gone), usesGone: num(r?.uses_gone) };
}

/** 이관 대상 프로젝트를 고르는 조건: 아래 목록과 「리저브로 전환」이 같이 쓴다 */
const MANUAL = `${reserveWordSql("p.project_name")} AND p.project_name REGEXP '^\\\\[(2[6-9]|[3-9][0-9])[0-9]{3}'`;
/** 예전 리저브 프로젝트(「기존 수기 입력분」 탭 대상)인가. 여기서는 「이관」만 쓴다 */
export const isManualReserve = async (proNum: number, db: Db = pool()): Promise<boolean> => !!(await one(`SELECT p.pro_num FROM fone_project p WHERE p.pro_num = ? AND ${MANUAL}`, [proNum], db));
/**
 * 기존 수기 입력분 찾기(12-24 결정 「장부에 이관만」): 2026년 이후 번호의 프로젝트 가운데 행사명에 Reserve·리저브가 든 것과 계산서 줄.
 * 2025 프로젝트는 건드리지 않기로 해서 뺀다. 이관했는지는 계산서의 moved_from(이관한 예전 프로젝트)으로 본다.
 * 전환 뒤에는 「이관」을 저장할 때 그 항목이 프로젝트에서 함께 빠진다(takeInvoices). 그래서 남아 있는 항목이 곧 이관하지 않은 항목이고, 어느 것을 이관했는지 따로 맞춰 보지 않는다.
 */
export type ManualLine = ProjectRef & { client: string | null; items: (InvoiceItem & { amount: number })[]; moved: number; moved_n: number; /** 이관할 계산서 */ groups: MoveGroup[]; /** 이관하지 않은 항목이 남았는가 */ left: boolean; /** 「이관」 전에 계산서 수정이 필요한가(needsFix) */ fix: boolean };
export async function manualReserveLines(db: Db = pool()): Promise<ManualLine[]> {
  const list = await rows<Record<string, unknown>>(
    `SELECT p.pro_num, p.project_name, p.subteam, p.common_project, p.client_kor, p.invoice_money, p.invoice_date, p.invoice_price, ${invoiceExtraSql("p.")} AS invoice_extra,
            (SELECT COALESCE(SUM(b.total), 0) FROM app_reserve_bill b WHERE b.moved_from = p.pro_num) moved,
            (SELECT COUNT(*) FROM app_reserve_bill b WHERE b.moved_from = p.pro_num) moved_n
     FROM fone_project p
     WHERE ${MANUAL}
     ORDER BY p.project_name, p.pro_num`,
    [], db,
  );
  return list.map((r) => ({ r, inv: readInvoices(r as never) })).map(({ r, inv }) => ({
    pro_num: num(r.pro_num), project_name: (r.project_name as string | null) ?? null, subteam: (r.subteam as string | null) ?? null,
    common_project: (r.common_project as string | null) ?? null, gone: 0, client: (r.client_kor as string | null) ?? null,
    items: inv.items.map((i) => ({ ...i, amount: leadingAmount(i.money) })), moved: num(r.moved), moved_n: num(r.moved_n),
    groups: moveGroups(inv), left: moveLeft(inv), fix: needsFix(inv),
  }));
}

/** 이관할 계산서 한 장: 발행일이 같은 항목들(발행일을 읽을 수 없으면 항목 하나). mark: 그 항목들의 내용 지문. 「이관」 주소와 저장이 이 지문으로 항목을 가리킨다 */
export type MoveGroup = { mark: string; date: string; items: InvoiceItem[]; sum: number };
function byDate(inv: InvoiceRead): MoveGroup[] {
  const by = new Map<string, InvoiceItem[]>();
  inv.items.forEach((i, k) => { const d = parseYmd(i.date), key = d ? isoOf(d) : `#${k}`; by.set(key, [...(by.get(key) ?? []), i]); });
  return [...by.values()].map((items) => ({ mark: verJoin(items.map((i) => verOf(i, ["money", "date", "issuer", "memo"]))), date: items[0].date, items, sum: items.reduce((s, i) => s + leadingAmount(i.money), 0) }));
}
/** 「이관」 전에 프로젝트의 계산서 항목부터 고쳐야 하는가: 취소 계산서(합계가 0원 이하인 날)가 따로 있거나 읽을 수 없는 칸이다. 취소된 금액까지 리저브로 등록되지 않게, 정리할 때까지 그 프로젝트는 하나도 이관하지 않는다 */
export const needsFix = (inv: InvoiceRead): boolean => inv.broken || byDate(inv).some((g) => g.sum <= 0 && g.items.some((i) => leadingAmount(i.money)));
/** 이관하지 않은 항목이 남았는가 */
export const moveLeft = (inv: InvoiceRead): boolean => inv.broken || inv.items.some((i) => leadingAmount(i.money));
export const moveGroups = (inv: InvoiceRead): MoveGroup[] => (needsFix(inv) ? [] : byDate(inv).filter((g) => g.sum > 0));

/** 화면이 가리킨 이관할 항목. 그대로 있지 않으면 저장하지 않는다 */
async function findMove(c: Db, proNum: number, mark: string) {
  const before = (await isManualReserve(proNum, c)) ? await getProject(proNum, c) : undefined;
  const inv = before && readInvoices(before);
  if (inv && needsFix(inv)) throw new FormError(MOVE_FIX);
  const g = inv && moveGroups(inv).find((x) => x.mark === mark);
  if (!g) throw new FormError(MOVE_CHANGED);
  return { before, inv, g };
}
/** 이관한 항목을 프로젝트의 계산서 발행에서 뺀다. 리저브 등록과 같은 트랜잭션이고 프로젝트를 고치려고 잠근 뒤 부른다 */
async function takeInvoices(c: PoolConnection, proNum: number, mark: string, total: number): Promise<MovedOut> {
  const { before, inv, g } = await findMove(c, proNum, mark);
  if (total < g.sum) throw new FormError(`계산서 금액이 이관할 항목의 합계(${won(g.sum)}원)보다 작습니다. 차액이 매출에서 누락되므로 저장하지 않았습니다.`);
  await updateInvoices(proNum, inv.items.filter((i) => !g.items.includes(i)), c);
  return { before, after: (await getProject(proNum, c))!, sum: g.sum };
}
/** 「이관」이 아닌 등록·수정에서 이관 원본으로 고른 프로젝트: 전환 뒤에는 계산서 항목이 남아 있으면 받지 않는다(같은 매출이 두 번 들어간다) */
async function checkOrigin(c: Db, proNum: number | null) {
  if (!proNum || !(await cutoverDone(c))) return;
  const p = await getProject(proNum, c);
  if (p && moveLeft(readInvoices(p))) throw new FormError(MOVE_ONLY);
}
/** 이관으로 바뀐 프로젝트의 앞뒤 모습(변경 기록)과 뺀 금액 */
export type MovedOut = { before: Project; after: Project; sum: number };

/** 프로젝트 계산서 항목에 이 금액과 같은 줄이 있는가 */
export async function sameInvoiceLine(proNum: number, amount: number, db: Db): Promise<boolean> {
  const p = await one<Record<string, unknown>>("SELECT invoice_money, invoice_date, invoice_price FROM fone_project WHERE pro_num = ?", [proNum], db);
  return !!p && invoiceItems(p as never).some((i) => leadingAmount(i.money) === amount);
}

/** 클라이언트 지우기 막기에 쓰는 수 (그 트랜잭션에서 FOR SHARE 로) */
export async function reserveBillsOfClient(clientNum: number, db: Db): Promise<number> {
  let n = 0;
  for (const r of RESERVE_CLIENT_REFS) n += num((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${r.table} WHERE ${r.col} = ? FOR SHARE`, [clientNum], db))?.n);
  return n;
}
/** 리저브 장부에 쓰인 클라이언트 번호 (목록에서 「삭제」를 미리 막는다. reserveBillsOfClient 와 같은 곳을 본다) */
export async function reserveClients(): Promise<Set<number>> {
  const got = await Promise.all(RESERVE_CLIENT_REFS.map((r) => rows<{ k: number }>(`SELECT DISTINCT ${r.col} k FROM ${r.table} WHERE ${r.col} IS NOT NULL`)));
  return new Set(got.flat().map((r) => Number(r.k)));
}
/* ───── 쓰기 (관리팀) ───── */

type Who = Pick<Member, "neo_id" | "neo_name">;
/** 쓰기 틀: 리저브 잠금 + 메뉴 열림 확인 */
const write = <T>(fn: (c: PoolConnection) => Promise<T>) =>
  inMenuLock("reserve", async (c, open) => {
    if (!open) throw new FormError(RESERVE_CLOSED);
    return fn(c);
  });

async function checkClient(clientNum: number, c: Db) {
  if (!(await one("SELECT num FROM fone_client WHERE num = ? FOR SHARE", [clientNum], c))) throw new FormError("선택한 클라이언트가 없습니다. 화면을 새로 불러와 다시 선택해 주세요.");
}
async function checkProject(proNum: number, c: Db, label: string, write = false) {
  if (!(await one(`SELECT pro_num FROM fone_project WHERE pro_num = ? FOR ${write ? "UPDATE" : "SHARE"}`, [proNum], c))) throw new FormError(`${label}가 없습니다. 이미 삭제되었을 수 있습니다.`);
}

type Ref = [proNum: number | null | undefined, label: string];
/**
 * 새로 적을 프로젝트(번호 순) → 클라이언트를 잠그고 고를 수 있는지 본다. 장부를 적는 다섯 함수가 모두 계산서·PO별 리저브 행을 잠그기 전에 부른다:
 * 프로젝트 지우기(projects.childCounts)·클라이언트 지우기·15분 가져오기는 프로젝트·클라이언트부터 잠그고 장부를 보므로, 거꾸로 잠그면 서로 기다린다.
 * 이미 적혀 있던 것을 그대로 두는 저장은 부르는 쪽이 뺀다(지워진 프로젝트를 가리키는 옛 기록도 고칠 수 있게).
 * write: 이 저장에서 고칠 프로젝트(이관 원본). 처음부터 고치는 잠금으로 잡는다
 */
async function lockRefs(c: Db, projects: Ref[], clientNum?: number, write?: number | null) {
  const byNum = new Map<number, string>();
  for (const [n, label] of projects) if (n && !byNum.has(n)) byNum.set(n, label);
  for (const [n, label] of [...byNum].sort(([x], [y]) => x - y)) await checkProject(n, c, label, n === write);
  if (clientNum !== undefined) await checkClient(clientNum, c);
}

export type ReserveInput = { po_no: string; amount: number; from_pro_num: number | null; memo: string };
/** moved_from: 기존 수기 입력분이 있는 예전 리저브 프로젝트의 계산서 줄을 이관한 것이면 그 프로젝트 */
export type BillInput = { client_num: number; issue_date: string; total: number; memo: string; moved_from: number | null; /** 「이관」으로 연 등록이 옮길 항목(MoveGroup.mark). 전환 뒤에만 있다 */ move?: string };
type AfterInsert = (c: PoolConnection, billId: number, ids: number[], moved: MovedOut | null) => Promise<unknown>;

/** 계산서 1장과 그 첫 PO별 리저브(들)를 한 번에. ok: 같은 계산서가 아니라고 표시한 값(sameMark, 전환 뒤에만 묻는다) */
export async function insertBill(me: Who, b: BillInput, reserves: ReserveInput[], alsoDo: AfterInsert, ok = ""): Promise<number> {
  return write(async (c) => {
    // 이미 이관된 항목이면 같은 계산서인지 묻기 전에 알린다(잠근 뒤 takeInvoices 가 다시 본다)
    if (b.move && (await cutoverDone(c))) await findMove(c, b.moved_from ?? 0, b.move);
    await askSame(c, [{ at: { client_num: b.client_num, date: b.issue_date, pros: [b.moved_from, ...reserves.map((r) => r.from_pro_num)] }, ok }]);
    return insertBillIn(c, me, b, reserves, alsoDo);
  });
}
/** insertBill 의 안쪽: 리저브 이름 잠금을 잡고 메뉴가 열린 것과 같은 계산서(askSame)를 확인한 트랜잭션에서 부른다(프로젝트 화면의 「리저브로 전환할 금액」도 쓴다) */
export async function insertBillIn(c: PoolConnection, me: Who, b: BillInput, reserves: ReserveInput[], alsoDo: AfterInsert): Promise<number> {
  await lockRefs(c, [[b.moved_from, "이관 원본 프로젝트"], ...reserves.map((r): Ref => [r.from_pro_num, "발생 프로젝트"])], b.client_num, b.move ? b.moved_from : null);
  const why = checkSplit(b.total, reserves.map((r) => r.amount));
  if (why) throw new FormError(why);
  const moved = b.move && (await cutoverDone(c)) ? await takeInvoices(c, b.moved_from ?? 0, b.move, b.total) : null;
  if (!moved) await checkOrigin(c, b.moved_from);
  const now = nowKst();
  const made = await exec(
    "INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, moved_from, by_id, by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    [b.client_num, b.issue_date, b.total, b.memo, b.moved_from, me.neo_id, me.neo_name ?? "", now, now], c,
  );
  const ids: number[] = [];
  for (const r of reserves) ids.push(await addReserveIn(c, me, made.insertId, r, now));
  await alsoDo(c, made.insertId, ids, moved);
  return made.insertId;
}

async function addReserveIn(c: PoolConnection, me: Who, billId: number, r: ReserveInput, now: string): Promise<number> {
  const x = await exec(
    "INSERT INTO app_reserve (bill_id, po_no, amount, from_pro_num, memo, by_id, by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    [billId, r.po_no, r.amount, r.from_pro_num, r.memo, me.neo_id, me.neo_name ?? "", now, now], c,
  );
  return x.insertId;
}

/** 같은 계산서에 PO별 리저브 추가. seen: 화면을 열 때의 billTargetVer */
export async function addReserve(me: Who, billId: number, seen: string, r: ReserveInput, alsoDo: (c: PoolConnection, id: number) => Promise<unknown>): Promise<number> {
  return write(async (c) => {
    await lockRefs(c, [[r.from_pro_num, "발생 프로젝트"]]);
    const b = await one<{ total: number }>("SELECT total FROM app_reserve_bill WHERE id = ? FOR UPDATE", [billId], c);
    if (!b) throw billGone(billId);
    checkSeen(seen, await getBill(billId, c), BILL_TARGET, BILL_CHANGED);
    const have = await rows<{ amount: number }>("SELECT amount FROM app_reserve WHERE bill_id = ?", [billId], c);
    const why = checkSplit(num(b.total), [...have.map((x) => num(x.amount)), r.amount]);
    if (why) throw new FormError(why);
    const id = await addReserveIn(c, me, billId, r, nowKst());
    await alsoDo(c, id);
    return id;
  });
}

/**
 * 계산서 수정: 배정액 합보다 작게 줄일 수 없다. 클라이언트·발행일·이관 원본을 바꿔 새로 관련된 계산서가 생기면 등록할 때처럼 확인받는다(ok).
 * 발행일을 바꿔 확정된 매출이 다른 해로 옮겨지면, 화면이 그 내용을 보이고 확인받은 것(yearOk)이 지금과 같을 때만 저장한다
 */
export async function updateBill(id: number, seen: string, b: BillInput, alsoDo: (c: PoolConnection, before: Bill) => Promise<unknown>, ok = "", yearOk = ""): Promise<void> {
  await write(async (c) => {
    // 무엇이 바뀌는지는 잠그지 않고 먼저 읽는다(장부를 고치는 저장은 리저브 잠금 안에서 한 번에 하나라 그사이 바뀌지 않는다)
    const was = await getBill(id, c);
    if (!was) throw billGone(id);
    await lockRefs(c, [[b.moved_from !== was.moved.pro_num ? b.moved_from : null, "이관 원본 프로젝트"]], b.client_num !== was.client_num ? b.client_num : undefined);
    await lockFresh(c, { table: "app_reserve_bill", key: "id", id, seen, keys: BILL_VER, gone: billGone(id), cols: BILL_FRESH_COLS });
    const before = (await getBill(id, c))!;
    const at = (x: { client_num: number; issue_date: string }, moved: number | null): SameAt => ({ client_num: x.client_num, date: x.issue_date, pros: [moved] });
    await askSame(c, [{ at: at(b, b.moved_from), was: at(before, before.moved.pro_num), self: id, ok }]);
    const have = await rows<{ amount: number }>("SELECT amount FROM app_reserve WHERE bill_id = ? FOR UPDATE", [id], c);
    const why = checkSplit(b.total, have.map((x) => num(x.amount)));
    if (why) throw new FormError(why);
    if (b.moved_from !== before.moved.pro_num) await checkOrigin(c, b.moved_from);
    const moves = b.issue_date === before.issue_date ? [] : yearMoves(await settledUses(id, c, true), before.issue_date, b.issue_date);
    if (movesMark(moves) !== (moves.length ? yearOk : "")) throw new FormError(YEAR_ASK);
    await exec("UPDATE app_reserve_bill SET client_num = ?, issue_date = ?, total = ?, memo = ?, moved_from = ?, updated_at = ? WHERE id = ?", [b.client_num, b.issue_date, b.total, b.memo, b.moved_from, nowKst(), id], c);
    await alsoDo(c, before);
  });
}

/** 계산서 지우기(입금이 안 되어 취소 등): PO별 리저브에 사용 내역이 하나도 없을 때만. PO별 리저브도 함께 지운다. seen: 화면을 열 때의 billDeleteVer */
export async function deleteBill(id: number, seen: string, alsoDo: (c: PoolConnection, before: Bill, reserves: Reserve[]) => Promise<unknown>): Promise<boolean> {
  return write(async (c) => {
    if (!(await one("SELECT id FROM app_reserve_bill WHERE id = ? FOR UPDATE", [id], c))) return false;
    const before = (await getBill(id, c))!;
    const list = await listReserves({ bill: id }, c);
    const used = await one<{ n: number }>("SELECT COUNT(*) n FROM app_reserve_use u JOIN app_reserve r ON r.id = u.reserve_id WHERE r.bill_id = ? FOR UPDATE", [id], c);
    if (num(used?.n)) throw new FormError(`이 계산서의 PO별 리저브에 사용 내역 ${num(used?.n)}건이 있어 삭제할 수 없습니다. 사용 내역을 먼저 삭제하거나, 환불한 금액이면 「환불」로 등록해 주세요.`);
    if (seen !== billDeleteVer(before, list)) throw new FormError(STALE_DELETE);
    await exec("DELETE FROM app_reserve WHERE bill_id = ?", [id], c);
    await exec("DELETE FROM app_reserve_bill WHERE id = ?", [id], c);
    await alsoDo(c, before, list);
    return true;
  });
}

/** PO별 리저브 수정(PO·금액·발생 프로젝트·메모): 금액은 이미 사용액(예정 포함)보다, 계산서 금액 안에서 */
export async function updateReserve(id: number, seen: string, r: ReserveInput, alsoDo: (c: PoolConnection, before: Reserve) => Promise<unknown>): Promise<void> {
  await write(async (c) => {
    // updateBill 과 같게: 새로 고른 발생 프로젝트부터 잠근다
    const was = await getReserve(id, c);
    if (!was) throw reserveGone(id);
    await lockRefs(c, [[r.from_pro_num !== was.from_pro_num ? r.from_pro_num : null, "발생 프로젝트"]]);
    const row = await lockFresh<{ bill_id: number }>(c, { table: "app_reserve", key: "id", id, seen, keys: RESERVE_VER, gone: reserveGone(id), cols: RESERVE_FRESH_COLS });
    const before = (await getReserve(id, c))!;
    const uses = await rows<ReserveUse>("SELECT kind, amount, state FROM app_reserve_use WHERE reserve_id = ? FOR UPDATE", [id], c);
    const why = checkAmountEdit(r.amount, uses);
    if (why) throw new FormError(why);
    const b = await one<{ total: number }>("SELECT total FROM app_reserve_bill WHERE id = ? FOR UPDATE", [row.bill_id], c);
    const others = await rows<{ amount: number }>("SELECT amount FROM app_reserve WHERE bill_id = ? AND id <> ?", [row.bill_id, id], c);
    const split = checkSplit(num(b?.total), [...others.map((x) => num(x.amount)), r.amount]);
    if (split) throw new FormError(split);
    await exec("UPDATE app_reserve SET po_no = ?, amount = ?, from_pro_num = ?, memo = ?, updated_at = ? WHERE id = ?", [r.po_no, r.amount, r.from_pro_num, r.memo, nowKst(), id], c);
    await alsoDo(c, before);
  });
}

/** PO별 리저브 지우기: 사용 내역이 없을 때만. seen: 화면을 열 때의 reserveVer */
export async function deleteReserve(id: number, seen: string, alsoDo: (c: PoolConnection, before: Reserve) => Promise<unknown>): Promise<Reserve | null> {
  return write(async (c) => {
    if (!(await one("SELECT id FROM app_reserve WHERE id = ? FOR UPDATE", [id], c))) return null;
    const before = (await getReserve(id, c))!;
    const used = await one<{ n: number }>("SELECT COUNT(*) n FROM app_reserve_use WHERE reserve_id = ? FOR UPDATE", [id], c);
    if (num(used?.n)) throw new FormError(`사용 내역 ${num(used?.n)}건이 있어 삭제할 수 없습니다. 사용 내역을 먼저 삭제해 주세요.`);
    // 계산서에는 PO별 리저브가 늘 하나 이상 있다(현황 목록이 PO별 리저브로 계산서를 찾는다). 마지막 PO별 리저브면 계산서째 지운다
    const left = await one<{ n: number }>("SELECT COUNT(*) n FROM app_reserve WHERE bill_id = ? FOR UPDATE", [before.bill_id], c);
    if (num(left?.n) <= 1) throw new FormError(LAST_RESERVE);
    checkSeen(seen, before, RESERVE_VER, STALE_DELETE);
    await exec("DELETE FROM app_reserve WHERE id = ?", [id], c);
    await alsoDo(c, before);
    return before;
  });
}

export type UseInput = { kind: UseKind; amount: number; pro_num: number | null; state: UseState; basis: string; /** 바로 확정된다는 것을 확인한 프로젝트(화면의 확인 창). 확인 없이 확정될 등록은 저장하지 않는다 */ done_ok?: number };

/** 프로젝트의 대표 완료 승인으로 정해지는 상태. 프로젝트를 잠근 뒤 부른다. 전환이 끝나기 전이면 null(관리팀이 고른 상태를 쓴다) */
async function stateByProject(proNum: number, c: Db): Promise<UseState | null> {
  if (!(await cutoverDone(c))) return null;
  // 잠그고 읽는다: 잠금을 기다리는 사이 난 승인을 지금 값으로 본다
  return yes((await one<{ confirm_ceo: string | null }>("SELECT confirm_ceo FROM fone_project WHERE pro_num = ? FOR SHARE", [proNum], c))?.confirm_ceo) ? "확정" : "예정";
}

/** 사용 내역 더하기: 잠근 뒤 지금 잔액으로 다시 검사한다. seen: 화면을 열 때의 reserveTargetVer */
export async function addUse(me: Who, reserveId: number, seen: string, u: UseInput, alsoDo: (c: PoolConnection, id: number, state: UseState) => Promise<unknown>): Promise<number> {
  return write(async (c) => {
    await lockRefs(c, [[u.pro_num, "사용 프로젝트"]]);
    const r = await one<{ amount: number }>("SELECT amount FROM app_reserve WHERE id = ? FOR UPDATE", [reserveId], c);
    if (!r) throw reserveGone(reserveId);
    checkSeen(seen, await getReserve(reserveId, c), RESERVE_TARGET, TARGET_CHANGED);
    const uses = await rows<ReserveUse>("SELECT kind, amount, state FROM app_reserve_use WHERE reserve_id = ?", [reserveId], c);
    const why = checkUse({ kind: u.kind, amount: u.amount, proNum: u.pro_num }, reserveLeft(r.amount, uses));
    if (why) throw new FormError(why);
    const settled = u.kind === "사용" ? await stateByProject(u.pro_num!, c) : null;
    if (settled === "확정" && u.done_ok !== u.pro_num) throw new FormError(DONE_ASK);
    const state: UseState = u.kind !== "사용" ? "확정" : (settled ?? u.state);
    const now = nowKst();
    const x = await exec(
      "INSERT INTO app_reserve_use (reserve_id, kind, pro_num, amount, state, basis, by_id, by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [reserveId, u.kind, u.pro_num, u.amount, state, u.basis, me.neo_id, me.neo_name ?? "", now, now], c,
    );
    await alsoDo(c, x.insertId, state);
    return x.insertId;
  });
}

/** 사용 예정 ↔ 확정. 전환이 끝나기 전에만 관리팀이 직접 바꾼다(전환 뒤에는 대표 완료 승인이 정한다: settleUses) */
export async function setUseState(id: number, state: UseState, alsoDo: (c: PoolConnection, before: Use) => Promise<unknown>): Promise<boolean> {
  return write(async (c) => {
    if (await cutoverDone(c)) throw new FormError("예정·확정은 프로젝트의 대표 완료 승인에 따라 자동으로 바뀝니다. 화면을 새로 불러와 주세요.");
    const cur = await one<{ kind: string; state: string }>("SELECT kind, state FROM app_reserve_use WHERE id = ? FOR UPDATE", [id], c);
    if (!cur) throw new FormError("이미 삭제된 사용 내역입니다.");
    if (cur.kind !== "사용") throw new FormError("예정·확정은 「사용」 내역에만 있습니다.");
    if (cur.state === state) return false;
    const before = await getUse(id, c);
    await exec("UPDATE app_reserve_use SET state = ?, updated_at = ? WHERE id = ?", [state, nowKst(), id], c);
    await alsoDo(c, before);
    return true;
  });
}

const getUse = async (id: number, c: Db) => (await rows<Record<string, unknown>>(`${USE_SQL} WHERE u.id = ?`, [id], c)).map(useOf)[0];

/** 사용 내역 지우기(잘못 적은 것). 잔액이 다시 늘어난다(늘려 준 조정이면 줄어든다). seen: 화면을 열 때의 verOfUse */
export async function deleteUse(id: number, seen: string, alsoDo: (c: PoolConnection, before: Use) => Promise<unknown>): Promise<Use | null> {
  return write(async (c) => {
    const u = await one<{ reserve_id: number; pro_num: number | null }>("SELECT reserve_id, pro_num FROM app_reserve_use WHERE id = ?", [id], c);
    if (!u) return null;
    // 프로젝트부터 잠근다(사용 내역 더하기·대표 승인과 같은 차례). 지워진 프로젝트를 가리키는 옛 기록은 확정이어도 지울 수 있다
    if (u.pro_num && (await stateByProject(u.pro_num, c)) === "확정") throw new FormError(USE_SETTLED);
    // PO별 리저브를 먼저 잠근다(사용 내역 더하기와 같은 차례). 늘려 준 조정(음수)을 지우면 잔액이 줄어 0 밑으로 갈 수 있다
    const r = await one<{ amount: number }>("SELECT amount FROM app_reserve WHERE id = ? FOR UPDATE", [u.reserve_id], c);
    if (!r || !(await one("SELECT id FROM app_reserve_use WHERE id = ? FOR UPDATE", [id], c))) return null;
    const before = await getUse(id, c);
    checkSeen(seen, snapOfUse(before), USE_VER, STALE_DELETE);
    const rest = await rows<ReserveUse>("SELECT kind, amount, state FROM app_reserve_use WHERE reserve_id = ? AND id <> ?", [u.reserve_id, id], c);
    const why = checkUseRemoval(num(r.amount), rest);
    if (why) throw new FormError(why);
    await exec("DELETE FROM app_reserve_use WHERE id = ?", [id], c);
    await alsoDo(c, before);
    return before;
  });
}

/**
 * 사용 내역의 금액 정정(전환 뒤, 12-31 사용자 결정): 대표가 완료 승인한 뒤에도 관리팀이 사유를 적고 금액을 고친다(승인 뒤 계산서를 고칠 수 있는 것과 같다). 상태는 그대로다.
 * 승인 뒤에 고치면 승인한 금액(was_amount)과 사유를 남겨 프로젝트 화면에 보인다. 승인한 금액으로 되돌리면 지운다. seen: 화면을 열 때의 verOfUse
 */
export async function fixUse(id: number, seen: string, amount: number, why: string, alsoDo: (c: PoolConnection, before: Use) => Promise<unknown>): Promise<boolean> {
  return write(async (c) => {
    if (!(await cutoverDone(c))) throw new FormError("금액 정정은 새 인트라넷으로 전환한 뒤부터 사용합니다.");
    const u = await one<{ reserve_id: number; pro_num: number | null }>("SELECT reserve_id, pro_num FROM app_reserve_use WHERE id = ?", [id], c);
    if (u?.pro_num) await stateByProject(u.pro_num, c); // 프로젝트 → 리저브 → 사용 내역 차례로 잠근다
    const r = u && (await one<{ amount: number }>("SELECT amount FROM app_reserve WHERE id = ? FOR UPDATE", [u.reserve_id], c));
    if (!u || !r || !(await one("SELECT id FROM app_reserve_use WHERE id = ? FOR UPDATE", [id], c))) throw new FormError("이미 삭제된 사용 내역입니다.");
    const before = await getUse(id, c);
    if (before.kind !== "사용") throw new FormError("금액 정정은 「사용」 내역에만 있습니다.");
    checkSeen(seen, snapOfUse(before), USE_VER);
    if (amount === before.amount) return false;
    const rest = await rows<ReserveUse>("SELECT kind, amount, state FROM app_reserve_use WHERE reserve_id = ? AND id <> ?", [u.reserve_id, id], c);
    const bad = checkUse({ kind: before.kind, amount, proNum: u.pro_num }, reserveLeft(r.amount, rest));
    if (bad) throw new FormError(bad);
    const approved = before.was_amount ?? before.amount;
    const mark = before.state === "확정" && amount !== approved;
    await exec("UPDATE app_reserve_use SET amount = ?, was_amount = ?, fix_why = ?, updated_at = ? WHERE id = ?", [amount, mark ? approved : null, mark ? why : "", nowKst(), id], c);
    await alsoDo(c, before);
    return true;
  });
}

/** 고르는 칸: 클라이언트. client: 프로젝트의 클라이언트와 견줄 것 */
export type ClientChoice = { num: number; name: string; client: Party };
export async function clientChoices(): Promise<ClientChoice[]> {
  const list = await rows<{ num: number; partner_name: string | null; partner_id: string | null }>("SELECT num, partner_name, partner_id FROM fone_client ORDER BY partner_name, num");
  return list.map((c) => ({ num: num(c.num), name: `${c.partner_name ?? ""}${c.partner_id ? ` (${c.partner_id})` : ""}`, client: { code: c.partner_id ?? "", name: c.partner_name ?? "" } }));
}
/** 고르는 칸: 프로젝트. 최근 것부터 */
export type ProjectChoice = { value: string; label: string; client: Party; /** 전환 뒤 대표가 완료 승인한 프로젝트만: 프로젝트가 속한 해와 지금 계산서 합계 */ done?: { name: string; event: number | null; billed: number } };
export async function projectChoices(): Promise<ProjectChoice[]> {
  const settled = (await cutoverDone()) ? yesSql("p.confirm_ceo") : "FALSE"; // 전환 전에는 승인과 상관없이 관리팀이 예정·확정을 정한다
  const list = await rows<{ pro_num: number; project_name: string | null; client: string | null; client_kor: string | null; project_edate: string | null; to_year: number | null; billed: string | null }>(
    `SELECT p.pro_num, p.project_name, p.client, p.client_kor, p.project_edate, k.to_year, IF(${settled}, ${billedTotalSql("p.")}, NULL) billed
     FROM fone_project p LEFT JOIN app_project_carry k ON k.pro_num = p.pro_num ORDER BY p.project_name DESC, p.pro_num DESC LIMIT 3000`,
  );
  return list.map((p) => ({
    value: String(p.pro_num), label: `${p.project_name ?? `#${p.pro_num}`}${p.client_kor ? ` · ${p.client_kor}` : ""}`,
    client: { code: p.client ?? "", name: p.client_kor ?? "" },
    ...(p.billed !== null && { done: { name: shownName(p.project_name), event: p.to_year ?? baseYearOf(p.project_edate, p.project_name), billed: num(p.billed) } }),
  }));
}

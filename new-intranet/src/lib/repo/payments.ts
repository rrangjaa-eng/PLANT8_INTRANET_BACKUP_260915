import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { PAYMENT_TABLES } from "../paymentTables";
import { looseOf, looseSql, orderSql, sqlDate, sqlMoney, sqlText, type Sort } from "../sort";
import { isAdminTeam, isMgmt, requestLevel, type Member } from "../roles";
import { activeSql, leaderKeySql, seeProjectWhere } from "../roleSql";
import { LINE_STATUS, parseQuoNums, paymentActions, paymentEditable, paymentRequestable, paymentTransition, type PaymentAction } from "../rules";
import { FormError } from "../form";
import { setLineStatus, type Line } from "./lines";
import { logApproval, toFilterOptions, type FilterOptions } from "./projects";
import { getSettings } from "../settings";
import { yearSql } from "./extraTables";
import { saveDue } from "./paymentDue";
import { taxCalcBy, type TaxRule } from "../taxFormula";

export type Payment = {
  num: number;
  pro_num: number;
  pay_wirteid: string | null;
  quo_num: string | null;
  com_name: string | null;
  pay_money: string | null;
  pay_name: string | null;
  pay_phone: string | null;
  pay_date: string | null;
  pay_account: string | null;
  remark: string | null;
  app_date: string | null;
  tax: string | null;
  REQ_MANAGER: string | null;
  REQ_MANAGER_ID: string | null;
  REQ_MANAGER_NAME: string | null;
  REQ_ADMIN: string | null;
  REQ_CEO: string | null;
  PAY_STATUS: string | null;
  /** 작성자가 지금 속한 팀의 팀장 (LEADER_NOW 로 채운다) */
  leader_now?: string | null;
};

/** 작성자가 지금 속한 팀의 팀장 아이디. 로그인이 막힌 계정은 팀장으로 치지 않는다 (members.leaderIdForSubteam 과 같은 규칙).
 * 작성자 팀이 비어 있으면 없음: 비교하면 결재 역할이 빈 일반 직원이 팀장으로 잡힌다 (검토 12-16) */
const LEADER_NOW_SQL = `(SELECT L.neo_id FROM fone_member W JOIN fone_member L
    ON L.neo_manager = ${leaderKeySql("W.neo_subteam")}
   AND ${activeSql("L.")}
  WHERE W.neo_id = A.pay_wirteid AND COALESCE(TRIM(W.neo_subteam), '') <> '' ORDER BY L.neo_no ASC LIMIT 1)`;
const LEADER_NOW = `${LEADER_NOW_SQL} AS leader_now`;
const PAYMENT_SELECT = `SELECT A.*, ${LEADER_NOW} FROM QUOTATION_PAYMENT A`;

export const getPayment = (num: number, db: Db = pool()) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ?`, [num], db);
/** 고치기 전에 잠그고 읽는다 (트랜잭션 안에서) */
const lockPayment = (num: number, db: Db) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ? FOR UPDATE`, [num], db);

/** 결재자가 보고 승인하는 내용의 지문에 쓰는 칸: 승인 버튼을 누르는 사이 작성자가 고쳤으면 승인을 받지 않는다 */
export const PAYMENT_BODY = ["pay_money", "tax", "pay_name", "pay_phone", "pay_date", "pay_account", "remark", "com_name"];

/** 지급요청서 내용 지문에 쓰는 칸 */
export const PAYMENT_VER = ["pay_money", "tax", "pay_name", "pay_phone", "pay_date", "pay_account", "remark", "PAY_STATUS", "REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"];

/** 이 줄을 담은 지급요청. 옛 코드는 LIKE '%번호%'라 21이 2160에도 걸렸다. 여기서는 정확히 맞춘다. */
export async function paymentForLine(proNum: number, lineNum: number, db: Db = pool()): Promise<Payment | undefined> {
  const list = await rows<Payment>(
    `${PAYMENT_SELECT} WHERE A.pro_num = ? AND FIND_IN_SET(?, REPLACE(A.quo_num, ' ', '')) > 0 ORDER BY A.num ASC`,
    [proNum, String(lineNum)],
    db,
  );
  return list[0];
}

export async function paymentsForProject(proNum: number) {
  return rows<Payment>(`${PAYMENT_SELECT} WHERE A.pro_num = ? ORDER BY A.num ASC`, [proNum]);
}

export type PaymentFilter = {
  gyear?: string;
  team?: string;
  subteam?: string;
  partner?: string;
  writer?: string;
  search?: string; // 페이먼트 번호
  project?: string;
  pro_num?: string;
  confirm?: string; // K | A | Y
};

function where(f: PaymentFilter, m: Member) {
  const w = ["1=1"];
  const p: unknown[] = [];
  if (f.gyear && /^\d{4}$/.test(f.gyear)) (w.push(`${yearSql("B.")} = ?`), p.push(f.gyear)); // 이월된 프로젝트의 페이먼트는 이월된 해에 나온다 (사용자 결정 2026-11-26)
  if (f.team) (w.push("B.team = ?"), p.push(f.team));
  if (f.subteam) (w.push("B.subteam = ?"), p.push(f.subteam));
  if (f.partner) (w.push(looseSql("A.com_name")), p.push(looseOf(f.partner)));
  // 등록자: 지급요청서를 쓴 사람(목록의 「등록자」 칸과 같은 사람). 프로젝트를 등록한 사람은 보지 않는다
  if (f.writer) (w.push("A.pay_wirteid = ?"), p.push(f.writer));
  // P.NO 칸에 "P.NO 2160"·"#2160"처럼 적어도 숫자만 뽑아 찾는다
  const no = (f.search ?? "").replace(/\D/g, "");
  if (f.search && no) (w.push("A.num = ?"), p.push(Number(no.slice(0, 9))));
  else if (f.search) w.push("1=0");
  if (f.project) (w.push(looseSql("B.project_name")), p.push(looseOf(f.project)));
  if (f.pro_num && /^\d{1,9}$/.test(f.pro_num)) (w.push("A.pro_num = ?"), p.push(Number(f.pro_num)));
  // 결재 구분: 지금 그 단계에서 기다리는 건만 (요청 전·반려 건이 섞이지 않게)
  const y = (c: string) => `A.${c} = 'Y'`;
  const n = (c: string) => `(A.${c} IS NULL OR A.${c} <> 'Y')`;
  const asked = `(${y("PAY_STATUS")} OR ${y("REQ_MANAGER")})`;
  if (f.confirm === "K") w.push(`(${y("PAY_STATUS")} AND ${n("REQ_MANAGER")} AND ${n("REQ_ADMIN")})`);
  else if (f.confirm === "A") w.push(`(${asked} AND ${y("REQ_MANAGER")} AND ${n("REQ_ADMIN")})`);
  else if (f.confirm === "Y") w.push(`(${y("REQ_ADMIN")} AND ${n("REQ_CEO")})`);
  else if (f.confirm === "D") w.push(`(${y("REQ_CEO")})`);
  else if (f.confirm === "R") w.push(`(A.PAY_STATUS = 'R' AND ${n("REQ_MANAGER")} AND ${n("REQ_ADMIN")})`);
  else if (f.confirm === "N") w.push(`((A.PAY_STATUS IS NULL OR A.PAY_STATUS NOT IN ('Y','R')) AND ${n("REQ_MANAGER")} AND ${n("REQ_ADMIN")} AND ${n("REQ_CEO")})`);
  if (!isMgmt(m)) {
    const see = seeProjectWhere("B.", m)!;
    // 프로젝트가 없는 건은 상세가 열리지 않으므로 목록에도 넣지 않는다(빈 팀 직원은 NULL 이 빈 값으로 맞아 보였다)
    w.push(`(B.pro_num IS NOT NULL AND ${see.sql})`);
    p.push(...see.params);
    // 열람 범위(사용자 결정 2026-11-25): 본인이 올린 것, 팀장은 자기 팀원이 올린 것, 그리고 내 결재를 기다리는 것
    // 「내 결재를 기다리는 것」은 지금 내가 팀장 결재(승인·반려)를 할 수 있는 건만이다 (사용자 결정 2026-11-26).
    // 결재가 끝난 건은 팀장 결재 칸에 내 이름이 남아 있어도 보이지 않는다 (예전에 팀장이었던 직원에게 남의 요청서가 계속 보였다).
    const team = leaderTeam(m);
    if (team) (w.push(`(A.pay_wirteid = ? OR ${AWAITS_ME} OR (SELECT W.neo_subteam FROM fone_member W WHERE W.neo_id = A.pay_wirteid LIMIT 1) = ?)`), p.push(m.neo_id, m.neo_id, team));
    else (w.push(`(A.pay_wirteid = ? OR ${AWAITS_ME})`), p.push(m.neo_id, m.neo_id));
  }
  return { sql: w.join(" AND "), params: p };
}

/**
 * 팀장 결재 칸에 적힌 사람(?)이 지금 이 건을 결재할 수 있는가 (rules.ts paymentActions 의 팀장 조건과 같다):
 * 승인요청이 올라와 있고 관리팀·대표 승인 전이며, 팀장 승인 전이면 작성자의 지금 팀장이 따로 없을 때만.
 */
const AWAITS_ME = `(A.REQ_MANAGER_ID = ? AND (A.PAY_STATUS = 'Y' OR A.REQ_MANAGER = 'Y')
  AND (A.REQ_ADMIN IS NULL OR A.REQ_ADMIN <> 'Y') AND (A.REQ_CEO IS NULL OR A.REQ_CEO <> 'Y')
  AND (A.REQ_MANAGER = 'Y' OR COALESCE(${LEADER_NOW_SQL}, A.REQ_MANAGER_ID) = A.REQ_MANAGER_ID))`;

/** 팀장이면 맡은 팀 이름(결재 역할 칸), 아니면 "" */
function leaderTeam(m: Member) {
  if (requestLevel(m) !== "leader") return "";
  return (m.neo_manager ?? "").trim();
}

type Seen = Pick<Payment, "pay_wirteid" | "REQ_MANAGER_ID" | "PAY_STATUS" | "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "leader_now">;

/** 이 사람이 이 지급요청서를 볼 수 있는가 (목록과 같은 규칙. 프로젝트 열람 여부는 따로 projectFor 로 본다) */
export function canSeePayment(m: Member, pay: Seen, writerSubteam: string | null | undefined) {
  if (isMgmt(m)) return true;
  const id = m.neo_id.trim();
  if ((pay.pay_wirteid ?? "").trim() === id) return true;
  // 내 결재를 기다리는 것: 지금 내가 팀장 결재(승인·반려)를 할 수 있는 건만 (사용자 결정 2026-11-26)
  if (paymentActions(m, pay).some((a) => a === "leaderApprove" || a === "leaderReject")) return true;
  const team = leaderTeam(m);
  return !!team && (writerSubteam ?? "").trim() === team;
}

/** 작성자의 지금 팀 */
export async function writerSubteam(pay: Pick<Payment, "pay_wirteid">) {
  if (!pay.pay_wirteid) return null;
  return (await one<{ s: string | null }>("SELECT neo_subteam s FROM fone_member WHERE neo_id = ? LIMIT 1", [pay.pay_wirteid]))?.s ?? null;
}

/** 여러 지급요청서 가운데 이 사람이 열어 볼 수 있는 번호 */
export async function visiblePaymentNums(m: Member, list: (Seen & Pick<Payment, "num">)[]) {
  if (isMgmt(m)) return new Set(list.map((x) => x.num));
  const ids = [...new Set(list.map((x) => x.pay_wirteid ?? "").filter(Boolean))];
  const teams = new Map<string, string | null>();
  if (ids.length && leaderTeam(m))
    for (const r of await rows<{ neo_id: string; s: string | null }>(`SELECT neo_id, neo_subteam s FROM fone_member WHERE neo_id IN (${ids.map(() => "?").join(",")})`, ids))
      if (!teams.has(r.neo_id)) teams.set(r.neo_id, r.s);
  return new Set(list.filter((x) => canSeePayment(m, x, teams.get(x.pay_wirteid ?? "") ?? null)).map((x) => x.num));
}

export async function paymentVisible(m: Member, pay: Seen) {
  return canSeePayment(m, pay, isMgmt(m) ? null : await writerSubteam(pay));
}

/** due_date: 관리팀이 정한 지급예정일("2026-12-10"), 없으면 null */
export type PaymentRow = Payment & {
  project_name: string | null; project_date: string | null; writer_name: string | null; due_date: string | null;
  /** 묶인 첫 줄의 상태: 반려된 건에서 누가 반려했는지(팀장반려·관리팀반려·대표반려) 알려 준다 */
  line_status: string | null;
  /** 묶인 줄의 지금 실행가 합계 (줄이 모두 지워졌으면 null). 지급 금액이 실행가와 다른지 가릴 때 쓴다 */
  exec_sum: number | null;
  /** 세금 식을 바꾸기 전에 적어 둔 실행가 기준 지급 금액. 없거나 그 뒤 줄의 실행가가 바뀌었으면 null (지금 식으로 계산) */
  frozen_pay: number | null;
};

/** 결재 기록이 없는 단계에 쓰는 이름: 설정의 「결재란 이름」, 비어 있으면 지금 그 역할인 직원 */
async function defaultSignNames(db: Db = pool()): Promise<{ admin: string; ceo: string }> {
  const s = await getSettings(db);
  const holder = async (role: string) =>
    (await one<{ neo_name: string }>("SELECT neo_name FROM fone_member WHERE neo_manager = ? AND (neo_auth IS NULL OR neo_auth <> 0) ORDER BY neo_no ASC LIMIT 1", [role], db))?.neo_name ?? "";
  return { admin: s.signAdmin || (await holder("admin")), ceo: s.signCeo || (await holder("ceo")) };
}

async function signState(num: number, approved: { admin: boolean; ceo: boolean }, db: Db) {
  const list = await rows<{ action: string; actor_name: string }>(
    "SELECT action, actor_name FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id ASC",
    [num],
    db,
  );
  let admin = "", ceo = "";
  for (const l of list) {
    if (l.action === "adminApprove") admin = l.actor_name;
    else if (l.action === "ceoApprove") ceo = l.actor_name;
    else if (["adminReject", "ceoReset", "leaderReject"].includes(l.action)) (admin = ""), (ceo = "");
  }
  const fixed = await one<{ admin_name: string; ceo_name: string }>("SELECT admin_name, ceo_name FROM app_payment_sign WHERE pay_num = ?", [num], db);
  const dflt = admin && ceo ? { admin: "", ceo: "" } : await defaultSignNames(db);
  const out = { admin: admin || fixed?.admin_name || dflt.admin, ceo: ceo || fixed?.ceo_name || dflt.ceo };
  // 굳힐 값: 승인이 난 단계인데 결재 기록에 이름이 없는 것만 (아직 승인 전인 단계는 나중에 실제 승인자 이름이 결재 기록에 남는다)
  const keepAdmin = approved.admin && !admin ? out.admin : fixed?.admin_name ?? "";
  const keepCeo = approved.ceo && !ceo ? out.ceo : fixed?.ceo_name ?? "";
  const changed = (keepAdmin || keepCeo) && (keepAdmin !== (fixed?.admin_name ?? "") || keepCeo !== (fixed?.ceo_name ?? ""));
  return { out, keepAdmin, keepCeo, changed };
}

/**
 * 관리팀·대표 결재자 이름 (인쇄본 결재란). approved: 그 단계 승인이 나 있는가. 읽기만 한다 (점검 B-10: 예전엔 화면을 열 때 DB에 적었다).
 * 새 시스템에서 승인한 건은 결재 기록의 실제 승인자 이름이다.
 * 결재 기록이 없는 예전 건은 굳혀 둔 이름(app_payment_sign), 없으면 설정의 「결재란 이름」(비어 있으면 지금 그 역할인 직원)을 쓴다.
 * 굳히는 일은 승인 동작(applyPaymentAction)과 자동 가져오기(fixImportedSigns)가 한다. 그 뒤 담당자가 바뀌어도 지난 문서의 이름은 바뀌지 않는다.
 */
export async function signers(num: number, approved: { admin: boolean; ceo: boolean } = { admin: false, ceo: false }): Promise<{ admin: string; ceo: string }> {
  return (await signState(num, approved, pool())).out;
}

/** 승인 동작 안에서: 결재 기록에 이름이 없는 승인 단계(옛 인트라넷에서 승인된 단계)의 결재란 이름을 굳힌다 */
async function fixSigns(num: number, approved: { admin: boolean; ceo: boolean }, db: Db) {
  const st = await signState(num, approved, db);
  if (st.changed)
    await exec(
      `INSERT INTO app_payment_sign (pay_num, admin_name, ceo_name, fixed_at) VALUES (?,?,?,?) AS new_row
       ON DUPLICATE KEY UPDATE admin_name = new_row.admin_name, ceo_name = new_row.ceo_name, fixed_at = new_row.fixed_at`,
      [num, st.keepAdmin.slice(0, 45), st.keepCeo.slice(0, 45), nowKst()],
      db,
    );
}

/**
 * 자동 가져오기 뒤에: 옛 인트라넷에서 승인돼 들어온(결재 기록이 하나도 없는) 페이먼트의 결재란 이름을 지금 이름으로 굳힌다.
 * 화면을 열 때 굳히던 일을 여기로 옮겼다 (점검 B-10). 돌려주는 값: 굳힌 건수
 */
export async function fixImportedSigns(db: Db = pool()): Promise<number> {
  const d = await defaultSignNames(db);
  const r = await exec(
    `INSERT INTO app_payment_sign (pay_num, admin_name, ceo_name, fixed_at)
     SELECT A.num, IF(A.REQ_ADMIN = 'Y', ?, ''), IF(A.REQ_CEO = 'Y', ?, ''), ?
       FROM QUOTATION_PAYMENT A
       LEFT JOIN app_payment_sign S ON S.pay_num = A.num
      WHERE S.pay_num IS NULL AND (A.REQ_ADMIN = 'Y' OR A.REQ_CEO = 'Y')
        AND NOT EXISTS (SELECT 1 FROM app_approval_log L WHERE L.target = 'payment' AND L.target_num = A.num)`,
    [d.admin.slice(0, 45), d.ceo.slice(0, 45), nowKst()],
    db,
  );
  // 굳힌 뒤에 예전 인트라넷에서 다음 단계 승인이 난 건: 비어 있던 그 단계 이름도 채운다 (검토 12-16)
  let n = r.affectedRows;
  for (const [col, flag, name] of [["admin_name", "REQ_ADMIN", d.admin], ["ceo_name", "REQ_CEO", d.ceo]] as const) {
    const u = await exec(
      `UPDATE app_payment_sign S JOIN QUOTATION_PAYMENT A ON A.num = S.pay_num
          SET S.${col} = ?, S.fixed_at = ?
        WHERE S.${col} = '' AND A.${flag} = 'Y'
          AND NOT EXISTS (SELECT 1 FROM app_approval_log L WHERE L.target = 'payment' AND L.target_num = A.num)`,
      [name.slice(0, 45), nowKst()],
      db,
    );
    n += u.affectedRows;
  }
  return n;
}

/** 굳혀 둔 결재란 이름을 지운다: 승인이 풀렸거나(반려·승인 취소) 그 번호의 페이먼트가 새로 저장·삭제됐을 때 */
export const dropFixedSign = (num: number, db: Db = pool()) => exec("DELETE FROM app_payment_sign WHERE pay_num = ?", [num], db);

/** 결재 칸 정렬: 화면 글자와 같은 차례(요청 전 → 대기 → 반려 → 승인) */
const stepRank = (col: string) =>
  `CASE WHEN TRIM(A.${col}) = 'Y' THEN 3 WHEN TRIM(A.PAY_STATUS) = 'R' THEN 2
        WHEN COALESCE(TRIM(A.PAY_STATUS), '') <> 'Y' AND COALESCE(TRIM(A.REQ_MANAGER), '') <> 'Y' THEN 0 ELSE 1 END`;
/** 목록 머리글 정렬: 칸 이름 → 정렬 식 */
export const PAYMENT_SORT: Record<string, string> = {
  num: "A.num",
  project: sqlText("B.project_name"),
  company: sqlText("A.com_name"),
  app: "A.app_date",
  pdate: sqlDate("B.project_date"),
  money: sqlMoney("A.pay_money"),
  paydate: sqlDate("A.pay_date"),
  due: "D.due_date",
  writer: `COALESCE(${sqlText("M.neo_name")}, ${sqlText("A.pay_wirteid")})`,
  leader: stepRank("REQ_MANAGER"),
  admin: stepRank("REQ_ADMIN"),
  ceo: stepRank("REQ_CEO"),
};

export async function listPayments(f: PaymentFilter, m: Member, offset: number, limit: number, sort?: Sort) {
  const w = where(f, m);
  const list = await rows<PaymentRow>(
    `SELECT A.*, ${LEADER_NOW},
       (SELECT QL.pay_status FROM QUOTATION_LINE QL WHERE QL.pro_num = A.pro_num AND QL.num = CAST(SUBSTRING_INDEX(A.quo_num, ',', 1) AS UNSIGNED) LIMIT 1) AS line_status,
       B.project_name, B.project_date, M.neo_name AS writer_name, DATE_FORMAT(D.due_date, '%Y-%m-%d') AS due_date
     FROM QUOTATION_PAYMENT A
     LEFT JOIN fone_project B ON A.pro_num = B.pro_num
     LEFT JOIN fone_member M ON M.neo_id = A.pay_wirteid
     LEFT JOIN app_payment_due D ON D.pay_num = A.num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, PAYMENT_SORT, "A.app_date DESC, A.num DESC")} LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  // 묶인 줄의 지금 실행가 합계. 보이는 요청서의 줄만 번호로 한 번에 읽는다 (요청서마다 줄 표를 훑지 않게)
  const picked = list.map((p) => parseQuoNums(p.quo_num));
  const all = [...new Set(picked.flat())];
  const byNum = new Map<number, { pro_num: number; quo_execute: number | null }>();
  for (let i = 0; i < all.length; i += 1000) {
    const part = all.slice(i, i + 1000);
    for (const l of await rows<{ num: number; pro_num: number; quo_execute: number | null }>(`SELECT num, pro_num, quo_execute FROM QUOTATION_LINE WHERE num IN (${inList(part)})`, part))
      byNum.set(Number(l.num), l);
  }
  list.forEach((p, i) => {
    const mine = picked[i].map((n) => byNum.get(n)).filter((l) => l && Number(l.pro_num) === Number(p.pro_num));
    // 묶인 줄이 하나라도 지워졌으면 합계를 내지 않는다: 상세 화면처럼 「실행가와 다름」을 보이지 않는다 (점검 B-08)
    p.exec_sum = mine.length && mine.length === picked[i].length ? mine.reduce((s, l) => s + Number(l!.quo_execute ?? 0), 0) : null;
  });
  const frozen = await frozenCalcs(list.map((p) => p.num));
  for (const p of list) p.frozen_pay = frozenPayOf(frozen.get(Number(p.num)), p.exec_sum);
  const total =
    (await one<{ n: number }>(
      `SELECT COUNT(*) n FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql}`,
      w.params,
    ))?.n ?? 0;
  return { list, total };
}

/** 화면을 연 뒤(또는 저장 직전 확인한 뒤)에 묶인 줄의 실행가가 바뀌었다. 금액을 새 실행가로 다시 채워 보여 줘야 한다 */
export class LinesChanged extends FormError {}
export const LINES_CHANGED = "이 화면을 연 뒤에 줄의 실행가가 바뀌었습니다. 새 실행가로 금액을 다시 채웠으니 확인하고 다시 저장해 주세요.";

export type PaymentInput = {
  pay_money: string;
  tax: string;
  pay_name: string;
  pay_phone: string;
  pay_date: string;
  pay_account: string;
  remark: string;
};

/** 줄의 실행가 합계 */
export const execSum = (lines: Pick<Line, "quo_execute">[]) => lines.reduce((s, l) => s + Number(l.quo_execute ?? 0), 0);

const inList = (nums: number[]) => nums.map(() => "?").join(",");

/** 줄을 잠그고 읽는다. 같은 줄로 두 사람이 동시에 지급요청서를 만들지 못하게 하는 자물쇠. */
const lockLines = (proNum: number, nums: number[], db: Db) =>
  rows<Line>(`SELECT * FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (${inList(nums)}) ORDER BY num ASC FOR UPDATE`, [proNum, ...nums], db);

/**
 * 지급요청서 저장 (옛 poppaymentsubmit). 새로 만들면 줄은 '임시저장'.
 * 줄을 잠근 뒤 상태를 다시 확인하므로, 저장을 두 번 누르거나 두 사람이 동시에 눌러도 한 장만 만들어진다.
 * request 를 주면 저장과 승인요청을 한 번에 한다.
 */
export async function savePayment(opts: {
  existing: Payment | undefined;
  proNum: number;
  lineNums: number[];
  input: PaymentInput;
  writer: Member;
  leaderId: string | null;
  request?: (p: Payment) => RequestStep;
  actor: Member;
  /** 금액을 정할 때 본 줄 실행가 합계. 주면 줄을 잠근 뒤 지금 합계와 같을 때만 저장한다 (옛 금액으로 올라가는 것을 막는다) */
  lineSum?: number;
  /** 같은 트랜잭션 안에서 함께 저장할 것(계좌·확정 금액·사유 등). 승인요청 전에 부른다 (점검 B-02) */
  alsoSave?: (id: number, c: Db) => Promise<void>;
}): Promise<number> {
  const { existing, proNum, lineNums, input, writer, leaderId, actor } = opts;
  return tx(async (c) => {
    const lines = await lockLines(proNum, lineNums, c);
    if (!lines.length || lines.length !== lineNums.length)
      throw new FormError("페이먼트로 올릴 줄을 찾을 수 없습니다. 그사이 줄이 지워졌을 수 있습니다. 실행가·페이먼트 등록 화면에서 다시 골라 주세요.");
    if (opts.lineSum !== undefined && execSum(lines) !== opts.lineSum) throw new LinesChanged(LINES_CHANGED);
    const companies = [...new Set(lines.map((l) => (l.quo_company ?? "").trim()))];
    if (companies.length !== 1 || !companies[0])
      throw new FormError("「그룹페이먼트」는 업체명이 같은 줄끼리만 할 수 있습니다. 업체명이 빈 줄은 실행가·페이먼트 등록 화면에서 먼저 채워 주세요.");
    const company = companies[0];
    if (company.length > 45)
      throw new FormError(`업체명이 ${company.length}자입니다. 페이먼트에는 45자까지 들어갑니다. 실행가·페이먼트 등록 화면에서 줄의 업체명을 줄여 주세요.`);
    let id: number;
    if (existing) {
      const cur = await lockPayment(existing.num, c);
      if (!cur) throw new FormError("페이먼트가 그사이 삭제되었습니다.");
      if (!paymentEditable(cur)) throw new FormError("그사이 승인이 나서 페이먼트를 고칠 수 없습니다.");
      // 등록일(app_date)은 처음 만든 날 그대로 둔다
      await exec(
        `UPDATE QUOTATION_PAYMENT SET pay_money=?, tax=?, pay_name=?, pay_phone=?, pay_date=?, pay_account=?, remark=?, com_name=?
         WHERE num = ?`,
        [input.pay_money, input.tax, input.pay_name, input.pay_phone, input.pay_date, input.pay_account, input.remark, company, existing.num],
        c,
      );
      id = existing.num;
    } else {
      for (const l of lines) {
        const st = (l.pay_status ?? LINE_STATUS.registered).trim();
        if (st !== LINE_STATUS.registered && st !== "페이먼트") throw new FormError(`${l.num}번 줄은 이미 페이먼트 결재 중입니다(${st}). 실행가·페이먼트 등록 화면에서 다시 확인해 주세요.`);
        const dup = await paymentForLine(proNum, l.num, c);
        if (dup) throw new FormError(`${l.num}번 줄은 이미 페이먼트(P.NO ${dup.num})가 있습니다.`);
      }
      const r = await exec(
        `INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_wirteid, paywrite_name, pay_money, pay_name, pay_phone, pay_date, pay_account,
           remark, com_name, REQ_MANAGER_ID, tax, app_date, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'N','N','N')`,
        [
          proNum, lineNums.join(","), writer.neo_id, writer.neo_name, input.pay_money, input.pay_name, input.pay_phone,
          input.pay_date, input.pay_account, input.remark, company, leaderId, input.tax, nowKst(),
        ],
        c,
      );
      await setLineStatus(proNum, lineNums, LINE_STATUS.draft, c);
      id = r.insertId;
    }
    if (opts.alsoSave) await opts.alsoSave(id, c);
    if (opts.request) {
      const fresh = (await getPayment(id, c))!;
      if (!paymentRequestable(fresh)) throw new FormError("이미 승인요청한 페이먼트입니다.");
      await applyRequest(fresh, opts.request(fresh), actor, c);
    }
    return id;
  });
}

export type RequestStep = {
  REQ_MANAGER: string;
  REQ_MANAGER_ID: string | null;
  REQ_ADMIN: string;
  REQ_CEO: string;
  lineStatus: string;
  /** 작성자 단계까지 자동 통과할 때 팀장 칸에 적을 이름 */
  managerName?: string;
};

async function applyRequest(p: Payment, t: RequestStep, actor: Member, c: Db) {
  await exec(
    "UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER=?, REQ_MANAGER_ID=?, REQ_ADMIN=?, REQ_CEO=? WHERE num = ?",
    [t.REQ_MANAGER, t.REQ_MANAGER_ID, t.REQ_ADMIN, t.REQ_CEO, p.num],
    c,
  );
  if (t.REQ_MANAGER === "Y")
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ? WHERE num = ?", [t.managerName ?? actor.neo_name, p.num], c);
  await setLineStatus(p.pro_num, parseQuoNums(p.quo_num), t.lineStatus, c);
  await logApproval("payment", p.num, p.pro_num, "request", actor, "", c);
  // 자동 통과한 관리팀·대표 단계도 그때의 이름을 남긴다. 인쇄본 결재란이 나중에 담당자가 바뀌어도 달라지지 않는다
  const auto = { ...actor, neo_id: t.REQ_MANAGER_ID ?? actor.neo_id, neo_name: t.managerName ?? actor.neo_name };
  if (t.REQ_ADMIN === "Y") await logApproval("payment", p.num, p.pro_num, "adminApprove", auto, "자동 통과(작성자 단계)", c);
  if (t.REQ_CEO === "Y") await logApproval("payment", p.num, p.pro_num, "ceoApprove", auto, "자동 통과(작성자 단계)", c);
}

/** 관리팀이 지급예정일을 따로 저장할 수 있는 상태: 승인요청이 올라와 관리팀이 승인할 수 있을 때부터, 그리고 승인한 뒤 (사용자 요청 2026-11-26) */
// 관리팀 결재 차례(승인요청 뒤)부터. 자기 건 승인 금지(점검 B-01)와 별개로 지급 일정은 자기 건도 적을 수 있다 → adminReject 로 본다
export const dueEditable = (actor: Member, p: Payment) =>
  isAdminTeam(actor) && ((p.REQ_ADMIN ?? "").trim() === "Y" || paymentActions(actor, p).includes("adminReject"));

/**
 * 지급예정일만 따로 저장. 지급요청서를 잠근 뒤 지금도 저장할 수 있는 상태인지 다시 본다
 * (그사이 반려·삭제됐으면 저장하지 않는다. 반려는 날짜를 지우므로 뒤늦은 저장이 날짜를 되살리면 안 된다).
 * 돌려주는 값: 바꾸기 전 날짜. 저장할 수 없으면 null.
 */
export async function saveDueChecked(num: number, iso: string, actor: Member): Promise<{ before: string } | null> {
  return tx(async (c) => {
    const p = await lockPayment(num, c);
    if (!p || !dueEditable(actor, p)) return null;
    const before = (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [num], c))?.d ?? "";
    if (before !== iso) await saveDue(num, iso, actor, c);
    return { before };
  });
}

/**
 * 결재 한 단계. 잠근 뒤 지금 상태에서 그 결재가 가능한지 다시 확인한다.
 * 그사이 다른 사람이(또는 내가 다른 창에서) 이미 처리했으면 아무것도 바꾸지 않고 null 을 돌려준다.
 */
export async function applyPaymentAction(
  num: number,
  action: Exclude<PaymentAction, "delete">,
  actor: Member,
  reason: string,
  seen?: (p: Payment) => boolean,
  /** 관리팀 승인과 함께 적는 지급예정일("2026-12-10", 빈 값이면 지움). undefined면 건드리지 않는다. 승인과 같은 트랜잭션에서 저장한다 (검토 12-16) */
  due?: string,
): Promise<(Payment & { dueBefore?: string }) | null> {
  const t = paymentTransition(action);
  return tx(async (c) => {
    const p = await lockPayment(num, c);
    if (!p || !paymentActions(actor, p).includes(action)) return null;
    // 승인: 결재자가 화면에서 본 내용 그대로일 때만 받는다
    if (!t.needsReason && seen && !seen(p))
      throw new FormError("이 화면을 연 뒤에 작성자가 페이먼트 내용을 고쳤습니다. 화면을 새로 불러왔으니 내용을 다시 확인하고 승인해 주세요.");
    const keys = Object.keys(t.set) as (keyof typeof t.set)[];
    if (keys.length) {
      await exec(
        `UPDATE QUOTATION_PAYMENT SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE num = ?`,
        [...keys.map((k) => t.set[k]), p.num],
        c,
      );
    }
    if (action === "leaderApprove")
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ?, REQ_MANAGER_ID = ? WHERE num = ?", [actor.neo_name, actor.neo_id, p.num], c);
    await setLineStatus(p.pro_num, parseQuoNums(p.quo_num), t.lineStatus, c);
    // 반려되면 결재가 처음부터 다시 시작되므로 관리팀이 적어 둔 지급예정일도 지운다
    if (t.needsReason) await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [p.num], c);
    // 반려·승인 취소로 승인이 풀리면 굳혀 둔 결재란 이름도 지운다 (다시 승인하는 사람의 이름이 결재 기록에 남는다)
    if (t.needsReason) await dropFixedSign(p.num, c);
    await logApproval("payment", p.num, p.pro_num, action, actor, reason, c);
    // 승인이면: 옛 인트라넷에서 승인된 앞 단계의 결재란 이름을 이때 굳힌다 (화면을 열 때 적지 않도록. 점검 B-10)
    if (!t.needsReason) {
      const now = { ...p, ...t.set };
      await fixSigns(p.num, { admin: (now.REQ_ADMIN ?? "").trim() === "Y", ceo: (now.REQ_CEO ?? "").trim() === "Y" }, c);
    }
    if (action === "adminApprove" && due !== undefined) {
      const dueBefore = (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [p.num], c))?.d ?? "";
      if (dueBefore !== due) await saveDue(p.num, due, actor, c);
      return { ...p, dueBefore };
    }
    return p;
  });
}

export async function deletePayment(num: number, actor: Member): Promise<Payment | null> {
  return tx(async (c) => {
    const p = await lockPayment(num, c);
    if (!p || !paymentActions(actor, p).includes("delete")) return null;
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [p.num], c);
    // 이 번호에 붙여 둔 기록도 함께 지운다 (남으면 나중에 같은 번호의 다른 건에 붙는다)
    for (const { table } of PAYMENT_TABLES) await exec(`DELETE FROM ${table} WHERE pay_num = ?`, [p.num], c);
    // 법인카드 줄은 건드리지 않는다
    const nums = parseQuoNums(p.quo_num);
    if (nums.length)
      await exec(
        `UPDATE QUOTATION_LINE SET pay_status = ? WHERE pro_num = ? AND num IN (${inList(nums)}) AND (pay_status IS NULL OR pay_status <> ?)`,
        [LINE_STATUS.registered, p.pro_num, ...nums, LINE_STATUS.card],
        c,
      );
    await logApproval("payment", p.num, p.pro_num, "delete", actor, "", c);
    return p;
  });
}

/**
 * 지급요청서에서 확정한 공급가·세액. 저장해 둔 것이 없으면(옛 요청서) undefined.
 * line_sum 은 그때 묶인 줄의 실행가 합계 (이 칸이 생기기 전에 저장한 요청서는 null)
 */
export const paymentAmount = (num: number) =>
  one<{ supply: number; tax_amount: number; line_sum: number | null }>("SELECT supply, tax_amount, line_sum FROM app_payment_amount WHERE pay_num = ?", [num]);

export async function savePaymentAmount(num: number, supply: number, taxAmount: number, lineSum: number | null = null, db: Db = pool()) {
  await exec(
    `INSERT INTO app_payment_amount (pay_num, supply, tax_amount, line_sum, updated_at) VALUES (?,?,?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE supply = new_row.supply, tax_amount = new_row.tax_amount, line_sum = new_row.line_sum, updated_at = new_row.updated_at`,
    [num, supply, taxAmount, lineSum, nowKst()],
    db,
  );
}

export type FrozenCalc = { line_sum: number; calc_pay: number };

/** 세금 식을 바꾸기 전에 적어 둔 금액 (페이먼트 번호 → 그때의 줄 실행가 합계·실행가 기준 지급 금액) */
export async function frozenCalcs(nums: number[]): Promise<Map<number, FrozenCalc>> {
  const out = new Map<number, FrozenCalc>();
  for (let i = 0; i < nums.length; i += 1000) {
    const part = nums.slice(i, i + 1000);
    for (const r of await rows<FrozenCalc & { pay_num: number }>(`SELECT pay_num, line_sum, calc_pay FROM app_payment_calc WHERE pay_num IN (${inList(part)})`, part))
      out.set(Number(r.pay_num), r);
  }
  return out;
}

/** 적어 둔 금액은 줄의 실행가 합계가 그때와 같을 때만 쓴다 */
export const frozenPayOf = (f: FrozenCalc | undefined, execSum: number | null | undefined): number | null =>
  f && execSum !== null && execSum !== undefined && Number(f.line_sum) === Number(execSum) ? Number(f.calc_pay) : null;

/** 페이먼트를 다시 저장하면 그때부터는 지금 식으로 계산한다 */
export const dropFrozenCalc = (num: number, db: Db = pool()) => exec("DELETE FROM app_payment_calc WHERE pay_num = ?", [num], db);

/**
 * 세금 구분의 식·이름을 바꾸기 직전에 부른다: 모든 페이먼트의 「실행가 기준 지급 금액」을 바꾸기 전 식으로 적어 둔다.
 * 이미 적어 둔 건은 줄의 실행가 합계가 그대로이면 건드리지 않는다(더 예전 식으로 적은 값이 맞다).
 * 돌려주는 값: 새로 적은 건수
 */
export async function freezePayCalcs(rules: readonly TaxRule[]): Promise<number> {
  const pays = await rows<{ num: number; pro_num: number; quo_num: string | null; tax: string | null }>("SELECT num, pro_num, quo_num, tax FROM QUOTATION_PAYMENT");
  const lines = new Map<number, { pro_num: number; quo_execute: number | null }>();
  for (const l of await rows<{ num: number; pro_num: number; quo_execute: number | null }>("SELECT num, pro_num, quo_execute FROM QUOTATION_LINE")) lines.set(Number(l.num), l);
  const had = await frozenCalcs(pays.map((p) => p.num));
  const now = nowKst();
  const add: (number | string)[][] = [];
  for (const p of pays) {
    const mine = parseQuoNums(p.quo_num).map((n) => lines.get(n)).filter((l) => l && Number(l.pro_num) === Number(p.pro_num));
    if (!mine.length) continue;
    const sum = mine.reduce((s, l) => s + Number(l!.quo_execute ?? 0), 0);
    if (frozenPayOf(had.get(Number(p.num)), sum) !== null) continue;
    add.push([p.num, sum, taxCalcBy(rules, p.tax, sum).pay, now]);
  }
  for (let i = 0; i < add.length; i += 500) {
    const part = add.slice(i, i + 500);
    await exec(
      `INSERT INTO app_payment_calc (pay_num, line_sum, calc_pay, frozen_at) VALUES ${part.map(() => "(?,?,?,?)").join(",")} AS new_row
       ON DUPLICATE KEY UPDATE line_sum = new_row.line_sum, calc_pay = new_row.calc_pay, frozen_at = new_row.frozen_at`,
      part.flat(),
    );
  }
  return add.length;
}

export async function logMail(paymentNum: number, to: string | null, subject: string, status: string, error = "") {
  await exec(
    "INSERT INTO app_mail_log (payment_num, to_addr, subject, status, error, created_at) VALUES (?,?,?,?,?,?)",
    [paymentNum, to, subject, status, error || null, nowKst()],
  );
}

export type MailLog = { payment_num: number; to_addr: string | null; subject: string; status: string; error: string | null; created_at: string };
/** 최근 메일 발송 기록 (시스템 설정 화면) */
export const recentMailLog = (limit = 10) =>
  rows<MailLog>("SELECT payment_num, to_addr, subject, status, error, created_at FROM app_mail_log ORDER BY id DESC LIMIT ?", [limit]);

/** 지급요청 검색 칸(국·팀·등록자)에 넣을 목록: 이 사람이 볼 수 있는 지급요청에 실제로 있는 값만 (사용자 결정 2026-11-26). 팀은 프로젝트 담당 팀, 등록자는 요청서를 쓴 사람 */
export async function paymentFilterOptions(m: Member): Promise<FilterOptions> {
  const w = where({}, m);
  return toFilterOptions(await rows(
    `SELECT DISTINCT TRIM(A.pay_wirteid) writer, M.neo_name name, B.team team, B.subteam subteam
     FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num LEFT JOIN fone_member M ON M.neo_id = TRIM(A.pay_wirteid)
     WHERE ${w.sql}`, w.params));
}

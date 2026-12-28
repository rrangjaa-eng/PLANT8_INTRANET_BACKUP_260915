import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { amountMatchSql, PAYMENT_TABLES } from "../paymentTables";
import { looseOf, looseSql, orderSql, sqlDate, sqlMoney, sqlText, type Sort } from "../sort";
import { isAdminTeam, isCeo, isMgmt, nameKey, roleOf, roleTeam, sameId, sameName, teamName, type Member } from "../roles";
import { deptIsSql, deptSql, idIsSql, leaderIdSql, memberSeesProjectSql, roleTeamSql, sameIdSql, seeProjectWhere, subteamIsSql, teamNameSql } from "../roleSql";
import { AUTO_PASS_ACTION, lineStatusSql, OLD_INTRANET_ACTION, groupPickProblem, isRejectAction, isOpenLine, LINE_STATUS, linkedExecSum, lineStatusOf, paymentActions, paymentDueEditable, paymentEditable, paymentStageSql, paymentStepRankSql, paymentWaitsSql, paymentRequestable, paymentTransition, type PaymentAction } from "../rules";
import { FormError } from "../form";
import { yes } from "../flags";
import { LINE_BODY, setLineStatus, type LineRow } from "./lines";
import { PAYMENT_LINES_SQL, payHasLineSql, setPaymentLines } from "./paymentLines";
import { logApproval, toFilterOptions, type FilterOptions } from "./projects";
import { yearSql } from "./extraTables";
import { saveDue } from "./paymentDue";
import { decideDue, type DueAsk } from "../payDue";
import { taxCalcBy, type TaxRule } from "../taxFormula";
import { sameVer, STALE_SAVE, verOf } from "../ver";
import { payeesOf } from "./accounts";

export type Payment = {
  num: number;
  pro_num: number;
  pay_wirteid: string | null;
  /**
   * 묶은 견적 줄 번호(순서대로). app_payment_line 에서 읽는다(PAYMENT_LINES_SQL). 옛 칸 quo_num 은 읽지 않는다(paymentLines.ts 머리말)
   */
  line_nums: number[];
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
  /** 지금 팀장 결재할 사람 (LEADER_NOW 로 채운다. 뜻은 rules.ts PaymentFlags.leader_now) */
  leader_now: string | null;
  /** 결재할 팀 이름 (APPROVER_TEAM_SQL, = roles.approverSubteam). 「팀장 없음」 안내가 이 팀을 말한다 */
  approver_team: string | null;
  /**
   * 옛 표 밖에 따로 둔 페이먼트 내용(BODY_EXTRA 로 채운다). 결재 지문(PAYMENT_BODY)에 넣으려고 페이먼트를 읽을 때 늘 함께 읽는다.
   * body_account: 입금 계좌 「은행·계좌번호·예금주」(app_payment_account, 옛 칸 pay_account 는 45자에서 잘린다),
   * body_amount: 확정한 「공급가·세액」(app_payment_amount), body_reason: 지급희망일 사유(app_payment_note). 없으면 null.
   */
  body_account: string | null;
  body_amount: string | null;
  body_reason: string | null;
  /** 묶인 견적 줄의 지금 내용 지문(BODY_LINES) */
  body_lines: string | null;
};

/**
 * 지금 팀장 결재할 사람의 아이디 (팀장 찾기 규칙은 roleSql.leaderIdSql 하나: members.leaderIdForSubteam 과 같은 답).
 * 결재할 팀은 roles.approverSubteam 과 같다: 등록자가 그 프로젝트를 볼 수 있으면(또는 프로젝트가 없으면) 등록자가 지금 속한 팀,
 * 등록자 계정이 없어졌거나 다른 팀으로 옮겨 프로젝트를 볼 수 없으면 프로젝트 담당 팀 (2026-12-17 결정).
 * 그 팀이 비었거나 팀장이 없으면 없음(NULL). 팀장 결재 칸(REQ_MANAGER_ID)은 보지 않는다.
 * 승인요청 때 팀장을 정하는 payments/actions.ts stepFor 와 같은 규칙이다.
 */
/**
 * 결재할 팀 (roles.approverSubteam 의 SQL 판): 등록자가 그 프로젝트를 볼 수 있으면 등록자 팀, 계정이 없어졌거나 팀을 옮겨 못 보면 프로젝트 담당 팀.
 * 지금 팀장(LEADER_NOW_SQL)과 「팀장 없음」 안내의 팀 이름(approver_team)이 모두 이 식 하나에서 나온다.
 */
const APPROVER_TEAM_SQL = `(CASE WHEN EXISTS (SELECT 1 FROM fone_member W0 WHERE ${sameIdSql("W0.neo_id", "A.pay_wirteid")})
  THEN (SELECT CASE WHEN WP.pro_num IS NULL OR ${memberSeesProjectSql("W.", "WP.")} THEN W.neo_subteam ELSE WP.subteam END
        FROM fone_member W LEFT JOIN fone_project WP ON WP.pro_num = A.pro_num
        WHERE ${sameIdSql("W.neo_id", "A.pay_wirteid")} ORDER BY W.neo_no ASC LIMIT 1)
  ELSE (SELECT WP.subteam FROM fone_project WP WHERE WP.pro_num = A.pro_num LIMIT 1) END)`;
const LEADER_NOW_SQL = leaderIdSql(APPROVER_TEAM_SQL);
const LEADER_NOW = `${LEADER_NOW_SQL} AS leader_now, ${APPROVER_TEAM_SQL} AS approver_team`;
/**
 * 따로 둔 페이먼트 내용(paymentTables 의 body). 페이먼트를 읽을 때 늘 함께 읽어 결재 지문에 넣는다.
 * 칸마다 따로 적는다(JSON 배열, verOf 와 같은 방식): 구분 글자로 이어 붙이면 값 안에 그 글자를 넣어 다른 내용을 같은 지문으로 만들 수 있다.
 */
const BODY_TABLES = PAYMENT_TABLES.filter((t) => t.body);
/**
 * 묶인 견적 줄의 지금 내용(lines.LINE_BODY) 지문. 결재자가 본 뒤 가져오기 등으로 줄 실행가·업체가 바뀌면 승인을 받지 않는다.
 * 줄 수가 많아도 잘리지 않게 줄마다 해시해 더한다(GROUP_CONCAT 은 길이 한도에서 잘린다). 칸마다 따로 적는다(JSON 배열).
 */
const LINE_FP = `JSON_ARRAY(${LINE_BODY.map((c) => `BL.${c}`).join(", ")})`;
const BODY_LINES = `(SELECT CONCAT(COUNT(*), ':', COALESCE(SUM(CRC32(${LINE_FP})), 0), ':', COALESCE(BIT_XOR(CAST(CONV(LEFT(SHA1(${LINE_FP}), 15), 16, 10) AS UNSIGNED)), 0))
   FROM app_payment_line BPL JOIN QUOTATION_LINE BL ON BL.num = BPL.line_num WHERE BPL.pay_num = A.num AND BL.pro_num = A.pro_num) AS body_lines`;
const BODY_EXTRA = [
  ...BODY_TABLES.map((t) =>
    `(SELECT JSON_ARRAY(${t.body!.cols.map((c) => `BX.${c}`).join(", ")}) FROM ${t.table} BX WHERE BX.pay_num = A.num) AS ${t.body!.as}`),
  BODY_LINES,
].join(",\n  ");
const PAYMENT_SELECT = `SELECT A.*, ${LEADER_NOW}, ${BODY_EXTRA}, ${PAYMENT_LINES_SQL} FROM QUOTATION_PAYMENT A`;

export const getPayment = (num: number, db: Db = pool()) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ?`, [num], db);
/** 고치기 전에 잠그고 읽는다 (트랜잭션 안에서) */
const lockPayment = (num: number, db: Db) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ? FOR UPDATE`, [num], db);

/**
 * 결재·삭제처럼 페이먼트와 그 줄을 함께 바꿀 때 잠그는 차례: 줄 → 페이먼트.
 * 잠금 차례는 어디서나 프로젝트 → 견적 줄 → 페이먼트 → 법인카드 사용이다(decisions.md 「잠그는 차례」).
 * 저장(savePayment)은 줄부터 잠그는데 결재는 페이먼트부터 잠가, 같은 페이먼트를 동시에 저장·승인하면 드물게 서로 기다리다 「다시 시도」로 끝났다.
 * 줄 목록을 먼저 (잠그지 않고) 읽어 그 줄을 잠근 뒤 페이먼트를 잠그고, 그사이 묶인 줄이 바뀌었으면 다시 한다.
 */
/**
 * 페이먼트를 잠가 읽는(lockPayment·lockPaymentWithLines) 트랜잭션은 모두 이 격리 수준으로 연다. 결재·삭제는 잠그기 전에 줄 목록을 평범하게 읽으므로
 * REPEATABLE READ 에서는 그때의 사진이 굳어, 잠근 페이먼트 행과 함께 읽는 줄 목록·따로 둔 내용(하위 질의)이 잠금을 기다린 사이
 * 커밋된 수정을 못 보고 옛 값으로 나왔다(옛 줄에 상태를 적고, 옛 내용으로 승인 지문을 견줌). READ COMMITTED 는 문장마다 새로 본다.
 */
export const PAYMENT_LOCK_TX = { readCommitted: true };

export async function lockPaymentWithLines(num: number, c: Db): Promise<Payment | undefined> {
  // 다음 회차의 기준은 잠가 읽은 행(p)이다
  let peek = await getPayment(num, c);
  for (let i = 0; i < 3; i++) {
    if (!peek) return undefined;
    if (peek.line_nums.length) await lockLines(peek.pro_num, peek.line_nums, c);
    const p = await lockPayment(num, c);
    if (!p || (p.pro_num === peek.pro_num && p.line_nums.join(",") === peek.line_nums.join(","))) return p;
    peek = p;
  }
  throw new FormError("다른 사람이 이 페이먼트를 고치는 중입니다. 잠시 뒤 다시 눌러 주세요.");
}

/**
 * 결재자가 보고 승인하는 내용의 지문에 쓰는 칸: 승인 버튼을 누르는 사이 등록자가 고쳤으면 승인을 받지 않는다.
 * 화면·인쇄에 보이는 지급 정보 전부다: 옛 표의 칸에 더해 따로 둔 입금 계좌(잘리지 않은 값)·공급가·세액·지급희망일 사유(body_*).
 * 페이먼트에 내용을 더 붙이면(새 app_payment_* 표) paymentTables.ts 에 body 로 적으면 여기에 저절로 들어간다 (tests/payment-body.test.ts 가 확인한다).
 */
export const PAYMENT_BODY = ["pay_money", "tax", "pay_name", "pay_phone", "pay_date", "pay_account", "remark", "com_name", "line_nums", "body_lines", ...BODY_TABLES.map((t) => t.body!.as)];

/** 지급요청서 저장 때 「그사이 남이 고쳤나」 지문에 쓰는 칸: 결재자가 보는 내용 전부 + 결재 상태 */
export const PAYMENT_VER = [...PAYMENT_BODY, "PAY_STATUS", "REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"];

/** 이 줄을 담은 지급요청. 옛 코드는 LIKE '%번호%'라 21이 2160에도 걸렸다. 연결 표(app_payment_line)의 색인으로 정확히 찾는다 */
export async function paymentForLine(proNum: number, lineNum: number, db: Db = pool()): Promise<Payment | undefined> {
  const list = await rows<Payment>(
    `${PAYMENT_SELECT} WHERE A.pro_num = ? AND ${payHasLineSql("A.num", "?")} ORDER BY A.num ASC`,
    [proNum, lineNum],
    db,
  );
  return list[0];
}

export async function paymentsForProject(proNum: number, db: Db = pool()) {
  return rows<Payment>(`${PAYMENT_SELECT} WHERE A.pro_num = ? ORDER BY A.num ASC`, [proNum], db);
}

/** 줄 번호 → 그 줄을 담은 페이먼트 (paymentForLine 과 같게 번호가 가장 작은 것: 목록은 번호 순). 줄 표·줄 일괄 저장이 줄마다 lineStateOf 에 넘긴다 */
export function payByLine(payments: Payment[]): Map<number, Payment> {
  const out = new Map<number, Payment>();
  for (const pay of [...payments].sort((a, b) => a.num - b.num)) for (const n of pay.line_nums) if (!out.has(n)) out.set(n, pay);
  return out;
}
export const linePayments = async (proNum: number, db: Db = pool()) => payByLine(await paymentsForProject(proNum, db));

export type PaymentFilter = {
  gyear?: string;
  team?: string;
  subteam?: string;
  partner?: string;
  /** 업체명이 똑같은 것만 (업체등록 목록의 「페이먼트」 건수에서 연 목록) */
  company?: string;
  writer?: string;
  search?: string; // 페이먼트 번호
  project?: string;
  pro_num?: string;
  confirm?: string; // K | A | Y
  /** 결재 대기: confirm 단계의 승인을 지금 내가 누를 수 있는 건만 (rules.ts paymentActions 와 같은 규칙) */
  mine?: boolean;
  /** 팀장 결재를 기다리는데 결재할 지금 팀장이 없는 건만 (rules.ts paymentStuckNoLeader 와 같은 규칙). 관리팀 결재 대기의 「팀장 없음」 */
  noLeader?: boolean;
  /** 결재 대기: 어느 단계든 지금 내가 승인을 누를 수 있는 건 (confirm K·A·Y 에 mine 을 붙인 셋의 합집합, 한 건은 한 번) */
  awaitsMe?: boolean;
};

function where(f: PaymentFilter, m: Member) {
  const w = ["1=1"];
  const p: unknown[] = [];
  if (f.gyear && /^\d{4}$/.test(f.gyear)) (w.push(`${yearSql("B.")} = ?`), p.push(f.gyear)); // 이월된 프로젝트의 페이먼트는 이월된 해에 나온다
  // 국·팀: 권한과 같은 식으로 견준다(국은 팀에서 계산, 옛 「경영관리」·앞 빈칸 붙은 팀도 같은 팀)
  for (const x of [f.team ? deptIsSql("B.subteam", f.team) : null, f.subteam ? subteamIsSql("B.subteam", f.subteam) : null])
    if (x) (w.push(x.sql), p.push(...x.params));
  if (f.partner) (w.push(looseSql("A.com_name")), p.push(looseOf(f.partner)));
  if (f.company) (w.push(`${teamNameSql("A.com_name")} = ?`), p.push(teamName(f.company)));
  // 등록자: 지급요청서를 쓴 사람(목록의 「등록자」 칸과 같은 사람). 프로젝트를 등록자는 보지 않는다
  if (f.writer) {
    const x = idIsSql("A.pay_wirteid", f.writer);
    (w.push(x.sql), p.push(...x.params));
  }
  // P.NO 칸에 "P.NO 2160"·"#2160"처럼 적어도 숫자만 뽑아 찾는다
  const no = (f.search ?? "").replace(/\D/g, "");
  if (f.search && no) (w.push("A.num = ?"), p.push(Number(no.slice(0, 9))));
  else if (f.search) w.push("1=0");
  if (f.project) (w.push(looseSql("B.project_name")), p.push(looseOf(f.project)));
  if (f.pro_num && /^\d{1,9}$/.test(f.pro_num)) (w.push("A.pro_num = ?"), p.push(Number(f.pro_num)));
  // 결재 구분: 지금 그 단계에서 기다리는 건만 (요청 전·반려 건이 섞이지 않게). 단추와 같은 규칙(rules.ts paymentWaits)
  const waits = paymentWaitsSql("A.");
  const stage = paymentStageSql("A.");
  if (f.confirm === "K") w.push(waits.leader);
  else if (f.confirm === "A") w.push(waits.admin);
  else if (f.confirm === "Y") w.push(waits.ceo);
  // 팀장 승인은 지금 팀장만(팀장 칸에 남은 예전 팀장은 아님), 관리팀 승인은 자기 건이 아닐 때만
  if (f.mine && f.confirm === "K") (w.push(`${LEADER_NOW_SQL} = ?`), p.push(m.neo_id));
  if (f.mine && f.confirm === "A") {
    if (isAdminTeam(m)) {
      const own = idIsSql("A.pay_wirteid", m.neo_id);
      (w.push(`NOT ${own.sql}`), p.push(...own.params));
    }
    else w.push("1=0");
  }
  if (f.awaitsMe) {
    // rules.ts paymentActions 의 승인 단추와 같은 규칙: 팀장 승인은 지금 팀장, 관리팀 승인은 자기 건이 아닐 때, 대표 승인은 대표
    const any: string[] = [`(${waits.leader} AND ${LEADER_NOW_SQL} = ?)`];
    p.push(m.neo_id);
    if (isAdminTeam(m)) {
      const own = idIsSql("A.pay_wirteid", m.neo_id);
      (any.push(`(${waits.admin} AND NOT ${own.sql})`), p.push(...own.params));
    }
    if (isCeo(m)) any.push(waits.ceo);
    w.push(`(${any.join(" OR ")})`);
  }
  if (f.noLeader) w.push(`(${waits.leader} AND ${LEADER_NOW_SQL} IS NULL)`);
  if (f.mine && f.confirm === "Y" && !isCeo(m)) w.push("1=0");
  // 대표 승인 끝·반려·요청 전: 목록 결재 칸과 같은 단계 판단(rules.ts paymentStage)
  else if (f.confirm === "D") w.push(stage.done);
  else if (f.confirm === "R") w.push(stage.rejected);
  else if (f.confirm === "N") w.push(stage.notRequested);
  if (!isMgmt(m)) {
    const see = seeProjectWhere("B.", m)!;
    // 프로젝트가 없는 건은 상세가 열리지 않으므로 목록에도 넣지 않는다(빈 팀 직원은 NULL 이 빈 값으로 맞아 보였다)
    w.push(`(B.pro_num IS NOT NULL AND ${see.sql})`);
    p.push(...see.params);
    // 열람 범위: 본인이 올린 것, 팀장은 자기 팀원이 올린 것, 그리고 내 결재를 기다리는 것
    // 「내 결재를 기다리는 것」은 지금 내가 팀장 결재(승인·반려)를 할 수 있는 건만이다.
    // 결재가 끝난 건은 팀장 결재 칸에 내 이름이 남아 있어도 보이지 않는다 (예전에 팀장이었던 직원에게 남의 요청서가 계속 보였다).
    const team = leaderTeam(m);
    const own = idIsSql("A.pay_wirteid", m.neo_id);
    if (team) (w.push(`(${own.sql} OR ${AWAITS_ME} OR (SELECT ${roleTeamSql("W.neo_subteam")} FROM fone_member W WHERE ${sameIdSql("W.neo_id", "A.pay_wirteid")} ORDER BY W.neo_no ASC LIMIT 1) = ?)`), p.push(...own.params, m.neo_id, team));
    else (w.push(`(${own.sql} OR ${AWAITS_ME})`), p.push(...own.params, m.neo_id));
  }
  return { sql: w.join(" AND "), params: p };
}

/**
 * 나(?)가 지금 이 건의 팀장 결재(승인·반려)를 할 수 있는가 (rules.ts paymentActions 의 팀장 조건과 같다):
 * 지금 팀장이고, 팀장 승인을 기다리거나(관리팀이 먼저 승인했어도) 팀장 승인 뒤 관리팀 승인 전(승인 취소).
 */
const PAY_WAITS = paymentWaitsSql("A.");
const AWAITS_ME = `(${LEADER_NOW_SQL} = ? AND (${PAY_WAITS.leader} OR ${PAY_WAITS.leaderUndo}))`;

/** 기획 팀의 팀장이면 그 팀 이름(roles.roleOf: 팀 칸에서 나온다), 아니면 "" */
function leaderTeam(m: Member) {
  const r = roleOf(m);
  return r.level === "leader" ? r.team : "";
}

type Seen = Pick<Payment, "pay_wirteid" | "REQ_MANAGER_ID" | "PAY_STATUS" | "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "leader_now">;

/** 이 사람이 이 지급요청서를 볼 수 있는가 (목록과 같은 규칙. 프로젝트 열람 여부는 따로 projectFor 로 본다) */
export function canSeePayment(m: Member, pay: Seen, writerSubteam: string | null | undefined) {
  if (isMgmt(m)) return true;
  const id = m.neo_id.trim();
  if (sameId(pay.pay_wirteid, id)) return true;
  // 내 결재를 기다리는 것: 지금 내가 팀장 결재(승인·반려)를 할 수 있는 건만
  if (paymentActions(m, pay).some((a) => a === "leaderApprove" || a === "leaderReject")) return true;
  const team = leaderTeam(m);
  return !!team && sameName(roleTeam(writerSubteam), team);
}

/** 등록자의 지금 팀 */
export async function writerSubteam(pay: Pick<Payment, "pay_wirteid">) {
  if (!pay.pay_wirteid) return null;
  const x = idIsSql("neo_id", pay.pay_wirteid);
  return (await one<{ s: string | null }>(`SELECT neo_subteam s FROM fone_member WHERE ${x.sql} ORDER BY neo_no ASC LIMIT 1`, x.params))?.s ?? null;
}

/** 여러 지급요청서 가운데 이 사람이 열어 볼 수 있는 번호 */
export async function visiblePaymentNums(m: Member, list: (Seen & Pick<Payment, "num">)[]) {
  if (isMgmt(m)) return new Set(list.map((x) => x.num));
  // 아이디는 sameId 규칙(앞뒤 빈칸·대소문자 무시)으로 묶는다: writerSubteam 과 같은 사람을 찾게
  const ids = [...new Set(list.map((x) => teamName(x.pay_wirteid)).filter(Boolean))];
  const teams = new Map<string, string | null>();
  if (ids.length && leaderTeam(m))
    for (const r of await rows<{ neo_id: string; s: string | null }>(
      `SELECT neo_id, neo_subteam s FROM fone_member WHERE ${teamNameSql("neo_id")} IN (${ids.map(() => "?").join(",")}) ORDER BY neo_no ASC`, ids))
      if (!teams.has(nameKey(r.neo_id))) teams.set(nameKey(r.neo_id), r.s);
  return new Set(list.filter((x) => canSeePayment(m, x, teams.get(nameKey(x.pay_wirteid)) ?? null)).map((x) => x.num));
}

export async function paymentVisible(m: Member, pay: Seen) {
  return canSeePayment(m, pay, isMgmt(m) ? null : await writerSubteam(pay));
}

/** due_date: 관리팀이 정한 지급예정일("2026-12-10"), 없으면 null */
export type PaymentRow = Payment & {
  project_name: string | null; project_date: string | null; writer_name: string | null; due_date: string | null;
  /** 묶인 첫 줄의 상태. 결재 기록이 없는 예전 인트라넷 반려 건에서 누가 반려했는지(팀장반려 등)의 근거 (rules.rejectedStepOf) */
  line_status: string | null;
  /** 결재 기록의 마지막 동작: 새 인트라넷에서 반려한 건은 이것으로 반려한 단계를 안다 (rules.rejectedStepOf) */
  last_action: string | null;
  /** 묶인 줄의 지금 실행가 합계 (줄이 모두 지워졌으면 null). 지급 금액이 실행가와 다른지 가릴 때 쓴다 */
  exec_sum: number | null;
  /** 세금 식을 바꾸기 전에 적어 둔 실행가 기준 지급 금액. 없거나 그 뒤 줄의 실행가가 바뀌었으면 null (지금 식으로 계산) */
  frozen_pay: number | null;
};

/** 예전 인트라넷에서 승인돼 결재 기록(승인자 이름)이 없는 단계의 결재란 글자. 누가 승인했는지 모르므로 사람 이름을 짐작하지 않는다 (2026-12-17 결정) */
export const OLD_INTRANET_SIGN = "예전 인트라넷 승인";

/**
 * 결재란 이름(팀장·관리팀·대표, 화면과 인쇄본이 같이 쓴다). 승인이 나 있는 단계만 이름이 있다. 읽기만 한다.
 * 세 칸 모두 같은 규칙이다:
 *  - 새 인트라넷에서 승인한 단계는 결재 기록의 실제 승인자 이름 (마지막 반려 뒤의 것).
 *  - 팀장은 기록이 없으면 팀장 승인 이름 칸(REQ_MANAGER_NAME: 승인·자동 통과 때 적은 이름, 예전 인트라넷이 적은 이름).
 *  - 그래도 없으면(예전 인트라넷에서 승인) 「예전 인트라넷 승인」. 지금 그 역할인 직원·팀장 결재 칸(REQ_MANAGER_ID)의 사람 이름으로 짐작하지 않는다.
 */
export async function signers(
  num: number,
  approved: { leader?: boolean; admin: boolean; ceo: boolean; leaderName?: string | null } = { admin: false, ceo: false },
): Promise<{ leader: string; admin: string; ceo: string }> {
  const list = await rows<{ action: string; actor_name: string }>(
    "SELECT action, actor_name FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id ASC",
    [num],
  );
  let leader = "", admin = "", ceo = "";
  for (const l of list) {
    if (l.action === "leaderApprove") leader = l.actor_name;
    else if (l.action === "adminApprove" || l.action === AUTO_PASS_ACTION.admin) admin = l.actor_name;
    else if (l.action === "ceoApprove" || l.action === AUTO_PASS_ACTION.ceo) ceo = l.actor_name;
    // 반려·예전 인트라넷에서 바뀜: 그 앞 결재자 이름은 지금 결재와 맞지 않는다
    else if (isRejectAction(l.action) || l.action === OLD_INTRANET_ACTION) (leader = ""), (admin = ""), (ceo = "");
  }
  return {
    leader: approved.leader ? leader || (approved.leaderName ?? "").trim() || OLD_INTRANET_SIGN : "",
    admin: approved.admin ? admin || OLD_INTRANET_SIGN : "",
    ceo: approved.ceo ? ceo || OLD_INTRANET_SIGN : "",
  };
}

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
  leader: paymentStepRankSql("leader"),
  admin: paymentStepRankSql("admin"),
  ceo: paymentStepRankSql("ceo"),
};

/** 업체명마다 내가 볼 수 있는 페이먼트 수. 열쇠는 소문자로 바꾼 업체명. listPayments({ company }) 와 같은 조건이라 눌러서 연 목록과 건수가 맞는다 */
export async function paymentCounts(companies: string[], m: Member): Promise<(company: string | null | undefined) => number> {
  const key = (c: string | null | undefined) => teamName(c).toLowerCase();
  const names = [...new Set(companies.map(key).filter(Boolean))];
  const got = new Map<string, number>();
  if (names.length) {
    const w = where({}, m);
    // 같은 이름인지는 DB 가 정한다(Café·Cafe 처럼 DB 만 같다고 보는 이름이 있어, 묶은 뒤 화면 쪽에서 다시 찾으면 0건이 된다)
    const same = `${teamNameSql("A.com_name")} = ?`;
    const r = await one<Record<string, number>>(
      `SELECT ${names.map((_, i) => `SUM(${same}) n${i}`).join(", ")} FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num
       WHERE ${w.sql} AND ${teamNameSql("A.com_name")} IN (${names.map(() => "?").join(",")})`, [...names, ...w.params, ...names]);
    names.forEach((n, i) => got.set(n, Number(r?.[`n${i}`] ?? 0)));
  }
  return (c) => got.get(key(c)) ?? 0;
}

export async function listPayments(f: PaymentFilter, m: Member, offset: number, limit: number, sort?: Sort) {
  const w = where(f, m);
  const list = await rows<PaymentRow>(
    `SELECT A.*, ${LEADER_NOW}, ${BODY_EXTRA}, ${PAYMENT_LINES_SQL},
       (SELECT ${lineStatusSql("QL.")} FROM app_payment_line PL JOIN QUOTATION_LINE QL ON QL.num = PL.line_num
         WHERE PL.pay_num = A.num AND QL.pro_num = A.pro_num ORDER BY PL.pos LIMIT 1) AS line_status,
       (SELECT LG.action FROM app_approval_log LG WHERE LG.target = 'payment' AND LG.target_num = A.num ORDER BY LG.id DESC LIMIT 1) AS last_action,
       B.project_name, B.project_date, M.neo_name AS writer_name, DATE_FORMAT(D.due_date, '%Y-%m-%d') AS due_date
     FROM QUOTATION_PAYMENT A
     LEFT JOIN fone_project B ON A.pro_num = B.pro_num
     LEFT JOIN fone_member M ON ${sameIdSql("M.neo_id", "A.pay_wirteid")}
     LEFT JOIN app_payment_due D ON D.pay_num = A.num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, PAYMENT_SORT, "A.app_date DESC, A.num DESC")} LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  // 묶인 줄의 지금 실행가 합계. 보이는 요청서의 줄만 번호로 한 번에 읽는다 (요청서마다 줄 표를 훑지 않게)
  const picked = list.map((p) => p.line_nums ?? []);
  const all = [...new Set(picked.flat())];
  const byNum = new Map<number, { num: number; pro_num: number; quo_execute: number | null }>();
  for (let i = 0; i < all.length; i += 1000) {
    const part = all.slice(i, i + 1000);
    for (const l of await rows<{ num: number; pro_num: number; quo_execute: number | null }>(`SELECT num, pro_num, quo_execute FROM QUOTATION_LINE WHERE num IN (${inList(part)})`, part))
      byNum.set(Number(l.num), l);
  }
  // 묶인 줄이 하나라도 지워졌으면 합계를 내지 않는다(rules.linkedExecSum, 요청서 화면·적어 두기와 같은 규칙)
  list.forEach((p, i) => (p.exec_sum = linkedExecSum(p, picked[i].flatMap((n) => byNum.get(n) ?? []))));
  const frozen = await frozenCalcs(list.map((p) => p.num));
  for (const p of list) p.frozen_pay = frozenPayOf(frozen.get(Number(p.num)), p.exec_sum);
  const total =
    (await one<{ n: number }>(
      `SELECT COUNT(*) n FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql}`,
      w.params,
    ))?.n ?? 0;
  return { list, total };
}

/**
 * 화면을 연 뒤(또는 저장 직전 확인한 뒤)에 묶인 줄이 바뀌었다(실행가 또는 업체). 저장하지 않았으므로 오류로 돌려보낸다.
 * 줄에 딸린 칸(금액은 실행가 합계, 담당자·계좌는 업체)은 화면이 새 줄의 것으로 다시 시작하고(useKeptValue 의 of), 나머지 적던 칸은 되채운다.
 * 예전엔 저장이 끝난 것처럼(msg) 돌려보내 세부사항·희망일까지 모두 사라졌다(5차 검토 5).
 */
export class LinesChanged extends FormError {}
export const LINES_CHANGED = "이 화면을 연 뒤에 항목의 실행가가 바뀌었습니다. 새 실행가로 금액을 다시 채웠으니 확인하고 다시 저장해 주세요.";
export const PAYEE_CHANGED = "이 화면을 연 뒤에 항목의 업체가 바뀌었습니다. 저장하지 않았으니 업체 담당자·입금 계좌(은행·계좌번호·예금주)가 새 업체 것인지 확인하고 다시 저장해 주세요.";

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
export const execSum = (lines: Pick<LineRow, "quo_execute">[]) => lines.reduce((s, l) => s + Number(l.quo_execute ?? 0), 0);

const inList = (nums: number[]) => nums.map(() => "?").join(",");

/** 줄을 잠그고 읽는다. 같은 줄로 두 사람이 동시에 지급요청서를 만들지 못하게 하는 자물쇠. */
const lockLines = (proNum: number, nums: number[], db: Db) =>
  rows<LineRow>(`SELECT * FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (${inList(nums)}) ORDER BY num ASC FOR UPDATE`, [proNum, ...nums], db);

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
  /** 같은 트랜잭션 안에서 함께 저장할 것(계좌·확정 금액·사유 등). 승인요청 전에 부른다 */
  alsoSave?: (id: number, c: Db) => Promise<void>;
  /**
   * 저장·승인요청을 마친 뒤 같은 트랜잭션에서 할 일(변경 기록). before 는 잠근 뒤 읽은 고치기 전, after 는 방금 저장한 것.
   * 트랜잭션이 끝난 뒤 다시 읽으면 그사이 결재자가 누른 승인까지 이 사람이 고친 것으로 적힌다(2차 검토 16).
   */
  onSaved?: (r: { before: Payment | undefined; after: Payment }, c: Db) => Promise<unknown>;
  /**
   * 화면이 입금 계좌(담당자·계좌)를 고른 업체. 줄을 잠근 뒤 줄의 업체와 같을 때만 저장한다(다르면 LinesChanged(PAYEE_CHANGED)).
   * 새 페이먼트와 업체가 바뀐 페이먼트는 그 업체에 입금 계좌(확인된 등록 계좌)가 있어야 한다(accounts.payeesOf, 화면과 같은 규칙).
   */
  payeeCompany: string;
  /** 고칠 때: 화면을 열 때의 지문(verOf(p, PAYMENT_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 */
  ver?: string;
}): Promise<number> {
  const { existing, proNum, lineNums, input, writer, leaderId, actor } = opts;
  return tx(async (c) => {
    const lines = await lockLines(proNum, lineNums, c);
    if (!lines.length || lines.length !== lineNums.length)
      throw new FormError("페이먼트로 올릴 항목을 찾을 수 없습니다. 그사이 항목이 지워졌을 수 있습니다. 실행가·페이먼트 등록 화면에서 다시 골라 주세요.");
    if (opts.lineSum !== undefined && execSum(lines) !== opts.lineSum) throw new LinesChanged(LINES_CHANGED);
    const why = groupPickProblem(lines.map((l) => l.quo_company));
    if (why) throw new FormError(why);
    const company = (lines[0].quo_company ?? "").trim();
    if (company !== opts.payeeCompany.trim()) throw new LinesChanged(PAYEE_CHANGED);
    const cur = existing ? await lockPayment(existing.num, c) : undefined;
    if (existing && !cur) throw new FormError("페이먼트가 그사이 삭제되었습니다.");
    if (cur && !paymentEditable(cur)) throw new FormError("그사이 승인이 나서 페이먼트를 고칠 수 없습니다.");
    if (cur && !sameVer(opts.ver ?? "", verOf(cur, PAYMENT_VER))) throw new FormError(STALE_SAVE);
    // 입금 계좌를 새로 정하는 때(새 페이먼트, 업체가 바뀐 페이먼트)에는 그 업체에 확인된 등록 계좌가 있어야 한다
    if (!cur || company !== (cur.com_name ?? "").trim()) {
      const { problem } = await payeesOf(company, c);
      if (problem) throw new FormError(problem);
    }
    let id: number;
    if (existing && cur) {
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
        if (lineStatusOf(l) === LINE_STATUS.adjust) throw new FormError(`${l.num}번 항목은 조정 항목(지급 없음)이라 페이먼트로 올리지 않습니다.`);
        if (!isOpenLine(l)) throw new FormError(`${l.num}번 항목은 이미 페이먼트 결재 중입니다(${lineStatusOf(l)}). 실행가·페이먼트 등록 화면에서 다시 확인해 주세요.`);
        const dup = await paymentForLine(proNum, l.num, c);
        if (dup) throw new FormError(`${l.num}번 항목은 이미 페이먼트(P.NO ${dup.num})가 있습니다.`);
      }
      const r = await exec(
        `INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, paywrite_name, pay_money, pay_name, pay_phone, pay_date, pay_account,
           remark, com_name, REQ_MANAGER_ID, tax, app_date, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'N','N','N')`,
        [
          proNum, writer.neo_id, writer.neo_name, input.pay_money, input.pay_name, input.pay_phone,
          input.pay_date, input.pay_account, input.remark, company, leaderId, input.tax, nowKst(),
        ],
        c,
      );
      // 묶은 줄은 연결 표와 옛 칸을 함께 적는 한 곳에서 (paymentLines.setPaymentLines)
      await setPaymentLines(r.insertId, lineNums, c);
      await setLineStatus(proNum, lineNums, LINE_STATUS.draft, c);
      id = r.insertId;
    }
    if (opts.alsoSave) await opts.alsoSave(id, c);
    if (opts.request) {
      const fresh = (await getPayment(id, c))!;
      if (!paymentRequestable(fresh)) throw new FormError("이미 승인요청한 페이먼트입니다.");
      await applyRequest(fresh, opts.request(fresh), actor, c);
    }
    if (opts.onSaved) await opts.onSaved({ before: cur, after: (await getPayment(id, c))! }, c);
    return id;
  }, undefined, PAYMENT_LOCK_TX);
}

export type RequestStep = {
  REQ_MANAGER: string;
  REQ_MANAGER_ID: string | null;
  REQ_ADMIN: string;
  REQ_CEO: string;
  lineStatus: string;
  /** 등록자 단계까지 자동 통과할 때 팀장 칸에 적을 이름 */
  managerName?: string;
};

async function applyRequest(p: Payment, t: RequestStep, actor: Member, c: Db) {
  await exec(
    "UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER=?, REQ_MANAGER_ID=?, REQ_ADMIN=?, REQ_CEO=? WHERE num = ?",
    [t.REQ_MANAGER, t.REQ_MANAGER_ID, t.REQ_ADMIN, t.REQ_CEO, p.num],
    c,
  );
  if (yes(t.REQ_MANAGER))
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ? WHERE num = ?", [t.managerName ?? actor.neo_name, p.num], c);
  await setLineStatus(p.pro_num, p.line_nums, t.lineStatus, c);
  await logApproval("payment", p.num, p.pro_num, "request", actor, "", c);
  // 자동 통과한 관리팀·대표 단계도 그때의 이름을 남긴다. 인쇄본 결재란이 나중에 담당자가 바뀌어도 달라지지 않는다
  const auto = { ...actor, neo_id: t.REQ_MANAGER_ID ?? actor.neo_id, neo_name: t.managerName ?? actor.neo_name };
  // 사람이 누른 승인과 다른 동작(rules.AUTO_PASS_ACTION)으로 남긴다
  if (yes(t.REQ_ADMIN)) await logApproval("payment", p.num, p.pro_num, AUTO_PASS_ACTION.admin, auto, "", c);
  if (yes(t.REQ_CEO)) await logApproval("payment", p.num, p.pro_num, AUTO_PASS_ACTION.ceo, auto, "", c);
}

/** 지급예정일이 바뀔 때 같은 트랜잭션에서 할 일(변경 기록) */
type DueDo = (c: PoolConnection, r: { p: Payment; before: string; after: string }) => Promise<unknown>;

/**
 * 지급예정일만 따로 저장. 지급요청서를 잠근 뒤 지금도 저장할 수 있는 상태인지 다시 본다
 * (그사이 반려·삭제됐으면 저장하지 않는다. 반려는 날짜를 지우므로 뒤늦은 저장이 날짜를 되살리면 안 된다).
 * 돌려주는 값: 바꾸기 전 날짜. 저장할 수 없으면 null.
 */
export async function saveDueChecked(num: number, ask: DueAsk, actor: Member, alsoDo?: DueDo): Promise<{ before: string; after: string; kept: boolean } | null> {
  return tx(async (c) => {
    const p = await lockPayment(num, c);
    if (!p || !paymentDueEditable(actor, p)) return null;
    const before = (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [num], c))?.d ?? "";
    const to = decideDue(before, ask);
    if (before !== to.iso) {
      await saveDue(num, to.iso, actor, c);
      if (alsoDo) await alsoDo(c, { p, before, after: to.iso });
    }
    return { before, after: to.iso, kept: to.kept };
  }, undefined, PAYMENT_LOCK_TX);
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
  /** 결재자가 화면에서 본 내용의 지문(verOf(p, PAYMENT_BODY)). 승인은 지금 내용과 같을 때만 받는다. 반려는 보지 않는다 */
  seen: string,
  /** 관리팀 승인과 함께 적는 지급예정일. undefined면 건드리지 않는다. 승인과 같은 트랜잭션에서 저장하고, 그사이 다른 사람이 바꾼 날짜는 덮지 않는다(payDue.decideDue) */
  due?: DueAsk,
  dueDo?: DueDo,
): Promise<(Payment & { dueBefore?: string; dueAfter?: string }) | null> {
  return tx(async (c) => {
    const p = await lockPaymentWithLines(num, c);
    if (!p || !paymentActions(actor, p).includes(action)) return null;
    const t = paymentTransition(action, p);
    // 승인: 결재자가 화면에서 본 내용 그대로일 때만 받는다
    if (!t.needsReason && !sameVer(seen, verOf(p, PAYMENT_BODY)))
      throw new FormError("이 화면을 연 뒤에 등록자가 페이먼트 내용을 고쳤습니다. 화면을 새로 불러왔으니 내용을 다시 확인하고 승인해 주세요.");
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
    await setLineStatus(p.pro_num, p.line_nums, t.lineStatus, c);
    // 반려되면 결재가 처음부터 다시 시작되므로 관리팀이 적어 둔 지급예정일도 지운다
    if (t.needsReason) await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [p.num], c);
    await logApproval("payment", p.num, p.pro_num, action, actor, reason, c);
    if (action === "adminApprove" && due !== undefined) {
      const dueBefore = (await one<{ d: string }>("SELECT DATE_FORMAT(due_date, '%Y-%m-%d') d FROM app_payment_due WHERE pay_num = ?", [p.num], c))?.d ?? "";
      const to = decideDue(dueBefore, due);
      if (dueBefore !== to.iso) {
        await saveDue(p.num, to.iso, actor, c);
        if (dueDo) await dueDo(c, { p, before: dueBefore, after: to.iso });
      }
      return { ...p, dueBefore, dueAfter: to.iso };
    }
    return p;
  }, undefined, PAYMENT_LOCK_TX);
}

export async function deletePayment(
  num: number,
  actor: Member,
  /** 같은 트랜잭션에서 할 일(변경 기록) */
  alsoDo?: (c: PoolConnection, before: Payment) => Promise<unknown>,
): Promise<Payment | null> {
  return tx(async (c) => {
    const p = await lockPaymentWithLines(num, c);
    if (!p || !paymentActions(actor, p).includes("delete")) return null;
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [p.num], c);
    // 이 번호에 붙여 둔 기록도 함께 지운다 (남으면 나중에 같은 번호의 다른 건에 붙는다)
    for (const { table } of PAYMENT_TABLES) await exec(`DELETE FROM ${table} WHERE pay_num = ?`, [p.num], c);
    // 묶였던 줄을 다시 「페이먼트등록」으로 (법인카드 줄은 setLineStatus 가 늘 뺀다)
    await setLineStatus(p.pro_num, p.line_nums, LINE_STATUS.registered, c);
    await logApproval("payment", p.num, p.pro_num, "delete", actor, "", c);
    if (alsoDo) await alsoDo(c, p);
    return p;
  }, undefined, PAYMENT_LOCK_TX);
}

/**
 * 지급요청서에서 확정한 공급가·세액. 저장해 둔 것이 없으면(옛 요청서) undefined.
 * line_sum 은 그때 묶인 줄의 실행가 합계 (이 칸이 생기기 전에 저장한 요청서는 null)
 * 저장한 뒤 지급 금액·세금 구분이 바뀌었으면(가져오기가 예전 인트라넷 값을 들임) 없는 것으로 본다: 다른 때의 세 값이 함께 보이지 않게 (amountMatchSql)
 */
export const paymentAmount = (num: number, db: Db = pool()) =>
  one<{ supply: number; tax_amount: number; line_sum: number | null }>(
    `SELECT x.supply, x.tax_amount, x.line_sum FROM app_payment_amount x JOIN QUOTATION_PAYMENT q ON q.num = x.pay_num
     WHERE x.pay_num = ? AND ${amountMatchSql("x", "q")}`,
    [num],
    db,
  );

/** 공급가·세액을 확정해 적는다. 그때의 지급 금액·세금 구분(옛 표 값)을 같이 적으므로 페이먼트를 저장한 뒤 같은 트랜잭션에서 부른다 */
export async function savePaymentAmount(num: number, supply: number, taxAmount: number, lineSum: number | null = null, db: Db = pool()) {
  await exec(
    `INSERT INTO app_payment_amount (pay_num, supply, tax_amount, line_sum, updated_at, pay_money, tax)
     SELECT * FROM (SELECT ? AS pay_num, ? AS supply, ? AS tax_amount, ? AS line_sum, ? AS updated_at, q.pay_money, q.tax FROM QUOTATION_PAYMENT q WHERE q.num = ?) AS new_row
     ON DUPLICATE KEY UPDATE supply = new_row.supply, tax_amount = new_row.tax_amount, line_sum = new_row.line_sum, updated_at = new_row.updated_at,
       pay_money = new_row.pay_money, tax = new_row.tax`,
    [num, supply, taxAmount, lineSum, nowKst(), num],
    db,
  );
}

export type FrozenCalc = { line_sum: number; calc_pay: number };

/** 세금 식을 바꾸기 전에 적어 둔 금액 (페이먼트 번호 → 그때의 줄 실행가 합계·실행가 기준 지급 금액) */
export async function frozenCalcs(nums: number[], db: Db = pool()): Promise<Map<number, FrozenCalc>> {
  const out = new Map<number, FrozenCalc>();
  for (let i = 0; i < nums.length; i += 1000) {
    const part = nums.slice(i, i + 1000);
    for (const r of await rows<FrozenCalc & { pay_num: number }>(`SELECT pay_num, line_sum, calc_pay FROM app_payment_calc WHERE pay_num IN (${inList(part)})`, part, db))
      out.set(Number(r.pay_num), r);
  }
  return out;
}

/** 적어 둔 금액은 줄의 실행가 합계가 그때와 같을 때만 쓴다 */
export const frozenPayOf = (f: FrozenCalc | undefined, execSum: number | null | undefined): number | null =>
  f && execSum !== null && execSum !== undefined && Number(f.line_sum) === Number(execSum) ? Number(f.calc_pay) : null;

/** 페이먼트를 다시 저장하면 그때부터는 지금 식으로 계산한다 */
export const dropFrozenCalc = (num: number, db: Db = pool()) => exec("DELETE FROM app_payment_calc WHERE pay_num = ?", [num], db);

/** 페이먼트에 실제로 적힌 세금 구분 이름들 (세금 구분 설정을 바꿀 때 계산이 달라지는 이름이 있는지 가린다.) */
export const paymentTaxNames = async (db: Db = pool()) => (await rows<{ tax: string | null }>("SELECT DISTINCT tax FROM QUOTATION_PAYMENT", [], db)).map((r) => r.tax);

/**
 * 세금 구분의 계산(방식·식)을 바꾸기 직전에 부른다: 모든 페이먼트의 「실행가 기준 지급 금액」을 바꾸기 전 식으로 적어 둔다.
 * 이미 적어 둔 건은 줄의 실행가 합계가 그대로이면 건드리지 않는다(더 예전 식으로 적은 값이 맞다).
 * 설정 저장과 같은 트랜잭션(db)으로 부른다: 하나가 실패하면 둘 다 바뀌지 않는다(반쪽 저장 없음).
 * 돌려주는 값: 새로 적은 건수
 */
export async function freezePayCalcs(rules: readonly TaxRule[], db: Db = pool()): Promise<number> {
  const pays = await rows<{ num: number; pro_num: number; tax: string | null }>("SELECT num, pro_num, tax FROM QUOTATION_PAYMENT", [], db);
  const linesOf = new Map<number, number[]>();
  for (const r of await rows<{ pay_num: number; line_num: number }>("SELECT pay_num, line_num FROM app_payment_line ORDER BY pay_num, pos", [], db)) {
    const k = Number(r.pay_num);
    linesOf.set(k, [...(linesOf.get(k) ?? []), Number(r.line_num)]);
  }
  const lines = new Map<number, { num: number; pro_num: number; quo_execute: number | null }>();
  for (const l of await rows<{ num: number; pro_num: number; quo_execute: number | null }>("SELECT num, pro_num, quo_execute FROM QUOTATION_LINE", [], db)) lines.set(Number(l.num), l);
  const had = await frozenCalcs(pays.map((p) => p.num), db);
  const now = nowKst();
  const add: (number | string)[][] = [];
  for (const p of pays) {
    // 목록·요청서와 같은 합계(rules.linkedExecSum): 묶인 줄이 지워졌으면 적지 않는다
    const sum = linkedExecSum({ pro_num: p.pro_num, line_nums: linesOf.get(Number(p.num)) ?? [] }, (linesOf.get(Number(p.num)) ?? []).flatMap((n) => lines.get(n) ?? []));
    if (sum === null) continue;
    if (frozenPayOf(had.get(Number(p.num)), sum) !== null) continue;
    add.push([p.num, sum, taxCalcBy(rules, p.tax, sum).pay, now]);
  }
  for (let i = 0; i < add.length; i += 500) {
    const part = add.slice(i, i + 500);
    await exec(
      `INSERT INTO app_payment_calc (pay_num, line_sum, calc_pay, frozen_at) VALUES ${part.map(() => "(?,?,?,?)").join(",")} AS new_row
       ON DUPLICATE KEY UPDATE line_sum = new_row.line_sum, calc_pay = new_row.calc_pay, frozen_at = new_row.frozen_at`,
      part.flat(),
      db,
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

/** 지급요청 검색 칸(국·팀·등록자)에 넣을 목록: 이 사람이 볼 수 있는 지급요청에 실제로 있는 값만. 팀은 프로젝트 담당 팀, 등록자는 요청서를 쓴 사람 */
export async function paymentFilterOptions(m: Member): Promise<FilterOptions> {
  const w = where({}, m);
  return toFilterOptions(await rows(
    `SELECT DISTINCT ${teamNameSql("A.pay_wirteid")} writer, M.neo_name name, IF(B.pro_num IS NULL, NULL, ${deptSql("B.subteam")}) team, ${roleTeamSql("B.subteam")} subteam
     FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num LEFT JOIN fone_member M ON ${sameIdSql("M.neo_id", "A.pay_wirteid")}
     WHERE ${w.sql}`, w.params));
}

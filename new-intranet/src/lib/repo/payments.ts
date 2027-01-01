import type { Due } from "@/lib/homeBand";
import { readYear } from "../settingsRules";
import { NAMES_SHOWN } from "../namesFrom";
import { addDaysIso, cmpYmd, isoOf, kstTodayIso, parseYmd, showDate } from "../dates";
import { exec, nowKst, one, rows, snapshot, tx, type Db, pool } from "../db";
import { amountMatchSql, goneSql, PAYMENT_TABLES } from "../paymentTables";
import { amountIs } from "../money";
import { filesSeen } from "../fileKinds";
import { anyOf, looseIs, looseOf, looseSql, orderRange, orderSql, sqlDate, sqlMoney, sqlText, type Sort } from "../sort";
import { canSeeProject, isAdminTeam, isCeo, isMgmt, nameKey, roleOf, roleTeam, sameId, sameName, teamName, type Member } from "../roles";
import { activeSql, deptIsSql, deptSql, idIsSql, isLeaderSql, leaderIdSql, memberSeesProjectSql, roleTeamSql, sameIdSql, seeProjectWhere, subteamIsSql, teamNameSql } from "../roleSql";
import { approveBlock, AUTO_PASS_ACTION, CEO_OWN_REQUEST, finishesPayment, PAYMENT_ACTION_LABEL, lineStatusSql, OLD_INTRANET_ACTION, groupPickProblem, ownPaymentRule, REQUEST_AGAIN, isRejectAction, isOpenLine, LINE_STATUS, linkedExecSum, lineStatusOf, paymentActions, paymentDueEditable, paymentEditable, paymentStage, paymentStageSql, paymentStepRankSql, paymentWaitsSql, paymentRequestable, paymentTransition, type PaymentAction } from "../rules";
import { FormError, StaleForm } from "../form";
import { holdActorRole } from "../audit";
import { yes, yesSql } from "../flags";
import { LINE_BODY, rowSetSig, setLineStatus, type LineRow } from "./lines";
import { LINES_GONE_SQL, PAYMENT_LINES_SQL, payHasLineSql, setPaymentLines } from "./paymentLines";
import { getMemberById, holdMembersInOrder, personNames } from "./members";
import { lockProject, lockSeenProject, logApproval, NOT_SEEN, toFilterOptions, type FilterOptions, type Project } from "./projects";
import { yearSql } from "./extraTables";
import { saveDue } from "./paymentDue";
import { undoExecGap } from "./paymentAdjust";
import { PAY_COMPANY, PAY_PARTNER_JOIN, payPartnerIs, payPartnerLike } from "./paymentPartner";
import { decideDue, type DueAsk } from "../payDue";
import { taxCalcBy, taxCalcChanged, type TaxRule } from "../taxFormula";
import { checkSeen } from "../fresh";
import { sameVer, STALE_DELETE, STALE_SAVE, verOf } from "../ver";
import { payeesOf, payeesVer } from "./accounts";
import { fileSay } from "../fileLog";
import { auditDue, auditPayment, DUE_WITH_APPROVAL } from "./paymentAudit";
import { dropRejected, keepRejected } from "./paymentReject";
import { checkRound, isRequestSql, ROUND_MOVED, roundSql, splitDueSeen } from "../round";
import { lockTaxRules } from "../settings";

export type Payment = {
  num: number;
  pro_num: number;
  pay_wirteid: string | null;
  /** 처음 저장할 때의 등록자 이름(계정이 없어져도 남는다) */
  paywrite_name: string | null;
  /**
   * 묶은 견적 줄 번호(순서대로). app_payment_line 에서 읽는다(PAYMENT_LINES_SQL). 옛 칸 quo_num 은 읽지 않는다(paymentLines.ts 머리말)
   */
  line_nums: number[];
  /** 묶인 항목이 삭제되었는가 (LINES_GONE_SQL) */
  lines_gone: number;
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
  /** 결재한 팀으로서 이 건을 보는 팀 (SEE_TEAM_SQL). 팀장 승인 전이면 approver_team, 승인이 났으면 그때 결재한 팀 */
  see_team: string | null;
  /** 프로젝트의 지금 담당 팀 (열람 범위: 팀장은 자기 팀이 맡은 프로젝트의 페이먼트를 본다). 옛 표에 저장된 칸 pro_team 과 이름을 달리해 가리지 않는다 */
  project_team: string | null;
  /** 프로젝트의 공통 여부. 담당 팀(project_team)과 함께 이 건의 프로젝트를 볼 수 있는지 가린다 */
  pro_common: string | null;
  /** 관리팀이 정한 지급예정일("2026-12-10"), 없으면 null (DUE_DATE 로 채운다) */
  due_date: string | null;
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
  /** 붙은 증빙 파일의 지문 (paymentTables 의 app_payment_file) */
  body_files: string | null;
  /** 결재 기록의 마지막 동작 (뜻은 rules.ts PaymentFlags.last_action) */
  last_action: string | null;
  /** 승인요청 차례 (lib/round.ts) */
  round: number;
};

/**
 * 결재할 팀 (roles.approverSubteam 의 SQL 판, 2026-12-17 결정): 등록자가 그 프로젝트를 볼 수 있으면(또는 프로젝트가 없으면) 등록자가 지금 속한 팀,
 * 계정이 없어졌거나 팀을 옮겨 못 보면 프로젝트 담당 팀. 승인요청 때 팀장을 정하는 payments/actions.ts stepFor 와 같은 규칙이다.
 */
const APPROVER_TEAM_SQL = `(CASE WHEN EXISTS (SELECT 1 FROM fone_member W0 WHERE ${sameIdSql("W0.neo_id", "A.pay_wirteid")})
  THEN (SELECT CASE WHEN WP.pro_num IS NULL OR ${memberSeesProjectSql("W.", "WP.")} THEN W.neo_subteam ELSE WP.subteam END
        FROM fone_member W LEFT JOIN fone_project WP ON WP.pro_num = A.pro_num
        WHERE ${sameIdSql("W.neo_id", "A.pay_wirteid")} ORDER BY W.neo_no ASC LIMIT 1)
  ELSE (SELECT WP.subteam FROM fone_project WP WHERE WP.pro_num = A.pro_num LIMIT 1) END)`;
/**
 * 결재한 팀으로서 이 건을 볼 수 있는 팀. 결재할 팀(APPROVER_TEAM_SQL)은 등록자가 「지금」 속한 팀이라 등록자가 옮기면 바뀐다.
 * 그래서 팀장 승인이 난 건은 그때 적어 둔 팀(app_payment_team)으로 본다. 적어 둔 것이 없는 건(예전 인트라넷에서 승인)은
 * 승인한 팀장(REQ_MANAGER_ID)이 지금도 이끄는 팀이고, 그마저 없으면 없음(프로젝트 담당 팀장·관리팀·대표·본인만 본다).
 */
const SEE_TEAM_SQL = `(CASE WHEN ${yesSql("A.REQ_MANAGER")} THEN COALESCE(
    (SELECT PT.team FROM app_payment_team PT WHERE PT.pay_num = A.num),
    (SELECT LM.neo_subteam FROM fone_member LM WHERE ${sameIdSql("LM.neo_id", "A.REQ_MANAGER_ID")} AND ${activeSql("LM.")} AND ${isLeaderSql("LM.")} ORDER BY LM.neo_no ASC LIMIT 1))
  ELSE ${APPROVER_TEAM_SQL} END)`;
/**
 * 지금 팀장 결재할(승인한 뒤에는 취소할) 사람의 아이디. 팀장 찾기 규칙은 roleSql.leaderIdSql 하나(members.leaderIdForSubteam 과 같은 답).
 * 팀은 「보는 팀」(SEE_TEAM_SQL)과 같은 하나다: 승인 뒤에도 등록자의 지금 팀으로 찾으면, 등록자가 팀을 옮긴 순간 결재한 팀장은 취소를 못 하고
 * 결재하지 않은 새 팀의 팀장이 취소할 수 있었다. 그 팀이 비었거나 팀장이 없으면 없음(NULL). 팀장 결재 칸(REQ_MANAGER_ID)의 사람은 보지 않는다.
 */
const LEADER_NOW_SQL = leaderIdSql(SEE_TEAM_SQL);
const LEADER_NOW = `${LEADER_NOW_SQL} AS leader_now, ${APPROVER_TEAM_SQL} AS approver_team, ${SEE_TEAM_SQL} AS see_team,
  (SELECT TP.subteam FROM fone_project TP WHERE TP.pro_num = A.pro_num LIMIT 1) AS project_team,
  (SELECT TP.common_project FROM fone_project TP WHERE TP.pro_num = A.pro_num LIMIT 1) AS pro_common`;
/**
 * 따로 둔 페이먼트 내용(paymentTables 의 body). 페이먼트를 읽을 때 늘 함께 읽어 결재 지문에 넣는다.
 * 칸마다 따로 적는다(JSON 배열, verOf 와 같은 방식): 구분 글자로 이어 붙이면 값 안에 그 글자를 넣어 다른 내용을 같은 지문으로 만들 수 있다.
 */
const BODY_TABLES = PAYMENT_TABLES.filter((t) => t.body);
/**
 * 묶인 견적 줄의 지금 내용(lines.LINE_BODY) 지문. 결재자가 본 뒤 가져오기 등으로 줄 실행가·업체가 바뀌면 승인을 받지 않는다.
 */
const BODY_LINES = `(SELECT ${rowSetSig(LINE_BODY.map((c) => `BL.${c}`))}
   FROM app_payment_line BPL JOIN QUOTATION_LINE BL ON BL.num = BPL.line_num WHERE BPL.pay_num = A.num AND BL.pro_num = A.pro_num) AS body_lines`;
const BODY_EXTRA = [
  ...BODY_TABLES.map((t) => t.body!.sql ? `${t.body!.sql} AS ${t.body!.as}` :
    `(SELECT JSON_ARRAY(${t.body!.cols.map((c) => `BX.${c}`).join(", ")}) FROM ${t.table} BX WHERE BX.pay_num = A.num) AS ${t.body!.as}`),
  BODY_LINES,
  // 관리팀이 적는 지급예정일: 결재 내용(PAYMENT_BODY)에는 넣지 않고 삭제할 때만 견준다(PAYMENT_DELETE_VER)
  "(SELECT DATE_FORMAT(BD.due_date, '%Y-%m-%d') FROM app_payment_due BD WHERE BD.pay_num = A.num) AS due_seen",
].join(",\n  ");
const DUE_DATE = "(SELECT DATE_FORMAT(DU.due_date, '%Y-%m-%d') FROM app_payment_due DU WHERE DU.pay_num = A.num)";
/** 목록 줄에는 따로 둔 내용이 없다(null). 이 사람이 승인하거나 지울 수 있는 줄에만 뒤에 채운다 (listPayments) */
const BODY_KEYS = [...BODY_TABLES.map((t) => t.body!.as), "body_lines"] as const;
/** 결재 기록의 마지막 동작 */
const LAST_ACTION = "(SELECT LG.action FROM app_approval_log LG WHERE LG.target = 'payment' AND LG.target_num = A.num ORDER BY LG.id DESC LIMIT 1) AS last_action";
const ROUND = `${roundSql("payment", "A.num")} AS round`;
const PAYMENT_SELECT = `SELECT A.*, ${LEADER_NOW}, ${LAST_ACTION}, ${ROUND}, ${DUE_DATE} AS due_date, ${BODY_EXTRA}, ${PAYMENT_LINES_SQL}, ${LINES_GONE_SQL} FROM QUOTATION_PAYMENT A`;

export const getPayment = (num: number, db: Db = pool()) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ?`, [num], db);
export const getPayments = async (nums: number[], db: Db = pool()) =>
  nums.length ? rows<Payment>(`${PAYMENT_SELECT} WHERE A.num IN (${inList(nums)}) ORDER BY A.num DESC`, nums, db) : [];
/** 고치기 전에 잠그고 읽는다 (트랜잭션 안에서) */
export const lockPayment = (num: number, db: Db) => one<Payment>(`${PAYMENT_SELECT} WHERE A.num = ? FOR UPDATE`, [num], db);

/**
 * 결재·삭제처럼 페이먼트와 그 줄을 함께 바꿀 때의 잠금. 차례는 db.ts 의 tx 주석.
 * 저장(savePayment)은 줄부터 잠그는데 결재는 페이먼트부터 잠가, 같은 페이먼트를 동시에 저장·승인하면 드물게 서로 기다리다 「다시 시도」로 끝났다.
 * 줄 목록을 먼저 (잠그지 않고) 읽어 그 줄을 잠근 뒤 페이먼트를 잠그고, 그사이 묶인 줄이 바뀌었으면 모두 풀고 처음부터 다시 한다(withLockedPayment).
 */
/**
 * 페이먼트를 잠가 읽는(lockPayment·lockPaymentWithLines) 트랜잭션은 모두 이 격리 수준으로 연다. 결재·삭제는 잠그기 전에 줄 목록을 평범하게 읽으므로
 * REPEATABLE READ 에서는 그때의 사진이 굳어, 잠근 페이먼트 행과 함께 읽는 줄 목록·따로 둔 내용(하위 질의)이 잠금을 기다린 사이
 * 커밋된 수정을 못 보고 옛 값으로 나왔다(옛 줄에 상태를 적고, 옛 내용으로 승인 지문을 견줌). READ COMMITTED 는 문장마다 새로 본다.
 */
export const PAYMENT_LOCK_TX = { readCommitted: true };

export async function lockPaymentWithLines(num: number, me: Member, c: Db): Promise<Payment | undefined> {
  const peek = await getPayment(num, c);
  if (!peek) return undefined;
  const project = await lockProject(peek.pro_num, c);
  if (peek.line_nums.length) await lockLines(peek.pro_num, peek.line_nums, c);
  const p = await lockPayment(num, c);
  // 페이먼트를 잡은 채 다른 프로젝트·줄을 새로 잠그면 차례가 거꾸로 되어 서로 기다린다: 트랜잭션째 다시 한다
  if (p && (p.pro_num !== peek.pro_num || p.line_nums.join(",") !== peek.line_nums.join(","))) throw new LinesMoved();
  if (p) mustHandle(me, p, project);
  return p;
}
/**
 * 이미 올린 페이먼트를 다룰 수 있는가(열기·저장·다시 요청·요청 취소·결재·삭제의 첫 관문. 무엇을 할 수 있는지는 canWritePayment·paymentActions 가 따로 정한다).
 * 본인이 올린 것은 팀을 옮겼거나 프로젝트의 담당 팀이 바뀌어도 다룬다. 화면(guards.projectOfPayment)과 저장이 같이 쓴다: 저장만 프로젝트로 막아, 열리는 화면에서 아무것도 되지 않았다.
 */
export const canHandlePayment = (me: Member, pay: Pick<Payment, "pay_wirteid">, project: Pick<Project, "subteam" | "common_project">) =>
  sameId(pay.pay_wirteid, me.neo_id) || canSeeProject(me, project);
/** 잠근 페이먼트의 등록자와 잠근 프로젝트로 다시 본다 */
function mustHandle(me: Member, pay: Payment, project: Project) {
  if (!canHandlePayment(me, pay, project)) throw new StaleForm(NOT_SEEN);
}
/** 잠그는 사이 묶인 줄이 바뀌었다: 트랜잭션을 되돌리고 처음부터 다시 할 때 */
export class LinesMoved extends FormError {
  constructor() {
    super("이 페이먼트에 묶인 견적 항목이 그사이 바뀌어 처리하지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
  }
}
/** 페이먼트와 그 줄을 잠그고 fn 을 한다. 누른 사람의 자격(직원 줄)을 맨 먼저 잡으므로 fn 이 도는 동안 바뀌지 않는다(actorRole.holdRole). 잠그는 사이 묶인 줄이 바뀌었으면 세 번까지 새 트랜잭션으로 다시 한다 */
async function withLockedPayment<T>(num: number, me: Member, fn: (p: Payment, c: Db) => Promise<T | null>): Promise<T | null> {
  for (let i = 1; ; i++)
    try {
      return await tx(async (c) => {
        await holdActorRole(me, c);
        const p = await lockPaymentWithLines(num, me, c);
        return p ? fn(p, c) : null;
      }, undefined, PAYMENT_LOCK_TX);
    } catch (e) {
      if (!(e instanceof LinesMoved) || i === 3) throw e;
    }
}

/** 저장된 페이먼트를 고칠 수 있는 사람: 등록자와 관리팀·대표 */
export const canWritePayment = (me: Member, p: Pick<Payment, "pay_wirteid">) => sameId(p.pay_wirteid, me.neo_id) || isMgmt(me);

/**
 * 결재자가 보고 승인하는 내용의 지문에 쓰는 칸: 승인 버튼을 누르는 사이 등록자가 고쳤으면 승인을 받지 않는다.
 * 화면·인쇄에 보이는 지급 정보 전부다: 옛 표의 칸에 더해 따로 둔 입금 계좌(잘리지 않은 값)·공급가·세액·지급희망일 사유(body_*).
 * 페이먼트에 내용을 더 붙이면(새 app_payment_* 표) paymentTables.ts 에 body 로 적으면 여기에 저절로 들어간다 (tests/payment-body.test.ts 가 확인한다).
 */
export const PAYMENT_BODY = ["pay_money", "tax", "pay_name", "pay_phone", "pay_date", "pay_account", "remark", "com_name", "line_nums", "body_lines", ...BODY_TABLES.map((t) => t.body!.as)];

/** 저장 단추와 따로 그 자리에서 저장되는 내용 (paymentTables 의 savedApart: 증빙). 저장이 덮어쓰지 않으므로 저장·삭제 지문에 넣지 않고 따로 견준다(checkFilesSeen·deletePayment) */
const APART = new Set(BODY_TABLES.filter((t) => t.body!.savedApart).map((t) => t.body!.as));
/** 지급요청서 저장 때 「그사이 남이 고쳤나」 지문에 쓰는 칸: 결재자가 보는 내용(따로 저장되는 증빙은 빼고) + 결재 상태 */
export const PAYMENT_VER = [...PAYMENT_BODY.filter((k) => !APART.has(k)), "PAY_STATUS", "REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"];
/** 삭제할 때 견주는 칸: 함께 지워지는 지급예정일까지 */
export const PAYMENT_DELETE_VER = [...PAYMENT_VER, "due_seen"];

/** 이 줄을 담은 지급요청. 옛 코드는 LIKE '%번호%'라 21이 2160에도 걸렸다. 연결 표(app_payment_line)의 색인으로 정확히 찾는다 */
export async function paymentForLine(proNum: number, lineNum: number, db: Db = pool()): Promise<Payment | undefined> {
  const list = await rows<Payment>(
    `${PAYMENT_SELECT} WHERE A.pro_num = ? AND ${payHasLineSql("A.num", "?")} ORDER BY A.num ASC`,
    [proNum, lineNum],
    db,
  );
  return list[0];
}

/** 이 항목들 가운데 하나라도 페이먼트에 묶여 있는가 */
export const anyPaymentFor = async (proNum: number, lineNums: number[], db: Db = pool()): Promise<boolean> =>
  !!(await one(`SELECT 1 FROM app_payment_line PL JOIN QUOTATION_PAYMENT A ON A.num = PL.pay_num WHERE A.pro_num = ? AND PL.line_num IN (${inList(lineNums)}) LIMIT 1`, [proNum, ...lineNums], db));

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
  /** "2026" · "all" · "2026+"(그해 것과, 해와 상관없이 결재나 지급이 안 끝난 것) */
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
  confirm?: string; // N | O | K | A | Y | D | R
  /** 지급 금액(적은 그대로, 쉼표 있어도 됨)이 똑같은 건 */
  money?: string;
  /** 「결재 대기」 탭: 지금 내가 결재할 건(awaitsMe)과, 반려되어 내가 고쳐 다시 올릴 건. 결재 대기 화면에 모이는 것과 같다 */
  myTurn?: boolean;
  /** 지급예정일 기간 (한쪽만 넣어도 된다) */
  due_from?: string;
  due_to?: string;
  /** 결재 대기: confirm 단계의 승인을 지금 내가 누를 수 있는 건만 (rules.ts paymentActions 와 같은 규칙) */
  mine?: boolean;
  /** 팀장 결재를 기다리는데 결재할 지금 팀장이 없는 건만 (rules.ts paymentStuckNoLeader 와 같은 규칙). 관리팀 결재 대기의 「팀장 없음」 */
  noLeader?: boolean;
  /** 결재 대기: 어느 단계든 지금 내가 승인을 누를 수 있는 건 (confirm K·A·Y 에 mine 을 붙인 셋의 합집합, 한 건은 한 번) */
  awaitsMe?: boolean;
  /** 찾는 말 하나로: 업체·행사명·P.NO·금액 가운데 하나라도 맞는 건 (전체 찾기 /search) */
  any?: string;
};

/** 찾는 말이 P.NO 꼴인가: 「2160」「P.NO 2160」「#2160」. 숫자가 섞인 이름(「2026 컨퍼런스」)을 P.NO 2026 으로 읽지 않는다 */
const PNO_LIKE = /^(?:p\.?\s*no\.?|#)?\s*\d{1,9}$/i;
/**
 * 결재나 지급이 안 끝난 페이먼트: 대표 승인 전이거나, 승인은 끝났는데 지급예정일이 오늘 이후이거나,
 * 지급예정일을 아직 안 적은 것. 새 인트라넷에서 승인한 건은 날짜를 적을 때까지 보이고, 예전 인트라넷에서 승인한 건(마지막 결재 기록이
 * 「예전 인트라넷에서 바뀜」이거나 기록 없음)은 이미 보낸 옛 건이 대부분이라 최근(NO_DUE_DAYS) 것만 본다. 기록이 없으면 등록일로 센다.
 * JS 짝: paymentUnfinished
 */
const NO_DUE_DAYS = 60;
const unfinishedSql = () => `(NOT ${paymentStageSql("A.").done}
  OR EXISTS (SELECT 1 FROM app_payment_due DU2 WHERE DU2.pay_num = A.num AND DU2.due_date >= ?)
  OR (NOT EXISTS (SELECT 1 FROM app_payment_due DU3 WHERE DU3.pay_num = A.num)
      AND (COALESCE((SELECT LV.action FROM app_approval_log LV WHERE LV.target = 'payment' AND LV.target_num = A.num ORDER BY LV.id DESC LIMIT 1), '${OLD_INTRANET_ACTION}') <> '${OLD_INTRANET_ACTION}'
        OR COALESCE((SELECT MAX(LU.created_at) FROM app_approval_log LU WHERE LU.target = 'payment' AND LU.target_num = A.num), A.app_date) >= ?)))`;
const unfinishedParams = (today = kstTodayIso()) => [today, addDaysIso(today, -NO_DUE_DAYS)];
export const paymentUnfinished = (p: Pick<PaymentRow, "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "PAY_STATUS" | "due_date" | "last_action" | "last_at" | "app_date">, today = kstTodayIso()) =>
  paymentStage(p) !== "done" || (p.due_date ? p.due_date >= today : (p.last_action ?? OLD_INTRANET_ACTION) !== OLD_INTRANET_ACTION || (p.last_at ?? p.app_date ?? "") >= addDaysIso(today, -NO_DUE_DAYS));

function where(f: PaymentFilter, m: Member) {
  // 프로젝트가 없는 건은 상세가 열리지 않으므로(guards.projectFor) 누구의 목록·건수·합계·다음 건에도 넣지 않는다
  const w = ["B.pro_num IS NOT NULL"];
  const p: unknown[] = [];
  // 이월된 프로젝트의 페이먼트는 이월된 해에 나온다. 「2026+」는 해가 바뀌어도 아직 할 일이 남은 지난해 건을 함께 보인다
  const year = readYear(f.gyear);
  if (year?.open) (w.push(`(${yearSql("B.")} = ? OR ${unfinishedSql()})`), p.push(year.year, ...unfinishedParams()));
  else if (year) (w.push(`${yearSql("B.")} = ?`), p.push(year.year));
  const [from, to] = orderRange(parseYmd(f.due_from), parseYmd(f.due_to), cmpYmd);
  // 읽을 수 없는 날짜(달력에 없는 날 등)는 조건이 빠진 것처럼 모두 보이지 않게 한다. 화면이 까닭을 알린다(P.NO 칸과 같다)
  if ((f.due_from && !parseYmd(f.due_from)) || (f.due_to && !parseYmd(f.due_to))) w.push("1=0");
  else if (from || to) {
    w.push(`EXISTS (SELECT 1 FROM app_payment_due DF WHERE DF.pay_num = A.num${from ? " AND DF.due_date >= ?" : ""}${to ? " AND DF.due_date <= ?" : ""})`);
    for (const d of [from, to]) if (d) p.push(isoOf(d));
  }
  // 국·팀: 권한과 같은 식으로 견준다(국은 팀에서 계산, 옛 「경영관리」·앞 빈칸 붙은 팀도 같은 팀)
  for (const x of [f.team ? deptIsSql("B.subteam", f.team) : null, f.subteam ? subteamIsSql("B.subteam", f.subteam) : null])
    if (x) (w.push(x.sql), p.push(...x.params));
  // 이 업체의 것만(업체 등록의 건수에서 온다): 적힌 이름이나, 이어 둔 업체의 지금 이름이 같다
  if (f.company) {
    const x = payPartnerIs(f.company);
    w.push(x.sql), p.push(...x.params);
  }
  // 칸마다 찾는 조건. 검색 칸과 「찾는 말」(any)이 같은 것을 쓴다
  const partnerIs = (v: string) => payPartnerLike(v);
  const projectIs = (v: string) => looseIs("B.project_name", v);
  const moneyIs = (v: string | undefined) => amountIs(sqlMoney("A.pay_money"), v);
  // P.NO 칸에 "P.NO 2160"·"#2160"처럼 적어도 숫자만 뽑아 찾는다
  const numberIs = (v: string) => {
    const no = v.replace(/\D/g, "");
    return no ? { sql: "A.num = ?", params: [Number(no.slice(0, 9))] } : { sql: "1=0", params: [] };
  };
  for (const x of [
    f.partner ? partnerIs(f.partner) : null,
    f.search ? numberIs(f.search) : null,
    f.project ? projectIs(f.project) : null,
    moneyIs(f.money),
    f.any ? anyOf([partnerIs(f.any), projectIs(f.any), PNO_LIKE.test(f.any.trim()) ? numberIs(f.any) : null, moneyIs(f.any)]) : null,
  ])
    if (x) (w.push(x.sql), p.push(...x.params));
  // 등록자: 지급요청서를 쓴 사람(목록의 「등록자」 칸과 같은 사람). 프로젝트를 등록자는 보지 않는다
  if (f.writer) {
    const x = idIsSql("A.pay_wirteid", f.writer);
    (w.push(x.sql), p.push(...x.params));
  }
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
  if (f.awaitsMe || f.myTurn) {
    // rules.ts paymentActions 의 승인 단추와 같은 규칙: 팀장 승인은 지금 팀장, 관리팀 승인은 자기 건이 아닐 때, 대표 승인은 대표
    const any: string[] = [`(${waits.leader} AND ${LEADER_NOW_SQL} = ?)`];
    p.push(m.neo_id);
    if (isAdminTeam(m)) {
      const own = idIsSql("A.pay_wirteid", m.neo_id);
      (any.push(`(${waits.admin} AND NOT ${own.sql})`), p.push(...own.params));
    }
    if (isCeo(m)) any.push(waits.ceo);
    if (f.myTurn) {
      const own = idIsSql("A.pay_wirteid", m.neo_id);
      (any.push(`(${stage.rejected} AND ${own.sql})`), p.push(...own.params));
    }
    w.push(`(${any.join(" OR ")})`);
  }
  if (f.noLeader) w.push(`(${waits.leader} AND ${LEADER_NOW_SQL} IS NULL)`);
  if (f.mine && f.confirm === "Y" && !isCeo(m)) w.push("1=0");
  // 대표 승인 끝·반려·요청 전: 목록 결재 칸과 같은 단계 판단(rules.ts paymentStage)
  else if (f.confirm === "D") w.push(stage.done);
  // 승인 완료 · 지급예정일 없음. 너무 오래된 것은 「끝나지 않음」과 같은 기준으로 뺀다(unfinishedSql)
  else if (f.confirm === "U") (w.push(`${stage.done} AND NOT EXISTS (SELECT 1 FROM app_payment_due DU4 WHERE DU4.pay_num = A.num) AND ${unfinishedSql()}`), p.push(...unfinishedParams()));
  else if (f.confirm === "R") w.push(stage.rejected);
  else if (f.confirm === "O") w.push(stage.open);
  else if (f.confirm === "N") w.push(stage.notRequested);
  if (!isMgmt(m)) {
    // canSeePayment 의 SQL 판
    const see = seeProjectWhere("B.", m)!;
    const own = idIsSql("A.pay_wirteid", m.neo_id);
    const others = [AWAITS_ME];
    const othersP: unknown[] = [m.neo_id];
    const team = leaderTeam(m);
    if (team) (others.push(`${roleTeamSql("B.subteam")} = ?`, `${roleTeamSql(SEE_TEAM_SQL)} = ?`), othersP.push(team, team));
    w.push(`(${own.sql} OR (${see.sql} AND (${others.join(" OR ")})))`);
    p.push(...own.params, ...see.params, ...othersP);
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

type Seen = Pick<Payment, "pay_wirteid" | "REQ_MANAGER_ID" | "PAY_STATUS" | "REQ_MANAGER" | "REQ_ADMIN" | "REQ_CEO" | "leader_now" | "see_team" | "project_team" | "pro_common" | "due_date" | "last_action">;

/** 이 건의 프로젝트를 볼 수 있는가 */
const projectOpen = (m: Member, pay: Pick<Payment, "project_team" | "pro_common">) => canSeeProject(m, { subteam: pay.project_team, common_project: pay.pro_common });

/**
 * 이 사람이 이 페이먼트를 볼 수 있는가 (목록 where 와 같은 규칙, 한 건 판단은 이 함수 하나).
 *  - 본인이 올린 것은 늘 보인다. 다른 팀으로 옮겨 그 프로젝트를 볼 수 없게 된 뒤에도 반려를 확인하고 고칠 수 있어야 한다.
 *  - 팀장은 자기 팀이 맡은 프로젝트의 것과, 자기 팀이 결재할 것·결재한 것(see_team: 전사 공통 프로젝트에 팀원이 올린 것).
 *    등록자가 「지금 속한」 팀으로 가르지 않는다: 직원이 팀을 옮기면 지난 건이 새 팀장에게 보이고 원래 팀장에게서 사라졌다(2026-12-28).
 *  - 지금 내가 팀장 결재(승인·반려)를 할 수 있는 것.
 */
export function canSeePayment(m: Member, pay: Seen) {
  if (isMgmt(m)) return true;
  if (sameId(pay.pay_wirteid, m.neo_id.trim())) return true;
  // 결재한 팀이라도 프로젝트의 공통이 풀리거나 담당 팀이 바뀌어 볼 수 없으면 열리지 않는다(목록·화면과 같게)
  if (!projectOpen(m, pay)) return false;
  if (paymentActions(m, pay).some((a) => a === "leaderApprove" || a === "leaderReject")) return true;
  const team = leaderTeam(m);
  return !!team && [pay.project_team, pay.see_team].some((t) => sameName(roleTeam(t), team));
}

/** 여러 페이먼트 가운데 이 사람이 열어 볼 수 있는 번호 */
export const visiblePaymentNums = (m: Member, list: (Seen & Pick<Payment, "num">)[]) =>
  new Set(list.filter((x) => canSeePayment(m, x)).map((x) => x.num));

export type PaymentRow = Payment & {
  project_name: string | null; project_date: string | null; writer_name: string | null;
  /** 등록자의 지금 팀 */
  writer_team: string | null;
  /** 마지막으로 승인요청한 때(결재 기록). 기록이 없는 옛 건은 null (requestedAt) */
  requested_at: string | null;
  /** 결재 기록의 마지막 때: 대표 차례가 된 날을 셀 때 쓴다 */
  last_at: string | null;
  /** 묶인 첫 줄의 상태. 결재 기록이 없는 예전 인트라넷 반려 건에서 누가 반려했는지(팀장반려 등)의 근거 (rules.rejectedStepOf) */
  line_status: string | null;
  /** 묶인 줄의 지금 실행가 합계 (줄이 모두 지워졌으면 null). 지급 금액이 실행가와 다른지 가릴 때 쓴다 */
  exec_sum: number | null;
  /** 세금 식을 바꾸기 전에 적어 둔 실행가 기준 지급 금액. 없거나 그 뒤 줄의 실행가가 바뀌었으면 null (지금 식으로 계산) */
  frozen_pay: number | null;
  /** 저장할 때 확정한 공급가. 없거나 그 뒤 금액·세금 구분이 바뀌었으면 null (세금 계산식이 바뀌었는지 견줄 때 쓴다, oddValues.nowFormulaPay) */
  supply: number | null;
  /** 보는 사람이 이 건의 프로젝트도 열 수 있는가 (팀을 옮긴 등록자는 본인 페이먼트만 볼 수 있다: 행사명에 링크를 걸지 않는다) */
  project_open: boolean;
  /** 붙은 증빙 파일 수 */
  file_n: number;
};

/** 예전 인트라넷에서 승인돼 결재 기록(승인자 이름)이 없는 단계의 결재란 글자. 누가 승인했는지 모르므로 사람 이름을 짐작하지 않는다 (2026-12-17 결정) */
export const OLD_INTRANET_SIGN = "예전 인트라넷 승인";

type SignLog = { action: string; actor_id?: string; actor_name: string; reason?: string | null; created_at?: string };
/**
 * 결재 기록에서 지금 결재에 맞는 마지막 승인 기록만 고른다. 이름(signers)과 도장 날짜(signDates)가 같이 쓴다.
 * request: 지금 결재의 승인요청. 예전 인트라넷에서 승인 칸만 바뀌었으면 요청은 그대로 유효하고(moved), 거기서 다시 요청했으면 언제인지 모른다(없음).
 */
function lastSigns<T extends SignLog>(list: readonly T[]) {
  let s: { request?: T; moved?: boolean; leader?: T; admin?: T; ceo?: T } = {};
  for (const l of list) {
    if (l.action === "request") s = { request: l };
    else if (l.action === "leaderApprove") s.leader = l;
    else if (l.action === "adminApprove" || l.action === AUTO_PASS_ACTION.admin) s.admin = l;
    else if (l.action === "ceoApprove" || l.action === AUTO_PASS_ACTION.ceo) s.ceo = l;
    // 반려·요청 취소·예전 인트라넷에서 바뀜: 그 앞 결재자 이름은 지금 결재와 맞지 않는다
    else if (l.action === OLD_INTRANET_ACTION && l.reason !== REQUEST_AGAIN) s = { request: s.request, moved: true };
    else if (isRejectAction(l.action) || l.action === "requestCancel" || l.action === OLD_INTRANET_ACTION) s = {};
  }
  return s;
}

/**
 * 결재란 도장에 찍을 날짜(「2026.12.29」). 빈 글자면 도장 대신 글자다. 도장은 그 이름의 사람이 직접 누른 단계에만 찍는다:
 *  - 담당: 등록자가 직접 승인요청한 날. 관리팀·대표가 대신 요청했으면 글자.
 *  - 자동 통과(팀장이 올린 건의 팀장 칸, 관리팀장이 올린 건의 관리팀 칸): 등록자가 직접 올렸을 때만. 팀장 칸은 따로 기록이 없어 요청한 날이다.
 *  - 대표가 직접 올린 건의 대표 칸: 관리팀이 승인해 결재가 끝난 날(rules.ownPaymentRule.ceoAfterAdmin 이 직접 올린 것만 통과시킨다).
 *  - 언제인지 모르는 것(예전 인트라넷의 승인·재요청): 글자. 가져온 때를 결재한 날로 적지 않는다.
 */
export function signDates(sign: Awaited<ReturnType<typeof signers>>, log: readonly SignLog[], writerId: string) {
  const s = lastSigns(log);
  const isWriter = (l?: SignLog) => !!writerId && !!l && sameId(l.actor_id, writerId);
  const own = isWriter(s.request) ? s.request : undefined;
  const at = (name: string, l?: SignLog) => (name && name !== OLD_INTRANET_SIGN ? showDate(l?.created_at) : "");
  // 등록자 이름으로 끝난 관리팀 단계는 자동 통과뿐이다(자기 건은 결재 단추로 승인하지 못한다)
  const admin = isWriter(s.admin) && !own ? undefined : s.admin;
  // 옛 규칙(2026-12-28 전)은 다른 대표가 대신 요청해도 등록한 대표 이름으로 자동 통과시켰다
  const ceo = s.ceo?.action === AUTO_PASS_ACTION.ceo && !own ? undefined : s.ceo;
  return { writer: showDate(own?.created_at), leader: at(sign.leader, s.leader ?? (s.moved ? undefined : own)), admin: at(sign.admin, admin), ceo: at(sign.ceo, ceo) };
}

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
  db: Db = pool(),
): Promise<{ leader: string; admin: string; ceo: string }> {
  const list = await rows<{ action: string; actor_name: string }>(
    "SELECT action, actor_name FROM app_approval_log WHERE target = 'payment' AND target_num = ? ORDER BY id ASC",
    [num],
    db,
  );
  const { leader, admin, ceo } = lastSigns(list);
  return {
    leader: approved.leader ? leader?.actor_name || (approved.leaderName ?? "").trim() || OLD_INTRANET_SIGN : "",
    admin: approved.admin ? admin?.actor_name || OLD_INTRANET_SIGN : "",
    ceo: approved.ceo ? ceo?.actor_name || OLD_INTRANET_SIGN : "",
  };
}

/** 마지막으로 승인요청한 때. 결재 기록이 없는 옛 건은 언제 요청했는지 모르므로 null (등록일은 처음 임시저장한 날이라 요청한 날로 보이지 않는다) */
const REQUEST_LOG = "(SELECT MAX(LQ.created_at) FROM app_approval_log LQ WHERE LQ.target = 'payment' AND LQ.target_num = A.num AND " + isRequestSql("payment", "LQ.") + ")";
export const requestedAt = (p: Pick<PaymentRow, "requested_at">) => p.requested_at;
/** 결재 대기의 처음 차례: 팀장 승인이 끝난 것을 위로 모으고, 그 안에서 오래 기다린 것부터 (여러 명이 쓸 때 보고서 9·18번). 요청한 때를 모르는 옛 건은 등록일로 자리만 정한다 */
export const QUEUE_ORDER = `CASE WHEN ${yesSql("A.REQ_MANAGER")} THEN 0 ELSE 1 END, COALESCE(${REQUEST_LOG}, A.app_date) ASC, A.num ASC`;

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
  req: REQUEST_LOG,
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
    const marks = names.map(() => "?").join(",");
    const r = await one<Record<string, number>>(
      `SELECT ${names.map((_, i) => `SUM(${PAY_COMPANY} = ?) n${i}`).join(", ")} FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num ${PAY_PARTNER_JOIN}
       WHERE ${w.sql} AND ${PAY_COMPANY} IN (${marks})`, [...names, ...w.params, ...names]);
    names.forEach((n, i) => got.set(n, Number(r?.[`n${i}`] ?? 0)));
  }
  return (c) => got.get(key(c)) ?? 0;
}

/** 목록·건수·합계는 같은 시점에서 읽는다(db.snapshot): 따로 읽으면 그사이 다른 사람이 결재한 건 때문에 줄 수와 건수·합계가 어긋난다 */
export async function listPayments(f: PaymentFilter, m: Member, offset: number, limit: number, sort?: Sort, order?: string) {
  const r = await snapshot((c) => readPayments(c, f, m, offset, limit, sort, order));
  // 삭제된 직원이 올린 건은 기록에 남은 이름으로(불편-30). 연결을 하나 더 쓰는 일이라 트랜잭션이 끝난 뒤에 한다
  const gone = r.list.filter((p) => !p.writer_name && p.pay_wirteid);
  if (gone.length) {
    const people = await personNames(gone.map((p) => p.pay_wirteid));
    for (const p of gone) p.writer_name = people.get(nameKey(p.pay_wirteid))?.name ?? null;
  }
  return r;
}
async function readPayments(c: Db, f: PaymentFilter, m: Member, offset: number, limit: number, sort?: Sort, order = "A.app_date DESC, A.num DESC") {
  const w = where(f, m);
  const list = await rows<PaymentRow>(
    `SELECT A.*, ${LEADER_NOW}, ${PAYMENT_LINES_SQL}, ${LINES_GONE_SQL},
       (SELECT ${lineStatusSql("QL.")} FROM app_payment_line PL JOIN QUOTATION_LINE QL ON QL.num = PL.line_num
         WHERE PL.pay_num = A.num AND QL.pro_num = A.pro_num ORDER BY PL.pos LIMIT 1) AS line_status,
       ${LAST_ACTION}, ${ROUND},
       (SELECT COUNT(*) FROM app_payment_file PF WHERE PF.pay_num = A.num) AS file_n,
       (SELECT X.supply FROM app_payment_amount X WHERE X.pay_num = A.num AND ${amountMatchSql("X", "A")}) AS supply,
       ${REQUEST_LOG} AS requested_at,
       (SELECT MAX(LL.created_at) FROM app_approval_log LL WHERE LL.target = 'payment' AND LL.target_num = A.num) AS last_at,
       B.project_name, B.project_date, M.neo_name AS writer_name, M.neo_subteam AS writer_team, DATE_FORMAT(D.due_date, '%Y-%m-%d') AS due_date
     FROM QUOTATION_PAYMENT A
     LEFT JOIN fone_project B ON A.pro_num = B.pro_num
     LEFT JOIN fone_member M ON ${sameIdSql("M.neo_id", "A.pay_wirteid")}
     LEFT JOIN app_payment_due D ON D.pay_num = A.num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, PAYMENT_SORT, order)} LIMIT ?, ?`,
    [...w.params, offset, limit],
    c,
  );
  // 따로 둔 내용(지문)은 지문을 보내는 단추(승인·삭제)가 있는 줄만 읽는다. 쓰지 않는데 모든 줄마다 하위 질의 넷을 돌렸다(보고서 65번)
  for (const p of list) for (const k of BODY_KEYS) (p as Record<string, unknown>)[k] = null;
  const mine = list.filter((p) => paymentActions(m, p).some((a) => a === "delete" || a.endsWith("Approve"))).map((p) => p.num);
  if (mine.length) {
    const body = new Map((await rows<Payment>(`SELECT A.num, ${BODY_EXTRA} FROM QUOTATION_PAYMENT A WHERE A.num IN (${inList(mine)})`, mine, c)).map((r) => [Number(r.num), r]));
    for (const p of list) Object.assign(p, body.get(Number(p.num)));
  }
  // 묶인 줄의 지금 실행가 합계. 보이는 요청서의 줄만 번호로 한 번에 읽는다 (요청서마다 줄 표를 훑지 않게)
  const picked = list.map((p) => p.line_nums ?? []);
  const all = [...new Set(picked.flat())];
  const byNum = new Map<number, { num: number; pro_num: number; quo_execute: number | null }>();
  for (let i = 0; i < all.length; i += 1000) {
    const part = all.slice(i, i + 1000);
    for (const l of await rows<{ num: number; pro_num: number; quo_execute: number | null }>(`SELECT num, pro_num, quo_execute FROM QUOTATION_LINE WHERE num IN (${inList(part)})`, part, c))
      byNum.set(Number(l.num), l);
  }
  // 묶인 줄이 하나라도 지워졌으면 합계를 내지 않는다(rules.linkedExecSum, 요청서 화면·적어 두기와 같은 규칙)
  list.forEach((p, i) => (p.exec_sum = linkedExecSum(p, picked[i].flatMap((n) => byNum.get(n) ?? []))));
  const frozen = await frozenCalcs(list.map((p) => p.num), c);
  for (const p of list) p.project_open = projectOpen(m, p);
  for (const p of list) p.frozen_pay = frozenPayOf(frozen.get(Number(p.num)), p.exec_sum);
  // 건수와 금액 합계는 보이는 쪽이 아니라 찾은 것 전부의 것
  const all_ = await one<{ n: number; s: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(${sqlMoney("A.pay_money")}), 0) s FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql}`,
    w.params,
    c,
  );
  return { list, total: Number(all_?.n ?? 0), sum: Number(all_?.s ?? 0) };
}
/** 다가오는 지급: 내가 볼 수 있는 페이먼트를 지급예정일마다 묶은 건수와 금액(결재·일정의 메인 카드). 「오늘 지급」과 같은 기준으로 대표 승인까지 끝난 건만 센다: 승인 전 금액은 아직 나갈 돈이 아니다 */
export async function upcomingDues(m: Member, from: string, to: string, days: number): Promise<Due[]> {
  const w = where({ gyear: "all", due_from: from, due_to: to, confirm: "D" }, m);
  const list = await rows<Due>(
    `SELECT DATE_FORMAT(D.due_date, '%Y-%m-%d') due_date, COUNT(*) n, COALESCE(SUM(${sqlMoney("A.pay_money")}), 0) s, MIN(A.com_name) name
     FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num JOIN app_payment_due D ON D.pay_num = A.num
     WHERE ${w.sql} GROUP BY D.due_date ORDER BY D.due_date LIMIT ?`,
    [...w.params, days],
  );
  return list.map((x) => ({ ...x, n: Number(x.n), s: Number(x.s) }));
}
/** 조건에 맞는 페이먼트 수만 (메뉴의 결재 대기 건수) */
export async function countPayments(f: PaymentFilter, m: Member): Promise<number> {
  const w = where(f, m);
  return Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql}`, w.params))?.n ?? 0);
}
/** 결재 대기에서 이 건 다음에 볼 건: 이 건이 아직 대기에 있으면 그다음 것(끝이면 처음 것), 이미 처리했으면 맨 앞의 것. 없으면 null */
export async function nextAwaiting(num: number, m: Member): Promise<{ num: number; left: number } | null> {
  const w = where({ awaitsMe: true }, m);
  const nums = (
    await rows<{ num: number }>(`SELECT A.num FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num WHERE ${w.sql} ORDER BY ${QUEUE_ORDER}`, w.params)
  ).map((r) => Number(r.num));
  const at = nums.indexOf(num);
  const others = [...nums.slice(at + 1), ...nums.slice(0, Math.max(at, 0))];
  return others.length ? { num: others[0], left: others.length } : null;
}

/**
 * 화면을 연 뒤(또는 저장 직전 확인한 뒤)에 묶인 줄이 바뀌었다(실행가 또는 업체). 저장하지 않았으므로 오류로 돌려보낸다.
 * 줄에 딸린 칸(금액은 실행가 합계, 담당자·계좌는 업체)은 화면이 새 줄의 것으로 다시 시작하고(useKeptValue 의 of), 나머지 적던 칸은 되채운다.
 * 예전엔 저장이 끝난 것처럼(msg) 돌려보내 세부사항·희망일까지 모두 사라졌다(5차 검토 5).
 */
export class LinesChanged extends FormError {}
export const LINES_CHANGED = "이 화면을 연 뒤에 항목의 실행가가 바뀌었습니다. 새 실행가로 금액을 다시 채웠으니 확인하고 다시 저장해 주세요.";
export const PAYEE_CHANGED = "이 화면을 연 뒤에 항목의 업체가 바뀌었습니다. 저장하지 않았으니 업체 담당자·입금 계좌(은행·계좌번호·예금주)가 새 업체 것인지 확인하고 다시 저장해 주세요. 첨부한 증빙이 있으면 새 업체 것인지도 확인해 주세요.";
export const ACCOUNT_CHANGED = "이 화면을 연 뒤에 업체의 등록 계좌가 바뀌었습니다. 저장하지 않았으니 입금 계좌(은행·계좌번호·예금주)를 확인하고 다시 저장해 주세요.";
export const TAX_CHANGED = "그사이 시스템 설정에서 세금 구분의 계산이 바뀌었습니다. 새 계산으로 금액을 다시 확인하고 저장해 주세요.";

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

export const inList = (nums: number[]) => nums.map(() => "?").join(",");

/** 줄을 잠그고 읽는다. 같은 줄로 두 사람이 동시에 지급요청서를 만들지 못하게 하는 자물쇠. */
export const lockLines = (proNum: number, nums: number[], db: Db) =>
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
  /** 승인요청까지 할 때: 결재 단계를 정한다. 팀장·등록자·담당 팀은 잠근 뒤에 이 연결(c)로 읽는다. project 는 잠근 프로젝트 */
  request?: (p: Payment, project: Project, c: Db) => RequestStep | Promise<RequestStep>;
  actor: Member;
  /** 금액을 정할 때 본 줄 실행가 합계. 주면 줄을 잠근 뒤 지금 합계와 같을 때만 저장한다 (옛 금액으로 올라가는 것을 막는다) */
  lineSum?: number;
  /** 같은 트랜잭션 안에서 함께 저장할 것(계좌·확정 금액·사유 등). 승인요청 전에 부른다 */
  alsoSave?: (id: number, c: Db) => Promise<void>;
  /**
   * 화면이 입금 계좌(담당자·계좌)를 고른 업체. 줄을 잠근 뒤 줄의 업체와 같을 때만 저장한다(다르면 LinesChanged(PAYEE_CHANGED)).
   * 새 페이먼트와 업체가 바뀐 페이먼트는 그 업체에 입금 계좌(확인된 등록 계좌)가 있어야 한다(accounts.payeesOf, 화면과 같은 규칙).
   */
  payeeCompany: string;
  /** 새로 정할 때 화면이 본 그 업체의 등록 계좌 지문(accounts.payeesVer). 주면 지금 것과 같을 때만 저장한다: 오래 열어 둔 화면이 옛 계좌를 말없이 저장하지 않게 */
  payeeSeen?: string;
  /** 고칠 때: 화면을 열 때의 지문(verOf(p, PAYMENT_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 */
  ver?: string;
  /** 공급가·세액을 확인한 세금 구분 설정. 그사이 이 구분의 계산이 바뀌었으면 저장하지 않는다(LinesChanged) */
  taxRules?: readonly TaxRule[];
}): Promise<number> {
  const { existing, proNum, lineNums, input, writer, leaderId, actor } = opts;
  return tx(async (c) => {
    // 세금 구분의 문을 가장 먼저 잡는다(차례는 db.ts 의 tx 주석)
    if (opts.taxRules && taxCalcChanged(opts.taxRules, await lockTaxRules(c, "SHARE"), [input.tax])) throw new LinesChanged(TAX_CHANGED);
    // 승인요청이면 등록자 줄도 앞에서 잡는다(누른 사람과 함께 번호 순서로). 결재할 팀은 등록자의 지금 팀에서 나오는데, 뒤에서 잡으면 옮기는 중인 등록자의
    // 옛 팀을 읽고 단계는 새 팀으로 정해 결재와 무관한 팀이 적혔고, 직원 저장과 잠그는 차례(직원 → 프로젝트)도 엇갈렸다
    const writerId = existing ? existing.pay_wirteid : writer.neo_id;
    await holdMembersInOrder([actor.neo_id, opts.request ? writerId : null], c);
    await holdActorRole(actor, c);
    const project = existing ? await lockProject(proNum, c) : await lockSeenProject(proNum, actor, c);
    const lines = await lockLines(proNum, lineNums, c);
    if (!lines.length || lines.length !== lineNums.length)
      throw new FormError("페이먼트로 올릴 항목을 찾을 수 없습니다. 그사이 항목이 삭제되었을 수 있습니다. 실행가·페이먼트 등록 화면에서 다시 선택해 주세요.");
    if (opts.lineSum !== undefined && execSum(lines) !== opts.lineSum) throw new LinesChanged(LINES_CHANGED);
    const why = groupPickProblem(lines.map((l) => l.quo_company));
    if (why) throw new FormError(why);
    const company = (lines[0].quo_company ?? "").trim();
    if (company !== opts.payeeCompany.trim()) throw new LinesChanged(PAYEE_CHANGED);
    const cur = existing ? await lockPayment(existing.num, c) : undefined;
    if (existing && !cur) throw new FormError("페이먼트가 그사이 삭제되었습니다.");
    if (cur) mustHandle(actor, cur, project);
    if (cur && !canWritePayment(actor, cur)) throw new FormError(CANNOT_WRITE);
    if (cur && !paymentEditable(cur)) throw new FormError("그사이 승인이 나서 페이먼트를 수정할 수 없습니다.");
    if (cur && !sameVer(opts.ver ?? "", verOf(cur, PAYMENT_VER))) throw new FormError(STALE_SAVE);
    // 입금 계좌를 새로 정하는 때(새 페이먼트, 업체가 바뀐 페이먼트)에는 그 업체에 확인된 등록 계좌가 있어야 한다
    if (!cur || company !== (cur.com_name ?? "").trim()) {
      const { payees, problem } = await payeesOf(company, c);
      if (problem) throw new FormError(problem);
      if (opts.payeeSeen !== undefined && !sameVer(opts.payeeSeen, payeesVer(payees))) throw new LinesChanged(ACCOUNT_CHANGED);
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
        // 누가 올렸는지 알 수 있는 까닭(이미 있는 페이먼트)을 상태만 아는 까닭보다 먼저 본다
        const dup = await paymentForLine(proNum, l.num, c);
        if (dup) throw new FormError(`${l.num}번 항목은 이미 페이먼트가 있습니다(${await madeBy(dup, c)}).`);
        if (!isOpenLine(l)) throw new FormError(`${l.num}번 항목은 이미 페이먼트 결재 중입니다(${lineStatusOf(l)}). 실행가·페이먼트 등록 화면에서 다시 확인해 주세요.`);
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
    const fresh = (await getPayment(id, c))!;
    // 승인요청 전에 적는다: 결재 상태가 바뀐 것은 승인요청 기록(applyRequest)이 따로 남긴다
    await auditPayment(actor, cur, fresh, c, project.project_name, cur ? undefined : await fileNames(id, c));
    if (opts.request) {
      if (!paymentRequestable(fresh)) throw new FormError("이미 승인요청한 페이먼트입니다.");
      await applyRequest(fresh, await opts.request(fresh, project, c), actor, c);
    }
    return id;
  }, undefined, { ...PAYMENT_LOCK_TX, actorLater: true });
}

export const CANNOT_WRITE = "등록자와 관리팀·대표만 수정할 수 있습니다.";
export type RequestStep = {
  REQ_MANAGER: string;
  REQ_MANAGER_ID: string | null;
  REQ_ADMIN: string;
  REQ_CEO: string;
  lineStatus: string;
  /** 등록자 단계까지 자동 통과할 때 팀장 칸에 적을 이름 */
  managerName?: string;
  /** 대표가 직접 쓰고 직접 올린 승인요청인가 (rules.ownPaymentRule.ceoAfterAdmin) */
  ceoOwn: boolean;
};

/** 팀장 결재를 할(한) 팀을 적는다. p 는 이 트랜잭션에서 잠가 읽은 건이다 */
async function savePaymentTeam(p: Payment, c: Db) {
  const team = (p.approver_team ?? "").trim();
  if (!team) return void (await exec("DELETE FROM app_payment_team WHERE pay_num = ?", [p.num], c));
  await exec(
    `INSERT INTO app_payment_team (pay_num, team, updated_at) VALUES (?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE team = new_row.team, updated_at = new_row.updated_at`,
    [p.num, team, nowKst()],
    c,
  );
}

async function applyRequest(p: Payment, t: RequestStep, actor: Member, c: Db) {
  await exec(
    "UPDATE QUOTATION_PAYMENT SET PAY_STATUS='Y', REQ_MANAGER=?, REQ_MANAGER_ID=?, REQ_ADMIN=?, REQ_CEO=? WHERE num = ?",
    [t.REQ_MANAGER, t.REQ_MANAGER_ID, t.REQ_ADMIN, t.REQ_CEO, p.num],
    c,
  );
  await savePaymentTeam(p, c);
  if (yes(t.REQ_MANAGER))
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ? WHERE num = ?", [t.managerName ?? actor.neo_name, p.num], c);
  await setLineStatus(p.pro_num, p.line_nums, t.lineStatus, c);
  await logApproval("payment", p.num, p.pro_num, "request", actor, "", c);
  // 자동 통과한 관리팀 단계도 그때의 이름을 남긴다. 인쇄본 결재란이 나중에 담당자가 바뀌어도 달라지지 않는다
  const auto = { ...actor, neo_id: t.REQ_MANAGER_ID ?? actor.neo_id, neo_name: t.managerName ?? actor.neo_name };
  // 사람이 누른 승인과 다른 동작(rules.AUTO_PASS_ACTION)으로 남긴다
  if (yes(t.REQ_ADMIN)) await logApproval("payment", p.num, p.pro_num, AUTO_PASS_ACTION.admin, auto, "", c);
  // 대표가 직접 올린 건이라는 사실은 요청한 때 적어 둔다. 승인할 때의 직책으로 다시 짐작하면, 요청 뒤 대표 팀으로 옮긴 직원의 건도 대표 승인을 건너뛴다
  if (t.ceoOwn) await logApproval("payment", p.num, p.pro_num, CEO_OWN_REQUEST, actor, "", c);
}

/** 「김○○ 님이 올린 P.NO 12」: 이미 있는 페이먼트를 알리는 말. 계정이 없어졌으면 페이먼트에 적힌 등록자 이름, 그것도 없으면 번호만 */
export async function madeBy(p: Pick<Payment, "num" | "pay_wirteid" | "paywrite_name">, c: Db = pool()): Promise<string> {
  const name = ((await getMemberById((p.pay_wirteid ?? "").trim(), c))?.neo_name ?? "").trim() || (p.paywrite_name ?? "").trim();
  return `${name ? `${name} 님이 올린 ` : ""}P.NO ${p.num}`;
}

/**
 * 잠근 페이먼트(p)의 지급예정일을 적고 같은 트랜잭션에 기록한다. 날짜만 저장·관리팀 승인이 모두 이것으로 적는다.
 * 그사이 다른 사람이 바꾼 날짜를 덮지 않는 규칙은 payDue.decideDue 하나다(둘이 다르게 고쳤으면 여기서 멈춘다).
 */
async function putDue(p: Payment, ask: DueAsk, actor: Member, c: Db, note?: string): Promise<{ before: string; after: string; kept: boolean }> {
  const before = p.due_date ?? "";
  const seen = splitDueSeen(ask.seen);
  // 날짜는 본 그대로인데 차례가 다르면 요청이 거둬졌다가 다시 올라온 것이다: 둘 다 빈 날짜면 날짜만으로는 구분되지 않는다
  if (ask.iso !== before && seen.due === before && seen.round !== String(p.round)) throw new FormError(ROUND_MOVED);
  const to = decideDue(before, { ...ask, seen: seen.due });
  if (to.iso !== before) {
    await saveDue(p.num, to.iso, actor, c);
    await auditDue(actor, p, before, to.iso, c, note);
  }
  return { before, after: to.iso, kept: to.kept };
}
export const DUE_ADMIN_ONLY = "지급예정일은 관리팀만 정할 수 있습니다.";

/**
 * 지급예정일만 따로 저장. 지급요청서를 잠근 뒤 지금도 저장할 수 있는 상태인지 다시 본다
 * (그사이 반려·삭제됐으면 저장하지 않는다. 반려는 날짜를 지우므로 뒤늦은 저장이 날짜를 되살리면 안 된다).
 * 돌려주는 값: 바꾸기 전 날짜. 저장할 수 없으면 null.
 */
export async function saveDueChecked(num: number, ask: DueAsk, actor: Member): Promise<{ before: string; after: string; kept: boolean } | null> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    const p = await lockPayment(num, c);
    if (!p || !paymentDueEditable(actor, p)) return null;
    return putDue(p, ask, actor, c);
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
  /** 화면이 본 승인요청 차례 (round.checkRound). 반려·요청 취소·승인 모두 견준다 */
  round?: string,
): Promise<(Payment & { dueBefore?: string; dueAfter?: string; ceoPassed?: boolean }) | null> {
  return withLockedPayment(num, actor, async (p, c) => {
    if (!paymentActions(actor, p).includes(action)) return null;
    checkRound(round, p.round);
    const blocked = approveBlock(action, p);
    if (blocked) throw new FormError(blocked);
    const t = paymentTransition(action, p);
    const undo = t.needsReason || action === "requestCancel";
    // 승인: 결재자가 화면에서 본 내용 그대로일 때만 받는다
    if (!undo && !sameVer(seen, verOf(p, PAYMENT_BODY))) throw new FormError("이 화면을 연 뒤에 페이먼트나 묶인 항목의 내용이 바뀌었습니다. 화면을 새로 불러왔으니 내용을 다시 확인하고 승인해 주세요.");
    const keys = Object.keys(t.set) as (keyof typeof t.set)[];
    if (keys.length) {
      await exec(
        `UPDATE QUOTATION_PAYMENT SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE num = ?`,
        [...keys.map((k) => t.set[k]), p.num],
        c,
      );
    }
    if (action === "leaderApprove") {
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER_NAME = ?, REQ_MANAGER_ID = ? WHERE num = ?", [actor.neo_name, actor.neo_id, p.num], c);
      await savePaymentTeam(p, c);
    }
    // 대표가 직접 올린 건은 관리팀이 확인하면 대표 단계까지 끝난다 (rules.ownPaymentRule.ceoAfterAdmin)
    const ceoPassed = action === "adminApprove" ? await ceoWriterOf(p, c) : undefined;
    if (ceoPassed) await exec("UPDATE QUOTATION_PAYMENT SET REQ_CEO = 'Y' WHERE num = ?", [p.num], c);
    await setLineStatus(p.pro_num, p.line_nums, ceoPassed ? LINE_STATUS.ceo : t.lineStatus, c);
    // 반려·요청 취소면 결재가 처음부터 다시 시작되므로 관리팀이 적어 둔 지급예정일도 지운다
    if (undo && p.due_date) {
      await saveDue(p.num, "", actor, c);
      await auditDue(actor, p, p.due_date, "", c, `${PAYMENT_ACTION_LABEL[action]}로 지급예정일을 삭제함`);
    }
    // 증빙도 처음부터 다시 보므로 「승인 뒤 추가」 표시를 푼다
    if (undo) await exec("UPDATE app_payment_file SET late = 0 WHERE pay_num = ?", [p.num], c);
    await logApproval("payment", p.num, p.pro_num, action, actor, reason, c);
    // 반려할 때의 내용을 남겨 다시 올라왔을 때 바뀐 것을 보인다(방금 적은 반려 기록에 맞춘다). 결재가 끝나면 지운다
    if (t.needsReason) await keepRejected(p, c);
    else if (action === "ceoApprove" || ceoPassed) await dropRejected(p.num, c);
    if (ceoPassed) await logApproval("payment", p.num, p.pro_num, AUTO_PASS_ACTION.ceo, ceoPassed, "", c);
    if (action === "adminApprove" && due !== undefined) {
      const r = await putDue(p, due, actor, c, DUE_WITH_APPROVAL);
      return { ...p, dueBefore: r.before, dueAfter: r.after, ceoPassed: !!ceoPassed };
    }
    return { ...p, ceoPassed: !!ceoPassed };
  });
}

/**
 * 이번 승인요청이 대표가 직접 쓰고 직접 올린 것이면 그 대표 (rules.ownPaymentRule.ceoAfterAdmin).
 * 요청할 때 적어 둔 기록(CEO_OWN_REQUEST)이 마지막 기록일 때만이다: 그 뒤 반려·취소·재요청·예전 인트라넷 변경이 있으면 새 요청으로 본다.
 */
async function ceoWriterOf(p: Payment, c: Db): Promise<Member | undefined> {
  if (!finishesPayment("adminApprove", p)) return undefined;
  const writer = await getMemberById((p.pay_wirteid ?? "").trim(), c);
  return ownPaymentRule.ceoAfterAdmin(writer, writer) ? writer : undefined;
}

const FILES_GREW = "이 화면을 연 뒤에 증빙이 바뀌어 삭제하지 않았습니다. 화면을 새로 불러왔으니 지금 첨부된 증빙을 확인하고 다시 삭제해 주세요.";
/** 붙은 증빙의 이름(등록·삭제할 때 변경 기록에 남긴다) */
const fileNames = async (num: number, c: Db) =>
  (await rows<{ kind: string; name: string }>("SELECT F.kind, F.name FROM app_file F JOIN app_payment_file L ON L.file_id = F.id WHERE L.pay_num = ? ORDER BY F.id", [num], c)).map(fileSay).join(", ");
/**
 * seen: 지우는 사람이 화면에서 본 내용의 지문(verOf(p, PAYMENT_DELETE_VER): 결재 상태와 함께 지워지는 지급예정일까지). 그사이 바뀌었으면 지우지 않는다.
 * files: 지우는 사람이 본 증빙의 지문(PayDelButton). 증빙 칸의 filesSeen 이거나 목록의 body_files 다
 */
export async function deletePayment(num: number, actor: Member, seen: string, files: string): Promise<(Payment & { /** 금액 정정 조정을 되돌려 실행금액이 달라진 만큼 */ undone: number }) | null> {
  return withLockedPayment(num, actor, async (p, c) => {
    if (!paymentActions(actor, p).includes("delete")) return null;
    checkSeen(seen, p, PAYMENT_DELETE_VER, STALE_DELETE);
    if (!sameVer(files, p.body_files ?? "")) {
      const now = await rows<{ id: number; kind: string; gone: number }>(`SELECT F.id, F.kind, ${goneSql("F")} gone FROM app_file F JOIN app_payment_file L ON L.file_id = F.id WHERE L.pay_num = ?`, [p.num], c);
      if (!sameVer(files, filesSeen(now.map((f) => ({ id: Number(f.id), kind: f.kind, gone: !!Number(f.gone) }))))) throw new StaleForm(FILES_GREW);
    }
    // 붙은 기록은 페이먼트보다 먼저 읽고 적는다: 전환 뒤에는 페이먼트를 지우는 순간 DB가 연결 기록도 함께 지운다(constraints.ts)
    const names = await fileNames(p.num, c);
    await exec("UPDATE app_file F JOIN app_payment_file L ON L.file_id = F.id SET F.unlinked_at = ? WHERE L.pay_num = ?", [nowKst(), p.num], c);
    const undone = p.pro_num ? await undoExecGap(p.num, p.pro_num, actor, c) : 0;
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [p.num], c);
    // 이 번호에 붙여 둔 기록도 함께 지운다 (남으면 나중에 같은 번호의 다른 건에 붙는다)
    for (const { table } of PAYMENT_TABLES) await exec(`DELETE FROM ${table} WHERE pay_num = ?`, [p.num], c);
    // 묶였던 줄을 다시 「페이먼트등록」으로 (법인카드 줄은 setLineStatus 가 늘 뺀다)
    await setLineStatus(p.pro_num, p.line_nums, LINE_STATUS.registered, c);
    await logApproval("payment", p.num, p.pro_num, "delete", actor, "", c);
    await auditPayment(actor, p, undefined, c, undefined, names);
    return { ...p, undone };
  });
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
 * 페이먼트를 모두 잠근 뒤 읽는다: 읽고 적는 사이 다시 저장된 페이먼트(dropFrozenCalc)에 옛 세금 구분의 금액을 붙이지 않게.
 * 돌려주는 값: 새로 적은 건수
 */
export async function freezePayCalcs(rules: readonly TaxRule[], db: Db = pool()): Promise<number> {
  const pays = await rows<{ num: number; pro_num: number; tax: string | null }>("SELECT num, pro_num, tax FROM QUOTATION_PAYMENT ORDER BY num FOR UPDATE", [], db);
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

/** 「업체」 검색 칸의 추천: 이 사람이 볼 수 있는 페이먼트의 업체명만. 찾기(payPartnerLike)처럼 적힌 이름과 지금 이름 둘 다 */
export async function paymentCompanies(m: Member, q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const w = where({}, m), from = `FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num ${PAY_PARTNER_JOIN} WHERE (${w.sql})`;
  const pick = (name: string, col: string) => `SELECT ${name} name ${from} AND ${looseSql(col)}`, p = [...w.params, looseOf(q)];
  return (await rows<{ name: string }>(
    `SELECT DISTINCT name FROM (${pick(teamNameSql("A.com_name"), "A.com_name")} UNION ${pick(teamNameSql("PP.company"), "PP.company")}) N ORDER BY CHAR_LENGTH(name), name LIMIT ?`, [...p, ...p, NAMES_SHOWN])).map((r) => r.name);
}
/** 지급요청 검색 칸(국·팀·등록자)에 넣을 목록: 이 사람이 볼 수 있는 지급요청에 실제로 있는 값만. 팀은 프로젝트 담당 팀, 등록자는 요청서를 쓴 사람 */
export async function paymentFilterOptions(m: Member): Promise<FilterOptions> {
  const w = where({}, m);
  return toFilterOptions(await rows(
    `SELECT DISTINCT ${teamNameSql("A.pay_wirteid")} writer, IF(B.pro_num IS NULL, NULL, ${deptSql("B.subteam")}) team, ${roleTeamSql("B.subteam")} subteam
     FROM QUOTATION_PAYMENT A LEFT JOIN fone_project B ON A.pro_num = B.pro_num
     WHERE ${w.sql}`, w.params));
}

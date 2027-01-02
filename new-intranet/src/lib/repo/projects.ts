import { NAMES_SHOWN } from "../namesFrom";
import { exec, nowKst, one, rows, snapshot, tx, type Db, pool } from "../db";
import { canSeeProject, commonValue, isAdminTeam, isCeo, isMgmt, nameKey, sameId, teamName, teamOfSubteam, type Member } from "../roles";
import { RESERVE_PROJECT_REFS, reserveUsedSql } from "../reserveRules";
import { lineBoundSql, lineOpenSql, linePayableSql, AUTO_PASS_ACTION, AUTO_PASS_LABEL, CEO_OWN_LABEL, CEO_OWN_REQUEST, lineCompanySql, isCardLine, lineStatusSql, lockedProject, lineSumSql, isRejectAction, OLD_INTRANET_ACTION, OLD_INTRANET_LABEL, noLeaderText, projectActions, LINE_STATUS, PAYMENT_ACTION_LABEL, PROJECT_REJECT_LABEL, projectLocked, projectNotYetSql, projectRequestedSql, projectRequestWait, projectRequestWaitFor, projectWaitsSql, PROJECT_REJECT_ACTIONS, type PaymentAction, type ProjectChildren, type ProjectRejectAction } from "../rules";
import { canCancelProjectRequest, payTodoSql } from "../canDo";
import { activeSql, deptIsSql, deptSql, idIsSql, leaderIdSql, memberSeesProjectSql, roleTeamSql, sameIdSql, seeProjectWhere, subteamIsSql, teamNameSql } from "../roleSql";
import { composeName, LIST_CODE_SQL, listCode, nextCode, splitCode, yearPrefix } from "../projectCode";
import { getSettings } from "../settings";
import { audit, holdActorRole } from "../audit";
import { readYear, yearList } from "../settingsRules";
import { cmpYmd, kstTodayIso, parseYmd, dotOf, isoOf, sameEventDays } from "../dates";
import { cardEventOf } from "../cardKinds";
import { FormError, StaleForm } from "../form";
import { notYesSql, yes, yesSql } from "../flags";
import { anyOf, eventEndSql, likeOf, looseIs, looseOf, looseSql, orderRange, orderSql, sqlDate, sqlText, tightSql, type Sort } from "../sort";
import { invoiceExtra, invoiceExtraSql, invoiceRecord, billedTotalSql, invoiceTotalOf, readInvoices, type InvoiceItem } from "../invoices";
import { yearSql } from "./extraTables";
import { originOf } from "../origin";
import { busyText, nowLocked, sameVer, STALE_DELETE, verJoin, verOf } from "../ver";
import { PO_ASK, PO_REASON, poKeep, poList, poOf, samePo } from "../po";
import { josa } from "../josa";
import { won } from "../money";
import { holdActing } from "../actorRole";
import { checkRound, isRequestSql, roundSql } from "../round";
import { lockFresh } from "../fresh";
import { copyLines, type CopiedLines, LINE_BODY, LINE_DELETE_VER, linesOf, type Line } from "./lines";
import { lockProjectLines } from "./lineOrder";
import { settleExecGap, type AutoAdjust } from "./paymentAdjust";
import { unlinkProject, type CalRow } from "./calendar";
import type { Carry } from "./carry";
import { holdClient, holdRefs } from "./masters";
import { leaderIdForSubteam, personNames } from "./members";
import { type EventExtra, type EventTimes, NO_TIMES, projectExtras, projectTimes, saveProjectTimes } from "./eventExtra";
import { keepTeams, teamGate } from "./teamGate";
import { reserveUsedOf, settleUses } from "./reserve";

export type Project = {
  pro_num: number;
  writeid: string | null;
  client: string | null;
  client_kor: string | null;
  client_name: string | null;
  team: string | null;
  subteam: string | null;
  project_edate: string | null;
  project_quotation: number | null;
  project_date: string | null;
  project_place: string | null;
  project_target: string | null;
  project_name: string | null;
  invoice_money: string | null;
  invoice_date: string | null;
  invoice_price: number | null;
  /** 계산서 항목의 발행처·메모(app_invoice_extra). getProject 로 읽은 것에만 있다 */
  invoice_extra?: string | null;
  /** 행사 시간(sql/109)을 담은 JSON. 없으면 null. getProject 로 읽은 것에만 있다. 읽기는 eventTimesOf. 참여 직원은 캘린더에서 고치므로 여기 없다 */
  event_extra?: string | null;
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
  project_appdate: string | null;
  po_gbn: string | null;
  po_number: string | null;
  description: string | null;
  common_project: string | null;
};

/** 찾는 말에서 보는 낱말 수. 긴 글을 통째로 붙여 넣어도 질의가 끝없이 길어지지 않게 */
const WORDS_MAX = 8;
export type ProjectFilter = {
  /** "2026" · "all" · "2026+"(그해 것과, 해와 상관없이 대표 승인이 안 끝난 것) */
  gyear?: string;
  team?: string;
  subteam?: string;
  client?: string;
  /** 클라이언트 코드가 똑같은 것만 (클라이언트 등록 목록의 「프로젝트」 건수에서 연 목록) */
  client_id?: string;
  writer?: string;
  search?: string;
  po_number?: string;
  invoice?: string; // 발행 | 미발행
  /** K | A | Y, E(행사 끝남, 요청 전), R(반려되어 돌아옴) */
  confirm?: string;
  /** 지금 승인요청할 건(repo/todo): first = 행사가 끝났고 아직 한 번도 요청하지 않은 것(반려된 것은 따로 보인다), gone = 등록자가 승인요청할 수 없는 건(반려·행사 끝남) 가운데 내가 대신 요청하는 것(관리팀, 담당 팀 팀장) */
  toRequest?: "first" | "gone";
  /** 지금 내가 승인할 차례인 건 (팀장·관리팀·대표 가운데 어느 단계든, rules.projectWaits). 결재 대기가 쓴다 */
  awaitsMe?: boolean;
  /** 팀장 승인을 기다리는데 담당 팀에 지금 팀장이 없는 건 (rules.stuckNoLeader) */
  noLeader?: boolean;
  start_date?: string;
  end_date?: string;
  /** search 가 업체명에 맞은 프로젝트 번호들. withCompanyMatch 가 채운다 */
  companyPros?: number[];
  /** 찾는 말 하나로: 행사명(앞의 [번호] 포함)·클라이언트·클라이언트 담당자·PO 번호·장소. 빈칸으로 나눈 낱말마다 그 가운데 한 칸에 있으면 된다 (전체 찾기 /search) */
  any?: string;
};

/**
 * 찾는 글자가 견적 항목의 업체명에 맞는 프로젝트 번호를 한 번만 구해 조건에 붙인다. 견적 항목 표 전체를 훑는 일이라,
 * 목록·건수·합계 질의마다 다시 훑으면 찾기 한 번에 여섯 번이 된다. 목록 화면은 한 번 불러 세 질의에 함께 넘긴다.
 */
export async function withCompanyMatch(f: ProjectFilter, db?: Db): Promise<ProjectFilter> {
  if (!f.search || f.companyPros) return f;
  const hit = await rows<{ pro_num: number }>(`SELECT DISTINCT fl.pro_num FROM QUOTATION_LINE fl WHERE fl.pro_num IS NOT NULL AND ${looseSql(lineCompanySql("fl."))}`, [looseOf(f.search)], db);
  return { ...f, companyPros: hit.map((r) => Number(r.pro_num)) };
}
/** 결재 기록의 마지막 줄에서 칸 하나 */
const lastLog = (a: string, col: string) => `(SELECT LG.${col} FROM app_approval_log LG WHERE LG.target = 'project' AND LG.target_num = ${a}pro_num ORDER BY LG.id DESC LIMIT 1)`;
/** rules.projectReturned 의 SQL 짝: 반려되어 담당자에게 돌아와 있는 프로젝트. a: 프로젝트 별칭(점 포함, 빈 값이면 표 이름) */
export const projectReturnedSql = (a: string) =>
  `(${["confirm_manager", "confirm_admin", "confirm_ceo"].map((c) => notYesSql(`${a}${c}`)).join(" AND ")} AND ${lastLog(a || "fone_project.", "action")} IN (${PROJECT_REJECT_ACTIONS.map((x) => `'${x}'`).join(", ")}))`;
/**
 * 행사가 끝났는데(오늘 > 행사 끝나는 날) 아직 완료 승인요청을 하지 않은 프로젝트. rules.projectRequestWait 가 null 이고 승인 칸이 모두 빈 것과 같은 답.
 * (project_edate 는 이름과 달리 시작일이라 쓰지 않는다.) ? = 오늘
 */
export const projectOverdueSql = (a: string) => `(NOT ${projectRequestedSql(a)} AND ${eventEndSql(`${a}project_date`)} < ?)`;

/** 옛 get_projectlist의 검색 조건 + 경영관리 아닌 사람의 조회 범위 */
function where(f: ProjectFilter, m: Member, alias = "") {
  const a = alias ? alias + "." : "";
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  // 연도 "전체"는 all (주소에 연도가 없으면 올해로 보므로 빈 값과 구분한다)
  // 이월된 프로젝트는 이월된 해의 목록·합계에 나온다
  // 「2027+」는 해가 바뀌어도 아직 대표 승인이 안 끝난 지난 해 건을 함께 보인다(settingsRules.firstYear)
  const year = readYear(f.gyear);
  if (year) (w.push(year.open ? `(${yearSql(a)} = ? OR ${notYesSql(`${a}confirm_ceo`)})` : `${yearSql(a)} = ?`), p.push(year.year));
  // 국·팀: 권한과 같은 식으로 견준다(국은 팀에서 계산, 옛 「경영관리」·앞 빈칸 붙은 팀도 같은 팀)
  for (const x of [f.team ? deptIsSql(`${a}subteam`, f.team) : null, f.subteam ? subteamIsSql(`${a}subteam`, f.subteam) : null])
    if (x) (w.push(x.sql), p.push(...x.params));
  // 클라이언트: 프로젝트에 적힌 이름·코드, 그리고 「클라이언트 등록」의 지금 이름으로도 찾는다.
  // 프로젝트에는 등록 당시 이름이 남아 있어(snowflake / 스노우플레이크) 이름만 보면 같은 클라이언트의 절반이 빠졌다.
  const clientIs = (v: string) => ({
    sql: `(${looseSql(`${a}client_kor`)} OR ${looseSql(`${a}client`)} OR ${teamNameSql(`${a}client`)} IN (SELECT ${teamNameSql("fc.partner_id")} FROM fone_client fc WHERE ${teamNameSql("fc.partner_id")} <> '' AND ${looseSql("fc.partner_name")}))`,
    params: [looseOf(v), looseOf(v), looseOf(v)],
  });
  const nameIs = (v: string) => looseIs(`${a}project_name`, v);
  // 낱말마다 따로 본다: 통째로 견주면 「신차 가나다」처럼 차례가 다르거나 담당자와 행사명을 함께 적었을 때 한 건도 나오지 않았다
  const words = (v: string) => v.split(/\s+/).filter(Boolean).slice(0, WORDS_MAX);
  const anyIs = (v: string) => anyOf([nameIs(v), clientIs(v), ...["client_name", "po_number", "project_place"].map((c) => looseIs(`${a}${c}`, v))]);
  for (const x of [f.client ? clientIs(f.client) : null, ...words(f.any ?? "").map(anyIs)])
    if (x) (w.push(x.sql), p.push(...x.params));
  if (f.client_id) (w.push(`${teamNameSql(`${a}client`)} = ?`), p.push(teamName(f.client_id)));
  if (f.writer) {
    const x = idIsSql(`${a}writeid`, f.writer);
    (w.push(x.sql), p.push(...x.params));
  }
  // 행사명 칸 하나로 장소와 견적 항목의 업체명도 함께 찾는다(「코엑스에서 한 행사」·「○○기획이 했던 행사」). 업체 글자는 화면에 보이는 것과 같은 식(lineCompanySql)
  if (f.search) {
    const x = anyOf([nameIs(f.search), looseIs(`${a}project_place`, f.search), f.companyPros?.length ? { sql: `${a}pro_num IN (?)`, params: [f.companyPros] } : null]);
    (w.push(x.sql), p.push(...x.params));
  }
  // PO번호도 일부만 적어도 찾는다 ("22481695" 로 "KA-22481695" 를 찾는다)
  if (f.po_number) (w.push(`${a}po_number LIKE ?`), p.push(likeOf(f.po_number)));
  // 계산서 합계는 줄 금액의 합 (invoices.billedTotalSql: 쓴 리저브 포함 — 화면에 보이는 숫자와 같은 규칙)
  // 환불로 합이 음수인 것도 발행한 것이다
  if (f.invoice === "발행") w.push(`${billedTotalSql(a)} <> 0`);
  else if (f.invoice === "미발행") w.push(`${billedTotalSql(a)} = 0`);
  // 승인 구분·결재 대기·「팀장 없음」은 rules.ts 의 차례 규칙(projectWaits) 하나로 본다
  if (f.confirm === "K" || f.confirm === "A" || f.confirm === "Y") w.push(projectNotYetSql(f.confirm, a));
  else if (f.confirm === "R") w.push(projectReturnedSql(a));
  else if (f.confirm === "E") (w.push(projectOverdueSql(a)), p.push(kstTodayIso()));
  const waits = projectWaitsSql(a);
  const leaderNow = leaderIdSql(`${a}subteam`);
  // 결재 기록이 없으면 projectReturnedSql 이 NULL 이라 NOT 만 붙이면 빠진다
  if (f.toRequest === "first") (w.push(projectOverdueSql(a), `COALESCE(${projectReturnedSql(a)}, 0) = 0`), p.push(kstTodayIso()));
  if (f.toRequest === "gone") {
    w.push(WRITER_GONE, `(${projectReturnedSql(a)} OR ${projectOverdueSql(a)})`);
    p.push(kstTodayIso());
    if (!isAdminTeam(m)) (w.push(`${leaderNow} = ?`), p.push(m.neo_id));
  }
  if (f.awaitsMe) {
    const any = [`(${waits.leader} AND ${leaderNow} = ?)`];
    p.push(m.neo_id);
    if (isAdminTeam(m)) any.push(waits.admin);
    if (isCeo(m)) any.push(waits.ceo);
    w.push(`(${any.join(" OR ")})`);
  }
  if (f.noLeader) w.push(`(${waits.leader} AND ${leaderNow} IS NULL)`);
  // 시작일·종료일 한쪽만 넣어도 검색된다
  const [from, to] = orderRange(parseYmd(f.start_date), parseYmd(f.end_date), cmpYmd);
  if (from) (w.push(`${a}project_edate >= ?`), p.push(isoOf(from)));
  if (to) (w.push(`${a}project_edate <= ?`), p.push(`${isoOf(to)} 23:59:59`));
  const see = seeProjectWhere(a, m);
  if (see) (w.push(see.sql), p.push(...see.params));
  return { sql: w.join(" AND "), params: p };
}

/** carry_year: 이월된 해(이월되지 않았으면 null) */
export type ProjectRow = Project & { /** 이 프로젝트에 쓴 리저브(전환 전에는 0) */ reserve_used: number; expect_total: number; execute_total: number; carry_year: number | null; /** 등록자가 승인요청할 수 없게 됨(0/1) */ writer_gone: number; /** 회계 원장 대조표에 적힌 건수 */ ledger_n: number; /** 견적 줄 수 (삭제 확인 창에 보여 준다) */ line_n: number; /** 페이먼트로 올릴 항목이 남았나(0/1) */ payable: number; /** 아직 올리지 않은 항목 수(canDo.payTodo: 실행가 0인 것은 빼고) */ todo_n: number;
  /** 페이먼트·법인카드 사용 건수, 리저브 장부 기록 수 (삭제 단추를 서버와 같은 규칙으로 보이게) */ pay_n: number; card_n: number; reserve_n: number;
  /** 결재 기록의 마지막 동작·사유·한 사람 (반려되어 돌아온 까닭을 보일 때) */ last_action: string | null; last_reason: string | null; last_actor: string | null; last_actor_id: string | null; /** 마지막 승인요청의 PO 없음 사유 */ po_reason: string | null;
  /** 마지막으로 승인요청한 때. 기록이 없는 옛 건은 null */ requested_at: string | null;
  /** 승인요청 차례 (lib/round.ts) */ round: number };

/** 목록 줄의 딸린 것 수를 삭제 규칙(rules.projectDeleteBlock)이 받는 모양으로 */
export const childrenOf = (r: Pick<ProjectRow, "line_n" | "pay_n" | "card_n" | "ledger_n" | "reserve_n">): ProjectChildren =>
  ({ lines: Number(r.line_n ?? 0), payments: Number(r.pay_n ?? 0), cards: Number(r.card_n ?? 0), ledger: Number(r.ledger_n ?? 0), reserve: Number(r.reserve_n ?? 0) });

/** 리저브 장부에서 프로젝트를 가리키는 기록 수(발생 행사 + 사용 + 이관 원본 행사). 목록(SQL)과 삭제 직전 다시 세기(childCounts)가 같은 표·칸을 본다 */
const reserveRefSql = (p: string) => `(${RESERVE_PROJECT_REFS.map((r) => `(SELECT COUNT(*) FROM ${r.table} z WHERE z.${r.col} = ${p}.pro_num)`).join(" + ")})`;

/** 등록자가 차단됐거나 이 프로젝트를 볼 수 없게 됐는가 (roles.canSeeProject 와 같은 조건) */
const WRITER_GONE = `NOT EXISTS (SELECT 1 FROM fone_member w WHERE ${sameIdSql("w.neo_id", "p.writeid")} AND ${activeSql("w.")}
  AND ${memberSeesProjectSql("w.", "p.")})`;

export const writerGone = async (proNum: number, db: Db = pool()) =>
  Number((await one<{ g: number }>(`SELECT ${WRITER_GONE} AS g FROM fone_project p WHERE p.pro_num = ?`, [proNum], db))?.g ?? 0) === 1;

/** 행사명 앞의 [번호] (목록 번호 칸과 같은 규칙: 숫자 3자리 이상) */
const CODE_RE = LIST_CODE_SQL;
/** 목록 머리글 정렬: 칸 이름 → 정렬 식. 화면에 보이는 값과 같은 것으로 정렬한다. */
export const PROJECT_SORT: Record<string, string> = {
  code: `CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(p.project_name, ${CODE_RE}), '[^0-9]', ''), '') AS UNSIGNED)`,
  client: `${sqlText("p.client_kor")} ;; ${sqlText("p.client_name")}`,
  date: sqlDate("p.project_date"),
  name: `NULLIF(${teamNameSql(`REGEXP_REPLACE(COALESCE(p.project_name, ''), ${CODE_RE}, '')`)}, '')`,
  team: `NULLIF(${roleTeamSql("p.subteam")}, '') ;; ${deptSql("p.subteam")}`,
  writer: `COALESCE((SELECT MIN(w.neo_name) FROM fone_member w WHERE ${sameIdSql("w.neo_id", "p.writeid")}), ${sqlText("p.writeid")})`,
  invoice: billedTotalSql("p."),
  quotation: "COALESCE(p.project_quotation, 0)",
  expect: "COALESCE(s.expect_total, 0)",
  execute: "COALESCE(s.execute_total, 0)",
  // 화면의 수익률(rules.rateText)과 같은 식 (손해는 음수, 「—」로 보이는 견적 0·실행가 0은 빈 값이라 맨 뒤). 소수 넷째 자리에서 잘리지 않게 실수로 나눈다
  rate: "CASE WHEN COALESCE(s.expect_total, 0) > 0 AND COALESCE(s.execute_total, 0) <> 0 THEN (s.expect_total - s.execute_total) / CAST(s.expect_total AS DOUBLE) END",
  // 승인 칸: 오름차순이면 미승인이 먼저
  manager: `CASE WHEN ${yesSql("p.confirm_manager")} THEN 1 ELSE 0 END`,
  leader: `CASE WHEN ${yesSql("p.confirm_kuckjang")} THEN 1 ELSE 0 END`,
  admin: `CASE WHEN ${yesSql("p.confirm_admin")} THEN 1 ELSE 0 END`,
  ceo: `CASE WHEN ${yesSql("p.confirm_ceo")} THEN 1 ELSE 0 END`,
};

/** 내가 볼 수 있는 프로젝트의 조건 (별칭 p). 클라이언트마다 프로젝트를 셀 때 쓴다 */
export const projectScope = (m: Member) => where({}, m, "p");

const PROJECT_REQUESTED_SQL = `(SELECT MAX(LQ.created_at) FROM app_approval_log LQ WHERE LQ.target = 'project' AND LQ.target_num = p.pro_num AND ${isRequestSql("project", "LQ.")})`;
/** 마지막 승인요청에 적은 PO 없음 사유. 예전 인트라넷에서 올라온 요청의 사유 칸은 가져오기가 적은 글(REQUEST_AGAIN)이라 읽지 않는다 */
const PO_REASON_SQL = `(SELECT CASE WHEN LP.action = 'manager' THEN LP.reason END FROM app_approval_log LP WHERE LP.target = 'project' AND LP.target_num = p.pro_num AND ${isRequestSql("project", "LP.")} ORDER BY LP.id DESC LIMIT 1)`;
PROJECT_SORT.req = PROJECT_REQUESTED_SQL;
/** 결재 대기의 처음 차례: 오래 기다린 것부터. 요청한 때를 모르는 옛 건은 그보다 앞이다 */
export const PROJECT_QUEUE_ORDER = `${PROJECT_REQUESTED_SQL} ASC, p.pro_num ASC`;

/** 조건에 맞는 프로젝트 수만 */
export async function countProjects(f: ProjectFilter, m: Member): Promise<number> {
  const w = where(await withCompanyMatch(f), m, "p");
  return Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project p WHERE ${w.sql}`, w.params))?.n ?? 0);
}

/** 목록과 건수는 같은 시점에서 읽는다(db.snapshot): 따로 읽으면 그사이 처리된 건 때문에 줄 수와 건수가 어긋난다. db: 합계(projectTotals)까지 같은 시점으로 읽을 때 */
export async function listProjects(f: ProjectFilter, m: Member, offset: number, limit: number, sort?: Sort, order = "p.pro_num DESC", db?: Db): Promise<{ list: ProjectRow[]; total: number }> {
  if (!db) return snapshot((c) => listProjects(f, m, offset, limit, sort, order, c));
  const w = where(await withCompanyMatch(f, db), m, "p");
  const list = await rows<ProjectRow>(
    `SELECT p.*, COALESCE(s.expect_total, 0) AS expect_total, COALESCE(s.execute_total, 0) AS execute_total, c.to_year AS carry_year,
       ${WRITER_GONE} AS writer_gone, (SELECT COUNT(*) FROM app_ledger g WHERE g.pro_num = p.pro_num) AS ledger_n, COALESCE(s.line_n, 0) AS line_n,
       EXISTS (SELECT 1 FROM QUOTATION_LINE ql WHERE ql.pro_num = p.pro_num AND ${linePayableSql("ql.")}) AS payable,
       (SELECT COUNT(*) FROM QUOTATION_LINE qt WHERE qt.pro_num = p.pro_num AND ${payTodoSql("qt.")}) AS todo_n,
       COALESCE(pq.n, 0) AS pay_n, COALESCE(cu.n, 0) AS card_n, ${reserveRefSql("p")} AS reserve_n, ${reserveUsedSql("p.")} AS reserve_used,
       ${lastLog("p.", "action")} AS last_action, ${lastLog("p.", "reason")} AS last_reason, ${lastLog("p.", "actor_name")} AS last_actor, ${lastLog("p.", "actor_id")} AS last_actor_id, ${PROJECT_REQUESTED_SQL} AS requested_at, ${PO_REASON_SQL} AS po_reason, ${roundSql("project", "p.pro_num")} AS round
     FROM fone_project p
     LEFT JOIN (SELECT pro_num, ${lineSumSql("quo_expect")} expect_total, ${lineSumSql("quo_execute")} execute_total, COUNT(*) line_n
                FROM QUOTATION_LINE GROUP BY pro_num) s ON s.pro_num = p.pro_num
     LEFT JOIN (SELECT pro_num, COUNT(*) n FROM QUOTATION_PAYMENT GROUP BY pro_num) pq ON pq.pro_num = p.pro_num
     LEFT JOIN (SELECT event_num, COUNT(*) n FROM CARD_USED GROUP BY event_num) cu ON cu.event_num = p.pro_num
     LEFT JOIN app_project_carry c ON c.pro_num = p.pro_num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, PROJECT_SORT, order)} LIMIT ?, ?`,
    [...w.params, offset, limit],
    db,
  );
  const total = (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project p WHERE ${w.sql}`, w.params, db))?.n ?? 0;
  return { list, total };
}

export type Totals = { invoice: number; quotation: number; expect: number; execute: number };

/** 목록 아래 합계 두 줄: 검색 조건 전체 / 관리팀 승인 끝난 것만 */
export async function projectTotals(f: ProjectFilter, m: Member, adminOnly: boolean, db?: Db): Promise<Totals> {
  if (!db) return snapshot((c) => projectTotals(f, m, adminOnly, c));
  const w = where(await withCompanyMatch(f, db), m, "p");
  const extra = adminOnly ? ` AND ${yesSql("p.confirm_admin")}` : "";
  const a = await one<{ invoice: number; quotation: number }>(
    `SELECT COALESCE(SUM(${billedTotalSql("p.")}),0) invoice, COALESCE(SUM(p.project_quotation),0) quotation
     FROM fone_project p WHERE ${w.sql}${extra}`,
    w.params,
    db,
  );
  const b = await one<{ expect: number; execute: number }>(
    `SELECT ${lineSumSql("quo_expect", "l.")} expect, ${lineSumSql("quo_execute", "l.")} execute
     FROM fone_project p JOIN QUOTATION_LINE l ON l.pro_num = p.pro_num WHERE ${w.sql}${extra}`,
    w.params,
    db,
  );
  return {
    invoice: Number(a?.invoice ?? 0),
    quotation: Number(a?.quotation ?? 0),
    expect: Number(b?.expect ?? 0),
    execute: Number(b?.execute ?? 0),
  };
}

/**
 * 프로젝트 저장(updateProject)이 바꾸는 칸 전부 — 한 목록.
 * 지문(PROJECT_VER·PROJECT_BODY)과 팀장 승인 풀기(CONTENT_COLS)가 여기서 만들어져, 저장 칸이 늘면 저절로 따라간다
 * (예전엔 손으로 적은 지문 목록이 행사 종료일·계산서 합계를 빠뜨렸다).
 */
const UPDATE_COLS = [
  "client", "client_kor", "client_name", "team", "subteam", "project_quotation", "project_place", "project_target", "project_name",
  "po_gbn", "po_number", "description", "common_project",
] as const satisfies readonly (keyof Project)[];
const DATE_COLS = ["project_date", "project_edate"] as const satisfies readonly (keyof Project)[];
/** 계산서 줄(updateInvoices)이 적는 칸 */
const INVOICE_COLS = ["invoice_money", "invoice_date", "invoice_price"] as const satisfies readonly (keyof Project)[];
export const PROJECT_SAVE_COLS: readonly string[] = [...UPDATE_COLS, ...DATE_COLS, ...INVOICE_COLS];
/** client_kor 는 저장할 때마다 업체 목록의 지금 이름으로 다시 적혀 내용 변경으로 보지 않는다 (client 코드로 본다) */
const DERIVED_COLS: readonly string[] = ["client_kor"];

/** 프로젝트 내용 지문에 쓰는 칸 (두 사람이 같은 프로젝트를 고칠 때 덮어쓰기 막기): 저장 칸 전부 + 따로 적는 발행처·메모와 행사 시간 + 잠금을 정하는 승인 칸. 잠근 뒤 비교는 fresh.lockFresh */
export const PROJECT_VER = [...PROJECT_SAVE_COLS.filter((k) => !DERIVED_COLS.includes(k)), "invoice_extra", "event_extra", "confirm_admin", "confirm_ceo"];

/**
 * 결재자가 보고 승인하는 프로젝트 내용: 프로젝트 칸(승인 상태 칸은 뺌) + 견적 줄 전부(줄의 페이먼트 진행 상태는 뺌).
 * 승인 단추가 화면을 열 때의 지문(projectSeen)을 보내고, 승인할 때 프로젝트 행을 잠근 뒤 지금 지문과 같을 때만 받는다 (* 예전엔 팀장이 화면을 연 뒤 직원이 견적을 고쳐도, 아직 팀장 승인이 없던 때라 풀릴 승인이 없어 고친 견적이 그대로 승인됐다).
 */
// 발행처·메모와 행사 시간은 뺀다: 결재 화면(목록·결재 대기)에 보이지 않고 그 화면들이 읽지도 않는다
const PROJECT_BODY = PROJECT_VER.filter((k) => !k.startsWith("confirm_") && k !== "invoice_extra" && k !== "event_extra");
/** 프로젝트 결재자가 보는 줄 내용: 줄 칸(LINE_BODY) + 조정 줄인가(페이먼트로 올릴 줄인지가 바뀌면 다시 보게) */
const SEEN_LINE = [...LINE_BODY, "line_adjust"];
export async function projectSeen(projects: ({ pro_num: number; expect_total?: number | string; execute_total?: number | string; reserve_used?: number | string } & object)[], db: Db = pool(), lock = false): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!projects.length) return out;
  const nums = projects.map((p) => Number(p.pro_num));
  const lines = await rows<Record<string, unknown> & { pro_num: number }>(
    `SELECT pro_num, ${LINE_BODY.join(", ")}, (${lineStatusSql()} = '${LINE_STATUS.adjust}') AS line_adjust FROM QUOTATION_LINE WHERE pro_num IN (${nums.map(() => "?").join(",")}) ORDER BY pro_num, num${lock ? " FOR UPDATE" : ""}`, nums, db);
  const used = await reserveUsedOf(nums, db, lock);
  for (const p of projects) {
    const own = lines.filter((l) => Number(l.pro_num) === Number(p.pro_num));
    const reserve = used.get(Number(p.pro_num)) ?? 0;
    // 목록 행이 보여 준 견적·실행 합계(listProjects 가 따로 읽음)가 지문을 만든 줄과 다르면, 그사이 줄이 바뀐 것이다.
    // 화면에 보인 금액과 다른 내용으로 지문을 내주지 않는다(빈 지문 → 승인하면 다시 불러오라고 안내)
    const shown = p as { expect_total?: unknown; execute_total?: unknown; reserve_used?: unknown };
    const sum = (k: string) => own.reduce((n, l) => n + Number(l[k] ?? 0), 0);
    if ((shown.expect_total !== undefined && (Number(shown.expect_total) !== sum("quo_expect") || Number(shown.execute_total) !== sum("quo_execute"))) || (shown.reserve_used !== undefined && Number(shown.reserve_used) !== reserve)) {
      out.set(Number(p.pro_num), "");
      continue;
    }
    out.set(Number(p.pro_num), verJoin([verOf(p, PROJECT_BODY), ...own.map((l) => verOf(l, SEEN_LINE)), ...(reserve ? [`reserve:${reserve}`] : [])]));
  }
  return out;
}

export async function getProject(proNum: number, db: Db = pool()): Promise<Project | undefined> {
  const p = await one<Project>(`SELECT p.*, ${invoiceExtraSql("p.")} AS invoice_extra FROM fone_project p WHERE p.pro_num = ?`, [proNum], db);
  return p && { ...p, event_extra: await eventText(proNum, db) };
}
const eventText = async (proNum: number, db: Db): Promise<string | null> => {
  const x = (await projectTimes([proNum], db)).get(proNum);
  return x?.start_time ? JSON.stringify(x) : null;
};
/** getProject 로 읽은 프로젝트의 행사 시간 */
export const eventTimesOf = (p: Pick<Project, "event_extra"> | null | undefined): EventTimes => ({ ...NO_TIMES, ...(p?.event_extra ? (JSON.parse(p.event_extra) as EventTimes) : {}) });
/** PO 번호를 「없음」으로 바꿀 수 없는 프로젝트인가: 번호가 있는 채 승인요청했고, 없는 사유도 적힌 적이 없다. 수정 화면과 저장이 함께 쓴다 */
export const poNoneShut = async (p: Pick<Project, "pro_num" | "confirm_manager" | "po_number">, db: Db = pool()): Promise<boolean> =>
  yes(p.confirm_manager) && poList(p.po_number).length > 0
  && !(await rows<{ r: string | null }>(`SELECT ${PO_REASON_SQL} r FROM fone_project p WHERE p.pro_num = ?`, [p.pro_num], db))[0]?.r;
const extraOf = async (nums: number[], db: Db) =>
  new Map((await rows<{ pro_num: number; items: string }>("SELECT pro_num, items FROM app_invoice_extra WHERE pro_num IN (?)", [nums], db)).map((r) => [Number(r.pro_num), r.items]));

export type ProjectInput = {
  client: string;
  client_kor: string;
  client_name: string;
  team: string;
  subteam: string;
  project_quotation: number;
  start_date: string;
  end_date: string;
  project_place: string;
  project_target: string;
  project_name: string;
  po_gbn: string;
  po_number: string;
  description: string;
  common_project: string;
  /** 행사 시간(선택 입력) */
  event?: EventTimes;
  /** 비우면 자동 채번. 같은 행사를 나눠 등록할 때처럼 기존 번호를 이어 쓰려면 적는다. */
  code?: string;
};

/**
 * 이 연도 접두어로 쓰인 가장 큰 번호 (행사명 앞 [YYNNN]).
 * 다섯 자리 번호만 본다. 누가 [260001]처럼 여섯 자리를 직접 적어도 다음 번호가 여섯 자리로 튀지 않게 한다.
 * 그해 999번까지 다 쓴 뒤에만 여섯 자리로 넘어간다.
 */
export async function maxCodeForYear(prefix: string, db: Db = pool()): Promise<number | null> {
  const list = await rows<{ project_name: string | null }>(
    "SELECT project_name FROM fone_project WHERE project_name LIKE ?",
    [`%[${prefix}%`],
    db,
  );
  const codes = list.map((x) => splitCode(x.project_name).code).filter((c) => c.startsWith(prefix));
  const five = codes.filter((c) => c.length === prefix.length + 3).map(Number);
  const maxFive = five.length ? Math.max(...five) : null;
  if (maxFive === null || !String(maxFive).endsWith("999")) return maxFive;
  const longer = codes.filter((c) => c.length > prefix.length + 3).map(Number);
  return longer.length ? Math.max(...longer) : maxFive;
}

/**
 * 이 해에 지금까지 내준 가장 큰 번호: 남아 있는 프로젝트의 번호와 발번 기록 중 큰 쪽.
 * 발번 기록(app_project_code_seq)은 프로젝트를 지워도 내려가지 않아, 지운 번호가 다시 나오지 않는다.
 */
export async function issuedMax(prefix: string, db: Db = pool()): Promise<number | null> {
  const live = await maxCodeForYear(prefix, db);
  const seq = await one<{ last_no: number }>("SELECT last_no FROM app_project_code_seq WHERE prefix = ?", [prefix], db);
  const kept = seq ? Number(seq.last_no) : null;
  if (live === null) return kept;
  return kept === null ? live : Math.max(live, kept);
}

/** 자동 채번이 낼 수 있는 번호인가: YY+3자리이거나, 그 해 번호가 YY999까지 찬 뒤의 긴 번호 (maxCodeForYear 와 같은 규칙) */
async function autoNumbered(code: string, db: Db): Promise<boolean> {
  if (!/^\d{5,9}$/.test(code)) return false;
  if (code.length === 5) return true;
  const prefix = code.slice(0, 2);
  return Number((await issuedMax(prefix, db)) ?? 0) >= Number(`${prefix}999`);
}

/** 번호를 내줬거나(등록·복사) 번호가 있던 프로젝트를 지울 때 발번 기록을 올린다 */
export async function markIssued(code: string, db: Db = pool()) {
  if (!/^\d{5,9}$/.test(code)) return;
  await exec(
    `INSERT INTO app_project_code_seq (prefix, last_no, updated_at) VALUES (?,?,?) AS new_row
     ON DUPLICATE KEY UPDATE last_no = GREATEST(app_project_code_seq.last_no, new_row.last_no), updated_at = new_row.updated_at`,
    [code.slice(0, 2), Number(code), nowKst()],
    db,
  );
}

/** 번호의 해: 행사 시작일의 해(두 자리). 시작일이 없으면 등록하는 해 */
export const codePrefixFor = (startDate: string | null | undefined, at: string) => {
  const d = parseYmd((startDate ?? "").slice(0, 10));
  return d ? isoOf(d).slice(2, 4) : yearPrefix(at);
};

/**
 * 옛 write_ok: project_date = "시작-종료"(점 형식 2026.04.06-2026.04.07), project_edate = 시작일.
 * 시작일이 없으면 null (옛 자료 중 행사일이 빈 건을 고칠 때 날짜는 그대로 둔다).
 */
/** 종료일이 시작일과 같으면 하루라 시작일만 적는다: 같은 하루를 두 가지 글자로 적으면 저장만 해도 행사일이 바뀐 것이 된다 */
export function projectDates(start: string, end: string): { project_date: string; project_edate: string } | null {
  const s = parseYmd(start);
  if (!s) return null;
  const e = parseYmd(end);
  return { project_date: e && isoOf(e) !== isoOf(s) ? `${dotOf(s)}-${dotOf(e)}` : dotOf(s), project_edate: isoOf(s) };
}

const INSERT_SQL = `INSERT INTO fone_project (writeid, client, client_kor, client_name, team, subteam, project_quotation, project_date,
           project_edate, project_place, project_target, project_name, po_gbn, po_number, description, common_project, project_appdate)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

/** 번호 잠금 안에서 일을 한다. 두 사람이 동시에 등록해도 번호가 겹치지 않는다. */
export const CODE_LOCK = {
  name: "plant8_project_code",
  busy: () => new FormError(busyText("프로젝트 등록")),
};
/**
 * READ COMMITTED: 번호 잠금·원본 잠금을 얻은 뒤 커밋된 자료를 읽는다(그사이 사용 중지한 분류를 복사 안내에서 빠뜨리지 않게).
 * 또 원본 항목을 베끼는 동안 다른 프로젝트의 항목 저장을 막지 않는다
 */
const withCodeLock = <T>(fn: (conn: import("mysql2/promise").PoolConnection) => Promise<T>, opt?: { actorLater?: boolean }) => tx(fn, CODE_LOCK, { readCommitted: true, ...opt });

export type { InvoiceItem };

/** 프로젝트 등록 + 자동 채번 (+ 계산서). 한 트랜잭션이라 계산서 저장이 실패하면 프로젝트도 남지 않는다. */
export async function insertProject(
  v: ProjectInput,
  writer: string,
  invoices: InvoiceItem[] | null = null,
  at: string = nowKst(),
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16). neo: 방금 저장한 모습 */
  alsoDo?: (c: Db, neo: Project | undefined) => Promise<unknown>,
): Promise<{ id: number; code: string }> {
  const d = projectDates(v.start_date, v.end_date);
  return withCodeLock(async (conn) => {
    const listed = await teamGate(conn);
    await holdActing(conn);
    await listed(v.subteam);
    // 번호의 해는 행사 시작일 기준: 내년에 시작하는 행사는 내년 번호를 받는다
    const prefix = codePrefixFor(d?.project_edate, at);
    const code = nextCode(prefix, await issuedMax(prefix, conn));
    await markIssued(code, conn);
    const clientKor = await holdClient(v.client, conn);
    const r = await exec(
      INSERT_SQL,
      [
        writer, v.client, clientKor, v.client_name, teamOfSubteam(v.subteam), v.subteam, v.project_quotation, d?.project_date ?? "",
        d?.project_edate ?? null, v.project_place, v.project_target, composeName(code, splitCode(v.project_name).rest), v.po_gbn,
        v.po_number, v.description, v.common_project, at,
      ],
      conn,
    );
    if (invoices) await updateInvoices(r.insertId, invoices, conn);
    if (v.event) await saveProjectTimes(r.insertId, v.event, conn);
    if (alsoDo) await alsoDo(conn, await getProject(r.insertId, conn));
    return { id: r.insertId, code };
  }, { actorLater: true });
}

/**
 * 수정. 번호는 한 번 정해지면 바꾸지 않는다(v.code 는 보지 않는다).
 * 행사명·행사일이 바뀌면 법인카드 사용 내역에 복사해 둔 행사명·행사일도 같이 고친다.
 */
export async function updateProject(
  proNum: number,
  /** 화면을 열 때의 지문(verOf(p, PROJECT_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh) */
  seen: string,
  v: ProjectInput,
  invoices: InvoiceItem[] | null = null,
  actor?: Member,
  /** 같은 트랜잭션 안에서 함께 할 일 (이월 표시 지우기·변경 기록 등). before·after: 잠근 뒤 읽은 저장 전·후 모습 */
  alsoDo?: (c: Db, r: { before: Project; after: Project | undefined }) => Promise<void>,
  /** 다른 메뉴의 자료도 적으면: 그 메뉴의 이름 잠금(트랜잭션을 열기 전에 잡는다)과, 직원·프로젝트를 잠그기 전에 잡을 설정 문 */
  also?: { lock: Parameters<typeof tx>[1]; gate: (c: Db) => Promise<void> },
): Promise<{ reopened: boolean; requestOff: boolean; before: Project }> {
  const d = projectDates(v.start_date, v.end_date);
  return tx(async (c) => {
    const listed = await teamGate(c);
    if (also) await also.gate(c);
    await holdActing(c);
    const cur = await lockFresh<Project>(c, { table: "fone_project", key: "pro_num", id: proNum, seen, keys: PROJECT_VER, gone: "그사이 삭제된 프로젝트입니다.", more: async () => ({ invoice_extra: (await extraOf([proNum], c)).get(proNum) ?? null, event_extra: await eventText(proNum, c) }), open: (p) => {
      // 화면에서 확인한 뒤 저장 전에 관리팀·대표 승인이 났으면 경영관리가 아닌 사람의 수정은 받지 않는다
      if (actor && !isMgmt(actor) && projectLocked(p)) throw new FormError(`그사이 ${lockedProject(p)}라 수정할 수 없습니다. 화면을 새로 불러와 확인해 주세요.`);
    } });
    await listed(v.subteam, cur.subteam);
    if (!poList(v.po_number).length && (await poNoneShut(cur, c))) throw new FormError(poKeep(yes(cur.confirm_ceo)));
    // 옛 3자리 번호([131])도 번호로 보고 그대로 둔다
    const code = listCode(cur?.project_name).code;
    const name = composeName(code, listCode(v.project_name).rest);
    // 아래에서 행사명을 고칠 법인카드 사용 줄을 클라이언트보다 먼저 번호 순으로 잡는다(차례는 db.ts 의 tx 주석)
    await rows("SELECT num FROM CARD_USED WHERE event_num = ? ORDER BY num FOR UPDATE", [proNum], c);
    const clientKor = await holdClient(v.client, c, { code: cur.client, name: cur.client_kor });
    const set: Record<(typeof UPDATE_COLS)[number], unknown> = {
      client: v.client, client_kor: clientKor, client_name: v.client_name, team: teamOfSubteam(v.subteam), subteam: v.subteam, project_quotation: v.project_quotation,
      project_place: v.project_place, project_target: v.project_target, project_name: name, po_gbn: v.po_gbn, po_number: v.po_number,
      description: v.description, common_project: v.common_project,
    };
    await exec(`UPDATE fone_project SET ${UPDATE_COLS.map((k) => `${k}=?`).join(", ")} WHERE pro_num = ?`, [...UPDATE_COLS.map((k) => set[k]), proNum], c);
    // 뜻이 같은 옛 글자(「같은 날-같은 날」)는 그대로 둔다: 고친 것 없이 저장해도 팀장 승인이 풀렸다(1차 재검토)
    if (d && sameEventDays(cur.project_date, d.project_date)) d.project_date = cur.project_date!;
    if (d) await exec(`UPDATE fone_project SET ${DATE_COLS.map((k) => `${k} = ?`).join(", ")} WHERE pro_num = ?`, [...DATE_COLS.map((k) => d[k]), proNum], c);
    // 계산서까지 다 적은 뒤에 저장 후 모습을 읽는다: 예전엔 계산서를 나중에 적어 변경 기록에 새 발행일·금액이 빠졌다(1차 검토 12)
    if (invoices) await updateInvoices(proNum, invoices, c);
    if (v.event) await saveProjectTimes(proNum, v.event, c);
    const after = await getProject(proNum, c);
    // 카드 사용 내역의 행사명·행사일 복사본도 같은 트랜잭션에서 (값은 cardKinds.cardEventOf 한 곳)
    const ev = cardEventOf(after);
    await exec("UPDATE CARD_USED SET event_tit = ?, event_date = ? WHERE event_num = ?", [ev.event_tit, ev.event_date, proNum], c);
    // 팀장이 본 내용(계산서 말고)이 바뀌었으면 팀장 승인을 푼다
    const changed = !!cur && !!after && (CONTENT_COLS.some((k) => String(cur[k] ?? "").trim() !== String(after[k] ?? "").trim())
      || !samePo(poOf(cur.po_gbn ?? "", cur.po_number ?? ""), poOf(after.po_gbn ?? "", after.po_number ?? "")));
    const requestOff = !!actor && !!after && cur.project_date !== after.project_date && (await dropEarlyRequest(after, actor, c));
    const reopened = changed && !requestOff && !!actor && (await reopenLeaderReview(proNum, actor, "프로젝트 내용 수정", c));
    // 저장이 바꾸는 것을 모두 끝낸 뒤의 모습으로 부른다: 예전엔 팀장 승인을 풀기 전에 불러, 저절로 풀린 승인이 변경 기록에 빠졌다(3차 검토 10)
    if (alsoDo) await alsoDo(c, { before: cur, after: reopened || requestOff ? await getProject(proNum, c) : after });
    return { reopened, requestOff, before: cur };
  }, also?.lock, { readCommitted: true, actorLater: true });
}

/**
 * 바뀌면 팀장 승인을 푸는 내용 칸: 저장 칸에서 계산서(경영관리가 승인 뒤에도 고침)와 다시 적히는 칸을 뺀 것.
 * PO 두 칸은 글자가 아니라 뜻(po.poOf)으로 따로 견준다: 옛 「없음·KA-1」이 저장하면서 「있음·KA-1」로 적힌 것뿐인데 팀장 승인이 풀렸다
 */
const CONTENT_COLS = [...UPDATE_COLS, ...DATE_COLS].filter((k) => !DERIVED_COLS.includes(k) && k !== "po_gbn" && k !== "po_number") as (keyof Project)[];

/**
 * 복사한 결과. from: 잠근 뒤 읽은 원본 행사명(복사한 바로 그 내용), after: 새 프로젝트의 저장된 모습(변경 기록). 나머지는 lines.CopiedLines
 */
export type CopiedProject = { id: number; code: string; lines: number; name: string; from: string; after: Project | undefined } & Pick<CopiedLines, "noReason" | "stoppedPartners" | "stoppedCates">;

/**
 * 프로젝트 복사 (옛 get_project_copy): 내용과 견적 줄을 새 프로젝트로 복사한다.
 * 행사일은 새로 받고(번호의 해가 시작일로 정해진다. 시간·참여 직원도 새 행사의 것이 아니라 비운다), PO 번호는 새 행사의 것이 아니므로 아직 정하지 않은 것(PO_ASK)으로 둔다: 수정 화면에서 번호를 적거나 「없음」에 체크해야 저장된다.
 * 원본은 잠근 뒤 다시 읽어 그 내용을 복사한다: 번호 잠금을 기다리는 사이 공개 범위가 바뀌어 볼 수 없게 됐으면 복사하지 않는다.
 * 새 번호를 받고, 승인·계산서는 비우며, 줄은 모두 '페이먼트등록' 상태로 시작한다. 법인카드 줄은 복사하지 않는다.
 */
export async function copyProject(
  srcNum: number,
  me: Member,
  /** 새 행사일(점 형식). 시작일은 꼭 있어야 한다 */
  dates: { start_date: string; end_date: string },
  at: string = nowKst(),
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16) */
  alsoDo?: (c: Db, r: CopiedProject) => Promise<unknown>,
): Promise<CopiedProject> {
  const d = projectDates(dates.start_date, dates.end_date);
  if (!d) throw new FormError("행사 시작일을 선택해 주세요.");
  return withCodeLock(async (conn) => {
    await keepTeams(conn); // 팀 이름을 바꾸는 중이면 기다린다: 안 그러면 옛 팀 이름으로 새 프로젝트가 생긴다
    await holdActing(conn);
    // 원본은 잠근 뒤에 읽는다. 승인이 끝난 프로젝트도 복사는 할 수 있다
    await lockOpenProject(srcNum, me, conn, true);
    const src = (await getProject(srcNum, conn))!;
    const writer = me.neo_id;
    const prefix = codePrefixFor(d.project_edate, at);
    const code = nextCode(prefix, await issuedMax(prefix, conn));
    await markIssued(code, conn);
    // 원본 항목을 먼저 잡고(copyLines 와 같은 잠금), 복사할 항목의 업체와 클라이언트를 함께 잡는다(차례는 db.ts 의 tx 주석)
    await lockProjectLines(src.pro_num, conn);
    const companies = (await linesOf([src.pro_num], conn)).filter((l) => !isCardLine(l)).map((l) => l.quo_company);
    await holdRefs(conn, { companies, client: src.client });
    const clientKor = await holdClient(src.client ?? "", conn, { code: src.client, name: src.client_kor });
    const r = await exec(
      INSERT_SQL,
      [
        writer, src.client, clientKor, src.client_name, teamOfSubteam(src.subteam), teamName(src.subteam), src.project_quotation, d.project_date,
        d.project_edate, src.project_place, src.project_target, composeName(code, listCode(src.project_name).rest),
        PO_ASK.po_gbn, PO_ASK.po_number, src.description, commonValue(src.common_project), at,
      ],
      conn,
    );
    const c = await copyLines({ pro: src.pro_num }, r.insertId, writer, at, conn);
    const out = {
      id: r.insertId, code, lines: c.count, noReason: c.noReason, stoppedPartners: c.stoppedPartners, stoppedCates: c.stoppedCates,
      name: composeName(code, listCode(src.project_name).rest), from: src.project_name ?? "", after: await getProject(r.insertId, conn),
    };
    if (alsoDo) await alsoDo(conn, out);
    return out;
  }, { actorLater: true });
}

/** 계산서는 경영관리만. 세 칸을 계산서 규칙(lib/invoices.ts invoiceRecord) 그대로 적고, 발행처·메모는 app_invoice_extra 에 적는다 */
export async function updateInvoices(proNum: number, items: InvoiceItem[], db: Db = pool()) {
  const r = invoiceRecord(items);
  await exec(`UPDATE fone_project SET ${INVOICE_COLS.map((k) => `${k} = ?`).join(", ")} WHERE pro_num = ?`, [...INVOICE_COLS.map((k) => r[k]), proNum], db);
  const extra = invoiceExtra(items);
  if (extra) await exec("REPLACE INTO app_invoice_extra (pro_num, items, updated_at) VALUES (?, ?, ?)", [proNum, extra, nowKst()], db);
  else await exec("DELETE FROM app_invoice_extra WHERE pro_num = ?", [proNum], db);
}

/** 프로젝트에 딸린 것의 수. db 를 주면 그 트랜잭션에서 FOR SHARE 로 센다(삭제 직전 다시 셀 때) */
export async function childCounts(proNum: number, db?: Db): Promise<ProjectChildren> {
  const n = async (table: string, col: string) =>
    Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${table} WHERE ${col} = ?${db ? " FOR SHARE" : ""}`, [proNum], db))?.n ?? 0);
  let reserve = 0;
  for (const r of RESERVE_PROJECT_REFS) reserve += await n(r.table, r.col);
  return {
    lines: await n("QUOTATION_LINE", "pro_num"),
    payments: await n("QUOTATION_PAYMENT", "pro_num"),
    cards: await n("CARD_USED", "event_num"),
    ledger: await n("app_ledger", "pro_num"),
    reserve,
  };
}

/** 프로젝트와 함께 지워지는 딸린 값: 이월(해·그 해에 둠), 대조표에 적은 값, 계산서의 발행처·메모, 행사 시간, 참여 직원 */
export type ProjectSide = { carry: Pick<Carry, "to_year" | "kept_year"> | undefined; ledger: { year: number; sales: number | null; cost: number | null; memo: string }[]; extra: { items: string } | undefined; event: EventExtra };
async function sidesOf(nums: number[], db: Db): Promise<Map<number, ProjectSide>> {
  const out = new Map(nums.map((n) => [n, { carry: undefined, ledger: [], extra: undefined, event: { ...NO_TIMES, members: [] } } as ProjectSide]));
  if (!nums.length) return out;
  for (const c of await rows<Carry>("SELECT pro_num, to_year, kept_year FROM app_project_carry WHERE pro_num IN (?)", [nums], db)) out.get(Number(c.pro_num))!.carry = c;
  for (const g of await rows<ProjectSide["ledger"][number] & { pro_num: number }>("SELECT pro_num, year, sales, cost, memo FROM app_ledger WHERE pro_num IN (?) ORDER BY pro_num, year", [nums], db)) out.get(Number(g.pro_num))!.ledger.push(g);
  for (const [n, items] of await extraOf(nums, db)) out.get(n)!.extra = { items };
  for (const [n, event] of await projectExtras(nums, db)) out.get(n)!.event = event;
  return out;
}
/** 삭제 지문에 쓰는 프로젝트 칸: 저장 칸 전부 + 승인 네 칸(승인 지문 PROJECT_BODY 에는 승인 칸이 없다) */
export const PROJECT_DELETE_VER = [...PROJECT_SAVE_COLS, "confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"];
/** 함께 지워지는 이월·대조표·발행처·메모·행사 시간·참여 직원에서 삭제 지문에 넣는 칸: 적은 값 전부(tests/stale-delete.test.ts 가 표의 칸과 견준다) */
export const CARRY_DELETE_VER = ["to_year", "kept_year"];
export const LEDGER_DELETE_VER = ["year", "sales", "cost", "memo"];
export const EXTRA_DELETE_VER = ["items"];
export const EVENT_DELETE_VER = ["start_time", "end_time", "members"];

/** 지우기 전 모습: 확인창에 알리고, 변경 기록만으로 되살릴 수 있게 딸린 값까지 */
export type DeletedProject = { project: Project; side: ProjectSide; /** 보이던 차례대로 */ lines: Line[] };

/**
 * 지우면 함께 없어지는 것 전부와 그 지문(ver). 확인창(projectDeleteMessage)·삭제 단추의 지문·지울 때의 확인·변경 기록이 모두 이 읽기 하나를 쓴다.
 * 예전엔 확인창은 목록을 읽은 값으로, 지문은 나중에 따로 읽은 값으로 만들어, 그 사이 늘어난 항목이 안내 없이 지워졌다.
 * 지문은 승인용(projectSeen)을 빌려 쓰지 않는다: 승인 상태·항목 순서·카드 연결은 승인에는 상관없지만 지우면 함께 없어진다.
 */
export async function projectDeleteSeen(projects: (Project & { expect_total?: unknown; execute_total?: unknown; carry_year?: number | null; ledger_n?: number })[], db: Db = pool()): Promise<Map<number, DeletedProject & { ver: string }>> {
  const nums = projects.map((p) => Number(p.pro_num));
  if (!nums.length) return new Map();
  const sides = await sidesOf(nums, db);
  const lines = await linesOf(nums, db);
  return new Map(projects.map((project) => {
    const num = Number(project.pro_num);
    const side = sides.get(num)!, own = lines.filter((l) => Number(l.pro_num) === num);
    // 목록에 보인 견적·실행 합계, 이월 표시, 대조표 줄 수와 다르면 그사이 바뀐 것이다: 빈 지문을 내주어 새로 본 뒤 지우게 한다(projectSeen 과 같다)
    const same = (shown: unknown, k: "quo_expect" | "quo_execute") => shown === undefined || Number(shown) === own.reduce((n, l) => n + Number(l[k] ?? 0), 0);
    const ver = same(project.expect_total, "quo_expect") && same(project.execute_total, "quo_execute")
      && (project.ledger_n === undefined || (Number(project.ledger_n) === side.ledger.length && (project.carry_year ?? null) === (side.carry?.to_year ?? null)))
      ? verJoin([verOf(project, PROJECT_DELETE_VER), verOf(side.carry, CARRY_DELETE_VER), verOf(side.extra, EXTRA_DELETE_VER), verOf(side.event, EVENT_DELETE_VER), ...side.ledger.map((g) => verOf(g, LEDGER_DELETE_VER)), ...own.map((l) => verOf(l, LINE_DELETE_VER))])
      : "";
    return [num, { ver, project, side, lines: own }];
  }));
}

/** 삭제 확인창의 글: 프로젝트와 함께 지워지는 것을 빠짐없이 알린다 */
export function projectDeleteMessage({ project, side, lines }: DeletedProject): string {
  const inv = readInvoices(project);
  const name = project.project_name ?? "";
  const gone = [
    lines.length ? `견적 항목 ${lines.length}건` : "",
    // 합계가 0이거나 발행일만 적힌 계산서도 지워진다: 합계가 아니라 적힌 것이 있는지로 본다
    inv.items.length ? `계산서 발행 내역 ${inv.items.length}건 (합계 ${won(invoiceTotalOf(project))})` : inv.broken ? "계산서 발행 내역 (읽을 수 없는 값)" : "",
    side.event.start_time ? "행사 시간" : "",
    side.event.members.length ? `참여 직원 ${side.event.members.length}명` : "",
    side.ledger.length ? `회계 원장 대조표에 입력한 값 ${side.ledger.length}건` : "",
    side.carry?.to_year ? `이월 표시 (${side.carry.to_year}년)` : "",
    side.carry?.kept_year ? `「이월 안 함」 표시 (${side.carry.kept_year}년)` : "",
  ].filter(Boolean);
  return `「${name}」${josa(name, "을를")} 삭제하시겠습니까?` + (gone.length ? `\n\n함께 삭제됩니다:\n· ${gone.join("\n· ")}\n\n삭제한 뒤에는 되돌릴 수 없습니다.` : "");
}

/**
 * 삭제. 번호가 있던 프로젝트면 발번 기록에 남겨 그 번호가 다시 나오지 않게 한다.
 * 지급요청·법인카드가 하나도 없는 프로젝트의 견적 줄은 함께 지운다 (잘못 만든 복사본을 줄 하나씩 지우지 않게).
 */
export const deleteProject = async (
  proNum: number,
  /** guard: 잠근 뒤 다시 보는 규칙(까닭을 돌려주면 멈춘다). seen: 화면을 열 때의 지문(projectDeleteSeen) */
  check?: { guard: (p: Project, n: ProjectChildren) => string | null; seen: string },
  /** 같은 트랜잭션에서 할 일(변경 기록): 잠근 뒤 읽은 지우기 전 모습, 연결이 풀린 캘린더 일정 */
  gone?: (c: Db, before: DeletedProject, events: CalRow[]) => Promise<unknown>,
) => {
  return tx(async (c) => {
    await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
    const nums = await lockProjectLines(proNum, c);
    const cur = await getProject(proNum, c);
    const now = cur && (await projectDeleteSeen([cur], c)).get(proNum)!;
    if (check) {
      // 화면에서 확인한 뒤 지우기 전 사이에 승인요청·페이먼트·법카·대조표 값이 생겼으면 멈춘다(잠가서 다시 세고 같은 규칙으로 본다)
      if (!now) throw new FormError("이미 삭제된 프로젝트입니다.");
      const why = check.guard(now.project, await childCounts(proNum, c));
      if (why) throw new FormError(`그사이 바뀌어 삭제하지 않았습니다. ${why}`);
      if (!sameVer(check.seen, now.ver)) throw new FormError(STALE_DELETE);
    }
    // 잠그고 확인한 항목만 번호로 지운다: 프로젝트 번호로 지우면, 확인한 뒤 가져오기가 넣은 항목까지 기록 없이 지워진다
    if (nums.length) await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ? AND num IN (?)", [proNum, nums], c);
    await exec("DELETE FROM app_line_order WHERE pro_num = ?", [proNum], c);
    if (nums.length) await exec("DELETE FROM app_line_auto WHERE num IN (?)", [nums], c);
    // 자동 번호 꼴(YY+3자리, 999를 넘긴 해의 그 뒤 번호)만 발번 기록에 남긴다. 손으로 적은 6자리 번호를 남기면
    // 다음 자동 번호가 그 번호 뒤로 뛴다
    const { code } = splitCode(cur?.project_name);
    if (await autoNumbered(code, c)) await markIssued(code, c);
    // 이월 표시와 대조표에 적은 값, 계산서의 발행처·메모, 행사 시간·참여 직원도 함께 지운다(번호는 다시 쓰이지 않는다)
    await exec("DELETE FROM app_project_carry WHERE pro_num = ?", [proNum], c);
    await exec("DELETE FROM app_ledger WHERE pro_num = ?", [proNum], c);
    await exec("DELETE FROM app_invoice_extra WHERE pro_num = ?", [proNum], c);
    await exec("DELETE FROM app_project_time WHERE pro_num = ?", [proNum], c);
    await exec("DELETE FROM app_project_member WHERE pro_num = ?", [proNum], c);
    // 캘린더에 추가한 일정은 남기고 관련 행사 연결만 푼다
    const events = await unlinkProject(proNum, c);
    // 예전 인트라넷·구버전 자료의 프로젝트는 지웠다고 여기서 적는다(적는 곳은 여기 한 곳). 15분 가져오기가 다시 넣지 않게 한다. 전환 때는 되살아난다(cutover.CUTOVER_WIPE)
    if (cur && (await originOf("fone_project", proNum, c)) !== "native")
      await exec("INSERT IGNORE INTO app_project_gone (pro_num, project_name, noted_at) VALUES (?, LEFT(?, 500), ?)", [proNum, cur.project_name ?? "", nowKst()], c);
    // 확인한 뒤 들어온 것이 남아 있으면 모두 되돌린다. 가져오기는 프로젝트를 잠그지 않고 넣으므로, 그대로 지우면 주인 없는 항목·페이먼트가 남는다
    if (check && Object.values(await childCounts(proNum, c)).some((n) => n > 0)) throw new FormError(STALE_DELETE);
    const r = await exec("DELETE FROM fone_project WHERE pro_num = ?", [proNum], c);
    if (gone && now) await gone(c, now, events);
    return r;
  }, undefined, { readCommitted: true });
};

/**
 * 프로젝트에 딸린 것(승인·견적 항목·페이먼트)을 바꾸는 트랜잭션은 이것으로 시작한다: 프로젝트를 먼저 잠그고, 지금도 볼 수 있는 프로젝트인지 잠근 값으로 다시 본다.
 * 화면·동작이 처음 확인한 뒤 담당 팀이 바뀌거나 공통이 풀리면, 승인 칸이나 잠근 줄·페이먼트만 봐서는 권한이 없어진 것을 모른다.
 */
export async function lockSeenProject(proNum: number, me: Member, c: Db): Promise<Project> {
  const p = await lockProject(proNum, c);
  if (!canSeeProject(me, p)) throw new StaleForm(NOT_SEEN);
  return p;
}
/** 볼 수 있는지는 부른 쪽이 정한다: 이미 올린 페이먼트는 등록자까지 봐야 해서 페이먼트를 잠근 뒤에 본다(payments.canHandlePayment) */
export async function lockProject(proNum: number, c: Db): Promise<Project> {
  const p = await one<Project>("SELECT * FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
  if (!p) throw new StaleForm("그사이 삭제된 프로젝트입니다.");
  return p;
}
export const NOT_SEEN = "그사이 프로젝트의 담당 팀이나 공통 여부가 바뀌어 권한이 없습니다. 목록을 새로 불러와 확인해 주세요.";

const FLAG = { manager: "confirm_manager", leader: "confirm_kuckjang", admin: "confirm_admin", ceo: "confirm_ceo" } as const;
const WAITS = projectWaitsSql();

/** 마지막 승인요청 기록. id 가 승인요청 차례(목록의 round 와 같은 조건 isRequestSql) */
const lastRequest = (proNum: number, c: Db) =>
  one<{ id: number; action: string }>(`SELECT RQ.id, RQ.action FROM app_approval_log RQ WHERE RQ.target = 'project' AND RQ.target_num = ? AND ${isRequestSql("project", "RQ.")} ORDER BY RQ.id DESC LIMIT 1`, [proNum], c);

/**
 * 프로젝트 승인 한 단계. 프로젝트 행을 잠근 뒤 지금 담당 팀의 팀장·등록자로 승인 단추와 같은 규칙(rules.projectActions)을 다시 본다(rejectProject 와 같다).
 * 그사이 차례가 바뀌었거나 이미 처리됐으면 false (두 번 눌러도 기록이 두 번 남지 않는다).
 * 승인요청한 사람이 지금 그 팀 팀장이면 팀장 승인까지 한 번에 끝낸다.
 * seen: 승인 단추가 보낸 지문(projectSeen). 팀장·관리팀·대표 승인은(견적 줄을 고칠 때도 이 행을 잠근다) 지금 내용이 결재자가 본 것과 같을 때만 받는다.
 * 승인요청은 담당자 자신의 내용이라 보지 않지만, 팀장 승인까지 함께 하는 때는 팀장 승인이므로 본다.
 * 그 지문은 견적 줄도 번호순으로 잠그고 만든다: 업체·카드·분류 이름 바꾸기(masters.renameCopies)는 프로젝트 행을 잠그지 않아,
 * 평범하게 읽으면 아직 커밋되지 않은 이름 바꾸기를 못 보고 승인한 뒤 줄이 바뀌었다.
 * poReason: PO 번호가 없는 프로젝트의 승인요청에 꼭 적는 사유(사용자 결정 2026-12-31). 잠근 뒤의 번호로 보고, 번호가 있으면 적지 않는다.
 * round: 화면이 본 승인요청 차례(lib/round.ts). 승인요청 단추는 앞 차례를 볼 일이 없어 견주지 않는다.
 */
export async function setProjectFlag(proNum: number, step: keyof typeof FLAG, actor: Member, seen = "", round?: string, onLock?: (p: Project) => void, poReason = ""): Promise<boolean> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    const cur = await lockSeenProject(proNum, actor, c);
    onLock?.(cur);
    const leader = await leaderIdForSubteam(cur.subteam, c);
    const gone = await writerGone(proNum, c);
    if (step === "manager") {
      // 행사가 아직 안 끝났거나 행사일이 없어 승인요청을 못 하는 경우는 그 까닭을 그대로 알린다
      const wait = projectRequestWaitFor(actor, cur, leader, gone);
      if (wait) throw new FormError(wait);
    }
    if (!projectActions(actor, cur, leader, gone).includes(step)) return false;
    if (step !== "manager") {
      const req = await lastRequest(proNum, c);
      checkRound(round, req?.id ?? 0);
      // 완료 승인요청 뒤 행사일을 미래로(또는 빈 값으로) 고쳤으면 아직 끝나지 않은 행사다. 요청 때 행사일을 본 건(새 인트라넷에서 요청)만 본다:
      // 예전 인트라넷에서 올라온 건은 행사 전에도 요청할 수 있었고 행사일을 읽을 수 없는 것도 있어, 막으면 결재가 멈춘다
      if (req?.action === "manager" && projectRequestWait(cur))
        throw new FormError("승인요청 뒤에 행사일이 바뀌어 아직 끝나지 않은 행사이거나 행사일이 비어 있습니다. 행사가 끝난 다음 날부터 승인할 수 있습니다. 행사일이 잘못되었으면 프로젝트 수정 화면에서 바꿔 주세요.");
    }
    // 빈 견적을 올리면 결재자가 볼 것이 없어 반려하고 처음부터 다시 한다. 실행가를 안 적은 항목과 페이먼트를 안 올린 항목은 막지 않고 건수만 보인다(requestSums)
    if (step === "manager" && !(await one("SELECT 1 FROM QUOTATION_LINE WHERE pro_num = ? LIMIT 1", [proNum], c))) throw new FormError(NO_LINES);
    // 팀장이 없는 팀은 승인요청부터 막는다 (페이먼트와 같게)
    if (step === "manager" && !leader) throw new FormError(noLeaderText(cur.subteam, "request"));
    if (step === "manager" && !poList(cur.po_number).length && !poReason.trim()) throw new FormError(`PO 번호가 없는 프로젝트입니다. ${PO_REASON}를 입력해 주세요.`);
    const alsoLeader = step === "manager" && sameId(leader, actor.neo_id);
    if ((step !== "manager" || alsoLeader) && !sameVer(seen, (await projectSeen([cur], c, true)).get(proNum) ?? ""))
      throw new FormError("이 화면을 연 뒤에 프로젝트 내용이나 견적이 바뀌었습니다. 화면을 새로 불러왔으니 바뀐 내용을 확인하고 다시 승인해 주세요.");
    await exec(`UPDATE fone_project SET ${FLAG[step]} = 'Y' WHERE pro_num = ?`, [proNum], c);
    await logApproval("project", proNum, proNum, step, actor, step === "manager" && !poList(cur.po_number).length ? poReason.trim() : "", c);
    // 대표 완료 승인이 이 프로젝트의 리저브 사용을 확정한다(전환 뒤)
    if (step === "ceo") await settleUses(proNum, "확정", actor, c);
    if (alsoLeader) {
      await exec("UPDATE fone_project SET confirm_kuckjang = 'Y' WHERE pro_num = ?", [proNum], c);
      await logApproval("project", proNum, proNum, "leader", actor, "담당자가 팀장이라 함께 승인", c);
    }
    return true;
  });
}

export const NO_LINES = "견적 항목이 없어 승인요청할 수 없습니다. 견적서에서 항목을 입력해 주세요.";
/** 승인요청 창에 보일 숫자. lines: 견적 항목 수(0이면 승인요청할 수 없다), noExec: 실행가를 안 적은 항목, noPay: 실행가는 있는데 페이먼트를 안 올린 항목. 수익률은 rules.profitRate(expect, execute) 로 낸다 */
export type RequestSums = { lines: number; expect: number; execute: number; noExec: number; noPay: number };
export async function requestSums(nums: number[], db: Db = pool()): Promise<Map<number, RequestSums>> {
  const out = new Map<number, RequestSums>(nums.map((n) => [Number(n), { lines: 0, expect: 0, execute: 0, noExec: 0, noPay: 0 }]));
  if (!nums.length) return out;
  const open = `${lineOpenSql("l.")} AND NOT ${lineBoundSql("l.")}`;
  for (const r of await rows<Record<"pro_num" | "n" | "expect" | "execute" | "noExec" | "noPay", number>>(
    `SELECT l.pro_num, COUNT(*) n, ${lineSumSql("quo_expect", "l.")} expect, ${lineSumSql("quo_execute", "l.")} execute,
       SUM(${open} AND COALESCE(l.quo_execute, 0) = 0) noExec, SUM(${open} AND COALESCE(l.quo_execute, 0) <> 0) noPay
     FROM QUOTATION_LINE l WHERE l.pro_num IN (${nums.map(() => "?").join(",")}) GROUP BY l.pro_num`, nums, db))
    out.set(Number(r.pro_num), { lines: Number(r.n), expect: Number(r.expect), execute: Number(r.execute), noExec: Number(r.noExec), noPay: Number(r.noPay) });
  return out;
}

/**
 * 견적 줄을 고치기 전에 프로젝트 행을 잠그고 권한과 승인 상태를 다시 본다. 화면에서 본 뒤 그사이 담당 팀이 바뀌어 볼 수 없게 됐거나
 * 관리팀·대표 승인이 났으면 고치지 않는다. 권한을 여기서 보므로 견적 항목을 바꾸는 저장은 어느 것도 이 확인을 빠뜨릴 수 없다(me 가 없으면 부를 수 없다).
 * 같은 트랜잭션 안에서 부른다. 관리팀 승인(setProjectFlag)은 이 잠금이 풀린 뒤에 돌아, 고친 내용을 보지 못한 채 승인되지 않는다.
 * allowLocked: 잠긴 프로젝트에 관리팀이 조정 줄을 더할 때(rules.canAddLine 으로 이미 가린 경우). 행은 잠그되 승인 상태로 막지 않는다.
 * 돌려주는 값: 잠근 뒤의 지금 승인이 끝나 있는가(그사이 대표가 승인을 취소했을 수 있어, 기록의 메모는 이것으로 적는다)
 */
export async function lockOpenProject(proNum: number, me: Member, db: Db, allowLocked = false): Promise<boolean> {
  const p = await lockSeenProject(proNum, me, db);
  const locked = projectLocked(p);
  if (!allowLocked && locked)
    throw new StaleForm(`${nowLocked(p)} 견적을 바꿀 수 없습니다. 화면을 새로 불러와 확인해 주세요.`);
  return locked;
}

/**
 * 고치면 승인이 풀린다: 팀장 승인 뒤, 관리팀 승인 전에 프로젝트 내용이나 견적 줄을 고치면
 * 팀장 승인을 풀어 팀장이 고친 내용으로 다시 보게 한다. 승인요청은 그대로라 팀장 결재 대기로 돌아간다.
 * 관리팀·대표 승인이 난 뒤에는 줄이 잠겨 있고, 경영관리가 고치는 계산서 등은 이 단계를 되돌리지 않는다.
 * 같은 트랜잭션 안에서 부른다. 승인을 풀었으면 true.
 */
export async function reopenLeaderReview(proNum: number, actor: Member, what: string, db: Db): Promise<boolean> {
  const r = await exec(
    `UPDATE fone_project SET confirm_kuckjang = 'N'
      WHERE pro_num = ? AND ${WAITS.admin} AND ${notYesSql("confirm_ceo")}`,
    [proNum],
    db,
  );
  if (!r.affectedRows) return false;
  await logApproval("project", proNum, proNum, "reopen", actor, what, db);
  return true;
}

/** 승인 칸을 모두 비워 승인요청 전으로 돌린다 */
const clearFlags = (proNum: number, c: Db) =>
  exec("UPDATE fone_project SET confirm_manager='N', confirm_kuckjang='N', confirm_admin='N', confirm_ceo='N' WHERE pro_num = ?", [proNum], c);

/**
 * 프로젝트 승인요청 취소: 다른 사람이 아무도 승인하지 않은 요청을 올린 사람이 거둔다(canDo.canCancelProjectRequest). 사유도 메일도 없다.
 * 승인·반려와 같은 차례로 잠근 뒤 권한과 승인 칸을 다시 본다: 함께 눌린 팀장 승인이 먼저 끝났으면 아무것도 바꾸지 않고 false.
 */
export async function cancelProjectRequest(proNum: number, actor: Member, round?: string, onLock?: (p: Project) => void): Promise<boolean> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    const p = await lockSeenProject(proNum, actor, c);
    onLock?.(p);
    const last = await one<{ last_action: string; last_actor_id: string }>("SELECT action last_action, actor_id last_actor_id FROM app_approval_log WHERE target = 'project' AND target_num = ? ORDER BY id DESC LIMIT 1", [proNum], c);
    if (!canCancelProjectRequest(actor, { ...p, ...last }, await leaderIdForSubteam(p.subteam, c), await writerGone(proNum, c))) return false;
    checkRound(round, (await lastRequest(proNum, c))?.id ?? 0);
    await clearFlags(proNum, c);
    await logApproval("project", proNum, proNum, "requestCancel", actor, "", c);
    return true;
  });
}
/**
 * 승인요청한 프로젝트의 행사일을 아직 끝나지 않은 날로 바꿔 저장하면 요청도 거둔다: 그대로 두면 행사가 끝날 때까지 팀장·관리팀이 승인할 수 없는 건이 결재 대기에 남는다(setProjectFlag).
 * 예전 인트라넷에서 올라온 요청은 행사 전에도 할 수 있었으므로 두고, 관리팀·대표 승인이 난 건은 건드리지 않는다. p: 저장한 뒤의 모습
 */
async function dropEarlyRequest(p: Project, actor: Member, c: Db): Promise<boolean> {
  if (!yes(p.confirm_manager) || projectLocked(p) || !projectRequestWait(p) || (await lastRequest(p.pro_num, c))?.action !== "manager") return false;
  await clearFlags(p.pro_num, c);
  await logApproval("project", p.pro_num, p.pro_num, "requestCancel", actor, "행사일 변경", c);
  return true;
}
/** 저장 완료 문구 뒤에 붙이는 안내: 팀장 승인을 풀었을 때, 행사일을 바꿔 승인요청이 함께 취소됐을 때 */
export { REOPEN_NOTE, REQUEST_OFF_NOTE } from "../rules";

/** 반려·승인 취소 때 적는 사유의 이름: 고르는 칸(ProjectApprove)과 비었을 때의 안내(projectApprove)가 함께 쓴다 */
export const projectReasonName = (a: ProjectRejectAction) => (a === "ceoCancel" ? "취소 사유" : "반려 사유");
/** 반려·승인 취소 뒤의 안내: 누가 다시 승인요청하는지까지(등록자가 할 수 없게 됐으면 rules.projectActions 처럼 담당 팀 팀장·관리팀) */
export const projectRejectedText = (a: ProjectRejectAction, writerGone: boolean) =>
  (a === "ceoCancel" ? "승인을 취소했습니다. " : "반려했습니다. ") +
  (writerGone ? "등록자가 승인요청할 수 없는 프로젝트라 담당 팀 팀장이나 관리팀이 수정해 다시 승인요청합니다."
    : a === "ceoCancel" ? "담당자 승인요청부터 다시 진행합니다." : "담당자가 수정해 다시 승인요청합니다.");

/**
 * 프로젝트 반려·대표 승인 취소: 승인 칸을 모두 풀어 담당자 승인요청부터 다시 하게 한다. 사유는 결재 기록에 남아 목록·수정 화면·결재 대기에 보인다.
 * 그사이 차례가 바뀌었으면 아무것도 바꾸지 않고 false. 승인과 달리 본 내용이 그대로인지는 보지 않고(페이먼트 반려와 같다),
 * 화면이 본 그 승인요청인지(round, lib/round.ts)만 본다.
 */
export async function rejectProject(proNum: number, action: ProjectRejectAction, actor: Member, reason: string, round?: string, onLock?: (p: Project) => void): Promise<boolean> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    // 담당 팀이 그사이 바뀌었으면 팀장도 바뀐다: 잠근 값으로 팀장을 다시 찾아 같은 규칙으로 본다
    const p = await lockSeenProject(proNum, actor, c);
    onLock?.(p);
    if (!projectActions(actor, p, await leaderIdForSubteam(p.subteam, c)).includes(action)) return false;
    checkRound(round, (await lastRequest(proNum, c))?.id ?? 0);
    await clearFlags(proNum, c);
    await logApproval("project", proNum, proNum, action, actor, reason, c);
    // 완료 승인이 풀리면 리저브 사용은 다시 예정이다(전환 뒤)
    await settleUses(proNum, "예정", actor, c);
    return true;
  });
}

/**
 * 목록 연도 칸 (프로젝트·페이먼트·회계 원장 대조표·이월 후보가 함께 쓴다). 규칙은 settingsRules.yearList.
 * 자료가 있는 해 = 프로젝트가 목록에 나오는 해(이월된 해, 행사 시작일의 해, 번호 앞 두 자리 순).
 * picked: 지금 보고 있는 해. 칸에 없어도 넣어 준다.
 */
export async function projectYears(thisYear: number, picked?: string | number | null): Promise<string[]> {
  const s = await getSettings();
  const data = await rows<{ y: number | null }>(`SELECT DISTINCT ${yearSql("p.")} y FROM fone_project p`);
  return yearList(s, thisYear, data.map((r) => Number(r.y)).filter(Boolean), readYear(String(picked ?? ""))?.year);
}

/** 페이먼트의 대표 단계가 끝나는 동작: 대표가 승인함, 대표가 직접 올린 건이라 관리팀 승인으로 끝남 */
const FINAL_PAY: string[] = ["ceoApprove", AUTO_PASS_ACTION.ceo];

export async function logApproval(
  target: "project" | "payment",
  targetNum: number,
  proNum: number | null,
  action: string,
  actor: Member,
  reason: string,
  db: Db = pool(),
): Promise<AutoAdjust | undefined> {
  await exec(
    `INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [target, targetNum, proNum, action, actor.neo_id, actor.neo_name, reason || null, nowKst()],
    db,
  );
  let auto: AutoAdjust | undefined; // 넣은 조정은 승인한 사람에게 알린다
  // 잠긴 프로젝트의 실행가를 지급하는 금액에 맞추는 일은 페이먼트가 최종 승인되는 길이 모두 지나는 여기서, 그 저장과 같은 트랜잭션으로 한다
  if (target === "payment" && proNum && FINAL_PAY.includes(action)) auto = await settleExecGap(targetNum, proNum, actor, db);
  // 변경 기록 화면에도 남긴다. 삭제는 지운 내용과 함께 저장 동작 쪽에서 남긴다.
  // 삭제는 삭제 기록이 따로 있고, 대표 본인 건 표시는 바로 앞 승인요청 기록과 같은 일이라 변경 기록에 두 번 적지 않는다
  if (action === "delete" || action === CEO_OWN_REQUEST) return;
  const step = APPROVAL_STEP[action] ?? { action, label: action };
  const name = proNum ? (await one<{ project_name: string | null }>("SELECT project_name FROM fone_project WHERE pro_num = ?", [proNum], db))?.project_name ?? "" : "";
  await audit(
    actor,
    {
      kind: target,
      action: step.action,
      num: targetNum,
      pro: proNum,
      title: target === "payment" ? `P.NO ${targetNum} · ${name}` : name,
      note: step.label + (reason ? ` · ${action === "manager" ? PO_REASON : "사유"}: ${reason}` : ""),
    },
    db,
  );
  return auto;
}

/** 결재 동작 → 변경 기록의 구분과 설명 */
const APPROVAL_STEP: Record<string, { action: string; label: string }> = {
  manager: { action: "승인요청", label: "프로젝트 승인요청" },
  leader: { action: "승인", label: "팀장 승인" },
  admin: { action: "승인", label: "관리팀 승인" },
  ceo: { action: "승인", label: "대표 승인" },
  leaderReject: { action: "반려", label: PROJECT_REJECT_LABEL.leaderReject },
  adminReject: { action: "반려", label: PROJECT_REJECT_LABEL.adminReject },
  ceoReject: { action: "반려", label: PROJECT_REJECT_LABEL.ceoReject },
  ceoCancel: { action: "승인취소", label: "대표가 승인을 모두 취소" },
  reopen: { action: "승인취소", label: "팀장 승인 뒤 내용이 바뀌어 팀장 승인을 해제함" },
  request: { action: "승인요청", label: "지급 승인요청" },
  [CEO_OWN_REQUEST]: { action: "승인요청", label: CEO_OWN_LABEL },
  [OLD_INTRANET_ACTION]: { action: "가져오기", label: OLD_INTRANET_LABEL },
  ...Object.fromEntries(Object.entries(AUTO_PASS_LABEL).map(([a, label]) => [a, { action: "승인", label }])),
  // 페이먼트 결재 동작: 이름은 rules.ts 이름표, 반려 여부는 isRejectAction 한 곳에서
  ...Object.fromEntries(
    (Object.keys(PAYMENT_ACTION_LABEL) as PaymentAction[])
      .filter((a) => a !== "delete")
      .map((a) => [a, { action: isRejectAction(a) ? "반려" : a === "requestCancel" ? "요청 취소" : "승인", label: PAYMENT_ACTION_LABEL[a] }]),
  ),
};

/** 결재 기록에 보일 동작 이름. 이름표에 없는 동작도 안쪽 이름(영문)은 내보내지 않는다 */
export const approvalStepLabel = (action: string) => (Object.hasOwn(APPROVAL_STEP, action) ? APPROVAL_STEP[action].label : "결재 상태 바뀜");

/** 변경 기록에서 결재로 남는 작업 이름(승인요청·요청 취소·승인·반려·승인취소). 내용을 저장한 기록과 가를 때 쓴다(repo/lastEdit) */
export const APPROVAL_ACTIONS = [...new Set(Object.entries(APPROVAL_STEP).filter(([k]) => k !== OLD_INTRANET_ACTION).map(([, x]) => x.action))];

export const approvalLog = (target: "project" | "payment", num: number, db: Db = pool()) =>
  rows<{ action: string; actor_id: string; actor_name: string; reason: string | null; created_at: string }>(
    "SELECT action, actor_id, actor_name, reason, created_at FROM app_approval_log WHERE target = ? AND target_num = ? ORDER BY id ASC",
    [target, num],
    db,
  );

/** 누른 반려가 이미 되어 있을 때, 마지막 결재가 내가 같은 사유로 한 바로 그 반려인가(두 번 전송). 아니면 내가 고른 사유는 저장되지 않은 것이라 완료로 알리지 않는다 */
export async function rejectedByMe(target: "project" | "payment", num: number, me: Member, reason: string): Promise<boolean> {
  const last = (await approvalLog(target, num)).at(-1);
  return !!last && sameId(last.actor_id, me.neo_id) && (last.reason ?? "") === reason;
}
/** 먼저 한 반려가 남의 것일 수도, 내가 다른 사유로 한 것일 수도 있다: 누가 했는지 짚지 않고 두 경우 모두 맞는 말만 한다 */
export const OTHER_REJECTED = "이미 반려된 건입니다. 방금 선택한 반려 사유는 저장하지 않았습니다. 먼저 저장된 반려 사유는 그대로 있습니다.";

/** 법인카드 등록 때 고를 수 있는 행사: 내가 볼 수 있고 승인으로 잠기지 않은 프로젝트 (rules.projectLocked 와 같은 조건) */
export async function openProjectsFor(m: Member) {
  const w = where({}, m, "p");
  return rows<Pick<Project, "pro_num" | "project_name" | "project_date" | "project_edate">>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate FROM fone_project p
     WHERE ${w.sql} AND ${notYesSql("p.confirm_admin")} AND ${notYesSql("p.confirm_ceo")} ORDER BY p.pro_num DESC LIMIT 500`,
    w.params,
  );
}

export type FilterOptions = { writers: { neo_id: string; neo_name: string }[]; teams: string[]; subteams: string[] };

/** 고르는 목록을 만든다: 값이 빈 것은 빼고 가나다순. 등록자는 직원 이름으로(personNames: 삭제된 직원도 그때 이름, 같은 이름이면 팀을 붙임) */
export async function toFilterOptions(list: { writer: string | null; team: string | null; subteam: string | null }[]): Promise<FilterOptions> {
  const people = await personNames(list.map((r) => r.writer));
  const names = new Map<string, string>();
  for (const r of list) {
    const p = people.get(nameKey(r.writer));
    if (p && !names.has(p.neo_id)) names.set(p.neo_id, p.label);
  }
  const uniq = (xs: (string | null)[]) => [...new Set(xs.map((x) => (x ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
  return {
    writers: [...names].map(([neo_id, neo_name]) => ({ neo_id, neo_name })).sort((a, b) => a.neo_name.localeCompare(b.neo_name, "ko")),
    teams: uniq(list.map((r) => r.team)),
    subteams: uniq(list.map((r) => r.subteam)),
  };
}

/** 「행사명·장소·업체명」 검색 칸의 추천: 이 사람이 볼 수 있는 프로젝트의 견적 항목에 실제로 있는 업체명만 */
export async function projectCompanies(m: Member, q: string): Promise<string[]> {
  if (!q.trim()) return [];
  const w = where({ gyear: "all" }, m, "p");
  return (await rows<{ name: string }>(
    `SELECT DISTINCT ${teamNameSql(lineCompanySql("fl."))} name FROM QUOTATION_LINE fl JOIN fone_project p ON p.pro_num = fl.pro_num
     WHERE (${w.sql}) AND ${looseSql(lineCompanySql("fl."))} ORDER BY CHAR_LENGTH(name), name LIMIT ?`, [...w.params, looseOf(q), NAMES_SHOWN])).map((r) => r.name);
}

/** 지난 담당자·장소를 이만큼까지만 추천한다 */
const PAST_MAX = 12;
/**
 * 프로젝트 양식에서 고른 클라이언트의 지난 담당자와 장소(최근 행사부터, 내가 볼 수 있는 프로젝트에서만).
 * 추천만 한다: 담당자가 바뀌었을 수 있어 칸을 저절로 채우지 않는다. 띄어쓰기·대소문자만 다른 것은 최근에 적은 모양 하나로 보인다.
 */
export async function clientPast(m: Member, client: string): Promise<{ staff: string[]; places: string[] }> {
  if (!client.trim()) return { staff: [], places: [] };
  const w = where({ gyear: "all", client_id: client }, m, "p");
  const past = async (col: "client_name" | "project_place") => (await rows<{ v: string }>(
    `SELECT v FROM (SELECT ${teamNameSql(`p.${col}`)} v, p.project_edate at, p.pro_num num, ROW_NUMBER() OVER (PARTITION BY LOWER(${tightSql(`p.${col}`)}) ORDER BY p.project_edate DESC, p.pro_num DESC) rn
       FROM fone_project p WHERE ${w.sql} AND ${tightSql(`COALESCE(p.${col}, '')`)} <> '') t
     WHERE rn = 1 ORDER BY at DESC, num DESC LIMIT ?`, [...w.params, PAST_MAX])).map((r) => r.v);
  const [staff, places] = await Promise.all([past("client_name"), past("project_place")]);
  return { staff, places };
}

/**
 * 프로젝트 검색 칸(국·팀·등록자)에 넣을 목록: 이 사람이 볼 수 있는 프로젝트에 실제로 있는 값만.
 * 전 직원·전 팀을 늘어놓으면, 다른 팀 사람을 골랐을 때 공통 프로젝트가 나와 「다른 팀 것이 보인다」는 오해가 생긴다.
 */
export async function projectFilterOptions(m: Member): Promise<FilterOptions> {
  const w = where({ gyear: "all" }, m, "p");
  return toFilterOptions(await rows(
    `SELECT DISTINCT ${teamNameSql("p.writeid")} writer, ${deptSql("p.subteam")} team, ${roleTeamSql("p.subteam")} subteam
     FROM fone_project p WHERE ${w.sql}`, w.params));
}

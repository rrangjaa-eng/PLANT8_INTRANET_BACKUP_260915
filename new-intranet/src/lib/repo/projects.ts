import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { canSeeProject, commonValue, isAdminTeam, isCeo, isMgmt, nameKey, sameId, teamName, teamOfSubteam, type Member } from "../roles";
import { RESERVE_PROJECT_REFS } from "../reserveRules";
import { adjustPickedSql, AUTO_PASS_LABEL, CEO_OWN_LABEL, CEO_OWN_REQUEST, cardLineSql, lineExpectSql, lineStatusSql, lineSumSql, isRejectAction, OLD_INTRANET_ACTION, OLD_INTRANET_LABEL, noLeaderText, projectActions, LINE_STATUS, PAYMENT_ACTION_LABEL, PROJECT_REJECT_LABEL, projectLocked, projectNotYetSql, projectRequestedSql, projectRequestWait, projectRequestWaitFor, projectWaitsSql, PROJECT_REJECT_ACTIONS, type PaymentAction, type ProjectChildren, type ProjectRejectAction } from "../rules";
import { activeSql, deptIsSql, deptSql, idIsSql, leaderIdSql, memberSeesProjectSql, roleTeamSql, sameIdSql, seeProjectWhere, subteamIsSql, teamNameSql } from "../roleSql";
import { composeName, LIST_CODE_SQL, listCode, nextCode, splitCode, yearPrefix } from "../projectCode";
import { getSettings } from "../settings";
import { audit, holdActorRole } from "../audit";
import { yearList } from "../settingsRules";
import { cmpYmd, kstTodayIso, parseYmd, dotOf, isoOf } from "../dates";
import { cardEventOf } from "../cardKinds";
import { FormError } from "../form";
import { notYesSql, yes, yesSql } from "../flags";
import { anyOf, eventEndSql, likeOf, looseIs, looseOf, looseSql, orderRange, orderSql, sqlDate, sqlText, type Sort } from "../sort";
import { invoiceRecord, invoiceTotalSql, type InvoiceItem } from "../invoices";
import { yearSql } from "./extraTables";
import { originOf } from "../origin";
import { holdActing } from "../actorRole";
import { sameVer, verJoin, verOf } from "../ver";
import { checkRound, isRequestSql, roundSql } from "../round";
import { lockFresh } from "../fresh";
import { LINE_BODY } from "./lines";
import { holdClient } from "./masters";
import { holdTeams, leaderIdForSubteam, personNames } from "./members";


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

export type ProjectFilter = {
  gyear?: string;
  team?: string;
  subteam?: string;
  client?: string;
  writer?: string;
  search?: string;
  po_number?: string;
  invoice?: string; // 발행 | 미발행
  /** K | A | Y, E(행사 끝남, 요청 전), R(반려되어 돌아옴) */
  confirm?: string;
  /** 지금 내가 승인할 차례인 건 (팀장·관리팀·대표 가운데 어느 단계든, rules.projectWaits). 결재 대기가 쓴다 */
  awaitsMe?: boolean;
  /** 팀장 승인을 기다리는데 담당 팀에 지금 팀장이 없는 건 (rules.stuckNoLeader) */
  noLeader?: boolean;
  start_date?: string;
  end_date?: string;
  /** 찾는 말 하나로: 행사명(앞의 [번호] 포함)·클라이언트 가운데 하나라도 맞는 건 (전체 찾기 /search) */
  any?: string;
};

/** 결재 기록의 마지막 줄에서 칸 하나 */
const lastLog = (a: string, col: string) => `(SELECT LG.${col} FROM app_approval_log LG WHERE LG.target = 'project' AND LG.target_num = ${a}pro_num ORDER BY LG.id DESC LIMIT 1)`;
/** rules.projectReturned 의 SQL 짝: 반려되어 담당자에게 돌아와 있는 프로젝트. a: 프로젝트 별칭(점 포함, 빈 값이면 표 이름) */
const projectReturnedSql = (a: string) =>
  `(${["confirm_manager", "confirm_admin", "confirm_ceo"].map((c) => notYesSql(`${a}${c}`)).join(" AND ")} AND ${lastLog(a || "fone_project.", "action")} IN (${PROJECT_REJECT_ACTIONS.map((x) => `'${x}'`).join(", ")}))`;
/**
 * 행사가 끝났는데(오늘 > 행사 끝나는 날) 아직 완료 승인요청을 하지 않은 프로젝트. rules.projectRequestWait 가 null 이고 승인 칸이 모두 빈 것과 같은 답.
 * (project_edate 는 이름과 달리 시작일이라 쓰지 않는다.) ? = 오늘
 */
const projectOverdueSql = (a: string) => `(NOT ${projectRequestedSql(a)} AND ${eventEndSql(`${a}project_date`)} < ?)`;

/** 옛 get_projectlist의 검색 조건 + 경영관리 아닌 사람의 조회 범위 */
function where(f: ProjectFilter, m: Member, alias = "") {
  const a = alias ? alias + "." : "";
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  // 연도 "전체"는 all (주소에 연도가 없으면 올해로 보므로 빈 값과 구분한다)
  // 이월된 프로젝트는 이월된 해의 목록·합계에 나온다
  if (f.gyear && /^\d{4}$/.test(f.gyear)) (w.push(`${yearSql(a)} = ?`), p.push(f.gyear));
  // 국·팀: 권한과 같은 식으로 견준다(국은 팀에서 계산, 옛 「경영관리」·앞 빈칸 붙은 팀도 같은 팀)
  for (const x of [f.team ? deptIsSql(`${a}subteam`, f.team) : null, f.subteam ? subteamIsSql(`${a}subteam`, f.subteam) : null])
    if (x) (w.push(x.sql), p.push(...x.params));
  // 클라이언트: 프로젝트에 적힌 이름·코드, 그리고 「클라이언트 등록」의 지금 이름으로도 찾는다.
  // 프로젝트에는 등록 당시 이름이 남아 있어(snowflake / 스노우플레이크) 이름만 보면 같은 클라이언트의 절반이 빠졌다.
  const clientIs = (v: string) => ({
    sql: `(${looseSql(`${a}client_kor`)} OR ${looseSql(`${a}client`)} OR ${a}client IN (SELECT fc.partner_id FROM fone_client fc WHERE ${looseSql("fc.partner_name")}))`,
    params: [looseOf(v), looseOf(v), looseOf(v)],
  });
  const nameIs = (v: string) => looseIs(`${a}project_name`, v);
  for (const x of [f.client ? clientIs(f.client) : null, f.any ? anyOf([nameIs(f.any), clientIs(f.any)]) : null])
    if (x) (w.push(x.sql), p.push(...x.params));
  if (f.writer) {
    const x = idIsSql(`${a}writeid`, f.writer);
    (w.push(x.sql), p.push(...x.params));
  }
  if (f.search) {
    const x = nameIs(f.search);
    (w.push(x.sql), p.push(...x.params));
  }
  // PO번호도 일부만 적어도 찾는다 ("22481695" 로 "KA-22481695" 를 찾는다)
  if (f.po_number) (w.push(`${a}po_number LIKE ?`), p.push(likeOf(f.po_number)));
  // 계산서 합계는 줄 금액의 합 (invoices.invoiceTotalSql — 화면에 보이는 숫자와 같은 규칙)
  // 환불로 합이 음수인 것도 발행한 것이다
  if (f.invoice === "발행") w.push(`${invoiceTotalSql(a)} <> 0`);
  else if (f.invoice === "미발행") w.push(`${invoiceTotalSql(a)} = 0`);
  // 승인 구분·결재 대기·「팀장 없음」은 rules.ts 의 차례 규칙(projectWaits) 하나로 본다
  if (f.confirm === "K" || f.confirm === "A" || f.confirm === "Y") w.push(projectNotYetSql(f.confirm, a));
  else if (f.confirm === "R") w.push(projectReturnedSql(a));
  else if (f.confirm === "E") (w.push(projectOverdueSql(a)), p.push(kstTodayIso()));
  const waits = projectWaitsSql(a);
  const leaderNow = leaderIdSql(`${a}subteam`);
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
export type ProjectRow = Project & { expect_total: number; execute_total: number; carry_year: number | null; /** 등록자가 승인요청할 수 없게 됨(0/1) */ writer_gone: number; /** 회계 원장 대조표에 적힌 건수 */ ledger_n: number; /** 견적 줄 수 (삭제 확인 창에 보여 준다) */ line_n: number;
  /** 페이먼트·법인카드 사용 건수, 리저브 장부 기록 수 (삭제 단추를 서버와 같은 규칙으로 보이게) */ pay_n: number; card_n: number; reserve_n: number;
  /** 결재 기록의 마지막 동작·사유·한 사람 (반려되어 돌아온 까닭을 보일 때) */ last_action: string | null; last_reason: string | null; last_actor: string | null;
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
  invoice: invoiceTotalSql("p."),
  quotation: "COALESCE(p.project_quotation, 0)",
  expect: "COALESCE(s.expect_total, 0)",
  execute: "COALESCE(s.execute_total, 0)",
  // 화면의 수익률과 같은 식 (손해는 음수, 견적 0은 빈 값이라 맨 뒤). 소수 넷째 자리에서 잘리지 않게 실수로 나눈다
  rate: "CASE WHEN COALESCE(s.expect_total, 0) > 0 THEN (s.expect_total - COALESCE(s.execute_total, 0)) / CAST(s.expect_total AS DOUBLE) END",
  // 승인 칸: 오름차순이면 미승인이 먼저
  manager: `CASE WHEN ${yesSql("p.confirm_manager")} THEN 1 ELSE 0 END`,
  leader: `CASE WHEN ${yesSql("p.confirm_kuckjang")} THEN 1 ELSE 0 END`,
  admin: `CASE WHEN ${yesSql("p.confirm_admin")} THEN 1 ELSE 0 END`,
  ceo: `CASE WHEN ${yesSql("p.confirm_ceo")} THEN 1 ELSE 0 END`,
};

const PROJECT_REQUESTED_SQL = `(SELECT MAX(LQ.created_at) FROM app_approval_log LQ WHERE LQ.target = 'project' AND LQ.target_num = p.pro_num AND ${isRequestSql("project", "LQ.")})`;
PROJECT_SORT.req = PROJECT_REQUESTED_SQL;
/** 결재 대기의 처음 차례: 오래 기다린 것부터. 요청한 때를 모르는 옛 건은 그보다 앞이다 */
export const PROJECT_QUEUE_ORDER = `${PROJECT_REQUESTED_SQL} ASC, p.pro_num ASC`;

/** 조건에 맞는 프로젝트 수만 */
export async function countProjects(f: ProjectFilter, m: Member): Promise<number> {
  const w = where(f, m, "p");
  return Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project p WHERE ${w.sql}`, w.params))?.n ?? 0);
}

export async function listProjects(f: ProjectFilter, m: Member, offset: number, limit: number, sort?: Sort, order = "p.pro_num DESC") {
  const w = where(f, m, "p");
  const list = await rows<ProjectRow>(
    `SELECT p.*, COALESCE(s.expect_total, 0) AS expect_total, COALESCE(s.execute_total, 0) AS execute_total, c.to_year AS carry_year,
       ${WRITER_GONE} AS writer_gone, (SELECT COUNT(*) FROM app_ledger g WHERE g.pro_num = p.pro_num) AS ledger_n, COALESCE(s.line_n, 0) AS line_n,
       COALESCE(pq.n, 0) AS pay_n, COALESCE(cu.n, 0) AS card_n, ${reserveRefSql("p")} AS reserve_n,
       ${lastLog("p.", "action")} AS last_action, ${lastLog("p.", "reason")} AS last_reason, ${lastLog("p.", "actor_name")} AS last_actor, ${PROJECT_REQUESTED_SQL} AS requested_at, ${roundSql("project", "p.pro_num")} AS round
     FROM fone_project p
     LEFT JOIN (SELECT pro_num, ${lineSumSql("quo_expect")} expect_total, ${lineSumSql("quo_execute")} execute_total, COUNT(*) line_n
                FROM QUOTATION_LINE GROUP BY pro_num) s ON s.pro_num = p.pro_num
     LEFT JOIN (SELECT pro_num, COUNT(*) n FROM QUOTATION_PAYMENT GROUP BY pro_num) pq ON pq.pro_num = p.pro_num
     LEFT JOIN (SELECT event_num, COUNT(*) n FROM CARD_USED GROUP BY event_num) cu ON cu.event_num = p.pro_num
     LEFT JOIN app_project_carry c ON c.pro_num = p.pro_num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, PROJECT_SORT, order)} LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  const total = (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project p WHERE ${w.sql}`, w.params))?.n ?? 0;
  return { list, total };
}

export type Totals = { invoice: number; quotation: number; expect: number; execute: number };

/** 목록 아래 합계 두 줄: 검색 조건 전체 / 관리팀 승인 끝난 것만 */
export async function projectTotals(f: ProjectFilter, m: Member, adminOnly: boolean): Promise<Totals> {
  const w = where(f, m, "p");
  const extra = adminOnly ? ` AND ${yesSql("p.confirm_admin")}` : "";
  const a = await one<{ invoice: number; quotation: number }>(
    `SELECT COALESCE(SUM(${invoiceTotalSql("p.")}),0) invoice, COALESCE(SUM(p.project_quotation),0) quotation
     FROM fone_project p WHERE ${w.sql}${extra}`,
    w.params,
  );
  const b = await one<{ expect: number; execute: number }>(
    `SELECT ${lineSumSql("quo_expect", "l.")} expect, ${lineSumSql("quo_execute", "l.")} execute
     FROM fone_project p JOIN QUOTATION_LINE l ON l.pro_num = p.pro_num WHERE ${w.sql}${extra}`,
    w.params,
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

/** 프로젝트 내용 지문에 쓰는 칸 (두 사람이 같은 프로젝트를 고칠 때 덮어쓰기 막기): 저장 칸 전부 + 잠금을 정하는 승인 칸. 잠근 뒤 비교는 fresh.lockFresh */
export const PROJECT_VER = [...PROJECT_SAVE_COLS.filter((k) => !DERIVED_COLS.includes(k)), "confirm_admin", "confirm_ceo"];

/**
 * 결재자가 보고 승인하는 프로젝트 내용: 프로젝트 칸(승인 상태 칸은 뺌) + 견적 줄 전부(줄의 페이먼트 진행 상태는 뺌).
 * 승인 단추가 화면을 열 때의 지문(projectSeen)을 보내고, 승인할 때 프로젝트 행을 잠근 뒤 지금 지문과 같을 때만 받는다 (* 예전엔 팀장이 화면을 연 뒤 직원이 견적을 고쳐도, 아직 팀장 승인이 없던 때라 풀릴 승인이 없어 고친 견적이 그대로 승인됐다).
 */
const PROJECT_BODY = PROJECT_VER.filter((k) => !k.startsWith("confirm_"));
/** 프로젝트 결재자가 보는 줄 내용: 줄 칸(LINE_BODY) + 조정 줄인가(페이먼트로 올릴 줄인지가 바뀌면 다시 보게) */
const SEEN_LINE = [...LINE_BODY, "line_adjust"];
export async function projectSeen(projects: ({ pro_num: number; expect_total?: number | string; execute_total?: number | string } & object)[], db: Db = pool(), lock = false): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!projects.length) return out;
  const nums = projects.map((p) => Number(p.pro_num));
  const lines = await rows<Record<string, unknown> & { pro_num: number }>(
    `SELECT pro_num, ${LINE_BODY.join(", ")}, (${lineStatusSql()} = '${LINE_STATUS.adjust}') AS line_adjust FROM QUOTATION_LINE WHERE pro_num IN (${nums.map(() => "?").join(",")}) ORDER BY pro_num, num${lock ? " FOR UPDATE" : ""}`, nums, db);
  for (const p of projects) {
    const own = lines.filter((l) => Number(l.pro_num) === Number(p.pro_num));
    // 목록 행이 보여 준 견적·실행 합계(listProjects 가 따로 읽음)가 지문을 만든 줄과 다르면, 그사이 줄이 바뀐 것이다.
    // 화면에 보인 금액과 다른 내용으로 지문을 내주지 않는다(빈 지문 → 승인하면 다시 불러오라고 안내)
    const shown = p as { expect_total?: unknown; execute_total?: unknown };
    const sum = (k: string) => own.reduce((n, l) => n + Number(l[k] ?? 0), 0);
    if (shown.expect_total !== undefined && (Number(shown.expect_total) !== sum("quo_expect") || Number(shown.execute_total) !== sum("quo_execute"))) {
      out.set(Number(p.pro_num), "");
      continue;
    }
    out.set(Number(p.pro_num), verJoin([verOf(p, PROJECT_BODY), ...own.map((l) => verOf(l, SEEN_LINE))]));
  }
  return out;
}

export const getProject = (proNum: number, db: Db = pool()) =>
  one<Project>("SELECT * FROM fone_project WHERE pro_num = ?", [proNum], db);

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
export function projectDates(start: string, end: string): { project_date: string; project_edate: string } | null {
  const s = parseYmd(start);
  if (!s) return null;
  const e = parseYmd(end);
  return { project_date: e ? `${dotOf(s)}-${dotOf(e)}` : dotOf(s), project_edate: isoOf(s) };
}

const INSERT_SQL = `INSERT INTO fone_project (writeid, client, client_kor, client_name, team, subteam, project_quotation, project_date,
           project_edate, project_place, project_target, project_name, po_gbn, po_number, description, common_project, project_appdate)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

/** 번호 잠금 안에서 일을 한다. 두 사람이 동시에 등록해도 번호가 겹치지 않는다. */
const CODE_LOCK = {
  name: "plant8_project_code",
  busy: () => new FormError("다른 사람이 프로젝트를 등록하는 중이라 번호를 정하지 못했습니다. 잠시 뒤 다시 저장해 주세요."),
};
const withCodeLock = <T>(fn: (conn: import("mysql2/promise").PoolConnection) => Promise<T>, opt?: { actorLater?: boolean }) => tx(fn, CODE_LOCK, opt);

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
    const listed = await holdTeams(conn);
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
): Promise<{ reopened: boolean; before: Project }> {
  const d = projectDates(v.start_date, v.end_date);
  return tx(async (c) => {
    const listed = await holdTeams(c);
    await holdActing(c);
    const cur = await lockFresh<Project>(c, { table: "fone_project", key: "pro_num", id: proNum, seen, keys: PROJECT_VER, gone: "그사이 지워진 프로젝트입니다." });
    await listed(v.subteam, cur.subteam);
    // 화면에서 확인한 뒤 저장 전에 관리팀·대표 승인이 났으면 경영관리가 아닌 사람의 수정은 받지 않는다
    if (actor && !isMgmt(actor) && projectLocked(cur))
      throw new FormError("그사이 관리팀·대표 승인이 나서 고칠 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
    // 옛 3자리 번호([131])도 번호로 보고 그대로 둔다
    const code = listCode(cur?.project_name).code;
    const name = composeName(code, listCode(v.project_name).rest);
    const clientKor = await holdClient(v.client, c, { code: cur.client, name: cur.client_kor });
    const set: Record<(typeof UPDATE_COLS)[number], unknown> = {
      client: v.client, client_kor: clientKor, client_name: v.client_name, team: teamOfSubteam(v.subteam), subteam: v.subteam, project_quotation: v.project_quotation,
      project_place: v.project_place, project_target: v.project_target, project_name: name, po_gbn: v.po_gbn, po_number: v.po_number,
      description: v.description, common_project: v.common_project,
    };
    await exec(`UPDATE fone_project SET ${UPDATE_COLS.map((k) => `${k}=?`).join(", ")} WHERE pro_num = ?`, [...UPDATE_COLS.map((k) => set[k]), proNum], c);
    if (d) await exec(`UPDATE fone_project SET ${DATE_COLS.map((k) => `${k} = ?`).join(", ")} WHERE pro_num = ?`, [...DATE_COLS.map((k) => d[k]), proNum], c);
    // 계산서까지 다 적은 뒤에 저장 후 모습을 읽는다: 예전엔 계산서를 나중에 적어 변경 기록에 새 발행일·금액이 빠졌다(1차 검토 12)
    if (invoices) await updateInvoices(proNum, invoices, c);
    const after = await getProject(proNum, c);
    // 카드 사용 내역의 행사명·행사일 복사본도 같은 트랜잭션에서 (값은 cardKinds.cardEventOf 한 곳)
    const ev = cardEventOf(after);
    await exec("UPDATE CARD_USED SET event_tit = ?, event_date = ? WHERE event_num = ?", [ev.event_tit, ev.event_date, proNum], c);
    if (alsoDo) await alsoDo(c, { before: cur, after });
    // 팀장이 본 내용(계산서 말고)이 바뀌었으면 팀장 승인을 푼다
    const changed = !!cur && !!after && CONTENT_COLS.some((k) => String(cur[k] ?? "").trim() !== String(after[k] ?? "").trim());
    return { reopened: changed && !!actor && (await reopenLeaderReview(proNum, actor, "프로젝트 내용 수정", c)), before: cur };
  }, undefined, { actorLater: true });
}

/** 바뀌면 팀장 승인을 푸는 내용 칸: 저장 칸에서 계산서(경영관리가 승인 뒤에도 고침)와 다시 적히는 칸을 뺀 것 */
const CONTENT_COLS = [...UPDATE_COLS, ...DATE_COLS].filter((k) => !DERIVED_COLS.includes(k)) as (keyof Project)[];

/**
 * 프로젝트 복사 (옛 get_project_copy): 내용과 견적 줄을 새 프로젝트로 복사한다.
 * 새 번호를 받고, 승인·계산서는 비우며, 줄은 모두 '페이먼트등록' 상태로 시작한다. 법인카드 줄은 복사하지 않는다.
 */
export async function copyProject(
  src: Project,
  writer: string,
  at: string = nowKst(),
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16) */
  alsoDo?: (c: Db, r: { id: number; code: string; lines: number; name: string }) => Promise<unknown>,
): Promise<{ id: number; code: string; lines: number }> {
  return withCodeLock(async (conn) => {
    const edate = parseYmd((src.project_edate ?? "").slice(0, 10));
    const prefix = codePrefixFor(edate ? isoOf(edate) : null, at);
    const code = nextCode(prefix, await issuedMax(prefix, conn));
    await markIssued(code, conn);
    const clientKor = await holdClient(src.client ?? "", conn, { code: src.client, name: src.client_kor });
    const r = await exec(
      INSERT_SQL,
      [
        writer, src.client, clientKor, src.client_name, teamOfSubteam(src.subteam), teamName(src.subteam), src.project_quotation, src.project_date ?? "",
        edate ? isoOf(edate) : null, src.project_place, src.project_target, composeName(code, listCode(src.project_name).rest),
        yes(src.po_gbn) ? "Y" : "N", src.po_number, src.description, commonValue(src.common_project), at,
      ],
      conn,
    );
    const c = await exec(
      `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, quo_price, quo_soo, quo_day,
         quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
       SELECT ?, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, quo_price, quo_soo, quo_day,
         ${lineExpectSql()}, quo_execute, ${lineExpectSql()} - COALESCE(quo_execute, 0), quo_company, quo_remark, ?, ?,
         CASE WHEN ${adjustPickedSql()} THEN '${LINE_STATUS.adjust}' ELSE ? END
       FROM QUOTATION_LINE WHERE pro_num = ? AND NOT ${cardLineSql()} ORDER BY num ASC`,
      [r.insertId, writer, at, LINE_STATUS.registered, src.pro_num],
      conn,
    );
    const out = { id: r.insertId, code, lines: c.affectedRows };
    if (alsoDo) await alsoDo(conn, { ...out, name: composeName(code, listCode(src.project_name).rest) });
    return out;
  });
}

/** 계산서는 경영관리만. 세 칸을 계산서 규칙(lib/invoices.ts invoiceRecord) 그대로 적는다 */
export async function updateInvoices(proNum: number, items: InvoiceItem[], db: Db = pool()) {
  const r = invoiceRecord(items);
  await exec(`UPDATE fone_project SET ${INVOICE_COLS.map((k) => `${k} = ?`).join(", ")} WHERE pro_num = ?`, [...INVOICE_COLS.map((k) => r[k]), proNum], db);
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

/**
 * 삭제 단추가 보낼 「본 내용」 지문: 승인 지문(projectSeen)에 함께 지워지는 이월 표시와 대조표 값을 더한 것. 승인 지문이 비면 이것도 비운다.
 * 목록 행(carry_year·ledger_n)이 확인 창에 보일 값과 지금 값이 다르면 비운다(projectSeen 의 합계와 같은 까닭).
 */
export async function projectDeleteSeen(projects: { pro_num: number; carry_year?: number | null; ledger_n?: number }[], seen: Map<number, string>, db: Db = pool()): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!projects.length) return out;
  const nums = projects.map((p) => Number(p.pro_num));
  const read = (cols: string, table: string, order: string) =>
    rows<Record<string, unknown>>(`SELECT pro_num, ${cols} FROM ${table} WHERE pro_num IN (${nums.map(() => "?").join(",")}) ORDER BY ${order}`, nums, db);
  const carry = await read("to_year, kept_year", "app_project_carry", "pro_num");
  const ledger = await read("year, sales, cost, memo", "app_ledger", "pro_num, year");
  for (const p of projects) {
    const n = Number(p.pro_num);
    const own = (r: Record<string, unknown>) => Number(r.pro_num) === n;
    const c = carry.find(own), g = ledger.filter(own), base = seen.get(n) ?? "";
    const moved = p.ledger_n !== undefined && (Number(p.ledger_n) !== g.length || (p.carry_year ?? null) !== (c?.to_year ?? null));
    out.set(n, !base || moved ? "" : verJoin([base, verOf(c, ["to_year", "kept_year"]), ...g.map((r) => verOf(r, ["year", "sales", "cost", "memo"]))]));
  }
  return out;
}

/**
 * 삭제. 번호가 있던 프로젝트면 발번 기록에 남겨 그 번호가 다시 나오지 않게 한다.
 * guard: 잠근 지금 값·딸린 것 수·지금 내용 지문(projectDeleteSeen)을 받아 지우면 안 되는 까닭을 돌려준다.
 * 지급요청·법인카드가 하나도 없는 프로젝트의 견적 줄은 함께 지운다 (잘못 만든 복사본을 줄 하나씩 지우지 않게).
 */
export const deleteProject = async (
  proNum: number,
  guard?: (p: Project, n: ProjectChildren, seenNow: string) => string | null,
  /** 같은 트랜잭션에서 할 일(변경 기록, 동시-16) */
  alsoDo?: (c: Db, before: Project, lines: number) => Promise<unknown>,
) => {
  return tx(async (c) => {
    if (guard) await one("SELECT pro_num FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
    const cur = await getProject(proNum, c);
    let lines = 0;
    if (guard) {
      // 화면에서 확인한 뒤 지우기 전 사이에 승인요청·페이먼트·법카·대조표 값이 생겼으면 멈춘다(잠가서 다시 세고 같은 규칙으로 본다)
      if (!cur) throw new FormError("이미 삭제된 프로젝트입니다.");
      const kids = await childCounts(proNum, c);
      lines = kids.lines;
      const why = guard(cur, kids, (await projectDeleteSeen([cur], await projectSeen([cur], c), c)).get(proNum) ?? "");
      if (why) throw new FormError(`그사이 바뀌어 삭제하지 않았습니다. ${why}`);
    }
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum], c);
    // 자동 번호 꼴(YY+3자리, 999를 넘긴 해의 그 뒤 번호)만 발번 기록에 남긴다. 손으로 적은 6자리 번호를 남기면
    // 다음 자동 번호가 그 번호 뒤로 뛴다
    const { code } = splitCode(cur?.project_name);
    if (await autoNumbered(code, c)) await markIssued(code, c);
    // 이월 표시와 대조표에 적은 값도 함께 지운다(번호는 다시 쓰이지 않는다)
    await exec("DELETE FROM app_project_carry WHERE pro_num = ?", [proNum], c);
    await exec("DELETE FROM app_ledger WHERE pro_num = ?", [proNum], c);
    // 예전 인트라넷·구버전 자료의 프로젝트는 지웠다고 여기서 적는다(적는 곳은 여기 한 곳). 전환 때 통째로 다시 들어와도 다시 지운다
    if (cur && (await originOf("fone_project", proNum, c)) !== "native")
      await exec("INSERT IGNORE INTO app_project_gone (pro_num, project_name, noted_at) VALUES (?, LEFT(?, 500), ?)", [proNum, cur.project_name ?? "", nowKst()], c);
    const r = await exec("DELETE FROM fone_project WHERE pro_num = ?", [proNum], c);
    if (cur && alsoDo) await alsoDo(c, cur, lines);
    return r;
  });
};

/**
 * 프로젝트에 딸린 것(승인·견적 항목·페이먼트)을 바꾸는 트랜잭션은 이것으로 시작한다: 프로젝트를 먼저 잠그고, 지금도 볼 수 있는 프로젝트인지 잠근 값으로 다시 본다.
 * 화면·동작이 처음 확인한 뒤 담당 팀이 바뀌거나 공통이 풀리면, 승인 칸이나 잠근 줄·페이먼트만 봐서는 권한이 없어진 것을 모른다.
 */
export async function lockSeenProject(proNum: number, me: Member, c: Db): Promise<Project> {
  const p = await one<Project>("SELECT * FROM fone_project WHERE pro_num = ? FOR UPDATE", [proNum], c);
  if (!p) throw new FormError("그사이 삭제된 프로젝트입니다.");
  if (!canSeeProject(me, p)) throw new FormError(NOT_SEEN);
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
 * round: 화면이 본 승인요청 차례(lib/round.ts). 승인요청 단추는 앞 차례를 볼 일이 없어 견주지 않는다.
 */
export async function setProjectFlag(proNum: number, step: keyof typeof FLAG, actor: Member, seen = "", round?: string): Promise<boolean> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    const cur = await lockSeenProject(proNum, actor, c);
    const leader = await leaderIdForSubteam(cur.subteam, c);
    const gone = await writerGone(proNum, c);
    if (step === "manager") {
      // 행사가 아직 안 끝났거나 행사일이 없어 승인요청을 못 하는 경우는 그 까닭을 그대로 알린다
      const wait = projectRequestWaitFor(actor, cur, leader, gone);
      if (wait) throw new FormError(wait.text);
    }
    if (!projectActions(actor, cur, leader, gone).includes(step)) return false;
    if (step !== "manager") {
      const req = await lastRequest(proNum, c);
      checkRound(round, req?.id ?? 0);
      // 완료 승인요청 뒤 행사일을 미래로(또는 빈 값으로) 고쳤으면 아직 끝나지 않은 행사다. 요청 때 행사일을 본 건(새 인트라넷에서 요청)만 본다:
      // 예전 인트라넷에서 올라온 건은 행사 전에도 요청할 수 있었고 행사일을 읽을 수 없는 것도 있어, 막으면 결재가 멈춘다
      if (req?.action === "manager" && projectRequestWait(cur))
        throw new FormError("승인요청 뒤에 행사일이 바뀌어 아직 끝나지 않은 행사이거나 행사일이 비어 있습니다. 행사가 끝난 다음 날부터 승인할 수 있습니다. 행사일이 잘못되었으면 프로젝트 수정에서 고쳐 주세요.");
    }
    // 팀장이 없는 팀은 승인요청부터 막는다 (페이먼트와 같게)
    if (step === "manager" && !leader) throw new FormError(noLeaderText(cur.subteam, "request"));
    const alsoLeader = step === "manager" && sameId(leader, actor.neo_id);
    if ((step !== "manager" || alsoLeader) && !sameVer(seen, (await projectSeen([cur], c, true)).get(proNum) ?? ""))
      throw new FormError("이 화면을 연 뒤에 프로젝트 내용이나 견적이 바뀌었습니다. 화면을 새로 불러왔으니 바뀐 내용을 확인하고 다시 승인해 주세요.");
    await exec(`UPDATE fone_project SET ${FLAG[step]} = 'Y' WHERE pro_num = ?`, [proNum], c);
    await logApproval("project", proNum, proNum, step, actor, "", c);
    if (alsoLeader) {
      await exec("UPDATE fone_project SET confirm_kuckjang = 'Y' WHERE pro_num = ?", [proNum], c);
      await logApproval("project", proNum, proNum, "leader", actor, "담당자가 팀장이라 함께 승인", c);
    }
    return true;
  });
}

/**
 * 견적 줄을 고치기 전에 프로젝트 행을 잠그고 승인 상태를 다시 본다. 화면에서 본 뒤 그사이 관리팀·대표 승인이 났으면 고치지 않는다.
 * 같은 트랜잭션 안에서 부른다. 관리팀 승인(setProjectFlag)은 이 잠금이 풀린 뒤에 돌아, 고친 내용을 보지 못한 채 승인되지 않는다.
 * allowLocked: 잠긴 프로젝트에 관리팀이 조정 줄을 더할 때(rules.canAddLine 으로 이미 가린 경우). 행은 잠그되 승인 상태로 막지 않는다.
 */
export async function lockOpenProject(proNum: number, me: Member, db: Db, allowLocked = false): Promise<void> {
  const p = await lockSeenProject(proNum, me, db);
  if (!allowLocked && (yes(p.confirm_admin) || yes(p.confirm_ceo)))
    throw new FormError("그사이 관리팀·대표 승인이 나서 견적을 바꿀 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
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

/** 팀장 승인을 풀었을 때 저장 완료 문구 뒤에 붙이는 안내 */
export const REOPEN_NOTE = " 팀장 승인 뒤 내용이 바뀌어 팀장 승인을 풀었습니다. 팀장이 다시 승인해야 관리팀으로 넘어갑니다.";

/** 반려·승인 취소 때 적는 사유의 이름: 고르는 칸(ProjectApprove)과 비었을 때의 안내(projectApprove)가 함께 쓴다 */
export const projectReasonName = (a: ProjectRejectAction) => (a === "ceoCancel" ? "취소 사유" : "반려 사유");
/** 반려·승인 취소 뒤의 안내: 누가 다시 승인요청하는지까지(등록자가 할 수 없게 됐으면 rules.projectActions 처럼 담당 팀 팀장·관리팀) */
export const projectRejectedText = (a: ProjectRejectAction, writerGone: boolean) =>
  (a === "ceoCancel" ? "승인을 취소했습니다. " : "반려했습니다. ") +
  (writerGone ? "등록자가 승인요청할 수 없는 프로젝트라 담당 팀 팀장이나 관리팀이 고쳐 다시 승인요청합니다."
    : a === "ceoCancel" ? "담당자 승인요청부터 다시 진행합니다." : "담당자가 고쳐 다시 승인요청합니다.");

/**
 * 프로젝트 반려·대표 승인 취소: 승인 칸을 모두 풀어 담당자 승인요청부터 다시 하게 한다. 사유는 결재 기록에 남아 목록·수정 화면·결재 대기에 보인다.
 * 그사이 차례가 바뀌었으면 아무것도 바꾸지 않고 false. 승인과 달리 본 내용이 그대로인지는 보지 않고(페이먼트 반려와 같다),
 * 화면이 본 그 승인요청인지(round, lib/round.ts)만 본다.
 */
export async function rejectProject(proNum: number, action: ProjectRejectAction, actor: Member, reason: string, round?: string): Promise<boolean> {
  return tx(async (c) => {
    await holdActorRole(actor, c);
    // 담당 팀이 그사이 바뀌었으면 팀장도 바뀐다: 잠근 값으로 팀장을 다시 찾아 같은 규칙으로 본다
    const p = await lockSeenProject(proNum, actor, c);
    if (!projectActions(actor, p, await leaderIdForSubteam(p.subteam, c)).includes(action)) return false;
    checkRound(round, (await lastRequest(proNum, c))?.id ?? 0);
    await exec("UPDATE fone_project SET confirm_manager='N', confirm_kuckjang='N', confirm_admin='N', confirm_ceo='N' WHERE pro_num = ?", [proNum], c);
    await logApproval("project", proNum, proNum, action, actor, reason, c);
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
  return yearList(s, thisYear, data.map((r) => Number(r.y)).filter(Boolean), picked);
}

export async function logApproval(
  target: "project" | "payment",
  targetNum: number,
  proNum: number | null,
  action: string,
  actor: Member,
  reason: string,
  db: Db = pool(),
) {
  await exec(
    `INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [target, targetNum, proNum, action, actor.neo_id, actor.neo_name, reason || null, nowKst()],
    db,
  );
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
      note: step.label + (reason ? ` · 사유: ${reason}` : ""),
    },
    db,
  );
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
  reopen: { action: "승인취소", label: "팀장 승인 뒤 내용이 바뀌어 팀장 승인을 풂" },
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

export const approvalLog = (target: "project" | "payment", num: number) =>
  rows<{ action: string; actor_id: string; actor_name: string; reason: string | null; created_at: string }>(
    "SELECT action, actor_id, actor_name, reason, created_at FROM app_approval_log WHERE target = ? AND target_num = ? ORDER BY id ASC",
    [target, num],
  );

/** 법인카드 등록 때 고를 수 있는 행사: 내가 볼 수 있고 관리팀 승인 전인 프로젝트 */
export async function openProjectsFor(m: Member) {
  const w = where({}, m, "p");
  return rows<Pick<Project, "pro_num" | "project_name" | "project_date" | "project_edate">>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate FROM fone_project p
     WHERE ${w.sql} AND ${notYesSql("p.confirm_admin")} ORDER BY p.pro_num DESC LIMIT 500`,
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

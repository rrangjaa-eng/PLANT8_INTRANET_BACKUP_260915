/**
 * 전환 때 한 번: 옛 표에 섞여 저장된 값을 새 인트라넷이 쓰는 한 모양으로 맞춘다(12-17 사용자 결정 「전환 때 한 번 정리」,
 * 같은 날 결정으로 범위를 「옛 값 모양이 여러 벌인 칸 전부」로 넓힘).
 * - 승인 칸(fone_project.confirm_*·po_gbn, QUOTATION_PAYMENT.REQ_*): N·NULL·빈 글자·공백·소문자 → 'Y' 또는 'N' 두 값만.
 *   판단은 flags.yesSql 과 같다(읽는 규칙과 정리 규칙이 어긋나지 않게).
 * - PO 두 칸(fone_project.po_gbn·po_number): 번호가 있으면 「있음」(po.poOf 와 같은 답), 번호는 앞뒤 빈칸을 지운다.
 * - PAY_STATUS: Y·R 같은 상태 글자라 Y/N 으로 바꾸지 않는다. 앞뒤 빈칸과 소문자만 맞춘다(NULL 은 그대로).
 * - CARD_USED.gubun: 옛 이름(cardKinds.KIND_ALIAS)을 지금 이름으로, 앞뒤 빈칸을 지운다.
 * - 견적 줄 상태(QUOTATION_LINE.pay_status): 빈 값·「페이먼트」 → 「페이먼트등록」(rules.lineStatusOf 와 같은 답). 법카 줄(card_num 있음)은 두고,
 *   그 밖의 상태는 앞뒤 빈칸만 지운다.
 * - 공통 칸(fone_project.common_project): roles.commonValue 로 「common」·「team」 둘 중 하나로.
 * - 팀·결재 역할(fone_member.neo_subteam·neo_manager, fone_project.subteam, CARD_USED.neo_subteam): 앞뒤 빈칸을 지우고,
 *   같은 팀(roles.sameName)이 설정 팀 목록에 있으면 그 글자로, 옛 「경영관리」 팀은 「관리팀」으로(roles.roleTeam), 결재 역할은 팀장 값 글자로.
 * - 국(fone_member.neo_team, fone_project.team, CARD_USED.neo_team): 팀에서 계산한 값(roles.teamOfSubteam, 결정 161). 팀이 빈 줄은 두지 않는다.
 * - 등록자·결재자 아이디 칸: 앞뒤 빈칸만 지운다(직원 표의 아이디는 로그인 열쇠라 건드리지 않는다).
 * - 페이먼트의 줄 번호(QUOTATION_PAYMENT.quo_num): 「 12, 13 ,」 → 「12,13」 (rules.parseQuoNums 와 같은 답).
 * - 계산서 줄(fone_project.invoice_money·invoice_date): 둘 다 빈 모양(NULL·''·[""]·["",""])이면 먼저 둘 다 NULL(invoices.invoiceRecord 가 쓰는 「없음」 한 모양).
 *   그다음 줄 금액 없이 합계만 적힌 옛 자료를 「그 합계 한 줄」로 적는다(invoices.readInvoices 가 읽어 온 줄 그대로,
 *   12-17 결정 「계산서는 줄이 원본」). 합계 숫자는 그대로다. 읽을 수 없는(JSON 아닌) 값은 원문을 지우지 않게 두고 관리팀 화면에 원문이 보인다.
 * - 법인카드 날짜(CARD_USED.used_date·event_date): 「2026-05-01」·「2026/5/1」 → 「2026.05.01」(카드 저장이 쓰는 dates.dotOf 모양). 날짜로 못 읽는 값은 둔다.
 * - 프로젝트 행사일(fone_project.project_date): 「2026-5-1 ~ 2026-5-3」 → 「2026.05.01-2026.05.03」, 하루면 「2026.05.01」(프로젝트 저장 projects.projectDates 모양).
 *   시작일이나 종료일을 못 읽는 값은 원문 그대로 둔다. 시작일 칸(project_edate)은 건드리지 않는다(번호·중복 판단이 그 칸을 본다).
 * 정리 뒤에도 읽는 규칙(yes·kindOf·lineStatusOf·isCommon·roleOf·parseQuoNums·readInvoices·parseYmd·splitProjectDate)의 답은 그대로다(tests/legacy-normalize.test.ts).
 * 전환 전(가져오기 중)에는 부르지 않는다: 옛 표 값을 바꾸면 가져오기가 「새 인트라넷에서 고친 줄」로 보고 예전 인트라넷 승인을 막는다.
 * 몇 번 불러도 같은 결과다(이미 맞는 줄은 건드리지 않는다).
 * 전환 뒤 읽을 때 맞추던 식을 걷어내는 차례는 docs/after-cutover-cleanup.md 「전환 뒤 바꿀 규칙·자료」에 있다.
 */
import { exec, pool, rows, type Db } from "./db";
import { yesSql } from "./flags";
import { KIND_ALIAS } from "./cardKinds";
import { poYesSql } from "./po";
import { teamNameSql } from "./roleSql";
import { COMMON, ROLE_ADMIN, ROLE_CEO, roleTeam, sameName, teamName, teamOfSubteam, TEAM_ONLY } from "./roles";
import { LINE_STATUS, parseQuoNums } from "./rules";
import { dotOf, parseYmd, splitProjectDate } from "./dates";
import { invoiceEmptySql, invoiceRecord, invoiceTotalEmptySql, readInvoices, type InvoiceSource } from "./invoices";

export const YN_COLUMNS = {
  fone_project: ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo", "po_gbn"],
  QUOTATION_PAYMENT: ["REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"],
} as const;

/** 팀 칸 [표, 팀 칸, 국 칸] */
export const TEAM_COLUMNS = [
  ["fone_member", "neo_subteam", "neo_team"],
  ["fone_project", "subteam", "team"],
  ["CARD_USED", "neo_subteam", "neo_team"],
] as const;
/** 아이디 칸 [표, 칸] (직원 표 neo_id 는 로그인 열쇠라 뺀다) */
export const ID_COLUMNS = [
  ["fone_project", "writeid"],
  ["QUOTATION_PAYMENT", "pay_wirteid"],
  ["QUOTATION_PAYMENT", "REQ_MANAGER_ID"],
  ["QUOTATION_LINE", "writeID"],
  ["CARD_USED", "writeID"],
] as const;

/** 날짜 칸 [표, 칸] (법인카드 날짜는 dotOf 한 모양으로) */
export const CARD_DATE_COLUMNS = [
  ["CARD_USED", "used_date"],
  ["CARD_USED", "event_date"],
] as const;

export type NormalizeResult = {
  yn: number; payStatus: number; cardKind: number;
  lineStatus: number; common: number; team: number; leader: number; dept: number; id: number; quoNum: number;
  invoiceEmpty: number; invoice: number; cardDate: number; projectDate: number;
};

/** 전환 작업 기록에 남기는 이름. 정리 대상을 늘리면 여기도 늘린다(빠지면 형식 검사가 멈춘다) */
const NORMALIZE_LABELS: Record<keyof NormalizeResult, string> = {
  yn: "승인·PO 칸", payStatus: "페이먼트 상태", cardKind: "법인카드 구분", lineStatus: "항목 상태", common: "공통 칸",
  team: "팀", leader: "결재 역할", dept: "국", id: "아이디", quoNum: "항목 번호",
  invoiceEmpty: "계산서 빈 항목", invoice: "합계만 있던 계산서", cardDate: "법인카드 날짜", projectDate: "행사일",
};
/** 「옛 값 정리: 승인·PO 칸 3, …」 한 줄 */
export const normalizeSummary = (r: NormalizeResult) =>
  `옛 값 정리: ${(Object.keys(NORMALIZE_LABELS) as (keyof NormalizeResult)[]).map((k) => `${NORMALIZE_LABELS[k]} ${r[k]}`).join(", ")}`;

/** 날짜 글자 → dotOf 모양. 못 읽으면 그대로 */
const dotDate = (v: string) => {
  const d = parseYmd(v.trim());
  return d ? dotOf(d) : v;
};
/** 행사일 글자 → projects.projectDates 의 project_date 모양. 시작일이나 종료일을 못 읽으면 그대로: 시작일만 남기면 잘못 적힌 종료일(2026.02.30)이 말없이 사라져 고칠 근거가 없어진다 */
export function canonicalProjectDate(v: string): string {
  const { start, end } = splitProjectDate(v);
  const s = parseYmd(start);
  if (!s) return v;
  const e = parseYmd(end);
  if (end && !e) return v;
  return e ? `${dotOf(s)}-${dotOf(e)}` : dotOf(s);
}

/** 한 칸을 Y/N 으로: 이미 정확히 'Y'·'N' 인 줄은 건드리지 않는다(BINARY: 'y' 도 고친다) */
const ynSql = (table: string, col: string) =>
  `UPDATE \`${table}\` SET \`${col}\` = IF(${yesSql(`\`${col}\``)}, 'Y', 'N')
    WHERE \`${col}\` IS NULL OR BINARY \`${col}\` <> IF(${yesSql(`\`${col}\``)}, 'Y', 'N')`;
/** 앞뒤 빈칸(JS trim 과 같은 글자)을 지운 값 */
const trimmed = (col: string) => teamNameSql(`\`${col}\``);

/** BINARY 로 읽은 값(Buffer)을 글자로 */
const text = (v: string | Buffer) => (Buffer.isBuffer(v) ? v.toString("utf8") : String(v));

/** 칸의 값마다 바꿀 값(to)을 JS 규칙으로 정해 BINARY 로 같은 줄만 바꾼다. 바꾼 줄 수 */
async function remap(table: string, col: string, to: (v: string) => string, db: Db, extra = "1=1"): Promise<number> {
  let n = 0;
  const list = await rows<{ v: string | Buffer }>(`SELECT DISTINCT BINARY \`${col}\` v FROM \`${table}\` WHERE \`${col}\` IS NOT NULL AND ${extra}`, [], db);
  for (const r of list) {
    const from = text(r.v);
    const next = to(from);
    if (next !== from) n += (await exec(`UPDATE \`${table}\` SET \`${col}\` = ? WHERE BINARY \`${col}\` = BINARY ? AND ${extra}`, [next, from], db)).affectedRows;
  }
  return n;
}

export async function normalizeLegacyValues(db: Db = pool(), teams: readonly string[] = []): Promise<NormalizeResult> {
  // PO: 번호가 있는데 「없음」인 옛 값은 「있음」으로. 그대로 두면 화면은 「있음」으로 열려, 다른 칸만 고쳐 저장해도 PO 가 바뀐 것으로 보고 팀장 승인을 푼다
  let yn = (await exec(`UPDATE fone_project SET po_gbn = 'Y' WHERE NOT ${yesSql("po_gbn")} AND ${poYesSql("po_gbn", "po_number")}`, [], db)).affectedRows;
  yn += await remap("fone_project", "po_number", (v) => teamName(v), db);
  for (const [table, cols] of Object.entries(YN_COLUMNS))
    for (const col of cols) yn += (await exec(ynSql(table, col), [], db)).affectedRows;

  const payStatus = await remap("QUOTATION_PAYMENT", "PAY_STATUS", (v) => teamName(v).toUpperCase(), db);

  let cardKind = await remap("CARD_USED", "gubun", (v) => teamName(v), db);
  for (const [from, to] of Object.entries(KIND_ALIAS))
    cardKind += (await exec("UPDATE CARD_USED SET gubun = ? WHERE gubun = ?", [to, from], db)).affectedRows;

  // 줄 상태: 법카 줄이 아닌 줄의 빈 값·「페이먼트」는 「페이먼트등록」, 나머지는 앞뒤 빈칸만
  const lineStatus =
    (await exec(
      `UPDATE QUOTATION_LINE SET pay_status = ? WHERE card_num IS NULL AND (pay_status IS NULL OR ${trimmed("pay_status")} IN ('', '페이먼트'))`,
      [LINE_STATUS.registered], db,
    )).affectedRows + (await remap("QUOTATION_LINE", "pay_status", (v) => teamName(v), db));

  // roles.commonValue 의 SQL 판(같은 답인지는 tests/legacy-normalize.test.ts 가 본다)
  const common = (await exec(
    `UPDATE fone_project SET common_project = IF(${teamNameSql("common_project")} = ?, ?, ?)
      WHERE common_project IS NULL OR BINARY common_project <> IF(${teamNameSql("common_project")} = ?, ?, ?)`,
    [COMMON, COMMON, TEAM_ONLY, COMMON, COMMON, TEAM_ONLY], db,
  )).affectedRows;

  // 팀: 설정에 같은 팀이 있으면 그 글자, 없으면 roleTeam(옛 「경영관리」→관리팀, 앞뒤 빈칸 지움)
  const teamOf = (v: string) => {
    const t = roleTeam(v);
    return teams.find((x) => sameName(x, t)) ?? t;
  };
  let team = 0, dept = 0;
  for (const [table, col, deptCol] of TEAM_COLUMNS) {
    team += await remap(table, col, teamOf, db);
    // 국은 팀에서 계산(팀이 빈 줄은 두지 않는다)
    // DISTINCT BINARY: 대소문자만 다른 팀(설정에 없는 「brand」·「Brand」)도 따로 본다
    const subs = await rows<{ s: string | Buffer }>(`SELECT DISTINCT BINARY \`${col}\` s FROM \`${table}\` WHERE ${trimmed(col)} <> ''`, [], db);
    for (const r of subs.map((x) => ({ s: text(x.s) }))) {
      const d = teamOfSubteam(r.s);
      dept += (await exec(
        `UPDATE \`${table}\` SET \`${deptCol}\` = ? WHERE BINARY \`${col}\` = BINARY ? AND (\`${deptCol}\` IS NULL OR BINARY \`${deptCol}\` <> BINARY ?)`,
        [d, r.s, d], db,
      )).affectedRows;
    }
  }
  // 결재 역할: 앞뒤 빈칸을 지우고, 팀장 값(admin·ceo·팀 이름)과 같으면 그 글자로
  const leader = await remap("fone_member", "neo_manager", (v) => {
    const t = teamName(v);
    if (!t) return t;
    const k = [ROLE_ADMIN, ROLE_CEO].find((x) => sameName(x, t));
    return k ?? teamOf(t);
  }, db);

  let id = 0;
  for (const [table, col] of ID_COLUMNS) id += await remap(table, col, (v) => teamName(v), db);

  const quoNum = await remap("QUOTATION_PAYMENT", "quo_num", (v) => parseQuoNums(v).join(","), db);

  // 계산서 ①: 금액·발행일 줄이 둘 다 빈 모양이면 「없음」 한 모양(NULL·NULL). 합계 칸은 두어 읽는 답이 같다
  const invoiceEmpty = (await exec(
    `UPDATE fone_project SET invoice_money = NULL, invoice_date = NULL
      WHERE (invoice_money IS NOT NULL OR invoice_date IS NOT NULL) AND ${invoiceEmptySql("invoice_money")} AND ${invoiceEmptySql("invoice_date")}`,
    [], db,
  )).affectedRows;

  // 계산서 ②: 합계만 있는 계산서 → 그 합계 한 줄. 줄 금액이 빈 모양(NULL·[]·[""] 등, invoiceEmptySql)이고 합계가 0 이 아닌 것만
  let invoice = 0;
  const totalOnly = await rows<InvoiceSource & { pro_num: number }>(
    `SELECT pro_num, invoice_money, invoice_date, invoice_price FROM fone_project
      WHERE ${invoiceEmptySql("invoice_money")} AND NOT ${invoiceTotalEmptySql("invoice_price")}`, [], db);
  for (const p of totalOnly) {
    // 발행일 칸을 읽을 수 없으면 원문을 지우게 되므로 손대지 않는다(화면은 원문을 그대로 보여 준다)
    const read = readInvoices(p);
    if (read.broken) continue;
    const r = invoiceRecord(read.items);
    invoice += (await exec("UPDATE fone_project SET invoice_money = ?, invoice_date = ?, invoice_price = ? WHERE pro_num = ?",
      [r.invoice_money, r.invoice_date, r.invoice_price, p.pro_num], db)).affectedRows;
  }

  let cardDate = 0;
  for (const [table, col] of CARD_DATE_COLUMNS) cardDate += await remap(table, col, dotDate, db);
  const projectDate = await remap("fone_project", "project_date", canonicalProjectDate, db);

  return { yn, payStatus, cardKind, lineStatus, common, team, leader, dept, id, quoNum, invoiceEmpty, invoice, cardDate, projectDate };
}

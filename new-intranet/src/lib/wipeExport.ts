/**
 * 전환하면 지워질 입력을 엑셀(CSV)로 받기. 전환 뒤 사람이 화면에서 다시 입력할 것만 묶음마다 제목 줄 → 머리 줄 → 내용으로 담는다.
 * 지우는 표(cutover.CUTOVER_WIPE)마다 담을지, 담지 않으면 왜인지를 여기서 정한다: 표를 더하고 정하지 않으면 tests/wipe-export.test.ts 가 걸린다.
 * 전환이 끝나면 쓸 일이 없다(docs/after-cutover-cleanup.md).
 */
import "server-only";
import { dbExists, dumpRefOf, liveDb, syncDbs } from "./afterCutover";
import { auditView } from "./audit";
import { type CutoverStatus, getCutover } from "./cutover";
import { rows, snapshot, type Db } from "./db";
import { billedTotalSql, extraItems } from "./invoices";
import { daysText, kindLabel } from "./leaveRules";
import { accountCell, csvFile, moneyCell, textCell } from "./listCsv";
import { NOT_LOGGED } from "./listFile";
import { cases } from "./money";
import { listCode } from "./projectCode";
import { accCols, accJoin, splitAcc } from "./repo/accounts";
import { CAL_MEMBER, membersOf, PROJECT_MEMBER, projectTimes } from "./repo/eventExtra";
import { balance, leaveBooks, needsStart, REQ_COLS, type LeaveRequest } from "./repo/leave";
import { personNames } from "./repo/members";
import { listBills, listReserves, listUses } from "./repo/reserve";
import { nameKey, type Member } from "./roles";

type Group = { title: string; /** 이 묶음이 담는 지울 표 */ tables: string[]; head: string[]; lines: string[][]; note?: string };
type Names = { person: (id: string | null | undefined) => string; project: (r: { pro_num: number | null; project_name: string | null }) => [string, string] };

/** 담지 않는 표와 그 까닭 */
export const NOT_EXPORTED: Record<string, string> = {
  app_line_order: "보는 차례일 뿐 내용이 아니다",
  app_line_auto: "시스템이 추가한 조정 항목의 표시라 항목과 함께 없어진다",
  app_payment_account: "예전 인트라넷 계좌 칸으로 다시 나눈다",
  app_payment_amount: "페이먼트의 지급 금액과 세금 구분으로 다시 계산한다",
  app_payment_calc: "새 인트라넷에서 만든 페이먼트 것이라 페이먼트와 함께 없어진다",
  app_payment_team: "승인할 때 자동으로 남는다",
  app_payment_reject: "반려할 때 자동으로 남는다",
  app_payment_partner: "페이먼트의 업체명으로 다시 연결한다",
  app_payment_line: "옛 칸에서 다시 만든다",
  app_payment_file: "파일이라 프로젝트의 「증빙 모두 받기」로 받는다",
  app_file: "저장하지 않은 증빙이라 전환 전에 페이먼트를 저장하게 한다",
  app_approval_log: "시험 기간의 기록이다",
  app_mail_log: "시험 기간의 기록이다",
  app_sync_log: "시험 기간의 기록이다",
  app_project_code_seq: "자동으로 다시 센다",
  app_project_gone: "자동으로 남은 기록이다",
  app_submit_token: "자동으로 남은 기록이다",
};

const day = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d') ${c.replace(/^.*\./, "")}`;
const text = (...v: (string | null | undefined)[]) => v.map(textCell);
type Pro = { pro_num: number; project_name: string | null };
/** 프로젝트에 붙은 표를 행사명과 함께 읽는다. 프로젝트 번호 차례 */
const ofProjects = <T>(c: Db, table: string, cols: string) =>
  rows<T & Pro>(`SELECT X.pro_num, P.project_name, ${cols} FROM ${table} X LEFT JOIN fone_project P ON P.pro_num = X.pro_num ORDER BY X.pro_num`, [], c);

async function projectGroups(c: Db, { person, project }: Names): Promise<Group[]> {
  const carry = await ofProjects<{ to_year: number | null; kept_year: number | null }>(c, "app_project_carry", "X.to_year, X.kept_year");
  const ledger = await ofProjects<{ year: number; sales: string | null; cost: string | null; memo: string }>(c, "app_ledger", "X.year, X.sales, X.cost, X.memo");
  const extra = await ofProjects<{ items: string }>(c, "app_invoice_extra", "X.items");
  // 저장된 값이 아니라 화면에 보이는 값으로: 행사일이 하루로 줄어 쓰지 않는 종료 시간을 뺀다(projectTimes)
  const timed = await ofProjects(c, "app_project_time", "1");
  const times = await projectTimes(timed.map((r) => r.pro_num), c);
  const joined = await rows<Pro>("SELECT DISTINCT X.pro_num, P.project_name FROM app_project_member X LEFT JOIN fone_project P ON P.pro_num = X.pro_num ORDER BY X.pro_num", [], c);
  const members = await membersOf(PROJECT_MEMBER, joined.map((r) => r.pro_num), c);
  return [
    { title: "이월 확정·이월 안 함", tables: ["app_project_carry"], head: ["프로젝트 번호", "행사명", "이월한 해", "이월 안 함으로 정한 해"], lines: carry.map((r) => [...project(r), String(r.to_year ?? ""), String(r.kept_year ?? "")]) },
    { title: "회계 원장 대조표", tables: ["app_ledger"], head: ["프로젝트 번호", "행사명", "연도", "회계 원장 매출", "회계 원장 비용", "메모"], lines: ledger.map((r) => [...project(r), String(r.year), moneyCell(r.sales), moneyCell(r.cost), textCell(r.memo)]) },
    {
      title: "계산서 발행처·메모", tables: ["app_invoice_extra"], head: ["프로젝트 번호", "행사명", "계산서 금액", "발행일", "발행처", "메모"],
      lines: extra.flatMap((r) => extraItems(r.items).filter((i) => i.issuer || i.memo).map((i) => [...project(r), moneyCell(i.money), ...text(i.date, i.issuer, i.memo)])),
    },
    { title: "행사 시간", tables: ["app_project_time"], head: ["프로젝트 번호", "행사명", "시작 시간", "종료 시간"], lines: timed.map((r) => [...project(r), ...text(times.get(Number(r.pro_num))?.start_time, times.get(Number(r.pro_num))?.end_time)]) },
    { title: "행사 참여 직원", tables: ["app_project_member"], head: ["프로젝트 번호", "행사명", "참여 직원"], lines: joined.map((r) => [...project(r), textCell((members.get(Number(r.pro_num)) ?? []).map(person).join(", "))]) },
  ];
}

async function calendarGroup(c: Db, { person, project }: Names): Promise<Group> {
  const list = await rows<Pro & { id: number; kind: string; title: string; start_date: string; end_date: string; start_time: string | null; end_time: string | null; memo: string; by_name: string }>(
    `SELECT X.id, X.kind, X.title, ${day("X.start_date")}, ${day("X.end_date")}, TIME_FORMAT(X.start_time, '%H:%i') start_time, TIME_FORMAT(X.end_time, '%H:%i') end_time, X.memo, X.by_name, X.pro_num, P.project_name
     FROM app_calendar X LEFT JOIN fone_project P ON P.pro_num = X.pro_num ORDER BY X.kind = '휴일' DESC, X.start_date, X.id`, [], c);
  const members = await membersOf(CAL_MEMBER, list.map((r) => r.id), c);
  return {
    title: "캘린더에 추가한 일정·공지·휴일", tables: ["app_calendar", "app_calendar_member"],
    head: ["구분", "제목", "시작일", "종료일", "시작 시간", "종료 시간", "프로젝트 번호", "행사명", "참여 직원", "메모", "등록자"],
    lines: list.map((r) => [...text(r.kind, r.title, r.start_date, r.end_date, r.start_time, r.end_time), ...project(r), ...text((members.get(Number(r.id)) ?? []).map(person).join(", "), r.memo, r.by_name)]),
  };
}

async function reserveGroups(c: Db, { project }: Names): Promise<Group[]> {
  const [bills, reserves, uses] = [await listBills(c), await listReserves({}, c), await listUses({}, c)];
  const at = new Map(reserves.map((r) => [r.id, r]));
  // 사용한 프로젝트의 지금 계산서 합계(화면과 같은 값). 전환 뒤 리저브를 다시 입력하고 나서 같은지 견준다
  const nums = [...new Set(uses.map((u) => u.project.pro_num).filter((n): n is number => !!n))];
  const billed = new Map((nums.length ? await rows<{ n: number; sum: number }>(`SELECT P.pro_num n, ${billedTotalSql("P.")} sum FROM fone_project P WHERE P.pro_num IN (?)`, [nums], c) : []).map((r) => [Number(r.n), r.sum]));
  return [
    { title: "리저브 계산서", tables: ["app_reserve_bill"], head: ["클라이언트", "발행일", "계산서 금액", "이관 원본 프로젝트 번호", "이관 원본 행사명", "메모"], lines: bills.map((b) => [...text(b.client_name, b.issue_date), moneyCell(b.total), ...project(b.moved), textCell(b.memo)]) },
    {
      title: "PO별 리저브", tables: ["app_reserve"], head: ["클라이언트", "계산서 발행일", "PO 번호", "배정액", "사용·환불·조정", "잔액", "발생 프로젝트 번호", "발생 행사명", "메모"],
      lines: reserves.map((r) => [...text(r.client_name, r.issue_date, r.po_no), moneyCell(r.amount), moneyCell(r.used), moneyCell(r.left), ...project(r.from), textCell(r.memo)]),
    },
    {
      title: "리저브 사용 내역", tables: ["app_reserve_use"], head: ["클라이언트", "계산서 발행일", "PO 번호", "구분", "금액", "상태", "사용 프로젝트 번호", "사용 행사명", "그 프로젝트의 계산서 합계", "근거"],
      lines: uses.map((u) => {
        const r = at.get(u.reserve_id), n = u.project.pro_num;
        return [...text(r?.client_name, r?.issue_date, r?.po_no, u.kind), moneyCell(u.amount), textCell(u.state), ...project(u.project), moneyCell(n ? billed.get(n) : null), textCell(u.basis)];
      }),
    },
  ];
}

async function leaveGroups(c: Db, { person }: Names): Promise<Group[]> {
  const book = await leaveBooks(undefined, c);
  const ids = await rows<{ neo_id: string }>("SELECT neo_id FROM app_leave_member UNION SELECT neo_id FROM app_leave_lot ORDER BY neo_id", [], c);
  const seen = new Set<string>(), people = ids.filter(({ neo_id }) => !seen.has(nameKey(neo_id)) && seen.add(nameKey(neo_id)));
  const lots = people.flatMap(({ neo_id }) => book(neo_id).lots);
  const asked = await rows<LeaveRequest>(`SELECT ${REQ_COLS} FROM app_leave_request WHERE status IN ('대기', '승인') ORDER BY start_date, id`, [], c);
  const papers = await rows<{ neo_id: string; grp: string; step: number; expires: string; q: number; sent_at: string | null; days: string | null }>(
    `SELECT X.neo_id, X.grp, X.step, ${day("X.expires")}, X.q, DATE_FORMAT(X.sent_at, '%Y-%m-%d %H:%i') sent_at,
       (SELECT GROUP_CONCAT(DATE_FORMAT(D.day, '%Y-%m-%d') ORDER BY D.day SEPARATOR ' / ') FROM app_leave_paper_day D WHERE D.paper_id = X.id) days
     FROM app_leave_paper X ORDER BY X.id`, [], c);
  return [
    {
      title: "연차 입사일·남은 연차", tables: ["app_leave_member"], head: ["직원", "입사일", "기준일", "올해 남은 연차"],
      lines: people.map(({ neo_id }) => { const b = book(neo_id); return [...text(person(neo_id), b.hire_date, b.start_date), !b.hire_date || needsStart(b) ? "입력 전" : daysText(balance(b).left)]; }),
    },
    { title: "연차 부여·공제 내역", tables: ["app_leave_lot"], head: ["직원", "구분", "시작일", "종료일", "일수", "사유", "메모"], lines: lots.map((l) => [...text(person(l.neo_id), l.kind, l.from_date, l.to_date), daysText(l.q), ...text(l.reason, l.memo)]) },
    {
      title: "연차·휴가 신청(대기·승인)", tables: ["app_leave_request", "app_leave_day"], head: ["직원", "종류", "시작일", "종료일", "시작 시간", "일수", "상태", "사유"],
      lines: asked.map((r) => [...text(r.name, kindLabel(r.kind), r.start_date, r.end_date, r.start_time), daysText(Number(r.q)), ...text(r.status, r.reason)]),
    },
    {
      title: "연차 사용촉진 문서", tables: ["app_leave_paper", "app_leave_paper_day"], head: ["직원", "묶음", "차수", "사용 기한", "일수", "보낸 때", "정한 날짜"],
      lines: papers.map((p) => [...text(person(p.neo_id), p.grp), `${p.step}차`, textCell(p.expires), daysText(p.q), ...text(p.sent_at, p.days)]),
    },
  ];
}

/** 새 인트라넷에서 고치거나 등록한 업체 계좌: 마지막으로 가져온 예전 인트라넷 자료에서 다시 나눈 계좌와 다른 업체 */
async function accountGroup(c: Db): Promise<Group> {
  const g = { title: "새 인트라넷에서 수정한 업체 계좌", tables: ["app_partner_account"], head: ["업체", "은행", "계좌번호", "예금주"] };
  const { base } = syncDbs(await liveDb(c));
  if (!(await dbExists(base, c)) || !(await dumpRefOf(base, c)))
    return { ...g, lines: [], note: "예전 인트라넷 자료를 가져온 적이 없어 수정한 업체를 가리지 못했습니다. 변경 기록에서 업체 수정을 확인해 주세요." };
  const list = await rows<{ company: string | null; old_num: number | null; old: string | null } & Parameters<typeof splitAcc>[0]>(
    `SELECT P.company, ${accCols("P")}, O.num old_num, O.account_number old FROM fone_partners P ${accJoin("P")} LEFT JOIN \`${base}\`.fone_partners O ON O.num = P.num
     WHERE COALESCE(P.account_number, '') <> '' ORDER BY P.company, P.num`, [], c);
  // 전환하면 나눈 세 칸을 비우고 예전 한 줄에서 다시 나눈다. 그 결과와 견준다: 한 줄 글자가 같아도 은행·번호·예금주를 확인해 고친 것은 사라진다
  const same = (["bank", "account", "holder", "sure"] as const);
  const lines = list.flatMap((r) => {
    const { acc } = splitAcc(r), { acc: again } = splitAcc({ ...r, account_number: r.old, a_bank: null });
    return r.old_num !== null && same.every((k) => acc[k] === again[k]) ? [] : [[textCell(r.company), textCell(acc.bank), accountCell(acc.account), textCell(acc.holder)]];
  });
  return { ...g, lines };
}

async function paymentGroups(c: Db, { project }: Names): Promise<Group[]> {
  const of = <T>(table: string, col: string, where = "") => rows<T & Pro & { num: number; com_name: string | null; pay_money: string | null }>(
    `SELECT A.num, A.com_name, A.pay_money, A.pro_num, P.project_name, ${col} FROM ${table} X JOIN QUOTATION_PAYMENT A ON A.num = X.pay_num LEFT JOIN fone_project P ON P.pro_num = A.pro_num ${where} ORDER BY A.num`, [], c);
  const due = await of<{ due_date: string }>("app_payment_due", day("X.due_date"));
  const why = await of<{ date_reason: string }>("app_payment_note", "X.date_reason", "WHERE X.date_reason <> ''");
  const head = ["P.NO", "업체", "지급 금액", "프로젝트 번호", "행사명"];
  const line = (r: (typeof due)[number] | (typeof why)[number], v: string) => [String(r.num), textCell(r.com_name), moneyCell(r.pay_money), ...project(r), textCell(v)];
  return [
    { title: "지급예정일", tables: ["app_payment_due"], head: [...head, "지급예정일"], lines: due.map((r) => line(r, r.due_date)) },
    { title: "지급희망일 사유", tables: ["app_payment_note"], head: [...head, "지급희망일 사유"], lines: why.map((r) => line(r, r.date_reason)) },
  ];
}

async function cardGroup(c: Db, { person, project }: Names): Promise<Group> {
  const list = await rows<Pro & { num: number; used_name: string | null; used_date: string | null; used_money: string | null; returned_by: string }>(
    `SELECT A.num, A.used_name, A.used_date, A.used_money, X.returned_by, X.pro_num, COALESCE(P.project_name, A.event_tit) project_name
     FROM app_card_return X JOIN CARD_USED A ON A.num = X.card_use_num LEFT JOIN fone_project P ON P.pro_num = X.pro_num ORDER BY A.num`, [], c);
  return {
    title: "프로젝트에서 떼어 낸 법인카드 표시", tables: ["app_card_return"], head: ["번호", "사용처", "사용일", "사용 금액", "떼어 낸 프로젝트 번호", "떼어 낸 행사명", "떼어 낸 직원"],
    lines: list.map((r) => [String(r.num), ...text(r.used_name, r.used_date), moneyCell(r.used_money), ...project(r), textCell(person(r.returned_by))]),
  };
}

/** 다시 입력할 차례대로 묶는다: 휴일을 먼저 등록해야 연차를 다시 세지 않는다(docs/cutover-day.md) */
export async function wipeGroups(c: Db): Promise<Group[]> {
  const list = await personNames([], c);
  const names: Names = {
    person: (id) => list.get(nameKey(id ?? ""))?.label ?? (id ?? ""),
    project: (r) => { const { code, rest } = listCode(r.project_name); return [textCell(code), textCell(rest || (r.pro_num ? `삭제된 프로젝트(${r.pro_num})` : ""))]; },
  };
  return [await calendarGroup(c, names), ...(await leaveGroups(c, names)), ...(await reserveGroups(c, names)), ...(await projectGroups(c, names)), await accountGroup(c), ...(await paymentGroups(c, names)), await cardGroup(c, names)];
}

/** 지금 받으면 안 되는 까닭. 자료를 바꾸기 시작한 뒤에는 이미 지워진 것이 빠진 파일이 된다 */
export const exportBlock = (status: CutoverStatus | undefined): string =>
  status === "done" ? "전환이 끝나 받을 것이 없습니다." : status === "running" || status === "broken" ? "전환이 자료를 바꾸기 시작해 지금은 받을 수 없습니다. 전환 전에 받은 파일을 사용해 주세요." : "";

const WHAT = "전환하면 삭제될 입력";
/** 주소(route.ts)의 본문. 업체 계좌와 연차가 들어 있어 부르는 쪽이 관리팀인지 먼저 본다(session.requireAdminTeam). 받을 때마다 「열람」으로 남긴다 */
export async function wipeExportReply(req: Request, me: Member): Promise<Response> {
  const stop = exportBlock((await getCutover())?.status);
  const groups = stop ? [] : await snapshot(wipeGroups);
  const full = groups.filter((g) => g.lines.length || g.note), n = groups.reduce((s, g) => s + g.lines.length, 0);
  const lines = full.flatMap((g, i) => [...(i ? [[]] : []), [textCell(g.title), cases(g.lines.length), ...(g.note ? [textCell(g.note)] : [])], ...(g.lines.length ? [g.head, ...g.lines] : [])]);
  return csvFile(req, WHAT, stop || (n ? "" : "받을 입력이 없습니다."), lines, async () =>
    (await auditView(me, { kind: "setting", title: WHAT, note: `엑셀로 받기 ${cases(n)}`, each: true })) ? null : NOT_LOGGED);
}

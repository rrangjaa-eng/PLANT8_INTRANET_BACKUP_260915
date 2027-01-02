/**
 * 전환 전후에 사람이 정하거나 할 일의 목록 한 곳. 문서(docs/cutover-day.md 맨 앞 표)와 같은지는 tests/cutover-todo.test.ts 가 본다.
 * 흩어져 있던 것을 여기로 모았다: 운영 문서 맨 끝의 「정할 것」, 이상 자료 정리, 직원 메일.
 * 시스템이 셀 수 있는 것은 count 로 센다: 남은 건수가 0 이면 끝난 것이다. 셀 수 없는 것은 사람이 문서의 표에 표시한다.
 * 이상 자료는 예전 인트라넷에서 온 것만 센다(고칠 곳이 예전 인트라넷이고, 새 인트라넷에만 있는 시험 자료는 전환 때 삭제된다).
 * 전환이 끝나면 쓸 일이 없다(docs/after-cutover-cleanup.md).
 */
import "server-only";
import { getCutover, getSyncState, syncHealth, syncPaceOf } from "./cutover";
import { addDaysIso, kstTodayIso, parseYmd, splitProjectDate, toIso } from "./dates";
import { one, rows } from "./db";
import { awsSql } from "./origin";
import { listCode } from "./projectCode";
import { accountMismatch, unregisteredCompanies } from "./repo/accounts";
import { companyNow } from "./repo/paymentPartner";
import { activeSql, teamNameSql } from "./roleSql";
import { cardLineSql, paymentStageSql, payStatusKindSql } from "./rules";
import { yesSql } from "./flags";
import { getSettings } from "./settings";

export type TodoWho = "대표" | "관리팀" | "시스템 담당";
export type TodoBy = "전환 30일 전" | "전환 7일 전" | "전환한 날" | "전환 직후";
/** 전환한 뒤에 하는 일인가. 전환 화면은 전환 전에는 전환 전에 할 일만, 전환 뒤에는 이것만 보인다 */
export const afterCut = (t: { by: TodoBy }) => t.by === "전환한 날" || t.by === "전환 직후";
export type Todo = { what: string; who: TodoWho; by: TodoBy; /** 남은 건수. 없으면 사람이 확인한다 */ count?: () => Promise<number> };

/** 등록한 지 이만큼 지났는데 결재가 끝나지 않은 페이먼트를 묵은 것으로 본다 */
export const STALE_PAY_DAYS = 60;

const n = async (sql: string, params: unknown[] = []) => Number((await one<{ n: number }>(sql, params))?.n ?? 0);
const PAY = awsSql("QUOTATION_PAYMENT", "A.num"), LINE = awsSql("QUOTATION_LINE", "L.num"), PRO = awsSql("fone_project", "P.pro_num");
const stage = paymentStageSql("A.");

/** 계좌가 업체 등록과 다른 페이먼트. 승인이 끝난 것은 이미 지급했으므로 세지 않는다. 업체 등록에 없는 업체는 따로 센다 */
async function accountDiffers(): Promise<number> {
  const pays = await rows<{ num: number; com_name: string | null; pay_account: string | null }>(`SELECT A.num, A.com_name, A.pay_account FROM QUOTATION_PAYMENT A WHERE ${PAY} AND NOT ${stage.done}`);
  // 견주는 것(accountMismatch)과 같이 지금 업체명으로 거른다: 적힌 이름으로 거르면 업체명을 바꾼 업체가 등록에 없는 것으로 빠진다
  const now = await companyNow(pays), gone = new Set(await unregisteredCompanies([...now.values()]));
  return (await accountMismatch(pays.filter((p) => !gone.has(now.get(Number(p.num))!)))).size;
}
async function stalePays(): Promise<number> {
  const before = addDaysIso(kstTodayIso(), -STALE_PAY_DAYS);
  const list = await rows<{ app_date: string | null }>(`SELECT A.app_date FROM QUOTATION_PAYMENT A WHERE ${PAY} AND ${stage.open}`);
  return list.filter((p) => { const d = toIso((p.app_date ?? "").slice(0, 10)); return !!d && d < before; }).length;
}
async function sameCodes(): Promise<number> {
  const seen = new Map<string, number>();
  for (const p of await rows<{ project_name: string | null }>(`SELECT P.project_name FROM fone_project P WHERE ${PRO}`)) {
    const { code } = listCode(p.project_name);
    if (code) seen.set(code, (seen.get(code) ?? 0) + 1);
  }
  return [...seen.values()].filter((x) => x > 1).reduce((s, x) => s + x, 0);
}
async function noEventDate(): Promise<number> {
  const list = await rows<{ project_date: string | null }>(`SELECT P.project_date FROM fone_project P WHERE ${PRO}`);
  return list.filter((p) => !parseYmd(splitProjectDate(p.project_date).start)).length;
}
async function unknownCompanies(): Promise<number> {
  const list = await rows<{ c: string; n: number }>(`SELECT ${teamNameSql("L.quo_company")} c, COUNT(*) n FROM QUOTATION_LINE L WHERE ${LINE} AND NOT ${cardLineSql("L.")} AND ${teamNameSql("L.quo_company")} <> '' GROUP BY c`);
  const gone = new Set(await unregisteredCompanies(list.map((x) => x.c)));
  return list.filter((x) => gone.has(x.c)).reduce((s, x) => s + Number(x.n), 0);
}

/** 끝낼 날이 빠른 것부터, 같은 날이면 돈에 닿는 것부터 */
export const CUTOVER_TODO: Todo[] = [
  { what: "GCP 요금 경보 켜기", who: "시스템 담당", by: "전환 30일 전" },
  { what: "자동 가져오기가 실패 없이 도는지 확인", who: "시스템 담당", by: "전환 7일 전", count: async () => {
    const [cut, st, h] = await Promise.all([getCutover(), getSyncState(), syncHealth()]), { state } = syncPaceOf(cut, st, h);
    return state === "ok" || state === "running" ? 0 : 1;
  } },
  { what: "등록 계좌와 다른 페이먼트 확인", who: "관리팀", by: "전환 7일 전", count: accountDiffers },
  { what: `등록한 지 ${STALE_PAY_DAYS}일이 지난 결재 중 페이먼트 확인`, who: "관리팀", by: "전환 7일 전", count: stalePays },
  { what: "반려했는데 앞 승인이 남은 페이먼트 확인", who: "관리팀", by: "전환 7일 전", count: () =>
    n(`SELECT COUNT(*) n FROM QUOTATION_PAYMENT A WHERE ${PAY} AND ${payStatusKindSql("A.PAY_STATUS")} = 'R' AND (${["REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"].map((c) => yesSql(`A.${c}`)).join(" OR ")})`) },
  { what: "번호가 겹치는 프로젝트 확인", who: "관리팀", by: "전환 7일 전", count: sameCodes },
  { what: "행사일 없는 프로젝트 확인", who: "관리팀", by: "전환 7일 전", count: noEventDate },
  { what: "프로젝트가 없는 견적 항목 확인", who: "관리팀", by: "전환 7일 전", count: () => n(`SELECT COUNT(*) n FROM QUOTATION_LINE L LEFT JOIN fone_project P ON P.pro_num = L.pro_num WHERE ${LINE} AND P.pro_num IS NULL`) },
  { what: "업체 등록에 없는 업체의 견적 항목 확인", who: "관리팀", by: "전환 7일 전", count: unknownCompanies },
  { what: "새해에 목록이 처음 보이는 연도 확인", who: "관리팀", by: "전환 7일 전" },
  // 예전 인트라넷에는 메일이 없어, 전환 전에 새 인트라넷에만 입력한 것은 전환 때 예전 것으로 바뀐다
  { what: "직원 메일 입력", who: "관리팀", by: "전환한 날", count: () => n(`SELECT COUNT(*) n FROM fone_member M WHERE ${activeSql("M.")} AND ${teamNameSql("M.neo_mail")} = ''`) },
  { what: "인트라넷 주소 입력", who: "관리팀", by: "전환한 날", count: async () => ((await getSettings()).siteUrl ? 0 : 1) },
  // 전환 전에는 예전 인트라넷에 원본이 있다(사용자 결정 2027-01-02)
  { what: "관리팀 구글 드라이브에 백업 연결", who: "시스템 담당", by: "전환 직후" },
];

export type TodoState = Omit<Todo, "count"> & { /** 남은 건수. null = 사람이 확인 */ left: number | null };
/** 전환 전(after 없음)이나 뒤에 할 것 가운데 지금 남은 것을 센다. 차례로 센다(한꺼번에 세면 연결을 여럿 잡는다) */
export async function cutoverTodo(after: boolean): Promise<TodoState[]> {
  const out: TodoState[] = [];
  for (const { count, ...t } of CUTOVER_TODO.filter((t) => afterCut(t) === after)) out.push({ ...t, left: count ? await count() : null });
  return out;
}

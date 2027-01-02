/** 프로젝트 목록 「엑셀로 받기」: 화면과 같은 검색 조건·차례·열람 범위로, 화면에 보이는 칸을 */
import { requireUser } from "@/lib/session";
import { projectDateText } from "@/lib/dates";
import { yes } from "@/lib/flags";
import { billedTotalOf } from "@/lib/invoices";
import { LIST_ALL, listReply, moneyOf, queryOf, rateOf, textOf } from "@/lib/listFile";
import { projectQuery } from "@/lib/listQuery";
import { listCode, shownName } from "@/lib/projectCode";
import { personNames } from "@/lib/repo/members";
import { listProjects, PROJECT_SORT } from "@/lib/repo/projects";
import { deptLabel, nameKey, teamName } from "@/lib/roles";
import { rateText } from "@/lib/rules";
import { parseSort } from "@/lib/sort";
import type { XlsxCol } from "@/lib/xlsx";

export const dynamic = "force-dynamic";
const COLS: XlsxCol[] = [
  { name: "번호", kind: "c" }, { name: "클라이언트", kind: "l" }, { name: "담당자(클라이언트)", kind: "c" }, { name: "행사일", kind: "c" }, { name: "행사명", kind: "l" }, { name: "PO번호", kind: "c" },
  { name: "국", kind: "c" }, { name: "팀", kind: "c" }, { name: "등록자", kind: "c" },
  { name: "계산서", kind: "money" }, { name: "사전견적", kind: "money" }, { name: "견적금액", kind: "money" }, { name: "실행금액", kind: "money" }, { name: "수익률", kind: "rate" },
  { name: "담당자 승인", kind: "c" }, { name: "팀장 승인", kind: "c" }, { name: "관리팀 승인", kind: "c" }, { name: "대표 승인", kind: "c" },
];
const at = (name: string) => COLS.findIndex((c) => c.name === name);
const flag = (v: string | null) => (yes(v) ? "승인" : "미승인");

export async function GET(req: Request) {
  const me = await requireUser();
  const q = queryOf(req);
  const { list } = await listProjects(projectQuery(me, q).f, me, 0, LIST_ALL, parseSort(q, PROJECT_SORT));
  const people = await personNames(list.map((p) => p.writeid));
  const rows = list.map((p) => [
    textOf(listCode(p.project_name).code), textOf(p.client_kor), textOf(p.client_name), textOf(projectDateText(p.project_date)), textOf(shownName(p.project_name)), textOf(p.po_number),
    textOf(deptLabel(p.subteam)), textOf(teamName(p.subteam)), textOf(people.get(nameKey(p.writeid))?.name),
    moneyOf(billedTotalOf(p)), moneyOf(Number(p.project_quotation ?? 0)), moneyOf(p.expect_total), moneyOf(p.execute_total), rateOf(rateText(Number(p.expect_total), Number(p.execute_total))),
    flag(p.confirm_manager), flag(p.confirm_kuckjang), flag(p.confirm_admin), flag(p.confirm_ceo),
  ]);
  const sum = (k: "expect_total" | "execute_total") => list.reduce((n, p) => n + Number(p[k]), 0);
  return listReply(req, "프로젝트", COLS, rows, { rate: { at: at("수익률"), of: [at("견적금액"), at("실행금액")], value: rateOf(rateText(sum("expect_total"), sum("execute_total"))) } });
}

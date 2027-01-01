/** 프로젝트 목록 「엑셀로 받기」: 화면과 같은 검색 조건·차례·열람 범위로, 화면에 보이는 칸을 */
import { requireUser } from "@/lib/session";
import { projectDateText } from "@/lib/dates";
import { yes } from "@/lib/flags";
import { billedTotalOf } from "@/lib/invoices";
import { CSV_ALL, csvReply, moneyCell, queryOf, textCell } from "@/lib/listCsv";
import { projectQuery } from "@/lib/listQuery";
import { listCode, shownName } from "@/lib/projectCode";
import { personNames } from "@/lib/repo/members";
import { listProjects, PROJECT_SORT } from "@/lib/repo/projects";
import { deptLabel, nameKey, teamName } from "@/lib/roles";
import { rateText } from "@/lib/rules";
import { parseSort } from "@/lib/sort";

export const dynamic = "force-dynamic";
const HEAD = ["번호", "클라이언트", "담당자(클라이언트)", "행사일", "행사명", "PO번호", "국", "팀", "등록자", "계산서", "사전견적", "견적금액", "실행금액", "수익률", "담당자 승인", "팀장 승인", "관리팀 승인", "대표 승인"];
const flag = (v: string | null) => (yes(v) ? "승인" : "미승인");

export async function GET(req: Request) {
  const me = await requireUser();
  const q = queryOf(req);
  const { list } = await listProjects(projectQuery(me, q).f, me, 0, CSV_ALL, parseSort(q, PROJECT_SORT));
  const people = await personNames(list.map((p) => p.writeid));
  const lines = list.map((p) => [
    textCell(listCode(p.project_name).code), textCell(p.client_kor), textCell(p.client_name), textCell(projectDateText(p.project_date)), textCell(shownName(p.project_name)), textCell(p.po_number),
    textCell(deptLabel(p.subteam)), textCell(teamName(p.subteam)), textCell(people.get(nameKey(p.writeid))?.name),
    moneyCell(billedTotalOf(p)), moneyCell(Number(p.project_quotation ?? 0)), moneyCell(p.expect_total), moneyCell(p.execute_total), rateText(Number(p.expect_total), Number(p.execute_total)),
    flag(p.confirm_manager), flag(p.confirm_kuckjang), flag(p.confirm_admin), flag(p.confirm_ceo),
  ]);
  return csvReply(req, "프로젝트", HEAD, lines);
}

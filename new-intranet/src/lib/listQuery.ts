import { kstYear } from "./dates";
import { idOf, type sp } from "./form";
import { isAdminTeam, isCeo, roleOf, type Member } from "./roles";
import { firstYear } from "./settingsRules";
import type { PaymentFilter } from "./repo/payments";
import type { ProjectFilter } from "./repo/projects";

/** 목록 화면의 주소를 검색 조건으로. 화면과 「엑셀로 받기」가 같은 조건을 쓰도록 여기 한 곳에서 읽는다 */
type Query = ReturnType<typeof sp>;

export function projectQuery(me: Member, q: Query) {
  // 「결재 대기」 탭: 결재 대기 화면의 프로젝트와 같은 건을 목록 표로 본다. 승인하는 사람(팀장·관리팀·대표)에게만 있다
  const approver = isAdminTeam(me) || isCeo(me) || roleOf(me).level === "leader";
  const turn = approver && q.view === "turn";
  const f: ProjectFilter = {
    // 주소에 연도가 없으면 처음 화면(올해 + 미완료 건), "전체"는 all.
    // 행사일 기간을 넣었으면 연도 칸과 상관없이 모든 해에서 찾는다. 연도 칸도 「전체」로 보여 준다
    gyear: q.start_date || q.end_date ? "all" : q.gyear === undefined ? (turn || q.client_id ? "all" : firstYear(kstYear())) : q.gyear === "" ? "all" : q.gyear,
    subteam: q.subteam,
    client: q.client,
    client_id: q.client_id,
    writer: q.writer,
    search: q.search,
    po_number: q.po_number,
    invoice: q.invoice,
    confirm: q.confirm,
    start_date: q.start_date,
    end_date: q.end_date,
    awaitsMe: turn || undefined,
    any: q.any,
  };
  return { f, turn, approver };
}

export function paymentQuery(q: Query) {
  // 「결재 대기」 탭: 결재 대기 화면에 모이는 것과 같은 건을 목록 표로 본다
  const turn = q.view === "turn";
  const f: PaymentFilter = {
    // 주소에 연도가 없으면 처음 화면(한 프로젝트만 볼 때는 전체), "전체"는 all. 지급예정일 기간을 넣었으면 연도 칸과 상관없이 찾는다
    // P.NO로 찾을 때는 연도 칸과 상관없이 모든 해에서 찾는다. 연도 칸도 「전체」로 보여 준다
    gyear: q.search || q.due_from || q.due_to ? "all" : q.gyear === undefined ? (turn || idOf(q.pro_num) || q.company ? "all" : firstYear(kstYear())) : q.gyear === "" ? "all" : q.gyear,
    subteam: q.subteam,
    partner: q.partner,
    company: q.company,
    writer: q.writer,
    search: q.search,
    project: q.project,
    pro_num: idOf(q.pro_num) ? String(idOf(q.pro_num)) : undefined,
    confirm: q.confirm,
    money: q.money,
    myTurn: turn || undefined,
    any: q.any,
    due_from: q.due_from,
    due_to: q.due_to,
  };
  return { f, turn };
}

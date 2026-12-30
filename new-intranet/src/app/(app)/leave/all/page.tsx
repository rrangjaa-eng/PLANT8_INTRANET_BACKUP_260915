import Link from "next/link";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstYear } from "@/lib/dates";
import { idOf, qs, sp } from "@/lib/form";
import { isLeaveKind, kindLabel, LEAVE_KINDS, type LeaveKind } from "@/lib/leaveRules";
import { choiceOf, isAdminTeam, isCeo, teamChoices, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { leaveYears, listLeaves, type LeaveRequest } from "@/lib/repo/leave";
import { listMembers } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { LeaveClosed, LeaveTabs } from "../parts";
import { RequestTable } from "../RequestTable";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "전체 신청" };

const STATUS: LeaveRequest["status"][] = ["대기", "승인", "반려", "취소"];

/** 모든 직원의 연차·휴가 신청(대표·관리팀). 메모와 시작한 뒤의 취소는 관리팀만 한다 */
export default async function LeaveAllPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireMgmt();
  const st = await getSettings();
  if (!st.leaveOn) return <LeaveClosed me={me} />;
  const q = sp(await searchParams);
  return snapshot(() => view(me, st.teams, q));
}

async function view(me: Member, order: readonly string[], q: Record<string, string>) {
  const now = kstYear(), admin = isAdminTeam(me);
  const [years, members] = await Promise.all([leaveYears(), listMembers()]);
  const year = q.year === "all" ? 0 : idOf(q.year) || now;
  const teams = teamChoices(order, [...members.map((m) => m.neo_subteam), q.team]), team = choiceOf(teams, q.team);
  const kind = isLeaveKind(q.kind ?? "") ? (q.kind as LeaveKind) : undefined, status = STATUS.find((s) => s === q.status);
  const list = await listLeaves({ year: year || undefined, team: team || undefined, kind, status });
  const at = (memo?: string) => "/leave/all" + qs({ year: q.year, team, kind, status, memo });
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {!isCeo(me) && <div className="row-actions"><Link className="btn primary" href="/leave?new=1">연차·휴가 신청</Link></div>}
      </div>
      <LeaveTabs me={me} at="/leave/all" />
      <Flash q={q} />
      <form className="panel filters one" method="get">
        <label>연도<select name="year" defaultValue={year || "all"}><option value="all">전체</option>{[...new Set([now, year || now, ...years])].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y}년</option>)}</select></label>
        <label>팀<select name="team" defaultValue={team}><option value="">전체</option>{teams.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label>구분<select name="kind" defaultValue={kind ?? ""}><option value="">전체</option>{(Object.keys(LEAVE_KINDS) as LeaveKind[]).map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></label>
        <label>상태<select name="status" defaultValue={status ?? ""}><option value="">전체</option>{STATUS.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/leave/all">초기화</Link>
        <span className="f-count"><b>{list.length}건</b></span>
      </form>
      <p className="muted f-count-m">{list.length}건</p>
      <RequestTable list={list} me={me} who edit={admin} memo={admin} at={at} open={q.memo} />
    </div>
  );
}

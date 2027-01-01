import Link from "next/link";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstYear } from "@/lib/dates";
import { idOf, qs, sp } from "@/lib/form";
import { isLeaveKind, kindLabel, LEAVE_KINDS, type LeaveKind } from "@/lib/leaveRules";
import { choiceOf, isAdminTeam, isCeo, teamChoices, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { leaveYears, listLeaves, ownShut, type LeaveRequest } from "@/lib/repo/leave";
import { listMembers } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { LeaveClosed, leadNames, LeaveTabs } from "../parts";
import { memoKey } from "../MemoEdit";
import { RequestTable } from "../RequestTable";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "전체 신청" };

/** 한 쪽에 보이는 신청 수 */
const PER = 50;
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
  const [years, members, shut] = await Promise.all([leaveYears(), listMembers(), ownShut(me, me.neo_id)]);
  const year = idOf(q.year);
  const teams = teamChoices(order, [...members.map((m) => m.neo_subteam), q.team]), team = choiceOf(teams, q.team);
  const kind = isLeaveKind(q.kind ?? "") ? (q.kind as LeaveKind) : undefined, status = STATUS.find((s) => s === q.status);
  const list = await listLeaves({ year: year || undefined, team: team || undefined, kind, status });
  const page = Math.min(Math.max(1, idOf(q.page)), Math.max(1, Math.ceil(list.length / PER)));
  const shown = list.slice((page - 1) * PER, page * PER), win = admin && shown.some((r) => memoKey("request", r.id) === q.memo);
  const params = { year: q.year ?? "", team, kind: kind ?? "", status: status ?? "" }, at = (memo?: string) => "/leave/all" + qs({ ...params, page: page > 1 ? page : "", memo });
  const tabs = await LeaveTabs({ me, at: "/leave/all" }), lead = await leadNames();
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {tabs}
        {!isCeo(me) && <div className="row-actions"><Link className="btn primary" href="/leave?new=1">연차·휴가 신청</Link></div>}
      </div>
      {!win && <Flash q={q} />}
      <form className="panel filters one" method="get">
        <label>연도<select name="year" defaultValue={year || ""}><option value="">전체</option>{[...new Set([now, year || now, ...years])].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y}년</option>)}</select></label>
        <label>팀<select name="team" defaultValue={team}><option value="">전체</option>{teams.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label>구분<select name="kind" defaultValue={kind ?? ""}><option value="">전체</option>{(Object.keys(LEAVE_KINDS) as LeaveKind[]).map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></label>
        <label>상태<select name="status" defaultValue={status ?? ""}><option value="">전체</option>{STATUS.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/leave/all">초기화</Link>
        <span className="f-count"><b>{list.length}건</b></span>
      </form>
      <p className="muted f-count-m">{list.length}건</p>
      <RequestTable list={shown} me={me} shut={shut} who edit={admin} memo={admin} at={at} q={q} lead={lead} />
      <Pager base="/leave/all" page={page} total={list.length} per={PER} params={params} />
    </div>
  );
}

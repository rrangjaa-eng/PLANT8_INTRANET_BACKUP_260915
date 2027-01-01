import { Fragment } from "react";
import Link from "next/link";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstTodayIso, yearOfDate } from "@/lib/dates";
import { qs, sp } from "@/lib/form";
import { daysText, type LeaveKind } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import { choiceOf, isAdminTeam, isCeo, roleOf, sameName, teamChoices, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { balance, bookVer, dueOf, LEAVE_CLOSED, leaveBooks, leftByEnd, listsLeave, needsStart, type LeaveBook } from "@/lib/repo/leave";
import { listMembers } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { ListCols } from "@/components/ListCols";
import { LeaveClosed, LeaveTabs } from "../parts";
import { GiveButton } from "./GiveButton";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원별 연차" };

const REST: LeaveKind[] = ["병가", "경조휴가", "기타휴가"];
/** 그해 승인된 휴가 사용일수 */
const restDays = (b: LeaveBook, kind: LeaveKind, year: number) => b.taken.reduce((n, t) => n + (t.kind === kind && t.status === "승인" && yearOfDate(t.day) === year ? t.q : 0), 0);

/** 직원별 연차(대표·관리팀). 입력은 관리팀만 하고, 메뉴를 열기 전에도 할 수 있다. 숫자는 모두 장부에서 다시 센다(repo/leave.balance) */
export default async function LeaveMembersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireMgmt();
  const st = await getSettings();
  if (!st.leaveOn && !isAdminTeam(me)) return <LeaveClosed me={me} />;
  const q = sp(await searchParams);
  return snapshot(() => view(me, st.teams, st.leaveOn, q));
}

async function view(me: Member, order: readonly string[], on: boolean, q: Record<string, string>) {
  const admin = isAdminTeam(me), today = kstTodayIso(), year = yearOfDate(today)!;
  const [members, bookOf] = await Promise.all([listMembers(), leaveBooks()]);
  const people = members.filter((m) => listsLeave(m, bookOf(m.neo_id)));
  const teams = teamChoices(order, [...people.map((m) => m.neo_subteam), q.team]), teamAt = (m: Member) => teams.findIndex((t) => sameName(t, roleOf(m).team));
  people.sort((a, b) => teamAt(a) - teamAt(b) || (a.neo_name ?? "").localeCompare(b.neo_name ?? "", "ko") || a.neo_no - b.neo_no);
  const team = choiceOf(teams, q.team), shown = team ? people.filter((m) => sameName(team, roleOf(m).team)) : people, tabs = await LeaveTabs({ me, at: "/leave/members" });
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {on && !isCeo(me) && <div className="row-actions"><Link className="btn primary" href="/leave?new=1">연차·휴가 신청</Link></div>}
      </div>
      {tabs}
      {!on && <p className="muted">{LEAVE_CLOSED}</p>}
      <Flash q={q} />
      <form className="panel filters one" method="get">
        <label>팀<select key={team} name="team" defaultValue={team}><option value="">전체</option>{teams.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/leave/members">초기화</Link>
        <span className="f-count"><b>{shown.length}명</b></span>
      </form>
      <p className="muted f-count-m">{shown.length}명</p>
      <div className="tbl-wrap m-cards">
        <table className="cols-leavepeople">
          <ListCols of="leavepeople" skip={admin ? [] : ["act"]} />
          <thead>
            <tr><th rowSpan={2}>이름</th><th rowSpan={2}>팀</th><th rowSpan={2}>입사일</th><th colSpan={4} className="grp">연차</th><th rowSpan={2}>사용 기한</th><th colSpan={3} className="grp">휴가 사용일수</th>{admin && <th rowSpan={2}><span className="sr">부여·조정</span></th>}</tr>
            <tr><th className="n">부여</th><th className="n">사용</th><th className="n">신청 중</th><th className="n">남은 연차</th><th className="n">병가(무급)</th><th className="n">경조</th><th className="n">기타</th></tr>
          </thead>
          <tbody>
            {shown.map((m) => {
              const b = bookOf(m.neo_id), has = !!b.hire_date, blank = needsStart(b), known = has && !blank, page = `/leave/members/${m.neo_no}`, s = balance(b, today), ends = leftByEnd(b, today);
              const due = blank ? [] : dueOf(b, today);
              return (
                <tr key={m.neo_no}>
                  <td className="name-cell m-title">{has || !admin ? <Link href={page}>{m.neo_name}</Link> : m.neo_name}</td>
                  <td data-l="팀">{roleOf(m).team}</td>
                  <td className="nowrap" data-l="입사일">{b.hire_date ? <>{dotDate(b.hire_date)}{blank && admin && <><br /><Link className="btn mini" href={page} aria-label={`${m.neo_name ?? ""} 남은 연차 입력`}>남은 연차 입력</Link></>}</> : admin && <Link className="btn mini" href={page} aria-label={`${m.neo_name ?? ""} 입사일 입력`}>입사일 입력</Link>}</td>
                  {([["부여", s.granted], ["사용", s.used], ["신청 중", s.waiting]] as const).map(([k, v]) => <td key={k} className="n" data-l={k}>{known && daysText(v)}</td>)}
                  <td className="n" data-l="남은 연차">{has && <b>{blank ? "입력 전" : daysText(s.left)}</b>}</td>
                  <td className="nowrap" data-l="사용 기한">{ends.map((e, i) => <Fragment key={e.to}>{i > 0 && <br />}{dotDate(e.to)}{ends.length > 1 && `까지 ${daysText(e.q)}`}</Fragment>)}</td>
                  {REST.map((k) => <td key={k} className="n" data-l={k === "병가" ? "병가(무급)" : k}>{daysText(restDays(b, k, year))}</td>)}
                  {admin && (
                    <td className="c m-full">
                      <span className="row-actions">
                        {due.length > 0 && <GiveButton m={m} due={due} ver={bookVer(b)} back={"/leave/members" + qs({ team })} mini />}
                        {has ? <Link className="btn mini" href={page} aria-label={`${m.neo_name ?? ""} 부여·조정`}>부여·조정</Link> : <button className="btn mini" type="button" disabled aria-label={`${m.neo_name ?? ""} 부여·조정`}>부여·조정</button>}
                      </span>
                    </td>
                  )}
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={admin ? 12 : 11} className="c muted">직원이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

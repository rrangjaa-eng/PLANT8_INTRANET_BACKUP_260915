import { Fragment } from "react";
import Link from "next/link";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstTodayIso } from "@/lib/dates";
import { sp } from "@/lib/form";
import { daysText, type LeaveKind } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import { canLogin, isAdminTeam, isCeo, roleOf, sameName, teamChoices, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { balance, dueOf, LEAVE_CLOSED, leaveBooks, leftByEnd, type LeaveBook } from "@/lib/repo/leave";
import { listMembers } from "@/lib/repo/members";
import { Flash } from "@/components/Flash";
import { LeaveClosed, LeaveTabs } from "../parts";
import { GiveButton } from "./GiveButton";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원별 연차" };

const REST: LeaveKind[] = ["병가", "경조휴가", "기타휴가"];
/** 그해 승인된 휴가 사용일수 */
const restDays = (b: LeaveBook, kind: LeaveKind, year: string) => b.taken.reduce((n, t) => n + (t.kind === kind && t.status === "승인" && t.day.startsWith(year) ? t.q : 0), 0);

/** 직원별 연차(대표·관리팀). 입력은 관리팀만 하고, 메뉴를 열기 전에도 할 수 있다. 숫자는 모두 장부에서 다시 센다(repo/leave.balance) */
export default async function LeaveMembersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireMgmt();
  const st = await getSettings();
  if (!st.leaveOn && !isAdminTeam(me)) return <LeaveClosed me={me} />;
  const q = sp(await searchParams);
  return snapshot(() => view(me, st.teams, st.leaveOn, q));
}

async function view(me: Member, order: readonly string[], on: boolean, q: Record<string, string>) {
  const admin = isAdminTeam(me), today = kstTodayIso(), year = today.slice(0, 4);
  const [members, bookOf] = await Promise.all([listMembers(), leaveBooks()]);
  const people = members.filter((m) => canLogin(m) && !isCeo(m));
  const teams = teamChoices(order, people.map((m) => m.neo_subteam)), teamAt = (m: Member) => teams.findIndex((t) => sameName(t, roleOf(m).team));
  people.sort((a, b) => teamAt(a) - teamAt(b) || (a.neo_name ?? "").localeCompare(b.neo_name ?? "", "ko") || a.neo_no - b.neo_no);
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {on && !isCeo(me) && <div className="row-actions"><Link className="btn primary" href="/leave?new=1">연차·휴가 신청</Link></div>}
      </div>
      <LeaveTabs me={me} at="/leave/members" />
      {!on && <p className="muted">{LEAVE_CLOSED}</p>}
      <Flash q={q} />
      <div className="tbl-wrap m-cards">
        <table>
          <thead>
            <tr><th rowSpan={2}>이름</th><th rowSpan={2}>팀</th><th rowSpan={2}>입사일</th><th colSpan={4} className="grp">연차</th><th rowSpan={2}>사용 기한</th><th colSpan={3} className="grp">휴가 사용일수</th>{admin && <th rowSpan={2}><span className="sr">부여·조정</span></th>}</tr>
            <tr><th className="n">부여</th><th className="n">사용</th><th className="n">신청 중</th><th className="n">남은 연차</th><th className="n">병가(무급)</th><th className="n">경조</th><th className="n">기타</th></tr>
          </thead>
          <tbody>
            {people.map((m) => {
              const b = bookOf(m.neo_id), has = !!b.hire_date, page = `/leave/members/${m.neo_no}`, s = balance(b, today), ends = leftByEnd(b, today);
              const due = b.start_date || b.lots.some((l) => l.kind === "부여") ? dueOf(b, today) : [];
              return (
                <tr key={m.neo_no}>
                  <td className="nowrap m-title">{has || !admin ? <Link href={page}>{m.neo_name}</Link> : m.neo_name}</td>
                  <td className="nowrap" data-l="팀">{roleOf(m).team}</td>
                  <td className="nowrap" data-l="입사일">{b.hire_date ? dotDate(b.hire_date) : admin && <Link className="btn mini" href={page}>입사일 입력</Link>}</td>
                  {([["부여", s.granted], ["사용", s.used], ["신청 중", s.waiting]] as const).map(([k, v]) => <td key={k} className="n" data-l={k}>{has && daysText(v)}</td>)}
                  <td className="n" data-l="남은 연차">{has && <b>{daysText(s.left)}</b>}</td>
                  <td className="nowrap" data-l="사용 기한">{ends.map((e, i) => <Fragment key={e.to}>{i > 0 && <br />}{dotDate(e.to)}{ends.length > 1 && `까지 ${daysText(e.q)}`}</Fragment>)}</td>
                  {REST.map((k) => <td key={k} className="n" data-l={k === "병가" ? "병가(무급)" : k}>{daysText(restDays(b, k, year))}</td>)}
                  {admin && (
                    <td className="c m-full">
                      <span className="row-actions">
                        {due.length > 0 && <GiveButton m={m} due={due} back="/leave/members" mini />}
                        {has ? <Link className="btn mini" href={page}>부여·조정</Link> : <button className="btn mini" type="button" disabled>부여·조정</button>}
                      </span>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

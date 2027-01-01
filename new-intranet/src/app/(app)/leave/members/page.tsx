import { Fragment } from "react";
import Link from "next/link";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstTodayIso, yearOfDate } from "@/lib/dates";
import { qs, sp } from "@/lib/form";
import { daysText, type LeaveKind } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import { canLogin, choiceOf, isAdminTeam, isCeo, roleOf, sameId, sameName, teamChoices, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { verJoin } from "@/lib/ver";
import { balance, balanceNextYear, bookVer, dueOf, LEAVE_CLOSED, leaveBooks, leftByEnd, listsLeave, needsStart, ownShut, type LeaveBook } from "@/lib/repo/leave";
import { listMembers } from "@/lib/repo/members";
import { grantsDue } from "@/lib/repo/todo";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { DateInput } from "@/components/DateInput";
import { FieldName } from "@/components/FieldName";
import { Flash } from "@/components/Flash";
import { ListCols } from "@/components/ListCols";
import { PickAll } from "@/components/Picks";
import { giveMany, saveStarts } from "../actions";
import { LeaveClosed, LeaveTabs } from "../parts";
import { FirstLeft } from "./FirstLeft";
import { GiveAllButton } from "./GiveAll";
import { GiveButton } from "./GiveButton";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원별 연차" };

type Person = { m: Member; b: LeaveBook };
/** 시작 입력(1-1 점검 31번): 입사일이나 남은 연차를 아직 입력하지 않은 직원을 한 표에서 입력하고 한 번에 저장한다. 이미 입력한 입사일은 직원 화면에서 고친다 */
function StartTable({ list, today }: { list: Person[]; today: string }) {
  return (
    <ActionForm action={saveStarts} data-keep="leave-starts" ver={verJoin(list.map(({ m, b }) => `${m.neo_no}|${bookVer(b)}`))}>
      <div className="panel">
        <div className="form-grid">
          <label><FieldName req>기준일</FieldName><DateInput name="start_date" required min={`${yearOfDate(today)}-01-01`} max={today} defaultValue={today} /></label>
          <div className="actions wide"><Link className="btn" href="/leave/members">취소</Link><button className="btn primary">저장</button></div>
        </div>
      </div>
      <div className="tbl-wrap m-cards mt12">
        <table>
          <thead><tr><th className="l">이름</th><th className="l">팀</th><th className="l">입사일</th><th className="l">남은 연차(일)</th><th className="l">첫해 매월분(일)</th></tr></thead>
          <tbody>
            {list.map(({ m, b }) => {
              const no = m.neo_no, name = m.neo_name ?? "", hire = b.hire_date ?? "";
              return (
                <tr key={no}>
                  <td className="l m-title">{name}<input type="hidden" name="_seen" value={`${no}|${bookVer(b)}`} /><input type="hidden" name={`was_${no}`} value={hire} /></td>
                  <td className="l" data-l="팀">{roleOf(m).team}</td>
                  <td className="l" data-l="입사일">{hire ? <>{dotDate(hire)}<input type="hidden" name={`hire_${no}`} value={hire} /></> : <DateInput name={`hire_${no}`} aria-label={`${name} 입사일`} min="1950-01-01" max="2099-12-31" />}</td>
                  <td className="l" data-l="남은 연차(일)"><input name={`left_${no}`} aria-label={`${name} 남은 연차(일)`} inputMode="decimal" maxLength={7} /></td>
                  <td className="l off-hide" data-l="첫해 매월분(일)"><FirstLeft no={no} name={name} hire={hire} today={today} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </ActionForm>
  );
}
/** 부여할 것이 있는 직원을 한 창에서 확인하고 한 번에 부여한다(1-1 점검 30번). 체크로 뺄 수 있다 */
function GiveWindow({ list, back, q }: { list: (Person & { due: ReturnType<typeof dueOf> })[]; back: string; q: Record<string, string> }) {
  return (
    <CalDialog title="연차 부여">
      <Flash q={q} />
      <ActionForm action={giveMany} data-keep="leave-give" ver={verJoin(list.map(({ m, b }) => `${m.neo_no}|${bookVer(b)}`))}>
        <input type="hidden" name="back" value={back} />
        <div className="tbl-wrap">
          <table>
            <thead><tr><th><PickAll n={list.length} /></th><th className="l">이름</th><th className="n">일수</th><th className="l">사용 기한</th></tr></thead>
            <tbody>
              {list.map(({ m, b, due }) => (
                <tr key={m.neo_no}>
                  <td className="c"><input type="checkbox" name="pick" value={m.neo_no} defaultChecked aria-label={`${m.neo_name ?? ""} 선택`} /><input type="hidden" name="_seen" value={`${m.neo_no}|${bookVer(b)}|${due.map((g) => g.key).join(",")}`} /></td>
                  <td className="l">{m.neo_name}</td>
                  <td className="n">{daysText(due.reduce((n, g) => n + g.q, 0))}</td>
                  <td className="l nowrap">{[...new Set(due.map((g) => g.to))].sort().map((to, i, all) => <Fragment key={to}>{i > 0 && <br />}{dotDate(to)}{all.length > 1 && `까지 ${daysText(due.reduce((n, g) => n + (g.to === to ? g.q : 0), 0))}`}</Fragment>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="actions"><Link className="btn" data-close href={back} scroll={false}>취소</Link><GiveAllButton n={list.length} /></div>
      </ActionForm>
    </CalDialog>
  );
}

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
  const home = "/leave/members" + qs({ team }), due = admin ? shown.map((m) => ({ m, b: bookOf(m.neo_id) })).filter((x) => grantsDue(x.m, x.b, today)).map((x) => ({ ...x, due: dueOf(x.b, today) })) : [];
  const shut = admin && (await ownShut(me, me.neo_id)), starts = admin ? shown.map((m) => ({ m, b: bookOf(m.neo_id) })).filter(({ m, b }) => canLogin(m) && (!b.hire_date || needsStart(b, today)) && !(shut && sameId(m.neo_id, me.neo_id))) : [];
  const start = !!q.start && starts.length > 0, give = !!q.give && !start && due.length > 0;
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {tabs}
        {((on && !isCeo(me)) || ((starts.length > 0 || due.length > 0) && !start)) && (
          <div className="row-actions">
            {!start && starts.length > 0 && <Link className="btn" href={"/leave/members" + qs({ team, start: 1 })}>시작 입력</Link>}
            {!start && due.length > 0 && <Link className="btn" href={"/leave/members" + qs({ team, give: 1 })} scroll={false}>{due.length}명 부여</Link>}
            {on && !isCeo(me) && <Link className="btn primary" href="/leave?new=1">연차·휴가 신청</Link>}
          </div>
        )}
      </div>
      {!on && <p className="muted">{LEAVE_CLOSED}</p>}
      {!give && <Flash q={q} />}
      {start ? <StartTable list={starts} today={today} /> : <>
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
              const b = bookOf(m.neo_id), has = !!b.hire_date, blank = needsStart(b, today), known = has && !blank, page = `/leave/members/${m.neo_no}`, s = balance(b, today), next = balanceNextYear(b, today), ends = leftByEnd(b, today);
              const mine = due.find((x) => x.m === m)?.due ?? [];
              return (
                <tr key={m.neo_no}>
                  <td className="name-cell m-title">{has || !admin ? <Link href={page}>{m.neo_name}</Link> : m.neo_name}</td>
                  <td data-l="팀">{roleOf(m).team}</td>
                  <td className="nowrap" data-l="입사일">{b.hire_date ? <>{dotDate(b.hire_date)}{blank && admin && <><br /><Link className="btn mini" href={page} aria-label={`${m.neo_name ?? ""} 남은 연차 입력`}>남은 연차 입력</Link></>}</> : admin && <Link className="btn mini" href={page} aria-label={`${m.neo_name ?? ""} 입사일 입력`}>입사일 입력</Link>}</td>
                  {([["부여", s.granted], ["사용", s.used], ["신청 중", s.waiting]] as const).map(([k, v]) => <td key={k} className="n" data-l={k}>{known && daysText(v)}{known && k === "신청 중" && next.waiting > 0 && <span className="sub">내년 {daysText(next.waiting)}</span>}</td>)}
                  <td className="n rest" data-l="남은 연차">{has && <b>{blank ? "입력 전" : daysText(s.left)}</b>}{known && next.used + next.waiting > 0 && <span className="sub">내년 {daysText(next.left)}</span>}</td>
                  <td className="nowrap" data-l="사용 기한">{ends.map((e, i) => <Fragment key={e.to}>{i > 0 && <br />}{dotDate(e.to)}{ends.length > 1 && `까지 ${daysText(e.q)}`}</Fragment>)}</td>
                  {REST.map((k) => <td key={k} className="n" data-l={k === "병가" ? "병가(무급)" : k}>{daysText(restDays(b, k, year))}</td>)}
                  {admin && (
                    <td className="c m-full">
                      <span className="row-actions">
                        {mine.length > 0 && <GiveButton m={m} due={mine} ver={bookVer(b)} back={home} mini />}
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
      </>}
      {give && <GiveWindow list={due} back={home} q={q} />}
    </div>
  );
}

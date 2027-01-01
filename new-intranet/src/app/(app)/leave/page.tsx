import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { Flash } from "@/components/Flash";
import { ListCols } from "@/components/ListCols";
import { Once } from "@/components/Once";
import { kstTodayIso, kstYear, parseYmd, yearOfDate } from "@/lib/dates";
import { snapshot } from "@/lib/db";
import { idOf, sp } from "@/lib/form";
import { balanceNext, balanceNow, daysText, isLeaveKind, kindLabel, LEAVE_KINDS, leaveSpan, settle, usesOf, type LeaveFacts, type LeaveKind } from "@/lib/leaveRules";
import { againHref, canAskAgain, dotDate, periodText } from "@/lib/leaveText";
import { getLeave, leaveBook, leaveFacts, leaveYears, listLeaves, NOT_GIVEN, notGiven, ownShut, type LeaveListed, type LeaveRequest, type LotRow } from "@/lib/repo/leave";
import { isCeo, sameId, type Member } from "@/lib/roles";
import { requireUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { askLeave } from "./actions";
import { canCancel, CancelLeave } from "./CancelLeave";
import { LeaveForm, type LeaveFirst } from "./LeaveForm";
import { PromoNotice } from "./PromoNotice";
import { KindText, LeaveClosed, leadNames, LeaveTabs, NextStats, SignText, StatusChip, usedOf, type LeadName } from "./parts";

export const metadata = { title: "연차" };

const RESTS = (Object.keys(LEAVE_KINDS) as LeaveKind[]).filter((k) => LEAVE_KINDS[k].group === "휴가");

/** 내 연차: 남은 연차, 휴가 사용일수, 신청 내역(처음에는 올해 것과 끝나지 않은 것, 연도를 고르면 그 해만), 부여 내역. 대표는 이 메뉴에서 신청하지 않아 직원별 연차로 간다 */
export default async function LeavePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  if (!(await getSettings()).leaveOn) return <LeaveClosed me={me} />;
  if (isCeo(me)) redirect("/leave/members");
  const q = sp(await searchParams), today = kstTodayIso(), thisYear = kstYear();
  const { facts, book, list, years, pick, year, lead, tabs, papers, shut, from } = await snapshot(async () => {
    const had = await leaveYears(me.neo_id), book = await leaveBook(me.neo_id);
    const years = [...new Set([thisYear, ...had, ...book.lots.map((l) => yearOfDate(l.from_date)!)])].sort((a, b) => b - a);
    const pick = years.includes(Number(q.year)) ? Number(q.year) : 0, year = pick || thisYear;
    return { book, years, pick, year, facts: await leaveFacts(me.neo_id), list: await listLeaves({ neo_id: me.neo_id, year, open: pick ? undefined : today }), lead: await leadNames(), tabs: await LeaveTabs({ me, at: "/leave" }), papers: await PromoNotice({ me }), shut: await ownShut(me, me.neo_id), from: idOf(q.from) ? await getLeave(idOf(q.from)) : undefined };
  });
  const back = `/leave${pick ? `?year=${pick}` : ""}`, ask = `/leave?${pick ? `year=${pick}&` : ""}new=1`;
  const rested = (k: LeaveKind) => facts.taken.filter((t) => t.kind === k && t.status === "승인" && t.day.startsWith(`${thisYear}-`)).reduce((n, t) => n + t.q, 0);
  const lots = book.lots.filter((l) => l.from_date <= `${year}-12-31` && l.to_date >= `${year}-01-01`).sort((a, b) => b.from_date.localeCompare(a.from_date) || b.id - a.id);
  const waits = notGiven(book, today).filter((g) => g.from <= `${year}-12-31` && g.to >= `${year}-01-01`);
  return (
    <div className="m-page">
      <div className="head">
        <h1>연차</h1>
        {tabs}
        <div className="row-actions"><Link className="btn primary" href={ask} scroll={false}>연차·휴가 신청</Link></div>
      </div>
      {q.new !== "1" && <Flash q={q} />}
      {papers}
      <Summary facts={facts} today={today} />
      <div className="stats">
        <b>휴가 사용일수</b>
        {RESTS.map((k) => <span key={k} className="stat"><span>{kindLabel(k)}</span><b>{daysText(rested(k))}</b></span>)}
      </div>

      <div className="head">
        <h2>신청 내역</h2>
        <form className="inline" method="get">
          <select key={pick} name="year" aria-label="연도" defaultValue={pick || ""}><option value="">올해·진행 중</option>{years.map((y) => <option key={y} value={y}>{y}년</option>)}</select>
          <button className="btn" type="submit">검색</button>
        </form>
      </div>
      <div className="tbl-wrap m-cards">
        <table className="cols-myleave">
          <ListCols of="myleave" />
          <thead><tr><th>기간</th><th>구분</th><th className="n">사용 연차</th><th className="n">사용 휴가</th><th className="l">사유</th><th>상태</th><th className="l">결재</th><th><span className="sr">취소·신청서</span></th></tr></thead>
          <tbody>
            {list.map((r) => <Row key={r.id} r={r} again={canAskAgain(r, list, today)} me={me} shut={shut} back={back} lead={lead} />)}
            {!list.length && <tr><td colSpan={8} className="c muted">신청 내역이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>부여 내역</h2>
      <div className="tbl-wrap m-cards">
        <table className="cols-lots">
          <ListCols of="lots" />
          <thead><tr><th>부여일</th><th className="l">구분</th><th className="n">일수</th><th>사용 기한</th></tr></thead>
          <tbody>
            {waits.map((g) => (
              <tr key={g.key}>
                <td data-l="부여일">{dotDate(g.from)}</td>
                <td className="m-title wrap">{g.name}<span className="sub">{NOT_GIVEN}</span></td>
                <td className="n" data-l="일수">{daysText(g.q)}</td>
                <td data-l="사용 기한">{dotDate(g.to)}</td>
              </tr>
            ))}
            {lots.map((l) => (
              <tr key={l.id}>
                <td data-l="부여일">{dotDate(l.from_date)}</td>
                <td className="m-title wrap">{lotName(l)}{l.kind !== "부여" && l.reason && <span className="sub">{l.reason}</span>}</td>
                <td className="n" data-l="일수">{l.kind === "공제" && "-"}{daysText(l.q)}</td>
                <td data-l="사용 기한">{l.kind === "공제" ? "-" : dotDate(l.to_date)}</td>
              </tr>
            ))}
            {!lots.length && !waits.length && <tr><td colSpan={4} className="c muted">부여 내역이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      {q.new === "1" && (
        <CalDialog title="연차·휴가 신청">
          <Flash q={q} />
          <ActionForm action={askLeave} className="cal-form">
            <Once />
            <LeaveForm key={`${q.start}${q.end}${q.kind}${q.from}`} facts={facts} today={today} back={back} first={from && sameId(from.neo_id, me.neo_id) ? againOf(from, today) : firstOf(q, today)} />
          </ActionForm>
        </CalDialog>
      )}
    </div>
  );
}

/** 신청할 수 있는 날짜이면 그대로, 아니면 빈 글 */
const askable = (today: string) => { const { min, max } = leaveSpan(today); return (v: string | undefined) => (v && parseYmd(v) && min <= v && v <= max ? v : ""); };
/** 「다시 신청」(lib/leaveText againHref): 반려·취소된 내 신청의 구분·날짜·시각·사유. 병가로 신청해 연차에서 빠진 것도 병가다 */
function againOf(r: LeaveRequest, today: string): LeaveFirst | undefined {
  const day = askable(today), start = day(r.start_date), end = day(r.end_date);
  return start && end ? { kind: r.sick ? "병가" : r.kind, start, end: end === start ? "" : end, time: r.start_time ?? undefined, reason: r.reason } : undefined;
}
/** 「이 날짜로 신청」(lib/leavePromo askHref)의 날짜와 구분. 신청할 수 있는 날짜가 아니면 빈 창이다 */
function firstOf(q: Record<string, string>, today: string): LeaveFirst | undefined {
  const day = askable(today);
  const start = day(q.start), end = day(q.end);
  return start && end >= start ? { start, end: end === start ? "" : end, kind: isLeaveKind(q.kind ?? "") ? (q.kind as LeaveKind) : "연차" } : undefined;
}
const lotName = (l: LotRow) => (l.kind === "부여" ? l.reason : l.kind === "시작" ? "시작할 때 남은 연차" : l.kind);

/** 내년 남은 연차는 내년 연차를 이미 신청한 직원에게만 보인다 */
function Summary({ facts, today }: { facts: LeaveFacts; today: string }) {
  const b = balanceNow(facts, today), next = balanceNext(facts, today), { left } = settle(facts.lots, [...facts.cuts, ...usesOf(facts.taken)]);
  const until = new Map<string, number>();
  for (const l of facts.lots) if (l.from <= today && today <= l.to && left.get(l.id)!) until.set(l.to, (until.get(l.to) ?? 0) + left.get(l.id)!);
  const ends = [...until].sort(([x], [y]) => x.localeCompare(y)), days = (n: number) => (facts.hired && facts.ready ? daysText(n) : "-");
  return (
    <div className="stats">
      <span className="stat"><span>남은 연차</span><b className="key">{facts.hired && !facts.ready ? "입력 전" : days(b.left)}</b></span>
      <span className="stat"><span>부여</span><b>{days(b.granted)}</b></span>
      <span className="stat"><span>사용</span><b>{days(b.used)}</b></span>
      <span className="stat"><span>신청 중</span><b>{days(b.waiting)}</b></span>
      <span className="stat"><span>사용 기한</span><b>{ends.map(([to, n]) => (ends.length < 2 ? dotDate(to) : `${dotDate(to)}까지 ${daysText(n)}`)).join(", ") || "-"}</b></span>
      <NextStats next={next} />
    </div>
  );
}

function Row({ r, again, me, shut, back, lead }: { r: LeaveListed; /** 다시 신청할 수 있음 */ again: boolean; me: Member; shut: boolean; back: string; lead: LeadName }) {
  const used = usedOf(r), out = r.status === "승인";
  return (
    <tr>
      <td className="m-title"><Link href={`/leave/${r.id}`}>{periodText(r.start_date, r.end_date)}</Link></td>
      <td data-l="구분"><KindText r={r} />{!!r.late && <span className="sub">사후 신청</span>}</td>
      <td className="n" data-l="사용 연차">{used.leave}</td>
      <td className="n" data-l="사용 휴가">{used.rest}</td>
      <td className="wrap" data-l="사유">{r.reason}</td>
      <td data-l="상태"><StatusChip r={r} />{r.end_reason && <span className="sub">{r.end_reason}</span>}</td>
      <td className="l" data-l="결재"><SignText r={r} lead={lead} /></td>
      <td className="c m-step m-first">
        {(out || again || canCancel(me, r, shut)) && (
          <div className="row-actions tight">
            <CancelLeave r={r} me={me} shut={shut} back={back} />
            {again && <Link className="btn mini" href={againHref(r)} scroll={false}>다시 신청<span className="sr"> {periodText(r.start_date, r.end_date)}</span></Link>}
            {out && <Link className="btn mini" href={`/leave/${r.id}`} aria-label={`${periodText(r.start_date, r.end_date)} 신청서`}>신청서</Link>}
          </div>
        )}
      </td>
    </tr>
  );
}

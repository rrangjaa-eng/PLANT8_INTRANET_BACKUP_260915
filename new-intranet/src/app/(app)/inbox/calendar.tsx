import Link from "next/link";
import { Fragment, type CSSProperties } from "react";
import type { Member } from "@/lib/roles";
import { isMgmt } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { snapshot } from "@/lib/db";
import { DATE_RANGE, kstTodayIso, showDate, yearOfDate } from "@/lib/dates";
import { idOf } from "@/lib/form";
import { listCode } from "@/lib/projectCode";
import { holidaysOf, weekday } from "@/lib/holidays";
import { CAL_LANES, CAL_VIEWS, calKinds, calMove, calQuery, calShow, clockHours, editsEvent, hiddenOn, onClock, placeDay, placeWeek, teamsShown, teamTone, timeOnDay, WEEK_LANES, weekOf, weeksOf, withNeed, ymOf, type CalView } from "@/lib/calendarRules";
import { CAL_PATH, calVer, eventProjects, getCalProject, getEvent, linkedProject, listCalendar, memberVer, noEvent, PRO_GONE, type CalEvent, type CalItem, type CalProject } from "@/lib/repo/calendar";
import { memberNames, memberPicks } from "@/lib/repo/eventExtra";
import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { CalDialog } from "@/components/CalDialog";
import { DelButton } from "@/components/DelButton";
import { Flash } from "@/components/Flash";
import { LinkWait } from "@/components/LinkWait";
import { Once } from "@/components/Once";
import { MemberPick } from "@/components/MemberPick";
import { EventDates } from "@/components/ProjectPairs";
import { ProjectPick } from "@/components/ProjectPick";
import { FieldName } from "@/components/FieldName";
import { askOff, removeEvent, saveEvent, saveProjectMembers } from "./actions";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
type Linked = { num: number; label: string; see: boolean } | null;
type Win = { ev: CalEvent | null; projects: { value: string; label: string }[]; linked: Linked; picks: Awaited<ReturnType<typeof memberPicks>>; names: string } | null;
type ProWinData = { p: CalProject; picks: Awaited<ReturnType<typeof memberPicks>>; names: string } | null;

/**
 * 「결재·일정」의 캘린더(12-30 사용자 요청): 행사일은 프로젝트에서, 연차·재택은 신청에서 바로 읽고, 직접 추가한 일정·공지·휴일을 함께 그린다. 날짜와 「오늘」은 한국 시간이다.
 * 창은 주소로 연다: &add=1 추가, &open=번호 일정 보기·수정, &pro=번호 행사 보기와 참여 직원. 볼 수 없는 것의 번호면 없는 것과 같다.
 */
export async function CalendarTab({ me, q }: { me: Member; q: Record<string, string> }) {
  const { teams } = await getSettings();
  const today = kstTodayIso(), show = calShow(q, today), { view } = show, ym = ymOf(show.day);
  const weeks = view === "month" ? weeksOf(ym) : [view === "week" ? weekOf(show.day) : [show.day]], shown = weeks.flat();
  const to = (v: CalView, d: string) => CAL_PATH + calQuery(v, d);
  const base = to(view, show.day), id = idOf(q.open), pro = id ? 0 : idOf(q.pro), add = !id && !pro && q.add === "1";
  const { items, win, proWin, shut } = await snapshot(async (c) => {
    const items = await listCalendar(me, shown[0], shown[shown.length - 1], c);
    const ev = id ? await getEvent(id, me, c) : null;
    let win: Win = null;
    if (add || ev) {
      const p = ev?.pro_num ? await linkedProject(ev.pro_num, me, c) : null;
      const edit = add || (ev && editsEvent(me, ev)), members = ev?.members ?? [];
      win = {
        ev, projects: edit ? await eventProjects(me, c) : [], linked: p && ev?.pro_num ? { num: ev.pro_num, ...p } : null,
        picks: edit ? await memberPicks(members, c) : { options: [], gone: [] }, names: edit ? "" : await memberNames(members, c),
      };
    }
    const p = pro ? await getCalProject(pro, me, c) : null;
    const proWin: ProWinData = p && { p, picks: p.edit ? await memberPicks(p.members, c) : { options: [], gone: [] }, names: p.edit ? "" : await memberNames(p.members, c) };
    return { items, win, proWin, shut: id && !ev ? await noEvent(id, c) : pro && !p ? PRO_GONE : "" };
  });
  const flash = <Flash q={shut && !q.error ? { ...q, error: shut } : q} />;
  const off = items.filter((i) => i.kind === "휴일"), list = items.filter((i) => i.kind !== "휴일");
  /** 그날의 휴일: 공휴일 이름과 관리팀이 추가한 휴일 */
  const offOf = (d: string) => ({ name: holidaysOf(yearOfDate(d) ?? 0).get(d) ?? "", own: off.filter((i) => i.start <= d && d <= i.end) });
  const red = (d: string, o = offOf(d)) => weekday(d) === 0 || !!o.name || o.own.length > 0;
  const href = (i: CalItem) => (i.paper ? `/leave/papers/${i.paper}` : i.open === null ? null : i.kind === "행사" ? `${base}&pro=${i.open}` : isLeave(i) ? `/leave/${i.open}` : `${base}&open=${i.open}`);
  /** 막대의 색: 종류마다. 관리팀·대표에게는 행사(바탕)와 추가 일정(선과 글자)에 팀 색을 더한다 */
  const tint = (e: CalItem) => tintOf(teams, e);
  const onDay = (d: string) => list.filter((i) => i.start <= d && d <= i.end);
  // 휴대폰 목록: 월별은 내용이 있는 날만, 주별·일별은 모든 날. 월별에서 여러 날 일정은 시작하는 날(지난달부터 이어지면 1일)에 한 번만(1-1 점검 36번)
  const first = (e: CalItem) => (e.start < `${ym}-01` ? `${ym}-01` : e.start);
  const days = shown.filter((d) => view !== "month" || d.startsWith(ym)).map((d) => ({ d, o: offOf(d), has: view === "month" ? onDay(d).filter((e) => first(e) === d) : onDay(d) })).filter((x) => view !== "month" || x.has.length || x.o.name || x.o.own.length || x.d === today);
  const step = CAL_STEP[view], dayName = (d: string) => `${md(d)} 일정 전부 보기`;
  /** 막대 하나(한 줄): 시간·번호·행사명·팀. 번호는 줄어들지 않게 이름에서 떼어 둔다. 다음 주로 이어지는 막대에는 시작 시간을 다시 적지 않는다. 연차는 이름이 곧 사람이라 팀을 적지 않는다(도움말에는 있다) */
  const bar = (e: CalItem, first: string, at: { className: string; style: CSSProperties }) => {
    const t = e.kind === "공지" ? "공지" : first === e.start ? e.time.slice(0, 5) : "", go = href(e), { code, rest } = isLeave(e) ? { code: "", rest: e.title } : listCode(e.title);
    const body = <>{t && <span className="t">{t}</span>}{code && <span className="no">[{code}] </span>}<span className="nm">{rest}</span>{e.team && !isLeave(e) && <span className="tm">{e.team}</span>}<span className="sr">{spanOf(e)}{stateOf(e) && ` ${stateOf(e)}`}</span></>;
    const p = { ...at, className: `cal-ev ${tint(e)} ${at.className}`, title: [e.title, spanOf(e), ...(e.start === e.end ? [e.time] : [timeOnDay(e, e.start), timeOnDay(e, e.end)]), e.team, stateOf(e)].filter(Boolean).join(" · ") };
    return go ? <Link key={e.key} {...p} href={go} scroll={isLeave(e)}>{body}</Link> : <div key={e.key} {...p}>{body}</div>;
  };
  const marks = legendOf(teams, list), key = (cls = "cal-key") => (
    <span className={cls}>
      {marks.teams.length > 0 && <span className="teams">{marks.teams.map(([c, name]) => <span key={name}><i className={c} />{name}</span>)}</span>}
      {marks.kinds.map(([c, name]) => <span key={c}><i className={c} />{name}</span>)}
    </span>
  );
  const offs = (o: ReturnType<typeof offOf>) => <>
    {o.name && <span className="h" title={o.name}>{o.name}</span>}
    {o.own.map((x) => <Link key={x.key} className="h" href={`${base}&open=${x.open}`} title={x.title} scroll={false}>{x.title}</Link>)}
  </>;
  return (
    <>
      {!win && !proWin && flash}
      <div className="cal-bar">
        <Link className="btn" href={to(view, calMove(view, show.day, -1))} aria-label={`이전 ${step}`} scroll={false}>‹<LinkWait /></Link>
        <h2>{view === "month" ? ym.replace("-", ".") : view === "week" ? <><span className="y">{yearOfDate(shown[0])}.</span>{dot(shown[0])} ~ {dot(shown[6])}</> : <><span className="y">{yearOfDate(show.day)}.</span>{dot(show.day)} ({WEEK[weekday(show.day)]})</>}</h2>
        <Link className="btn" href={to(view, calMove(view, show.day, 1))} aria-label={`다음 ${step}`} scroll={false}>›<LinkWait /></Link>
        <Link className="btn" href={to(view, today)} scroll={false}>오늘<LinkWait /></Link>
        <nav className="cal-view" aria-label="캘린더 보기">
          {(Object.keys(CAL_VIEWS) as CalView[]).map((v) => <Link key={v} className="btn" href={to(v, show.day)} aria-current={v === view ? "true" : undefined} scroll={false}>{CAL_VIEWS[v]}<LinkWait /></Link>)}
        </nav>
        {key()}
        <Link className="btn primary" href={`${base}&add=1`} scroll={false}>일정 추가<LinkWait /></Link>
      </div>
      {view === "month" ? (
        <div className="cal-mon">
          {WEEK.map((w, i) => <div key={w} className={i ? "cal-dow" : "cal-dow red"}>{w}</div>)}
          {weeks.map((ds) => {
            const placed = withNeed(placeWeek(ds, list));
            return (
              <div className="cal-week" key={ds[0]} style={{ "--lanes": Math.max(3, ...placed.map((p) => p.row + 1)) } as CSSProperties}>
                {ds.map((d, i) => {
                  const o = offOf(d), out = !d.startsWith(ym);
                  return (
                    <div key={d} style={{ gridColumn: i + 1 }} className={`cal-day${red(d, o) ? " red" : ""}${out ? " off" : ""}${d === today ? " now" : ""}`}>
                      <span className="d">{Number(d.slice(8))}</span>
                      {offs(o)}
                      <Link className="cal-go" href={to("day", d)} aria-label={dayName(d)} scroll={false}><LinkWait /></Link>
                      {/* 휴대폰: 그날 일정이 아래 목록에 다 있으면 그리로, 앞에서 이어진 일정이 있으면 일별로 */}
                      {!out && (onDay(d).some((e) => first(e) !== d) ? <Link className="cal-go down" href={to("day", d)} aria-label={dayName(d)} scroll={false}><LinkWait /></Link> : days.some((x) => x.d === d) && <a className="cal-go down" href={`#d-${d}`} aria-label={`${md(d)} 일정 보기`} />)}
                    </div>
                  );
                })}
                {placed.map(({ e, from, to, row, need }) => bar(e, ds[from], { className: `need-${Math.min(need, CAL_LANES + 1)}`, style: { gridColumn: `${from + 1} / ${to + 2}`, gridRow: row + 2 } }))}
                {ds.flatMap((d, i) => Array.from({ length: CAL_LANES }, (_, k) => k + 1).map((n) => {
                  const hid = hiddenOn(placed, i, n);
                  return hid > 0 && <span key={`${d}-${n}`} className={`cal-more more-${n}`} style={{ gridColumn: i + 1, gridRow: n + 1 }}><span className="sr">{md(d)}</span>…<span> 외 {hid}건</span></span>;
                }))}
              </div>
            );
          })}
        </div>
      ) : <Clock ds={shown} list={list} today={today} bar={bar} head={(d) => {
        const o = offOf(d), label = `${Number(d.slice(8))} (${WEEK[weekday(d)]})`;
        return <div className={`cal-day${red(d, o) ? " red" : ""}${d === today ? " now" : ""}`}><span className="d">{label}</span>{offs(o)}{view === "week" && <Link className="cal-go" href={to("day", d)} aria-label={dayName(d)} scroll={false}><LinkWait /></Link>}</div>;
      }} />}
      {view === "month" && marks.teams.length + marks.kinds.length > 0 && key("cal-key cal-under")}
      <div className={view === "month" ? "cal-list" : "cal-list all"}>
        {days.map(({ d, o, has }) => (
          <section key={d} id={`d-${d}`}>
            <h3 className={red(d, o) ? "red" : undefined}>
              {Number(d.slice(5, 7))}월 {Number(d.slice(8))}일 ({WEEK[weekday(d)]}){d === today && <span> 오늘</span>}
              {o.name && <span> {o.name}</span>}
              {o.own.map((x) => <Link key={x.key} href={`${base}&open=${x.open}`} scroll={false}>{x.title}</Link>)}
            </h3>
            {has.map((e) => {
              const line = [view === "month" && e.start !== e.end && spanOf(e), under(e, d)].filter(Boolean).join(" · ");
              const body = <><span className="t">{e.kind === "공지" ? "공지" : e.kind === "행사" ? "행사" : e.kind === "연차" ? "연차·휴가" : e.kind === "재택" ? "재택" : e.time ? timeOnDay(e, d) : e.dim ? "" : "종일"}</span><span>{(e.hue || look(e) === "cal-add" || isLeave(e)) && <i className={`${tint(e)} cal-dot`} />}<b>{e.title}</b>{stateOf(e) && <span className="sr"> {stateOf(e)}</span>}{line && <span className="tm">{line}</span>}</span></>;
              const cls = e.dim ? "r dim" : "r", go = href(e);
              return go ? <Link key={e.key} className={cls} href={go} scroll={isLeave(e)}>{body}</Link> : <div key={e.key} className={cls}>{body}</div>;
            })}
            {!has.length && view !== "month" && <p className="none">일정 없음</p>}
          </section>
        ))}
      </div>
      {win && <EventWin me={me} win={win} back={base} show={show} day={view === "week" && shown.includes(today) ? today : show.day} flash={flash} />}
      {proWin && <ProWin win={proWin} back={base} show={show} flash={flash} />}
    </>
  );
}
const dot = (d: string) => `${d.slice(5, 7)}.${d.slice(8)}`;
/** 앞뒤 단추가 넘기는 만큼 */
const CAL_STEP: Record<CalView, string> = { month: "달", week: "주", day: "날" };

/** 주별·일별: 위는 종일 줄(여러 날이거나 시간이 없는 것), 아래는 시간표. 주별 종일 줄이 많으면 화면에서만 줄이고(종이에는 전부), 일별은 전부 보인다 */
function Clock({ ds, list, today, bar, head }: { ds: string[]; list: CalItem[]; today: string; bar: (e: CalItem, first: string, at: { className: string; style: CSSProperties }) => React.ReactNode; head: (d: string) => React.ReactNode }) {
  const placed = withNeed(placeWeek(ds, list.filter((e) => !onClock(e))));
  const max = ds.length > 1 ? WEEK_LANES : Infinity, rows = Math.max(1, ...placed.map((p) => p.row + 1));
  const timed = ds.map((d) => placeDay(list.filter((e) => onClock(e) && e.start === d)));
  const [from, to] = clockHours(timed.flat()), pct = (m: number) => `${(m / ((to - from) * 60)) * 100}%`;
  return (
    <div className="cal-clock" style={{ "--n": ds.length, "--hours": to - from } as CSSProperties}>
      <div className="cal-heads"><span />{ds.map((d) => <Fragment key={d}>{head(d)}</Fragment>)}</div>
      <div className="cal-all" style={{ "--lanes": rows, "--fit": Math.min(max, rows) } as CSSProperties}>
        <span className="hr">종일</span>
        {ds.map((d, i) => <i key={d} className={d === today ? "now" : undefined} style={{ gridColumn: i + 2 }} />)}
        {placed.map((p) => bar(p.e, ds[p.from], { className: p.need > max ? "over" : "", style: { gridColumn: `${p.from + 2} / ${p.to + 3}`, gridRow: p.row + 1 } }))}
        {ds.map((d, i) => { const hid = hiddenOn(placed, i, max); return hid > 0 && <Link key={d} className="cal-more week" href={CAL_PATH + calQuery("day", d)} scroll={false} style={{ gridColumn: i + 2, gridRow: WEEK_LANES }}><span className="sr">{md(d)}</span>… 외 {hid}건<LinkWait /></Link>; })}
      </div>
      <div className="cal-hours">
        <div className="hrs">{Array.from({ length: to - from }, (_, k) => <span key={k} className="hr">{from + k}시</span>)}</div>
        {timed.map((col, i) => (
          <div key={ds[i]} className={ds[i] === today ? "col now" : "col"}>
            {col.map((x) => bar(x.e, ds[i], { className: ds.length > 1 && x.cols > 2 ? "at thin" : "at", style: { top: pct(x.from - from * 60), height: pct(x.to - x.from), left: `${(x.col / x.cols) * 100}%`, width: `${100 / x.cols}%` } }))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 막대의 날짜: 「12월 10일」·「12월 10일~11일」·「12월 30일~1월 2일」 */
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
const spanOf = ({ start, end }: CalItem) => (start === end ? md(start) : `${md(start)}~${start.slice(0, 7) === end.slice(0, 7) ? `${Number(end.slice(8))}일` : md(end)}`);
/** 누르면 캘린더를 떠나는 것(연차 신청). 나머지는 이 화면 위에 창이 열린다 */
const isLeave = (e: CalItem) => e.kind === "연차" || e.kind === "재택";
/** 휴대폰 목록에서 이름 아래 줄: 행사와 연차는 앞 칸이 종류라 시간을 여기에 적는다 */
const under = (e: CalItem, d: string) => [(e.kind === "행사" || isLeave(e)) && timeOnDay(e, d), e.team].filter(Boolean).join(" · ");
const look = (e: CalItem) => (e.dim ? "cal-dim" : e.kind === "공지" ? "cal-note" : e.kind === "행사" ? "cal-pro" : isLeave(e) ? `${e.kind === "재택" ? "cal-home" : "cal-leave"}${e.wait ? " cal-wait" : e.paper ? " cal-plan" : ""}` : "cal-add");

/** 일정 하나의 색과 모양. 캘린더의 막대·목록과 결재 대기의 「같은 날 일정」이 같이 쓴다 */
export const tintOf = (teams: Parameters<typeof teamTone>[0], e: CalItem) => (e.hue ? `${look(e)} cal-t${teamTone(teams, e.hue)}` : look(e));
/** 색 안내에 적을 종류의 차례와 이름 */
const KEY_NAMES = [["cal-pro", "행사"], ["cal-add", "추가 일정"], ["cal-note", "공지"], ["cal-dim", "다른 팀"], ["cal-leave", "연차·휴가"], ["cal-home", "재택"]] as const;
/** 색 안내: 따로 적어 둔 목록이 아니라 지금 그린 것에서 만든다. 팀 색이 있으면(관리팀·대표) 행사는 팀 이름으로 적는다. 사용계획서의 날은 글로 읽히므로 넣지 않는다. PC 위 줄과 휴대폰 달력 아래가 함께 쓴다 */
export function legendOf(teams: Parameters<typeof teamTone>[0], list: readonly CalItem[]): { teams: [string, string][]; kinds: [string, string][] } {
  const drawn = list.filter((e) => !e.paper), has = (c: string) => drawn.some((e) => look(e).split(" ")[0] === c && !(c === "cal-pro" && e.hue));
  return {
    teams: teamsShown(teams, drawn.map((e) => e.hue)).map((t) => [`cal-pro cal-t${teamTone(teams, t)}`, t]),
    kinds: KEY_NAMES.filter(([c]) => has(c)).map(([c, name]) => [c, name]),
  };
}
/** 모양으로만 구분되는 것을 글로 적은 것 */
export const stateOf = (e: CalItem) => (e.wait ? "승인 전" : e.kind === "일정" ? "추가 일정" : "");

const viewLine = (label: string, v: React.ReactNode, wide = false) => (v ? <div className={wide ? "field-view w" : "field-view"}><span>{label}</span><b>{v}</b></div> : null);
/** 보기 창의 날짜와 시간: 하루면 따로, 여러 날이면 날짜 옆에 시간을 붙인다 */
function WhenLines({ start, end, from, to }: { start: string; end: string; from: string; to: string }) {
  const oneDay = end === start, at = (d: string, t: string) => `${showDate(d)}${t && ` ${t}`}`;
  return <>
    {viewLine("날짜", oneDay ? showDate(start) : `${at(start, from)} ~ ${at(end, to)}`)}
    {viewLine("시간", oneDay && from && `${from}${to && `~${to}`}`)}
  </>;
}
const SeenAt = ({ show }: { show: { view: CalView; day: string } }) => <><input type="hidden" name="view" value={show.view} /><input type="hidden" name="seen_day" value={show.day} /></>;

/** 행사 창(12-31 사용자 요청): 참여 직원은 여기에서만 넣고 뺀다. 날짜·시간은 프로젝트에서 고친다 */
function ProWin({ win: { p, picks, names }, back, show, flash }: { win: NonNullable<ProWinData>; back: string; show: { view: CalView; day: string }; flash: React.ReactNode }) {
  const lines = <>
    {viewLine("행사명", p.title, true)}
    <WhenLines start={p.start} end={p.end} from={p.start_time} to={p.end_time} />
    {viewLine("담당 팀", p.team)}
  </>;
  const go = p.see && <Link className="btn" href={`/projects/${p.pro_num}/lines`}>프로젝트 보기<LinkWait /></Link>;
  return (
    <CalDialog key={`p${p.pro_num}`} title="행사">
      {flash}
      {p.edit ? (
        <ActionForm action={saveProjectMembers} className="cal-form" ver={memberVer(p)}>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <SeenAt show={show} />
          <div className="ask-fields">{lines}<MemberPick className="w" saved={p.members} {...picks} /></div>
          <div className="actions">{go}<Link className="btn" data-close href={back} scroll={false}>취소</Link><button className="btn primary">저장</button></div>
        </ActionForm>
      ) : <>
        <div className="ask-fields">{lines}{viewLine("참여 직원", names, true)}</div>
        <div className="actions">{go}<Link className="btn" data-close href={back} scroll={false}>닫기</Link></div>
      </>}
    </CalDialog>
  );
}

/** 추가(ev 없음)·수정·보기 창 */
function EventWin({ me, win: { ev, projects, linked, picks, names }, back, show, day, flash }: { me: Member; win: NonNullable<Win>; back: string; show: { view: CalView; day: string }; day: string; flash: React.ReactNode }) {
  const seen = <SeenAt show={show} />;
  // 바꾼 뒤에도 다룰 수 있는 종류만(repo updateEvent 와 같은 규칙)
  const name = ev?.kind ?? "일정", kinds = calKinds(me).filter((k) => !ev || k === ev.kind || editsEvent(me, { ...ev, kind: k }));
  const go = linked?.see && <Link href={`/projects/${linked.num}/lines`}>관련 행사 보기</Link>;
  if (ev && !editsEvent(me, ev)) {
    return (
      <CalDialog key={ev.id} title={name}>
        {flash}
        <div className="ask-fields">
          {viewLine("제목", ev.title, true)}
          <WhenLines start={ev.start_date} end={ev.end_date} from={ev.start_time} to={ev.end_time} />
          {viewLine("관련 행사", linked?.label, true)}
          {viewLine("참여 직원", names, true)}
          {viewLine("메모", ev.memo && <span className="pre">{ev.memo}</span>, true)}
          {viewLine("등록자", ev.by_name)}
        </div>
        <div className="actions">{go}<Link className="btn" data-close href={back} scroll={false}>닫기</Link></div>
      </CalDialog>
    );
  }
  // 이미 연결된 행사는 내 목록에 없어도(다른 팀으로 옮김) 그대로 저장되게 넣는다
  const options = linked && !projects.some((p) => p.value === String(linked.num)) ? [{ value: String(linked.num), label: linked.label }, ...projects] : projects;
  return (
    <CalDialog key={ev?.id ?? "add"} title={ev ? `${name} 수정` : "일정 추가"}>
      {flash}
      <ActionForm action={saveEvent} className="cal-form" data-item={ev ? `cal:${ev.id}` : undefined} ver={ev ? calVer(ev) : undefined}>
        {ev ? <input type="hidden" name="id" value={ev.id} /> : <Once />}
        {seen}
        <div className="ask-fields">
          {kinds.length < 2 ? <input type="hidden" name="kind" value={name} /> : (
            <fieldset className="cal-kind w">
              <legend>종류</legend>
              {kinds.map((k) => <label key={k}><input type="radio" name="kind" value={k} defaultChecked={k === name} />{k}</label>)}
            </fieldset>
          )}
          <label className="w"><FieldName req>제목</FieldName><input name="title" maxLength={100} required defaultValue={ev?.title} /></label>
          <EventDates cal start={ev?.start_date ?? day} end={ev && ev.end_date !== ev.start_date ? ev.end_date : ""} startTime={ev?.start_time} endTime={ev?.end_time} />
          <label className="w no-off"><FieldName opt>관련 행사</FieldName><ProjectPick name="pro_num" options={options} defaultValue={ev?.pro_num ? String(ev.pro_num) : ""} empty="없음" /></label>
          {kinds.includes("일정") && <MemberPick className="w ev-only" saved={ev?.members ?? []} {...picks} />}
          <label className="w"><FieldName opt>메모</FieldName><textarea name="memo" rows={2} maxLength={500} defaultValue={ev?.memo} /></label>
        </div>
        {ev && <p className="cal-by">등록자 {ev.by_name}{go && <> · {go}</>}</p>}
        <div className="actions">
          {ev && <DelButton label form="cal-del" ask={name === "휴일" ? askOff : undefined} what={ev.title} message={`「${ev.title}」${name === "휴일" ? "을" : name === "공지" ? "를" : " 일정을"} 삭제하시겠습니까?`} />}
          <Link className="btn" data-close href={back} scroll={false}>취소</Link>
          {/* 휴일로 저장하거나 휴일이던 것을 고치면 그날이 든 연차의 일수가 바뀐다 */}
          {kinds.includes("휴일") ? <ConfirmButton className="btn primary" ask={askOff} when={name === "휴일" ? undefined : ["kind", "휴일"]}>{ev ? "저장" : "등록"}</ConfirmButton> : <button className="btn primary">{ev ? "저장" : "등록"}</button>}
        </div>
      </ActionForm>
      {ev && <ActionForm id="cal-del" data-drops={`cal:${ev.id}`} action={removeEvent} ver={calVer(ev)}><input type="hidden" name="id" value={ev.id} />{seen}</ActionForm>}
    </CalDialog>
  );
}

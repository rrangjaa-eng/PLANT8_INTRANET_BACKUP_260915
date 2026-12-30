import Link from "next/link";
import type { CSSProperties } from "react";
import type { Member } from "@/lib/roles";
import { isMgmt } from "@/lib/roles";
import { snapshot } from "@/lib/db";
import { DATE_RANGE, kstTodayIso, showDate, yearOfDate } from "@/lib/dates";
import { idOf } from "@/lib/form";
import { holidaysOf, weekday } from "@/lib/holidays";
import { addMonth, calKinds, editsEvent, monthOf, placeWeek, timeOnDay, weeksOf } from "@/lib/calendarRules";
import { CAL_GONE, CAL_PATH, calVer, eventProjects, getEvent, linkedProject, listCalendar, type CalEvent, type CalItem } from "@/lib/repo/calendar";
import { memberNames, memberPicks } from "@/lib/repo/eventExtra";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { DateInput } from "@/components/DateInput";
import { DelButton } from "@/components/DelButton";
import { Flash } from "@/components/Flash";
import { LinkWait } from "@/components/LinkWait";
import { Once } from "@/components/Once";
import { MemberPick } from "@/components/MemberPick";
import { ProjectPick } from "@/components/ProjectPick";
import { removeEvent, saveEvent } from "./actions";

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
type Linked = { num: number; label: string; see: boolean } | null;
type Win = { ev: CalEvent | null; projects: { value: string; label: string }[]; linked: Linked; picks: Awaited<ReturnType<typeof memberPicks>>; names: string } | null;

/**
 * 「결재·일정」의 캘린더(12-30 사용자 요청): 행사일은 프로젝트에서 바로 읽고, 직접 추가한 일정·공지·휴일을 함께 그린다. 날짜와 「오늘」은 한국 시간이다.
 * 창은 주소로 연다: &add=1 추가, &open=번호 보기·수정. 볼 수 없는 일정의 번호면 없는 것과 같다.
 */
export async function CalendarTab({ me, q }: { me: Member; q: Record<string, string> }) {
  const today = kstTodayIso(), ym = monthOf(q.ym, today), weeks = weeksOf(ym);
  const base = `${CAL_PATH}&ym=${ym}`, id = idOf(q.open), add = !id && q.add === "1";
  const { items, win } = await snapshot(async (c) => {
    const items = await listCalendar(me, weeks[0][0], weeks[weeks.length - 1][6], c);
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
    return { items, win };
  });
  const flash = <Flash q={id && !win && !q.error ? { ...q, error: CAL_GONE } : q} />;
  const off = items.filter((i) => i.kind === "휴일"), list = items.filter((i) => i.kind !== "휴일");
  /** 그날의 휴일: 공휴일 이름과 관리팀이 추가한 휴일 */
  const offOf = (d: string) => ({ name: holidaysOf(yearOfDate(d) ?? 0).get(d) ?? "", own: off.filter((i) => i.start <= d && d <= i.end) });
  const red = (d: string, o = offOf(d)) => weekday(d) === 0 || !!o.name || o.own.length > 0;
  const href = (i: CalItem) => (i.open === null ? null : i.kind === "행사" ? `/projects/${i.open}` : `${base}&open=${i.open}`);
  const onDay = (d: string) => list.filter((i) => i.start <= d && d <= i.end);
  const days = weeks.flat().filter((d) => d.startsWith(ym)).map((d) => ({ d, o: offOf(d), has: onDay(d) })).filter((x) => x.has.length || x.o.name || x.o.own.length || x.d === today);
  return (
    <>
      {!win && flash}
      <div className="cal-bar">
        <Link className="btn" href={`${CAL_PATH}&ym=${addMonth(ym, -1)}`} aria-label="이전 달" scroll={false}>‹<LinkWait /></Link>
        <h2>{ym.replace("-", ".")}</h2>
        <Link className="btn" href={`${CAL_PATH}&ym=${addMonth(ym, 1)}`} aria-label="다음 달" scroll={false}>›<LinkWait /></Link>
        <Link className="btn" href={CAL_PATH} scroll={false}>오늘<LinkWait /></Link>
        <span className="cal-key">
          <span><i className="cal-pro" />행사</span><span><i className="cal-add" />추가 일정</span><span><i className="cal-note" />공지</span>
          {!isMgmt(me) && <span><i className="cal-dim" />다른 팀</span>}
        </span>
        <Link className="btn primary" href={`${base}&add=1`} scroll={false}>일정 추가<LinkWait /></Link>
      </div>
      <div className="cal-mon">
        {WEEK.map((w, i) => <div key={w} className={i ? "cal-dow" : "cal-dow red"}>{w}</div>)}
        {weeks.map((ds) => {
          const placed = placeWeek(ds, list);
          const lanes = Math.max(3, ...placed.map((p) => p.row + 1));
          return (
            <div className="cal-week" key={ds[0]} style={{ "--lanes": lanes } as CSSProperties}>
              {ds.map((d, i) => {
                const o = offOf(d), out = !d.startsWith(ym);
                return (
                  <div key={d} style={{ gridColumn: i + 1 }} className={`cal-day${red(d, o) ? " red" : ""}${out ? " off" : ""}${d === today ? " now" : ""}`}>
                    <span className="d">{Number(d.slice(8))}</span>
                    {o.name && <span className="h" title={o.name}>{o.name}</span>}
                    {o.own.map((x) => <Link key={x.key} className="h" href={`${base}&open=${x.open}`} title={x.title} scroll={false}>{x.title}</Link>)}
                    {!out && days.some((x) => x.d === d) && <a className="cal-go" href={`#d-${d}`} aria-label={`${Number(d.slice(8))}일 일정 보기`} />}
                  </div>
                );
              })}
              {placed.map(({ e, from, to, row }) => {
                // 다음 주로 이어지는 막대에는 시작 시간을 다시 적지 않는다
                const t = ds[from] === e.start ? e.time.slice(0, 5) : "";
                const body = <>{(t || e.kind === "공지") && <span className="t">{e.kind === "공지" ? "공지" : t}</span>}<span className="nm">{e.title}</span>{e.team && <span className="tm">{e.team}</span>}<span className="sr">{spanOf(e)}</span></>;
                const at = { className: `cal-ev ${look(e)}`, style: { gridColumn: `${from + 1} / ${to + 2}`, gridRow: row + 2 }, title: [e.title, spanOf(e), ...(e.start === e.end ? [e.time] : [timeOnDay(e, e.start), timeOnDay(e, e.end)]), e.team].filter(Boolean).join(" · ") };
                const to2 = href(e);
                return to2 ? <Link key={e.key} {...at} href={to2} scroll={e.kind === "행사"}>{body}</Link> : <div key={e.key} {...at}>{body}</div>;
              })}
            </div>
          );
        })}
      </div>
      <div className="cal-list">
        {days.map(({ d, o, has }) => (
          <section key={d} id={`d-${d}`}>
            <h3 className={red(d, o) ? "red" : undefined}>
              {Number(d.slice(5, 7))}월 {Number(d.slice(8))}일 ({WEEK[weekday(d)]}){d === today && <span> 오늘</span>}
              {o.name && <span> {o.name}</span>}
              {o.own.map((x) => <Link key={x.key} href={`${base}&open=${x.open}`} scroll={false}>{x.title}</Link>)}
            </h3>
            {has.map((e) => {
              const body = <><span className="t">{e.kind === "공지" ? "공지" : e.kind === "행사" ? "행사" : e.time ? timeOnDay(e, d) : e.dim ? "" : "종일"}</span><span><b>{e.title}</b>{under(e, d) && <span className="tm">{under(e, d)}</span>}</span></>;
              const cls = e.dim ? "r dim" : "r", to = href(e);
              return to ? <Link key={e.key} className={cls} href={to} scroll={e.kind === "행사"}>{body}</Link> : <div key={e.key} className={cls}>{body}</div>;
            })}
          </section>
        ))}
      </div>
      {win && <EventWin me={me} win={win} back={base} day={today.startsWith(ym) ? today : `${ym}-01`} flash={flash} />}
    </>
  );
}
/** 막대의 날짜: 「12월 10일」·「12월 10일~11일」·「12월 30일~1월 2일」 */
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;
const spanOf = ({ start, end }: CalItem) => (start === end ? md(start) : `${md(start)}~${start.slice(0, 7) === end.slice(0, 7) ? `${Number(end.slice(8))}일` : md(end)}`);
/** 휴대폰 목록에서 이름 아래 줄: 행사는 앞 칸이 「행사」라 시간을 여기에 적는다 */
const under = (e: CalItem, d: string) => [e.kind === "행사" && timeOnDay(e, d), e.team].filter(Boolean).join(" · ");
const look = (e: CalItem) => (e.dim ? "cal-dim" : e.kind === "공지" ? "cal-note" : e.kind === "행사" ? "cal-pro" : "cal-add");

/** 추가(ev 없음)·수정·보기 창 */
function EventWin({ me, win: { ev, projects, linked, picks, names }, back, day, flash }: { me: Member; win: NonNullable<Win>; back: string; day: string; flash: React.ReactNode }) {
  // 바꾼 뒤에도 다룰 수 있는 종류만(repo updateEvent 와 같은 규칙)
  const name = ev?.kind ?? "일정", kinds = calKinds(me).filter((k) => !ev || k === ev.kind || editsEvent(me, { ...ev, kind: k }));
  const go = linked?.see && <Link href={`/projects/${linked.num}`}>관련 행사 보기</Link>;
  if (ev && !editsEvent(me, ev)) {
    const line = (label: string, v: React.ReactNode, wide = false) => v ? <div className={wide ? "field-view w" : "field-view"}><span>{label}</span><b>{v}</b></div> : null;
    const oneDay = ev.end_date === ev.start_date, at = (d: string, t: string) => `${showDate(d)}${t && ` ${t}`}`;
    return (
      <CalDialog key={ev.id} title={name}>
        {flash}
        <div className="ask-fields">
          {line("제목", ev.title, true)}
          {line("날짜", oneDay ? showDate(ev.start_date) : `${at(ev.start_date, ev.start_time)} ~ ${at(ev.end_date, ev.end_time)}`)}
          {line("시간", oneDay && ev.start_time && `${ev.start_time}${ev.end_time && `~${ev.end_time}`}`)}
          {line("관련 행사", linked?.label, true)}
          {line("참여 직원", names, true)}
          {line("메모", ev.memo && <span className="pre">{ev.memo}</span>, true)}
          {line("등록자", ev.by_name)}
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
        <div className="ask-fields">
          {kinds.length < 2 ? <input type="hidden" name="kind" value={name} /> : (
            <fieldset className="cal-kind w">
              <legend>종류</legend>
              {kinds.map((k) => <label key={k}><input type="radio" name="kind" value={k} defaultChecked={k === name} />{k}</label>)}
            </fieldset>
          )}
          <label className="w">제목<input name="title" maxLength={100} required defaultValue={ev?.title} /></label>
          <label>시작일<DateInput name="start_date" data-together="days" required {...DATE_RANGE} defaultValue={ev?.start_date ?? day} /></label>
          <label>종료일 (선택)<DateInput name="end_date" data-together="days" {...DATE_RANGE} defaultValue={ev && ev.end_date !== ev.start_date ? ev.end_date : ""} /></label>
          <label className="no-off">시작 시간 (선택)<input type="time" name="start_time" data-together="times" defaultValue={ev?.start_time} /></label>
          <label className="no-off">종료 시간 (선택)<input type="time" name="end_time" data-together="times" defaultValue={ev?.end_time} /></label>
          <label className="w no-off">관련 행사 (선택)<ProjectPick name="pro_num" label="관련 행사" options={options} defaultValue={ev?.pro_num ? String(ev.pro_num) : ""} empty="없음" /></label>
          {kinds.includes("일정") && <MemberPick className="w ev-only" saved={ev?.members ?? []} {...picks} />}
          <label className="w">메모 (선택)<textarea name="memo" rows={2} maxLength={500} defaultValue={ev?.memo} /></label>
        </div>
        {ev && <p className="cal-by">등록자 {ev.by_name}{go && <> · {go}</>}</p>}
        <div className="actions">
          {ev && <DelButton label form="cal-del" what={ev.title} message={`「${ev.title}」${name === "휴일" ? "을" : name === "공지" ? "를" : " 일정을"} 삭제하시겠습니까?`} />}
          <Link className="btn" data-close href={back} scroll={false}>취소</Link>
          <button className="btn primary">{ev ? "저장" : "등록"}</button>
        </div>
      </ActionForm>
      {ev && <ActionForm id="cal-del" data-drops={`cal:${ev.id}`} action={removeEvent} ver={calVer(ev)}><input type="hidden" name="id" value={ev.id} /></ActionForm>}
    </CalDialog>
  );
}

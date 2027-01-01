import { FieldName } from "@/components/FieldName";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { kstTodayIso, yearOfDate } from "@/lib/dates";
import { idOf, qs, sp } from "@/lib/form";
import { daysText, firstYear } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import { isAdminTeam, isCeo, roleOf, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { balance, balanceNextYear, bookVer, dueOf, LEAVE_CLOSED, leaveBook, leftByEnd, listLeaves, needsStart, NOT_GIVEN, notGiven, ownShut, type LeaveBook } from "@/lib/repo/leave";
import { getMemberByNo } from "@/lib/repo/members";
import { ActionForm } from "@/components/ActionForm";
import { CalDialog } from "@/components/CalDialog";
import { ConfirmButton } from "@/components/Confirm";
import { DateInput } from "@/components/DateInput";
import { Flash } from "@/components/Flash";
import { ListCols } from "@/components/ListCols";
import { Once } from "@/components/Once";
import { addAdjust, askHire, saveStart } from "../../actions";
import { MemoCell, memoKey, MemoWindow } from "../../MemoEdit";
import { LeaveClosed, leadNames, NextStats } from "../../parts";
import { RequestTable } from "../../RequestTable";
import { GiveButton } from "../GiveButton";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원 연차" };

/** 직원 한 명의 연차: 입사일·시작할 때 남은 연차, 부여, 추가·공제, 신청 내역. 입력은 관리팀만 한다. 추가·공제·메모 창은 주소로 연다(&adjust=추가, &memo=lot5) */
export default async function LeaveMemberPage({ params, searchParams }: { params: Promise<{ no: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireMgmt();
  const { leaveOn } = await getSettings();
  if (!leaveOn && !isAdminTeam(me)) return <LeaveClosed me={me} />;
  const no = idOf((await params).no), q = sp(await searchParams);
  return snapshot(() => view(me, no, leaveOn, q));
}

async function view(me: Member, no: number, on: boolean, q: Record<string, string>) {
  const m = await getMemberByNo(no);
  if (!m || isCeo(m)) notFound();
  const [b, list, lead, shut] = await Promise.all([leaveBook(m.neo_id), listLeaves({ neo_id: m.neo_id }), leadNames(), ownShut(me, m.neo_id)]);
  const admin = isAdminTeam(me), today = kstTodayIso(), base = `/leave/members/${no}`, at = (memo?: string) => base + qs({ memo });
  const s = balance(b, today), ends = leftByEnd(b, today), due = dueOf(b, today), waits = notGiven(b, today), blank = needsStart(b, today), days = (n: number) => (blank ? "-" : daysText(n));
  const lot = admin ? b.lots.find((l) => memoKey("lot", l.id) === q.memo) : undefined;
  const adjust = admin && !shut && b.hire_date && (q.adjust === "추가" || q.adjust === "공제") ? q.adjust : null, win = !!lot || !!adjust || (admin && list.some((r) => memoKey("request", r.id) === q.memo));
  return (
    <div className="m-page">
      <div className="head">
        <h1>{m.neo_name} 연차</h1>
        <div className="row-actions">
          {admin && b.hire_date && (["추가", "공제"] as const).map((k) => shut ? <button key={k} className="btn" type="button" disabled>{k}</button> : <Link key={k} className="btn" href={`${base}?adjust=${k}`} scroll={false}>{k}</Link>)}
          <Link className="btn" href="/leave/members">목록</Link>
        </div>
      </div>
      {!on && <p className="muted">{LEAVE_CLOSED}</p>}
      {!win && <Flash q={q} />}
      <div className="stats">
        <span className="stat"><span>팀</span><b>{roleOf(m).team || "-"}</b></span>
        <span className="stat"><span>입사일</span><b>{b.hire_date ? dotDate(b.hire_date) : "-"}</b></span>
        {b.hire_date && (
          <>
            <span className="stat"><span>남은 연차</span><b className="key">{blank ? "입력 전" : daysText(s.left)}</b></span>
            <span className="stat"><span>부여</span><b>{days(s.granted)}</b></span>
            <span className="stat"><span>사용</span><b>{days(s.used)}</b></span>
            <span className="stat"><span>신청 중</span><b>{days(s.waiting)}</b></span>
            <NextStats next={balanceNextYear(b, today)} />
            {ends.length > 0 && <span className="stat"><span>사용 기한</span><b>{ends.map((e) => `${dotDate(e.to)}${ends.length > 1 ? `까지 ${daysText(e.q)}` : ""}`).join(", ")}</b></span>}
          </>
        )}
      </div>

      {admin && <HireForm m={m} b={b} shut={shut} />}
      {admin && blank && <StartForm m={m} b={b} shut={shut} hire={b.hire_date!} today={today} />}

      <div className="head">
        <h2>부여 내역</h2>
        {admin && due.length > 0 && <div className="row-actions"><GiveButton m={m} due={due} ver={bookVer(b)} back={base} first={blank} /></div>}
      </div>
      <div className="tbl-wrap m-cards">
        <table className="cols-leavelots">
          <ListCols of="leavelots" />
          <thead><tr><th>부여일</th><th>구분</th><th className="n">일수</th><th>사용 기한</th><th className="l">사유</th><th>등록</th><th className="l">메모</th></tr></thead>
          <tbody>
            {waits.map((g) => (
              <tr key={g.key}>
                <td className="nowrap m-title">{dotDate(g.from)}</td>
                <td data-l="구분">{g.name}</td>
                <td className="n" data-l="일수">{daysText(g.q)}</td>
                <td data-l="사용 기한">{dotDate(g.to)}</td>
                <td className="wrap m-full" data-l="사유"></td>
                <td className="m-full" data-l="등록">{NOT_GIVEN}</td>
                <td className="wrap m-full" data-l="메모"></td>
              </tr>
            ))}
            {[...b.lots].reverse().map((l) => (
              <tr key={l.id}>
                <td className="nowrap m-title">{dotDate(l.from_date)}</td>
                <td data-l="구분">{l.kind === "시작" ? "시작할 때 남은 연차" : l.kind === "부여" ? l.reason : l.kind}</td>
                <td className="n" data-l="일수">{l.kind === "공제" && "-"}{daysText(l.q)}</td>
                <td data-l="사용 기한">{l.kind === "공제" ? "-" : dotDate(l.to_date)}</td>
                <td className="wrap m-full" data-l="사유">{l.kind === "부여" ? "" : l.reason}</td>
                <td className="m-full" data-l="등록">{l.by_name} {dotDate(l.created_at.slice(0, 10))}</td>
                <td className="wrap m-full" data-l="메모"><MemoCell memo={l.memo} href={admin ? at(memoKey("lot", l.id)) : undefined} of={`${dotDate(l.from_date)} ${l.kind} ${daysText(l.q)}`} /></td>
              </tr>
            ))}
            {!b.lots.length && !waits.length && <tr><td colSpan={7} className="c muted">부여 내역이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>신청 내역</h2>
      <RequestTable list={list} me={me} shut={shut} edit={admin && on} memo={admin} at={at} q={q} lead={lead} />

      {lot && <MemoWindow where="lot" id={lot.id} memo={lot.memo} name={`${lot.kind} ${daysText(lot.q)}`} back={base} q={q} />}
      {adjust && <AdjustWindow m={m} kind={adjust} today={today} back={base} q={q} />}
    </div>
  );
}

function HireForm({ m, b, shut }: { m: Member; b: LeaveBook; shut: boolean }) {
  return (
    <div className="panel">
      <ActionForm data-keep={`leave-hire:${m.neo_no}`} action={saveStart} className="form-grid" ver={bookVer(b)}>
        <input type="hidden" name="neo_no" value={m.neo_no} />
        <label><FieldName req>입사일</FieldName><DateInput name="hire_date" required min="1950-01-01" max="2099-12-31" defaultValue={b.hire_date ?? ""} /></label>
        <div className="actions wide"><ConfirmButton className={`btn${b.hire_date ? "" : " primary"}`} off={shut} ask={b.hire_date ? askHire : undefined}>저장</ConfirmButton></div>
      </ActionForm>
    </div>
  );
}

/** 사용 기한은 규칙대로 미리 채운다: 입사 1년이 안 됐으면 첫해 매월분(입사 1년이 되는 날 전까지)과 올해분 두 줄 */
function StartForm({ m, b, shut, hire, today }: { m: Member; b: LeaveBook; shut: boolean; hire: string; today: string }) {
  const first = firstYear(hire, today), year = `${yearOfDate(today)}-12-31`;
  const rows = [...(first ? [{ name: "첫해 매월분", to: first }] : []), { name: "올해분", to: year }];
  return (
    <div className="panel">
      <ActionForm data-keep={`leave-start:${m.neo_no}`} action={saveStart} className="form-grid" ver={bookVer(b)}>
        <h2 className="wide">시작할 때 남은 연차</h2>
        <input type="hidden" name="neo_no" value={m.neo_no} />
        <input type="hidden" name="hire_date" value={hire} />
        <fieldset className="fields wide"><label><FieldName req>기준일</FieldName><DateInput name="start_date" required min={`${yearOfDate(today)}-01-01`} max={today} defaultValue={today} /></label></fieldset>
        {rows.map((r) => (
          <fieldset key={r.name} className="fields wide">
            <legend>{r.name}</legend>
            <label><FieldName req>남은 연차(일)</FieldName><input name="left_days" required inputMode="decimal" maxLength={7} placeholder="예: 11.25" /></label>
            <label><FieldName req>사용 기한</FieldName><DateInput name="left_to" required defaultValue={r.to} /></label>
          </fieldset>
        ))}
        <div className="actions wide"><button className="btn primary" type="submit" disabled={shut}>저장</button></div>
      </ActionForm>
    </div>
  );
}

function AdjustWindow({ m, kind, today, back, q }: { m: Member; kind: "추가" | "공제"; today: string; back: string; q: Record<string, string> }) {
  const add = kind === "추가";
  return (
    <CalDialog key={kind} title={`${m.neo_name} 연차 ${kind}`}>
      <Flash q={q} />
      <ActionForm action={addAdjust} className="cal-form" data-keep={`leave-adjust:${m.neo_no}:${kind}`}>
        <Once />
        <input type="hidden" name="neo_no" value={m.neo_no} />
        <input type="hidden" name="kind" value={kind} />
        <div className="ask-fields">
          <label className={add ? "w" : undefined}><FieldName req>일수</FieldName><input name="days" required inputMode="decimal" maxLength={7} placeholder="예: 1.5" /></label>
          <label><FieldName req>{add ? "부여일" : "공제일"}</FieldName><DateInput name="from_date" required defaultValue={today} /></label>
          {add && <label><FieldName req>사용 기한</FieldName><DateInput name="to_date" required defaultValue={`${yearOfDate(today)}-12-31`} /></label>}
          <label className="w"><FieldName req>사유</FieldName><input name="reason" required maxLength={200} /></label>
        </div>
        <div className="actions">
          <Link className="btn" data-close href={back} scroll={false}>취소</Link>
          <button className="btn primary">저장</button>
        </div>
      </ActionForm>
    </CalDialog>
  );
}

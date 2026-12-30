import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { isMgmt, sameId, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settingsRules";
import { idOf, sp, withMsg } from "@/lib/form";
import { showDate } from "@/lib/dates";
import { daysText, LEAVE_KINDS } from "@/lib/leaveRules";
import { leaveNo, leaveSigns, periodDays } from "@/lib/leaveSheet";
import { personName } from "@/lib/personName";
import { getLeave, leaveHome, myTurn, ownShut, seesLeave } from "@/lib/repo/leave";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import { logoOf } from "@/lib/siteLogo";
import { Flash } from "@/components/Flash";
import { LeaveApprove } from "@/components/LeaveApprove";
import { LeavePrint } from "@/components/LeavePrint";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { Sign } from "@/components/Sign";
import { canCancel, CancelLeave } from "../CancelLeave";
import { KindText, LeaveClosed, StatusChip } from "../parts";

export const metadata = { title: "연차·휴가 신청" };

/** 신청 한 건: 내용·결재와 신청서 출력. 본인·같은 팀 팀장·관리팀·대표만 본다(repo/leave.seesLeave) */
export default async function LeavePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const st = await getSettings();
  if (!st.leaveOn) return <LeaveClosed me={me} />;
  const id = idOf((await params).id), q = sp(await searchParams);
  return snapshot(() => leaveView(me, id, q, st));
}

async function leaveView(me: Member, id: number, q: Record<string, string>, st: Settings) {
  const req = id ? await getLeave(id) : undefined;
  // 볼 수 없는 신청은 없는 신청과 같은 답: 번호를 바꿔 넣어 다른 사람의 신청이 있는지 알 수 없게
  if (!req || !seesLeave(me, req)) redirect(withMsg(leaveHome(me), "신청 내역이 없습니다.", "error"));
  const sheet = await leaveSheet(req, me), { r, skipped, leftAfter, nextAfter } = sheet, signs = leaveSigns(r, r.turn), mine = !!(await myTurn(me, r)), here = `/leave/${r.id}`;
  const group = LEAVE_KINDS[r.kind].group, live = r.status === "대기" || r.status === "승인";
  const shut = await ownShut(me, r.neo_id);
  const [list, listName] = sameId(me.neo_id, r.neo_id) ? ["/leave", "내 연차"] : isMgmt(me) ? ["/leave/all", "전체 신청"] : ["/inbox", "결재 대기"];
  const line = (label: string, v: React.ReactNode) => <><dt>{label}</dt><dd>{v}</dd></>;
  return (
    <div className={live ? "report has-print m-page" : "report m-page"}>
      {/* 반려·취소한 신청은 신청서를 뽑지 않는다: 승인 도장이 남은 종이가 유효한 신청서로 보인다 */}
      {live && <LeavePrint sheet={sheet} site={st.siteName} logo={logoOf(st)} printed={{ at: Date.now(), by: personName(me.neo_name, me.neo_id) }} />}
      {live && <PrintUnsaved />}
      <div className="head">
        <h1>연차·휴가 신청 <small className="muted">{leaveNo(r)}</small></h1>
        <div className="row-actions">
          {live && <PrintButton label="출력" />}
          <Link className="btn" href={list}>{listName}</Link>
        </div>
      </div>
      <Flash q={q} />
      <dl className="meta">
        {line("신청자", <>{r.name}{r.team && ` · ${r.team}`}</>)}
        {line("상태", <StatusChip r={r} />)}
        {line("구분", <KindText r={r} />)}
        {line("기간", periodDays(r.start_date, r.end_date))}
        {group !== "재택" && line(group === "연차" ? "사용 연차" : "사용 휴가", <>{daysText(r.q)}{skipped && ` (${skipped} 제외)`}</>)}
        {leftAfter !== null && line("신청 뒤 남은 연차", daysText(leftAfter))}
        {nextAfter !== null && line("신청 뒤 내년 남은 연차", daysText(nextAfter))}
        {line("신청일", <>{showDate(r.created_at)}{!!r.late && " · 사후 신청"}</>)}
        {r.reason && line("사유", r.reason)}
        {!live && line(`${r.status}한 사람`, `${r.end_name ?? ""} ${showDate(r.end_at)}`)}
        {r.end_reason && line(`${r.status} 사유`, r.end_reason)}
        {isMgmt(me) && r.memo && line("관리팀 메모", <span className="pre">{r.memo}</span>)}
      </dl>
      <div className="panel">
        <h2>결재</h2>
        <table className="sign">
          <thead><tr>{signs.map((s) => <th key={s.title}>{s.title}</th>)}</tr></thead>
          <tbody><tr>{signs.map((s) => <td key={s.title}><Sign s={s} /></td>)}</tr></tbody>
        </table>
        {(mine || canCancel(me, r, shut)) && <div className="row-actions noprint">{mine && <LeaveApprove r={r} back={here} size="small" />}<CancelLeave r={r} me={me} shut={shut} back={here} size="small" /></div>}
      </div>
    </div>
  );
}

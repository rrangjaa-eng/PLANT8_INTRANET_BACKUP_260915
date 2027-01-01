import Link from "next/link";
import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { getSettings } from "@/lib/settings";
import { Flash } from "@/components/Flash";
import { parseSort } from "@/lib/sort";
import type { SortCtx } from "@/components/SortTh";
import { RiseRows } from "@/components/RiseRows";
import { HomeBand } from "@/components/HomeBand";
import { SegTabs } from "@/components/SegTabs";
import { LinkWait } from "@/components/LinkWait";
import { inboxCount, type MenuCount } from "@/lib/repo/todo";
import { requestLevel } from "@/lib/roles";
import { CAL_PATH } from "@/lib/repo/calendar";
import { CalendarTab } from "./calendar";
import { INBOX_SORT, loadInbox } from "./load";
import {
  DraftProSection, DraftSection, GonePaySection, GoneProSection, InFlightLeaveSection, InFlightProSection, InFlightSection, LeaveSection, PaySection, ProSection,
  ReturnedLeaveSection, ReturnedProSection, ReturnedSection, StuckPaySection, StuckSection,
} from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "결재·일정" };

/**
 * 결재·일정: 탭 둘. 「캘린더」(?tab=cal)는 calendar.tsx, 기본 탭은 「결재 대기」다.
 * 결재 대기: 내가 고쳐 다시 올리거나 승인요청할 것(반려된 것, 승인요청 전인 것)이 맨 위이고, 내가 지금 승인·반려할 수 있는 연차·휴가, 페이먼트와 프로젝트,
 * 등록자가 처리할 수 없게 된 건(관리팀·팀장), 팀장이 없어 멈춘 건(관리팀), 내가 올려 결재 중인 것 차례로 보여 준다.
 * 탭·메뉴의 숫자는 결재하는 사람에게는 결재할 것, 결재하지 않는 직원에게는 반려된 내 건을 센다(repo/todo.inboxCount).
 * 무엇을 모으는지는 load.ts, 묶음마다 그리는 것은 parts.tsx.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const tabs = ({ n, what }: MenuCount, cal = false) => (
    <SegTabs>
      <Link href="/inbox" aria-current={cal ? undefined : "page"}>{what === "결재 대기" ? `결재 대기 ${n}` : n ? `결재 · 반려 ${n}` : "결재"}<LinkWait /></Link>
      <Link href={CAL_PATH} aria-current={cal ? "page" : undefined}>캘린더<LinkWait /></Link>
    </SegTabs>
  );
  if (q.tab === "cal")
    return (
      <div className="m-page inbox cal">
        {/* 가로 쪽: 세로로 찍으면 하루짜리 행사 칸에 번호와 팀 이름만 남고 행사명이 사라진다 */}
        <style>{"@media print { @page { size: A4 landscape; margin: 12mm; } }"}</style>
        <div className="head"><h1>결재·일정</h1>{tabs(await inboxCount(me), true)}</div>
        <CalendarTab me={me} q={q} />
      </div>
    );
  const sort = parseSort(q, INBOX_SORT);
  const [st, box] = await Promise.all([getSettings(), loadInbox(me, sort, q.gone === "1")]);
  const sc: SortCtx = { base: "/inbox", params: {}, sort };
  const staff = requestLevel(me) === "staff";
  const back = box.returned.total + box.returnedPros.total + box.returnedLeaves.length;
  const nothing = !back && !box.proDrafts.list.length && !box.gone.pays.list.length && !box.gone.pros.list.length && !box.inFlightLeaves.length && !box.leaves.length && !box.pays.length && !box.pros.length && !box.drafts.list.length && !box.inFlight.list.length && !box.inFlightPros.list.length && !box.stuck.list.length && !box.stuckPays.list.length;
  /** 종류가 둘 이상이면 맨 위에 바로가기를 둔다 (지급요청이 많으면 프로젝트 결재가 맨 아래에 묻혔다) */
  const jumps = [
    box.returned.list.length ? { id: "inbox-back", label: "반려된 내 페이먼트", short: "반려", n: box.returned.total } : null,
    box.returnedPros.list.length ? { id: "inbox-back-pro", label: "반려된 내 프로젝트", short: "프로젝트 반려", n: box.returnedPros.total } : null,
    box.returnedLeaves.length ? { id: "inbox-back-leave", label: "반려된 내 연차·휴가", short: "연차 반려", n: box.returnedLeaves.length } : null,
    box.drafts.list.length ? { id: "inbox-draft", label: "승인요청 전 내 페이먼트", short: "요청 전", n: box.drafts.total } : null,
    box.proDrafts.list.length ? { id: "inbox-draft-pro", label: "승인요청 전 내 프로젝트", short: "프로젝트 요청 전", n: box.proDrafts.total } : null,
    box.leaves.length ? { id: "inbox-leave", label: "연차·휴가", n: box.leaves.length } : null,
    box.pays.length ? { id: "inbox-pay", label: "페이먼트", n: box.payCount } : null,
    box.pros.length ? { id: "inbox-pro", label: "프로젝트", n: box.proCount } : null,
    box.gone.pays.list.length ? { id: "inbox-gone-pay", label: "등록자가 처리할 수 없는 페이먼트", short: "등록자 없음", n: box.gone.pays.total } : null,
    box.gone.pros.list.length ? { id: "inbox-gone-pro", label: "등록자가 처리할 수 없는 프로젝트", short: "프로젝트 등록자 없음", n: box.gone.pros.total } : null,
    box.stuck.list.length ? { id: "inbox-stuck", label: "팀장이 없어 보류된 프로젝트", short: "프로젝트 보류", n: box.stuck.total } : null,
    box.stuckPays.list.length ? { id: "inbox-stuck-pay", label: "팀장이 없어 보류된 페이먼트", short: "보류", n: box.stuckPays.total } : null,
    box.inFlight.list.length ? { id: "inbox-mine", label: "결재 중인 내 페이먼트", short: "결재 중", n: box.inFlight.total } : null,
    box.inFlightPros.list.length ? { id: "inbox-mine-pro", label: "결재 중인 내 프로젝트", short: "프로젝트 결재 중", n: box.inFlightPros.total } : null,
    box.inFlightLeaves.length ? { id: "inbox-mine-leave", label: "결재 중인 내 연차·휴가", short: "연차 결재 중", n: box.inFlightLeaves.length } : null,
  ].filter((x): x is { id: string; label: string; short?: string; n: number } => !!x);

  return (
    <div className="m-page inbox">
      <div className="head">
        <h1>결재·일정</h1>
        {tabs(staff ? { n: back, what: "반려" } : { n: box.leaves.length + box.payCount + box.proCount, what: "결재 대기" })}
        {jumps.length > 1 && (
          <nav className="inbox-jump" aria-label="결재 종류 바로가기">
            {jumps.map((j) => <a key={j.id} className={j.id.startsWith("inbox-back") ? "btn back" : "btn"} href={`#${j.id}`} aria-label={`${j.label} ${j.n}건`}>{j.short ? <><span className="pc-only">{j.label}</span><span className="m-only">{j.short}</span></> : j.label} <b>{j.n}건</b></a>)}
          </nav>
        )}
      </div>
      <RiseRows />
      <Flash q={q} />
      {box.cutover && <p className="flash warn"><Link href={box.cutover.href}>{box.cutover.text}<LinkWait /></Link></p>}
      <HomeBand main={box.main} plans={box.plans} />
      {nothing && (
        <div className="panel inbox-empty">
          <p>결재할 건이 없습니다.</p>
          <div className="row-actions"><Link className="btn primary" href="/projects">프로젝트 보기</Link><Link className="btn" href="/payments">페이먼트 보기</Link></div>
        </div>
      )}
      {!nothing && !staff && !box.leaves.length && !box.pays.length && !box.pros.length && <p className="muted">결재할 건이 없습니다.</p>}
      <ReturnedSection me={me} box={box} />
      <ReturnedProSection me={me} box={box} />
      <ReturnedLeaveSection box={box} />
      <DraftSection me={me} box={box} />
      <DraftProSection me={me} st={st} box={box} />
      <LeaveSection st={st} box={box} sc={sc} />
      <PaySection me={me} st={st} box={box} sc={sc} />
      <ProSection me={me} st={st} box={box} sc={sc} />
      <GonePaySection box={box} />
      <GoneProSection st={st} box={box} />
      <StuckSection box={box} />
      <StuckPaySection box={box} />
      <InFlightSection me={me} st={st} box={box} />
      <InFlightProSection me={me} box={box} />
      <InFlightLeaveSection me={me} box={box} />
    </div>
  );
}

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
import { awaitingCount } from "@/lib/repo/awaiting";
import { CAL_PATH } from "@/lib/repo/calendar";
import { CalendarTab } from "./calendar";
import { INBOX_SORT, loadInbox } from "./load";
import { DraftSection, InFlightProSection, InFlightSection, LeaveSection, PaySection, ProSection, ReturnedProSection, ReturnedSection, StuckPaySection, StuckSection } from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "결재·일정" };

/**
 * 결재·일정: 탭 둘. 「캘린더」(?tab=cal)는 calendar.tsx, 기본 탭은 「결재 대기」다.
 * 결재 대기: 내가 고쳐 다시 올리거나 승인요청할 것(반려된 내 페이먼트·프로젝트, 승인요청 전 내 페이먼트)이 맨 위이고,
 * 내가 지금 승인·반려할 수 있는 연차·휴가, 페이먼트와 프로젝트, 관리팀에게만 팀장이 없어 멈춘 프로젝트·페이먼트,
 * 내가 올려 결재 중인 페이먼트·프로젝트 차례로 보여 준다. 건수(탭·메뉴)는 결재할 것만 센다.
 * 무엇을 모으는지는 load.ts, 묶음마다 그리는 것은 parts.tsx.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const tabs = (n: number, cal = false) => (
    <SegTabs>
      <Link href="/inbox" aria-current={cal ? undefined : "page"}>결재 대기 {n}<LinkWait /></Link>
      <Link href={CAL_PATH} aria-current={cal ? "page" : undefined}>캘린더<LinkWait /></Link>
    </SegTabs>
  );
  if (q.tab === "cal")
    return (
      <div className="m-page inbox cal">
        {/* 가로 쪽: 세로로 찍으면 하루짜리 행사 칸에 번호와 팀 이름만 남고 행사명이 사라진다 */}
        <style>{"@media print { @page { size: A4 landscape; margin: 12mm; } }"}</style>
        <div className="head"><h1>결재·일정</h1>{tabs(await awaitingCount(me), true)}</div>
        <CalendarTab me={me} q={q} />
      </div>
    );
  const sort = parseSort(q, INBOX_SORT);
  const [st, box] = await Promise.all([getSettings(), loadInbox(me, sort)]);
  const sc: SortCtx = { base: "/inbox", params: {}, sort };
  const nothing = !box.leaves.length && !box.pays.length && !box.pros.length && !box.returned.list.length && !box.returnedPros.list.length && !box.drafts.list.length && !box.inFlight.list.length && !box.inFlightPros.list.length && !box.stuck.list.length && !box.stuckPays.list.length;
  /** 종류가 둘 이상이면 맨 위에 바로가기를 둔다 (지급요청이 많으면 프로젝트 결재가 맨 아래에 묻혔다) */
  const jumps = [
    box.returned.list.length ? { id: "inbox-back", label: "반려된 내 페이먼트", short: "반려", n: box.returned.total } : null,
    box.returnedPros.list.length ? { id: "inbox-back-pro", label: "반려된 내 프로젝트", short: "프로젝트 반려", n: box.returnedPros.total } : null,
    box.drafts.list.length ? { id: "inbox-draft", label: "승인요청 전 내 페이먼트", short: "요청 전", n: box.drafts.total } : null,
    box.leaves.length ? { id: "inbox-leave", label: "연차·휴가", n: box.leaves.length } : null,
    box.pays.length ? { id: "inbox-pay", label: "페이먼트", n: box.payCount } : null,
    box.pros.length ? { id: "inbox-pro", label: "프로젝트", n: box.proCount } : null,
    box.stuck.list.length ? { id: "inbox-stuck", label: "팀장이 없어 보류된 프로젝트", short: "프로젝트 보류", n: box.stuck.total } : null,
    box.stuckPays.list.length ? { id: "inbox-stuck-pay", label: "팀장이 없어 보류된 페이먼트", short: "보류", n: box.stuckPays.total } : null,
    box.inFlight.list.length ? { id: "inbox-mine", label: "결재 중인 내 페이먼트", short: "결재 중", n: box.inFlight.total } : null,
    box.inFlightPros.list.length ? { id: "inbox-mine-pro", label: "결재 중인 내 프로젝트", short: "프로젝트 결재 중", n: box.inFlightPros.total } : null,
  ].filter((x): x is { id: string; label: string; short?: string; n: number } => !!x);

  return (
    <div className="m-page inbox">
      <div className="head">
        <h1>결재·일정</h1>
        {tabs(box.leaves.length + box.payCount + box.proCount)}
        {jumps.length > 1 && (
          <nav className="inbox-jump" aria-label="결재 종류 바로가기">
            {jumps.map((j) => <a key={j.id} className={j.id === "inbox-back" || j.id === "inbox-back-pro" ? "btn back" : "btn"} href={`#${j.id}`} aria-label={`${j.label} ${j.n}건`}>{j.short ? <><span className="pc-only">{j.label}</span><span className="m-only">{j.short}</span></> : j.label} <b>{j.n}건</b></a>)}
          </nav>
        )}
      </div>
      <RiseRows />
      <Flash q={q} />
      <HomeBand main={box.main} plans={box.plans} />
      {nothing && (
        <div className="panel inbox-empty">
          <p>결재할 건이 없습니다.</p>
          <div className="row-actions"><Link className="btn primary" href="/projects">프로젝트 보기</Link><Link className="btn" href="/payments">페이먼트 보기</Link></div>
        </div>
      )}
      {!nothing && !box.leaves.length && !box.pays.length && !box.pros.length && <p className="muted">결재할 건이 없습니다.</p>}
      <ReturnedSection me={me} box={box} />
      <ReturnedProSection me={me} box={box} />
      <DraftSection me={me} box={box} />
      <LeaveSection st={st} box={box} sc={sc} />
      <PaySection me={me} st={st} box={box} sc={sc} />
      <ProSection me={me} st={st} box={box} sc={sc} />
      <StuckSection box={box} />
      <StuckPaySection box={box} />
      <InFlightSection me={me} st={st} box={box} />
      <InFlightProSection me={me} box={box} />
    </div>
  );
}

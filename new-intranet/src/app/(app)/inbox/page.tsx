import Link from "next/link";
import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { getSettings } from "@/lib/settings";
import { Flash } from "@/components/Flash";
import { parseSort } from "@/lib/sort";
import type { SortCtx } from "@/components/SortTh";
import { INBOX_SORT, loadInbox } from "./load";
import { InFlightProSection, InFlightSection, PaySection, ProSection, ReturnedProSection, ReturnedSection, StuckPaySection, StuckSection } from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "결재 대기" };

/**
 * 결재 대기(휴대폰 첫 화면, 결재할 것이 있으면 PC도): 내가 지금 승인·반려할 수 있는 페이먼트와 프로젝트, 반려되어 돌아온 내 페이먼트·프로젝트,
 * 내가 올려 결재 중인 페이먼트·프로젝트, 그리고 관리팀에게만 팀장이 없어 멈춘 프로젝트·페이먼트를 모아 보여 준다.
 * 무엇을 모으는지는 load.ts, 묶음마다 그리는 것은 parts.tsx.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const sort = parseSort(q, INBOX_SORT);
  const [st, box] = await Promise.all([getSettings(), loadInbox(me, sort)]);
  const sc: SortCtx = { base: "/inbox", params: {}, sort };
  const nothing = !box.pays.length && !box.pros.length && !box.returned.list.length && !box.returnedPros.list.length && !box.inFlight.list.length && !box.inFlightPros.list.length && !box.stuck.list.length && !box.stuckPays.list.length;
  /** 종류가 둘 이상이면 맨 위에 바로가기를 둔다 (지급요청이 많으면 프로젝트 결재가 맨 아래에 묻혔다) */
  const jumps = [
    box.pays.length ? { id: "inbox-pay", label: "페이먼트", n: box.payCount } : null,
    box.pros.length ? { id: "inbox-pro", label: "프로젝트", n: box.proCount } : null,
    box.stuck.list.length ? { id: "inbox-stuck", label: "팀장이 없어 멈춘 프로젝트", n: box.stuck.total } : null,
    box.stuckPays.list.length ? { id: "inbox-stuck-pay", label: "팀장이 없어 멈춘 페이먼트", n: box.stuckPays.total } : null,
    box.returned.list.length ? { id: "inbox-back", label: "반려되어 돌아온 내 페이먼트", n: box.returned.total } : null,
    box.returnedPros.list.length ? { id: "inbox-back-pro", label: "반려되어 돌아온 내 프로젝트", n: box.returnedPros.total } : null,
    box.inFlight.list.length ? { id: "inbox-mine", label: "결재 중인 내 페이먼트", n: box.inFlight.total } : null,
    box.inFlightPros.list.length ? { id: "inbox-mine-pro", label: "결재 중인 내 프로젝트", n: box.inFlightPros.total } : null,
  ].filter((x): x is { id: string; label: string; n: number } => !!x);

  return (
    <div className="m-page inbox">
      <div className="head">
        <h1>결재 대기</h1>
        {jumps.length > 1 && (
          <nav className="inbox-jump" aria-label="결재 종류 바로가기">
            {jumps.map((j) => <a key={j.id} className="btn" href={`#${j.id}`}>{j.label} <b>{j.n}건</b></a>)}
          </nav>
        )}
      </div>
      <Flash q={q} />
      {nothing && (
        <div className="panel inbox-empty">
          <p>지금 결재할 것이 없습니다.</p>
          <div className="row-actions"><Link className="btn primary" href="/projects">프로젝트 보기</Link><Link className="btn" href="/payments">페이먼트 보기</Link></div>
        </div>
      )}
      {!nothing && !box.pays.length && !box.pros.length && <p className="muted">지금 결재할 것은 없습니다.</p>}
      <PaySection me={me} st={st} box={box} sc={sc} />
      <ProSection me={me} st={st} box={box} sc={sc} />
      <StuckSection box={box} />
      <StuckPaySection box={box} />
      <ReturnedSection me={me} box={box} />
      <ReturnedProSection me={me} box={box} />
      <InFlightSection me={me} st={st} box={box} />
      <InFlightProSection me={me} box={box} />
    </div>
  );
}

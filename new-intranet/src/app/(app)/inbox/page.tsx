import Link from "next/link";
import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { getSettings } from "@/lib/settings";
import { Flash } from "@/components/Flash";
import { loadInbox } from "./load";
import { PaySection, ProSection, ReturnedSection, StuckPaySection, StuckSection } from "./parts";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "결재 대기" };

/**
 * 결재 대기(휴대폰용 첫 화면): 내가 지금 승인·반려할 수 있는 지급요청과 프로젝트, 반려되어 돌아온 내 지급요청,
 * 그리고 관리팀에게만 팀장이 없어 멈춘 프로젝트·페이먼트를 모아 보여 준다.
 * 무엇을 모으는지는 load.ts, 묶음마다 그리는 것은 parts.tsx.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const [st, box] = await Promise.all([getSettings(), loadInbox(me)]);
  const nothing = !box.pays.length && !box.pros.length && !box.returned.list.length && !box.stuck.length && !box.stuckPays.length;
  /** 종류가 둘 이상이면 맨 위에 바로가기를 둔다 (지급요청이 많으면 프로젝트 결재가 맨 아래에 묻혔다) */
  const jumps = [
    box.pays.length ? { id: "inbox-pay", label: "페이먼트", n: box.payCount } : null,
    box.pros.length ? { id: "inbox-pro", label: "프로젝트", n: box.proCount } : null,
    box.returned.list.length ? { id: "inbox-back", label: "반려되어 돌아온 내 페이먼트", n: box.returned.total } : null,
  ].filter((x): x is { id: string; label: string; n: number } => !!x);

  return (
    <div className="m-page inbox">
      <div className="head"><h1>결재 대기</h1></div>
      <Flash q={q} />
      {jumps.length > 1 && (
        <nav className="inbox-jump" aria-label="결재 종류 바로가기">
          {jumps.map((j) => <a key={j.id} className="btn" href={`#${j.id}`}>{j.label} <b>{j.n}건</b></a>)}
        </nav>
      )}
      {nothing && (
        <div className="panel inbox-empty">
          <p>지금 결재할 것이 없습니다.</p>
          <div className="row-actions"><Link className="btn primary" href="/projects">프로젝트 보기</Link><Link className="btn" href="/payments">페이먼트 보기</Link></div>
        </div>
      )}
      <PaySection me={me} st={st} box={box} />
      <ProSection box={box} />
      <StuckSection box={box} />
      <StuckPaySection box={box} />
      <ReturnedSection box={box} />
    </div>
  );
}

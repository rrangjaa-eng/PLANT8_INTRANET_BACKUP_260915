import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/ActionForm";
import { Flash } from "@/components/Flash";
import { PaperPrint, PaperSheet } from "@/components/LeavePaper";
import { LinkWait } from "@/components/LinkWait";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { SegTabs } from "@/components/SegTabs";
import { kstTodayIso } from "@/lib/dates";
import { snapshot } from "@/lib/db";
import { idOf, sp, withMsg } from "@/lib/form";
import { heldDays, PAPER_TITLE, PLAN_TITLE, spansOf } from "@/lib/leavePromo";
import { daysText } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import { personName } from "@/lib/personName";
import { leaveHome } from "@/lib/repo/leave";
import { canPlan, gotDate, paperPage, paperVer, seesPaper } from "@/lib/repo/leavePromo";
import { sameId } from "@/lib/roles";
import { requireUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { logoOf } from "@/lib/siteLogo";
import { AskDays } from "../../AskDays";
import { LeaveClosed } from "../../parts";
import { PlanRows } from "../../PlanRows";
import { readPaperAction, submitPlanAction } from "../../promo/actions";
import { paperData } from "../paperData";

/** 받은 문서(본인): 받음을 확인하고, 연차 사용계획서를 내거나 날짜를 바꾼다. 종이로 전달한 직원의 계획서는 관리팀이 여기서 입력한다 */
export default async function LeavePaperPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const me = await requireUser(), st = await getSettings();
  if (!st.leaveOn) return <LeaveClosed me={me} />;
  const q = sp(await searchParams), id = idOf((await params).id), today = kstTodayIso(), x = await snapshot((c) => paperPage(id, c, today));
  // 볼 수 없는 문서도 없는 문서와 같은 답. 전환·되살리기로 사라진 문서의 링크가 메일에 남아 있다
  if (!x || !seesPaper(me, x.paper)) redirect(withMsg(leaveHome(me), "문서가 없습니다.", "error"));
  const { paper: p, rule, off, asks } = x, mine = sameId(me.neo_id, p.neo_id), write = !!rule && canPlan(me, p);
  const plan = q.doc === "plan" && p.step === 1 && (!!p.plan_at || write), at = `/leave/papers/${p.id}`;
  const stamp = { site: st.siteName, logo: logoOf(st), printed: { at: Date.now(), by: personName(me.neo_name, me.neo_id) } };
  /** 인쇄할 문서가 있는가: 아직 내지 않은 계획서면 없다(없는데 has-print 를 붙이면 백지가 나온다) */
  const doc = !plan || !!p.plan_at;
  const shown = { p: paperData(p), kind: plan ? "plan" as const : "paper" as const, off, stamp };
  const held = new Set(heldDays(p.days, new Set(rule?.busy)).map((d) => d.date)), later = p.days.filter((d) => d.state === "예정" && !held.has(d.date) && d.date >= today), missed = p.days.filter((d) => d.state === "미사용" && !held.has(d.date));
  return (
    <div className={`report m-page${doc ? " has-print" : ""}`}>
      <div className="head"><h1>{plan ? PLAN_TITLE : PAPER_TITLE[p.step]}</h1>
        {p.step === 1 && p.plan_at && <SegTabs><Link href={at} aria-current={plan ? undefined : "page"}>촉구서<LinkWait /></Link><Link href={`${at}?doc=plan`} aria-current={plan ? "page" : undefined}>사용계획서<LinkWait /></Link></SegTabs>}
        <span className="row-actions">
          <Link className="btn" href={mine ? "/leave" : `/leave/promo?view=${p.id}`}>목록<LinkWait /></Link>
          {doc && <PrintButton label="출력" />}
          {!plan && mine && !gotDate(p) && <ActionForm action={readPaperAction}><input type="hidden" name="id" value={p.id} /><button className="btn primary">받음 확인</button></ActionForm>}
          {!plan && write && gotDate(p) && <Link className="btn primary" href={`${at}?doc=plan`}>{p.plan_at ? "날짜 변경" : `${PLAN_TITLE} 작성`}<LinkWait /></Link>}
        </span>
      </div>
      <Flash q={q} />
      {mine && asks.length > 0 && <div className="panel"><AskDays asks={asks} /></div>}
      {plan && write && (
        <div className="panel">
          <h2>사용할 날짜</h2>
          {missed.length > 0 && <p className="chip danger">미사용: {spansOf(missed, off).map((s) => `${periodText(s.from, s.to)} (${daysText(s.q)})`).join(", ")}</p>}
          <ActionForm action={submitPlanAction} ver={paperVer(p)}>
            <input type="hidden" name="id" value={p.id} />
            <PlanRows rule={rule} spans={spansOf(later, off)} send={p.plan_at ? "변경 제출" : "제출"} />
          </ActionForm>
        </div>
      )}
      {doc && <><div className="panel"><PaperSheet {...shown} /></div><PaperPrint {...shown} /></>}
      <PrintUnsaved />
    </div>
  );
}

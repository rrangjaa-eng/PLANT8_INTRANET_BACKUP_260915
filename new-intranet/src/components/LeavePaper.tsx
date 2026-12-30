import type { ReactNode } from "react";
import { weekday } from "@/lib/holidays";
import { yearOfDate } from "@/lib/dates";
import { DAY, daysText, type PromoGroup } from "@/lib/leaveRules";
import { COMPANY_DAY, docNo, PAPER_TITLE, paperText, PLAN_TITLE, replyBy, spansOf, type DayState, type PromoStep } from "@/lib/leavePromo";
import { dotDate } from "@/lib/leaveText";
import { PrintFoot, PrintHead, type PrintStamp } from "./PrintHead";

/** 문서에 적는 것. 보내기 전 미리 보기와 보낸 문서(repo/leavePromo.FullPaper)가 같은 모양을 쓴다 */
export type PaperData = {
  step: PromoStep; doc_year: number | null; doc_no: number | null; /** 보낸 날(미리 보기는 오늘) */ date: string; name: string; team: string; hire_date: string; expires: string; grp: PromoGroup;
  granted_q: number; used_q: number; q: number; ceo_name: string; /** 1차를 보낸 날. 2차에만 */ first_date: string | null; days: DayState[];
  /** 받은 날 */ got: string | null; plan_at?: string | null; check_at?: string | null; check_name?: string | null;
};
export type PaperKind = "paper" | "plan";

/** 빈 칸도 한 줄 높이를 지키게 */
const BLANK = "\u00a0";
const longDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${y}년 ${m}월 ${d}일`; };
const dayText = (iso: string) => `${dotDate(iso)} (${"일월화수목금토"[weekday(iso)]})`;

function Info({ rows }: { rows: [string, string, string, string][] }) {
  return (
    <table className="pd-info">
      <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
      <tbody>{rows.map(([a, b, c, d]) => <tr key={a}><th>{a}</th><td className="l">{b}</td><th>{c}</th><td className="l">{d}</td></tr>)}</tbody>
    </table>
  );
}
function Counts({ title, cells, strong }: { title: string; cells: [string, string][]; strong: number }) {
  return (
    <>
      <h2>{title}</h2>
      <table>
        <thead><tr>{cells.map(([k]) => <th key={k}>{k}</th>)}</tr></thead>
        <tbody><tr>{cells.map(([k, v], i) => <td key={k} className={i === strong ? "strong" : undefined}>{v || BLANK}</td>)}</tr></tbody>
      </table>
    </>
  );
}
/** 날짜 표. 빈 줄은 종이에 손으로 적는 자리다 */
function Days({ title, days, off, blank }: { title: string; days: DayState[]; off: ReadonlySet<string>; blank: number }) {
  const list = spansOf(days, off);
  return (
    <>
      <h2>{title}</h2>
      <table>
        <thead><tr><th>번호</th><th>시작일</th><th>종료일</th><th>일수</th></tr></thead>
        <tbody>
          {list.map((s, i) => <tr key={s.from}><td>{i + 1}</td><td>{dayText(s.from)}</td><td>{dayText(s.to)}</td><td>{daysText(s.q)}{s.state === "미사용" && " (미사용)"}</td></tr>)}
          {Array.from({ length: Math.max(0, blank - list.length) }, (_, i) => <tr key={`b${i}`}><td>{list.length + i + 1}</td><td>{BLANK}</td><td>{BLANK}</td><td>{BLANK}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

/** 연차 사용 촉구서·사용 시기 지정 통보서·사용계획서. 화면의 미리 보기와 종이가 이 하나를 그린다 */
export function LeavePaper({ p, kind, off, stamp }: { p: PaperData; kind: PaperKind; off: ReadonlySet<string>; stamp: PrintStamp }) {
  const plan = kind === "plan", no = docNo(p) || "보낼 때 정해짐", { lead, law } = paperText(p), planQ = p.days.reduce((n, d) => n + d.q, 0);
  const head = (title: string, sub: ReactNode) => <PrintHead title={title} sub={sub} {...stamp}><></></PrintHead>;
  if (plan) return (
    <>
      {head(PLAN_TITLE, `문서번호 ${no}에 대한 회신${p.plan_at ? ` · ${dotDate(p.plan_at.slice(0, 10))}` : ""}`)}
      <Info rows={[["제출하는 사람", p.name, "팀", p.team], ["촉구 받은 날", p.got ? dotDate(p.got) : "", "제출 기한", p.got ? dotDate(replyBy(p.got)) : ""]]} />
      <p>회사의 연차 사용 촉구에 따라, 사용하지 않은 연차를 아래 날짜에 사용하겠습니다.</p>
      <Counts title="사용하지 않은 연차" strong={1} cells={[["사용하지 않은 연차", daysText(p.q)], ["이번에 정한 일수", daysText(planQ)], ["정하지 않은 일수", daysText(Math.max(0, p.q - planQ))], ["사용 기한", dotDate(p.expires)]]} />
      <Days title="사용할 날짜" days={p.days} off={off} blank={3} />
      <p className="muted">정하지 않은 일수가 있으면 근로기준법 제61조에 따라 회사가 날짜를 정하여 통보할 수 있습니다.</p>
      <div className="lp-sign">{p.plan_at && <p>{longDate(p.plan_at.slice(0, 10))}</p>}<p className="strong">제출자 {p.name} (서명)</p></div>
      <p className="lp-cut">회사 확인 <span>받은 날 {p.check_at ? dotDate(p.check_at.slice(0, 10)) : ""}</span><span>확인한 사람 {p.check_name}</span></p>
      <PrintFoot site={stamp.site} printed={stamp.printed} />
    </>
  );
  return (
    <>
      {head(PAPER_TITLE[p.step], `${p.step}차 · 문서번호 ${no} · ${dotDate(p.date)}`)}
      <Info rows={[["받는 사람", p.name, "팀", p.team], ["입사일", dotDate(p.hire_date), "사용 기한", dotDate(p.expires)]]} />
      <p>{lead}</p>
      <Counts title="사용하지 않은 연차" strong={2} cells={[
        ["부여", daysText(p.granted_q)], ["사용", daysText(p.used_q)], ["사용하지 않은 연차", daysText(p.granted_q - p.used_q)],
        p.step === 1 ? ["회신 기한", "받은 날부터 10일"] : ["1차 촉구일", p.first_date ? dotDate(p.first_date) : ""],
      ]} />
      {/* 촉구서의 날짜 칸은 늘 비운다: 직원이 낸 날짜는 사용계획서에 있다 */}
      {p.step === 1 ? <Days title="사용할 날짜 (직원 작성)" days={[]} off={off} blank={Math.min(6, Math.max(3, Math.ceil(p.q / DAY)))} /> : <Days title={COMPANY_DAY} days={p.days.map((d) => ({ ...d, state: "예정" }))} off={off} blank={0} />}
      <p className="muted">{law}</p>
      <div className="lp-sign"><p>{longDate(p.date)}</p><p className="strong">{stamp.site} 대표이사 {p.ceo_name}</p></div>
      <p className="lp-cut">위 문서를 받았습니다. <span>받은 날 {p.got ? longDate(p.got) : <>{yearOfDate(p.date)}년 <i /> 월 <i /> 일</>}</span><span>이름 {p.got ? p.name : <i />} <i /> (서명)</span></p>
      <PrintFoot site={stamp.site} printed={stamp.printed} />
    </>
  );
}
/** 화면의 종이 한 장 */
export const PaperSheet = (x: Parameters<typeof LeavePaper>[0]) => <div className="lp-sheet"><LeavePaper {...x} /></div>;
/** 찍히는 종이. 창 밖에 둔다(창은 인쇄에서 빠진다) */
export const PaperPrint = (x: Parameters<typeof LeavePaper>[0]) => <section className="print-doc lp-print" aria-hidden="true"><LeavePaper {...x} /></section>;

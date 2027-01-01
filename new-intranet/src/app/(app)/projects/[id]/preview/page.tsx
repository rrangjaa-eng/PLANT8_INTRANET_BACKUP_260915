import { logoOf } from "@/lib/siteLogo";
import { Fragment } from "react";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { showDate } from "@/lib/dates";
import { projectFor } from "@/lib/guards";
import { idOf, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { listLines } from "@/lib/repo/lines";
import { listProjects, projectSeen } from "@/lib/repo/projects";
import { leaderIdForSubteam } from "@/lib/repo/members";
import { gainCls, lineBenefit, lineTotals, projectActions, rateText } from "@/lib/rules";
import { Flash } from "@/components/Flash";
import { ProjectApprove } from "@/components/ProjectApprove";
import { REPORT_TOTAL, reportInfo, reportRate } from "@/lib/reportInfo";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { PopClose } from "@/components/Pop";
import { ListLink } from "@/components/ListLink";
import { orDash } from "@/components/Dash";
import { ReportPrint } from "@/components/ReportPrint";
import { getSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settingsRules";
import { listCode } from "@/lib/projectCode";
import { personName } from "@/lib/personName";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "완료보고서" };

/** 내 결재 차례인 프로젝트를 찾을 때 읽는 수 (결재 대기 화면의 MAX 처럼 넉넉히) */
const MAX_TURN = 500;

/** 완료보고서 미리보기 (옛 preview/list) */
export default async function PreviewPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const st = await getSettings();
  return snapshot(() => previewView(me, idOf(id), q, st)); // 읽는 것 전부를 한 시점으로(재-26). 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽는다
}

async function previewView(me: Member, id: number, q: Record<string, string>, st: Settings) {
  const p = await projectFor(me, id);
  const lines = await listLines(p.pro_num);
  const { expect, execute } = lineTotals(lines);
  // 내가 승인할 차례면 이 화면에서 바로 승인·반려한다. 차례와 「본 내용」 지문은 결재 대기와 같은 함수로 본다(대표 승인 취소는 목록에서만)
  const turn = (await listProjects({ awaitsMe: true, gyear: "all" }, me, 0, MAX_TURN)).list.find((x) => x.pro_num === p.pro_num);
  const acts = turn ? projectActions(me, turn, await leaderIdForSubteam(turn.subteam), Number(turn.writer_gone) === 1).filter((a) => a !== "manager" && a !== "ceoCancel") : [];
  const seen = turn && acts.length ? (await projectSeen([turn])).get(turn.pro_num) ?? "" : "";
  const info = reportInfo(p), rate = reportRate(expect, execute);
  // 등록일이 적힌 줄이 하나도 없으면(옛 자료) 칸째 그리지 않는다: 32줄 모두 빈칸인 칸이 남아 있었다(균형-16)
  const dated = lines.some((l) => showDate(l.app_date));
  return (
    <div className="report has-print m-page">
      <PrintUnsaved />
      <ReportPrint
        site={st.siteName} logo={logoOf(st)} printed={{ at: Date.now(), by: personName(me.neo_name, me.neo_id) }} code={listCode(p.project_name).code} info={info}
        lines={lines.map((l) => ({
          num: l.num, cate1: l.cate1_name ?? "", cate2: l.cate2_name ?? "", price: won(l.quo_price), qty: won(l.quo_soo), day: won(l.quo_day),
          expect: won(l.quo_expect), execute: won(l.quo_execute), benefit: won(lineBenefit(l)), company: l.company_text, remark: l.remark_text,
        }))}
        sumExpect={won(expect)} sumExecute={won(execute)} sumBenefit={won(expect - execute)} rate={rate}
      />
      {/* 머리(균형-16): 다른 상세 화면처럼 제목 왼쪽·버튼 오른쪽. 이름표는 표 머리처럼 한국어(예전엔 「Project / Size」 영어) */}
      <div className="head">
        <h1>완료보고서</h1>
        <div className="noprint row-actions"><PrintButton /><ListLink className="btn pop-hide" base="/projects">프로젝트 목록</ListLink><PopClose /></div>
      </div>
      <Flash q={q} />
      <dl className="meta">
        {info.map((x) => <Fragment key={x.label}><dt>{x.label}</dt><dd>{orDash(x.value)}</dd></Fragment>)}
      </dl>
      {/* 결재에 필요한 숫자를 표를 내리지 않고 본다. 인쇄에는 나오지 않는다(인쇄본은 표 아래 합계) */}
      <div className="sum-band all noprint">
        <span>견적금액</span><strong>{won(expect) || 0}<small>원</small></strong>
        {[["실행금액", `${won(execute) || 0}원`], ["매출이익", `${won(expect - execute) || 0}원`], ["수익률", rateText(expect, execute)]].map(([k, v]) => <span key={k} className="fact">{k}<b className={execute > expect && k !== "실행금액" ? "loss" : undefined}>{v}</b></span>)}
      </div>
      {turn && acts.length > 0 && (
        <div className="row-actions noprint">
          {acts.map((a) => <ProjectApprove key={a} p={turn} a={a} seen={seen} back={`/projects/${p.pro_num}/preview`} reasons={st.projectRejectReasons} sums={null} poReasons={st.poReasons} full />)}
        </div>
      )}
      <table className="m-lines done-report">
        <thead>
          <tr><th className="l">대분류</th><th className="l">소분류</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="n">실행가</th><th className="n">매출이익</th><th className="co">업체명</th><th className="l">비고</th>{dated && <th>등록일</th>}</tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}>
              <td className="l m-no">{l.cate1_name}</td><td className="l m-title plain">{l.cate2_name}</td>
              <td className="n" data-l="단가">{won(l.quo_price)}</td><td className="n" data-l="수량">{won(l.quo_soo)}</td><td className="n" data-l="일">{won(l.quo_day)}</td>
              <td className="n" data-l="견적가">{won(l.quo_expect)}</td><td className="n k" data-l="실행가">{won(l.quo_execute)}</td><td className={`n k ${gainCls(l.quo_expect ?? 0, l.quo_execute ?? 0) ?? ""}`} data-l="매출이익">{won(lineBenefit(l))}</td>
              <td className="co" data-l="업체명" title={l.company_text || undefined}>{l.company_text}</td><td className="wrap" data-l="비고">{l.remark_text}</td>{dated && <td className="reg" data-l="등록일">{showDate(l.app_date)}</td>}
            </tr>
          ))}
          {!lines.length && <tr><td colSpan={dated ? 11 : 10} className="c muted m-title">등록된 견적 항목이 없습니다.</td></tr>}
        </tbody>
        <tfoot>
          <tr className="total"><td colSpan={5} className="m-title">{REPORT_TOTAL}</td><td className="n" data-l="견적금액">{won(expect)}</td><td className="n" data-l="실행금액">{won(execute)}</td><td className="n" data-l="매출이익">{won(expect - execute)}</td><td colSpan={dated ? 3 : 2} className="m-note">{rate}</td></tr>
        </tfoot>
      </table>
    </div>
  );
}

import { logoOf } from "@/lib/siteLogo";
import { Fragment } from "react";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { showDate } from "@/lib/dates";
import { projectFor } from "@/lib/guards";
import { idOf } from "@/lib/form";
import { won } from "@/lib/money";
import { listLines } from "@/lib/repo/lines";
import { gainCls, lineBenefit, lineTotals } from "@/lib/rules";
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

/** 완료보고서 미리보기 (옛 preview/list) */
export default async function PreviewPage(props: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const { id } = await props.params;
  const st = await getSettings();
  return snapshot(() => previewView(me, idOf(id), st)); // 읽는 것 전부를 한 시점으로(재-26). 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽는다
}

async function previewView(me: Member, id: number, st: Settings) {
  const p = await projectFor(me, id);
  const lines = await listLines(p.pro_num);
  const { expect, execute } = lineTotals(lines);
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
      <dl className="meta">
        {info.map((x) => <Fragment key={x.label}><dt>{x.label}</dt><dd>{orDash(x.value)}</dd></Fragment>)}
      </dl>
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

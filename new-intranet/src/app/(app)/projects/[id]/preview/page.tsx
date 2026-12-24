import { requireUser } from "@/lib/session";
import { showDate, showDates, kstTodayDot } from "@/lib/dates";
import { projectFor } from "@/lib/guards";
import { idOf } from "@/lib/form";
import { won } from "@/lib/money";
import { listLines } from "@/lib/repo/lines";
import { lineBenefit, lineCompanyText, lineRemarkText, lineTotals, rateText } from "@/lib/rules";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { PopClose } from "@/components/Pop";
import Link from "next/link";
import { ListLink } from "@/components/ListLink";
import { ReportPrint } from "@/components/ReportPrint";
import { getSettings } from "@/lib/settings";
import { listCode } from "@/lib/projectCode";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "완료보고서" };

/** 완료보고서 미리보기 (옛 preview/list) */
export default async function PreviewPage(props: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const { id } = await props.params;
  const p = await projectFor(me, idOf(id));
  const [lines, st] = await Promise.all([listLines(p.pro_num), getSettings()]);
  const { expect, execute } = lineTotals(lines);
  return (
    <div className="report has-print m-page">
      <PrintUnsaved />
      <ReportPrint
        site={st.siteName} printed={kstTodayDot()} code={listCode(p.project_name).code} project={p.project_name ?? ""} target={p.project_target ?? ""}
        eventDate={showDates(p.project_date)} place={p.project_place ?? ""} client={p.client_kor ?? ""}
        lines={lines.map((l) => ({
          num: l.num, cate1: l.cate1_name ?? "", cate2: l.cate2_name ?? "", price: won(l.quo_price), qty: won(l.quo_soo), day: won(l.quo_day),
          expect: won(l.quo_expect), execute: won(l.quo_execute), benefit: won(lineBenefit(l)), company: lineCompanyText(l), remark: lineRemarkText(l),
        }))}
        sumExpect={won(expect)} sumExecute={won(execute)} sumBenefit={won(expect - execute)} rate={rateText(expect, execute)}
      />
      <div className="noprint row-actions"><PrintButton /><ListLink className="btn pop-hide" base="/projects">프로젝트 목록</ListLink><PopClose /></div>
      <h1 className="c">완료보고서</h1>
      <dl className="meta">
        <dt>Project</dt><dd>{p.project_name}</dd>
        <dt>Size</dt><dd>{p.project_target}</dd>
        <dt>Date</dt><dd>{showDates(p.project_date)}</dd>
        <dt>Venue</dt><dd>{p.project_place}</dd>
      </dl>
      <table className="m-lines">
        <thead>
          <tr><th>대분류</th><th>소분류</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">최종견적가</th><th className="n">최종실행가</th><th className="n">매출이익</th><th className="co">업체명</th><th>비고</th><th>등록일</th></tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}>
              <td className="m-no">{l.cate1_name}</td><td className="m-title">{l.cate2_name}</td>
              <td className="n" data-l="단가">{won(l.quo_price)}</td><td className="n" data-l="수량">{won(l.quo_soo)}</td><td className="n" data-l="일">{won(l.quo_day)}</td>
              <td className="n" data-l="최종견적가">{won(l.quo_expect)}</td><td className="n" data-l="최종실행가">{won(l.quo_execute)}</td><td className="n" data-l="매출이익">{won(lineBenefit(l))}</td>
              <td className="co" data-l="업체명" title={lineCompanyText(l) || undefined}>{lineCompanyText(l)}</td><td className="wrap" data-l="비고">{lineRemarkText(l)}</td><td data-l="등록일">{showDate(l.app_date)}</td>
            </tr>
          ))}
          {!lines.length && <tr><td colSpan={11} className="c muted m-title">등록된 견적 줄이 없습니다.</td></tr>}
        </tbody>
        <tfoot>
          <tr className="total"><td colSpan={5} className="m-title">총합계</td><td className="n" data-l="최종견적가">{won(expect)}</td><td className="n" data-l="최종실행가">{won(execute)}</td><td className="n" data-l="매출이익">{won(expect - execute)}</td><td className="m-note">Vat 별도</td><td colSpan={2} /></tr>
        </tfoot>
      </table>
    </div>
  );
}

import { requireUser } from "@/lib/session";
import { showDate, showDates, kstTodayDot } from "@/lib/dates";
import { projectFor } from "@/lib/guards";
import { idOf } from "@/lib/form";
import { won } from "@/lib/money";
import { listLines } from "@/lib/repo/lines";
import { lineBenefit, lineTotals, rateText } from "@/lib/rules";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { PopClose } from "@/components/Pop";
import { ListLink } from "@/components/ListLink";
import { orDash } from "@/components/Dash";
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
  // 등록일이 적힌 줄이 하나도 없으면(옛 자료) 칸째 그리지 않는다: 32줄 모두 빈칸인 칸이 남아 있었다(균형-16)
  const dated = lines.some((l) => showDate(l.app_date));
  return (
    <div className="report has-print m-page">
      <PrintUnsaved />
      <ReportPrint
        site={st.siteName} printed={kstTodayDot()} code={listCode(p.project_name).code} project={p.project_name ?? ""} target={p.project_target ?? ""}
        eventDate={showDates(p.project_date)} place={p.project_place ?? ""} client={p.client_kor ?? ""}
        lines={lines.map((l) => ({
          num: l.num, cate1: l.cate1_name ?? "", cate2: l.cate2_name ?? "", price: won(l.quo_price), qty: won(l.quo_soo), day: won(l.quo_day),
          expect: won(l.quo_expect), execute: won(l.quo_execute), benefit: won(lineBenefit(l)), company: l.company_text, remark: l.remark_text,
        }))}
        sumExpect={won(expect)} sumExecute={won(execute)} sumBenefit={won(expect - execute)} rate={rateText(expect, execute)}
      />
      {/* 머리(균형-16): 다른 상세 화면처럼 제목 왼쪽·버튼 오른쪽. 이름표는 표 머리처럼 한국어(예전엔 「Project / Size」 영어) */}
      <div className="head">
        <h1>완료보고서</h1>
        <div className="noprint row-actions"><PrintButton /><ListLink className="btn pop-hide" base="/projects">프로젝트 목록</ListLink><PopClose /></div>
      </div>
      <dl className="meta">
        <dt>행사명</dt><dd>{p.project_name}</dd>
        <dt>규모</dt><dd>{orDash(p.project_target)}</dd>
        <dt>행사일</dt><dd>{orDash(showDates(p.project_date))}</dd>
        <dt>장소</dt><dd>{orDash(p.project_place)}</dd>
      </dl>
      <table className="m-lines">
        <thead>
          <tr><th>대분류</th><th>소분류</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">최종견적가</th><th className="n">최종실행가</th><th className="n">매출이익</th><th className="co">업체명</th><th>비고</th>{dated && <th>등록일</th>}</tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.num}>
              <td className="m-no">{l.cate1_name}</td><td className="m-title">{l.cate2_name}</td>
              <td className="n" data-l="단가">{won(l.quo_price)}</td><td className="n" data-l="수량">{won(l.quo_soo)}</td><td className="n" data-l="일">{won(l.quo_day)}</td>
              <td className="n" data-l="최종견적가">{won(l.quo_expect)}</td><td className="n" data-l="최종실행가">{won(l.quo_execute)}</td><td className="n" data-l="매출이익">{won(lineBenefit(l))}</td>
              <td className="co" data-l="업체명" title={l.company_text || undefined}>{l.company_text}</td><td className="wrap" data-l="비고">{l.remark_text}</td>{dated && <td data-l="등록일">{showDate(l.app_date)}</td>}
            </tr>
          ))}
          {!lines.length && <tr><td colSpan={dated ? 11 : 10} className="c muted m-title">등록된 견적 줄이 없습니다.</td></tr>}
        </tbody>
        <tfoot>
          <tr className="total"><td colSpan={5} className="m-title">총합계</td><td className="n" data-l="최종견적가">{won(expect)}</td><td className="n" data-l="최종실행가">{won(execute)}</td><td className="n" data-l="매출이익">{won(expect - execute)}</td><td className="m-note">Vat 별도</td><td colSpan={dated ? 2 : 1} /></tr>
        </tfoot>
      </table>
    </div>
  );
}

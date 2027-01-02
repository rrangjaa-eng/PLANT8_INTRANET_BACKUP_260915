import { REPORT_TOTAL, type ReportItem } from "@/lib/reportInfo";
import { quoteTotals, type QuotePrintLine } from "@/lib/quotePrint";
import { ROOM, roomy, textCell } from "@/lib/payPrint";
import { PrintFoot, PrintHead, type PrintStamp } from "./PrintHead";
import { PrintInfo } from "./PrintInfo";

/**
 * 견적서 인쇄용 문서. 완료보고서(ReportPrint)와 같은 머리·행사 정보·항목 표·꼬리를 쓴다.
 * 클라이언트에게 나가는 문서라 실행가·매출이익·업체는 받지 않는다(찍을 값은 lib/quotePrint 가 고른다).
 */
export function QuotePrint(props: PrintStamp & { code: string; info: ReportItem[]; lines: QuotePrintLine[]; sum: number }) {
  const p = props, total = quoteTotals(p.sum);
  return (
    <section className={`print-doc quote-print${roomy(p.lines.map((l) => [[l.cate1, 10], [l.cate2, 10], [l.remark, 10]]), ROOM.tall) ? " roomy" : ""}`} aria-hidden="true">
      <PrintHead title="견적서" sub={`${p.code ? `${p.code} · ` : ""}견적 ${p.lines.length}건`} site={p.site} logo={p.logo} printed={p.printed} unit="원" />
      <PrintInfo info={p.info} />
      <h2>견적 내역</h2>
      <table className="rp-lines">
        <thead>
          <tr><th className="l">대분류</th><th className="l">소분류</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="l">비고</th></tr>
        </thead>
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.num}>
              <td className="l">{l.cate1}</td><td className={textCell(l.cate2)}>{l.cate2}</td>
              <td className="n">{l.price}</td><td className="n">{l.qty}</td><td className="n">{l.day}</td>
              <td className="n">{l.expect}</td><td className={textCell(l.remark)}>{l.remark}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {[[REPORT_TOTAL, total.net], ["부가세 (10%)", total.vat], ["총합계 (부가세 포함)", total.gross]].map(([name, v]) => <tr key={name}><td colSpan={5}>{name}</td><td className="n">{v}</td><td /></tr>)}
        </tfoot>
      </table>
      <PrintFoot site={p.site} printed={p.printed} />
    </section>
  );
}

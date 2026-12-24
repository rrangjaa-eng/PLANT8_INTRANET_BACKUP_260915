import { PrintFoot, PrintHead, type PrintStamp } from "./PrintHead";

/**
 * 완료보고서 인쇄용 문서. 페이먼트·대조표처럼 화면 표를 그대로 찍지 않고 A4 세로 문서로 따로 짠다.
 *   - 합계는 마지막 쪽에 한 번만(쪽마다 되풀이되면 1쪽만 본 사람이 거기서 끝난 줄 안다).
 *   - 빈 「등록일」 칸은 넣지 않고(사용자 결정), 칸 폭은 글자에 맞춰 영어 낱말을 가운데서 자르지 않는다(globals.css .rp-lines).
 *   - 법인카드 줄의 업체 칸은 카드 번호만 있어 「법인카드 7564」로 적는다(줄을 읽을 때 만든 company_text, rules.lineCompanySql).
 */
export type ReportPrintLine = {
  num: number;
  cate1: string;
  cate2: string;
  price: string;
  qty: string;
  day: string;
  expect: string;
  execute: string;
  benefit: string;
  company: string;
  remark: string;
};

export function ReportPrint(props: PrintStamp & {
  code: string;
  project: string;
  target: string;
  eventDate: string;
  place: string;
  client: string;
  lines: ReportPrintLine[];
  sumExpect: string;
  sumExecute: string;
  sumBenefit: string;
  rate: string;
}) {
  const p = props;
  const dash = (v: string) => (v.trim() ? v : "-");
  return (
    <section className="print-doc report-print" aria-hidden="true">
      <PrintHead title="완료보고서" sub={`${p.code ? `${p.code} · ` : ""}견적 ${p.lines.length}줄`} site={p.site} printed={p.printed} unit="원" />

      <table className="pd-info">
        <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
        <tbody>
          <tr><th>행사명</th><td colSpan={3} className="strong">{dash(p.project)}</td></tr>
          <tr><th>클라이언트</th><td>{dash(p.client)}</td><th>행사일</th><td>{dash(p.eventDate)}</td></tr>
          <tr><th>장소</th><td>{dash(p.place)}</td><th>대상</th><td>{dash(p.target)}</td></tr>
        </tbody>
      </table>

      <h2>견적·실행 내역</h2>
      <table className="rp-lines">
        <thead>
          <tr><th>대분류</th><th>소분류</th><th>단가</th><th>수량</th><th>일</th><th>최종견적가</th><th>최종실행가</th><th>매출이익</th><th className="co">업체</th><th>비고</th></tr>
        </thead>
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.num}>
              <td className="l">{l.cate1}</td><td className="l">{l.cate2}</td>
              <td className="n">{l.price}</td><td className="n">{l.qty}</td><td className="n">{l.day}</td>
              <td className="n">{l.expect}</td><td className="n">{l.execute}</td><td className="n">{l.benefit}</td>
              <td className="l co" title={l.company || undefined}>{l.company}</td><td className="l">{l.remark}</td>
            </tr>
          ))}
          {!p.lines.length && <tr><td colSpan={10} className="c">등록된 견적 줄이 없습니다.</td></tr>}
        </tbody>
        <tfoot>
          <tr><td colSpan={5}>총합계 (부가세 별도)</td><td className="n">{p.sumExpect}</td><td className="n">{p.sumExecute}</td><td className="n">{p.sumBenefit}</td><td colSpan={2}>이익률 {p.rate}</td></tr>
        </tfoot>
      </table>
      <PrintFoot site={p.site} printed={p.printed} />
    </section>
  );
}

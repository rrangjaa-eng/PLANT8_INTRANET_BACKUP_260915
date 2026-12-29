import { Fragment } from "react";
import type { ReportItem } from "@/lib/reportInfo";

/** 견적서·완료보고서 인쇄본의 행사 정보 표(reportInfo): 첫 줄은 전체 폭, 나머지는 둘씩. 빈 값은 「-」 */
export function PrintInfo({ info }: { info: ReportItem[] }) {
  const [name, ...rest] = info;
  const pairs = rest.flatMap((x, i) => (i % 2 ? [] : [rest.slice(i, i + 2)]));
  const dash = (v: string) => (v.trim() ? v : "-");
  return (
    <table className="pd-info">
      <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
      <tbody>
        <tr><th>{name.label}</th><td colSpan={3} className="strong">{dash(name.value)}</td></tr>
        {pairs.map((two) => (
          <tr key={two[0].label}>{two.map((x) => <Fragment key={x.label}><th>{x.label}</th><td colSpan={two.length === 1 ? 3 : undefined}>{dash(x.value)}</td></Fragment>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

import type { ReactNode } from "react";

/**
 * 상세 화면 맨 위의 금액 요약 띠. 무엇을 결재·저장하는 화면인지 금액부터 보인다.
 * 금액은 화면이 이미 가진 저장 값을 글자로 받는다(여기서 셈하지 않는다). 휴대폰에는 이름과 금액만, PC 에는 facts 와 이동 링크(go)도 보인다.
 * go 는 같은 화면 아래 자리로 옮겨 갈 뿐, 누른다고 결재하거나 저장하지 않는다. 인쇄에는 나오지 않는다.
 */
export function SumBand({ label, amount, facts = [], go }: {
  label: string; amount: string;
  facts?: readonly { label: string; value: ReactNode }[];
  go?: { to: string; text: string };
}) {
  return (
    <div className="sum-band noprint">
      <span>{label}</span>
      <strong>{amount}<small>원</small></strong>
      {facts.map((f) => <span key={f.label} className="fact">{f.label}<b>{f.value}</b></span>)}
      {go && <a className="btn primary" href={`#${go.to}`}>{go.text} <span aria-hidden="true">↓</span></a>}
    </div>
  );
}

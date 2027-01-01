import { won } from "@/lib/money";
import { isLoss, rateText } from "@/lib/rules";

/** 프로젝트 금액 다섯 가지(계산서·사전견적·견적금액·실행가·수익률)의 값. 수익률은 견적금액과 실행가로 계산한다 */
export type ProjectFigures = { invoice: number; /** 계산서 금액에 든 리저브 사용액(예정 포함, 전환 전에는 0) */ reserve?: number; quotation?: number; expect: number; execute: number };

/*
 * 프로젝트 금액 칸 부품. 프로젝트 목록의 줄·합계 줄과 결재 대기의 프로젝트 줄이 같은 칸을 이 부품으로만 그린다.
 * 예전엔 화면마다 칸을 따로 적어 휴대폰 카드에서 합계 상자는 3칸+2칸, 목록 카드는 2칸씩(수익률 혼자),
 * 결재 대기는 또 다른 순서로 보였다(균형-28).
 * 휴대폰 카드 배치는 여기서 붙이는 이름표로 CSS가 정한다: 합계 상자는 앞 세 칸(m-fig3)이 한 줄에 셋, 뒤 두 칸(m-fig2)은 그 세로줄에 맞춘다.
 * 목록 카드는 「팀」과 계산서가 한 줄이라 모두 둘씩, 사전견적이 없는 화면(결재 대기)도 네 칸 모두 둘씩. 어느 쪽도 빈 자리가 남지 않는다.
 */
export function ProjectFigureCells({ f }: { f: ProjectFigures }) {
  const three = f.quotation !== undefined;
  const top = three ? "m-fig3" : "m-fig2";
  return (
    <>
      <td className={`n ${top}`} data-l="계산서">{won(f.invoice)}{f.reserve ? <span className="sub">리저브 {won(f.reserve)}</span> : null}</td>
      {three && <td className="n m-fig3" data-l="사전견적">{won(f.quotation ?? 0)}</td>}
      <td className={`n ${top}`} data-l="견적금액">{won(f.expect)}</td>
      <td className="n m-fig2" data-l="실행금액">{won(f.execute)}</td>
      <td className={`n m-fig2${isLoss(f.expect, f.execute) ? " loss" : ""}`} data-l="수익률">{rateText(f.expect, f.execute)}</td>
    </>
  );
}

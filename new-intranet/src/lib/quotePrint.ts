import { won } from "./money";
import { isAdjustLine, isCardLine } from "./rules";
import type { Line } from "./repo/lines";

/**
 * 견적서 인쇄본에 찍을 값. 견적서는 클라이언트에게 나가는 문서라, 내부 값이 넘어가지 않게 찍어도 되는 칸만 여기서 골라 만든다
 * (실행가·매출이익·업체·결재 상태·카드 번호는 넘기지 않는다. 인쇄 부품 QuotePrint 는 이 값만 받는다).
 *   - 법인카드 사용 항목은 줄째 찍지 않는다(사용자 결정 2027-01-01): 견적이 아니라 내부 지출이고, 비고에 사용 내용이 적혀 있다. 건수는 찍는 항목만 센다(QuotePrint).
 *     견적가가 있는 법인카드 항목은 새로 생길 수 없지만, 예전 자료에 있으면 총합계와 어긋나지 않게 비고만 가리고 찍는다.
 *   - 그 밖에 견적가가 0원인 항목(추가 지출·조정)은 화면처럼 모두 찍는다(사용자 결정).
 *   - 조정 항목의 비고는 찍지 않는다: 그 칸에는 내부 조정 사유를 적는다.
 */
export type QuotePrintLine = { num: number; cate1: string; cate2: string; price: string; qty: string; day: string; expect: string; remark: string };

export function quotePrintLines(lines: readonly Line[]): QuotePrintLine[] {
  return lines.filter((l) => !isCardLine(l) || Number(l.quo_expect ?? 0) !== 0).map((l) => ({
    num: l.num, cate1: l.cate1_name ?? "", cate2: l.cate2_name ?? "", price: won(l.quo_price), qty: won(l.quo_soo), day: won(l.quo_day),
    expect: won(l.quo_expect), remark: isAdjustLine(l) || isCardLine(l) ? "" : l.remark_text,
  }));
}

/** 견적서 맨 아래 세 줄의 금액(사용자 결정 2027-01-02): 부가세 별도, 부가세, 부가세 포함. 부가세는 합계에서 한 번만 세고 원 미만은 반올림한다(세금 구분의 기본 식 taxFormula.FORMULA_VAT 와 같다) */
export function quoteTotals(sum: number): { net: string; vat: string; gross: string } {
  const vat = Math.round(sum / 10);
  return { net: won(sum), vat: won(vat), gross: won(sum + vat) };
}

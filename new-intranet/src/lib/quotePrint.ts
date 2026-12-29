import { won } from "./money";
import { isAdjustLine, toInt } from "./rules";
import type { Line } from "./repo/lines";

/**
 * 견적서 인쇄본에 찍을 항목. 견적서는 클라이언트에게 나가는 문서라, 내부 값이 넘어가지 않게 찍어도 되는 칸만 여기서 골라 만든다
 * (실행가·매출이익·업체·결재 상태·카드 번호는 넘기지 않는다. 인쇄 부품 QuotePrint 는 이 값만 받는다).
 *   - 견적가가 0원인 항목은 뺀다: 법인카드 사용·추가 지출처럼 실행가만 적으려고 더한 항목이다. 단가 칸에 실제 지출액을 적어 둔 것도 있다.
 *     빼도 합계는 같다.
 *   - 조정 항목의 비고는 찍지 않는다: 그 칸에는 내부 조정 사유를 적는다.
 */
export type QuotePrintLine = { num: number; cate1: string; cate2: string; price: string; qty: string; day: string; expect: string; remark: string };

export function quotePrintLines(lines: readonly Line[]): QuotePrintLine[] {
  return lines
    .filter((l) => toInt(l.quo_expect ?? 0) !== 0)
    .map((l) => ({
      num: l.num, cate1: l.cate1_name ?? "", cate2: l.cate2_name ?? "", price: won(l.quo_price), qty: won(l.quo_soo), day: won(l.quo_day),
      expect: won(l.quo_expect), remark: isAdjustLine(l) ? "" : l.remark_text,
    }));
}

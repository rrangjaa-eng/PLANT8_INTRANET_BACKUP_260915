import { parseYmd, showDate } from "./dates";
import type { InvoiceItem } from "./invoices";

/**
 * 계산서 항목 하나를 보기만 하는 화면(담당 팀)에 보일 꼴로 나눈다.
 * 발행일은 글자 전체가 날짜일 때만 표기를 바꾼다: 「2026.12.01(취소)」처럼 뒤에 말이 붙은 옛 값은 앞 날짜만 남기면 뜻이 사라진다.
 * 금액 뒤의 메모(22,629,017(카결 28,999,000))는 금액과 떼어 둔다: 금액은 한 줄로 두고 메모만 줄을 바꾼다.
 * issuer·note: 따로 적은 발행처와 메모.
 */
export function invoiceView({ date, money, issuer, memo }: InvoiceItem): { date: string; amount: string; memo: string; issuer: string; note: string } {
  const amount = /^\s*-?[\d,]+/.exec(money)?.[0] ?? "";
  return { date: parseYmd(date) ? showDate(date) : date || "발행일 없음", amount: amount.trim() || (money.trim() ? "" : "-"), memo: money.slice(amount.length).trim(), issuer: issuer ?? "", note: memo ?? "" };
}

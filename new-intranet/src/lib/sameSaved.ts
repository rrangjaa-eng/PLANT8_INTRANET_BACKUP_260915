/**
 * 「저장되는 모습」이 같은가. 두 사람이 고친 것을 합칠 때(lib/mergeMine) 고쳤는지·겹쳤는지는 화면 글자가 아니라 저장될 값으로 견준다.
 * 화면 글자로 견주면, 저장하면 같은 것(세액 빈칸과 0, 저장하지 않는 숨은 글, 앞뒤 빈칸, 「국민」과 「KB국민은행」)을 고친 것으로 보고
 * 다른 사람이 저장한 값을 막아서거나 겹쳤다고 알렸다(3차 검토 5·6). 덩어리를 쥔 부품(keepGroup)의 비교는 여기 모은다. 시험: tests/same-saved.test.ts
 */
import { normalizeAccountNo, normalizeBank, type Account } from "./bankAccount";
import { splitInvoiceAmount, typedAmount } from "./money";
import { reasonShown, type Reason } from "./reasons";
import { sameName } from "./roles";

export const sameText = (a: string, b: string) => a.trim() === b.trim();
/** 금액: 쉼표·빈칸(0) 차이는 같은 값. 숫자로 읽을 수 없는 글은 글자가 같을 때만 같다 */
export const sameAmount = (a: string, b: string, neg = false) => sameText(a, b) || typedAmount(a, neg) === typedAmount(b, neg);
/** 폼의 보통 칸(FormKeeper): 글은 앞뒤 빈칸을 떼고, 체크는 그대로 */
export const sameField = (a: string | boolean, b: string | boolean) => (typeof a === "string" && typeof b === "string" ? sameText(a, b) : a === b);

export const sameAccount = (a: Account, b: Account) =>
  normalizeBank(a.bank) === normalizeBank(b.bank) && normalizeAccountNo(a.account) === normalizeAccountNo(b.account) && sameText(a.holder, b.holder);

export type Contact = { name: string; phone: string };
export const sameContact = (a: Contact, b: Contact) => sameText(a.name, b.name) && sameText(a.phone, b.phone);

export type Money = { supply: string; tax: string; amount: string };
/** taxed: 그 세금 구분이 세액을 저장하는가. 계산이 없는 구분은 세액 칸이 잠겨 저장되지 않으므로 견주지 않는다 */
export const sameMoney = (a: Money, b: Money, taxed: (tax: string) => boolean) =>
  sameAmount(a.supply, b.supply) && a.tax === b.tax && (!taxed(a.tax) || sameAmount(a.amount, b.amount));

export type PayAsk = { date: string } & Reason;
/** 날짜가 없으면 사유는 저장되지 않는다. 직접 적은 글은 「기타」를 골랐을 때만 저장된다 */
export const samePayAsk = (a: PayAsk, b: PayAsk) => a.date === b.date && (!a.date || sameText(reasonShown(a), reasonShown(b)));

export type InvoiceRow = { money: string; date: string };
/** 계산서 줄: 저장되는 줄만(금액·발행일을 모두 비운 줄은 저장하지 않는다). 금액은 쉼표를 맞추고 뒤에 붙인 메모는 그대로 둔다. 저장(projects/actions)과 같은 규칙 */
export const savedInvoices = (rows: InvoiceRow[]): InvoiceRow[] =>
  rows.filter((r) => r.money.trim() || r.date).map((r) => {
    const hit = splitInvoiceAmount(r.money);
    return { money: hit ? fmtInvoice(hit.amount) + hit.memo : r.money.trim(), date: r.date };
  });
const fmtInvoice = (s: string) => Number(s.replace(/,/g, "")).toLocaleString("ko-KR");
export const sameInvoices = (a: InvoiceRow[], b: InvoiceRow[]) => JSON.stringify(savedInvoices(a)) === JSON.stringify(savedInvoices(b));

export type Po = { gbn: string; no: string };
/** PO 번호는 「있음」일 때만 저장된다 */
export const samePo = (a: Po, b: Po) => a.gbn === b.gbn && (a.gbn !== "Y" || sameText(a.no, b.no));
export type ClientPick = { client: string; name: string };
export const sameClient = (a: ClientPick, b: ClientPick) => a.client === b.client && sameText(a.name, b.name);

export type TeamPick = { team: string; leader: string };
/** 팀장 여부는 고른 팀의 팀장이라는 뜻이라(저장 값 = 그 팀의 팀장) 팀과 함께 견준다 */
export const sameTeamPick = (a: TeamPick, b: TeamPick) => sameName(a.team, b.team) && a.leader === b.leader;

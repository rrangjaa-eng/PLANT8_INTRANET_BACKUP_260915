/**
 * 「저장되는 모습」이 같은가. 두 사람이 고친 것을 합칠 때(lib/mergeMine) 고쳤는지·겹쳤는지는 화면 글자가 아니라 저장될 값으로 견준다.
 * 화면 글자로 견주면, 저장하면 같은 것(세액 빈칸과 0, 저장하지 않는 숨은 글, 앞뒤 빈칸, 「국민」과 「KB국민은행」)을 고친 것으로 보고
 * 다른 사람이 저장한 값을 막아서거나 겹쳤다고 알렸다(3차 검토 5·6). 덩어리를 쥔 부품(keepGroup)의 비교는 여기 모은다. 시험: tests/same-saved.test.ts
 */
import { normalizeAccountNo, normalizeBank, type Account } from "./bankAccount";
import { splitInvoiceAmount, typedAmount } from "./money";
import { listCode } from "./projectCode";
import { reasonShown, type Reason } from "./reasons";
import { linesOf } from "./textLines";
import { nameKey, sameName } from "./roles";

export const sameText = (a: string, b: string) => a.trim() === b.trim();
/** 금액: 쉼표·빈칸(0) 차이는 같은 값. 숫자로 읽을 수 없는 글은 글자가 같을 때만 같다 */
export const sameAmount = (a: string, b: string, neg = false) => sameText(a, b) || typedAmount(a, neg) === typedAmount(b, neg);
/** 숫자 칸: 「07」과 「7」은 같다. 빈칸은 0 과 다르다(연도의 빈칸은 「자동」) */
const sameNumber = (a: string, b: string) => sameText(a, b) || (a.trim() !== "" && b.trim() !== "" && Number(a) === Number(b));
const sameLines = (a: string, b: string) => linesOf(a).join("\n") === linesOf(b).join("\n");
/** 행사명: 앞에 적은 「[26001]」은 저장할 때 번호 칸으로 떼어 낸다 */
const sameTitle = (a: string, b: string) => sameText(listCode(a.trim()).rest, listCode(b.trim()).rest);
/**
 * 저장할 때 글자를 다듬는 보통 칸(칸 이름마다). 저장하는 곳(settings/actions·projects/actions·categories/actions)의 다듬기를 바꾸면 여기도 맞춘다.
 * 예전엔 앞뒤 빈칸만 떼고 견줘, 사전견적 빈칸과 0 · 목록의 빈 줄처럼 저장 결과가 같은 것을 「내가 고친 것」으로 보고 다른 사람 값을 되돌렸다(5차 검토 22).
 * 회계 원장의 금액은 빈칸(아직 없음)과 0 이 달라 넣지 않는다.
 */
const SAVED_AS: Record<string, (a: string, b: string) => boolean> = {
  quotation: (a, b) => sameAmount(a, b),
  projectname: sameTitle,
  align: (a, b) => sameNumber(a.trim() || "0", b.trim() || "0"),
  yearFrom: sameNumber, yearTo: sameNumber, sessionHours: sameNumber, passMin: sameNumber,
  teams: sameLines, payDateReasons: sameLines, rejectReasons: sameLines, projectRejectReasons: sameLines, poReasons: sameLines,
  siteUrl: (a, b) => a.trim().replace(/\/+$/, "") === b.trim().replace(/\/+$/, ""),
};
/** 폼의 보통 칸(FormKeeper): 글은 앞뒤 빈칸을 떼고, 체크는 그대로. name: 칸 이름 */
export const sameField = (a: string | boolean, b: string | boolean, name = "") =>
  typeof a === "string" && typeof b === "string" ? (SAVED_AS[name] ?? sameText)(a, b) : a === b;

export const sameAccount = (a: Account, b: Account) =>
  normalizeBank(a.bank) === normalizeBank(b.bank) && normalizeAccountNo(a.account) === normalizeAccountNo(b.account) && sameText(a.holder, b.holder);

export type Contact = { name: string; phone: string };
export const sameContact = (a: Contact, b: Contact) => sameText(a.name, b.name) && sameText(a.phone, b.phone);

export type Money = { supply: string; tax: string; amount: string };
/** taxed: 그 세금 구분이 세액을 저장하는가. 계산이 없는 구분은 세액 칸이 잠겨 저장되지 않으므로 견주지 않는다 */
export const sameMoney = (a: Money, b: Money, taxed: (tax: string) => boolean) =>
  sameAmount(a.supply, b.supply) && a.tax === b.tax && (!taxed(a.tax) || sameAmount(a.amount, b.amount));

/** raw: 날짜로 읽을 수 없는 옛 글. 날짜 칸을 건드리지 않으면 그대로 저장한다 */
export type PayAsk = { date: string; raw?: string } & Reason;
/** 날짜가 없으면 사유는 저장되지 않는다. 직접 적은 글은 「기타」를 골랐을 때만 저장된다 */
export const samePayAsk = (a: PayAsk, b: PayAsk) => a.date === b.date && (a.raw ?? "") === (b.raw ?? "") && (!a.date || sameText(reasonShown(a), reasonShown(b)));

/** 행사 시작·종료일과 시간. 시간은 선택 입력이라 없을 수 있다. 하루짜리는 종료일을 비워도 시작일과 같게 적어도 같은 기간이다(dates.sameEventDays) */
export type DatePair = { start: string; end: string; startTime?: string; endTime?: string };
export const sameDates = (a: DatePair, b: DatePair) => a.start === b.start && (a.end || a.start) === (b.end || b.start) && (a.startTime ?? "") === (b.startTime ?? "") && (a.endTime ?? "") === (b.endTime ?? "");

/** 참여 직원 아이디들. 고른 차례는 저장되지 않는다 */
export const sameMembers = (a: string[], b: string[]) => a.map(nameKey).sort().join("\n") === b.map(nameKey).sort().join("\n");

/** raw: 날짜로 읽을 수 없는 옛 발행일. alone: 저장된 줄에 금액 없이 그 글만 있었다 */
export type InvoiceRow = { money: string; date: string; raw?: string; alone?: boolean; issuer?: string; memo?: string; /** 「리저브로 전환할 금액」과 그 PO 번호(저장하면 비워진다) */ cut?: string; po?: string; /** 전환을 한 번만 등록하게 하는 표. 줄 값과 함께 보관되어, 응답이 끊긴 뒤 다시 저장해도 같은 표가 간다. 저장되는 값이 아니라 견주지 않는다 */ once?: string; /** 이미 등록된 리저브가 아니라고 표시한 값(reserveRules.sameMark). 저장되는 값이 아니라 견주지 않는다 */ ok?: string };
/** 이 줄에 그대로 남길 옛 발행일. 날짜를 골랐거나 있던 금액을 비웠으면(줄 지우기) 없다 */
export const keptRaw = (r: InvoiceRow) => (!r.date && (r.money.trim() || r.alone) && r.raw) || "";
/** 계산서 줄: 저장되는 줄만(칸을 모두 비운 줄은 저장하지 않는다. 발행처·메모만 있는 줄은 저장할 때 금액을 입력하라고 알리므로 여기서 버리지 않는다). 금액은 쉼표를 맞추고 뒤에 붙인 메모는 그대로 둔다. 저장(projects/actions)과 같은 규칙 */
export const savedInvoices = (rows: InvoiceRow[]): InvoiceRow[] =>
  rows.filter((r) => r.money.trim() || r.date || keptRaw(r) || r.issuer?.trim() || r.memo?.trim() || r.cut?.trim() || r.po?.trim()).map((r) => {
    const hit = splitInvoiceAmount(r.money), raw = keptRaw(r), issuer = r.issuer?.trim(), memo = r.memo?.trim(), cut = r.cut?.trim(), po = r.po?.trim();
    return { money: hit ? fmtInvoice(hit.amount) + hit.memo : r.money.trim(), date: r.date, ...(raw && { raw }), ...(issuer && { issuer }), ...(memo && { memo }), ...(cut && { cut }), ...(po && { po }) };
  });
const fmtInvoice = (s: string) => Number(s.replace(/,/g, "")).toLocaleString("ko-KR");
export const sameInvoices = (a: InvoiceRow[], b: InvoiceRow[]) => JSON.stringify(savedInvoices(a)) === JSON.stringify(savedInvoices(b));

export type ClientPick = { client: string; name: string };
export const sameClient = (a: ClientPick, b: ClientPick) => a.client === b.client && sameText(a.name, b.name);

export type TeamPick = { team: string; leader: string };
/** 팀장 여부는 고른 팀의 팀장이라는 뜻이라(저장 값 = 그 팀의 팀장) 팀과 함께 견준다 */
export const sameTeamPick = (a: TeamPick, b: TeamPick) => sameName(a.team, b.team) && a.leader === b.leader;

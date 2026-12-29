/**
 * 업체 계좌 글자(예전 인트라넷은 한 칸에 「은행 계좌번호 예금주」를 섞어 적었다)를 은행·계좌번호·예금주로 나눈다.
 * 업체 등록에서 세 칸을 따로 받고, 셋 중 하나라도 비면 지급요청을 만들 수 없다.
 * 옛 자료 약 520건(예전 인트라넷 278 + cafe24 245)의 실제 모양을 보고 만든 규칙이다.
 */

import { halfWidth } from "./money";

/** 표준 은행 이름과 그 은행을 가리키는 적힌 이름들 (긴 것부터 맞춘다) */
const BANKS: [string, string[]][] = [
  ["IBK기업은행", ["IBK기업은행", "IBK 기업은행", "중소기업은행", "중소기업", "기업은행", "IBK", "기업"]],
  ["KB국민은행", ["KB국민은행", "KB 국민은행", "국민은행", "KB국민", "국민", "KB"]],
  ["신한은행", ["신한은행", "신한"]],
  ["우리은행", ["우리은행", "우리"]],
  ["하나은행", ["KEB하나은행", "KEB 하나은행", "하나은행", "KEB하나", "하나"]],
  ["NH농협은행", ["NH농협은행", "NH 농협은행", "NH농협", "NH 농협", "농협은행", "농협중앙회", "지역농협", "농협", "NH"]],
  ["SC제일은행", ["SC제일은행", "SC 제일은행", "SC은행", "제일은행", "SC제일", "SC"]],
  ["카카오뱅크", ["카카오뱅크", "카카오 뱅크", "카뱅", "카카오"]],
  ["케이뱅크", ["케이뱅크", "K뱅크", "케이 뱅크"]],
  ["토스뱅크", ["토스뱅크", "토스 뱅크", "토스"]],
  ["새마을금고", ["MG새마을금고", "MG 새마을금고", "새마을금고", "새마을", "MG"]],
  ["신협", ["신용협동조합", "신협"]],
  ["우체국", ["우체국은행", "우체국"]],
  ["수협은행", ["수협은행", "수협중앙회", "수협"]],
  ["한국씨티은행", ["한국씨티은행", "씨티은행", "시티은행", "씨티", "시티"]],
  ["KDB산업은행", ["KDB산업은행", "산업은행", "산업", "KDB"]],
  ["부산은행", ["BNK부산은행", "부산은행", "부산"]],
  ["경남은행", ["BNK경남은행", "경남은행", "경남"]],
  ["iM뱅크(대구은행)", ["iM뱅크", "아이엠뱅크", "DGB대구은행", "대구은행", "대구"]],
  ["광주은행", ["광주은행", "광주"]],
  ["전북은행", ["전북은행", "전북"]],
  ["제주은행", ["제주은행", "제주"]],
  ["저축은행", ["저축은행"]],
  ["산림조합", ["산림조합"]],
  ["HSBC", ["HSBC"]],
];
export const BANK_NAMES = BANKS.map((b) => b[0]);
const ALIASES = BANKS.flatMap(([std, names]) => names.map((n) => [n, std] as const)).sort((a, b) => b[0].length - a[0].length);

export type Account = { bank: string; account: string; holder: string };
export type Parsed = Account & { sure: boolean; note: string };

/** 예전 계좌 칸을 자동으로 나눈 것이라 사람이 확인할 계좌면 그 원문과 까닭. 나누지 못해 빈 칸이 있어도 원문은 보여 준다(원문을 봐야 채울 수 있다) */
export const rawAccountNote = (a?: { sure: unknown; raw?: string | null; note?: string | null }) =>
  a && !Number(a.sure) && a.raw ? `예전 계좌 칸: ${a.raw}${a.note ? ` (${a.note})` : ""}` : null;

/** 확실히 가려내지 못한 계좌 옆에 붙이는 안내 */
export const UNSURE_ACCOUNT = "예전 자료라 계좌번호를 확실히 가려내지 못했습니다. 업체에 확인해 주세요.";
/**
 * 페이먼트의 입금 계좌를 사람에게 보일 때의 값. 화면·바로 보기 창·인쇄가 모두 이것을 쓴다(tests/payment-signs.test.ts).
 * 확실하지 않으면(sure 가 아니면) 나눈 값은 짐작이라 전화번호일 수도 있다: 은행·예금주는 비우고 원문만 준다
 */
export const shownAccount = (a: Account & { sure: unknown; raw: string }): Account & { sure: boolean } =>
  a.sure ? { bank: a.bank, account: a.account, holder: a.holder, sure: true } : { bank: "", account: a.raw, holder: "", sure: false };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
/** 예금주 앞뒤의 구분 글자 정리: 「/ , : - 」, 「예금주」 같은 말머리, 짝 없는 괄호 */
function tidyHolder(s: string) {
  let h = clean(s)
    .replace(/^(예금주|예금 주|명의|받는\s?분)\s*[:：]?\s*/, "")
    .replace(/^[\s/,:：\-·|]+|[\s/,:：\-·|]+$/g, "")
    .replace(/^(예금주|명의)\s*[:：]?\s*/, "");
  if (/^\(.*\)$/.test(h) && !/\(.*\(/.test(h)) h = h.slice(1, -1).trim();
  if ((h.match(/\(/g) ?? []).length !== (h.match(/\)/g) ?? []).length) h = h.replace(/^\(|\)$/g, "").trim();
  return h;
}

/** 은행 이름만 표준 이름으로 (사용자가 칸에 「국민」처럼 적어도 맞춰 준다) */
export function normalizeBank(raw: string) {
  const s = clean(raw);
  if (!s) return "";
  for (const [alias, std] of ALIASES) if (s.toUpperCase() === alias.toUpperCase()) return std;
  return s;
}

/** 계좌번호 칸: 숫자와 「-」만 남긴다(띄어쓰기는 「-」로) */
export function normalizeAccountNo(raw: string) {
  return clean(raw).replace(/\s+/g, "-").replace(/[^0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
}
export const accountDigits = (s: string) => s.replace(/\D/g, "").length;
/**
 * 기록에 남기는 계좌: 숫자는 끝 4자리만 두고 나머지는 「*」로 (은행·예금주 글자와 「-」 모양은 그대로).
 * 「하나 340-910058-15104 박현석」 → 「하나 ***-******-*5104 박현석」. 이미 가린 값은 그대로 돌아온다(여러 번 가려도 같다).
 * 2026-12-17 사용자 결정: 변경 기록에는 계좌번호 끝 4자리만 남긴다.
 */
export function maskAccountNo(s: string): string {
  let keep = 4;
  const out = [...s];
  for (let i = out.length - 1; i >= 0; i--) if (/\d/.test(out[i])) (keep > 0 ? keep-- : (out[i] = "*"));
  return out.join("");
}

/** 숫자 사이의 여러 줄표(문서에서 복사한 – — − 등)와 가운뎃점을 「-」로 맞춘다. 맞추지 않으면 끊긴 짧은 숫자로 보여 가려지지 않는다 */
const plainDash = (s: string) => halfWidth(s).replace(/(?<=\d\s*)[‐-―−﹘﹣·](?=\s*\d)/g, "-");
/** 이름 맨 앞의 날짜(20261229, 2026-12-29: 가르는 글자가 같아야 한다)와, 바로 이어진 시각(153012, 15-30-12, 뒤에 번호 두 자리까지) */
const DATE = /^(?:19|20)\d\d([\s._-]*)(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])/;
const TIME = /^[\s._-]*(?:[01]\d|2[0-3])([\s._-]*)[0-5]\d\1[0-5]\d(?:[\s._-]+\d{1,2})?$/;
/**
 * 증빙 파일 이름 속 계좌번호(「신한_110-123-456789_통장.pdf」)를 가린다. 변경 기록에 이름을 적을 때 쓴다(fileLog.fileSay).
 * 이어진 숫자가 아홉 자리부터만 본다. 사진·스캔 이름의 날짜·시각(20261229_153012)은 어느 파일인지 찾는 단서라 두되, 날짜와 시각을 먼저 떼어 내고 남은 숫자는 가린다:
 * 통째로 「날짜로 시작하면 둔다」고 하면 날짜 뒤에 붙은 계좌가 그대로 남는다. 날짜인지 계좌인지 가를 수 없으면 가린다
 */
export const maskFileName = (s: string) =>
  plainDash(s).replace(/\d(?:[\s._-]*\d){8,}/g, (n) => {
    const day = DATE.exec(n)?.[0] ?? "", rest = n.slice(day.length);
    if (day && TIME.test(rest)) return n;
    return day && /^\D/.test(rest) ? day + maskAccountNo(rest) : maskAccountNo(n);
  });
/**
 * 자유롭게 적은 글(열람 기록의 검색어) 안의 계좌번호: 「-」·빈칸·점으로 이어진 숫자가 5자리 이상이면 끝 4자리만 남긴다.
 * 어느 숫자가 계좌번호인지 글만으로는 모르므로 전화·사업자등록번호도 함께 가려진다. 「3페이지」·「2026년」 같은 짧은 숫자는 그대로다.
 */
export const maskNumbersIn = (s: string) => plainDash(s).replace(/\d(?:[\s.-]*\d){4,}/g, maskAccountNo);

export function parseAccount(raw: string | null | undefined): Parsed {
  const text = clean(raw ?? "");
  const empty: Parsed = { bank: "", account: "", holder: "", sure: false, note: "" };
  if (!text) return { ...empty, note: "계좌 정보 없음" };

  // 1) 은행: 글자 안에서 가장 앞에 나오는 은행 이름(같은 자리면 긴 이름)
  let bank = "", at = -1, len = 0;
  for (const [alias, std] of ALIASES) {
    const re = new RegExp(`(^|[^A-Za-z가-힣])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^A-Za-z]|은행|[가-힣])`, "i");
    const m = re.exec(text);
    if (!m) continue;
    const pos = m.index + m[1].length;
    if (at < 0 || pos < at || (pos === at && alias.length > len)) (bank = std), (at = pos), (len = alias.length);
  }

  // 2) 계좌번호: 숫자·「-」·띄어쓰기로 이어진 덩어리 가운데 숫자가 가장 많은 것(8자리 이상)
  const runs = [...text.matchAll(/\d[\d\s-]*\d/g)].map((m) => ({ s: m[0], i: m.index ?? 0, n: accountDigits(m[0]) }));
  const best = runs.filter((r) => r.n >= 8).sort((a, b) => b.n - a.n)[0];
  if (!best) return { ...empty, bank, note: bank ? "계좌번호를 찾지 못함" : "은행·계좌번호를 찾지 못함" };
  const account = normalizeAccountNo(best.s);

  // 3) 예금주: 은행 이름과 계좌번호 자리를 지운 나머지
  const cut: [number, number][] = [[best.i, best.i + best.s.length]];
  if (bank && at >= 0) cut.push([at, at + len + (text.slice(at + len, at + len + 2) === "은행" ? 2 : 0)]);
  cut.sort((x, y) => x[0] - y[0]);
  let rest = "", from = 0;
  for (const [x, y] of cut) if (x >= from) (rest += text.slice(from, x) + " "), (from = y);
  rest += text.slice(from);
  const holder = tidyHolder(rest);

  const notes: string[] = [];
  if (!bank) notes.push("은행 이름을 찾지 못함");
  if (!holder) notes.push("예금주가 적혀 있지 않음");
  if (runs.filter((r) => r.n >= 8).length > 1) notes.push("계좌번호로 보이는 숫자가 둘 이상");
  if (best.n > 16) notes.push("계좌번호 자리수가 너무 김");
  if (/\d{4,}/.test(holder)) notes.push("예금주에 숫자가 섞임");
  if (holder.length > 40) notes.push("예금주가 너무 김(설명이 섞였을 수 있음)");
  return { bank, account, holder, sure: notes.length === 0, note: notes.join(", ") };
}

/** 세 칸을 예전 한 칸 모양으로 (옛 칸 account_number 와 지급요청서 pay_account 에 함께 적어 둔다) */
export const joinAccount = (a: Account) => clean(`${a.bank} ${a.account} ${a.holder}`);
export const accountComplete = (a: Partial<Account> | null | undefined) => !!(a && a.bank?.trim() && a.account?.trim() && a.holder?.trim());

/**
 * 입금 계좌가 등록 계좌들과 어떻게 다른가 (2026-12-17 사용자 결정):
 *  - "same": 은행+계좌번호가 같고 예금주도 같다
 *  - "holder": 은행+계좌번호는 같은데 예금주만 다르다 → 「예금주 다름」
 *  - "differs": 은행+계좌번호가 같은 등록 계좌가 없다 → 「등록 계좌와 다름」
 *  - null: 입금 계좌번호가 비어 견줄 수 없다
 * 계좌번호는 숫자만, 은행은 표준 이름(normalizeBank)으로 견준다. 은행이 비어 있는 쪽이 있으면 같은 계좌로 보지 않는다(은행+번호가 둘 다 같아야 같음).
 * 예금주는 띄어쓰기를 빼고 견준다. 둘 다 표시만 하고 승인은 막지 않는다. 화면·목록·결재 대기 모두 이 함수 하나로 판단한다.
 */
export type AccountMatch = "same" | "holder" | "differs";
export function matchAccount(acc: Account, registered: Account[]): AccountMatch | null {
  const digits = (s: string) => s.replace(/\D/g, "");
  const no = digits(acc.account);
  if (!no) return null;
  const bank = normalizeBank(acc.bank);
  const holder = (s: string) => s.replace(/\s+/g, "");
  const sameNo = registered.filter((r) => digits(r.account) === no && !!bank && normalizeBank(r.bank) === bank);
  if (!sameNo.length) return "differs";
  return sameNo.some((r) => holder(r.holder) === holder(acc.holder)) ? "same" : "holder";
}

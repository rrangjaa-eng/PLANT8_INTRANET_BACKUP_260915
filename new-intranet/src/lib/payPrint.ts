/**
 * 페이먼트 인쇄물을 되도록 한 쪽에 담으려고 글자를 한 단계 줄일지 정한다(globals.css 「.pay-print.dense」).
 * 종이에 찍힐 줄 수를 글자 수로 어림한다. 한글은 두 칸, 영문·숫자는 한 칸.
 */
type Line = { num: number; name: string; price: string; qty: string; day: string; expect: string; execute: string };
export const cells = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
const rows = (s: string, width: number) => Math.max(1, Math.ceil(cells(s) / width));

/** 보통 크기로 한 쪽에 드는 줄 수(항목 + 세부사항 + 맨 위 금액 표시 + 정보 표에서 두 줄이 되며 는 줄) */
const PAGE_ROWS = 15;
const REMARK_CELLS = 90;
/** 정보 표(행사·지급 내용·입금 계좌)의 전체 폭 칸과 반쪽 칸. 낱말째 넘어가 남는 자리를 빼고 잡는다 */
const WIDE_CELLS = 78;
const HALF_CELLS = 30;

type Info = Record<"project" | "client" | "eventDate" | "place" | "writer" | "company" | "tax" | "taxAmount" | "payDate" | "bank" | "account" | "holder" | "contact" | "phone", string>;
export function payDense(p: Info & { payDateReason?: string; lines: Line[]; sumExpect: string; sumExecute: string; remark: string; notes?: { label: string; text: string }[] }): boolean {
  // 금액이 길면 숫자 칸이 늘고 항목 칸이 그만큼 준다
  const long = (all: string[]) => Math.max(0, ...all.map((s) => s.length));
  const nums = long(p.lines.map((l) => String(l.num))) + long(p.lines.map((l) => l.price)) + long(p.lines.map((l) => l.qty)) + long(p.lines.map((l) => l.day))
    + long([p.sumExpect, ...p.lines.map((l) => l.expect)]) + long([p.sumExecute, ...p.lines.map((l) => l.execute)]);
  const nameCells = Math.min(50, Math.max(20, 84 - nums));
  // 나란한 두 칸은 더 긴 쪽이 줄 높이를 정한다
  const half = (...two: string[]) => Math.max(...two.map((s) => rows(s, HALF_CELLS))) - 1;
  const info = [p.project, p.company, p.holder].reduce((a, s) => a + rows(s, WIDE_CELLS) - 1, 0)
    + half(p.client, p.eventDate) + half(p.place, p.writer) + half(p.taxAmount ? `${p.tax} · 세액 ${p.taxAmount}` : p.tax) + half(p.payDateReason ? `${p.payDate} (${p.payDateReason})` : p.payDate)
    + half(p.bank, p.account) + half(p.contact, p.phone);
  const notes = p.notes?.length ? p.notes.reduce((a, x) => a + rows(`${x.label}  ${x.text}`, REMARK_CELLS), 1) : 0;
  const n = info + notes + p.lines.reduce((a, l) => a + rows(l.name, nameCells), 0) + p.remark.trim().split("\n").reduce((a, t) => a + rows(t, REMARK_CELLS), 0);
  return n > PAGE_ROWS;
}

/** 완료보고서·견적서 항목 표의 글 칸: 띄어쓰기 없이 한글 10자(영문·숫자 20자) 폭을 넘는 글이 있으면 그 칸만 글자에서도 줄을 바꾼다(globals.css .rp-lines td.any) */
export const textCell = (s: string) => (s.split(/\s+/).some((w) => cells(w) > 20) ? "l any" : "l");

/**
 * 페이먼트 인쇄물의 글자 크기와 여백을 정한다(globals.css 「.pay-print」의 --air 와 「.dense」).
 * 되도록 한 쪽에 담되, 한 쪽에 남는 자리는 줄 사이와 소제목 위 여백으로 나눠 쓴다. 종이에 찍힐 줄 수를 글자 수로 어림한다. 한글은 두 칸, 영문·숫자는 한 칸.
 */
type Line = { num: number; name: string; price: string; qty: string; day: string; expect: string; execute: string };
export const cells = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
const rows = (s: string, width: number) => Math.max(1, Math.ceil(cells(s) / width));

/** 쪽 안쪽 높이(pt): A4 297mm 에서 위아래 여백 14mm 씩(@page)을 빼고, 글꼴 차이에 대비해 조금 남긴다 */
const PAGE = 762 - 6;
/**
 * 여백을 가장 좁혔을 때(--air: 0)의 높이(pt)와 칸에 드는 글자 수. globals.css 의 글자 크기·줄 높이·여백을 더한 값이라 거기를 고치면 여기도 다시 잰다.
 *   base 항목·세부사항을 뺀 나머지 / item 항목 하나 / name·info·memo 글이 한 줄 늘 때(항목·정보 표·세부사항) / memoMin 세부사항 상자의 최소 높이
 *   wide·half 정보 표의 전체 폭 칸과 반쪽 칸 / line 세부사항 한 줄 / names 지급 항목 표에서 항목과 숫자가 나눠 쓰는 글자 수
 */
type Size = Record<"base" | "item" | "name" | "info" | "memo" | "memoMin" | "wide" | "half" | "line" | "names", number>;
const NORMAL: Size = { base: 481, item: 18.6, name: 12.9, info: 15.3, memo: 15.3, memoMin: 24.5, wide: 78, half: 30, line: 90, names: 84 };
const DENSE: Size = { base: 388, item: 14.2, name: 11.1, info: 12.2, memo: 12.2, memoMin: 0, wide: 91, half: 39, line: 105, names: 95 };
/** 여백을 다 넓히면(--air: 1) 느는 높이(pt): 항목 수와 상관없는 몫과 항목 하나마다. globals.css 에서 --air 에 곱한 값을 더한 것 */
export const AIR_BASE = 153;
export const AIR_ITEM = 6;
/** 보통 글자로 여백을 이만큼도 넓히지 못하면 작은 글자로 바꾸고 여백을 지킨다 */
const MIN_AIR = 0.2;
/** 어림이 이만큼 넘칠 때까지는 한 쪽에 들 수도 있으므로 가장 좁혀 본다 */
const SLACK = 40;

type Info = Record<"project" | "client" | "eventDate" | "place" | "writer" | "company" | "tax" | "taxAmount" | "payDate" | "bank" | "account" | "holder" | "contact" | "phone", string>;
type Pay = Info & { payDateReason?: string; lines: Line[]; sumExpect: string; sumExecute: string; remark: string; notes?: { label: string; text: string }[] };

/** 여백을 가장 좁혔을 때 문서의 높이(pt) */
function height(p: Pay, z: Size): number {
  // 금액이 길면 숫자 칸이 늘고 항목 칸이 그만큼 준다
  const long = (all: string[]) => Math.max(0, ...all.map((s) => s.length));
  const nums = long(p.lines.map((l) => String(l.num))) + long(p.lines.map((l) => l.price)) + long(p.lines.map((l) => l.qty)) + long(p.lines.map((l) => l.day))
    + long([p.sumExpect, ...p.lines.map((l) => l.expect)]) + long([p.sumExecute, ...p.lines.map((l) => l.execute)]);
  const nameCells = Math.min(50, Math.max(20, z.names - nums));
  // 나란한 두 칸은 더 긴 쪽이 줄 높이를 정한다
  const half = (...two: string[]) => Math.max(...two.map((s) => rows(s, z.half))) - 1;
  const info = [p.project, p.company, p.holder].reduce((a, s) => a + rows(s, z.wide) - 1, 0)
    + half(p.client, p.eventDate) + half(p.place, p.writer) + half(p.taxAmount ? `${p.tax} · 세액 ${p.taxAmount}` : p.tax) + half(p.payDateReason ? `${p.payDate} (${p.payDateReason})` : p.payDate)
    + half(p.bank, p.account) + half(p.contact, p.phone);
  const notes = p.notes?.length ? p.notes.reduce((a, x) => a + 15.8 + 13.8 * (rows(`${x.label}  ${x.text}`, 90) - 1), 19) : 0;
  const memo = p.remark.trim().split("\n").reduce((a, t) => a + rows(t, z.line), 0) * z.memo;
  return z.base + info * z.info + notes + p.lines.reduce((a, l) => a + z.item + (rows(l.name, nameCells) - 1) * z.name, 0) + Math.max(z.memoMin, memo);
}

export function payFit(p: Pay): { dense: boolean; air: number } {
  const air = (z: Size) => Math.min(1, Math.max(0, Math.floor((100 * (PAGE - height(p, z))) / (AIR_BASE + AIR_ITEM * p.lines.length)) / 100));
  if (air(NORMAL) >= MIN_AIR) return { dense: false, air: air(NORMAL) };
  // 작은 글자로도 한 쪽에 안 들면 어차피 두 쪽이다: 글자도 여백도 줄이지 않는다
  return height(p, DENSE) > PAGE + SLACK ? { dense: false, air: 1 } : { dense: true, air: air(DENSE) };
}

/** 완료보고서·견적서 항목 표의 글 칸: 띄어쓰기 없이 한글 10자(영문·숫자 20자) 폭을 넘는 글이 있으면 그 칸만 글자에서도 줄을 바꾼다(globals.css .rp-lines td.any) */
export const textCell = (s: string) => (s.split(/\s+/).some((w) => cells(w) > 20) ? "l any" : "l");

/** 완료보고서의 소분류·비고 칸: 한글 4자(영문 8자)보다 긴 글이 있으면 최소 폭을 지킨다(globals.css .report-print td.memo). 열 칸이라 그냥 두면 한 낱말 폭으로 눌려 세로로 길어진다 */
export const reportCell = (s: string) => (cells(s.trim()) > 8 ? `${textCell(s)} memo` : textCell(s));

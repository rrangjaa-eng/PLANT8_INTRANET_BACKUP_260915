/**
 * 페이먼트 인쇄물을 되도록 한 쪽에 담으려고 글자를 한 단계 줄일지 정한다(globals.css 「.pay-print.dense」).
 * 종이에 찍힐 줄 수를 글자 수로 어림한다. 한글은 두 칸, 영문·숫자는 한 칸.
 */
type Line = { num: number; name: string; price: string; qty: string; day: string; expect: string; execute: string };
const cells = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
const rows = (s: string, width: number) => Math.max(1, Math.ceil(cells(s) / width));

/** 보통 크기로 한 쪽에 드는 줄 수(항목 + 세부사항 + 맨 위 금액 표시) */
const PAGE_ROWS = 15;
const REMARK_CELLS = 90;

export function payDense(p: { lines: Line[]; sumExpect: string; sumExecute: string; remark: string; notes?: unknown[] }): boolean {
  // 금액이 길면 숫자 칸이 늘고 항목 칸이 그만큼 준다
  const long = (all: string[]) => Math.max(0, ...all.map((s) => s.length));
  const nums = long(p.lines.map((l) => String(l.num))) + long(p.lines.map((l) => l.price)) + long(p.lines.map((l) => l.qty)) + long(p.lines.map((l) => l.day))
    + long([p.sumExpect, ...p.lines.map((l) => l.expect)]) + long([p.sumExecute, ...p.lines.map((l) => l.execute)]);
  const nameCells = Math.min(50, Math.max(20, 84 - nums));
  const n = p.lines.reduce((a, l) => a + rows(l.name, nameCells), 0) + p.remark.trim().split("\n").reduce((a, t) => a + rows(t, REMARK_CELLS), 0) + (p.notes?.length ? p.notes.length + 1 : 0);
  return n > PAGE_ROWS;
}

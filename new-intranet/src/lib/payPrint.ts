/**
 * 페이먼트 인쇄물의 글자 크기와 높이를 정한다. 되도록 한 쪽에 담고, 한 쪽에 남는 자리는 줄 사이와 소제목 위 여백으로 나눠 쓴다.
 * 남는 자리를 나누는 일은 브라우저가 한다(globals.css 「.pay-print」): 여기서 글자 수로 어림한 값은 실제 줄바꿈과 어긋날 수 있어,
 * 한 쪽이던 것이 두 쪽이 되지 않는 두 가지(작은 글자로 바꿀지, 얼마나 넓힐지)에만 쓴다.
 */
type Line = { num: number; name: string; price: string; qty: string; day: string; expect: string; execute: string };
export const cells = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
const rows = (s: string, width: number) => Math.max(1, Math.ceil(cells(s) / width));

/** 쪽 안쪽 높이(pt): A4 297mm 에서 위아래 여백 14mm 씩(@page)을 빼면 762.5. 반올림에 대비해 조금 남긴다 */
export const PAGE = 754;
/** 여백을 가장 좁혔을 때의 높이(pt): 항목·세부사항을 뺀 나머지, 항목 하나, 글이 한 줄 늘 때(항목 / 정보 표·세부사항) */
const BASE = 489, ITEM = 18.6, NAME = 12.9, TEXT = 15.3;
/** 가장 넓힐 때 느는 높이(pt): 항목 수와 상관없는 몫과 항목 하나마다. 항목이 한두 개일 때 종이 끝까지 벌어지지 않게 한다 */
const AIR_BASE = 153, AIR_ITEM = 6;
/** 보통 글자로 이만큼도 넓히지 못하면 작은 글자로 바꾸고 여백을 지킨다 */
const MIN_AIR = 0.15;
/** 작은 글자로 모든 글이 한 줄씩이어도 한 쪽을 넘는 항목 수: 어차피 두 쪽이라 두 쪽 안에서 넓힌다. 쪽이 바뀌는 자리에서 줄 하나가 통째로 넘어가 비는 몫(SPLIT 과 가장 긴 항목 이름)을 남긴다 */
const TWO_PAGES = 28, SPLIT = 80;

type Info = Record<"project" | "client" | "eventDate" | "place" | "writer" | "company" | "tax" | "taxAmount" | "payDate" | "bank" | "account" | "holder" | "contact" | "phone", string>;
type Pay = Info & { payDateReason?: string; accountNote?: string; lines: Line[]; sumExpect: string; sumExecute: string; remark: string; notes?: { label: string; text: string }[] };

/** 보통 글자로 여백을 가장 좁혔을 때 문서의 높이(pt)와 가장 긴 항목 이름이 더 차지하는 높이(pt)를 어림한다 */
function height(p: Pay): { h: number; longest: number } {
  // 금액이 길면 숫자 칸이 늘고 항목 칸이 그만큼 준다
  const long = (all: string[]) => Math.max(0, ...all.map((s) => s.length));
  const nums = long(p.lines.map((l) => String(l.num))) + long(p.lines.map((l) => l.price)) + long(p.lines.map((l) => l.qty)) + long(p.lines.map((l) => l.day))
    + long([p.sumExpect, ...p.lines.map((l) => l.expect)]) + long([p.sumExecute, ...p.lines.map((l) => l.execute)]);
  const nameCells = Math.min(50, Math.max(20, 84 - nums));
  // 나란한 두 칸은 더 긴 쪽이 줄 높이를 정한다
  const half = (...two: string[]) => Math.max(...two.map((s) => rows(s, 30))) - 1;
  const info = [p.project, p.company, p.holder].reduce((a, s) => a + rows(s, 78) - 1, 0)
    + half(p.client, p.eventDate) + half(p.place, p.writer) + half(p.taxAmount ? `${p.tax} · 세액 ${p.taxAmount}` : p.tax) + half(p.payDateReason ? `${p.payDate} (${p.payDateReason})` : p.payDate)
    + half(p.bank, p.accountNote ? `${p.account} (${p.accountNote})` : p.account) + half(p.contact, p.phone);
  const notes = p.notes?.length ? p.notes.reduce((a, x) => a + 15.8 + 13.8 * (rows(`${x.label}  ${x.text}`, 90) - 1), 19) : 0;
  const memo = p.remark.trim().split("\n").reduce((a, t) => a + rows(t, 90), 0) * TEXT;
  const names = p.lines.map((l) => (rows(l.name, nameCells) - 1) * NAME);
  return { h: BASE + info * TEXT + notes + names.reduce((a, n) => a + ITEM + n, 0) + Math.max(24.5, memo), longest: Math.max(0, ...names) };
}

/** dense: 작은 글자. tall: 넓힐 높이(pt), pages: 그 높이가 드는 쪽 수, gap: 쪽이 바뀌는 자리에 남길 몫(pt). 남는 자리가 없으면 아무 일도 하지 않는다 */
export function payFit(p: Pay): { dense: boolean; tall: number; pages: number; gap: number } {
  const { h, longest } = height(p), air = AIR_BASE + AIR_ITEM * p.lines.length;
  const pages = p.lines.length < TWO_PAGES ? 1 : 2;
  const gap = pages === 1 ? 0 : Math.round(SPLIT + longest), room = Math.max(PAGE, pages * PAGE - gap);
  return { dense: pages === 2 || h + MIN_AIR * air > room, tall: Math.min(room, Math.round(h + air)), pages, gap };
}

/** 완료보고서·견적서·대조표: 줄이 적어 줄 사이를 넓혀도(globals.css 「.roomy」) 한 쪽에 드는가. lines: 줄마다 [글, 그 칸에 드는 글자 폭]. room: 머리·정보 표·합계·꼬리를 뺀 높이(pt) */
export const roomy = (lines: [string, number][][], room: number) => lines.reduce((a, l) => a + 32.3 + 13.5 * (Math.max(...l.map(([s, w]) => rows(s, w))) - 1), 0) <= room;
export const ROOM = { tall: 430, wide: 300 };

/** 완료보고서·견적서 항목 표의 글 칸: 띄어쓰기 없이 한글 10자(영문·숫자 20자) 폭을 넘는 글이 있으면 그 칸만 글자에서도 줄을 바꾼다(globals.css .rp-lines td.any) */
export const textCell = (s: string) => (s.split(/\s+/).some((w) => cells(w) > 20) ? "l any" : "l");

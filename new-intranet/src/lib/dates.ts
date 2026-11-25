/**
 * 날짜 형식. 옛 인트라넷은 날짜를 "2026.09.01"(점)로 저장했다(프로젝트 행사일·카드 사용일·계산서 발행일·지급희망일).
 * 새 화면의 달력 칸은 "2026-09-01"(줄표)을 쓰므로, 저장은 옛 형식(점)으로 통일하고 화면에 보일 때만 바꾼다.
 */
export type Ymd = { y: number; m: number; d: number };

/** "2026.4.6" · "2026-04-06" · "2026/04/06" → 실제로 있는 날짜만 */
export function parseYmd(v: string | null | undefined): Ymd | null {
  const m = String(v ?? "").trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > last) return null;
  return { y, m: mo, d };
}

const p2 = (n: number) => String(n).padStart(2, "0");
export const dotOf = (p: Ymd) => `${p.y}.${p2(p.m)}.${p2(p.d)}`;
export const isoOf = (p: Ymd) => `${p.y}-${p2(p.m)}-${p2(p.d)}`;

/** 달력 칸(type=date)에 넣을 값. 날짜로 읽을 수 없으면 빈칸 */
export function toIso(v: string | null | undefined): string {
  const p = parseYmd(v);
  return p ? isoOf(p) : "";
}
/** 저장할 값(옛 형식). 날짜로 읽을 수 없으면 빈칸 */
export function toDot(v: string | null | undefined): string {
  const p = parseYmd(v);
  return p ? dotOf(p) : "";
}
export const cmpYmd = (a: Ymd, b: Ymd) => a.y - b.y || a.m - b.m || a.d - b.d;

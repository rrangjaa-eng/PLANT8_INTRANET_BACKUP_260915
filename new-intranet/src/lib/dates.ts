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

/* ───── 화면 표기 (사용자 결정 2026-11-25: 날짜·시간은 모두 대한민국 시간, 표기는 2026.11.25 19:40) ───── */

const stamp = (y: string, m: string, d: string) => `${y}.${m.padStart(2, "0")}.${d.padStart(2, "0")}`;

/**
 * 저장된 시각을 화면 표기로: "2026-11-25 19:40:07" → "2026.11.25 19:40".
 * 옛 자료의 "2025-06-01 오후 10:03:47"도 24시간제로 바꾼다. 시각이 없으면 날짜만. 날짜로 읽을 수 없으면 그대로 돌려준다.
 * 저장된 값은 모두 한국 시간이므로(db.ts nowKst, DB 시간대 +09:00) 시간대 변환은 하지 않는다.
 */
export function showStamp(v: string | null | undefined, withTime = true): string {
  const s = String(v ?? "").trim();
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]+(오전|오후)?\s*(\d{1,2}):(\d{2})(?::\d{2})?)?/);
  if (!m) return s;
  const date = stamp(m[1], m[2], m[3]);
  if (!withTime || m[5] === undefined) return date;
  let h = Number(m[5]);
  if (m[4] === "오후" && h < 12) h += 12;
  if (m[4] === "오전" && h === 12) h = 0;
  return `${date} ${String(h).padStart(2, "0")}:${m[6]}`;
}
/** 날짜만: "2026-11-25 19:40:07" → "2026.11.25" */
export const showDate = (v: string | null | undefined) => showStamp(v, false);

/** 글 안의 날짜를 모두 점 표기로: "2026-04-06-2026-04-07" · "2026.4.6" → "2026.04.06-2026.04.07" (행사일처럼 기간이 섞인 칸) */
export const showDates = (v: string | null | undefined) =>
  String(v ?? "").replace(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g, (_, y, m, d) => stamp(y, m, d));

/* ───── 지금 시각(대한민국 시간) — 한 곳에서만 계산한다 ───── */

/** 대한민국 시간으로 옮긴 Date. 연·월·일은 getUTC…로 읽는다 */
const kstShift = (d: Date) => new Date(d.getTime() + 9 * 3600 * 1000);

/** 한국 시간 "YYYY-MM-DD HH:MM:SS" (옛 시스템이 쓰던 형식) */
export function nowKst(d: Date = new Date()): string {
  return kstShift(d).toISOString().slice(0, 19).replace("T", " ");
}
/** 한국 시간 기준 올해 */
export function kstYear(d: Date = new Date()): number {
  return kstShift(d).getUTCFullYear();
}
/** 한국 시간 기준 오늘, 옛 형식 "2026.12.16" */
export function kstTodayDot(d: Date = new Date()): string {
  const k = kstShift(d);
  return dotOf({ y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() });
}

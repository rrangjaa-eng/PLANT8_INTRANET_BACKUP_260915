/**
 * 날짜 형식. 옛 인트라넷은 날짜를 "2026.09.01"(점)로 저장했다(프로젝트 행사일·카드 사용일·계산서 발행일·지급희망일).
 * 새 화면의 달력 칸은 "2026-09-01"(줄표)을 쓰므로, 저장은 옛 형식(점)으로 통일하고 화면에 보일 때만 바꾼다.
 */
export type Ymd = { y: number; m: number; d: number };

/** 받아들이는 해의 범위. 날짜 읽기·달력 칸·연도 고르기·설정이 모두 이 범위를 쓴다 */
export const YEAR_MIN = 1990;
export const YEAR_MAX = 2100;
export const yearInRange = (y: number) => Number.isInteger(y) && y >= YEAR_MIN && y <= YEAR_MAX;
/**
 * 날짜 글자의 해: 앞에 「YYYY.M.D」(점·줄표·빗금) 꼴이 있고 해가 범위 안일 때만. 아니면 null.
 * 계산서 발행일·행사 시작일·카드 사용일의 해를 읽는 곳은 모두 이것(JS) 또는 yearOfDateSql(SQL)을 쓴다 (짝 시험 tests/money-pairs.test.ts)
 */
export function yearOfDate(v: string | null | undefined): number | null {
  const m = String(v ?? "").trim().match(/^(\d{4})[./-]\d{1,2}[./-]\d{1,2}/);
  if (!m) return null;
  const y = Number(m[1]);
  return yearInRange(y) ? y : null;
}
/** yearOfDate 의 SQL 판. col: 칸 식(글자 칸 또는 DATETIME 칸) */
export const yearOfDateSql = (col: string) => {
  const s = `REGEXP_REPLACE(CAST(${col} AS CHAR), '^[[:space:]]+', '')`;
  return `(CASE WHEN ${s} REGEXP '^[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}' AND CAST(LEFT(${s}, 4) AS UNSIGNED) BETWEEN ${YEAR_MIN} AND ${YEAR_MAX} THEN CAST(LEFT(${s}, 4) AS UNSIGNED) END)`;
};
/** 달력 칸(type=date)의 min·max: <input type="date" {...DATE_RANGE} /> */
export const DATE_RANGE = { min: `${YEAR_MIN}-01-01`, max: `${YEAR_MAX}-12-31` } as const;
/** 종료일 칸의 min·max: 달력이 시작일에서 열리고 그보다 앞선 날은 고를 수 없다. 시작일이 아직 날짜가 아니면 DATE_RANGE 그대로 */
export const endFrom = (start: string) => ({ ...DATE_RANGE, ...(parseYmd(start) && { min: start }) });

/** "2026.4.6" · "2026-04-06" · "2026/04/06" → 실제로 있는 날짜만 */
export function parseYmd(v: string | null | undefined): Ymd | null {
  const m = String(v ?? "").trim().match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (!yearInRange(y) || mo < 1 || mo > 12 || d < 1) return null;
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

/* ───── 화면 표기 (날짜·시간은 모두 대한민국 시간, 표기는 2026.11.25 19:40) ───── */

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
/** 시각만: "2026-11-25 19:40:07" → "19:40". 시각이 없거나(날짜만 저장한 옛 자료), 날짜로 읽을 수 없으면 빈 글자 */
export const showTime = (v: string | null | undefined) => showStamp(v).match(/^\d{4}\.\d{2}\.\d{2} (\d{2}:\d{2})$/)?.[1] ?? "";

/** 글 안의 날짜를 모두 점 표기로: "2026-04-06-2026-04-07" · "2026.4.6" → "2026.04.06-2026.04.07" (행사일처럼 기간이 섞인 칸) */
export const showDates = (v: string | null | undefined) =>
  String(v ?? "").replace(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g, (_, y, m, d) => stamp(y, m, d));

/* ───── 프로젝트 행사일 ───── */

/**
 * 프로젝트 행사일 글자(fone_project.project_date, 옛 표라 칸 하나)를 시작일·끝일로 나눈다. 행사일을 읽는 곳은 모두 이 함수를 쓴다.
 * "2026.05.01 - 2026.05.03" · "2026-05-01~2026-05-03" → { start, end }. 기간이 아니면 글자 전체가 start, end 는 빈칸.
 */
export function splitProjectDate(v: string | null | undefined): { start: string; end: string } {
  const t = String(v ?? "").trim();
  const m = t.match(/^(\d{4}[./-]\d{1,2}[./-]\d{1,2})\s*[-~]\s*(\d{4}[./-]\d{1,2}[./-]\d{1,2})$/);
  if (m) return { start: m[1], end: m[2] };
  return { start: t, end: "" };
}
/**
 * SQL: 행사일 글자(또는 시작일 하나)를 견줄 때 쓰는 모양. 구분 기호·0 채움·빈칸만 다른 날짜가 같아진다(legacyNormalize.canonicalProjectDate 가 고치는 모양과 같다).
 * 날짜나 기간으로 읽을 수 없는 글자는 원문 그대로다
 */
export const projectDateKeySql = (col: string) => {
  const v = `COALESCE(${col}, '')`;
  const flat = `REPLACE(REGEXP_REPLACE(${v}, '[[:space:]]+', ''), '~', '-')`;
  const ymd = "[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}";
  const dots = `REGEXP_REPLACE(${flat}, '([0-9]{4})[./-]([0-9]{1,2})[./-]([0-9]{1,2})', '$1.$2.$3')`;
  return `(CASE WHEN ${flat} REGEXP '^${ymd}(-${ymd})?$' THEN REGEXP_REPLACE(${dots}, '[.]([0-9])(?![0-9])', '.0$1') ELSE ${v} END)`;
};
/** 화면에 보일 행사일 줄: 기간이면 ["2026.05.01-", "2026.05.03"], 아니면 한 줄 */
export function projectDateLines(v: string | null | undefined): string[] {
  const { start, end } = splitProjectDate(v);
  // 시작일과 종료일을 같게 적은 하루 행사는 날짜를 한 번만
  return end && !sameEventDays(v, start) ? [`${showDates(start)}-`, showDates(end)] : [showDates(start)];
}
/** 행사일을 한 줄로: 「2026.05.01-2026.05.03」, 하루면 「2026.05.01」. 행사일을 한 줄로 적는 화면·인쇄·엑셀은 모두 이것을 쓴다 */
export const projectDateText = (v: string | null | undefined) => projectDateLines(v).join("");
/** 행사가 끝나는 날 "YYYY-MM-DD": 기간이면 끝일, 하루면 그날. 읽을 수 없으면 null */
export function eventEndIso(v: string | null | undefined): string | null {
  const { start, end } = splitProjectDate(v);
  const d = parseYmd(end) ?? parseYmd(start);
  return d ? isoOf(d) : null;
}
/** 행사일 글자 둘이 같은 날들인가. 하루는 시작일만 적은 것과 시작일·종료일을 같게 적은 것이 같은 뜻이다. 읽을 수 없으면 false */
export function sameEventDays(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (v: string | null | undefined) => { const { start, end } = splitProjectDate(v), s = parseYmd(start), e = end ? parseYmd(end) : s; return s && e ? `${isoOf(s)}~${isoOf(e)}` : null; };
  return key(a) !== null && key(a) === key(b);
}
/** "YYYY-MM-DD" 에서 며칠 뒤(음수면 앞) 날짜 (달·해 넘김 포함) */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
/** "YYYY-MM-DD" 다음 날 */
export const nextDayIso = (iso: string): string => addDaysIso(iso, 1);
/** 기다린 날: 그날이 1일째. "2026-12-24 …" 부터 12월 28일이면 5. 읽을 수 없거나 앞날이면 null */
export function dayCount(from: string | null | undefined, today = kstTodayIso()): number | null {
  const p = parseYmd((from ?? "").slice(0, 10));
  if (!p) return null;
  const n = Math.round((Date.parse(today) - Date.parse(isoOf(p))) / 86_400_000) + 1;
  return n >= 1 ? n : null;
}
/** 법인카드 표에 복사해 두는 행사일: 시작일 10자 (옛 자료와 같은 형식, 칸이 CHAR(10)) */
export const eventDateOf = (projectDate: string | null | undefined) => toDot(splitProjectDate(projectDate).start);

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
/** 한국 시간 기준 오늘 "2026-12-16" (날짜끼리 글자로 견줄 때) */
export function kstTodayIso(d: Date = new Date()): string {
  return nowKst(d).slice(0, 10);
}
/** 한국 시간 기준 오늘, 옛 형식 "2026.12.16" */
export function kstTodayDot(d: Date = new Date()): string {
  const k = kstShift(d);
  return dotOf({ y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() });
}

/** 「2026.12.28 22:30」 (한국 시간, 인쇄 문서의 출력일) */
export function kstStampDot(d: Date = new Date()): string {
  const k = kstShift(d);
  return `${kstTodayDot(d)} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`;
}

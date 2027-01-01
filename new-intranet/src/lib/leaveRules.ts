/**
 * 연차 규칙 한 곳(12-30 사용자 결정). 화면(미리 계산)과 서버(저장)가 같이 쓴다. DB 를 읽지 않는다.
 *   - 일수는 모두 「칸」(하루의 1/4 = 반반차 하나)으로 센 정수다. 소수 덧셈으로 0.25일이 어긋나지 않게.
 *   - 남은 연차는 적어 두지 않는다: 들어온 것(Lot)과 나간 것(Use)에서 늘 다시 센다(settle).
 *   - 회계연도 기준: 1월 1일에 부여하고 12월 31일까지 쓴다. 입사 첫해 매월분만 입사 1년이 되는 날 전까지다.
 */
import { addDaysIso, isoOf, parseYmd, yearOfDate } from "./dates";
import { FormError } from "./form";
import { holidaysOf, weekday } from "./holidays";

/** 하루를 나눈 칸 수 */
export const DAY = 4;
export const daysText = (q: number) => `${q / DAY}일`;
/** 일수 칸(「11.25」)을 칸으로. 0.25일보다 잘게는 받지 않는다 */
export function quartersOf(raw: string, label: string): number {
  const v = raw.trim().replace(/일$/, "").trim(), q = Number(v) * DAY;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v) || !Number.isInteger(q)) throw new FormError(`「${label}」 칸은 0.25일 단위로 입력해 주세요. 예: 11.25`);
  return q;
}

/** days: 하루에 줄어드는 연차(칸). ceo: 팀장 다음에 대표도 승인하는가. oneDay: 하루만 신청하는 구분인가 */
export const LEAVE_KINDS = {
  "연차": { days: 4, ceo: true, oneDay: false, group: "연차" },
  "오전 반차": { days: 2, ceo: true, oneDay: true, group: "연차" },
  "오후 반차": { days: 2, ceo: true, oneDay: true, group: "연차" },
  "반반차": { days: 1, ceo: false, oneDay: true, group: "연차" },
  "재택": { days: 0, ceo: false, oneDay: false, group: "재택" },
  "병가": { days: 0, ceo: true, oneDay: false, group: "휴가" },
  "경조휴가": { days: 0, ceo: true, oneDay: false, group: "휴가" },
  "기타휴가": { days: 0, ceo: true, oneDay: false, group: "휴가" },
} as const;
export type LeaveKind = keyof typeof LEAVE_KINDS;
export const isLeaveKind = (v: string): v is LeaveKind => Object.keys(LEAVE_KINDS).includes(v);

/** 화면·신청서·메일에 적는 이름. 병가는 무급임을 함께 적는다(12-30 사용자 지시) */
export const kindLabel = (k: LeaveKind) => (k === "병가" ? "병가(무급)" : k);

/** 신청 하나의 사용 연차와 사용 휴가(칸). 재택은 일하는 날이라 연차가 0일이다 */
export const usedDays = (kind: LeaveKind, q: number) => { const g = LEAVE_KINDS[kind].group; return { leave: g === "연차" ? q : g === "재택" ? 0 : null, rest: g === "휴가" ? q : null }; };

export type LeaveStep = "팀장" | "대표";
/** 승인 차례. lead: 신청자 본인이 아닌 팀장이 있는가. 팀장이 없는 팀과 팀장 본인은 대표가 바로 승인한다 */
export const stepsOf = (kind: LeaveKind, lead: boolean): LeaveStep[] => (!lead ? ["대표"] : LEAVE_KINDS[kind].ceo ? ["팀장", "대표"] : ["팀장"]);

/** 지금 누구 차례인가. 적어 두지 않고 구분과 지금 팀장에서 정한다: 팀장이 바뀌면 새 팀장, 없어지면 대표 차례가 된다 */
export const turnOf = (r: { kind: LeaveKind; status: string; lead_at: string | null }, lead: boolean): LeaveStep | null =>
  r.status !== "대기" ? null : (stepsOf(r.kind, lead).find((s) => s === "대표" || !r.lead_at) ?? null);

/** 쉬는 날(주말·공휴일·회사 휴일)을 뺀 날짜. off: 관리팀이 캘린더에 추가한 휴일 */
export function workDays(start: string, end: string, off: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDaysIso(d, 1)) if (isWorkDay(d, off)) out.push(d);
  return out;
}
export const isWorkDay = (d: string, off: ReadonlySet<string> = new Set()) =>
  weekday(d) !== 0 && weekday(d) !== 6 && !off.has(d) && !holidaysOf(yearOfDate(d)!).has(d);

/** 들어온 연차. from~to(끝 포함)에 쉬는 날에만 쓴다. legal: 법정 부여인가(회사 추가는 아니다) */
export type Lot = { id: number; from: string; to: string; q: number; legal: boolean };
/** 나간 연차: 쉬는 날(또는 공제한 날) 하루의 칸 수. cut: 관리팀이 공제한 것 */
export type Use = { date: string; q: number; cut?: true };
/**
 * 어느 연차에서 나갔는지 정한다: 쉬는 날 기준으로 기한이 먼저 끝나는 것부터, 기한이 같으면 법정 먼저. 그것도 같으면 적힌 차례대로다.
 * 공제는 회사가 추가한 연차부터 뺀다: 잘못 추가한 것을 공제로 바로잡을 때 법정 연차가 깎이지 않게(12-31 검토).
 * 날짜 차례로 기한이 빠른 것을 쓰면 채울 수 있는 만큼 늘 채워진다. left: 연차마다 남은 칸, short: 채우지 못한 날(신청을 막는다), of: 그 날들이 나간 연차의 번호
 */
export function settle(lots: readonly Lot[], uses: readonly Use[]): { left: Map<number, number>; short: Use[]; of: (days: readonly Use[]) => Set<number> } {
  const left = new Map(lots.map((l) => [l.id, l.q]));
  const order = [...lots].sort((a, b) => a.to.localeCompare(b.to) || Number(b.legal) - Number(a.legal) || a.from.localeCompare(b.from));
  const cutOrder = [...order.filter((l) => !l.legal), ...order.filter((l) => l.legal)];
  const short: Use[] = [], from = new Map<Use, number[]>();
  for (const u of [...uses].sort((a, b) => a.date.localeCompare(b.date))) {
    let q = u.q;
    for (const l of u.cut ? cutOrder : order) {
      if (!q) break;
      if (u.date < l.from || u.date > l.to) continue;
      const n = Math.min(q, left.get(l.id)!);
      left.set(l.id, left.get(l.id)! - n);
      if (n) from.set(u, [...(from.get(u) ?? []), l.id]);
      q -= n;
    }
    if (q) short.push({ date: u.date, q });
  }
  return { left, short, of: (days) => new Set(days.flatMap((d) => from.get(d) ?? [])) };
}

/**
 * 병가는 남은 연차부터 쓴다(12-30 사용자 지시): 날마다 연차로 채울 수 있는 만큼 연차로, 모자란 만큼만 병가(무급)로 나눈다.
 * 이미 신청한 다른 날의 몫을 빼앗지 않는다: 채우지 못한 날이 새로 늘지 않는 만큼만 연차다
 */
export function sickSplit(lots: readonly Lot[], uses: readonly Use[], days: readonly Use[]): { leave: Use[]; sick: Use[] } {
  const lack = (u: readonly Use[]) => settle(lots, u).short.reduce((n, x) => n + x.q, 0), base = lack(uses);
  const leave: Use[] = [], sick: Use[] = [];
  for (const d of days) {
    let q = d.q;
    while (q && lack([...uses, ...leave, { date: d.date, q }]) > base) q--;
    if (q) leave.push({ date: d.date, q });
    if (q < d.q) sick.push({ date: d.date, q: d.q - q });
  }
  return { leave, sick };
}

export type Balance = { granted: number; used: number; waiting: number; left: number };
/**
 * 오늘 쓸 수 있는 연차의 부여·사용·신청 중·남은 칸. 네 숫자는 늘 부여 = 사용 + 신청 중 + 남음이다.
 * 기한이 지난 연차는 거기서 나간 것과 함께 빠진다. 공제는 부여에서 뺀다. of: 셀 연차(주지 않으면 오늘 쓸 수 있는 것)
 */
export function balanceOf(lots: readonly Lot[], uses: { cut: readonly Use[]; ok: readonly Use[]; wait: readonly Use[] }, today: string, of: (l: Lot) => boolean = (l) => l.from <= today && today <= l.to): Balance {
  const live = lots.filter(of);
  const sum = (u: readonly Use[]) => { const { left } = settle(lots, u); return live.reduce((n, l) => n + left.get(l.id)!, 0); };
  const granted = sum(uses.cut), afterOk = sum([...uses.cut, ...uses.ok]), left = sum([...uses.cut, ...uses.ok, ...uses.wait]);
  return { granted, used: granted - afterOk, waiting: afterOk - left, left };
}

/** 이미 신청한 것 하나의 하루. 겹치는지 볼 때 쓴다 */
export type Taken = { day: string; kind: LeaveKind; q: number; start_time: string | null };
/** 그날 쉬는 몫(재택은 쉬는 것이 아니다) */
export const restOn = (taken: readonly Taken[], day: string) => taken.reduce((n, t) => n + (t.day === day && t.kind !== "재택" ? t.q : 0), 0);
/**
 * 하루의 일부만 쉬는 구분이 쉬는 시간(분). 근무 09:00~18:00, 점심 12:00~13:00 으로 보아 오전 반차는 09:00~14:00, 오후 반차는 14:00~18:00 이고 반반차는 고른 시각부터 2시간이다.
 * 시간을 정하지 않는 구분(종일, 하루의 나머지만 연차·병가가 된 날)은 null
 */
function restSpan(t: Pick<Taken, "kind" | "start_time">): [number, number] | null {
  if (t.kind === "오전 반차") return [9 * 60, 14 * 60];
  if (t.kind === "오후 반차") return [14 * 60, 18 * 60];
  if (t.kind !== "반반차" || !t.start_time) return null;
  const at = Number(t.start_time.slice(0, 2)) * 60 + Number(t.start_time.slice(3, 5));
  return [at, at + 120];
}
/** 새로 신청하는 하루가 이미 신청한 것과 겹치는가: 하루를 넘게 쉬거나, 반차·반반차의 시간이 겹치거나, 종일 쉬는 날 재택하는 것 */
export function clashes(taken: readonly Taken[], n: Taken): boolean {
  const on = taken.filter((t) => t.day === n.day), rest = restOn(taken, n.day);
  if (n.kind === "재택") return rest >= DAY || on.some((t) => t.kind === "재택");
  if (rest + n.q > DAY || (rest + n.q === DAY && on.some((t) => t.kind === "재택"))) return true;
  const a = restSpan(n);
  return !!a && on.some((t) => { const b = restSpan(t); return !!b && a[0] < b[1] && b[0] < a[1]; });
}

/** iso 에서 n 달 뒤의 같은 날. 그날이 없으면 다음 달 1일(그 달 말일에 한 달을 채우므로, 민법 제160조) */
export function monthsAfter(iso: string, n: number): string {
  const { y, m, d } = parseYmd(iso)!, at = y * 12 + (m - 1) + n, p = { y: Math.floor(at / 12), m: (((at % 12) + 12) % 12) + 1, d };
  return parseYmd(isoOf(p)) ? isoOf(p) : isoOf({ ...(p.m === 12 ? { y: p.y + 1, m: 1 } : { y: p.y, m: p.m + 1 }), d: 1 });
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

export type Grant = { from: string; to: string; q: number; name: string };
/**
 * 「시작할 때 남은 연차」를 쓸 수 있는 첫날: 기준일이 있는 해의 1월 1일, 그해 입사했으면 입사일(1-1 점검 32번).
 * 기준일부터로 세면 그 앞 날짜의 연차는 모자란다고 막히고, 병가는 남은 연차가 있어도 무급으로 나뉘었다. 남은 일수에서 이미 뺀 날은 신청하지 않는다(여는 날 절차).
 * 첫해 매월분은 해가 바뀌어도 이어지므로 늘 입사일부터다: 1월 1일로 자르면 지난해 말에 쓴 첫해 연차가 나갈 곳이 없어진다(1차 재검토).
 * 첫해 매월분인지는 입사 1년이 안 됐고 기한이 올해분(12월 31일)이 아닌 것으로 본다: 관리팀이 기한을 직접 고칠 수 있어, 입사 1년이 되는 날과 같은지로 보면 하루만 달라도 올해분이 됐다
 */
export const startFrom = (hired: string, started: string, to = ""): string => {
  const jan = `${yearOfDate(started)}-01-01`, end = firstEnd(hired);
  return hired <= started && (hired > jan || (!!to && end >= started && (to === end || !to.endsWith("-12-31")))) ? hired : jan;
};
/** 그해 1월 1일에 부여할 연차. 그날까지 채운 근속 연수로 정하고, 한 해를 못 채웠으면 일한 날만큼 나누어 0.25일로 올린다. 아직 입사 전이면 null */
export function yearGrant(hired: string, year: number): Grant | null {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  if (hired >= from) return null;
  let n = year - yearOfDate(hired)!;
  while (n > 0 && monthsAfter(hired, 12 * n) > from) n--;
  if (n >= 1) return { from, to, q: DAY * Math.min(25, 15 + Math.floor((n - 1) / 2)), name: "정기 부여" };
  const y0 = `${year - 1}-01-01`;
  return { from, to, q: Math.ceil((15 * DAY * daysBetween(hired, from)) / daysBetween(y0, from)), name: "정기 부여(첫해 비례)" };
}
/** 입사 첫해 매월 1일, 모두 11일. 입사 1년이 되는 날 전까지 쓴다 */
export const monthGrants = (hired: string): Grant[] =>
  Array.from({ length: 11 }, (_, i) => ({ from: monthsAfter(hired, i + 1), to: firstEnd(hired), q: DAY, name: `첫해 매월 부여 ${i + 1}개월` }));

/** 사용촉진 시기(근로기준법 제61조). 매월분은 먼저 생긴 9일과 나중에 생긴 2일의 때가 다르다 */
export type PromoGroup = "정기" | "첫해 9일" | "첫해 2일";
export type PromoWhen = { first: [string, string]; second: string };
export function promoWhen(group: PromoGroup, expires: string): PromoWhen {
  const end = addDaysIso(expires, 1), [months, span] = group === "정기" ? [6, 10] : group === "첫해 9일" ? [3, 10] : [1, 5];
  const start = monthsAfter(end, -months);
  return { first: [start, addDaysIso(start, span - 1)], second: group === "첫해 2일" ? addDaysIso(expires, -10) : addDaysIso(monthsAfter(end, group === "정기" ? -2 : -1), -1) };
}
/** 마지막 날이 쉬는 날이면 그 앞 근무일까지 보낸다 */
export function sendBy(day: string, off: ReadonlySet<string> = new Set()): string {
  let d = day;
  while (!isWorkDay(d, off)) d = addDaysIso(d, -1);
  return d;
}

/**
 * 부여할 때가 됐는데 아직 부여하지 않은 연차. 사용 기한이 지난 것도 돌려준다: 부여 전에 쓴 날이 거기서 나갔으므로, 빼면 그 날이 다른 연차에서 나간 것으로 바뀐다.
 * 어디까지 셀지는 repo/leave.pendingOf 가 정한다. startDate: 처음 남은 일수를 입력한 기준일(그날까지 생긴 것은 그 입력에 들어 있다). have: 이미 부여한 열쇠(app_leave_lot.grant_key)
 */
export function grantsDue(hired: string, startDate: string | null, today: string, have: ReadonlySet<string>): (Grant & { key: string })[] {
  const all = monthGrants(hired).map((g, i) => ({ ...g, key: `M${i + 1}` }));
  for (let y = yearOfDate(hired)! + 1; y <= yearOfDate(today)!; y++) { const g = yearGrant(hired, y); if (g) all.push({ ...g, key: `Y${y}` }); }
  return all.filter((g) => g.from <= today && (!startDate || g.from > startDate) && !have.has(g.key));
}
/**
 * 입사일을 고친 뒤 이미 부여한 줄을 다시 센다(1-1 점검 28번): 줄마다 새 입사일로 같은 열쇠의 부여. 새 입사일로는 아직 때가 아니거나 생기지 않는 부여, 남은 일수 입력에 들어가는 부여는 null(부여 취소)이다.
 * 새로 때가 된 부여는 여기서 더하지 않는다: 장부에 없는 부여는 늘 grantsDue 가 세고 관리팀이 「부여」로 확인한다
 */
export function regrant(keys: readonly string[], hired: string, startDate: string | null, today: string): Map<string, Grant | null> {
  const due = new Map(grantsDue(hired, startDate, today, new Set()).map((g) => [g.key, g]));
  return new Map(keys.map((k) => [k, due.get(k) ?? null]));
}
/** 첫해 매월분을 쓸 수 있는 마지막 날 */
export const firstEnd = (hired: string) => addDaysIso(monthsAfter(hired, 12), -1);
/** 시작할 때 첫해 매월분을 따로 입력하는 직원(입사 1년이 안 됨)이면 그 사용 기한. 기한이 올해분과 같으면(1월 1일 입사) 한 칸이면 되므로 null */
export const firstYear = (hired: string, today: string): string | null => { const to = firstEnd(hired); return to >= today && to !== `${yearOfDate(today)}-12-31` ? to : null; };
/**
 * 부여할 연차를 부여하기 전에 셀 때의 한 줄. 실제로 부여하면 장부의 줄이 이 줄을 대신한다(grantsDue 가 이미 부여한 것을 빼므로 겹쳐 세지 않는다).
 * 장부에 없는 줄이라 번호는 음수다: 정기분 Y2027 은 -2027, 첫해 매월분 M1~M11 은 -1~-11 이라 서로 겹치지 않는다
 */
export const dueLot = (g: Grant & { key: string }): Lot => ({ id: -Number(g.key.slice(1)), from: g.from, to: g.to, q: g.q, legal: true });
/**
 * 내년 1월 1일에 부여할 연차를 미리 세는 한 줄(12-31 사용자 결정: 내년 연차는 올해 아무 때나 신청). 부여와 같은 규칙(grantsDue)에서 정하므로,
 * 이미 부여했으면 null 이고(겹쳐 세지 않는다) 실제로 부여하면 그 줄이 이 줄을 대신해 미리 신청한 만큼 빠져 있다. 아직 때가 되지 않은 첫해 매월 1일분은 세지 않는다
 */
export function nextGrant(hired: string, startDate: string | null, today: string, have: ReadonlySet<string>): Lot | null {
  const y = yearOfDate(today)! + 1;
  const g = grantsDue(hired, startDate, `${y}-01-01`, have).find((x) => x.key === `Y${y}`);
  return g ? dueLot(g) : null;
}

/* ───── 신청 계산 ───── */

export type LeaveInput = { kind: LeaveKind; start_date: string; end_date: string; start_time: string | null; reason: string };
/** 계산에 쓰는 한 직원의 사실. ready: 남은 연차를 아는가(입사일만 입력한 직원은 이미 쓴 일수를 모른다: repo/leave.needsStart). lots 에는 내년에 부여할 것(nextGrant)도 있다. 신청 창에도 보내므로 메모·사유는 담지 않는다. off: 관리팀이 추가한 휴일. blind: 쓴 일수를 모르는 연차(repo/leave.unknownOf). 남은 일수가 아니라 많아야 이만큼이라는 뜻이라, 모자란지 모르는 것인지 가를 때만 쓴다 */
export type LeaveFacts = { blind: Lot[]; hired: boolean; ready: boolean; lots: Lot[]; cuts: Use[]; taken: (Taken & { status: string })[]; off: string[] };
/** 연차에서 나간 날(병가·경조휴가·기타휴가·재택은 아니다) */
export const usesOf = (taken: LeaveFacts["taken"], status?: string): Use[] =>
  taken.filter((t) => LEAVE_KINDS[t.kind].group === "연차" && (!status || t.status === status)).map((t) => ({ date: t.day, q: t.q }));
export const balanceNow = (f: Pick<LeaveFacts, "lots" | "cuts" | "taken">, today: string): Balance =>
  balanceOf(f.lots, { cut: f.cuts, ok: usesOf(f.taken, "승인"), wait: usesOf(f.taken, "대기") }, today);
/** 내년 연차의 부여·사용·신청 중·남은 칸: 내년에 쓰기 시작하는 연차만 센다. 올해 것(balanceNow)과 겹치지 않는다 */
export const balanceNext = (f: Pick<LeaveFacts, "lots" | "cuts" | "taken">, today: string): Balance => {
  const y = yearOfDate(today)! + 1;
  return balanceOf(f.lots, { cut: f.cuts, ok: usesOf(f.taken, "승인"), wait: usesOf(f.taken, "대기") }, today, (l) => yearOfDate(l.from) === y);
};
/** 신청한 때 남은 연차를 센 바탕: 그때의 연차와 공제, 먼저 신청한 연차의 날들. 신청에 함께 저장한다(app_leave_request.basis) */
export type Basis = { lots: Lot[]; cuts: Use[]; uses: Use[]; /** 남은 연차를 입력하기 전의 신청이다: 올해 부여와 남은 연차를 적지 않는다 */ blank?: true; /** 휴일을 지워 날이 늘어 이 바탕으로는 모자랄 때, 신청한 뒤 받은 연차 가운데 이 신청이 쓴 것의 사용 기한. 다시 셀 때(leaveRecount)마다 새로 적는다 */ late?: string[] };
export const basisOf = (f: Pick<LeaveFacts, "lots" | "cuts" | "taken" | "ready">): Basis => ({ ...(f.ready ? {} : { blank: true as const }), lots: f.lots.map(({ id, legal, from, to, q }) => ({ id, legal, from, to, q })), cuts: [...f.cuts], uses: usesOf(f.taken) });
/**
 * 그 바탕에서 mine(그 신청의 연차 날들)을 쓰면 어느 연차가 얼마나 줄어드는가. day: 신청한 날. 신청할 때(planOf), 휴일이 바뀌어 다시 셀 때(movedLeft), 신청서(repo/leaveSheet)가 모두 이 답을 쓴다:
 * 신청서가 「일수에서 내년 몫을 뺀 나머지」를 올해 몫으로 짐작하면, 신청한 날에 기한이 지났거나 시작되지 않은 연차로 쉰 날까지 올해에서 나간 것으로 적혔다.
 *   - left·next: 쓴 뒤 올해(신청한 날 쓸 수 있는 연차)·내년에 남는 칸, used·use: 거기서 줄어든 칸. ends: 이 날들이 나간 연차의 사용 기한. 줄어든 연차의 기한으로 적으면, 먼저 신청한 날이 다른 연차로 밀린 신청서에 그 날의 기한이 적힌다(1차 재확인)
 *     바탕으로 모자라면 신청한 뒤 받은 연차의 기한(late)을 더한다. 어느 날이 그 연차에서 나갔는지로 적으면, 먼저 오는 날이 들 때 밀려난 날과 어긋난다(1차 재확인)
 *   - over·nextOver: 그 바탕으로는 모자라는 칸. 신청한 뒤 받은 연차에서 나간 것이라 휴일을 지워 일수가 늘 때만 생기고, 그해 부여에 더한다. 지난해 날짜는 올해 부여가 아니므로 어디에도 더하지 않는다
 */
export type Drawn = { left: number; next: number; used: number; use: number; ends: string[]; over: number; nextOver: number };
export function leftWith(b: Basis, mine: readonly Use[], day: string): Drawn {
  const y = yearOfDate(day)!, now = (l: Lot) => l.from <= day && day <= l.to, later = (l: Lot) => yearOfDate(l.from) === y + 1;
  const old = settle(b.lots, [...b.cuts, ...b.uses]), at = settle(b.lots, [...b.cuts, ...b.uses, ...mine]), mineOf = at.of(mine);
  const sum = (x: typeof old, of: (l: Lot) => boolean) => b.lots.reduce((n, l) => n + (of(l) ? x.left.get(l.id)! : 0), 0);
  const lack = (of: (year: number) => boolean) => [at, old].map((x) => x.short.reduce((n, u) => n + (of(yearOfDate(u.date)!) ? u.q : 0), 0)).reduce((p, q) => p - q);
  const left = sum(at, now), next = sum(at, later), over = lack((v) => v === y), nextOver = lack((v) => v > y);
  return { left, next, used: sum(old, now) - left + over, use: sum(old, later) - next + nextOver, ends: [...new Set([...b.lots.filter((l) => mineOf.has(l.id)).map((l) => l.to), ...(lack(() => true) > 0 ? (b.late ?? []) : [])])].sort(), over, nextOver };
}
/**
 * 신청서에 적는 「신청 뒤 남은 연차」: 신청할 때와 휴일이 바뀌어 새로 생기는 건이 함께 쓴다. 남은 연차를 입력하기 전의 신청(b.blank)은 올해 것이 null
 * 내년 것은 늘 함께 센다. 화면과 신청서에 내년 것을 보이는지는 next_use_q 하나로 정한다: 날짜의 해로 따로 정했더니, 첫해 연차가 해를 넘기는 직원의 12월 신청서에 남은 연차가 나오지 않았다(1차 재확인)
 */
export type Sheet = { given_q: number | null; left_q: number | null; next_given_q: number | null; next_q: number | null; next_use_q: number | null };
export function sheetOf(b: Basis, mine: readonly Use[], day: string): Sheet {
  const ready = !b.blank, d = leftWith(b, mine, day), y = yearOfDate(day)! + 1, given = (of?: (l: Lot) => boolean) => balanceOf(b.lots, { cut: b.cuts, ok: [], wait: [] }, day, of).granted;
  return { given_q: ready ? given() + d.over : null, left_q: ready ? d.left : null, next_given_q: given((l) => yearOfDate(l.from) === y) + d.nextOver, next_q: d.next, next_use_q: d.use };
}
/** more 를 더 쓰면 새로 모자라는 칸 수 */
export const lackOf = (f: Pick<LeaveFacts, "lots" | "cuts" | "taken">, more: readonly Use[]): number => {
  const short = (u: readonly Use[]) => settle(f.lots, [...f.cuts, ...usesOf(f.taken), ...u]).short.reduce((n, x) => n + x.q, 0);
  return short(more) - short([]);
};

/**
 * more 를 더 쓸 수 없는 까닭. 모자라지 않으면 null, 모자라면 그 칸 수.
 * 쓴 일수를 모르는 연차가 있으면 둘로 나뉜다: 「입력 전」은 남은 연차를 입력하면 풀리고, 「모름」(시작 입력에 들지 않는 지난 기간)은 관리팀이 그 기간의 연차를 추가해야 풀린다. 신청(planOf)과 공제(adjustLeave)가 이 하나로 답한다:
 * 따로 정했더니 공제는 이미 입력을 마친 직원에게 입력하라고 안내하고, 모자란 일수도 아는 것만으로 세었다(1차 재확인)
 */
export function shortWhy(f: Pick<LeaveFacts, "lots" | "cuts" | "taken" | "ready" | "blind">, more: readonly Use[]): null | "입력 전" | "모름" | number {
  if (lackOf(f, more) <= 0) return null;
  return !f.ready ? "입력 전" : lackOf({ ...f, lots: allLots(f) }, more) || "모름";
}
const allLots = (f: Pick<LeaveFacts, "lots" | "blind">) => [...f.lots, ...f.blind];
/**
 * 병가의 날들을 연차와 병가(무급)로 나누고, 그 무급이 확실한지 답한다. 신청할 때(planOf)와 휴일이 바뀌어 돌아온 날(recount)이 함께 쓴다: 다시 셀 때 나누기만 하고 이것을 묻지 않아, 남은 연차를 입력하지 않은 직원의 병가가 말없이 무급이 됐다(1차 재확인)
 *   - blank: 남은 연차를 입력하기 전이라 무급인지 알 수 없다(저장하지 않는다). blind: 쓴 일수를 모르는 연차를 추가하면 무급이 줄 수 있다
 */
export function sickWhy(f: Pick<LeaveFacts, "lots" | "cuts" | "ready" | "blind">, uses: readonly Use[], days: readonly Use[]): { leave: Use[]; sick: Use[]; blank: boolean; blind: boolean } {
  const sum = (u: readonly Use[]) => u.reduce((n, x) => n + x.q, 0), all = [...f.cuts, ...uses], s = sickSplit(f.lots, all, days);
  return { ...s, blank: s.sick.length > 0 && !f.ready, blind: f.blind.length > 0 && sum(sickSplit(allLots(f), all, days).sick) < sum(s.sick) };
}

/** 신청 한 번이 만드는 한 건. 병가는 연차와 병가(무급) 두 건이 될 수 있다 */
export type LeavePart = { kind: LeaveKind; start_date: string; end_date: string; q: number; days: Taken[] };
/**
 * left: 신청 뒤 올해 남은 연차(오늘 쓸 수 있는 것), next: 신청 뒤 내년 남은 연차. 신청 창이 보일 것만 담는다: 내년 연차만 쓰는 신청은 left 가, 내년 연차를 쓰지 않는 신청은 next 가 null. 연차를 세지 않는 구분은 둘 다 null 이고, 남은 연차를 입력하기 전이면 left 가 null.
 * sheet: 신청에 저장할 것(신청서가 읽는다). 연차를 세지 않는 구분은 null
 */
export type LeavePlan = { parts: LeavePart[]; left: number | null; next: number | null; sheet: Sheet | null; late: boolean; /** 쓴 일수를 모르는 연차가 있어 무급이 된 병가가 있는가 */ blind?: boolean };
/** 화면에서 확인한 나뉨. 신청하는 사이 남은 연차가 바뀌면 달라진다 */
export const planKey = (p: LeavePlan) => p.parts.map((x) => `${x.kind}:${x.days.map((d) => `${d.day}=${d.q}`).join(",")}`).join("|");
const partOf = (kind: LeaveKind, start_time: string | null, u: readonly Use[], span?: [string, string]): LeavePart => ({
  kind, start_date: span?.[0] ?? u[0].date, end_date: span?.[1] ?? u[u.length - 1].date, q: u.reduce((n, x) => n + x.q, 0),
  days: u.map((x) => ({ day: x.date, kind, q: x.q, start_time })),
});
export const NO_HIRE = "입사일과 남은 연차가 아직 등록되지 않았습니다. 관리팀에 요청해 주세요.";
/** 입사일만 입력한 직원: 모자라는지 알 수 없는 것을 「부족합니다」나 무급 병가로 답하지 않는다 */
export const NO_START = "관리팀이 남은 연차를 입력한 뒤 신청할 수 있습니다.";
/** 세기 시작하기 전의 연차로 쉰 날(해가 바뀐 뒤 지난해 날짜로 신청): 남은 일수를 모르므로 「부족합니다」로 답하지 않는다. 병가는 무급으로 신청할 수 있고, 연차로 쓰려면 관리팀이 추가한다 */
export const BLIND = "이 기간의 남은 연차가 입력되지 않았습니다. 연차로 사용하려면 관리팀에 요청해 주세요.";
/** 신청할 수 있는 날짜: 작년부터 내년까지 */
export const leaveSpan = (today: string) => { const y = yearOfDate(today)!; return { min: `${y - 1}-01-01`, max: `${y + 1}-12-31` }; };

/** 신청할 수 있는지 보고, 만들 신청과 신청 뒤 남은 연차를 센다. 신청 창의 미리 계산과 저장이 이 하나를 함께 쓴다. 글자면 신청할 수 없는 까닭 */
export function planOf(f: LeaveFacts, v: Omit<LeaveInput, "reason">, today: string): LeavePlan | string {
  const k = LEAVE_KINDS[v.kind], { min, max } = leaveSpan(today);
  if (v.end_date < v.start_date) return "종료일은 시작일보다 빠를 수 없습니다.";
  if (k.oneDay && v.end_date !== v.start_date) return `${v.kind}는 하루만 신청할 수 있습니다.`;
  if ((v.kind === "반반차") !== !!v.start_time) return "반반차의 시작 시각을 선택해 주세요.";
  if (v.start_date < min || v.end_date > max) return "작년부터 내년까지의 날짜만 신청할 수 있습니다.";
  const work = workDays(v.start_date, v.end_date, new Set(f.off));
  if (!work.length) return "선택한 기간이 모두 휴일입니다.";
  // 휴가는 이미 반차를 신청한 날이면 그날의 나머지 몫만 쉰다
  const days = work.map((date): Use => { const r = k.group === "휴가" ? restOn(f.taken, date) : 0; return { date, q: k.oneDay ? k.days : r > 0 && r < DAY ? DAY - r : DAY }; });
  const hit = days.find((d) => clashes(f.taken, { day: d.date, kind: v.kind, q: d.q, start_time: v.start_time }));
  if (hit) return `${hit.date.replaceAll("-", ".")}에 이미 신청한 내역이 있습니다.`;
  const whole = partOf(v.kind, v.start_time, days, [v.start_date, v.end_date]);
  const plan = (parts: LeavePart[], count: boolean): LeavePlan => {
    const base = { parts, late: v.start_date < today };
    if (!count) return { ...base, left: null, next: null, sheet: null };
    const mine = usesOf(parts.flatMap((x) => x.days.map((d) => ({ ...d, status: "대기" })))), sheet = sheetOf(basisOf(f), mine, today), use = sheet.next_use_q!;
    // 올해 남은 연차를 모르는 직원(입력 전)은 적지 않는다: 아는 것만 센 일수가 신청서에 부여로 남는다
    return { ...base, left: mine.reduce((n, x) => n + x.q, 0) > use ? sheet.left_q : null, next: use ? sheet.next_q : null, sheet };
  };
  if (k.group !== "연차" && v.kind !== "병가") return plan([whole], false);
  if (!f.hired) return NO_HIRE;
  if (v.kind === "병가") {
    const { leave, sick, blank, blind } = sickWhy(f, usesOf(f.taken), days);
    if (blank) return NO_START;
    const p = plan(!leave.length ? [whole] : !sick.length ? [{ ...whole, kind: "연차", days: whole.days.map((d) => ({ ...d, kind: "연차" as const })) }] : [partOf("연차", null, leave), partOf("병가", null, sick)], true);
    return blind ? { ...p, blind: true } : p;
  }
  const why = shortWhy(f, days);
  if (why === null) return plan([whole], true);
  return why === "입력 전" ? NO_START : why === "모름" ? BLIND : `${yearOfDate(v.start_date)! > yearOfDate(today)! ? "내년 " : ""}남은 연차가 ${daysText(why)} 부족합니다.`;
}
/** 반반차 시작 시각. 2시간이 18시 안에 끝나게 고른다 */
export const QUARTER_TIMES = Array.from({ length: 15 }, (_, i) => `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** 신청 칸에 적힌 것을 구분에 맞춘다: 하루만 신청하는 구분은 종료일을, 반반차가 아니면 시각을 쓰지 않는다(그 칸은 화면에서 감춰져 있다) */
export const leaveInput = (kind: LeaveKind, start_date: string, end_date: string, start_time: string): Omit<LeaveInput, "reason"> => ({
  kind, start_date, end_date: LEAVE_KINDS[kind].oneDay ? start_date : end_date || start_date, start_time: kind === "반반차" && QUARTER_TIMES.includes(start_time) ? start_time : null,
});

/* ───── 휴일이 바뀐 뒤 다시 세기 ───── */

/** 병가 한 번에서 나온 건에 보이는 기간. 한 건이면 신청한 기간, 두 건으로 나뉘어 있으면(two: 짝에 날이 있거나 짝을 따로 끝냈다) 그 건의 날(0일이면 휴일이 되어 빠진 날)이다. 휴일을 바꿀 때와 짝을 끝낼 때 모두 이것으로 센다 */
export function seenSpan(r: Pick<Counted, "span" | "days" | "gone">, two: boolean): [string, string] {
  const on = (r.days.length ? r.days : r.gone).map((d) => d.date).sort();
  return two && on.length ? [on[0], on[on.length - 1]] : r.span;
}

/** 대기·승인인 신청 하나와 센 날들. ask: 함께 신청한 건들은 같은 값이다(병가 한 번은 연차와 병가(무급) 두 건까지). span: 직원이 신청한 기간. sick: 병가로 신청했는가(남은 연차로 채운 건 포함). split: 휴일이 바뀌어 나뉜 건인가. start_date~end_date: 이 건에 보이는 기간 */
export type Counted = { /** 0 이면 다시 세면서 새로 생긴 건 */ id: number; ask: number; span: [string, string]; sick: boolean; split: boolean; kind: LeaveKind; start_date: string; end_date: string; start_time: string | null; days: Use[]; /** 휴일이 되어 빠진 날과 그때의 몫. 일하는 날로 돌아오면 이 몫으로 이 건에 든다 */ gone: Use[]; /** 남은 연차를 입력하기 전이라 연차인지 무급인지 정할 수 없는 날이 있다 */ blank?: true };
/**
 * 휴일을 추가·삭제하거나 날짜를 옮긴 뒤 한 직원의 신청을 다시 센다(27번). list: 그 직원의 대기·승인 신청 전부, was·now: 바꾸기 전과 뒤의 휴일. 돌려주는 값: 날, 적어 둔 몫, 보이는 기간이 바뀐 신청만.
 * 한 번 정한 날의 몫은 그 건이 끝까지 갖는다(쉬는 날이면 days, 휴일이 되어 빠졌으면 gone). 몫을 다른 건에 넘기거나 나뉜 건을 지우면 그날이 누구의 것인지, 취소한 것인지 알 수 없게 된다(1차 재확인).
 *   - 새로 쉬는 날이 된 날은 빠진다. 구분은 가리지 않는다.
 *   - 휴일이 되어 빠졌던 날이 돌아오면 빠질 때의 몫(gone)으로 다시 든다. 병가의 연차 몫은 그사이 연차가 모자라게 됐으면 그만큼 무급이다.
 *   - 신청할 때부터 휴일이던 날이 일하는 날이 되면, 그날이 신청한 기간(span)에 든 신청에 신청할 때와 같은 규칙(planOf)으로 든다. 어느 쪽이든 그사이 그날로 낸 다른 신청과 겹치면 넣지 않는다.
 *   - 병가의 돌아온 날은 남은 연차부터 채운다(sickWhy). 없는 쪽에 들 몫이 생기면 그 건을 새로 만든다(id 0). 빠진 날 때문에 남은 연차로, 이미 무급인 다른 날을 바꾸지는 않는다.
 *     연차로 신청한 날을 모두 넣은 뒤에 나눈다: 날짜 차례로 하나씩 넣었더니 병가가 먼저 가져간 만큼 뒤에 돌아온 연차가 모자라 휴일을 삭제할 수 없었다(1차 재확인)
 *   - 건마다 보이는 기간은 적힌 값에 덧붙이지 않고 늘 다시 센다: 늘리기만 했더니 휴일을 되돌려도 기간이 남아, 시작 전인데 본인이 취소할 수 없고 지난 신청이 앞으로 쉴 것으로 나왔다(1차 재확인).
 *     규칙은 seenSpan 하나이고 신청할 때(planOf)와 같다
 *   - ended: 신청(ask)마다 취소·반려된 건이 갖고 있던 날. 이미 끝난 날이라 다시 들지 않는다.
 */
export function recount(list: readonly Counted[], was: ReadonlySet<string>, now: ReadonlySet<string>, f: Pick<LeaveFacts, "lots" | "cuts" | "ready" | "blind">, ended: ReadonlyMap<number, ReadonlySet<string>>): Counted[] {
  const gone = (d: string) => now.has(d) && !was.has(d), sum = (u: readonly Use[]) => u.reduce((n, x) => n + x.q, 0);
  const out: Counted[] = list.map((r) => ({ ...r, days: r.days.filter((d) => !gone(d.date)), gone: [...r.gone, ...r.days.filter((d) => gone(d.date))] }));
  /** 돌아온 병가의 날. 연차와 무급으로 나누기 전이지만 그날 쉬는 것은 정해졌다 */
  const back: { ask: number; date: string; q: number; unpaid: number }[] = [];
  const taken = () => [...out.flatMap((r) => r.days.map((d) => ({ day: d.date, kind: r.kind, q: d.q, start_time: r.start_time, status: "" }))), ...back.map((b) => ({ day: b.date, kind: "병가" as const, q: b.q, start_time: null, status: "" }))];
  const put = (r: Counted, date: string, q: number) => { r.days = [...r.days, { date, q }].sort((a, b) => a.date.localeCompare(b.date)); };
  for (const date of [...was].filter((d) => !now.has(d) && isWorkDay(d)).sort()) {
    for (const ask of new Set(out.map((r) => r.ask))) {
      const both = out.filter((r) => r.ask === ask), [r] = both, k = LEAVE_KINDS[r.kind];
      if (date < r.span[0] || date > r.span[1] || both.some((x) => x.days.some((d) => d.date === date))) continue;
      const on = (x: Counted) => sum(x.gone.filter((d) => d.date === date)), held = both.reduce((n, x) => n + on(x), 0);
      if (!held && ended.get(ask)?.has(date)) continue;
      const rest = r.sick || k.group === "휴가" ? restOn(taken(), date) : 0, q = held || (k.oneDay ? k.days : rest > 0 && rest < DAY ? DAY - rest : DAY);
      if (clashes(taken(), { day: date, kind: r.kind, q, start_time: r.start_time })) continue;
      const unpaid = both.reduce((n, x) => n + (x.kind === "병가" ? on(x) : 0), 0);
      for (const x of both) x.gone = x.gone.filter((d) => d.date !== date);
      if (r.sick) back.push({ ask, date, q, unpaid }); else put(r, date, q);
    }
  }
  for (const { ask, date, q, unpaid } of back) {
    const s = sickWhy(f, usesOf(taken()), q > unpaid ? [{ date, q: q - unpaid }] : []);
    for (const [kind, n] of [["연차", sum(s.leave)], ["병가", unpaid + sum(s.sick)]] as const) {
      if (!n) continue;
      const to = out.find((x) => x.ask === ask && x.kind === kind);
      if (to) put(to, date, n); else out.push({ id: 0, ask, span: out.find((x) => x.ask === ask)!.span, sick: true, split: true, kind, start_date: date, end_date: date, start_time: null, days: [{ date, q: n }], gone: [] });
    }
    if (s.blank) for (const x of out) if (x.ask === ask) x.blank = true;
  }
  for (const r of out) if (r.sick) [r.start_date, r.end_date] = seenSpan(r, ended.has(r.ask) || out.some((x) => x !== r && x.ask === r.ask && (!x.split || x.days.length > 0)));
  const sig = (r?: Counted) => r && JSON.stringify([r.days, r.gone, r.start_date, r.end_date]);
  return out.filter((r, i) => sig(r) !== sig(list[i]));
}
/**
 * 신청한 때 저장한 「신청 뒤 남은 연차」도 바뀐 일수만큼 옮긴다. 그때의 연차로 모자라면 그 뒤에 받은 연차에서 나간 것이라 부여에 더한다: 그대로 두면 신청서에서 부여 = 신청 전 사용 + 이번 신청 + 남은 연차가 어긋난다.
 * 어느 연차에서 나간 날인지는 신청한 때의 바탕(basis)으로만 센다. 지금 장부로 세면 그 뒤의 추가·공제·다른 신청에 따라 달라지고, 휴일을 등록했다 삭제해도 처음 값으로 돌아오지 않았다(1차 재검토)
 */
export function movedLeft(r: Partial<Sheet> & { created_at: string }, basis: Basis, was: readonly Use[], now: readonly Use[]): Sheet {
  const day = r.created_at.slice(0, 10), a = leftWith(basis, was, day), b = leftWith(basis, now, day), moved = (v: number | null | undefined, k: Exclude<keyof Drawn, "ends">) => (v == null ? null : v + b[k] - a[k]);
  return { given_q: moved(r.given_q, "over"), left_q: moved(r.left_q, "left"), next_given_q: moved(r.next_given_q, "nextOver"), next_q: moved(r.next_q, "next"), next_use_q: moved(r.next_use_q, "use") };
}

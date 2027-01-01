/**
 * 캘린더 규칙 한 곳(12-30 사용자 결정). 화면(단추)과 서버(저장)가 같이 쓴다.
 *   - 종류: 일정은 누구나, 공지는 관리팀·대표, 휴일(임시공휴일·회사 휴일)은 관리팀만 추가한다.
 *   - 보이기: 공지·휴일은 모든 팀에 그대로. 행사와 일정은 관리팀·대표와 그 팀에는 그대로, 다른 팀에는 이름과 팀만 흐리게.
 *     참여 직원은 행사든 추가한 일정이든 캘린더의 창에서만 넣고 뺀다(12-31). 행사는 그 프로젝트를 수정할 수 있는 사람이 한다(repo/calendar updateProjectMembers).
 *     참여 직원으로 고른 사람에게는 다른 팀 것도 시간·참여 직원·메모까지 그대로 보인다. 프로젝트를 여는 권한과 수정·삭제는 그대로다.
 *   - 수정·삭제: 일정은 등록한 사람(팀을 옮겨도)과 같은 팀 모두와 관리팀, 공지는 관리팀·대표, 휴일은 관리팀.
 */
import { isAdminTeam, isCeo, isMgmt, MGMT_SUBTEAMS, NO_SUBTEAM, roleOf, sameId, sameName, type Member } from "./roles";
import { addDaysIso, isoOf, parseYmd, yearInRange, YEAR_MAX, YEAR_MIN } from "./dates";
import { weekday } from "./holidays";

export const CAL_KINDS = ["일정", "공지", "휴일"] as const;
export type CalKind = (typeof CAL_KINDS)[number];
export type CalOwner = { kind: CalKind; team: string; by_id: string };

/** 이 사람이 추가할 수 있는 종류 */
export const calKinds = (m: Member): CalKind[] => (isAdminTeam(m) ? [...CAL_KINDS] : isCeo(m) ? ["일정", "공지"] : ["일정"]);

/** 우리 팀 것이거나 내가 등록한 것인가. 등록한 사람은 팀을 옮겨도 그 일정의 주인이다(1-1 점검 35번) */
const mineOf = (m: Member, e: { team: string; by_id: string }) => (!!e.team && sameName(e.team, roleOf(m).team)) || sameId(e.by_id, m.neo_id);

/** 흐리지 않게, 메모·관련 행사까지 보이는가. joined: 참여 직원인가 */
export const seesEvent = (m: Member, e: CalOwner, joined = false) => e.kind !== "일정" || isMgmt(m) || mineOf(m, e) || joined;
/** 수정·삭제할 수 있는가 */
export const editsEvent = (m: Member, e: CalOwner) => (e.kind === "일정" ? isAdminTeam(m) || mineOf(m, e) : calKinds(m).includes(e.kind));

/** 팀 색의 수(globals.css 의 --team-1 ~ --team-8 과 같다, tests/calendar-team-color.test.ts 가 견준다). 팀이 더 많으면 처음 색부터 다시 쓴다 */
export const TEAM_TONES = 8;
/**
 * 관리팀·대표의 캘린더에서 쓰는 팀 색의 번호(12-31 사용자 요청). 시스템 설정 「팀 목록」의 차례로 정해 이름을 바꿔도 색이 그대로다.
 * 대표·관리팀은 "m", 팀이 없거나(「현재없음」도) 목록에서 뺀 팀은 "x"
 */
export function teamTone(teams: readonly string[], team: string): string {
  const i = sameName(team, NO_SUBTEAM) ? -1 : teams.findIndex((t) => sameName(t, team));
  return i >= 0 ? String((i % TEAM_TONES) + 1) : MGMT_SUBTEAMS.some((t) => sameName(t, team)) ? "m" : "x";
}
/** 색 안내에 적을 팀: 보고 있는 기간에 나오는 팀만, 설정 차례대로. 목록에 없는 팀은 뒤에 */
export function teamsShown(teams: readonly string[], names: readonly (string | undefined)[]): string[] {
  const order = [...teams, ...MGMT_SUBTEAMS], at = (t: string) => { const i = order.findIndex((o) => sameName(o, t)); return i < 0 ? order.length : i; };
  const out: string[] = [];
  for (const n of names) if (n && !out.some((x) => sameName(x, n))) out.push(n);
  return out.sort((a, b) => at(a) - at(b) || a.localeCompare(b));
}

/** 주소의 달 "2027-02". 모양이 아니거나 받아들이는 해 밖이면 오늘의 달 */
export function monthOf(v: string | undefined, today: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(v ?? "");
  return m && Number(m[1]) >= YEAR_MIN && Number(m[1]) <= YEAR_MAX ? m[0] : today.slice(0, 7);
}
export const addMonth = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
/** 그 달 달력에 보이는 주들(일요일 시작). 앞뒤 달 날짜로 채운다 */
export function weeksOf(ym: string): string[][] {
  const first = `${ym}-01`, last = addDaysIso(`${addMonth(ym, 1)}-01`, -1);
  const out: string[][] = [];
  for (let d = addDaysIso(first, -weekday(first)); d <= last; d = addDaysIso(d, 7)) out.push(Array.from({ length: 7 }, (_, i) => addDaysIso(d, i)));
  return out;
}
/** 보기: 월별·주별·일별(12-30 사용자 요청) */
export const CAL_VIEWS = { month: "월별", week: "주별", day: "일별" } as const;
export type CalView = keyof typeof CAL_VIEWS;
/** 주소(view·ym·d)가 가리키는 보기와 그날. 월별의 그날은 이번 달이면 오늘, 아니면 1일이다 */
export function calShow(q: { view?: string; ym?: string; d?: string }, today: string): { view: CalView; day: string } {
  if (q.view === "week" || q.view === "day") {
    const p = parseYmd(q.d);
    return { view: q.view, day: p && yearInRange(p.y) ? isoOf(p) : today };
  }
  const ym = monthOf(q.ym, today);
  return { view: "month", day: today.startsWith(ym) ? today : `${ym}-01` };
}
export const ymOf = (day: string) => monthOf(day.slice(0, 7), day);
/** 보기와 그날을 주소로 */
export const calQuery = (view: string, day: string) => (view === "week" || view === "day" ? `&view=${view}&d=${day}` : `&ym=${ymOf(day)}`);
/** 보던 곳의 주소. 보던 날을 모르면 처음 화면 */
export const calSeen = (view: string, seen: string) => (parseYmd(seen) ? calQuery(view, seen) : "");
/** 저장·삭제 뒤 돌아갈 날: 보던 달·주·날에 그 일정이 걸쳐 있으면 보던 그대로, 아니면 일정이 시작하는 날 */
export function calBack(view: string, seen: string, start: string, end: string): string {
  const p = parseYmd(seen);
  if (!p) return start;
  const day = isoOf(p), w = weekOf(day), ym = ymOf(day);
  const [a, b] = view === "day" ? [day, day] : view === "week" ? [w[0], w[6]] : [`${ym}-01`, `${ym}-31`];
  return start <= b && a <= end ? day : start;
}
/** 앞뒤 단추: 한 달·한 주·하루 */
export const calMove = (view: CalView, day: string, n: number) => (view === "month" ? `${addMonth(ymOf(day), n)}-01` : addDaysIso(day, view === "week" ? 7 * n : n));
/** 그날이 든 주(일요일 시작) */
export const weekOf = (day: string): string[] => Array.from({ length: 7 }, (_, i) => addDaysIso(day, i - weekday(day)));

/** 한 주(또는 하루) 안에서 겹치지 않게 줄을 정한다: 이 주에서 여러 날을 덮는 것부터, 위에서부터 비어 있는 첫 줄. 긴 것이 아래로 밀리면 하루가 붐빌 때 한가한 날에서까지 함께 가려진다 */
export function placeWeek<T extends { start: string; end: string }>(days: readonly string[], list: readonly T[]): { e: T; from: number; to: number; row: number }[] {
  const used: boolean[][] = [], last = days[days.length - 1];
  const spans = list.filter((e) => e.start <= last && e.end >= days[0]).map((e) => ({ e, from: Math.max(0, days.indexOf(e.start)), to: e.end > last ? days.length - 1 : days.indexOf(e.end) }));
  return spans.sort((a, b) => b.to - b.from - (a.to - a.from)).map(({ e, from, to }) => {
    let row = 0;
    while (used[row]?.slice(from, to + 1).some(Boolean)) row++;
    used[row] ??= Array(days.length).fill(false);
    used[row].fill(true, from, to + 1);
    return { e, from, to, row };
  });
}

/** 월별 한 칸에 나눠 보이는 줄 수의 최대(globals.css 의 칸 높이 단계와 같다, tests/calendar-view.test.ts 가 견준다) */
export const CAL_LANES = 16;
/** 주별 종일 줄에 보이는 줄 수 */
export const WEEK_LANES = 4;
/**
 * 칸은 늘리지 않고 들어가는 만큼 보인다(12-30 사용자 요청). need = 그 막대가 보이려면 필요한 줄 수:
 * 덮은 날 가운데 더 아래 줄이 있는 날이 있으면, 맨 아래 한 줄은 「… 외 N건」 자리라 한 줄이 더 필요하다.
 */
export function withNeed<P extends { from: number; to: number; row: number }>(placed: readonly P[]): (P & { need: number })[] {
  return placed.map((p) => ({ ...p, need: p.row + (placed.some((o) => o.row > p.row && o.from <= p.to && p.from <= o.to) ? 2 : 1) }));
}
/** 한 칸에 n 줄이 보일 때 i 번째 날에 가려지는 건수 */
export const hiddenOn = (placed: readonly { from: number; to: number; need: number }[], i: number, n: number) => placed.filter((p) => p.from <= i && i <= p.to && p.need > n).length;

/** 시간표에 놓는 것: 하루짜리이고 시간이 있는 것. 나머지는 위의 종일 줄에 둔다 */
export const onClock = (e: { start: string; end: string; time: string }) => e.start === e.end && !!e.time;
const DAY = 24 * 60, HOUR = 60;
const minutes = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
/** 하루의 시간표: 시작·끝(분)과, 겹치는 것끼리 나란히 놓을 칸(col / cols). 종료 시간이 없거나 한 시간이 안 되면 이름이 읽히게 한 시간 크기로 그린다 */
export function placeDay<T extends { time: string }>(list: readonly T[]): { e: T; from: number; to: number; col: number; cols: number }[] {
  const all = list.map((e) => {
    const [a, b] = e.time.split("-"), from = Math.min(minutes(a), DAY - HOUR);
    return { e, from, to: Math.min(DAY, Math.max(from + HOUR, b ? minutes(b) : 0)), col: 0, cols: 1 };
  }).sort((x, y) => x.from - y.from || y.to - x.to);
  let group: typeof all = [], ends: number[] = [];
  const close = () => { for (const x of group) x.cols = ends.length; group = []; ends = []; };
  for (const x of all) {
    if (ends.length && ends.every((t) => t <= x.from)) close();
    const free = ends.findIndex((t) => t <= x.from);
    x.col = free < 0 ? ends.length : free;
    ends[x.col] = x.to;
    group.push(x);
  }
  close();
  return all;
}
/** 시간표의 첫 시와 끝 시: 8~21시, 그 밖의 일정이 있으면 거기까지 넓힌다 */
export const clockHours = (list: readonly { from: number; to: number }[]): [number, number] =>
  [Math.min(8, ...list.map((x) => Math.floor(x.from / 60))), Math.max(21, ...list.map((x) => Math.ceil(x.to / 60)))];

/** 여러 날 일정의 시간을 그날에 맞게: 첫날은 시작, 마지막 날은 종료, 사이의 날은 "". 종료 시간은 마지막 날의 시각이라 날마다 「22:00-06:00」으로 적으면 매일 그 시간인 것처럼 읽힌다. 하루짜리는 그대로 */
export function timeOnDay({ start, end, time }: { start: string; end: string; time: string }, d: string): string {
  if (!time || start === end) return time;
  const [from, to] = time.split("-");
  return d === start ? `${from} 시작` : d === end && to ? `${to} 종료` : "";
}

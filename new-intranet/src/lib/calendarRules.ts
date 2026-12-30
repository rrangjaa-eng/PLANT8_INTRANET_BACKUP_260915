/**
 * 캘린더 규칙 한 곳(12-30 사용자 결정). 화면(단추)과 서버(저장)가 같이 쓴다.
 *   - 종류: 일정은 누구나, 공지는 관리팀·대표, 휴일(임시공휴일·회사 휴일)은 관리팀만 추가한다.
 *   - 보이기: 공지·휴일은 모든 팀에 그대로. 행사와 일정은 관리팀·대표와 그 팀에는 그대로, 다른 팀에는 이름과 팀만 흐리게.
 *     참여 직원으로 고른 사람에게는 다른 팀 것도 시간·참여 직원·메모까지 그대로 보인다. 프로젝트를 여는 권한과 수정·삭제는 그대로다.
 *   - 수정·삭제: 일정은 같은 팀 모두와 관리팀, 공지는 관리팀·대표, 휴일은 관리팀.
 */
import { isAdminTeam, isCeo, isMgmt, roleOf, sameId, sameName, type Member } from "./roles";
import { addDaysIso, YEAR_MAX, YEAR_MIN } from "./dates";
import { weekday } from "./holidays";

export const CAL_KINDS = ["일정", "공지", "휴일"] as const;
export type CalKind = (typeof CAL_KINDS)[number];
export type CalOwner = { kind: CalKind; team: string; by_id: string };

/** 이 사람이 추가할 수 있는 종류 */
export const calKinds = (m: Member): CalKind[] => (isAdminTeam(m) ? [...CAL_KINDS] : isCeo(m) ? ["일정", "공지"] : ["일정"]);

/** 우리 팀 것인가. 팀이 없는 사람이 추가한 일정은 그 사람 것이다 */
const mineOf = (m: Member, e: { team: string; by_id: string }) => (e.team ? sameName(e.team, roleOf(m).team) : sameId(e.by_id, m.neo_id));

/** 흐리지 않게, 메모·관련 행사까지 보이는가. joined: 참여 직원인가 */
export const seesEvent = (m: Member, e: CalOwner, joined = false) => e.kind !== "일정" || isMgmt(m) || mineOf(m, e) || joined;
/** 수정·삭제할 수 있는가 */
export const editsEvent = (m: Member, e: CalOwner) => (e.kind === "일정" ? isAdminTeam(m) || mineOf(m, e) : calKinds(m).includes(e.kind));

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
/** 한 주 안에서 겹치지 않게 줄을 정한다: 위에서부터 비어 있는 첫 줄 */
export function placeWeek<T extends { start: string; end: string }>(days: readonly string[], list: readonly T[]): { e: T; from: number; to: number; row: number }[] {
  const used: boolean[][] = [];
  return list.filter((e) => e.start <= days[6] && e.end >= days[0]).map((e) => {
    const from = Math.max(0, days.indexOf(e.start));
    const to = e.end > days[6] ? 6 : days.indexOf(e.end);
    let row = 0;
    while (used[row]?.slice(from, to + 1).some(Boolean)) row++;
    used[row] ??= Array(7).fill(false);
    used[row].fill(true, from, to + 1);
    return { e, from, to, row };
  });
}

/** 여러 날 일정의 시간을 그날에 맞게: 첫날은 시작, 마지막 날은 종료, 사이의 날은 "". 종료 시간은 마지막 날의 시각이라 날마다 「22:00-06:00」으로 적으면 매일 그 시간인 것처럼 읽힌다. 하루짜리는 그대로 */
export function timeOnDay({ start, end, time }: { start: string; end: string; time: string }, d: string): string {
  if (!time || start === end) return time;
  const [from, to] = time.split("-");
  return d === start ? `${from} 시작` : d === end && to ? `${to} 종료` : "";
}

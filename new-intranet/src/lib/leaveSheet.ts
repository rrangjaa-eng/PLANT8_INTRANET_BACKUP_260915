/**
 * 신청 상세 화면과 신청서(LeavePrint)에 적는 글자를 만드는 규칙. DB 를 읽지 않는다. 자료는 repo/leaveSheet.ts 가 읽는다.
 */
import { addDaysIso, showDate, yearOfDate } from "./dates";
import { holidaysOf, weekday } from "./holidays";
import { LEAVE_KINDS, type LeaveKind, type LeaveStep } from "./leaveRules";
import { dotDate } from "./leaveText";
import type { SignCell } from "@/components/Sign";

/** 신청번호 「27-0003」: 신청한 해와 저장 번호. 저장 번호는 해가 바뀌어도 이어진다 */
export const leaveNo = (r: { id: number; created_at: string }) => `${r.created_at.slice(2, 4)}-${String(r.id).padStart(4, "0")}`;
export const sheetTitle = (kind: LeaveKind) => (LEAVE_KINDS[kind].group === "휴가" ? "휴가 신청서" : "연차 신청서");

const DAYS = "일월화수목금토";
const withDay = (iso: string) => `${dotDate(iso)} (${DAYS[weekday(iso)]})`;
/** 「2027.02.26 (금) ~ 2027.03.02 (화)」. 신청서는 해가 같아도 연도를 모두 적는다 */
export const periodDays = (a: string, b: string) => (a === b ? withDay(a) : `${withDay(a)} ~ ${withDay(b)}`);

/**
 * 기간에서 세지 않은 날 「주말 2일, 삼일절」. days: 저장된 신청 날짜(신청한 때 센 것), off: 관리팀이 추가한 휴일의 이름.
 * 저장된 날짜에 있으면 그 뒤에 휴일이 추가됐어도 센 날이다. 병가(무급)와 나뉘어 다른 신청에 들어간 근무일은 적지 않는다
 */
export function skippedText(start: string, end: string, days: readonly string[], off: ReadonlyMap<string, string>): string {
  const had = new Set(days), names = new Map<string, number>();
  let weekend = 0;
  for (let d = start; d <= end; d = addDaysIso(d, 1)) {
    if (had.has(d)) continue;
    if (weekday(d) % 6 === 0) { weekend++; continue; }
    const name = holidaysOf(yearOfDate(d)!).get(d) ?? off.get(d);
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  }
  return [...(weekend ? [`주말 ${weekend}일`] : []), ...[...names].map(([n, c]) => (c > 1 ? `${n} ${c}일` : n))].join(", ");
}

type Signed = { name: string; asked_name?: string; kind: LeaveKind; status: string; created_at: string; lead_name: string | null; lead_at: string | null; ceo_name: string | null; ceo_at: string | null };
/**
 * 결재란: 담당·팀장·대표 가운데 이 신청에 필요한 칸만. 승인 전 단계는 빈칸이다.
 * 팀장이 없는 팀(과 팀장 본인)은 대표가 바로 승인하므로 팀장 칸이 없고, 반반차·재택은 팀장 승인으로 끝나 대표 칸이 없다.
 */
export function leaveSigns(r: Signed, turn: LeaveStep | null): SignCell[] {
  const cell = (title: string, name: string | null, at: string | null): SignCell => ({ title, name: at ? name ?? "" : "", state: at ? "승인" : "", at: at ? showDate(at) : "" });
  return [
    { title: "담당", name: r.asked_name ?? r.name, state: "신청", at: showDate(r.created_at) },
    ...(r.lead_at || turn === "팀장" ? [cell("팀장", r.lead_name, r.lead_at)] : []),
    ...(r.ceo_at || turn === "대표" || (turn && LEAVE_KINDS[r.kind].ceo) ? [cell("대표", r.ceo_name, r.ceo_at)] : []),
  ];
}

export type LeftRow = { granted: number; before: number; q: number; left: number };
/**
 * 「남은 연차」 표. 「신청 뒤 남은 연차」는 신청한 때 저장한 left_q 그대로다: 그 뒤의 승인·취소·부여로 바뀌지 않아 언제 뽑아도 같은 신청서다(휴일이 바뀌어 이 신청의 일수가 달라질 때만 같은 만큼 옮긴다: leaveRules.movedLeft).
 * 「부여」도 신청한 때 left_q 와 함께 센 given_q 그대로다(공제를 뺀 것, 때가 됐지만 부여 전인 것 포함). 나중에 다시 세면 그 뒤의 입력과 규칙으로 세어 left_q 와 기준이 달라진다.
 * 「신청 전 사용」은 부여 - 이번 신청 - 남은 연차다. 다른 신청은 그 뒤 취소될 수 있어 지금 자료로 다시 세면 left_q 와 어긋난다.
 * 내년 연차를 쓰는 신청은 내년 표를 따로 센다(next_use_q·next_given_q·next_q). 이때 「이번 신청」은 그해 연차에서 나간 칸만이다.
 * 신청한 날에 기한이 시작되지 않았거나 지난 연차에서 쓴 신청은 남은 연차를 줄이지 않아 뺄셈이 0보다 작아질 수 있다. 그때는 0으로 적는다.
 */
export const leftRow = (granted: number, q: number, left: number): LeftRow => ({ granted, before: Math.max(0, granted - q - left), q, left });

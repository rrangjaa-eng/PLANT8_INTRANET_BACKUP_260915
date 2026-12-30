/** 신청 상세 화면과 신청서가 읽는 것. 글자 규칙은 lib/leaveSheet.ts */
import { addDaysIso, yearOfDate } from "../dates";
import { pool, rows, type Db } from "../db";
import { LEAVE_KINDS } from "../leaveRules";
import { leftRow, skippedText, type LeftRow } from "../leaveSheet";
import { isMgmt, sameId, type Member } from "../roles";
import { leaveBook, lotsOf, withTurn, type LeaveListed, type LeaveRequest } from "./leave";

export type LeaveSheet = {
  r: LeaveListed;
  /** 입사일·사용 기한·남은 연차 표까지 보는가: 본인, 관리팀·대표. 팀장에게는 신청 뒤 남은 연차(leftAfter·nextAfter)만 보낸다 */
  full: boolean;
  hire: string | null;
  /** 이 신청이 쓰는 연차의 사용 기한(빠른 것부터). 연차 구분만 */
  until: string[];
  /** 기간에서 세지 않은 날 「주말 2일, 삼일절」 */
  skipped: string;
  /** 올해 남은 연차 표. 연차 구분만. 내년 연차만 쓰는 신청은 null */
  left: LeftRow | null;
  /** 내년 남은 연차 표. 내년 연차를 쓰는 신청만 */
  next: LeftRow | null;
  /** 신청 뒤 올해·내년 남은 연차(칸). 표가 없으면 null */
  leftAfter: number | null;
  nextAfter: number | null;
};

/** me: 보는 사람. 볼 수 있는 것만 담는다(주지 않으면 팀장이 보는 만큼) */
export async function leaveSheet(req: LeaveRequest, me?: Member, c: Db = pool()): Promise<LeaveSheet> {
  const days = await rows<{ day: string; q: number }>("SELECT DATE_FORMAT(day, '%Y-%m-%d') day, q FROM app_leave_day WHERE request_id = ? ORDER BY day", [req.id], c);
  const off = await rows<{ a: string; b: string; title: string }>(
    "SELECT DATE_FORMAT(start_date, '%Y-%m-%d') a, DATE_FORMAT(end_date, '%Y-%m-%d') b, title FROM app_calendar WHERE kind = '휴일' AND start_date <= ? AND end_date >= ? ORDER BY id", [req.end_date, req.start_date], c);
  const names = new Map<string, string>();
  for (const o of off) for (let d = o.a < req.start_date ? req.start_date : o.a; d <= o.b && d <= req.end_date; d = addDaysIso(d, 1)) names.set(d, o.title);
  const [r] = await withTurn([{ ...req, q: days.reduce((n, d) => n + d.q, 0) }], c);
  const book = await leaveBook(req.neo_id, c), day = req.created_at.slice(0, 10), counts = LEAVE_KINDS[req.kind].group === "연차";
  const lots = book.lots.filter((l) => l.created_at <= req.created_at);
  const nextUse = req.next_use_q ?? 0, asked = { ...book, lots, taken: [] }, y = yearOfDate(day)!;
  const now = r.q > nextUse, live = lotsOf(asked, day).filter((l) => l.from <= day && day <= l.to).map((l) => l.to);
  const left = counts && now && req.given_q != null && req.left_q !== null ? leftRow(req.given_q, r.q - nextUse, req.left_q) : null;
  const next = counts && nextUse && req.next_given_q != null && req.next_q != null ? leftRow(req.next_given_q, nextUse, req.next_q) : null;
  const full = !!me && (sameId(me.neo_id, req.neo_id) || isMgmt(me));
  const sheet: LeaveSheet = {
    r, full, hire: book.hire_date, until: counts ? [...new Set([...(now ? live : []), ...(nextUse ? [`${y + 1}-12-31`] : [])])].sort() : [],
    skipped: skippedText(req.start_date, req.end_date, days.map((d) => d.day), names),
    left, next, leftAfter: left?.left ?? null, nextAfter: next?.left ?? null,
  };
  return full ? sheet : { ...sheet, r: { ...r, memo: "", given_q: null, left_q: null, next_given_q: null, next_q: null, next_use_q: null }, hire: null, until: [], left: null, next: null };
}

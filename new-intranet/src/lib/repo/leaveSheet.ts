/** 신청 상세 화면과 신청서가 읽는 것. 글자 규칙은 lib/leaveSheet.ts */
import { addDaysIso } from "../dates";
import { pool, rows, type Db } from "../db";
import { LEAVE_KINDS } from "../leaveRules";
import { leftRow, skippedText, type LeftRow } from "../leaveSheet";
import { balance, leaveBook, withTurn, type LeaveListed, type LeaveRequest } from "./leave";

export type LeaveSheet = {
  r: LeaveListed;
  hire: string | null;
  /** 신청한 날 쓸 수 있던 연차의 사용 기한(빠른 것부터). 연차 구분만 */
  until: string[];
  /** 기간에서 세지 않은 날 「주말 2일, 삼일절」 */
  skipped: string;
  /** 남은 연차 표. 연차 구분만 */
  left: LeftRow | null;
};

export async function leaveSheet(req: LeaveRequest, c: Db = pool()): Promise<LeaveSheet> {
  const days = await rows<{ day: string; q: number }>("SELECT DATE_FORMAT(day, '%Y-%m-%d') day, q FROM app_leave_day WHERE request_id = ? ORDER BY day", [req.id], c);
  const off = await rows<{ a: string; b: string; title: string }>(
    "SELECT DATE_FORMAT(start_date, '%Y-%m-%d') a, DATE_FORMAT(end_date, '%Y-%m-%d') b, title FROM app_calendar WHERE kind = '휴일' AND start_date <= ? AND end_date >= ? ORDER BY id", [req.end_date, req.start_date], c);
  const names = new Map<string, string>();
  for (const o of off) for (let d = o.a < req.start_date ? req.start_date : o.a; d <= o.b && d <= req.end_date; d = addDaysIso(d, 1)) names.set(d, o.title);
  const [r] = await withTurn([{ ...req, q: days.reduce((n, d) => n + d.q, 0) }], c);
  const book = await leaveBook(req.neo_id, c), day = req.created_at.slice(0, 10), counts = LEAVE_KINDS[req.kind].group === "연차";
  const lots = book.lots.filter((l) => l.created_at <= req.created_at);
  const live = lots.filter((l) => l.kind !== "공제" && l.from_date <= day && day <= l.to_date);
  return {
    r, hire: book.hire_date, until: counts ? [...new Set(live.map((l) => l.to_date))].sort() : [],
    skipped: skippedText(req.start_date, req.end_date, days.map((d) => d.day), names),
    left: counts && req.left_q !== null ? leftRow(balance({ ...book, lots, taken: [] }, day).granted, r.q, req.left_q) : null,
  };
}

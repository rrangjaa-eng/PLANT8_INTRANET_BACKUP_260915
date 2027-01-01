"use server";
/**
 * 캘린더에 직접 추가하는 일정·공지·휴일 저장(12-30 사용자 요청). 누가 무엇을 할 수 있는지는 lib/calendarRules.ts, 저장은 lib/repo/calendar.ts.
 * 저장마다 같은 트랜잭션에서 변경 기록(kind "calendar")을 남긴다.
 */
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { FormError, idOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, reply, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { audit } from "@/lib/audit";
import { eventEndIso, isoOf, parseYmd, splitProjectDate } from "@/lib/dates";
import { overnightEnd, readTimes } from "@/lib/eventTime";
import { memberNames, readMembers } from "@/lib/repo/eventExtra";
import { CAL_KINDS, calBack, calQuery, calSeen, type CalKind } from "@/lib/calendarRules";
import { CAL_GONE, CAL_PATH, calLog, deleteEvent, insertEvent, previewOff, updateEvent, updateProjectMembers, type CalInput, type OffSeen } from "@/lib/repo/calendar";
import { leaveLog, leaveTitle } from "@/lib/repo/leave";
import type { Member } from "@/lib/roles";

function inputOf(fd: FormData): CalInput {
  const kind = (str(fd, "kind", 10) || "일정") as CalKind;
  if (!CAL_KINDS.includes(kind)) throw new FormError("종류를 다시 선택해 주세요.");
  const title = text(fd, "title", 100, "제목");
  if (!title) throw new FormError("제목을 입력해 주세요.");
  const a = parseYmd(str(fd, "start_date", 20));
  if (!a) throw new FormError("시작일을 입력해 주세요.");
  const start_date = isoOf(a), b = parseYmd(str(fd, "end_date", 20)), night = kind === "휴일" ? "" : overnightEnd(start_date, str(fd, "start_time", 8), str(fd, "end_time", 8));
  const end_date = b ? isoOf(b) : night || start_date;
  if (end_date < start_date) throw new FormError("종료일이 시작일보다 빠릅니다.");
  // 휴일은 하루 단위라 시간·관련 행사 칸이 화면에 없다
  if (kind === "휴일") return { kind, title, start_date, end_date, start_time: "", end_time: "", pro_num: null, memo: text(fd, "memo", 500, "메모"), members: [] };
  // 공지는 모든 팀에 보여 참여 직원 칸이 화면에 없다
  return { kind, title, start_date, end_date, ...readTimes(fd, start_date === end_date), pro_num: idOf(fd.get("pro_num")) || null, memo: text(fd, "memo", 500, "메모"), members: kind === "일정" ? readMembers(fd) : [] };
}
/** 저장한 일정이 보이는 곳으로: 보던 보기(월별·주별·일별)는 그대로 */
function showPath(fd: FormData, { start_date, end_date }: { start_date: string; end_date: string }) {
  const view = str(fd, "view", 10);
  return CAL_PATH + calQuery(view, calBack(view, str(fd, "seen_day", 10), start_date, end_date));
}
/** 저장한 것이 없을 때(두 번 보냄, 이미 삭제됨)는 보던 그대로 */
const seenPath = (fd: FormData) => CAL_PATH + calSeen(str(fd, "view", 10), str(fd, "seen_day", 10));

/** 휴일이 바뀌어 다시 센 신청마다 연차의 변경 기록을 남긴다(27번) */
const offSeen = (fd: FormData, me: Member): OffSeen => ({
  seen: str(fd, "_effect", 40),
  log: (c, x) => audit(me, { kind: "leave", action: "수정", num: x.after.id, title: leaveTitle(x.after), before: leaveLog(x.before), after: leaveLog(x.after) }, c),
});
/** 휴일을 저장하거나(폼의 값) 삭제하기(번호만) 전에, 사용 일수가 바뀌는 신청을 알려 준다. 저장하지 않는다 */
export async function askOff(fd: FormData) {
  return reply([...fd.values()], async () => {
    const me = await requireUser();
    return { ok: true, msg: "", ...(await previewOff(num(fd, "id"), me, fd.has("start_date") ? inputOf(fd) : null)) };
  });
}

export async function saveEvent(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    if (!id && !(await firstTime(fd))) redirect(withMsg(seenPath(fd), "이미 등록했습니다."));
    const v = inputOf(fd);
    const back = showPath(fd, v);
    let said = "저장했습니다.";
    if (id) await updateEvent(id, str(fd, "_ver", 40), me, v, async (c, before) =>
      audit(me, { kind: "calendar", action: "수정", num: id, pro: v.pro_num, title: v.title, before: await calLog(before, c), after: await calLog(v, c) }, c), offSeen(fd, me));
    else await insertEvent(me, v, async (c, newId) => {
      await audit(me, { kind: "calendar", action: "추가", num: newId, pro: v.pro_num, title: v.title, after: await calLog(v, c) }, c);
      said = keepResult("등록했습니다.", back);
    }, offSeen(fd, me));
    redirect(withMsg(back, said));
  }, CAL_PATH);
}

/** 행사에 참여하는 직원(12-31 사용자 요청: 프로젝트 화면이 아니라 캘린더에서만 넣고 뺀다) */
export async function saveProjectMembers(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const pro = num(fd, "pro_num"), ids = readMembers(fd);
    let back = seenPath(fd);
    await updateProjectMembers(pro, str(fd, "_ver", 40), me, ids, async (c, p) => {
      const d = parseYmd(splitProjectDate(p.project_date).start), start = d && isoOf(d);
      if (start) back = showPath(fd, { start_date: start, end_date: eventEndIso(p.project_date) ?? start });
      await audit(me, { kind: "project", action: "수정", num: pro, pro, title: p.project_name ?? "", before: { members: await memberNames(p.members, c) }, after: { members: await memberNames(ids, c) } }, c);
    });
    redirect(withMsg(back, "저장했습니다."));
  }, CAL_PATH);
}

export async function removeEvent(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    const was = await deleteEvent(id, str(fd, "_ver", 40), me, async (c, before) =>
      audit(me, { kind: "calendar", action: "삭제", num: id, pro: before.pro_num, title: before.title, before: { ...(await calLog(before, c)), team: before.team, by_name: before.by_name } }, c), offSeen(fd, me));
    redirect(withMsg(was ? showPath(fd, was) : seenPath(fd), was ? "삭제했습니다." : CAL_GONE));
  }, CAL_PATH);
}

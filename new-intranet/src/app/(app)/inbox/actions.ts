"use server";
/**
 * 캘린더에 직접 추가하는 일정·공지·휴일 저장(12-30 사용자 요청). 누가 무엇을 할 수 있는지는 lib/calendarRules.ts, 저장은 lib/repo/calendar.ts.
 * 저장마다 같은 트랜잭션에서 변경 기록(kind "calendar")을 남긴다.
 */
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { FormError, idOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { audit } from "@/lib/audit";
import { isoOf, parseYmd } from "@/lib/dates";
import { CAL_KINDS, type CalKind } from "@/lib/calendarRules";
import { CAL_GONE, CAL_PATH, deleteEvent, insertEvent, updateEvent, type CalEvent, type CalInput } from "@/lib/repo/calendar";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
function timeOf(fd: FormData, k: string, label: string): string {
  const v = str(fd, k, 8).slice(0, 5);
  if (v && !TIME.test(v)) throw new FormError(`${label}을 다시 입력해 주세요.`);
  return v;
}
function inputOf(fd: FormData): CalInput {
  const kind = (str(fd, "kind", 10) || "일정") as CalKind;
  if (!CAL_KINDS.includes(kind)) throw new FormError("종류를 다시 선택해 주세요.");
  const title = text(fd, "title", 100, "제목");
  if (!title) throw new FormError("제목을 입력해 주세요.");
  const a = parseYmd(str(fd, "start_date", 20)), b = parseYmd(str(fd, "end_date", 20)) ?? a;
  if (!a || !b) throw new FormError("시작일을 입력해 주세요.");
  const start_date = isoOf(a), end_date = isoOf(b);
  if (end_date < start_date) throw new FormError("종료일이 시작일보다 빠릅니다.");
  // 휴일은 하루 단위라 시간·관련 행사 칸이 화면에 없다
  if (kind === "휴일") return { kind, title, start_date, end_date, start_time: "", end_time: "", pro_num: null, memo: text(fd, "memo", 500, "메모") };
  const start_time = timeOf(fd, "start_time", "시작 시간"), end_time = timeOf(fd, "end_time", "종료 시간");
  if (end_time && !start_time) throw new FormError("시작 시간을 입력해 주세요.");
  if (end_time && start_date === end_date && end_time < start_time) throw new FormError("종료 시간이 시작 시간보다 빠릅니다.");
  return { kind, title, start_date, end_date, start_time, end_time, pro_num: idOf(fd.get("pro_num")) || null, memo: text(fd, "memo", 500, "메모") };
}
const wasOf = ({ kind, title, start_date, end_date, start_time, end_time, pro_num, memo }: CalEvent): CalInput => ({ kind, title, start_date, end_date, start_time, end_time, pro_num, memo });
/** 저장한 일정이 보이는 달로 */
const monthPath = (day: string) => `${CAL_PATH}&ym=${day.slice(0, 7)}`;

export async function saveEvent(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    if (!id && !(await firstTime(fd, { kept: true }))) redirect(withMsg(CAL_PATH, "이미 등록했습니다."));
    const v = inputOf(fd);
    const back = monthPath(v.start_date);
    let said = "저장했습니다.";
    if (id) await updateEvent(id, str(fd, "_ver", 40), me, v, (c, before) =>
      audit(me, { kind: "calendar", action: "수정", num: id, pro: v.pro_num, title: v.title, before: wasOf(before), after: v }, c));
    else await insertEvent(me, v, async (c, newId) => {
      await audit(me, { kind: "calendar", action: "추가", num: newId, pro: v.pro_num, title: v.title, after: v }, c);
      said = keepResult("등록했습니다.", back);
    });
    redirect(withMsg(back, said));
  }, CAL_PATH);
}

export async function removeEvent(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    const was = await deleteEvent(id, str(fd, "_ver", 40), me, (c, before) =>
      audit(me, { kind: "calendar", action: "삭제", num: id, pro: before.pro_num, title: before.title, before: { ...wasOf(before), team: before.team, by_name: before.by_name } }, c));
    redirect(withMsg(was ? monthPath(was.start_date) : CAL_PATH, was ? "삭제했습니다." : CAL_GONE));
  }, CAL_PATH);
}

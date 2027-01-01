"use server";
/**
 * 연차 신청·결재·취소와 관리팀 입력(12-30 사용자 요청). 규칙은 lib/leaveRules.ts, 저장과 권한 검사는 lib/repo/leave.ts.
 * 저장마다 같은 트랜잭션에서 변경 기록(kind "leave")을 남긴다.
 */
import { redirect } from "next/navigation";
import { requireAdminTeam, requireUser } from "@/lib/session";
import { all, backOf, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, reply, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { audit } from "@/lib/audit";
import type { Db } from "@/lib/db";
import { isoOf, kstTodayIso, parseYmd, yearOfDate } from "@/lib/dates";
import { sameId, type Member } from "@/lib/roles";
import { periodText } from "@/lib/leaveText";
import { daysText, firstYear, isLeaveKind, leaveInput, quartersOf, type Grant, type LeaveInput } from "@/lib/leaveRules";
import { getMemberByNo } from "@/lib/repo/members";
import {
  adjustLeave, approveLeave, cancelLeave, getLeave, grantLeave, grantMany, hireEffect, leaveBook, leaveLog, leaveTitle, myTurn, rejectLeave, requestLeave, saveLeaveMemo, startLeave, startMany,
  type LeaveBook, type LeaveRequest, type StartPick,
} from "@/lib/repo/leave";

function dateOf(raw: string, label: string): string {
  const d = parseYmd(raw);
  if (!d) throw new FormError(`「${label}」 칸을 입력해 주세요.`);
  return isoOf(d);
}
function inputOf(fd: FormData): LeaveInput {
  const kind = str(fd, "kind", 20);
  if (!isLeaveKind(kind)) throw new FormError("구분을 선택해 주세요.");
  const start_date = dateOf(str(fd, "start_date", 20), "시작일"), end = str(fd, "end_date", 20);
  return { ...leaveInput(kind, start_date, end ? dateOf(end, "종료일") : "", str(fd, "start_time", 5)), reason: text(fd, "reason", 300, "사유") };
}
/** 결재·취소는 「수정」이 아니라 한 일의 이름으로 남긴다: 변경 기록에서 골라 볼 수 있게 */
const logEnd = (me: Member, action: "승인" | "반려" | "취소") => async (c: Db, x: { before: LeaveRequest; after: LeaveRequest }) =>
  audit(me, { kind: "leave", action, num: x.after.id, title: leaveTitle(x.after), before: leaveLog(x.before), after: leaveLog(x.after) }, c);

/** 신청. 병가(무급)는 남은 연차부터 채우므로 한 번에 두 건이 될 수 있다 */
export async function askLeave(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    if (!(await firstTime(fd))) redirect(withMsg("/leave", "이미 신청했습니다."));
    const v = inputOf(fd), back = `/leave?year=${yearOfDate(v.start_date)}`;
    await requestLeave(me, v, str(fd, "_plan", 8000), async (c, r) => {
      await audit(me, { kind: "leave", action: "추가", num: r.id, title: leaveTitle(r), after: leaveLog(r) }, c);
      keepResult("신청했습니다.", back);
    });
    redirect(withMsg(back, "신청했습니다."));
  }, "/leave");
}

/** 두 번 눌렀거나 답을 못 받고 다시 누른 때: 내가 이미 한 결재면 오류가 아니라 안내로 답한다 */
const isMe = (me: Member, id: string | null) => !!id && sameId(id, me.neo_id);
/** 지금 내 차례이면 이미 한 것이 아니다: 팀장으로 승인한 사람이 대표가 되면 대표 승인도 그 사람이 한다 */
const didApprove = async (me: Member, r: LeaveRequest | undefined) => !!r && !(await myTurn(me, r)) && (r.status === "대기" || r.status === "승인") && (isMe(me, r.lead_id) || isMe(me, r.ceo_id));
const didEnd = (me: Member, r: LeaveRequest | undefined, status: "반려" | "취소", reason: string) => !!r && r.status === status && isMe(me, r.end_id) && r.end_reason === reason.trim();

export async function approveLeaveAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id"), back = backOf(fd, "/inbox");
    if (await didApprove(me, await getLeave(id))) redirect(withMsg(back, "이미 승인했습니다."));
    const done = await approveLeave(me, id, str(fd, "_ver", 40), logEnd(me, "승인"));
    redirect(withMsg(back, done ? "승인했습니다." : "승인했습니다. 다음은 대표 승인입니다."));
  }, "/inbox");
}
export async function rejectLeaveAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id"), back = backOf(fd, "/inbox"), reason = text(fd, "reason", 300, "반려 사유");
    if (didEnd(me, await getLeave(id), "반려", reason)) redirect(withMsg(back, "이미 반려했습니다."));
    await rejectLeave(me, id, str(fd, "_ver", 40), reason, logEnd(me, "반려"));
    redirect(withMsg(back, "반려했습니다."));
  }, "/inbox");
}
export async function cancelLeaveAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id"), back = backOf(fd, "/leave"), reason = text(fd, "reason", 300, "취소 사유");
    if (didEnd(me, await getLeave(id), "취소", reason)) redirect(withMsg(back, "이미 취소했습니다."));
    await cancelLeave(me, id, str(fd, "_ver", 40), reason, logEnd(me, "취소"));
    redirect(withMsg(back, "신청을 취소했습니다."));
  }, "/leave");
}

/* ───── 관리팀 입력(메뉴가 닫혀 있어도 저장한다) ───── */

async function memberOf(fd: FormData) {
  const m = await getMemberByNo(num(fd, "neo_no"));
  if (!m) throw new FormError("직원이 없습니다. 이미 삭제되었을 수 있습니다.");
  return { m, page: `/leave/members/${m.neo_no}`, title: `${m.neo_name ?? ""} 연차` };
}
const LATE_START = "기준일은 오늘까지의 날짜로 입력해 주세요.";
const bookLog = (b: LeaveBook) => ({
  hire_date: b.hire_date, start_from: b.start_date,
  lefts: b.lots.filter((l) => l.kind === "시작").map((l) => `${l.to_date}까지 ${daysText(l.q)}`).join(", ") || null,
  grants: b.lots.filter((l) => l.kind === "부여").map((l) => `${l.reason} ${daysText(l.q)} (${l.from_date} ~ ${l.to_date})${l.memo && ` 메모: ${l.memo}`}`).join(", ") || null,
});

/** 입사일과 시작할 때 남은 연차. left_days·left_to 는 줄마다 한 쌍이고, 둘 다 빈 줄과 0일은 건너뛴다 */
export async function saveStart(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const { m, page, title } = await memberOf(fd);
    const hire_date = dateOf(str(fd, "hire_date", 20), "입사일"), from = str(fd, "start_date", 20), tos = all(fd, "left_to"), start_date = from ? dateOf(from, "기준일") : null;
    // 앞날을 기준일로 하면 그날까지 생기는 연차가 부여되지도, 입력되지도 않는다
    if (start_date && start_date > kstTodayIso()) throw new FormError(LATE_START);
    const lefts = all(fd, "left_days").flatMap((d, i) => (d || tos[i] ? [{ to: dateOf(tos[i] ?? "", "사용 기한"), q: quartersOf(d, "남은 연차") }] : [])).filter((l) => l.q > 0);
    if (new Set(lefts.map((l) => l.to)).size < lefts.length) throw new FormError("사용 기한이 같은 줄이 있습니다. 한 줄로 합쳐 입력해 주세요.");
    await startLeave(me, m.neo_id, { hire_date, start_date, lefts }, str(fd, "_ver", 40), (c, x) =>
      audit(me, { kind: "leave", action: "수정", num: m.neo_no, title, before: bookLog(x.before), after: bookLog(x.after) }, c), str(fd, "_effect", 40));
    redirect(withMsg(page, "저장했습니다."));
  }, "/leave/members");
}
/** 입사일을 저장하기 전에, 이미 부여한 연차가 어떻게 바뀌는지 알려 준다. 저장하지 않는다 */
export async function askHire(fd: FormData) {
  return reply([...fd.values()], async () => {
    await requireAdminTeam();
    const { m } = await memberOf(fd), { text: say, key } = await hireEffect(m.neo_id, await leaveBook(m.neo_id), dateOf(str(fd, "hire_date", 20), "입사일"));
    return { ok: true, msg: "", text: say, key };
  });
}
/** 때가 된 부여. key: 화면에서 확인한 부여마다 하나 */
export async function giveLeave(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const { m, page } = await memberOf(fd), n = await grantLeave(me, m.neo_id, all(fd, "key"), grantLog(me, m), str(fd, "_ver", 40));
    redirect(withMsg(backOf(fd, page), n ? "부여했습니다." : "이미 부여했습니다."));
  }, "/leave/members");
}
const grantLog = (me: Member, m: Member) => (c: Db, list: (Grant & { key: string })[]) =>
  audit(me, { kind: "leave", action: "추가", num: m.neo_no, title: `${m.neo_name ?? ""} 연차`, after: { name: m.neo_name, grants: list.map((g) => `${g.name} ${daysText(g.q)} (${g.from} ~ ${g.to})`).join(", ") } }, c);
/** 줄마다 화면에서 본 것(_seen 「번호|지문|…」). 고른 칸의 값에 섞지 않는 까닭은 promo/actions.picksOf 와 같다 */
const seenOf = (fd: FormData) => new Map(all(fd, "_seen").map((s) => { const [no, ver = "", keys = ""] = s.split("|"); return [no, { ver, keys: keys.split(",").filter(Boolean) }]; }));
async function membersByNo(nos: readonly string[]): Promise<Member[]> {
  const list: Member[] = [];
  for (const no of nos) { const m = await getMemberByNo(Number(no) || 0); if (!m) throw new FormError("직원이 없습니다. 이미 삭제되었을 수 있습니다."); list.push(m); }
  return list;
}
/** 여러 직원에게 한 번에 부여한다. pick: 고른 직원 번호, _seen: 직원마다 확인한 장부의 지문과 부여 */
export async function giveMany(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam(), seen = seenOf(fd), list = await membersByNo(all(fd, "pick"));
    if (!list.length) throw new FormError("부여할 직원을 선택해 주세요.");
    const n = await grantMany(me, list.map((m) => { const s = seen.get(String(m.neo_no)); return { neo_id: m.neo_id, keys: s?.keys ?? [], seen: s?.ver ?? "" }; }),
      (c, id, grants) => grantLog(me, list.find((m) => sameId(m.neo_id, id))!)(c, grants));
    redirect(withMsg(backOf(fd, "/leave/members"), n ? `${n}명에게 부여했습니다.` : "이미 부여했습니다."));
  }, "/leave/members");
}
/** 시작 입력 표(1-1 점검 31번): 직원마다 입사일(hire_번호)과 남은 연차(올해분 left_번호, 첫해 매월분 first_번호). 입력하지 않은 직원은 그대로 둔다 */
export async function saveStarts(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam(), today = kstTodayIso(), start_date = dateOf(str(fd, "start_date", 20), "기준일"), picks: (StartPick & { m: Member })[] = [];
    if (start_date > today) throw new FormError(LATE_START);
    for (const [no, { ver }] of seenOf(fd)) {
      const hire = str(fd, `hire_${no}`, 20), was = str(fd, `was_${no}`, 20), left = str(fd, `left_${no}`, 10), month = str(fd, `first_${no}`, 10);
      if (hire === was && !left && !month) continue;
      const [m] = await membersByNo([no]), name = m.neo_name ?? "", hire_date = dateOf(hire, `${name} 입사일`), first = firstYear(hire_date, today), lefts = [];
      if (left || month) {
        lefts.push({ to: `${yearOfDate(today)}-12-31`, q: quartersOf(left, `${name} 남은 연차`) });
        if (first) lefts.push({ to: first, q: quartersOf(month, `${name} 첫해 매월분`) });
      }
      picks.push({ m, name, neo_id: m.neo_id, seen: ver, v: { hire_date, start_date: lefts.length ? start_date : null, lefts: lefts.filter((l) => l.q > 0) } });
    }
    if (!picks.length) throw new FormError("입력한 직원이 없습니다. 입사일이나 남은 연차를 입력해 주세요.");
    await startMany(me, picks, (c, id, x) => { const { m } = picks.find((p) => sameId(p.neo_id, id))!; return audit(me, { kind: "leave", action: "수정", num: m.neo_no, title: `${m.neo_name ?? ""} 연차`, before: bookLog(x.before), after: bookLog(x.after) }, c); });
    redirect(withMsg("/leave/members", `${picks.length}명의 연차를 저장했습니다.`));
  }, "/leave/members");
}
/** 추가(부여일·사용 기한)·공제(공제일 하루). 사유는 필수 */
export async function addAdjust(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const { m, page, title } = await memberOf(fd);
    if (!(await firstTime(fd))) redirect(withMsg(page, "이미 저장했습니다."));
    const kind = str(fd, "kind", 10);
    if (kind !== "추가" && kind !== "공제") throw new FormError("추가와 공제 중에서 선택해 주세요.");
    const from = dateOf(str(fd, "from_date", 20), kind === "추가" ? "부여일" : "공제일");
    const v = { kind, from, to: kind === "추가" ? dateOf(str(fd, "to_date", 20), "사용 기한") : from, q: quartersOf(str(fd, "days", 10), "일수"), reason: text(fd, "reason", 200, "사유") } as const;
    await adjustLeave(me, m.neo_id, v, async (c) => {
      await audit(me, { kind: "leave", action: "추가", num: m.neo_no, title, after: { name: m.neo_name, kind, days: daysText(v.q), from_date: v.from, ...(kind === "추가" && { to_date: v.to }), reason: v.reason } }, c);
      keepResult("저장했습니다.", page);
    });
    redirect(withMsg(page, "저장했습니다."));
  }, "/leave/members");
}
/** 내역 메모. where: lot(부여·추가·공제) | request(신청) */
export async function saveMemo(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id"), where = str(fd, "where", 10) === "lot" ? "lot" : "request", memo = text(fd, "memo", 300, "메모");
    await saveLeaveMemo(me, where, id, str(fd, "_ver", 40), memo, (c, { name, label, from_date, to_date, ...before }) =>
      audit(me, { kind: "leave", action: "수정", num: id, title: `${name} ${label} ${periodText(from_date, to_date)} 메모`, before: { memo: before.memo }, after: { memo } }, c));
    redirect(withMsg(backOf(fd, "/leave/all"), "저장했습니다."));
  }, "/leave/all");
}

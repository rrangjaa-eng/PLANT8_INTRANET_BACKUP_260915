/**
 * 캘린더 읽기·쓰기. 규칙은 lib/calendarRules.ts, 표는 sql/108_calendar.sql.
 * 행사일은 프로젝트에서, 연차·재택·휴가는 신청에서 바로 읽는다(따로 적어 두지 않는다): 등록·수정·삭제한 것이 그대로 보인다.
 */
import type { PoolConnection } from "mysql2/promise";
import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { canSeeProject, isAdminTeam, isMgmt, roleOf, roleTeam, sameName, type Member } from "../roles";
import { canEditProject, lockedProject } from "../rules";
import { seeProjectWhere } from "../roleSql";
import { FormError, GoneForm } from "../form";
import { eventEndIso, isoOf, parseYmd, projectDateText, splitProjectDate } from "../dates";
import { eventEndSql, sqlDate } from "../sort";
import { checkSeen, lockFresh } from "../fresh";
import { STALE_DELETE, verOf } from "../ver";
import { showTimes } from "../eventTime";
import { holdActing } from "../actorRole";
import { CAL_MEMBER, holdPicked, NO_TIMES, joined, joinedBy, memberNames, membersOf, projectTimes, PROJECT_MEMBER, saveMembers } from "./eventExtra";
import { composeName, listCode } from "../projectCode";
import { calKinds, editsEvent, seesEvent, type CalKind } from "../calendarRules";
import { PLAN_DAY_NAME } from "../leavePromo";
import { kindLabel, LEAVE_KINDS } from "../leaveRules";
import { spanText } from "../leaveText";
import { getSettings, menuLock } from "../settings";
import { leavesIn, seesLeave, type LeaveRequest } from "./leave";
import { planDaysIn } from "./leavePromo";
import { effectText, holidayEffect, RECOUNT_STALE, saveRecount, type HolidayEffect, type Range } from "./leaveRecount";

/** 달력에 그리는 한 건. 다른 팀 것(dim)은 날짜 칸에 이름과 팀뿐이다: 시간·메모·관련 행사·참여 직원은 서버에서 보내지 않는다 */
export type CalItem = {
  key: string; /** 재택은 근무하는 날이라 쉬는 날(연차·휴가)과 나눈다 */ kind: "행사" | "연차" | "재택" | CalKind; title: string; start: string; end: string; time: string;
  /** 보여 줄 팀 이름. 우리 팀 것이면 "". 팀 색을 쓰는 관리팀·대표에게는 행사와 추가 일정에 늘 적어 색과 이름이 함께 보인다 */
  team: string; dim: boolean;
  /** 색을 고를 팀: 행사와 추가 일정에만, 모든 팀을 보는 관리팀·대표에게만 */
  hue?: string;
  /** 캘린더에서 여는 번호: 프로젝트 번호(행사), 신청 번호(연차) 또는 일정 번호. 열 수 없는 것이면 null */
  open: number | null;
  /** 승인 전인 연차·재택·휴가 */
  wait?: boolean;
  /** 사용계획서에서 정한 날(본인에게만): 열 문서 번호 */
  paper?: number;
};
export type CalEvent = {
  id: number; kind: CalKind; title: string; start_date: string; end_date: string; start_time: string; end_time: string;
  team: string; pro_num: number | null; memo: string; by_id: string; by_name: string; updated_at: string;
  /** 참여 직원 아이디(app_calendar_member) */
  members: string[];
};
/** 표에서 바로 읽은 한 줄. 참여 직원은 따로 읽어 붙인다 */
export type CalRow = Omit<CalEvent, "members">;
export type CalInput = Omit<CalEvent, "id" | "team" | "by_id" | "by_name" | "updated_at">;

const COLS = `id, kind, title, DATE_FORMAT(start_date, '%Y-%m-%d') start_date, DATE_FORMAT(end_date, '%Y-%m-%d') end_date,
  COALESCE(TIME_FORMAT(start_time, '%H:%i'), '') start_time, COALESCE(TIME_FORMAT(end_time, '%H:%i'), '') end_time,
  team, pro_num, memo, by_id, by_name, DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i') updated_at`;
/** 고치기 화면의 지문 칸(fresh.lockFresh) */
export const CAL_VER = ["kind", "title", "start_date", "end_date", "start_time", "end_time", "pro_num", "memo", "members"] as const;
export const calVer = (e: CalEvent) => verOf(e, [...CAL_VER]);
export const CAL_GONE = "이미 삭제된 일정입니다.";
/** 있지만 볼 수 없는 일정. 다른 팀 일정은 달력에 이름과 팀이 보이므로 있다는 것은 숨기지 않는다 */
const CAL_HIDDEN = "이 일정을 볼 권한이 없습니다.";
/** 행사 창을 열 수 없을 때: 삭제됐거나, 참여 직원에서 빠져 더는 볼 수 없다. 어느 쪽인지는 알리지 않는다 */
export const PRO_GONE = "삭제되었거나 볼 수 없는 행사입니다.";
export const CAL_PATH = "/inbox?tab=cal";
export const NOT_MINE = "이 일정을 수정·삭제할 권한이 없습니다.";
const gone = (id: number) => new GoneForm(CAL_GONE, `${CAL_PATH}&open=${id}`, CAL_PATH);

/** 연차·재택·휴가를 캘린더에서 보는 사람: 본인, 같은 팀, 관리팀·대표. 다른 팀에는 흐리게도 보내지 않는다. 신청 내용은 seesLeave 인 사람만 연다 */
const onCalendar = (me: Member, r: LeaveRequest) => seesLeave(me, r) || (!!roleOf(me).team && sameName(roleOf(me).team, r.team));
/** 이름과 구분뿐이다: 사유는 보내지 않고, 병가·경조휴가·기타휴가는 모두 「휴가」로만 적는다 */
const leaveItem = (me: Member, r: LeaveRequest, team: string): CalItem => ({
  key: `leave-${r.id}`, kind: LEAVE_KINDS[r.kind].group === "재택" ? "재택" : "연차", title: `${r.name} ${LEAVE_KINDS[r.kind].group === "휴가" ? "휴가" : kindLabel(r.kind)}`, start: r.start_date, end: r.end_date,
  time: r.start_time ? spanText(r.start_time).replace("~", "-") : "", team, dim: false, open: seesLeave(me, r) ? r.id : null, wait: r.status === "대기",
});

const NO_TEAM = "팀 없음";
type LinkedRow = { pro_num: number; project_name: string | null; project_date: string | null; subteam: string | null; common_project: string | null };
/** 일정에 연결한 행사들. 번호는 일정에 적어 두지 않고 여기서 그때그때 읽는다: 관련 행사를 바꾸거나 풀어도 어긋나지 않는다 */
const linkedOf = async (nums: number[], c: Db) => new Map(nums.length ? (await rows<LinkedRow>(
  "SELECT pro_num, project_name, project_date, subteam, common_project FROM fone_project WHERE pro_num IN (?)", [[...new Set(nums)]], c)).map((p) => [Number(p.pro_num), p] as const) : []);
/** 연결한 행사의 이름(번호 포함)을 말해도 되는가: 볼 수 있는 프로젝트이거나, 캘린더에 이름이 보이는 것(행사일이 있는 것) */
const nameSeen = (me: Member, p: Pick<LinkedRow, "project_date" | "subteam" | "common_project">) => canSeeProject(me, p) || !!parseYmd(splitProjectDate(p.project_date).start);
/** 추가한 일정의 제목 앞에 관련 행사의 번호(12-31 사용자 요청). 제목에 같은 번호를 직접 적어 두었으면 그대로 */
const numbered = (code: string, title: string) => (listCode(title).code === code ? title : composeName(code, title));
/** 이 기간(from~to, 끝 포함)에 걸친 행사, 추가한 일정·공지·휴일, 연차·재택·휴가 */
export async function listCalendar(me: Member, from: string, to: string, c: Db = pool()): Promise<CalItem[]> {
  const mine = roleOf(me).team;
  const real = (team: string) => roleTeam(team) || NO_TEAM;
  const shown = (team: string) => (mine && sameName(roleTeam(team), mine) ? "" : real(team));
  const s = sqlDate("project_date"), e = eventEndSql("project_date");
  const pros = await rows<{ pro_num: number; project_name: string | null; project_date: string | null; subteam: string | null; common_project: string | null }>(
    `SELECT pro_num, project_name, project_date, subteam, common_project FROM fone_project
     WHERE ${s} <= ? AND (${s} >= ? OR ${e} >= ?) ORDER BY pro_num`,
    [to, from, from], c,
  );
  const added = await rows<CalRow>(`SELECT ${COLS} FROM app_calendar WHERE start_date <= ? AND end_date >= ? ORDER BY id`, [to, from], c);
  const times = await projectTimes(pros.map((p) => p.pro_num), c);
  const myPros = await joinedBy(PROJECT_MEMBER, me.neo_id, c), myEvents = await joinedBy(CAL_MEMBER, me.neo_id, c);
  const linked = await linkedOf(added.flatMap((x) => (x.kind === "일정" && x.pro_num ? [Number(x.pro_num)] : [])), c);
  const items: CalItem[] = [];
  for (const p of pros) {
    const d = parseYmd(splitProjectDate(p.project_date).start);
    if (!d) continue;
    const start = isoOf(d), last = eventEndIso(p.project_date) ?? start, see = canSeeProject(me, p), clear = see || myPros.has(Number(p.pro_num));
    const t = clear ? times.get(Number(p.pro_num)) : undefined;
    items.push({ key: `p${p.pro_num}`, kind: "행사", title: p.project_name || `#${p.pro_num}`, start, end: last < start ? start : last, time: t ? showTimes(t.start_time, t.end_time) : "", ...(isMgmt(me) ? { team: real(p.subteam ?? ""), hue: real(p.subteam ?? "") } : { team: shown(p.subteam ?? "") }), dim: !clear, open: clear ? p.pro_num : null });
  }
  for (const x of added) {
    const see = seesEvent(me, x, myEvents.has(Number(x.id))), p = see && x.kind === "일정" && x.pro_num ? linked.get(Number(x.pro_num)) : undefined;
    items.push({ key: `e${x.id}`, kind: x.kind, title: numbered(p && nameSeen(me, p) ? listCode(p.project_name).code : "", x.title), start: x.start_date, end: x.end_date, time: see ? showTimes(x.start_time, x.end_time) : "", ...(x.kind !== "일정" ? { team: "" } : isMgmt(me) ? { team: real(x.team), hue: real(x.team) } : { team: shown(x.team) }), dim: !see, open: see ? x.id : null });
  }
  if ((await getSettings(c)).leaveOn) {
    for (const r of await leavesIn(from, to, c)) if (onCalendar(me, r)) items.push(leaveItem(me, r, shown(r.team)));
    // 사용계획서의 날과 회사 지정일은 본인에게만. 그날 연차를 쓰면 신청한 연차가 대신 보인다
    for (const p of await planDaysIn(me, from, to, c)) if (p.state !== "사용" && p.state !== "휴일")
      items.push({ key: `plan-${p.paper_id}-${p.from}`, kind: "연차", title: `${PLAN_DAY_NAME[p.step]}${p.state === "미사용" ? " 미사용" : ""}`, start: p.from, end: p.to, time: "", team: "", dim: false, open: null, paper: p.paper_id });
  }
  // 줄을 정하는 차례: 공지, 먼저 시작하는 것, 긴 것, 흐리지 않은 것, 시간
  const rank = (i: CalItem) => (i.kind === "공지" ? 0 : 1);
  return items.sort((a, b) => rank(a) - rank(b) || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || Number(a.dim) - Number(b.dim) || a.time.localeCompare(b.time) || a.key.localeCompare(b.key));
}

const calMembers = async (id: number, c: Db) => (await membersOf(CAL_MEMBER, [id], c)).get(id)!;
/** 추가한 일정 한 건. 볼 수 없으면(다른 팀 일정) 없는 것과 같다 */
export async function getEvent(id: number, me: Member, c: Db = pool()): Promise<CalEvent | null> {
  const x = await one<CalRow>(`SELECT ${COLS} FROM app_calendar WHERE id = ?`, [id], c);
  if (!x) return null;
  const members = await calMembers(id, c);
  return seesEvent(me, x, joined(me, members)) ? { ...x, members } : null;
}
/** getEvent 가 없다고 한 일정을 왜 열 수 없는지 */
export const noEvent = async (id: number, c: Db = pool()) => ((await one("SELECT id FROM app_calendar WHERE id = ?", [id], c)) ? CAL_HIDDEN : CAL_GONE);
/**
 * 캘린더에서 누른 행사 한 건(12-31 사용자 요청): 날짜·시간·참여 직원. 또렷하게 보이는 사람(볼 수 있는 프로젝트이거나 참여 직원)만 읽고, 아니면 없는 것과 같다.
 * see: 프로젝트를 열 수 있는가(참여 직원이라고 열리지 않는다). edit: 참여 직원을 넣고 뺄 수 있는가 = 그 프로젝트를 수정할 수 있는가
 */
export type CalProject = { pro_num: number; title: string; start: string; end: string; start_time: string; end_time: string; team: string; members: string[]; see: boolean; edit: boolean };
type ProjectRow = LinkedRow & { confirm_admin: string | null; confirm_ceo: string | null };
const PROJECT_COLS = "pro_num, project_name, project_date, subteam, common_project, confirm_admin, confirm_ceo";
const projectMembers = async (num: number, c: Db) => (await membersOf(PROJECT_MEMBER, [num], c)).get(num)!;
export async function getCalProject(num: number, me: Member, c: Db = pool()): Promise<CalProject | null> {
  const p = await one<ProjectRow>(`SELECT ${PROJECT_COLS} FROM fone_project WHERE pro_num = ?`, [num], c);
  const d = parseYmd(splitProjectDate(p?.project_date ?? null).start);
  if (!p || !d) return null;
  const members = await projectMembers(num, c), see = canSeeProject(me, p);
  if (!see && !joined(me, members)) return null;
  const start = isoOf(d), last = eventEndIso(p.project_date) ?? start;
  return { pro_num: num, title: p.project_name || `#${num}`, start, end: last < start ? start : last, ...((await projectTimes([num], c)).get(num) ?? NO_TIMES), team: roleTeam(p.subteam ?? "") || NO_TEAM, members, see, edit: see && canEditProject(me, p) };
}
/** 참여 직원 창의 지문: 이 창이 고치는 것은 명단뿐이라, 그사이 프로젝트의 다른 칸이 바뀐 것은 막지 않는다 */
const MEMBER_VER = ["members"] as const;
export const memberVer = (p: Pick<CalProject, "members">) => verOf(p, [...MEMBER_VER]);
/** 행사의 참여 직원을 적는다. 프로젝트 줄을 잠가 프로젝트 수정·승인·삭제와 차례대로 한다 */
export async function updateProjectMembers(num: number, seen: string, me: Member, ids: string[], alsoDo: (c: PoolConnection, before: ProjectRow & { members: string[] }) => Promise<unknown>): Promise<void> {
  await tx(async (c) => {
    await holdPicked(ids, c);
    await holdActing(c);
    const before = await lockFresh<ProjectRow & { members: string[] }>(c, {
      table: "fone_project", key: "pro_num", id: num, seen, keys: MEMBER_VER, cols: PROJECT_COLS, gone: new GoneForm(PRO_GONE, `${CAL_PATH}&pro=${num}`, CAL_PATH),
      more: async () => ({ members: await projectMembers(num, c) }),
      open: (p) => {
        if (!canSeeProject(me, p)) throw new FormError("이 행사의 참여 직원을 수정할 권한이 없습니다.");
        if (!canEditProject(me, p)) throw new FormError(`${lockedProject(p)}입니다. 참여 직원은 관리팀·대표만 수정할 수 있습니다.`);
      },
    });
    await saveMembers(PROJECT_MEMBER, num, ids, c);
    await alsoDo(c, before);
  }, undefined, FRESH_TX);
}
/** 관련 행사로 고를 수 있는 프로젝트: 내가 볼 수 있는 것 전부, 최근 행사부터 */
export async function eventProjects(me: Member, c: Db = pool()): Promise<{ value: string; label: string }[]> {
  const w = seeProjectWhere("", me);
  const list = await rows<{ pro_num: number; project_name: string | null; project_date: string | null }>(
    `SELECT pro_num, project_name, project_date FROM fone_project WHERE ${w?.sql ?? "1=1"} ORDER BY ${sqlDate("project_date")} DESC, pro_num DESC LIMIT 3000`,
    w?.params ?? [], c,
  );
  return list.map((p) => ({ value: String(p.pro_num), label: labelOf(p) }));
}
const labelOf = (p: { pro_num: number; project_name: string | null; project_date: string | null }) =>
  `${p.project_name || `#${p.pro_num}`}${p.project_date?.trim() ? ` (${projectDateText(p.project_date)})` : ""}`;
/**
 * 이미 연결된 행사의 이름. see: 그 프로젝트를 열 수 있는가. 지워졌으면 null.
 * 볼 수 없는 프로젝트의 이름은 캘린더에 이름이 보이는 것(행사일이 있는 것)만 말한다. 공지에 연결한 행사는 모든 팀이 본다
 */
export async function linkedProject(num: number, me: Member, c: Db = pool()): Promise<{ label: string; see: boolean } | null> {
  const p = (await linkedOf([num], c)).get(num);
  if (!p) return null;
  return { label: nameSeen(me, p) ? labelOf(p) : `#${p.pro_num}`, see: canSeeProject(me, p) };
}
/** 변경 기록에 적을 내용: 저장한 칸과 관련 행사 이름(번호만으로는 무엇인지 알 수 없고, 프로젝트가 지워지면 찾을 수도 없다) */
export async function calLog({ kind, title, start_date, end_date, start_time, end_time, pro_num, memo, members = [] }: Omit<CalInput, "members"> & { members?: string[] }, c: Db) {
  const project = pro_num ? ((await one<{ project_name: string | null }>("SELECT project_name FROM fone_project WHERE pro_num = ?", [pro_num], c))?.project_name ?? "") : "";
  return { kind, title, start_date, end_date, start_time, end_time, pro_num, project, ...(members.length && { members: await memberNames(members, c) }), memo };
}

/** 새로 고른 관련 행사: 있는지, 볼 수 있는지 잠그고 본다. 프로젝트 삭제가 프로젝트부터 잠그므로 일정보다 먼저 잠근다 */
async function holdProject(num: number | null, me: Member, c: Db) {
  if (!num) return;
  const p = await one<{ subteam: string | null; common_project: string | null }>("SELECT subteam, common_project FROM fone_project WHERE pro_num = ? FOR SHARE", [num], c);
  if (!p) throw new FormError("선택한 관련 행사가 없습니다. 이미 삭제되었을 수 있습니다.");
  if (!canSeeProject(me, p)) throw new FormError("관련 행사로 선택할 수 없는 프로젝트입니다.");
}
const checkKind = (me: Member, kind: CalKind) => {
  if (!calKinds(me).includes(kind)) throw new FormError(`「${kind}」${kind === "휴일" ? "은 관리팀만" : "는 관리팀·대표만"} 등록할 수 있습니다.`);
};
/** 참여 직원은 옆 표에 있어 일정 줄을 잠근 뒤 따로 읽는다. 문장마다 새로 읽지 않으면, 기다리는 사이 끝난 저장을 모르고 예전 명단과 견준다 */
const FRESH_TX = { readCommitted: true, actorLater: true };
/** 휴일은 관리팀만 다룬다. 휴일이 바뀌면 그날이 든 신청의 일수도 같은 저장에서 다시 세므로 연차 잠금을 먼저 잡는다(잠근 뒤에야 종류를 알 수 있어 관리팀의 저장은 모두 잡는다) */
const offLock = (me: Member) => (isAdminTeam(me) ? menuLock("leave") : undefined);
const offRange = (e: Pick<CalInput, "kind" | "start_date" | "end_date"> | null | undefined): Range => (e?.kind === "휴일" ? { start_date: e.start_date, end_date: e.end_date } : null);
/** 휴일이 바뀔 때 함께 바뀌는 신청. seen: 확인 창에서 본 것의 지문(HolidayEffect.key), log: 신청마다 변경 기록 */
export type OffSeen = { seen: string; log: (c: PoolConnection, x: { before: LeaveRequest; after: LeaveRequest }) => Promise<unknown> };
async function effectIn(c: PoolConnection, was: Range, now: Range, id: number, off?: OffSeen): Promise<HolidayEffect> {
  const e = await holidayEffect(was, now, id, c);
  if (e.key !== "" && e.key !== off?.seen) throw new FormError(RECOUNT_STALE);
  return e;
}
/** 저장·삭제하기 전에 보일 것: 휴일이 바뀌어 일수가 바뀌는 신청. v 가 null 이면 삭제. 없으면 둘 다 빈 글이다 */
export async function previewOff(id: number, me: Member, v: CalInput | null, c: Db = pool()): Promise<{ key: string; text: string }> {
  if (!isAdminTeam(me)) return { key: "", text: "" };
  const was = id ? await one<CalRow>(`SELECT ${COLS} FROM app_calendar WHERE id = ?`, [id], c) : null, e = await holidayEffect(offRange(was), offRange(v), id, c);
  return { key: e.key, text: effectText(e, v ? "저장" : "삭제") };
}
const vals = (v: CalInput) => [v.kind, v.title, v.start_date, v.end_date, v.start_time || null, v.end_time || null, v.pro_num, v.memo];

export async function insertEvent(me: Member, v: CalInput, alsoDo: (c: PoolConnection, id: number) => Promise<unknown>, off?: OffSeen): Promise<number> {
  checkKind(me, v.kind);
  return tx(async (c) => {
    await holdPicked(v.members, c);
    await holdActing(c);
    await holdProject(v.pro_num, me, c);
    const now = nowKst(), hit = await effectIn(c, null, offRange(v), 0, off);
    const r = await exec(
      "INSERT INTO app_calendar (kind, title, start_date, end_date, start_time, end_time, pro_num, memo, team, by_id, by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [...vals(v), roleOf(me).team, me.neo_id, me.neo_name ?? "", now, now], c,
    );
    await saveMembers(CAL_MEMBER, r.insertId, v.members, c);
    await alsoDo(c, r.insertId);
    await saveRecount(hit, c, (x) => off!.log(c, x));
    return r.insertId;
  }, offLock(me), FRESH_TX);
}

/** 수정. seen: 화면을 열 때의 calVer. 종류를 바꾸는 저장은 지금 종류와 바꿀 종류 모두 다룰 수 있어야 한다 */
export async function updateEvent(id: number, seen: string, me: Member, v: CalInput, alsoDo: (c: PoolConnection, before: CalEvent) => Promise<unknown>, off?: OffSeen): Promise<void> {
  await tx(async (c) => {
    await holdPicked(v.members, c);
    await holdActing(c);
    // 새로 고른 행사만 잠그고 본다: 이미 연결된 행사는 볼 수 없게 됐어도 그대로 저장된다
    const was = await one<{ pro_num: number | null }>("SELECT pro_num FROM app_calendar WHERE id = ?", [id], c);
    if (v.pro_num !== (was?.pro_num ?? null)) await holdProject(v.pro_num, me, c);
    const before = await lockFresh<CalEvent>(c, {
      table: "app_calendar", key: "id", id, seen, keys: CAL_VER, gone: gone(id), cols: COLS,
      more: async () => ({ members: await calMembers(id, c) }),
      open: (row) => { if (!editsEvent(me, row)) throw new FormError(NOT_MINE); },
    });
    if (v.kind !== before.kind) {
      checkKind(me, v.kind);
      // 바꾼 뒤에도 다룰 수 있는 것만: 대표가 관리팀 공지를 일정으로 바꾸면 되돌릴 수 없다
      if (!editsEvent(me, { ...before, kind: v.kind })) throw new FormError(`다른 팀에서 등록한 것은 「${v.kind}」으로 변경할 수 없습니다.`);
    }
    const hit = await effectIn(c, offRange(before), offRange(v), id, off);
    await exec("UPDATE app_calendar SET kind = ?, title = ?, start_date = ?, end_date = ?, start_time = ?, end_time = ?, pro_num = ?, memo = ?, updated_at = ? WHERE id = ?", [...vals(v), nowKst(), id], c);
    await saveMembers(CAL_MEMBER, id, v.members, c);
    await alsoDo(c, before);
    await saveRecount(hit, c, (x) => off!.log(c, x));
  }, offLock(me), FRESH_TX);
}

/** 삭제. 이미 지워졌으면 null */
export async function deleteEvent(id: number, seen: string, me: Member, alsoDo: (c: PoolConnection, before: CalEvent) => Promise<unknown>, off?: OffSeen): Promise<CalEvent | null> {
  return tx(async (c) => {
    const row = await one<CalRow>(`SELECT ${COLS} FROM app_calendar WHERE id = ? FOR UPDATE`, [id], c);
    if (!row) return null;
    const before: CalEvent = { ...row, members: await calMembers(id, c) };
    if (!editsEvent(me, before)) throw new FormError(NOT_MINE);
    checkSeen(seen, before, CAL_VER, STALE_DELETE);
    const hit = await effectIn(c, offRange(before), null, id, off);
    await exec("DELETE FROM app_calendar WHERE id = ?", [id], c);
    await exec("DELETE FROM app_calendar_member WHERE cal_id = ?", [id], c);
    await alsoDo(c, before);
    await saveRecount(hit, c, (x) => off!.log(c, x));
    return before;
  }, offLock(me), { readCommitted: true });
}

/** 프로젝트를 지울 때 그 행사를 가리키던 일정의 연결만 푼다(일정은 남는다). 프로젝트를 잠근 트랜잭션 안에서 부르고, 푼 일정을 돌려준다(변경 기록) */
export async function unlinkProject(num: number, c: Db): Promise<CalRow[]> {
  const list = await rows<CalRow>(`SELECT ${COLS} FROM app_calendar WHERE pro_num = ? ORDER BY id FOR UPDATE`, [num], c);
  if (list.length) await exec("UPDATE app_calendar SET pro_num = NULL WHERE id IN (?)", [list.map((x) => x.id)], c);
  return list;
}

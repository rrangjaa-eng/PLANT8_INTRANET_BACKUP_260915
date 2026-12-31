/**
 * 행사 시간과 참여 직원(sql/109, 12-30 사용자 요청). 시간은 프로젝트(repo/projects)에서, 참여 직원은 행사와 추가한 일정 모두 캘린더(repo/calendar)에서만 넣고 뺀다(12-31 사용자 요청).
 * 직원은 아이디만 적고 이름은 읽을 때 찾는다. 누가 보는지는 lib/calendarRules.ts.
 */
import { exec, needsFreshReads, nowKst, one, pool, rows, type Db } from "../db";
import { FormError } from "../form";
import { eventEndIso, isoOf, parseYmd, splitProjectDate } from "../dates";
import { josa } from "../josa";
import { nameKey, sameId } from "../roles";
import { activeSql, idIsSql } from "../roleSql";
import { actingMember } from "../once";
import { holdMembersInOrder, personLabels, personNames } from "./members";

export type EventTimes = { start_time: string; end_time: string };
export type EventExtra = EventTimes & { /** 직원 아이디, 아이디 차례 */ members: string[] };
export const NO_TIMES: EventTimes = { start_time: "", end_time: "" };
type Owner = { table: "app_project_member"; key: "pro_num" } | { table: "app_calendar_member"; key: "cal_id" };
export const PROJECT_MEMBER: Owner = { table: "app_project_member", key: "pro_num" };
export const CAL_MEMBER: Owner = { table: "app_calendar_member", key: "cal_id" };
/** 함께 고를 수 있는 직원 수. 화면을 고쳐 보낸 큰 전송을 막는다 */
const MAX_MEMBERS = 200;

/** 양식에서 고른 직원 아이디: 빈 값과 겹친 것을 뺀 것 */
export function readMembers(fd: FormData): string[] {
  const out = new Map(fd.getAll("member").map((x) => String(x).trim()).filter(Boolean).map((x) => [nameKey(x), x]));
  if (out.size > MAX_MEMBERS || [...out.values()].some((x) => x.length > 45)) throw new FormError("참여 직원을 다시 선택해 주세요.");
  return [...out.values()];
}

export async function membersOf(o: Owner, nums: number[], c: Db = pool()): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>(nums.map((n) => [Number(n), []]));
  if (nums.length)
    for (const r of await rows<{ n: number; neo_id: string }>(`SELECT ${o.key} n, neo_id FROM ${o.table} WHERE ${o.key} IN (?) ORDER BY ${o.key}, neo_id`, [nums], c)) out.get(Number(r.n))!.push(r.neo_id);
  return out;
}
const isOneDay = (project_date: string | null) => {
  const d = parseYmd(splitProjectDate(project_date).start);
  return !!d && (eventEndIso(project_date) ?? "") <= isoOf(d);
};
/** 이 사람이 참여하는 행사 또는 일정의 번호 */
export async function joinedBy(o: Owner, id: string, c: Db = pool()): Promise<Set<number>> {
  const w = idIsSql("neo_id", id);
  return new Set((await rows<{ n: number }>(`SELECT ${o.key} n FROM ${o.table} WHERE ${w.sql}`, w.params, c)).map((r) => Number(r.n)));
}
export const joined = (me: { neo_id: string }, members: readonly string[]) => members.some((x) => sameId(x, me.neo_id));

/**
 * 행사 시간. 하루짜리인데 종료가 시작보다 빠르면 종료 시간을 뺀다: 이틀 행사에 22:00~06:00 을 적은 뒤 예전 인트라넷에서 행사일을 하루로 줄이면 날짜만 넘어와
 * 짝이 맞지 않는다. 날짜(프로젝트)와 시간(이 표)의 짝은 읽는 여기 한 곳에서 맞춘다. 저장된 값은 그대로라 행사일을 되돌리면 다시 보인다(그동안 다른 칸만 고친 저장도 지우지 않는다: saveProjectTimes)
 */
export async function projectTimes(nums: number[], c: Db = pool()): Promise<Map<number, EventTimes>> {
  if (!nums.length) return new Map();
  return new Map((await rows<{ pro_num: number; start_time: string; end_time: string; project_date: string | null }>(
    `SELECT t.pro_num, COALESCE(TIME_FORMAT(t.start_time, '%H:%i'), '') start_time, COALESCE(TIME_FORMAT(t.end_time, '%H:%i'), '') end_time, p.project_date
     FROM app_project_time t LEFT JOIN fone_project p ON p.pro_num = t.pro_num WHERE t.pro_num IN (?)`, [nums], c,
  )).map((r) => [Number(r.pro_num), { start_time: r.start_time, end_time: r.end_time < r.start_time && isOneDay(r.project_date) ? "" : r.end_time }]));
}
/** 프로젝트마다의 시간·참여 직원: 프로젝트를 지울 때 함께 지워지는 것 */
export async function projectExtras(nums: number[], c: Db = pool()): Promise<Map<number, EventExtra>> {
  const times = await projectTimes(nums, c), who = await membersOf(PROJECT_MEMBER, nums, c);
  return new Map(nums.map((n) => [Number(n), { ...NO_TIMES, ...times.get(Number(n)), members: who.get(Number(n)) ?? [] }]));
}

/**
 * 저장하는 사람과 고른 직원을 번호 차례로 함께 잡는다(잠그는 차례는 db.ts 의 tx 주석). 저장하는 사람을 확인(holdActing)하기 바로 앞에 부른다:
 * 저장하는 사람부터 잡고 고른 직원을 잡으면, 직원 저장과 서로 기다릴 수 있다.
 */
export const holdPicked = (ids: string[], c: Db) => (ids.length ? holdMembersInOrder([actingMember()?.neo_id, ...ids], c) : undefined);

/** 참여 직원을 적는다. 이미 참여하던 직원은 퇴사·차단됐어도 그대로 두고, 새로 고른 직원만 로그인할 수 있는 직원인지 본다 */
export async function saveMembers(o: Owner, num: number, ids: string[], c: Db): Promise<void> {
  needsFreshReads(c);
  const was = (await membersOf(o, [num], c)).get(num)!, had = new Set(was.map(nameKey)), want = new Set(ids.map(nameKey));
  const drop = was.filter((x) => !want.has(nameKey(x)));
  if (drop.length) await exec(`DELETE FROM ${o.table} WHERE ${o.key} = ? AND neo_id IN (?)`, [num, drop], c);
  for (const id of ids.filter((x) => !had.has(nameKey(x)))) {
    const w = idIsSql("neo_id", id);
    const m = await one<{ neo_id: string }>(`SELECT neo_id FROM fone_member WHERE ${w.sql} AND ${activeSql("")} LIMIT 1`, w.params, c);
    if (!m) {
      const name = (await personNames([id], c)).get(nameKey(id))?.label;
      throw new FormError(`참여 직원 「${name ?? id}」${josa(name ?? id, "은는")} 퇴사했거나 로그인이 차단되어 선택할 수 없습니다. 제외한 뒤 다시 저장해 주세요.`);
    }
    await exec(`INSERT IGNORE INTO ${o.table} (${o.key}, neo_id) VALUES (?, ?)`, [num, m.neo_id.trim()], c);
  }
}
export async function saveProjectTimes(num: number, v: EventTimes, c: Db): Promise<void> {
  // 화면에 보이지 않은 종료 시간(projectTimes)은 비운 것이 아니다: 시작 시간이 그대로면 저장된 것을 둔다
  const kept = v.start_time && !v.end_time ? await one<{ e: string; project_date: string | null }>(
    `SELECT TIME_FORMAT(t.end_time, '%H:%i') e, p.project_date FROM app_project_time t JOIN fone_project p ON p.pro_num = t.pro_num
     WHERE t.pro_num = ? AND t.start_time = ? AND t.end_time < t.start_time`, [num, v.start_time], c) : undefined;
  const end = v.end_time || (kept && isOneDay(kept.project_date) ? kept.e : null);
  if (v.start_time) await exec("REPLACE INTO app_project_time (pro_num, start_time, end_time, updated_at) VALUES (?, ?, ?, ?)", [num, v.start_time, end, nowKst()], c);
  else await exec("DELETE FROM app_project_time WHERE pro_num = ?", [num], c);
}

export type Pick1 = { value: string; label: string };
/** 고를 수 있는 직원(로그인할 수 있는 사람 전부, 「이름 · 팀」)과, 이미 참여하지만 지금은 고를 수 없는 직원의 이름 */
export async function memberPicks(saved: readonly string[], c: Db = pool()): Promise<{ options: Pick1[]; gone: Pick1[] }> {
  const list = await rows<{ neo_id: string; neo_name: string | null; neo_subteam: string | null }>(
    `SELECT neo_id, neo_name, neo_subteam FROM fone_member WHERE ${activeSql("")} ORDER BY neo_name, neo_no`, [], c);
  const names = personLabels(list);
  const options = names.map((p, i) => ({ value: p.neo_id, label: p.label !== p.name ? p.label : [p.name, (list[i].neo_subteam ?? "").trim()].filter(Boolean).join(" · ") }));
  const off = saved.filter((x) => !options.some((o) => sameId(o.value, x)));
  const who = off.length ? await personNames(off, c) : undefined;
  return { options, gone: off.map((x) => ({ value: x, label: who!.get(nameKey(x))?.label ?? x })) };
}
/** 변경 기록과 보기 창에 적는 이름들 */
export async function memberNames(ids: readonly string[], c: Db = pool()): Promise<string> {
  if (!ids.length) return "";
  const who = await personNames(ids, c);
  return ids.map((x) => who.get(nameKey(x))?.label ?? x).sort((a, b) => a.localeCompare(b, "ko")).join(", ");
}

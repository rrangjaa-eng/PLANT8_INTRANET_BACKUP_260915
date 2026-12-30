import bcrypt from "bcryptjs";
import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { FormError } from "../form";
import { holdActing } from "../actorRole";
import { holdActorRole, LOGIN_FAIL, LOGIN_LOCKED } from "../audit";
import { ADMIN_SUBTEAM, canLogin, CEO_SUBTEAM, isCeo, keepsSeat, leaderKeyForSubteam, nameKey, roleOf, ROLE_ADMIN, ROLE_CEO, roleTeam, sameId, sameName, teamName, teamOfSubteam, type Member } from "../roles";
import { actingMember } from "../once";
import { activeSql, adminTeamSql, deptSql, hasIdSql, idIsSql, roleTeamSql, teamNameSql } from "../roleSql";
import { orderSql, sqlText, type Sort } from "../sort";
import { checkSeen, lockFresh } from "../fresh";
import { busyText, STALE_DELETE } from "../ver";
import { holdTeams, teamGate } from "./teamGate";
import type { PoolConnection } from "mysql2/promise";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
/**
 * 비밀번호가 바뀌었는지 가리는 값(지문용). 예전엔 지문에 비밀번호가 없어, 두 관리자가 비밀번호만 각각 바꾸면 나중 것이 말없이 덮었다(5차 검토 41).
 * 비밀번호가 아니라 저장된 암호문(bcrypt, 아무도 모르는 128비트 소금이 든 값)을 한 번 더 뒤섞은 것이라 이 값으로 비밀번호를 맞혀 볼 수 없다.
 * 로그인 실패·잠금·잠금 풀기로는 바뀌지 않는다. 변경 기록에는 남기지 않는다(audit NOISE).
 */
const PASS_VER = "LEFT(SHA2(a.pass_hash, 256), 16)";
const BASE_COLS = "neo_no, neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth, neo_mail";
const COLS = `${BASE_COLS}, (SELECT ${PASS_VER} FROM app_member_auth a WHERE a.neo_id = fone_member.neo_id) pass_ver`;
/** 직원 줄을 잠근 뒤 지금 비밀번호 지문을 읽어 합친다(잠그기를 기다린 사이 바뀐 것도 보게 잠가 읽는다) */
const passVerNow = (c: PoolConnection) => async (m: Pick<Member, "neo_id">) => ({
  pass_ver: (await one<{ v: string }>(`SELECT ${PASS_VER} v FROM app_member_auth a WHERE a.neo_id = ? FOR UPDATE`, [m.neo_id], c))?.v ?? null,
});

export const getMemberByNo = (no: number, db: Db = pool()) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_no = ?`, [no], db);
/** 직원 지문에 쓰는 칸: 수정 화면이 보여 주고 저장하는 칸 전부 + 비밀번호가 바뀌었는지(pass_ver) */
export const MEMBER_VER = ["neo_name", "neo_id", "neo_team", "neo_subteam", "neo_manager", "neo_auth", "neo_mail", "pass_ver"];
export const getMemberById = (id: string, db: Db = pool()) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_id = ?`, [id], db);
/**
 * 그 직원 줄을 저장이 끝날 때까지 잡고 읽는다. 읽은 팀·역할이 저장하는 사이 바뀌지 않게.
 * 아이디에는 색인이 없어 아이디로 바로 잡으면 직원 표를 훑어 다른 직원 저장과 서로 기다린다: 번호를 먼저 찾고 그 줄만 잡는다(masters.holdByNum 과 같은 방법)
 */
export async function holdMemberById(id: string, c: Db): Promise<Member | undefined> {
  const at = await getMemberById(id, c);
  const now = at && (await one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_no = ? FOR SHARE`, [at.neo_no], c));
  return now && sameId(now.neo_id, id) ? now : undefined;
}
/**
 * 한 저장이 직원을 둘 이상 잡을 때(저장하는 사람과 등록자) 먼저 부른다: 직원 번호 순서로 함께 잡는다.
 * 직원 저장(lockAdmins)도 번호 순서로 잡으므로, 저장하는 사람부터 잡으면 번호가 거꾸로일 때 서로 기다리다 막힌다
 * FORCE INDEX (PRIMARY): 이 표들에는 같은 번호의 색인이 하나 더 있어(neo_no_UNIQUE), 번호만 읽으면 DB 가 그 색인만 잠그고 줄은 잠그지 않는다. 다른 저장이 줄을 고쳐도 기다리지 않는다(tests/lock-order)
 */
export async function holdMembersInOrder(ids: (string | null | undefined)[], c: Db) {
  const names = ids.map(teamName).filter(Boolean);
  if (!names.length) return;
  const at = await rows<{ neo_no: number }>("SELECT neo_no FROM fone_member WHERE neo_id IN (?)", [names], c);
  if (at.length) await rows("SELECT neo_no FROM fone_member FORCE INDEX (PRIMARY) WHERE neo_no IN (?) ORDER BY neo_no FOR SHARE", [at.map((x) => x.neo_no)], c);
}

export const MEMBER_SORT: Record<string, string> = {
  name: sqlText("neo_name"),
  id: sqlText("neo_id"),
  // 국은 팀에서 계산한다(화면도 teamOfSubteam 으로 보여 준다). 저장된 국 칸으로 정렬하면 화면 값과 순서가 어긋난다
  team: deptSql("neo_subteam"),
  subteam: roleTeamSql("neo_subteam"),
  role: sqlText("neo_manager"),
  mail: sqlText("neo_mail"),
  // 오름차순이면 차단된 계정이 먼저
  auth: "CASE WHEN neo_auth = 0 THEN 0 ELSE 1 END",
  enter: "enter_date",
};

export async function listMembers(sort?: Sort): Promise<(Member & { enter_date: string | null })[]> {
  return rows(`SELECT ${COLS}, enter_date FROM fone_member ORDER BY ${orderSql(sort, MEMBER_SORT, "neo_no DESC")}`);
}

/* ───── 아이디 → 사람 ───── */

/** 「누가」를 직원 아이디로 적어 둔 칸 전부(옛 표와 새 표). 새 표에 이런 칸을 더하면 여기에도 더한다(tests/member-records 가 sql/ 을 훑어 확인). 직원 줄이 없어지면 여기 남은 아이디가 누구인지 알 수 없고, 같은 아이디를 다시 쓰면 새 사람 것이 된다 */
export const WORK_BY_ID: [table: string, col: string][] = [
  ["fone_project", "writeid"],
  ["QUOTATION_PAYMENT", "pay_wirteid"],
  ["QUOTATION_PAYMENT", "REQ_MANAGER_ID"],
  ["QUOTATION_LINE", "writeID"],
  ["CARD_USED", "writeID"],
  ["app_approval_log", "actor_id"],
  ["app_payment_due", "updated_by"],
  ["app_project_carry", "by_id"],
  ["app_ledger", "by_id"],
  ["app_reserve_bill", "by_id"],
  ["app_reserve", "by_id"],
  ["app_reserve_use", "by_id"],
  ["app_calendar", "by_id"],
  ["app_leave_member", "neo_id"],
  ["app_leave_member", "by_id"],
  ["app_leave_lot", "neo_id"],
  ["app_leave_lot", "by_id"],
  ["app_leave_request", "neo_id"],
  ["app_leave_request", "lead_id"],
  ["app_leave_request", "ceo_id"],
  ["app_leave_request", "end_id"],
  ["app_leave_paper", "neo_id"],
  ["app_leave_paper", "by_id"],
  ["app_leave_paper", "given_id"],
  ["app_leave_paper", "plan_id"],
  ["app_leave_paper", "check_id"],
  ["app_project_member", "neo_id"],
  ["app_calendar_member", "neo_id"],
  ["app_file", "by_id"],
  ["app_setting", "updated_by"],
  ["app_cutover", "requested_by"],
  ["app_card_off", "off_by"],
  ["app_cate_off", "off_by"],
  ["app_partner_info", "off_by"],
];
/** 로그인·열람은 「한 일」이 아니다(변경 기록) */
const DID_SQL = "kind <> 'login' AND action <> '열람'";

/** 업무 기록이 남아 있는 직원 아이디(nameKey). 이 직원은 삭제할 수 없고 로그인 차단만 한다(불편-30) */
export async function idsWithRecords(): Promise<Set<string>> {
  const list = await rows<{ id: string }>(
    [...WORK_BY_ID.map(([t, c]) => `SELECT DISTINCT ${teamNameSql(c)} id FROM ${t}`), `SELECT DISTINCT ${teamNameSql("actor_id")} id FROM app_audit_log WHERE ${DID_SQL}`].join(" UNION "),
  );
  return new Set(list.map((r) => nameKey(r.id)).filter(Boolean));
}
/** 로그인하지 못한 기록만 뺀 것: 비밀번호를 틀렸거나 잠긴 기록은 그 아이디를 쓴 것이 아니다 */
const USED_SQL = `NOT (kind = 'login' AND action IN ('${LOGIN_FAIL}', '${LOGIN_LOCKED}'))`;
/** 한 아이디로 남은 기록이 있는가. logins: 로그인한 기록까지 본다(한 번이라도 쓴 아이디인가) */
async function idHasRecords(id: string, c: Db, logins = false): Promise<boolean> {
  for (const [t, col] of WORK_BY_ID) {
    const x = idIsSql(col, id);
    if (await one(`SELECT 1 FROM ${t} WHERE ${x.sql} LIMIT 1`, x.params, c)) return true;
  }
  return !!(await one(`SELECT 1 FROM app_audit_log WHERE actor_id = ? AND ${logins ? USED_SQL : DID_SQL} LIMIT 1`, [id.trim()], c));
}
/**
 * 한 번이라도 쓴 아이디인가. 기록(로그인 포함)이 있거나, 로그인을 끊은 줄(app_session_cut)이 남아 있으면 쓴 아이디다.
 * 로그인 기록은 보관 기간이 지나면 지워지지만 이 줄은 지워지지 않는다(deleteMember 가 로그인한 적 있는 직원의 것만 남긴다).
 */
const idWasUsed = async (id: string, c: Db) =>
  !!(await one("SELECT 1 FROM app_session_cut WHERE neo_id = ?", [id.trim()], c)) || (await idHasRecords(id, c, true));
export const USED_ID = "예전에 다른 직원이 사용하던 아이디입니다. 그 직원이 남긴 기록이 새 직원 것으로 보이지 않도록 다시 사용할 수 없습니다. 다른 아이디를 입력해 주세요.";
export const DUP_ID = "이미 있는 아이디입니다. 다른 아이디를 입력해 주세요.";
/** 혼자 팀장(대표)인 직원을 삭제하려 할 때. 대표는 「팀장」 표시가 아니라 팀이 「대표」인 사람이라 정하는 곳이 다르다 */
export const ONLY_LEADER = "지금 팀장인 직원은 삭제할 수 없습니다. 먼저 다른 직원을 팀장으로 정해 주세요.";
export const ONLY_CEO = "로그인할 수 있는 대표가 이 직원뿐이라 삭제할 수 없습니다. 먼저 다른 직원의 팀을 「대표」로 바꿔 주세요.";
export const HAS_RECORDS = "업무·연차 기록이 있거나 행사·일정의 참여 직원으로 선택되어 있어 삭제할 수 없습니다. 「수정」에서 로그인을 「차단」으로 바꿔 주세요. 기록과 이름은 그대로 남습니다.";

/** 직원 이름. label 은 고르는 칸에 쓰는 이름: 같은 이름의 직원이 있을 때만 팀을 붙인다(불편-35) */
export type PersonName = { neo_id: string; name: string; label: string };

/** 이름이 같은 직원이 둘 이상이면 팀을, 팀까지 같으면 아이디를 붙인다 */
export function personLabels(list: { neo_id: string; neo_name: string | null; neo_subteam: string | null }[]): PersonName[] {
  const same = (a: (typeof list)[number], f: (x: (typeof list)[number]) => string) => list.filter((x) => f(x) === f(a)).length > 1;
  return list.map((m) => {
    const name = (m.neo_name ?? "").trim() || m.neo_id.trim();
    const team = teamName(m.neo_subteam);
    const more = !same(m, (x) => nameKey(x.neo_name)) ? "" : team && !same(m, (x) => `${nameKey(x.neo_name)}|${nameKey(x.neo_subteam)}`) ? team : [team, m.neo_id.trim()].filter(Boolean).join(", ");
    return { neo_id: m.neo_id.trim(), name, label: more ? `${name} (${more})` : name };
  });
}

/**
 * 아이디(nameKey) → 이름. ids 에 지금 직원이 아닌 아이디가 있으면 새 인트라넷 기록(변경 기록·결재 기록)에 적힌 그때 이름을 찾는다.
 * 등록자를 보여 주는 화면은 모두 이 함수로 찾는다. 예전엔 직원 표만 봐서 삭제된 직원은 아이디가 그대로 보였다(불편-30).
 */
export async function personNames(ids: Iterable<string | null | undefined> = [], db: Db = pool()): Promise<Map<string, PersonName>> {
  const out = new Map(personLabels(await rows<{ neo_id: string; neo_name: string | null; neo_subteam: string | null }>(`SELECT neo_id, neo_name, neo_subteam FROM fone_member WHERE ${hasIdSql("")} ORDER BY neo_no ASC`, [], db)).map((p) => [nameKey(p.neo_id), p]));
  const gone = new Set([...ids].map((x) => (x ?? "").trim()).filter((x) => x && !out.has(nameKey(x))));
  for (const id of gone) {
    const r =
      (await one<{ n: string }>("SELECT actor_name n FROM app_audit_log WHERE actor_id = ? AND actor_name <> '' ORDER BY id DESC LIMIT 1", [id], db)) ??
      (await one<{ n: string }>("SELECT actor_name n FROM app_approval_log WHERE actor_id = ? AND actor_name <> '' ORDER BY id DESC LIMIT 1", [id], db)) ??
      // 새 인트라넷에서 한 일이 없는 직원: 직원을 삭제할 때 남긴 기록의 제목 「이름 (아이디)」
      (await one<{ n: string }>("SELECT LEFT(title, CHAR_LENGTH(title) - CHAR_LENGTH(?)) n FROM app_audit_log WHERE kind = 'member' AND action = '삭제' AND RIGHT(title, CHAR_LENGTH(?)) = ? ORDER BY id DESC LIMIT 1", [` (${id})`, ` (${id})`, ` (${id})`], db));
    const name = r?.n.trim() || id;
    out.set(nameKey(id), { neo_id: id, name, label: name });
  }
  return out;
}

/**
 * 팀장 찾기는 이 함수 하나로 한다: 로그인할 수 있는 직원 가운데 자기 팀의 팀장(roles.roleOf().leader)인 사람을
 * 팀장 값(admin·ceo·팀 이름)별로, 직원 번호 순서대로 모은다. 옛 코드처럼 팀장이 둘이면 번호가 빠른 사람이 결재한다.
 * SQL 판은 roleSql.leaderIdSql (둘이 같은 답인지 tests/role-sql.test.ts 가 확인).
 */
export async function leadersByKey(db: Db = pool()): Promise<Map<string, { no: number; id: string; name: string }[]>> {
  const list = await rows<Pick<Member, "neo_no" | "neo_id" | "neo_name" | "neo_subteam" | "neo_manager">>(
    `SELECT neo_no, neo_id, neo_name, neo_subteam, neo_manager FROM fone_member WHERE ${activeSql("")} ORDER BY neo_no ASC`,
    [],
    db,
  );
  const m = new Map<string, { no: number; id: string; name: string }[]>();
  for (const r of list) {
    if (!roleOf(r).leader) continue;
    const k = nameKey(leaderKeyForSubteam(r.neo_subteam));
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push({ no: Number(r.neo_no), id: r.neo_id, name: (r.neo_name ?? "").trim() });
  }
  return m;
}

/** 팀의 팀장 ID. 팀이 비어 있으면(공백뿐이어도) 팀장이 없다 */
export async function leaderIdForSubteam(subteam: string | null, db: Db = pool()): Promise<string | null> {
  const k = nameKey(leaderKeyForSubteam(subteam));
  if (!k) return null;
  return (await leadersByKey(db)).get(k)?.[0]?.id ?? null;
}

/** 팀장 값 → 팀장 ID (프로젝트 목록에서 프로젝트마다 담당 팀 팀장을 찾을 때) */
export async function leaderMap(): Promise<Map<string, string>> {
  return new Map([...(await leadersByKey())].map(([k, v]) => [k, v[0].id]));
}
export const leaderOf = (map: Map<string, string>, subteam: string | null) => map.get(nameKey(leaderKeyForSubteam(subteam))) ?? null;

/**
 * 팀장 값(결재 역할 칸)이 같은 직원 목록. 직원 현황의 「팀장을 바꾸시겠습니까」 확인 창(teamLeaders)과 저장 때 앞 팀장을
 * 「팀장아님」으로 바꾸는 일(demoteOtherLeaders)이 이 조건 하나를 쓴다: 따로 두면 창에는 없던 직원(로그인 막힌 직원,
 * 「 기획1팀」처럼 빈칸·대소문자가 다르게 적힌 직원)이 말없이 「팀장아님」이 되거나, 창에 나온 직원이 그대로 팀장으로 남았다.
 * 로그인이 막힌 직원도 넣는다: 나중에 로그인을 풀면 한 팀에 팀장이 둘이 되기 때문이다. 관리팀·대표는 여러 명일 수 있어 뺀다.
 */
const claimSql = `${teamNameSql("neo_manager")} = ?`;
const multiLeader = (key: string) => sameName(key, ROLE_ADMIN) || sameName(key, ROLE_CEO);

/** 팀장 값(nameKey) → 그 값이 적힌 직원들. 확인 창은 leaders[nameKey(leaderKeyForSubteam(고른 팀))] 로 찾는다 */
export async function teamLeaders(): Promise<Record<string, { no: number; name: string }[]>> {
  const out: Record<string, { no: number; name: string }[]> = {};
  for (const r of await rows<{ neo_no: number; neo_name: string | null; neo_manager: string | null }>(
    `SELECT neo_no, neo_name, neo_manager FROM fone_member WHERE ${teamNameSql("neo_manager")} <> '' ORDER BY neo_no ASC`,
  )) {
    if (multiLeader(teamName(r.neo_manager))) continue;
    (out[nameKey(r.neo_manager)] ??= []).push({ no: Number(r.neo_no), name: (r.neo_name ?? "").trim() });
  }
  return out;
}

/** 화면이 확인 창에 보인 팀장: 팀장 값(nameKey) → 직원 번호들. 저장이 실제로 바꿀 사람과 견준다 */
export type ShownLeaders = Record<string, number[]>;
/**
 * 한 팀에 팀장은 한 명: 그 팀의 팀장 값이 적힌 다른 직원을 「팀장아님」으로 바꾸고 그 직원들을 돌려준다(대상 = teamLeaders 와 같은 조건).
 * 직원 저장과 같은 트랜잭션(c)에서 부른다(따로 하면 동시에 저장할 때 팀장이 둘이 될 수 있다).
 */
async function demoteOtherLeaders(key: string, heir: { no: number; name: string }, c: Db, shown?: ShownLeaders): Promise<Demoted[]> {
  if (!teamName(key) || multiLeader(key)) return [];
  const others = await rows<{ neo_no: number; neo_id: string; neo_name: string }>(
    `SELECT neo_no, neo_id, neo_name FROM fone_member WHERE ${claimSql} AND neo_no <> ? FOR UPDATE`, [teamName(key), heir.no], c);
  // 확인 창에 없던 팀장이면 바꾸지 않는다: 화면을 연 뒤 다른 관리팀 직원이 정한 팀장을, 물어보지도 않고 「팀장아님」으로 되돌리게 된다
  const unseen = shown ? others.filter((o) => !(shown[nameKey(key)] ?? []).includes(Number(o.neo_no))) : [];
  if (unseen.length)
    throw new FormError(`그사이 ${teamName(key)} 팀장이 ${unseen.map((o) => (o.neo_name ?? "").trim()).join(", ")} 님으로 바뀌었습니다. 화면을 새로 불러왔으니 확인하고 다시 저장해 주세요.`);
  if (others.length) await exec(`UPDATE fone_member SET neo_manager = '' WHERE ${claimSql} AND neo_no <> ?`, [teamName(key), heir.no], c);
  return others.map((o) => ({ ...o, key: teamName(key), to: heir.name }));
}

/**
 * 팀장(또는 대표) 한 명이 자리를 비우면(로그인 차단·팀 옮김·팀장아님·삭제) 결재가 멈추는가(불편-31).
 * 로그인할 수 있는 다른 팀장이 있으면 결재는 이어지므로 null. next: 이어받을 수 있는 그 팀 직원(기획 팀만: 대표는 직원 현황에서 따로 정한다)
 */
export type LeaderSeat = { key: string; team: string; next: { no: number; name: string; /** 고르는 칸의 이름: 같은 이름이 있으면 팀·아이디를 붙인다 */ label: string }[] };
export async function leaderSeat(m: Pick<Member, "neo_no" | "neo_subteam" | "neo_manager" | "neo_auth">, db: Db = pool()): Promise<LeaderSeat | null> {
  const r = roleOf(m);
  const ceo = isCeo(m);
  if (!(r.leader || ceo) || !canLogin(m)) return null;
  const key = leaderKeyForSubteam(m.neo_subteam);
  // 대표 승인은 「팀장」 표시와 상관없이 팀이 대표인 사람이 한다(roles.isCeo): 로그인할 수 있는 대표가 또 있는지로 본다
  if (ceo) {
    const other = await one(`SELECT 1 FROM fone_member WHERE ${activeSql("")} AND ${roleTeamSql("neo_subteam")} = ? AND neo_no <> ? LIMIT 1`, [r.team, m.neo_no], db);
    return other ? null : { key, team: r.team, next: [] };
  }
  if (sameName(key, ROLE_ADMIN)) return null; // 관리팀은 누구나 승인하고, 마지막 한 명은 따로 지킨다(assertAdminLeft)
  if ((await leadersByKey(db)).get(nameKey(key))?.some((l) => l.no !== Number(m.neo_no))) return null;
  const next = await rows<Pick<Member, "neo_no" | "neo_id" | "neo_name" | "neo_subteam">>(
        `SELECT neo_no, neo_id, neo_name, neo_subteam FROM fone_member WHERE ${activeSql("")} AND ${roleTeamSql("neo_subteam")} = ? AND neo_no <> ? ORDER BY neo_name`, [r.team, m.neo_no], db);
  return { key, team: r.team, next: personLabels(next).map((x, i) => ({ no: Number(next[i].neo_no), name: x.name, label: x.label })) };
}
/**
 * 관리팀·대표 팀에서 로그인할 수 있는 「팀장」이 이 직원뿐이면 그 팀 이름, 아니면 null.
 * 관리팀·대표 승인은 팀 사람이면 누구나 하므로 자리(leaderSeat)는 비지 않지만, 그 팀이 담당인 건의 「팀장」 결재는 받을 사람이 없어진다
 */
export async function soleLead(m: Pick<Member, "neo_no" | "neo_subteam" | "neo_manager" | "neo_auth">, db: Db = pool()): Promise<string | null> {
  const r = roleOf(m);
  const key = leaderKeyForSubteam(m.neo_subteam);
  if (!r.leader || !canLogin(m) || !multiLeader(key)) return null;
  return (await leadersByKey(db)).get(nameKey(key))?.some((l) => l.no !== Number(m.neo_no)) ? null : r.team;
}
/** 다음 팀장을 정하지 않고 저장한다는 뜻의 값 */
export const NEXT_LATER = "later";
/** 이어받을 직원이 없는 자리를 비우는데, 화면이 그것을 알리지 않았을 때(화면을 연 뒤 다른 대표·팀장이 자리를 비워 이 직원이 마지막이 됐다) */
export const LAST_SEAT = (team: string) => `그사이 이 직원이 ${sameName(team, CEO_SUBTEAM) ? "마지막 대표" : `${team}의 마지막 팀장`}가 됐습니다. 저장하면 새로 정할 때까지 결재가 보류됩니다. 화면을 새로 불러왔으니 확인하고 다시 저장해 주세요.`;
export const NEEDS_NEXT = "이 직원은 지금 팀장입니다. 결재를 이어받을 「다음 팀장」을 선택해 주세요.";

/** 지금 직원이 있는 팀 (팀 선택 칸에 실제로 있는 팀만 보이게) */
export async function activeSubteams(): Promise<string[]> {
  const list = await rows<{ t: string | null }>(`SELECT neo_subteam t FROM fone_member WHERE ${activeSql("")}`);
  const out: string[] = [];
  for (const x of list) {
    const t = teamName(x.t);
    if (t && !out.some((o) => sameName(o, t))) out.push(t);
  }
  return out;
}

/** 팀별 직원 수 (로그인이 막힌 직원 포함): 시스템 설정에서 직원이 있는 팀을 빼지 못하게 할 때. 찾을 때는 get(nameKey(팀)) */
export async function memberCountBySubteam(db: Db = pool()): Promise<Map<string, number>> {
  const list = await rows<{ t: string | null; r: string | null }>("SELECT neo_subteam t, neo_manager r FROM fone_member", [], db);
  const m = new Map<string, number>();
  for (const x of list)
    for (const k of new Set([nameKey(roleTeam(x.t)), nameKey(x.r)])) if (k) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

/** 로그인할 수 있는 관리팀 계정 수 (직원 현황은 관리팀 계정만 쓴다. 마지막 한 명이 스스로를 막지 않게) */
export const LAST_ADMIN = `로그인할 수 있는 ${ADMIN_SUBTEAM} 계정이 하나도 남지 않게 됩니다. 직원 관리를 할 사람이 없어지므로 막았습니다. 다른 ${ADMIN_SUBTEAM} 계정을 먼저 만들어 주세요.`;
const ADMIN_ACTIVE = `${adminTeamSql("neo_subteam")} AND ${activeSql("")}`;
/** 비밀번호를 연달아 틀려 잠긴 계정은 로그인할 수 없다 */
const NOT_LOCKED = "NOT EXISTS (SELECT 1 FROM app_member_auth a WHERE a.neo_id = fone_member.neo_id AND a.locked_at IS NOT NULL)";

/**
 * 「로그인할 수 있는 관리팀 계정이 하나는 남는다」를 저장 트랜잭션 안에서 지킨다.
 * 예전에는 세기(트랜잭션 밖)와 지우기·바꾸기 사이에 잠금이 없어, 관리팀 두 명이 서로를 동시에 지우면 둘 다 「한 명 남음」을 보고 지나가 0명이 됐다.
 * 이제 바꾸기 전에 관리팀 계정 줄과 바꿀 줄을 번호 차례로 함께 잠그고(차례가 같아 서로 기다리다 막히지 않는다), 바꾼 뒤 같은 트랜잭션에서 다시 센다.
 * 뒤에 온 저장은 앞 저장이 끝날 때까지 기다렸다가 끝난 뒤의 줄로 센다.
 * 잠긴 계정은 쓸 수 있는 계정으로 세지 않는다(5차 검토 44): 하나 남은 안 잠긴 관리팀을 지우면 아무도 로그인하지 못했다.
 * 이미 모두 잠겨 있으면(먼저 로그인해 둔 관리팀이 저장하는 때) 잠긴 계정까지 세어, 상관없는 직원 저장까지 막지 않는다.
 * 돌려주는 값: 바꾸기 전에 로그인할 수 있던 관리팀 수
 */
async function lockAdmins(no: number, c: PoolConnection) {
  await rows(`SELECT neo_no FROM fone_member WHERE (${ADMIN_ACTIVE}) OR neo_no = ? ORDER BY neo_no FOR UPDATE`, [no], c);
  return (await countAdmins(c)).usable;
}
async function countAdmins(c: PoolConnection) {
  const r = await one<{ n: number; u: number }>(`SELECT COUNT(*) n, COALESCE(SUM(${NOT_LOCKED}), 0) u FROM fone_member WHERE ${ADMIN_ACTIVE}`, [], c);
  return { all: Number(r?.n ?? 0), usable: Number(r?.u ?? 0) };
}
async function assertAdminLeft(c: PoolConnection, usableBefore: number) {
  const n = await countAdmins(c);
  if (!n.all || (usableBefore && !n.usable)) throw new FormError(LAST_ADMIN);
}

/* ───── 로그인 ───── */

/**
 * 옛 인트라넷은 비밀번호 대소문자를 가리지 않았다. Caps Lock을 켠 채 치던 직원이 막히지 않도록
 * 그대로 · 전부 소문자 · 전부 대문자 · 대소문자 뒤집기(Caps Lock) 네 가지를 차례로 맞춰 본다.
 */
export async function passwordMatches(id: string, password: string, db: Db = pool()): Promise<boolean> {
  // 트랜잭션 안이면 저장이 끝날 때까지 비밀번호 줄을 잡는다(FOR UPDATE)
  const auth = await one<{ pass_hash: string }>(`SELECT pass_hash FROM app_member_auth WHERE neo_id = ?${"getConnection" in db ? "" : " FOR UPDATE"}`, [id], db);
  return !!auth && (await hashMatches(password, auth.pass_hash));
}
async function hashMatches(password: string, hash: string): Promise<boolean> {
  const swap = [...password].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
  for (const cand of [...new Set([password, password.toLowerCase(), password.toUpperCase(), swap])])
    if (await bcrypt.compare(cand, hash)) return true;
  return false;
}

/**
 * 로그인 실패 잠금 (결정 2026-12-28 동시-22). 같은 아이디로 비밀번호를 연달아 이만큼 틀리면 잠그고,
 * 관리팀이 직원 현황에서 「잠금 풀기」(unlockLogin)로 푼다. 새 비밀번호를 정해도(setPassword) 풀린다.
 * 셈은 등록된 아이디에 비밀번호가 틀린 것만 한다(없는 아이디는 셀 곳이 없고, 막힌 계정은 비밀번호가 맞아도 로그인하지 못한다).
 */
export const LOGIN_LOCK_AT = 5;
/** cut: 비밀번호를 맞춰 보기 전에 읽은 로그인 끊기 판 번호(sessionCut). 쿠키에 함께 적는다(session.startSession) */
export type LoginResult = { ok: true; member: Member; cut: number } | { ok: false; locked: boolean };

/** 되살리는 동안 틀린 횟수(아이디마다). DB 에 적으면 되살리기와 함께 사라지므로 서버 기억에 센다. 되살리기가 끝나면 비운다 */
const heldMiss = new Map<string, number>();

/**
 * note: 로그인 기록. 실패 횟수·잠금·마지막 로그인 시각과 같은 트랜잭션에서 부른다(따로 저장하면 하나만 남을 수 있다).
 * who: 그 아이디의 직원. 없는 아이디면 없음. 비밀번호를 견주는 일은 오래 걸려 트랜잭션 밖에서 하고, 잠근 뒤 그사이 바뀐 것이 없는지 본다.
 * held: DB 를 되살리는 중(restoreHold). DB 에는 아무것도 적지 않고(note 도 부르지 않는다) 맞춰 보기만 한다. 연달아 틀린 것은 heldMiss 로 막는다
 */
export async function verifyLogin(id: string, password: string, note: (r: LoginResult, c: Db, who?: Member) => Promise<unknown> = async () => {}, held = false): Promise<LoginResult> {
  if (!held) heldMiss.clear();
  const m = await getMemberById(id);
  const auth = m ? await one<{ pass_hash: string; locked_at: string | null }>("SELECT pass_hash, locked_at FROM app_member_auth WHERE neo_id = ?", [m.neo_id]) : null;
  if (!m || !auth) {
    await bcrypt.compare(password, DUMMY_HASH); // 없는 ID도 응답 시간을 맞춘다
    const r: LoginResult = { ok: false, locked: false };
    if (!held) await note(r, pool(), m);
    return r;
  }
  // 로그인 끊기 판 번호는 맞춰 보기 전에 읽는다: 맞춰 보는 사이 끊겼으면(비밀번호 변경·막기·모든 기기 로그아웃) 이 로그인도 끊긴 것이다
  const cut = await sessionCut(m.neo_id);
  if (held) {
    if (auth.locked_at) return { ok: false, locked: true };
    // 맞춰 보기 전에 센다: 한꺼번에 여러 번 보내도 횟수를 넘겨 맞춰 보지 못한다
    const n = (heldMiss.get(m.neo_id) ?? 0) + 1;
    if (n > LOGIN_LOCK_AT) return { ok: false, locked: true };
    heldMiss.set(m.neo_id, n);
    if (!(await hashMatches(password, auth.pass_hash))) return { ok: false, locked: n >= LOGIN_LOCK_AT };
    heldMiss.delete(m.neo_id);
    return canLogin(m) ? { ok: true, member: m, cut } : { ok: false, locked: false };
  }
  // 잠긴 계정은 비밀번호를 맞혀 보지 않는다(잠긴 뒤에도 계속 맞혀 보는 것을 막는 것이 잠금의 뜻)
  const right = !auth.locked_at && (await hashMatches(password, auth.pass_hash));
  return tx(async (c) => {
    // 잡는 차례는 직원 저장(updateMember)과 같게 직원 → 비밀번호
    const who = await one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_no = ? FOR UPDATE`, [m.neo_no], c);
    const r = who ? await loginOn(who, right, auth.pass_hash, cut, c) : { ok: false as const, locked: false };
    await note(r, c, who);
    return r;
  }, undefined, { notSave: true });
}
/** 직원 줄을 잠근 뒤의 로그인 판단. right: 앞에서 견준 결과, hash: 그때 견준 비밀번호, cut: 견주기 전에 읽은 로그인 끊기 판 */
async function loginOn(m: Member, right: boolean, hash: string, cut: number, c: Db): Promise<LoginResult> {
  // 비밀번호 줄도 잠그고 읽는다: 여러 기기에서 동시에 틀려도 횟수가 빠지지 않고, 다섯 번째에 꼭 잠긴다
  const now = await one<{ pass_hash: string; locked_at: string | null; fail_count: number }>("SELECT pass_hash, locked_at, fail_count FROM app_member_auth WHERE neo_id = ? FOR UPDATE", [m.neo_id], c);
  // 견주는 사이 다른 기기의 실패로 잠겼으면 맞혔어도 들이지 않는다(잠금이 늘 이긴다)
  if (now?.locked_at) return { ok: false, locked: true };
  // 견주는 사이 비밀번호가 바뀌었으면 옛 비밀번호로 견준 것이라 들이지도 세지도 않는다
  if (!now || now.pass_hash !== hash) return { ok: false, locked: false };
  if (!right) {
    const n = Number(now.fail_count) + 1;
    const locked = n >= LOGIN_LOCK_AT;
    await exec("UPDATE app_member_auth SET fail_count = ?, locked_at = ? WHERE neo_id = ?", [n, locked ? nowKst() : null, m.neo_id], c);
    return { ok: false, locked };
  }
  await exec("UPDATE app_member_auth SET fail_count = 0 WHERE neo_id = ?", [m.neo_id], c);
  if (!canLogin(m)) return { ok: false, locked: false };
  // 옛 시스템처럼 마지막 로그인 시각을 enter_date에 남긴다
  await exec("UPDATE fone_member SET enter_date = ? WHERE neo_no = ?", [nowKst(), m.neo_no], c);
  return { ok: true, member: m, cut };
}

/** 잠긴 아이디(nameKey) → 잠긴 때 (직원 현황 「잠김」 표시용이자 「잠금 풀기」의 지문). 비밀번호 표의 아이디는 직원 표와 대소문자가 다를 수 있다 */
export async function lockedLogins(): Promise<Map<string, string>> {
  const r = await rows<{ neo_id: string; locked_at: string }>(`SELECT neo_id, ${LOCKED_AT} locked_at FROM app_member_auth WHERE locked_at IS NOT NULL`);
  return new Map(r.map((x) => [nameKey(x.neo_id), x.locked_at]));
}
const LOCKED_AT = "DATE_FORMAT(locked_at, '%Y-%m-%d %H:%i:%s')";

/**
 * 로그인 잠금을 푼다(관리팀). 화면이 본 잠금(seen = lockedLogins 의 잠긴 때)만 푼다:
 * 예전엔 다른 관리팀이 이미 푼 뒤 새로 잠긴 것까지 옛 화면의 단추가 풀었다(5차 검토 44).
 * 돌려주는 값: done 풀었음, free 이미 잠겨 있지 않음, again 그 뒤 다시 잠김(풀지 않음). 변경 기록은 alsoDo 로 같은 트랜잭션에
 * (who: 푸는 순간의 직원. 화면을 연 뒤 이름이 바뀌었을 수 있다)
 */
export async function unlockLogin(neoId: string, seen: string, alsoDo?: (c: PoolConnection, who?: Member) => Promise<unknown>): Promise<"done" | "free" | "again"> {
  return tx(async (c) => {
    const now = (await one<{ v: string | null }>(`SELECT ${LOCKED_AT} v FROM app_member_auth WHERE neo_id = ? FOR UPDATE`, [neoId], c))?.v;
    if (!now) return "free";
    if (now !== seen) return "again";
    await exec("UPDATE app_member_auth SET fail_count = 0, locked_at = NULL WHERE neo_id = ?", [neoId], c);
    if (alsoDo) await alsoDo(c, await getMemberById(neoId, c));
    return "done";
  });
}

/**
 * 이 직원이 지금까지 받은 로그인을 모두 끊는다 (비밀번호 변경·로그인 차단 때). 그 뒤 새로 로그인한 것만 통한다.
 * cut_at 은 로그인 끊기의 「판 번호」다: 끊은 시각(초)으로 적되 앞 번호보다 늘 크게 한다. 로그인할 때의 번호를 쿠키에 적고
 * 지금 번호와 같을 때만 통한다(sessionEnd.sessionValid). 시각만 견주면 바로 그 1초 안에 다른 기기에서 한 로그인이 끊기지 않았다.
 * 돌려주는 값: 새 판 번호(지금 이 기기의 로그인을 이어 줄 때 session.startSession 에 넘긴다)
 */
export async function cutSessions(neoId: string, db: Db = pool()): Promise<number> {
  await exec(
    "INSERT INTO app_session_cut (neo_id, cut_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE cut_at = GREATEST(VALUES(cut_at), cut_at + 1)",
    // 「모든 직원」 값보다도 커야 판이 달라진다(되살린 바로 뒤이거나 DB 와 웹의 시계가 조금 다를 때)
    [neoId, Math.max(Math.floor(Date.now() / 1000), (await sessionCut(neoId, db)) + 1)],
    db,
  );
  return sessionCut(neoId, db);
}
/** 「모든 직원」을 뜻하는 줄. 직원마다 적지 않는 까닭: 되살린 뒤 새로 만든 직원이 사라진 직원의 번호를 다시 받으면, 그 번호로 받아 둔 예전 로그인이 새 직원으로 통한다 */
const EVERYONE = "*";
/** 지금까지 받은 로그인을 모두 끊는다(DB 를 되살린 뒤, scripts/afterRestore.ts). 되살릴 자료에는 deploy/common.sh cut_all_sql 이 같은 값을 미리 적는다 */
export const cutAllSessions = () =>
  exec(
    `INSERT INTO app_session_cut (neo_id, cut_at)
       SELECT * FROM (SELECT '${EVERYONE}' neo_id, GREATEST(?, COALESCE(MAX(cut_at), 0) + 1) cut_at FROM app_session_cut) n
     ON DUPLICATE KEY UPDATE cut_at = n.cut_at`,
    [Math.floor(Date.now() / 1000)],
  );
/**
 * 세션 판을 읽는 식은 여기 하나다: 그 직원의 값과 「모든 직원」 값 가운데 큰 것(끊은 적이 없으면 0). 쿠키를 줄 때(sessionCut)와
 * 확인할 때(getSessionMember)가 다르게 읽으면 새로 로그인해도 통하지 않는다. app_session_cut 을 다른 곳에서 직접 읽지 않는다(tests/session-cut.test.ts)
 */
const cutSql = (id: string) => `(SELECT COALESCE(MAX(c.cut_at), 0) FROM app_session_cut c WHERE c.neo_id IN (${id}, '${EVERYONE}'))`;
/**
 * 지금 세션 판. 로그인은 비밀번호를 확인하기 **전에** 읽는다: 그 뒤에 비밀번호가 바뀌거나 로그인이 막히면 판이 달라져 그 로그인은 통하지 않는다.
 * 비밀번호를 스스로 바꾼 사람에게 새 로그인을 줄 때는 바꾼 트랜잭션 안에서 읽는다(그 뒤 다른 사람이 끊은 것까지 넘겨받지 않게)
 */
export const sessionCut = async (neoId: string, db: Db = pool()) =>
  Number((await one<{ cut_at: number }>(`SELECT ${cutSql("?")} cut_at`, [neoId], db))!.cut_at);
/** 「모든 직원」의 로그인을 끊은 때(되살린 적이 없으면 0). 자료 판(lib/dataEpoch.ts)이 쓴다 */
export const everyoneCut = (db: Db = pool()) => sessionCut(EVERYONE, db);
/**
 * 로그인 확인용: 직원과 그 직원의 세션 판(로그인을 끊은 시각)을 질의 한 번에 읽는다(session.currentUser).
 * 화면마다 도는 질의라 둘로 나누지 않는다.
 */
export const getSessionMember = (no: number) =>
  one<Member & { cut_at: number }>(
    `SELECT ${COLS}, ${cutSql("fone_member.neo_id")} cut_at FROM fone_member WHERE neo_no = ?`,
    [no],
  );

/** 비밀번호를 정한다. 그 직원이 이미 로그인해 둔 기기는 모두 다시 로그인해야 하고, 로그인 잠금(동시-22)도 풀린다. 돌려주는 값: cutSessions 와 같다 */
export async function setPassword(neoId: string, password: string, db: Db = pool()): Promise<number> {
  const hash = await bcrypt.hash(password, 10);
  await exec(
    `INSERT INTO app_member_auth (neo_id, pass_hash, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE pass_hash = VALUES(pass_hash), updated_at = VALUES(updated_at), fail_count = 0, locked_at = NULL`,
    [neoId, hash, nowKst()],
    db,
  );
  return cutSessions(neoId, db);
}

/* ───── 직원 관리 (경영관리) ───── */

export type MemberInput = {
  neo_name: string;
  neo_id: string;
  neo_team: string;
  neo_subteam: string;
  neo_manager: string;
  neo_auth: number;
  neo_mail: string;
};

/** 저장 모양: 팀·결재 역할은 teamName 으로 다듬고, 국은 팀에서 계산한다(roles.ts: 권한은 팀 칸 하나에서 나온다) */
const stored = (v: Omit<MemberInput, "neo_id">) => {
  const sub = teamName(v.neo_subteam);
  // 로그인이 막힌 직원은 결재할 수 없으므로 팀장으로 남기지 않는다. 남기면 직원 현황에 팀장으로 보이고, 막힌 것을 풀 때 팀장이 둘이 된다(불편-31)
  return { ...v, neo_subteam: sub, neo_team: teamOfSubteam(sub), neo_manager: v.neo_auth === 0 ? "" : teamName(v.neo_manager) };
};

export type NextLeader = Member & { key: string };
/** 「팀장아님」이 된 앞 팀장. key: 내려놓은 팀장 값, to: 그 자리를 받은 직원 이름 (한 저장에서 두 팀의 팀장이 바뀔 수 있다) */
export type Demoted = { neo_no: number; neo_id: string; neo_name: string; key: string; to: string };

/** 같은 트랜잭션에서 할 일(변경 기록). 직원·비밀번호·변경 기록이 한 묶음으로 저장된다 */
type MemberAlso<R = object> = (c: PoolConnection, r: R & { no: number; demoted: Demoted[] }) => Promise<unknown>;

/** 직원 등록은 하나씩: 옛 직원 표에는 아이디 유일 조건이 없어, 같은 아이디를 동시에 등록하면 둘 다 「없는 아이디」로 보고 직원이 둘이 되고 비밀번호는 뒤의 것이 덮었다 */
export const MEMBER_LOCK = { name: "plant8:member-new", busy: () => new FormError(busyText("직원 등록")) };
/**
 * 화면에서 온 직원 저장이 함께 넘기는 것. 화면이 없는 저장(복구 명령)은 넘기지 않는다.
 * by: 저장하는 사람. 넘기면 저장하는 순간에도 관리팀이고 로그인할 수 있는지(audit.holdActorRole), 고른 팀이 지금 팀 목록에 있는지 본다.
 * shown: 확인 창에 보인 팀장(demoteOtherLeaders)
 */
type FromScreen = { by?: Member; shown?: ShownLeaders };
/** 새 직원. 팀장이면 그 팀의 먼저 있던 팀장을 같은 트랜잭션에서 「팀장아님」으로 바꾸고 돌려준다 */
export async function insertMember(v: MemberInput, password: string, alsoDo?: MemberAlso, { by, shown }: FromScreen = {}): Promise<{ no: number; demoted: Demoted[] }> {
  const w = stored(v);
  return tx(async (c) => {
    if (by) {
      const listed = await teamGate(c);
      // 뒤에서 앞 팀장 줄을 고칠 수 있어, 직원 수정과 똑같이 직원 줄을 번호 차례로 먼저 잡는다
      await lockAdmins(by.neo_no, c);
      await holdActorRole(by, c);
      await listed(w.neo_subteam);
    } else {
      await lockAdmins(0, c);
      await holdActing(c);
    }
    const same = idIsSql("neo_id", v.neo_id);
    if (await one(`SELECT 1 FROM fone_member WHERE ${same.sql} LIMIT 1`, same.params, c)) throw new FormError(DUP_ID);
    if (await idWasUsed(v.neo_id, c)) throw new FormError(USED_ID);
    const r = await exec(
      `INSERT INTO fone_member (neo_id, neo_pass, neo_name, neo_mail, neo_team, neo_subteam, neo_manager, neo_auth, enter_date)
       VALUES (?, '', ?, ?, ?, ?, ?, ?, NULL)`,
      [v.neo_id, w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth],
      c,
    );
    await setPassword(v.neo_id, password, c);
    const demoted = w.neo_auth === 0 ? [] : await demoteOtherLeaders(w.neo_manager, { no: r.insertId, name: w.neo_name }, c, shown);
    if (alsoDo) await alsoDo(c, { no: r.insertId, demoted });
    return { no: r.insertId, demoted };
  }, MEMBER_LOCK, { actorLater: true });
}

/**
 * 직원 수정. 팀장 교체(앞 팀장 「팀장아님」)·로그인 끊기·비밀번호·변경 기록까지 한 트랜잭션으로 한다 (* 예전엔 비밀번호를 따로 저장해, 직원 정보만 바뀌고 비밀번호는 안 바뀐 채 「저장했습니다」가 나올 수 있었다).
 * seen: 화면을 열 때의 지문(verOf(m, MEMBER_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh)
 */
export async function updateMember(
  no: number,
  seen: string,
  v: Omit<MemberInput, "neo_id">,
  opts: { pass?: string; /** 팀장이 자리를 비울 때 이어받을 직원 번호, 또는 NEXT_LATER */ next?: number | typeof NEXT_LATER; /** 「저장하면 결재가 멈춥니다」 안내(LeaderGap)를 보고 눌렀는가 */ gapSeen?: boolean; alsoDo?: MemberAlso<{ before: Member; next?: NextLeader }> } & FromScreen = {},
): Promise<{ demoted: Demoted[]; before: Member; next?: NextLeader; /** 이 저장으로 팀장(대표) 자리가 빈 팀 */ vacant?: string; /** 비밀번호를 바꿨으면 새 판 번호(cutSessions) */ cut?: number }> {
  const w = stored(v);
  return tx(async (c) => {
    const listed = opts.by ? await teamGate(c) : null;
    const admins = await lockAdmins(no, c);
    if (opts.by) await holdActorRole(opts.by, c);
    else await holdActing(c);
    const before = await lockFresh<Member>(c, { table: "fone_member", key: "neo_no", id: no, seen, keys: MEMBER_VER, gone: "그사이 삭제된 직원입니다.", cols: BASE_COLS, more: passVerNow(c), moreLocks: true });
    if (listed) await listed(w.neo_subteam, before.neo_subteam);
    const seat = await leaderSeat(before, c);
    await exec(
      `UPDATE fone_member SET neo_name = ?, neo_mail = ?, neo_team = ?, neo_subteam = ?, neo_manager = ?, neo_auth = ?
       WHERE neo_no = ?`,
      [w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth, no],
      c,
    );
    const cut = opts.pass ? await setPassword(before.neo_id, opts.pass, c) : undefined;
    // 로그인을 막으면 받아 둔 로그인도 끊는다 (나중에 풀어도 예전 기기가 되살아나지 않게)
    if (w.neo_auth === 0) await cutSessions(before.neo_id, c);
    await assertAdminLeft(c, admins);
    const demoted = w.neo_auth === 0 ? [] : await demoteOtherLeaders(w.neo_manager, { no, name: w.neo_name }, c, opts.shown);
    // 팀장 자리가 비면 다음 팀장을 같은 저장에서 정한다(따로 하면 그 사이 결재가 멈춘다)
    const stays = !!seat && keepsSeat(seat.key, { subteam: w.neo_subteam, leader: roleOf(w).leader, allowed: w.neo_auth !== 0 });
    // 이어받을 직원이 없으면 저장은 되지만, 결재가 멈춘다는 안내를 본 저장일 때만
    if (seat && !stays && !seat.next.length && opts.gapSeen === false) throw new FormError(LAST_SEAT(seat.team));
    let next: NextLeader | undefined;
    if (seat?.next.length && !stays) {
      if (!opts.next) throw new FormError(NEEDS_NEXT);
      if (opts.next !== NEXT_LATER) {
        const n = seat.next.find((x) => x.no === opts.next);
        if (!n) throw new FormError(`선택한 직원은 지금 ${seat.team}에서 로그인할 수 있는 직원이 아닙니다. 화면을 새로고침한 뒤 다음 팀장을 다시 선택해 주세요.`);
        demoted.push(...(await demoteOtherLeaders(seat.key, n, c, opts.shown)));
        await exec("UPDATE fone_member SET neo_manager = ? WHERE neo_no = ?", [seat.key, n.no], c);
        next = { ...(await getMemberByNo(n.no, c))!, key: seat.key };
      }
    }
    if (opts.alsoDo) await opts.alsoDo(c, { no, before, demoted, next });
    return { demoted, before, next, vacant: seat && !stays && !next ? seat.team : undefined, cut };
  }, undefined, { actorLater: true });
}

/**
 * 직원 삭제: 직원 줄·비밀번호·로그인 끊기·변경 기록을 한 트랜잭션으로 (예전엔 세 문장이 따로 돌아
 * 중간에 끊기면 비밀번호만 남거나 로그인이 안 끊긴 채 남았다). 이미 없으면 null
 * seen: 화면을 열 때의 지문(verOf(m, MEMBER_VER)). 그 뒤 남이 고친 직원은 지우지 않는다(5차 검토 31)
 */
export async function deleteMember(no: number, seen: string, alsoDo?: (c: PoolConnection, before: Member) => Promise<unknown>, by?: Member): Promise<Member | null> {
  return tx(async (c) => {
    // 팀 목록부터 잡는다(등록·수정과 같은 차례): 직원 줄을 먼저 쥐면 팀 이름 바꾸기와 서로 기다린다
    await holdTeams(c);
    const admins = await lockAdmins(no, c);
    if (by) await holdActorRole(by, c);
    else await holdActing(c);
    const m = await one<Member>(`SELECT ${BASE_COLS} FROM fone_member WHERE neo_no = ? FOR UPDATE`, [no], c);
    if (!m) return null;
    checkSeen(seen, { ...m, ...(await passVerNow(c)(m)) }, MEMBER_VER, STALE_DELETE);
    if (await idHasRecords(m.neo_id, c)) throw new FormError(HAS_RECORDS);
    if (await leaderSeat(m, c)) throw new FormError(isCeo(m) ? ONLY_CEO : ONLY_LEADER);
    // 로그인한 적이 있으면 끊은 줄을 남긴다: 예전 로그인이 통하지 않고, 그 아이디를 다른 사람이 다시 쓰지 못한다(idWasUsed).
    // 한 번도 쓰지 않은 아이디(잘못 등록함)는 줄까지 지워 다시 등록할 수 있게 한다
    const entered = await one<{ d: string | null }>("SELECT enter_date d FROM fone_member WHERE neo_no = ?", [no], c);
    const used = !!entered?.d || (await idHasRecords(m.neo_id, c, true));
    await exec("DELETE FROM fone_member WHERE neo_no = ?", [no], c);
    // 비밀번호 줄은 남은 관리팀을 센 뒤에 지운다: 세는 규칙(잠긴 계정은 빼기)이 그 줄을 본다
    await assertAdminLeft(c, admins);
    await exec("DELETE FROM app_member_auth WHERE neo_id = ?", [m.neo_id], c);
    if (used) await cutSessions(m.neo_id, c);
    else await exec("DELETE FROM app_session_cut WHERE neo_id = ?", [m.neo_id], c);
    if (alsoDo) await alsoDo(c, m);
    return m;
  }, undefined, { readCommitted: true, actorLater: true }); // 직원 줄을 기다려 잠근 뒤, 그사이 끝난 저장의 기록까지 센다(audit.holdActor)
}

/** 내 정보에서 고치는 칸 (화면 지문) */
export const PROFILE_VER = ["neo_name"];

/**
 * 내 정보: 이름·비밀번호·변경 기록을 한 트랜잭션으로, 잠근 뒤 지문을 견주고 저장한다
 * (2026-12-17 시험을 쓰다 찾음: 직원 저장과 같은 뿌리인데 이 화면만 빠져,
 *  비밀번호만 바뀌고 이름·기록은 안 남거나 그사이 직원 현황에서 고친 이름을 말없이 덮을 수 있었다)
 */
export async function saveOwnProfile(
  no: number,
  seen: string,
  name: string,
  /** current: 비밀번호를 바꿀 때 적은 지금 비밀번호. 잠근 뒤 견준다: 저장 앞에서 견주면 그 틈에 관리팀이 정한 새 비밀번호를 옛 비밀번호로 덮는다 */
  opts: { pass?: { current: string; next: string }; by?: Member; alsoDo?: (c: PoolConnection, before: Member) => Promise<unknown> } = {},
): Promise<{ before: Member; /** updateMember 와 같다 */ cut?: number }> {
  return tx(async (c) => {
    const before = await lockFresh<Member>(c, { table: "fone_member", key: "neo_no", id: no, seen, keys: PROFILE_VER, gone: "그사이 삭제된 계정입니다.", cols: BASE_COLS });
    if (opts.by) await holdActorRole(opts.by, c);
    else await holdActing(c);
    if (opts.pass && !(await passwordMatches(before.neo_id, opts.pass.current, c))) throw new FormError("현재 비밀번호가 맞지 않습니다.");
    await exec("UPDATE fone_member SET neo_name = ? WHERE neo_no = ?", [name, no], c);
    const cut = opts.pass ? await setPassword(before.neo_id, opts.pass.next, c) : undefined;
    if (opts.alsoDo) await opts.alsoDo(c, before);
    return { before, cut };
  }, undefined, { actorLater: true });
}

/**
 * 팀 이름 바꾸기: 팀 이름은 직원·프로젝트·법인카드에 글자로 적혀 있어, 설정의 이름만 바꾸면 옛 이름으로 적힌 자료가
 * "다른 팀 것"이 된다(그 팀 직원·팀장에게 안 보이고 팀장 결재가 건너뛰어진다). 적힌 곳을 한 번에 새 이름으로 바꾼다.
 * 설정의 팀 목록 저장과 같은 트랜잭션(c)에서 부른다: 따로 하면 한쪽만 바뀌어 권한이 반쯤 바뀐 상태가 남는다.
 * 돌려주는 값: 바꾼 건수 (직원 · 팀장 역할 · 프로젝트 · 페이먼트의 결재한 팀 · 법인카드 · 캘린더에 추가한 일정 · 연차 신청)
 */
export async function renameSubteam(from: string, to: string, c: Db): Promise<{ members: number; leaders: number; projects: number; payments: number; cards: number; events: number; leaves: number }> {
  // 옛 이름과 같은 팀(roles.sameName: 앞뒤 빈칸·탭·대소문자 무시)으로 적힌 곳을 모두 바꾼다. TRIM 은 빈칸만 지워 「\t기획1팀」이 남았다
  const n = async (table: string, col: string) =>
    (await exec(`UPDATE ${table} SET ${col} = ? WHERE ${teamNameSql(col)} = ?`, [to, teamName(from)], c)).affectedRows;
  await holdTeams(c);
  // 이름을 바꿀 직원과 누른 사람을 직원 번호 순으로 함께 잡는다. 누른 사람을 맨 뒤에 잡으면(settings.saveSettings 의 holdActing) 직원 저장과 서로 기다린다
  await rows(
    `SELECT neo_no FROM fone_member WHERE neo_no = ? OR ${teamNameSql("neo_subteam")} = ? OR ${teamNameSql("neo_manager")} = ? ORDER BY neo_no FOR UPDATE`,
    [actingMember()?.neo_no ?? 0, teamName(from), teamName(from)],
    c,
  );
  // 차례: 팀 목록 → 직원 → 프로젝트 → 페이먼트 → 법인카드 → 캘린더 일정 → 연차 신청. 결재 저장이 직원 줄을 먼저 잡으므로 여기서도 직원이 앞이다
  const members = await n("fone_member", "neo_subteam");
  const leaders = await n("fone_member", "neo_manager");
  const projects = await n("fone_project", "subteam");
  const payments = await n("app_payment_team", "team");
  const cards = await n("CARD_USED", "neo_subteam");
  const events = await n("app_calendar", "team");
  return { members, leaders, projects, payments, cards, events, leaves: await n("app_leave_request", "team") };
}

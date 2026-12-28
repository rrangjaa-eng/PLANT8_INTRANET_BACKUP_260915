import bcrypt from "bcryptjs";
import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { FormError } from "../form";
import { ADMIN_SUBTEAM, leaderKeyForSubteam, nameKey, roleOf, ROLE_ADMIN, ROLE_CEO, roleTeam, sameName, teamName, teamOfSubteam, type Member } from "../roles";
import { activeSql, adminTeamSql, deptSql, roleTeamSql, teamNameSql } from "../roleSql";
import { notYesSql } from "../flags";
import { orderSql, sqlText, type Sort } from "../sort";
import { checkSeen, lockFresh } from "../fresh";
import { STALE_DELETE } from "../ver";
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

export const writerOptions = () => rows<{ neo_id: string; neo_name: string }>(
  "SELECT neo_id, neo_name FROM fone_member ORDER BY neo_name ASC",
);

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
 * 팀장 값(결재 역할 칸)이 같은 직원 목록. 직원현황의 「팀장을 바꾸시겠습니까」 확인 창(teamLeaders)과 저장 때 앞 팀장을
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

/**
 * 한 팀에 팀장은 한 명: 그 팀의 팀장 값이 적힌 다른 직원을 「팀장아님」으로 바꾸고 그 직원들을 돌려준다(대상 = teamLeaders 와 같은 조건).
 * 직원 저장과 같은 트랜잭션(c)에서 부른다(따로 하면 동시에 저장할 때 팀장이 둘이 될 수 있다).
 */
async function demoteOtherLeaders(key: string, exceptNo: number, c: Db): Promise<{ neo_no: number; neo_id: string; neo_name: string }[]> {
  if (!teamName(key) || multiLeader(key)) return [];
  const others = await rows<{ neo_no: number; neo_id: string; neo_name: string }>(
    `SELECT neo_no, neo_id, neo_name FROM fone_member WHERE ${claimSql} AND neo_no <> ? FOR UPDATE`, [teamName(key), exceptNo], c);
  if (others.length) await exec(`UPDATE fone_member SET neo_manager = '' WHERE ${claimSql} AND neo_no <> ?`, [teamName(key), exceptNo], c);
  return others;
}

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

/** 로그인할 수 있는 관리팀 계정 수 (직원현황은 관리팀 계정만 쓴다. 마지막 한 명이 스스로를 막지 않게) */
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
export async function passwordMatches(id: string, password: string): Promise<boolean> {
  const auth = await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [id]);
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
 * 관리팀이 직원현황에서 「잠금 풀기」(unlockLogin)로 푼다. 새 비밀번호를 정해도(setPassword) 풀린다.
 * 셈은 등록된 아이디에 비밀번호가 틀린 것만 한다(없는 아이디는 셀 곳이 없고, 막힌 계정은 비밀번호가 맞아도 로그인하지 못한다).
 */
export const LOGIN_LOCK_AT = 5;
/** since: 이 로그인의 기준 시각(session.startSession). 비밀번호를 읽기 전에 정해, 확인하는 사이 비밀번호가 바뀌면 이 로그인도 끊긴다 */
export type LoginResult = { ok: true; member: Member; since: number } | { ok: false; locked: boolean };

/** 되살리는 동안 틀린 횟수(아이디마다). DB 에 적으면 되살리기와 함께 사라지므로 서버 기억에 센다. 되살리기가 끝나면 비운다 */
const heldMiss = new Map<string, number>();

/** held: DB 를 되살리는 중(restoreHold). DB 에는 아무것도 적지 않고 맞춰 보기만 한다. 연달아 틀린 것은 heldMiss 로 막는다 */
export async function verifyLogin(id: string, password: string, held = false): Promise<LoginResult> {
  if (!held) heldMiss.clear();
  const m = await getMemberById(id);
  if (!m) {
    await bcrypt.compare(password, DUMMY_HASH); // 없는 ID도 응답 시간을 맞춘다
    return { ok: false, locked: false };
  }
  // 맞혀 보는 사이 비밀번호가 바뀌었으면(적을 줄의 pass_hash 가 읽은 것과 다르면) 새 비밀번호로 처음부터 다시 본다.
  // 예전엔 옛 비밀번호로 틀린 것이 새 비밀번호의 틀린 횟수에 더해지고, 옛 비밀번호로도 로그인됐다(5차 검토 44)
  for (let i = 0; i < 3; i++) {
    const since = await sessionBase(m.neo_id);
    const auth = await one<{ pass_hash: string; locked_at: string | null }>("SELECT pass_hash, locked_at FROM app_member_auth WHERE neo_id = ?", [m.neo_id]);
    if (!auth) {
      await bcrypt.compare(password, DUMMY_HASH);
      return { ok: false, locked: false };
    }
    // 잠긴 계정은 비밀번호를 맞혀 보지 않는다(잠긴 뒤에도 계속 맞혀 보는 것을 막는 것이 잠금의 뜻)
    if (auth.locked_at) return { ok: false, locked: true };
    if (held) {
      // 맞춰 보기 전에 센다: 한꺼번에 여러 번 보내도 횟수를 넘겨 맞춰 보지 못한다
      const n = (heldMiss.get(m.neo_id) ?? 0) + 1;
      if (n > LOGIN_LOCK_AT) return { ok: false, locked: true };
      heldMiss.set(m.neo_id, n);
      if (!(await hashMatches(password, auth.pass_hash))) return { ok: false, locked: n >= LOGIN_LOCK_AT };
      heldMiss.delete(m.neo_id);
      return Number(m.neo_auth) === 0 ? { ok: false, locked: false } : { ok: true, member: m, since };
    }
    if (!(await hashMatches(password, auth.pass_hash))) {
      // 셈과 잠금을 한 문장으로: 여러 기기에서 동시에 틀려도 횟수가 빠지지 않고, 다섯 번째에 꼭 잠긴다.
      // locked_at 을 먼저 적어 두 칸 모두 고치기 전 fail_count 를 본다(MySQL 은 SET 을 왼쪽부터 적용한다)
      const miss = await exec(
        `UPDATE app_member_auth SET locked_at = IF(locked_at IS NULL AND fail_count + 1 >= ?, ?, locked_at), fail_count = fail_count + 1 WHERE neo_id = ? AND pass_hash = ?`,
        [LOGIN_LOCK_AT, nowKst(), m.neo_id, auth.pass_hash],
      );
      if (!miss.affectedRows) continue;
      const now = await one<{ locked_at: string | null }>("SELECT locked_at FROM app_member_auth WHERE neo_id = ?", [m.neo_id]);
      return { ok: false, locked: !!now?.locked_at };
    }
    // 맞혔으면 셈을 0으로. 그 사이 다른 기기의 실패로 잠겼으면 이 로그인도 들이지 않는다(잠금이 늘 이긴다: 다시 읽어 잠긴 것으로 답한다)
    const reset = await exec("UPDATE app_member_auth SET fail_count = 0 WHERE neo_id = ? AND locked_at IS NULL AND pass_hash = ?", [m.neo_id, auth.pass_hash]);
    if (!reset.affectedRows) continue;
    if (Number(m.neo_auth) === 0) return { ok: false, locked: false };
    // 옛 시스템처럼 마지막 로그인 시각을 enter_date에 남긴다
    await exec("UPDATE fone_member SET enter_date = ? WHERE neo_no = ?", [nowKst(), m.neo_no]);
    return { ok: true, member: m, since };
  }
  return { ok: false, locked: false };
}

/** 잠긴 아이디 → 잠긴 때 (직원현황 「잠김」 표시용이자 「잠금 풀기」의 지문) */
export async function lockedLogins(): Promise<Map<string, string>> {
  const r = await rows<{ neo_id: string; locked_at: string }>(`SELECT neo_id, ${LOCKED_AT} locked_at FROM app_member_auth WHERE locked_at IS NOT NULL`);
  return new Map(r.map((x) => [x.neo_id, x.locked_at]));
}
const LOCKED_AT = "DATE_FORMAT(locked_at, '%Y-%m-%d %H:%i:%s')";

/**
 * 로그인 잠금을 푼다(관리팀). 화면이 본 잠금(seen = lockedLogins 의 잠긴 때)만 푼다:
 * 예전엔 다른 관리팀이 이미 푼 뒤 새로 잠긴 것까지 옛 화면의 단추가 풀었다(5차 검토 44).
 * 돌려주는 값: done 풀었음, free 이미 잠겨 있지 않음, again 그 뒤 다시 잠김(풀지 않음). 변경 기록은 alsoDo 로 같은 트랜잭션에
 */
export async function unlockLogin(neoId: string, seen: string, alsoDo?: (c: PoolConnection) => Promise<unknown>): Promise<"done" | "free" | "again"> {
  return tx(async (c) => {
    const now = (await one<{ v: string | null }>(`SELECT ${LOCKED_AT} v FROM app_member_auth WHERE neo_id = ? FOR UPDATE`, [neoId], c))?.v;
    if (!now) return "free";
    if (now !== seen) return "again";
    await exec("UPDATE app_member_auth SET fail_count = 0, locked_at = NULL WHERE neo_id = ?", [neoId], c);
    if (alsoDo) await alsoDo(c);
    return "done";
  });
}

const cutAt = async (neoId: string, db: Db) => Number((await one<{ cut_at: number }>("SELECT cut_at FROM app_session_cut WHERE neo_id = ?", [neoId], db))?.cut_at ?? 0);
/**
 * 새로 받는 로그인의 기준 시각(초). 이 직원의 마지막 끊기보다 이르지 않다.
 * 끊기(cutSessions)는 늘 「다음 초」를 적고 앞 끊기보다 커지므로, 끊은 때와 같은 초에 먼저 받은 로그인도 빠짐없이 끊긴다(5차 검토 44).
 */
export const sessionBase = async (neoId: string, db: Db = pool()) => Math.max(Math.floor(Date.now() / 1000), await cutAt(neoId, db));

/**
 * 이 직원이 지금까지 받은 로그인을 모두 끊는다 (비밀번호 변경·로그인 차단 때). 그 뒤 새로 로그인한 것만 통한다.
 * 돌려주는 값: 지금 이 기기의 로그인을 이어 줄 때 쓸 기준 시각(session.startSession)
 */
export async function cutSessions(neoId: string, db: Db = pool()): Promise<number> {
  await exec(
    "INSERT INTO app_session_cut (neo_id, cut_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE cut_at = GREATEST(cut_at + 1, VALUES(cut_at))",
    [neoId, Math.floor(Date.now() / 1000) + 1],
    db,
  );
  return cutAt(neoId, db);
}
/**
 * 로그인 확인용: 직원과 그 직원의 「이보다 먼저 받은 로그인은 무효」 시각을 질의 한 번에 읽는다(session.currentUser).
 * 화면마다 도는 질의라 둘로 나누지 않는다. 무효 시각이 없으면 cut_at 은 null.
 */
export const getSessionMember = (no: number) =>
  one<Member & { cut_at: number | null }>(
    `SELECT ${COLS}, (SELECT c.cut_at FROM app_session_cut c WHERE c.neo_id = fone_member.neo_id) cut_at FROM fone_member WHERE neo_no = ?`,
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
  return { ...v, neo_subteam: sub, neo_team: teamOfSubteam(sub), neo_manager: teamName(v.neo_manager) };
};

export type Demoted = { neo_no: number; neo_id: string; neo_name: string };

/** 같은 트랜잭션에서 할 일(변경 기록). 직원·비밀번호·변경 기록이 한 묶음으로 저장된다 */
type MemberAlso<R = object> = (c: PoolConnection, r: R & { no: number; demoted: Demoted[] }) => Promise<unknown>;

/** 새 직원 등록끼리 차례로: 아이디가 비었는지 보고 넣는 사이에 다른 등록이 끼어들지 않게 */
export const MEMBER_LOCK = { name: "plant8:member-new", busy: () => new FormError("다른 사람이 직원을 등록하는 중입니다. 잠시 뒤 다시 눌러 주세요.") };
/** 트랜잭션 맨 앞에서 할 일(팀이 그사이 바뀌지 않았는지: repo/teamGate.teamGate). 팀 이름 바꾸기가 팀 → 직원 차례로 잠그므로 직원 줄보다 먼저 한다 */
type First = (c: PoolConnection) => Promise<unknown>;

/**
 * 새 직원. 팀장이면 그 팀의 먼저 있던 팀장을 같은 트랜잭션에서 「팀장아님」으로 바꾸고 돌려준다.
 * 아이디 겹침은 등록 잠금 안에서 본다: 예전엔 잠그기 전에 보아 두 사람이 같은 때 등록하면 같은 아이디가 둘 생겼다(5차 검토 37).
 */
export async function insertMember(v: MemberInput, password: string, alsoDo?: MemberAlso, first?: First): Promise<{ no: number; demoted: Demoted[] }> {
  const w = stored(v);
  return tx(async (c) => {
    if (first) await first(c);
    if (await getMemberById(v.neo_id, c)) throw new FormError("이미 있는 아이디입니다. 다른 아이디를 적어 주세요.");
    const r = await exec(
      `INSERT INTO fone_member (neo_id, neo_pass, neo_name, neo_mail, neo_team, neo_subteam, neo_manager, neo_auth, enter_date)
       VALUES (?, '', ?, ?, ?, ?, ?, ?, NULL)`,
      [v.neo_id, w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth],
      c,
    );
    await setPassword(v.neo_id, password, c);
    const demoted = w.neo_auth === 0 ? [] : await demoteOtherLeaders(w.neo_manager, r.insertId, c);
    if (alsoDo) await alsoDo(c, { no: r.insertId, demoted });
    return { no: r.insertId, demoted };
  }, MEMBER_LOCK);
}

/**
 * 직원 수정. 팀장 교체(앞 팀장 「팀장아님」)·로그인 끊기·비밀번호·변경 기록까지 한 트랜잭션으로 한다 (* 예전엔 비밀번호를 따로 저장해, 직원 정보만 바뀌고 비밀번호는 안 바뀐 채 「저장했습니다」가 나올 수 있었다).
 * seen: 화면을 열 때의 지문(verOf(m, MEMBER_VER)). 잠근 뒤 지금 내용과 같을 때만 저장한다 (fresh.lockFresh)
 */
export async function updateMember(
  no: number,
  seen: string,
  v: Omit<MemberInput, "neo_id">,
  opts: { pass?: string; alsoDo?: MemberAlso<{ before: Member }>; first?: First } = {},
): Promise<{ demoted: Demoted[]; before: Member; /** 비밀번호를 바꿨으면 이 기기의 로그인을 이어 줄 기준 시각 */ since?: number }> {
  const w = stored(v);
  return tx(async (c) => {
    if (opts.first) await opts.first(c);
    const admins = await lockAdmins(no, c);
    const before = await lockFresh<Member>(c, { table: "fone_member", key: "neo_no", id: no, seen, keys: MEMBER_VER, gone: "그사이 삭제된 직원입니다.", cols: BASE_COLS, more: passVerNow(c) });
    await exec(
      `UPDATE fone_member SET neo_name = ?, neo_mail = ?, neo_team = ?, neo_subteam = ?, neo_manager = ?, neo_auth = ?
       WHERE neo_no = ?`,
      [w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth, no],
      c,
    );
    const since = opts.pass ? await setPassword(before.neo_id, opts.pass, c) : undefined;
    // 로그인을 막으면 받아 둔 로그인도 끊는다 (나중에 풀어도 예전 기기가 되살아나지 않게)
    if (w.neo_auth === 0) await cutSessions(before.neo_id, c);
    await assertAdminLeft(c, admins);
    const demoted = w.neo_auth === 0 ? [] : await demoteOtherLeaders(w.neo_manager, no, c);
    if (opts.alsoDo) await opts.alsoDo(c, { no, before, demoted });
    return { demoted, before, since };
  });
}

/**
 * 직원마다 아직 끝나지 않은 일의 건수 (삭제 확인 창에 보여 준다).
 * pays = 대표 승인 전인 지급요청(임시저장·반려 포함), projects = 대표 승인 전인 프로젝트
 */
export async function openWorkByMember(): Promise<Map<string, { pays: number; projects: number }>> {
  const m = new Map<string, { pays: number; projects: number }>();
  const at = (id: string | null) => {
    const k = (id ?? "").trim();
    if (!m.has(k)) m.set(k, { pays: 0, projects: 0 });
    return m.get(k)!;
  };
  for (const r of await rows<{ id: string | null; n: number }>(
    `SELECT pay_wirteid id, COUNT(*) n FROM QUOTATION_PAYMENT WHERE ${notYesSql("REQ_CEO")} GROUP BY pay_wirteid`,
  )) at(r.id).pays += Number(r.n);
  for (const r of await rows<{ id: string | null; n: number }>(
    `SELECT writeid id, COUNT(*) n FROM fone_project WHERE ${notYesSql("confirm_ceo")} GROUP BY writeid`,
  )) at(r.id).projects += Number(r.n);
  return m;
}

/**
 * 직원 삭제: 직원 줄·비밀번호·로그인 끊기·변경 기록을 한 트랜잭션으로 (예전엔 세 문장이 따로 돌아
 * 중간에 끊기면 비밀번호만 남거나 로그인이 안 끊긴 채 남았다). 이미 없으면 null
 * seen: 화면을 열 때의 지문(verOf(m, MEMBER_VER)). 그 뒤 남이 고친 직원은 지우지 않는다(5차 검토 31)
 */
export async function deleteMember(no: number, seen: string, alsoDo?: (c: PoolConnection, before: Member) => Promise<unknown>): Promise<Member | null> {
  return tx(async (c) => {
    const admins = await lockAdmins(no, c);
    const m = await one<Member>(`SELECT ${BASE_COLS} FROM fone_member WHERE neo_no = ? FOR UPDATE`, [no], c);
    if (!m) return null;
    checkSeen(seen, { ...m, ...(await passVerNow(c)(m)) }, MEMBER_VER, STALE_DELETE);
    await exec("DELETE FROM fone_member WHERE neo_no = ?", [no], c);
    await assertAdminLeft(c, admins);
    await exec("DELETE FROM app_member_auth WHERE neo_id = ?", [m.neo_id], c);
    // 같은 아이디로 다시 등록해도 예전 로그인이 통하지 않게 끊어 둔다
    await cutSessions(m.neo_id, c);
    if (alsoDo) await alsoDo(c, m);
    return m;
  });
}

/** 내정보수정에서 고치는 칸 (화면 지문): 이름과 비밀번호 */
export const PROFILE_VER = ["neo_name", "pass_ver"];

/**
 * 내정보수정: 이름·비밀번호·변경 기록을 한 트랜잭션으로, 잠근 뒤 지문을 견주고 저장한다
 * (2026-12-17 시험을 쓰다 찾음: 직원 저장과 같은 뿌리인데 이 화면만 빠져,
 *  비밀번호만 바뀌고 이름·기록은 안 남거나 그사이 직원현황에서 고친 이름을 말없이 덮을 수 있었다)
 */
export async function saveOwnProfile(
  no: number,
  seen: string,
  name: string,
  opts: { pass?: string; alsoDo?: (c: PoolConnection, before: Member) => Promise<unknown> } = {},
): Promise<{ before: Member; /** updateMember 와 같다 */ since?: number }> {
  return tx(async (c) => {
    const before = await lockFresh<Member>(c, { table: "fone_member", key: "neo_no", id: no, seen, keys: PROFILE_VER, gone: "그사이 삭제된 계정입니다.", cols: BASE_COLS, more: passVerNow(c) });
    await exec("UPDATE fone_member SET neo_name = ? WHERE neo_no = ?", [name, no], c);
    const since = opts.pass ? await setPassword(before.neo_id, opts.pass, c) : undefined;
    if (opts.alsoDo) await opts.alsoDo(c, before);
    return { before, since };
  });
}

/**
 * 팀 이름 바꾸기: 팀 이름은 직원·프로젝트·법인카드에 글자로 적혀 있어, 설정의 이름만 바꾸면 옛 이름으로 적힌 자료가
 * "다른 팀 것"이 된다(그 팀 직원·팀장에게 안 보이고 팀장 결재가 건너뛰어진다). 적힌 곳을 한 번에 새 이름으로 바꾼다.
 * 설정의 팀 목록 저장과 같은 트랜잭션(c)에서 부른다: 따로 하면 한쪽만 바뀌어 권한이 반쯤 바뀐 상태가 남는다.
 * 돌려주는 값: 바꾼 건수 (직원 · 팀장 역할 · 프로젝트 · 법인카드)
 */
export async function renameSubteam(from: string, to: string, c: Db): Promise<{ members: number; leaders: number; projects: number; cards: number }> {
  // 옛 이름과 같은 팀(roles.sameName: 앞뒤 빈칸·탭·대소문자 무시)으로 적힌 곳을 모두 바꾼다. TRIM 은 빈칸만 지워 「\t기획1팀」이 남았다
  const n = async (table: string, col: string) =>
    (await exec(`UPDATE ${table} SET ${col} = ? WHERE ${teamNameSql(col)} = ?`, [to, teamName(from)], c)).affectedRows;
  return {
    members: await n("fone_member", "neo_subteam"),
    leaders: await n("fone_member", "neo_manager"),
    projects: await n("fone_project", "subteam"),
    cards: await n("CARD_USED", "neo_subteam"),
  };
}

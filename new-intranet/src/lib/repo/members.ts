import bcrypt from "bcryptjs";
import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { leaderKeyForSubteam, roleOf, ROLE_ADMIN, ROLE_CEO, roleTeam, teamName, teamOfSubteam, type Member } from "../roles";
import { activeSql, adminTeamSql } from "../roleSql";
import { notYesSql } from "../flags";
import { orderSql, sqlText, type Sort } from "../sort";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const COLS ="neo_no, neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth, neo_mail";

export const getMemberByNo = (no: number) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_no = ?`, [no]);
export const getMemberById = (id: string) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_id = ?`, [id]);

export const MEMBER_SORT: Record<string, string> = {
  name: sqlText("neo_name"),
  id: sqlText("neo_id"),
  team: sqlText("neo_team"),
  subteam: sqlText("neo_subteam"),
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
    const k = leaderKeyForSubteam(r.neo_subteam);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push({ no: Number(r.neo_no), id: r.neo_id, name: (r.neo_name ?? "").trim() });
  }
  return m;
}

/** 팀의 팀장 ID. 팀이 비어 있으면(공백뿐이어도) 팀장이 없다 */
export async function leaderIdForSubteam(subteam: string | null, db: Db = pool()): Promise<string | null> {
  const k = leaderKeyForSubteam(subteam);
  if (!k) return null;
  return (await leadersByKey(db)).get(k)?.[0]?.id ?? null;
}

/** 팀장 값 → 팀장 ID (프로젝트 목록에서 프로젝트마다 담당 팀 팀장을 찾을 때) */
export async function leaderMap(): Promise<Map<string, string>> {
  return new Map([...(await leadersByKey())].map(([k, v]) => [k, v[0].id]));
}
export const leaderOf = (map: Map<string, string>, subteam: string | null) => map.get(leaderKeyForSubteam(subteam)) ?? null;

/** 팀 이름 → 그 팀의 팀장들. 직원현황이 팀장을 바꿀 때 먼저 있던 팀장을 알려 주는 데 쓴다(관리팀·대표 제외) */
export async function teamLeaders(): Promise<Record<string, { no: number; name: string }[]>> {
  const out: Record<string, { no: number; name: string }[]> = {};
  for (const [k, v] of await leadersByKey()) if (k !== ROLE_ADMIN && k !== ROLE_CEO) out[k] = v.map(({ no, name }) => ({ no, name }));
  return out;
}

/**
 * 한 팀에 팀장은 한 명: 그 팀의 팀장 값이 적힌 다른 직원을 「팀장아님」으로 바꾸고 그 직원들을 돌려준다.
 * 직원 저장과 같은 트랜잭션(c)에서 부른다(따로 하면 동시에 저장할 때 팀장이 둘이 될 수 있다). 관리팀·대표는 여러 명일 수 있어 건드리지 않는다.
 */
async function demoteOtherLeaders(key: string, exceptNo: number, c: Db): Promise<{ neo_no: number; neo_id: string; neo_name: string }[]> {
  if (!key || key === ROLE_ADMIN || key === ROLE_CEO) return [];
  const others = await rows<{ neo_no: number; neo_id: string; neo_name: string }>(
    "SELECT neo_no, neo_id, neo_name FROM fone_member WHERE TRIM(neo_manager) = ? AND neo_no <> ? FOR UPDATE", [key, exceptNo], c);
  if (others.length) await exec("UPDATE fone_member SET neo_manager = '' WHERE TRIM(neo_manager) = ? AND neo_no <> ?", [key, exceptNo], c);
  return others;
}

/** 지금 직원이 있는 팀 (팀 선택 칸에 실제로 있는 팀만 보이게) */
export async function activeSubteams(): Promise<string[]> {
  const list = await rows<{ t: string | null }>(`SELECT neo_subteam t FROM fone_member WHERE ${activeSql("")}`);
  return [...new Set(list.map((x) => teamName(x.t)).filter(Boolean))];
}

/** 팀별 직원 수 (로그인이 막힌 직원 포함): 시스템 설정에서 직원이 있는 팀을 빼지 못하게 할 때 */
export async function memberCountBySubteam(): Promise<Map<string, number>> {
  const list = await rows<{ t: string | null; r: string | null }>("SELECT neo_subteam t, neo_manager r FROM fone_member");
  const m = new Map<string, number>();
  for (const x of list)
    for (const k of new Set([roleTeam(x.t), teamName(x.r)])) if (k) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

/** 로그인할 수 있는 관리팀 계정 수 (직원현황은 관리팀 계정만 쓴다. 마지막 한 명이 스스로를 막지 않게) */
export async function activeAdminCount(exceptNo = 0): Promise<number> {
  const r = await one<{ n: number }>(
    `SELECT COUNT(*) n FROM fone_member WHERE ${adminTeamSql("neo_subteam")} AND ${activeSql("")} AND neo_no <> ?`,
    [exceptNo],
  );
  return Number(r?.n ?? 0);
}

/* ───── 로그인 ───── */

/**
 * 옛 인트라넷은 비밀번호 대소문자를 가리지 않았다. Caps Lock을 켠 채 치던 직원이 막히지 않도록
 * 그대로 · 전부 소문자 · 전부 대문자 · 대소문자 뒤집기(Caps Lock) 네 가지를 차례로 맞춰 본다.
 */
export async function passwordMatches(id: string, password: string): Promise<boolean> {
  const auth = await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [id]);
  if (!auth) return false;
  const swap = [...password].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
  for (const cand of [...new Set([password, password.toLowerCase(), password.toUpperCase(), swap])])
    if (await bcrypt.compare(cand, auth.pass_hash)) return true;
  return false;
}

export async function verifyLogin(id: string, password: string): Promise<Member | null> {
  const m = await getMemberById(id);
  if (!m) {
    await bcrypt.compare(password, DUMMY_HASH); // 없는 ID도 응답 시간을 맞춘다
    return null;
  }
  if (!(await passwordMatches(m.neo_id, password))) return null;
  if (Number(m.neo_auth) === 0) return null;
  // 옛 시스템처럼 마지막 로그인 시각을 enter_date에 남긴다
  await exec("UPDATE fone_member SET enter_date = ? WHERE neo_no = ?", [nowKst(), m.neo_no]);
  return m;
}

/** 이 직원이 지금까지 받은 로그인을 모두 끊는다 (비밀번호 변경·로그인 차단 때). 그 뒤 새로 로그인한 것만 통한다 */
export async function cutSessions(neoId: string, db: Db = pool()) {
  await exec(
    "INSERT INTO app_session_cut (neo_id, cut_at) VALUES (?, ?) ON DUPLICATE KEY UPDATE cut_at = VALUES(cut_at)",
    [neoId, Math.floor(Date.now() / 1000)],
    db,
  );
}
/** 그 로그인(받은 시각 iat, 초)이 아직 통하는가 */
export async function sessionAlive(neoId: string, iat: number): Promise<boolean> {
  const r = await one<{ cut_at: number }>("SELECT cut_at FROM app_session_cut WHERE neo_id = ?", [neoId]);
  return !r || iat >= Number(r.cut_at);
}

/** 비밀번호를 정한다. 그 직원이 이미 로그인해 둔 기기는 모두 다시 로그인해야 한다 */
export async function setPassword(neoId: string, password: string, db: Db = pool()) {
  const hash = await bcrypt.hash(password, 10);
  await exec(
    `INSERT INTO app_member_auth (neo_id, pass_hash, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE pass_hash = VALUES(pass_hash), updated_at = VALUES(updated_at)`,
    [neoId, hash, nowKst()],
    db,
  );
  await cutSessions(neoId, db);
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

/** 새 직원. 팀장이면 그 팀의 먼저 있던 팀장을 같은 트랜잭션에서 「팀장아님」으로 바꾸고 돌려준다 */
export async function insertMember(v: MemberInput, password: string): Promise<{ no: number; demoted: Demoted[] }> {
  const w = stored(v);
  return tx(async (c) => {
    const r = await exec(
      `INSERT INTO fone_member (neo_id, neo_pass, neo_name, neo_mail, neo_team, neo_subteam, neo_manager, neo_auth, enter_date)
       VALUES (?, '', ?, ?, ?, ?, ?, ?, NULL)`,
      [v.neo_id, w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth],
      c,
    );
    await setPassword(v.neo_id, password, c);
    const demoted = w.neo_auth === 0 ? [] : await demoteOtherLeaders(w.neo_manager, r.insertId, c);
    return { no: r.insertId, demoted };
  });
}

/** 직원 수정. 팀장 교체(앞 팀장 「팀장아님」)와 로그인 끊기까지 한 트랜잭션으로 한다 */
export async function updateMember(no: number, v: Omit<MemberInput, "neo_id">): Promise<Demoted[]> {
  const w = stored(v);
  return tx(async (c) => {
    await exec(
      `UPDATE fone_member SET neo_name = ?, neo_mail = ?, neo_team = ?, neo_subteam = ?, neo_manager = ?, neo_auth = ?
       WHERE neo_no = ?`,
      [w.neo_name, w.neo_mail || null, w.neo_team, w.neo_subteam, w.neo_manager, w.neo_auth, no],
      c,
    );
    // 로그인을 막으면 받아 둔 로그인도 끊는다 (나중에 풀어도 예전 기기가 되살아나지 않게)
    if (w.neo_auth === 0) {
      const m = await one<{ neo_id: string }>("SELECT neo_id FROM fone_member WHERE neo_no = ?", [no], c);
      if (m) await cutSessions(m.neo_id, c);
      return [];
    }
    return demoteOtherLeaders(w.neo_manager, no, c);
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

export async function deleteMember(no: number) {
  const m = await getMemberByNo(no);
  if (!m) return;
  await exec("DELETE FROM fone_member WHERE neo_no = ?", [no]);
  await exec("DELETE FROM app_member_auth WHERE neo_id = ?", [m.neo_id]);
  // 같은 아이디로 다시 등록해도 예전 로그인이 통하지 않게 끊어 둔다
  await cutSessions(m.neo_id);
}

export async function updateProfile(no: number, name: string) {
  await exec("UPDATE fone_member SET neo_name = ? WHERE neo_no = ?", [name, no]);
}

/** 지금 그 결재 역할(admin·ceo)인 직원 이름. 없으면 "" (팀장 찾기와 같은 leadersByKey) */
export async function roleHolderName(role: "admin" | "ceo", db: Db = pool()): Promise<string> {
  return (await leadersByKey(db)).get(role)?.[0]?.name ?? "";
}

/**
 * 팀 이름 바꾸기: 팀 이름은 직원·프로젝트·법인카드에 글자로 적혀 있어, 설정의 이름만 바꾸면 옛 이름으로 적힌 자료가
 * "다른 팀 것"이 된다(그 팀 직원·팀장에게 안 보이고 팀장 결재가 건너뛰어진다). 적힌 곳을 한 번에 새 이름으로 바꾼다.
 * 설정의 팀 목록 저장과 같은 트랜잭션(c)에서 부른다: 따로 하면 한쪽만 바뀌어 권한이 반쯤 바뀐 상태가 남는다.
 * 돌려주는 값: 바꾼 건수 (직원 · 팀장 역할 · 프로젝트 · 법인카드)
 */
export async function renameSubteam(from: string, to: string, c: Db): Promise<{ members: number; leaders: number; projects: number; cards: number }> {
  const n = async (sql: string) => (await exec(sql, [to, teamName(from)], c)).affectedRows;
  return {
    members: await n("UPDATE fone_member SET neo_subteam = ? WHERE TRIM(neo_subteam) = ?"),
    leaders: await n("UPDATE fone_member SET neo_manager = ? WHERE TRIM(neo_manager) = ?"),
    projects: await n("UPDATE fone_project SET subteam = ? WHERE TRIM(subteam) = ?"),
    cards: await n("UPDATE CARD_USED SET neo_subteam = ? WHERE TRIM(neo_subteam) = ?"),
  };
}

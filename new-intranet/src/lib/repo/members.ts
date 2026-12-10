import bcrypt from "bcryptjs";
import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { leaderKeyForSubteam, type Member } from "../roles";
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

/** 서브팀 팀장 ID. 옛 코드처럼 팀장이 둘이면 첫 행. 로그인이 막힌 계정은 팀장으로 치지 않는다. */
export async function leaderIdForSubteam(subteam: string | null, db: Db = pool()): Promise<string | null> {
  if (!subteam) return null;
  const r = await one<{ neo_id: string }>(
    "SELECT neo_id FROM fone_member WHERE neo_manager = ? AND (neo_auth IS NULL OR neo_auth <> 0) ORDER BY neo_no ASC LIMIT 1",
    [leaderKeyForSubteam(subteam)],
    db,
  );
  return r?.neo_id ?? null;
}

/** 팀 이름 → 팀장 ID (프로젝트 목록에서 프로젝트마다 담당 팀 팀장을 찾을 때) */
export async function leaderMap(): Promise<Map<string, string>> {
  const list = await rows<{ neo_manager: string; neo_id: string }>(
    "SELECT neo_manager, neo_id FROM fone_member WHERE neo_manager IS NOT NULL AND neo_manager <> '' AND (neo_auth IS NULL OR neo_auth <> 0) ORDER BY neo_no ASC",
  );
  const m = new Map<string, string>();
  for (const r of list) if (!m.has(r.neo_manager.trim())) m.set(r.neo_manager.trim(), r.neo_id);
  return m;
}
export const leaderOf = (map: Map<string, string>, subteam: string | null) => (subteam ? map.get(leaderKeyForSubteam(subteam)) ?? null : null);

/** 팀 이름 → 그 팀의 팀장들(로그인이 허용된 사람). 직원현황이 팀장을 바꿀 때 먼저 있던 팀장을 알려 주는 데 쓴다 */
export async function teamLeaders(): Promise<Record<string, { no: number; name: string }[]>> {
  const list = await rows<{ neo_manager: string; neo_no: number; neo_name: string }>(
    "SELECT neo_manager, neo_no, neo_name FROM fone_member WHERE neo_manager IS NOT NULL AND TRIM(neo_manager) NOT IN ('', 'admin', 'ceo') AND (neo_auth IS NULL OR neo_auth <> 0) ORDER BY neo_no ASC",
  );
  const out: Record<string, { no: number; name: string }[]> = {};
  for (const r of list) (out[r.neo_manager.trim()] ??= []).push({ no: Number(r.neo_no), name: r.neo_name });
  return out;
}

/**
 * 한 팀에 팀장은 한 명: 그 팀의 팀장 역할을 가진 다른 직원을 「팀장아님」으로 바꾸고 그 직원들을 돌려준다.
 * (팀장이 둘이면 결재는 직원 번호가 빠른 한 명에게만 간다.) 관리팀·대표 역할은 여러 명일 수 있어 건드리지 않는다.
 */
export async function demoteOtherLeaders(team: string, exceptNo: number): Promise<{ neo_no: number; neo_id: string; neo_name: string }[]> {
  const key = team.trim();
  if (!key || key === "admin" || key === "ceo") return [];
  return tx(async (c) => {
    const others = await rows<{ neo_no: number; neo_id: string; neo_name: string }>(
      "SELECT neo_no, neo_id, neo_name FROM fone_member WHERE TRIM(neo_manager) = ? AND neo_no <> ? FOR UPDATE", [key, exceptNo], c);
    if (others.length) await exec("UPDATE fone_member SET neo_manager = '' WHERE TRIM(neo_manager) = ? AND neo_no <> ?", [key, exceptNo], c);
    return others;
  });
}

/** 지금 직원이 있는 팀 (팀 선택 칸에 실제로 있는 팀만 보이게) */
export async function activeSubteams(): Promise<string[]> {
  const list = await rows<{ t: string }>(
    "SELECT DISTINCT neo_subteam t FROM fone_member WHERE neo_subteam IS NOT NULL AND neo_subteam <> '' AND (neo_auth IS NULL OR neo_auth <> 0)",
  );
  return list.map((x) => x.t.trim());
}

/** 팀별 직원 수 (로그인이 막힌 직원 포함): 시스템 설정에서 직원이 있는 팀을 빼지 못하게 할 때 */
export async function memberCountBySubteam(): Promise<Map<string, number>> {
  const list = await rows<{ t: string | null; r: string | null }>("SELECT neo_subteam t, neo_manager r FROM fone_member");
  const m = new Map<string, number>();
  for (const x of list)
    for (const k of new Set([(x.t ?? "").trim(), (x.r ?? "").trim()])) if (k) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}

/** 로그인할 수 있는 관리팀 계정 수 (직원현황은 관리팀 계정만 쓴다. 마지막 한 명이 스스로를 막지 않게) */
export async function activeAdminCount(exceptNo = 0): Promise<number> {
  const r = await one<{ n: number }>(
    "SELECT COUNT(*) n FROM fone_member WHERE TRIM(neo_subteam) IN ('관리팀', '경영관리') AND (neo_auth IS NULL OR neo_auth <> 0) AND neo_no <> ?",
    [exceptNo],
  );
  return Number(r?.n ?? 0);
}

export async function nameOf(id: string | null): Promise<string> {
  if (!id) return "";
  const r = await one<{ neo_name: string }>("SELECT neo_name FROM fone_member WHERE neo_id = ?", [id]);
  return r?.neo_name ?? id;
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

export async function insertMember(v: MemberInput, password: string) {
  const r = await exec(
    `INSERT INTO fone_member (neo_id, neo_pass, neo_name, neo_mail, neo_team, neo_subteam, neo_manager, neo_auth, enter_date)
     VALUES (?, '', ?, ?, ?, ?, ?, ?, NULL)`,
    [v.neo_id, v.neo_name, v.neo_mail || null, v.neo_team, v.neo_subteam, v.neo_manager, v.neo_auth],
  );
  await setPassword(v.neo_id, password);
  return r.insertId;
}

export async function updateMember(no: number, v: Omit<MemberInput, "neo_id">) {
  await exec(
    `UPDATE fone_member SET neo_name = ?, neo_mail = ?, neo_team = ?, neo_subteam = ?, neo_manager = ?, neo_auth = ?
     WHERE neo_no = ?`,
    [v.neo_name, v.neo_mail || null, v.neo_team, v.neo_subteam, v.neo_manager, v.neo_auth, no],
  );
  // 로그인을 막으면 받아 둔 로그인도 끊는다 (나중에 풀어도 예전 기기가 되살아나지 않게)
  if (v.neo_auth === 0) {
    const m = await getMemberByNo(no);
    if (m) await cutSessions(m.neo_id);
  }
}

/**
 * 직원마다 아직 끝나지 않은 일의 건수 (삭제 확인 창에 보여 준다, U-06).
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
    "SELECT pay_wirteid id, COUNT(*) n FROM QUOTATION_PAYMENT WHERE (REQ_CEO IS NULL OR REQ_CEO <> 'Y') GROUP BY pay_wirteid",
  )) at(r.id).pays += Number(r.n);
  for (const r of await rows<{ id: string | null; n: number }>(
    "SELECT writeid id, COUNT(*) n FROM fone_project WHERE (confirm_ceo IS NULL OR confirm_ceo <> 'Y') GROUP BY writeid",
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

/** 지금 그 결재 역할(admin·ceo)인 직원 이름. 없으면 "" */
export async function roleHolderName(role: "admin" | "ceo"): Promise<string> {
  const r = await one<{ neo_name: string | null }>(
    "SELECT neo_name FROM fone_member WHERE neo_manager = ? AND (neo_auth IS NULL OR neo_auth <> 0) ORDER BY neo_no ASC LIMIT 1",
    [role],
  );
  return (r?.neo_name ?? "").trim();
}

/**
 * 팀 이름 바꾸기: 팀 이름은 직원·프로젝트·법인카드에 글자로 적혀 있어, 설정의 이름만 바꾸면 옛 이름으로 적힌 자료가
 * "다른 팀 것"이 된다(그 팀 직원·팀장에게 안 보이고 팀장 결재가 건너뛰어진다). 적힌 곳을 한 번에 새 이름으로 바꾼다.
 * 돌려주는 값: 바꾼 건수 (직원 · 팀장 역할 · 프로젝트 · 법인카드)
 */
export async function renameSubteam(from: string, to: string): Promise<{ members: number; leaders: number; projects: number; cards: number }> {
  return tx(async (c) => {
    const n = async (sql: string) => (await exec(sql, [to, from], c)).affectedRows;
    return {
      members: await n("UPDATE fone_member SET neo_subteam = ? WHERE TRIM(neo_subteam) = ?"),
      leaders: await n("UPDATE fone_member SET neo_manager = ? WHERE TRIM(neo_manager) = ?"),
      projects: await n("UPDATE fone_project SET subteam = ? WHERE TRIM(subteam) = ?"),
      cards: await n("UPDATE CARD_USED SET neo_subteam = ? WHERE TRIM(neo_subteam) = ?"),
    };
  });
}

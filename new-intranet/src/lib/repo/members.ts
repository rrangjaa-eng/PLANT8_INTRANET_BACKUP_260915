import bcrypt from "bcryptjs";
import { exec, nowKst, one, rows, type Db, pool } from "../db";
import { leaderKeyForSubteam, type Member } from "../roles";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const COLS ="neo_no, neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth, neo_mail";

export const getMemberByNo = (no: number) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_no = ?`, [no]);
export const getMemberById = (id: string) => one<Member>(`SELECT ${COLS} FROM fone_member WHERE neo_id = ?`, [id]);

export async function listMembers(q = ""): Promise<(Member & { enter_date: string | null })[]> {
  const like = `%${q}%`;
  return rows(
    `SELECT ${COLS}, enter_date FROM fone_member
     WHERE (? = '' OR neo_name LIKE ? OR neo_id LIKE ?) ORDER BY neo_no DESC`,
    [q, like, like],
  );
}

export const writerOptions = () => rows<{ neo_id: string; neo_name: string }>(
  "SELECT neo_id, neo_name FROM fone_member ORDER BY neo_name ASC",
);

/** 서브팀 팀장 ID. 옛 코드처럼 팀장이 둘이면 첫 행. */
export async function leaderIdForSubteam(subteam: string | null, db: Db = pool()): Promise<string | null> {
  if (!subteam) return null;
  const r = await one<{ neo_id: string }>(
    "SELECT neo_id FROM fone_member WHERE neo_manager = ? ORDER BY neo_no ASC LIMIT 1",
    [leaderKeyForSubteam(subteam)],
    db,
  );
  return r?.neo_id ?? null;
}

export async function nameOf(id: string | null): Promise<string> {
  if (!id) return "";
  const r = await one<{ neo_name: string }>("SELECT neo_name FROM fone_member WHERE neo_id = ?", [id]);
  return r?.neo_name ?? id;
}

/* ───── 로그인 ───── */

export async function verifyLogin(id: string, password: string): Promise<Member | null> {
  const m = await getMemberById(id);
  if (!m) {
    await bcrypt.compare(password, DUMMY_HASH); // 없는 ID도 응답 시간을 맞춘다
    return null;
  }
  const auth = await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [id]);
  if (!auth) return null;
  const ok = await bcrypt.compare(password, auth.pass_hash);
  if (!ok) return null;
  if (Number(m.neo_auth) === 0) return null;
  // 옛 시스템처럼 마지막 로그인 시각을 enter_date에 남긴다
  await exec("UPDATE fone_member SET enter_date = ? WHERE neo_no = ?", [nowKst(), m.neo_no]);
  return m;
}

export async function setPassword(neoId: string, password: string, db: Db = pool()) {
  const hash = await bcrypt.hash(password, 10);
  await exec(
    `INSERT INTO app_member_auth (neo_id, pass_hash, updated_at) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE pass_hash = VALUES(pass_hash), updated_at = VALUES(updated_at)`,
    [neoId, hash, nowKst()],
    db,
  );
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
     VALUES (?, '', ?, ?, ?, ?, ?, ?, ?)`,
    [v.neo_id, v.neo_name, v.neo_mail || null, v.neo_team, v.neo_subteam, v.neo_manager, v.neo_auth, nowKst()],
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
}

export async function deleteMember(no: number) {
  const m = await getMemberByNo(no);
  if (!m) return;
  await exec("DELETE FROM fone_member WHERE neo_no = ?", [no]);
  await exec("DELETE FROM app_member_auth WHERE neo_id = ?", [m.neo_id]);
}

export async function updateProfile(no: number, name: string) {
  await exec("UPDATE fone_member SET neo_name = ? WHERE neo_no = ?", [name, no]);
}

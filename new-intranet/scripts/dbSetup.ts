/** migrate.ts와 sync-job.ts가 함께 쓰는 DB 준비 단계. */
import path from "node:path";
import bcrypt from "bcryptjs";
import { pool, rows } from "../src/lib/db";
import { applySchema } from "../src/lib/schema";
import { setPassword } from "../src/lib/repo/members";

/** 아직 실행하지 않은 sql/ 파일을 실행한다. 서버가 켜질 때 하는 것과 같은 함수다(src/lib/schema). opt.job 은 가져오기 작업과 되살린 뒤(migrate.ts --after-restore)만 준다 */
export async function applyAppTables(log = console.log, opt: { job?: boolean } = {}) {
  await applySchema(pool(), log, path.join(__dirname, "..", "sql"), opt);
}

/**
 * 옛 평문 비밀번호(fone_member.neo_pass)로 해시를 만든다.
 *   missing: 해시가 없는 직원만
 *   all:     평문이 있는 모든 직원을 새로 만든다
 *   changed: 평문과 지금 해시가 맞지 않는 직원만(새 직원·비밀번호 바꾼 직원). 주기 동기화용
 */
export async function rehash(mode: "missing" | "all" | "changed") {
  const todo = await rows<{ neo_id: string; neo_pass: string | null; pass_hash: string | null }>(
    `SELECT m.neo_id, m.neo_pass, a.pass_hash FROM fone_member m LEFT JOIN app_member_auth a ON a.neo_id = m.neo_id
     WHERE m.neo_id IS NOT NULL AND ${mode === "missing" ? "a.neo_id IS NULL" : "m.neo_pass <> ''"}`,
  );
  let made = 0;
  for (const m of todo) {
    if (!m.neo_pass) continue;
    if (mode === "changed" && m.pass_hash && (await bcrypt.compare(m.neo_pass, m.pass_hash))) continue;
    await setPassword(m.neo_id, m.neo_pass);
    made++;
  }
  return { made, total: todo.length };
}

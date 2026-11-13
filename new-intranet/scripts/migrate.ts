/**
 * DB 준비: 새 표를 만들고(옛 표는 그대로), 옛 평문 비밀번호를 해시로 옮긴다.
 *   npm run db:migrate                       새 표 + 해시가 없는 직원만 해시 생성
 *   npm run db:migrate -- --rehash-all       옛 DB를 다시 가져온 뒤: 평문이 남은 모든 직원의 해시를 새로 만든다
 *   npm run db:migrate -- --clear-plaintext  해시를 만든 뒤 fone_member.neo_pass 평문을 비운다
 * 비밀번호 값 자체는 바뀌지 않는다(같은 비밀번호로 로그인).
 */
import fs from "node:fs";
import path from "node:path";
import { exec, pool, rows } from "../src/lib/db";
import { setPassword } from "../src/lib/repo/members";

async function main() {
  const dir = path.join(__dirname, "..", "sql");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    for (const stmt of sql.split(/;\s*$/m).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)+$/.test(s))) {
      await exec(stmt);
    }
    console.log(`적용: ${f}`);
  }
  // 옛 DB를 새로 가져오면 그사이 바뀐 비밀번호가 평문 칸에 들어오므로 --rehash-all로 다시 만든다
  const all = process.argv.includes("--rehash-all");
  const todo = await rows<{ neo_id: string; neo_pass: string | null }>(
    `SELECT m.neo_id, m.neo_pass FROM fone_member m LEFT JOIN app_member_auth a ON a.neo_id = m.neo_id
     WHERE m.neo_id IS NOT NULL AND (${all ? "m.neo_pass <> ''" : "a.neo_id IS NULL"})`,
  );
  let made = 0;
  for (const m of todo) {
    if (!m.neo_pass) continue;
    await setPassword(m.neo_id, m.neo_pass);
    made++;
  }
  console.log(`비밀번호 해시 생성: ${made}명 (대상 ${todo.length}명 중)`);
  if (process.argv.includes("--clear-plaintext")) {
    const r = await exec(
      "UPDATE fone_member m JOIN app_member_auth a ON a.neo_id = m.neo_id SET m.neo_pass = '' WHERE m.neo_pass <> ''",
    );
    console.log(`평문 비밀번호 비움: ${r.affectedRows}명`);
  }
  await pool().end();
}

main().catch(async (e) => {
  console.error(e);
  await pool().end();
  process.exit(1);
});

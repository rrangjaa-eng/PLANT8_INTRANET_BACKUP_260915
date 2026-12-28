/**
 * sql 파일은 끝까지 돈 뒤에만 실행 기록이 남는다(src/lib/schema.ts). 문장 하나가 된 뒤 연결이 끊기면 다음에 켤 때 처음부터 다시 돈다.
 * 그때 「이미 있는 칸」 오류로 서버가 켜지지 않는 일이 없게, 074 부터의 파일은 어디서 끊겼다 다시 돌아도 되어야 한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
import { connectionOptions } from "@/lib/db";
import { schemaFiles } from "@/lib/schema";

const DB = "__t_rerun";
let up = false;
let c: mysql.Connection;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  c = await mysql.createConnection(connectionOptions({ database: undefined }));
  await c.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await c.query(`CREATE DATABASE \`${DB}\` DEFAULT CHARACTER SET utf8mb4`);
  await c.query(`USE \`${DB}\``);
  // 새 파일이 고치는 표의 처음 모양
  for (const f of schemaFiles())
    if (f.file < "074") for (const s of f.statements) if (/app_(submit_token|sync_state)\b/.test(s) || /^(SET @s|PREPARE|EXECUTE|DEALLOCATE)/m.test(s)) await c.query(s).catch((e) => { if (e.errno !== 1146) throw e; });
}, 60_000);
afterAll(async () => {
  if (!up) return;
  await c.query(`DROP DATABASE IF EXISTS \`${DB}\``);
  await c.end();
});

describe("끊겼다 다시 도는 sql 파일", () => {
  it("074 부터의 파일은 문장마다 끊겼다고 보고 처음부터 다시 돌려도 오류가 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const files = schemaFiles().filter((f) => f.file >= "074");
    expect(files.length).toBeGreaterThan(4);
    for (const f of files)
      for (let cut = 1; cut <= f.statements.length; cut++) for (const s of f.statements.slice(0, cut)) await c.query(s).catch((e) => { throw new Error(`${f.file} ${cut}번째 문장까지 돈 뒤: ${e.message}`); });
    const [cols] = await c.query("SELECT COLUMN_NAME n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME IN ('old_input_sig', 'old_input_told_at', 'kept', 'voided')", [DB]);
    expect((cols as { n: string }[]).map((x) => x.n).sort()).toEqual(["kept", "old_input_sig", "old_input_told_at", "voided"]);
  });
});

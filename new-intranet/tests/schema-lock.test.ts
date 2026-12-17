/**
 * 이미 돈 sql 파일은 고치지 않는다(G5-05·K4-03). 고치면 운영에는 반영되지 않는데 새 시험 DB·자동 검사에는 반영돼 시험이 통과한다.
 *  - 서버는 켤 때 app_migration 에 적힌 내용 지문과 지금 파일을 견주어 다르면 멈춘다(src/lib/schema.ts applySchema).
 *  - 이 시험은 합치기 전에 미리 본다: main(또는 바로 앞 커밋)에 있던 sql 파일의 문장이 바뀌었으면 실패. 주석만 고친 것은 괜찮다.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool } from "@/lib/db";
import { applySchema, schemaFiles, sqlDir, sqlFingerprint } from "@/lib/schema";

// 저장소 맨 위에서 돌린다(하위 폴더에서는 ls-tree 가 그 폴더 밖을 보이지 않는다)
const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a: string[]) => execFileSync("git", a, { cwd: top, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
/** 견줄 기준: main 과 갈라진 곳(가지 작업), main 자신이면 바로 앞 커밋(합친 뒤 검사) */
function baseRef(): string {
  const head = git("rev-parse", "HEAD");
  for (const main of ["origin/main", "main"]) {
    try {
      const m = git("rev-parse", main);
      if (m !== head) return git("merge-base", "HEAD", m);
    } catch {
      /* 그 이름이 없으면 다음 */
    }
  }
  return git("rev-parse", "HEAD^");
}

describe("이미 돈 sql 파일", () => {
  it("지문은 주석·빈칸만 다른 것을 같게 본다", () => {
    expect(sqlFingerprint(["-- 설명\nCREATE TABLE a (x INT)"])).toBe(sqlFingerprint(["CREATE  TABLE a\n  (x INT)  -- 끝"].map((s) => s.replace(/--.*$/gm, ""))));
    expect(sqlFingerprint(["CREATE TABLE a (x INT)"])).not.toBe(sqlFingerprint(["CREATE TABLE a (x INT, y INT)"]));
  });

  it("main 에 있던 sql 파일의 문장을 바꾸지 않았다 (git 으로 대조)", () => {
    const base = baseRef();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sql-base-"));
    const names = git("ls-tree", "--name-only", `${base}:new-intranet/sql`).split("\n").filter((f) => f.endsWith(".sql"));
    expect(names.length).toBeGreaterThan(10);
    for (const f of names) fs.writeFileSync(path.join(tmp, f), git("show", `${base}:new-intranet/sql/${f}`) + "\n");
    const now = new Map(schemaFiles().map((f) => [f.file, sqlFingerprint(f.statements)]));
    const changed = schemaFiles(tmp)
      .filter((f) => now.get(f.file) !== sqlFingerprint(f.statements))
      .map((f) => (now.has(f.file) ? `${f.file}: 문장이 바뀜` : `${f.file}: 지워짐`));
    expect(changed).toEqual([]);
  });
});

describe("켤 때 지문 대조 (로컬 DB)", () => {
  let up = false;
  const FILE = "001_app_tables.sql";
  let saved: string | null = null;
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    await applySchema(pool());
    saved = (await one<{ sha: string | null }>("SELECT sha FROM app_migration WHERE file = ?", [FILE]))?.sha ?? null;
  });
  afterAll(async () => {
    if (up) await exec("UPDATE app_migration SET sha = ? WHERE file = ?", [saved, FILE]);
  });
  it("모든 파일의 지문이 적혀 있고, 적힌 지문과 파일이 다르면 아무것도 돌리지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(saved).toBe(sqlFingerprint(schemaFiles(sqlDir()).find((f) => f.file === FILE)!.statements));
    expect(await one<{ n: number }>("SELECT COUNT(*) n FROM app_migration WHERE sha IS NULL")).toEqual({ n: 0 });
    await exec("UPDATE app_migration SET sha = ? WHERE file = ?", ["0".repeat(64), FILE]);
    await expect(applySchema(pool())).rejects.toThrow(/이미 실행한 sql 파일의 문장이 바뀌었습니다: 001_app_tables\.sql/);
  });
});

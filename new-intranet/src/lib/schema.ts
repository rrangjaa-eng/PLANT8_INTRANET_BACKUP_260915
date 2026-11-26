import fs from "node:fs";
import path from "node:path";

/**
 * 새 표(app_*)의 정의는 sql/ 폴더 한 곳에만 둔다.
 * 서버는 DB를 처음 쓸 때 한 번, 가져오기 작업과 설치 명령은 시작할 때 이 파일들을 그대로 적용한다
 * (CREATE TABLE IF NOT EXISTS 라 여러 번 돌려도 된다). 표를 더할 때는 sql/ 에 파일만 더한다.
 */
export const sqlDir = () => process.env.SQL_DIR || path.join(process.cwd(), "sql");

export function schemaFiles(dir = sqlDir()): { file: string; statements: string[] }[] {
  return fs
    .readdirSync(dir)
    .filter((x) => x.endsWith(".sql"))
    .sort()
    .map((file) => ({
      file,
      statements: fs
        .readFileSync(path.join(dir, file), "utf8")
        .split(/;\s*$/m)
        .map((s) => s.trim())
        .filter((s) => s && !/^(--[^\n]*\n?)+$/.test(s)),
    }));
}

export async function applySchema(run: (sql: string) => Promise<unknown>, log: (m: string) => void = () => {}, dir = sqlDir()) {
  for (const f of schemaFiles(dir)) {
    for (const stmt of f.statements) await run(stmt);
    log(`적용: ${f.file}`);
  }
}

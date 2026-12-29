/**
 * 전환 상태(app_cutover)를 적는 문장은 cutover.moveCutover 하나다: 읽은 상태일 때만 바꾸므로 끝난 전환을 뒤이은 실패가 덮지 못한다.
 * 조건 없는 UPDATE 를 다른 곳에 새로 두면 여기서 실패한다.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const WRITE = /\b(?:UPDATE|INSERT\s+(?:IGNORE\s+)?INTO|REPLACE\s+INTO|DELETE\s+FROM)\s+`?app_cutover\b(?!_)[^"`;]*/gi;

it("전환 상태를 적는 문장은 한 곳에만 있고, 읽은 상태를 조건으로 건다", () => {
  const found = ["src", "scripts", "deploy", "sql"].flatMap(files)
    .filter((f) => /\.(ts|tsx|js|cjs|sh|sql)$/.test(f))
    .flatMap((f) => (fs.readFileSync(f, "utf8").match(WRITE) ?? []).map((s) => `${f}: ${s.replace(/\s+/g, " ").trim()}`))
    .sort();
  expect(found).toEqual([
    // 한 달 정리를 마친 때를 되살린 자료에 다시 적는다: 정리한 그 전환(끝난 때가 같음)이고 비어 있을 때만
    "deploy/common.sh: UPDATE app_cutover SET closed_at = '$2' WHERE id = 1 AND status = 'done' AND finished_at = '$1' AND closed_at IS NULL",
    // 처음 한 번 도는 옮기기
    expect.stringMatching(/^sql\/018_cutover_from_broken\.sql: UPDATE app_cutover SET from_broken = 1/),
    // 줄이 없을 때만 만든다
    "src/lib/cutover.ts: INSERT IGNORE INTO app_cutover (id, status) VALUES (1, 'canceled')",
    "src/lib/cutover.ts: UPDATE app_cutover SET ${keys.map((k) =>",
  ]);
  expect(fs.readFileSync("src/lib/cutover.ts", "utf8")).toContain("WHERE id = 1 AND status = ? AND requested_at <=> ?");
});

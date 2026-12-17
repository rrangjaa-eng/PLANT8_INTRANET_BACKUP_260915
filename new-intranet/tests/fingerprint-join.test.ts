/**
 * 지문(verOf·결재 지문)에 들어가는 값은 칸마다 따로 적는다(JSON 배열).
 * 구분 글자로 이어 붙이면 값 안에 그 글자를 넣어 다른 내용을 같은 지문으로 만들 수 있다(2026-12-17 K7-04, 12-17 검토).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("지문 값을 구분 글자로 잇지 않는다 (K7-04)", () => {
  it("src·scripts에 CONCAT_WS(CHAR(…)) 나 \\u0001 잇기가 없다", () => {
    const bad: string[] = [];
    for (const f of [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "scripts"))]) {
      const t = fs.readFileSync(f, "utf8");
      if (/CONCAT_WS\(\s*CHAR\(/i.test(t) || /join\(\s*["'`]\\u0001/.test(t)) bad.push(path.relative(ROOT, f));
    }
    expect(bad).toEqual([]);
  });
});

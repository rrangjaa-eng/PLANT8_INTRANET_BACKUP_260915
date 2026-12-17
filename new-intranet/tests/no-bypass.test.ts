/**
 * 비켜 가기 금지 검사 (2026-12-17 공통 코드 빈틈 전수조사 K6-01 일부).
 * 공통 규칙(rules.ts·flags.ts)이 있는 판단을 다른 파일이 손으로 다시 적으면 실패한다. 같은 판단이 두 벌로 갈라져 어긋나는 것을 막는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );
}
const CODE = [...files("src"), ...files("scripts")].map((f) => ({ f, text: fs.readFileSync(path.join(ROOT, f), "utf8") }));
/** 규칙에 걸린 줄을 「파일:줄 내용」으로 */
function hits(re: RegExp, allow: string[]) {
  const out: string[] = [];
  for (const { f, text } of CODE) {
    if (allow.includes(f.replaceAll("\\", "/"))) continue;
    text.split("\n").forEach((l, i) => {
      if (re.test(l)) out.push(`${f}:${i + 1} ${l.trim()}`);
    });
  }
  return out;
}

describe("비켜 가기 금지", () => {
  it("견적 줄 번호 목록(quo_num)은 rules.ts 의 parseQuoNums·quoNumHasSql·firstQuoNumSql 로만 읽는다 (K3-22)", () => {
    expect(hits(/FIND_IN_SET|SUBSTRING_INDEX\([^)]*quo_num|quo_num[^\n]*\.split\(/i, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("승인 칸의 Y 판단은 flags.ts 의 yes·yesSql·notYesSql 로만 한다 (K3-07)", () => {
    const col = "(confirm_(manager|kuckjang|admin|ceo)|REQ_(MANAGER|ADMIN|CEO)|PAY_STATUS)";
    // 읽기만 본다: JS 비교(=== "Y")와 SQL 의 TRIM(...)='Y'. 저장(SET 칸='Y')은 쓰기라 괜찮다
    expect(hits(new RegExp(`${col}[^\\n]{0,40}[!=]==? ?["']Y["']|TRIM\\([^)]*${col}[^)]*\\)[^\\n]{0,10}= ?'Y'`), ["src/lib/flags.ts"])).toEqual([]);
  });
});

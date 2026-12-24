/**
 * 리저브 화면은 업무 용어만 쓴다(src/lib/reserveTerms.ts). 처음 지어낸 말(봉투·남은 돈·쓴 기록 …)이 화면·안내·오류 문구·
 * 변경 기록 이름·DB 값·결정 기록에 다시 들어오면 실패한다.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { RESERVE_OLD_WORDS, RESERVE_TERMS } from "../src/lib/reserveTerms";
import { USE_KINDS } from "../src/lib/reserveRules";

const root = join(__dirname, "..");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const FILES = [
  ...walk(join(root, "src/app/(app)/reserve")),
  join(root, "src/lib/reserveRules.ts"),
  join(root, "src/lib/repo/reserve.ts"),
  join(root, "sql/080_reserve.sql"),
];
/** 리저브 말만 따로 떼어 볼 곳: 그 파일에서 리저브와 닿은 줄만 */
const LINES = [
  { file: "src/lib/auditLabels.ts", pick: (s: string) => s.slice(s.indexOf("reserve: {"), s.indexOf("}", s.indexOf("reserve: {"))) },
  { file: "src/app/(app)/settings/page.tsx", pick: (s: string) => s.split("\n").filter((l) => /reserve|리저브/.test(l)).join("\n") },
  { file: "src/app/(app)/settings/actions.ts", pick: (s: string) => s.split("\n").filter((l) => /reserve|리저브/.test(l)).join("\n") },
  { file: "docs/decisions.md", pick: (s: string) => s.split("\n").filter((l) => l.includes("리저브")).join("\n") },
];

describe("리저브 화면 용어", () => {
  it("지어낸 말이 리저브 파일에 다시 들어오지 않는다", () => {
    const hits: string[] = [];
    for (const f of FILES) {
      const s = readFileSync(f, "utf8");
      for (const w of RESERVE_OLD_WORDS) if (s.includes(w)) hits.push(`${f.replace(root + "/", "")}: ${w}`);
    }
    for (const { file, pick } of LINES) {
      const s = pick(readFileSync(join(root, file), "utf8"));
      for (const w of RESERVE_OLD_WORDS) if (s.includes(w)) hits.push(`${file}: ${w}`);
    }
    expect(hits).toEqual([]);
  });

  it("사용 내역 종류(DB 값)도 업무 용어다", () => {
    expect([...USE_KINDS]).toEqual(["사용", "환불", "조정"]);
  });

  it("용어 표의 새 말에는 옛말이 섞이지 않는다", () => {
    for (const [, term] of RESERVE_TERMS) for (const w of RESERVE_OLD_WORDS) expect(term.includes(w), `${term} ⊃ ${w}`).toBe(false);
  });
});

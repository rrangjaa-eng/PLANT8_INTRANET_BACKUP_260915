/**
 * 시각은 앱이 한국 시간(dates.nowKst)으로 만들어 넣는다. DB 의 시각 함수(NOW() 등)는 쓰지 않는다.
 * DB 시간대 설정(Cloud SQL default_time_zone +09:00)이 빠진 DB 에서는 그 기록만 9시간 어긋난다.
 * 예전 점검 기록에 「NOW() 류는 없음」이라 적었지만 마이그레이션 기록·cafe24 확인 기록 2곳이 쓰고 있었다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
/** SQL 로 적힌 것만(대문자). 자바스크립트의 Date.now()·now() 는 보지 않는다 */
const CLOCK = /(?<![\w.])(NOW|CURDATE|CURTIME|SYSDATE|UTC_TIMESTAMP|UTC_DATE|UNIX_TIMESTAMP)\s*\(|\bCURRENT_(TIMESTAMP|DATE|TIME)\b/;

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(ts|tsx|sql|sh|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** UTC_TIMESTAMP 는 DB 시간대 설정과 상관없이 같다. 결재 지문 SQL 은 앱이 켜질 때 한 번 만들어져 앱의 시각을 넣을 수 없는 이 한 곳만 쓴다(시간대를 바꿔 봐도 같은지는 payment-files.test.ts) */
const ALLOWED = "DATE_SUB(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR), INTERVAL ${FILE_KEEP_YEARS} YEAR)";

describe("DB 시각 함수를 쓰지 않는다", () => {
  it("src·scripts·sql·deploy 에 NOW() 같은 DB 시각 함수가 없다", () => {
    const hits: string[] = [];
    for (const dir of ["src", "scripts", "sql", "deploy"])
      for (const f of filesUnder(path.join(ROOT, dir)))
        fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
          if (CLOCK.test(path.basename(f) === "paymentTables.ts" ? line.replace(ALLOWED, "") : line)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim()}`);
        });
    expect(hits).toEqual([]);
  });
});

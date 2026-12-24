/**
 * 시험은 실패를 삼키지 않는다. 준비·정리 단계에서 `.catch(() => {})` 로 오류를 버리면
 * 준비가 안 된 채 단언이 엉뚱한 자료를 보고 통과하거나, 지우지 못한 시험 자료가 다음 시험을 흔든다.
 * 오류를 기대하는 곳은 오류를 받아(`.catch((e) => …)`) 단언한다. 접속 닫기(`.end()`·`.release()`)와
 * 「DB 가 없으면 DB 시험을 건너뛴다」는 dbUp.ts 만 예외다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = __dirname;
const ALLOWED_FILES = new Set(["dbUp.ts"]);
/** 오류를 받지 않고 버리는 .catch: `.catch(() => …)` */
const SWALLOW = /\.catch\(\s*\(\s*\)\s*=>/g;

describe("시험은 실패를 삼키지 않는다", () => {
  it("tests/ 에 오류를 버리는 .catch 가 없다(접속 닫기·dbUp 만 예외)", () => {
    const hits: string[] = [];
    for (const f of fs.readdirSync(DIR).filter((x) => /\.tsx?$/.test(x) && !ALLOWED_FILES.has(x))) {
      if (path.join(DIR, f) === __filename) continue;
      fs.readFileSync(path.join(DIR, f), "utf8").split("\n").forEach((line, i) => {
        for (const m of line.matchAll(SWALLOW)) {
          const before = line.slice(0, m.index);
          if (/\.(end|release)\(\)\s*$/.test(before)) continue;
          hits.push(`${f}:${i + 1}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });
});

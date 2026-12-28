/** 시험 뒤 정리가 남의 자료까지 지우지 않게: DELETE 의 LIKE 값은 likeStart·likeText 를 거친다(LIKE 의 _ 는 아무 글자나 맞는다) */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { likeStart, likeText } from "./likeStart";

describe("시험 자료 지우기", () => {
  it("_ 와 % 를 글자 그대로 찾는다", () => {
    expect(likeStart("__r")).toBe("\\_\\_r%");
    expect(likeText("50%_a\\")).toBe("50\\%\\_a\\\\");
  });

  it("DELETE 에 쓴 LIKE 는 모두 likeStart·likeText 를 거친다", () => {
    const bad = readdirSync(__dirname).filter((f) => f.endsWith(".test.ts") && f !== "test-cleanup.test.ts").flatMap((f) =>
      readFileSync(join(__dirname, f), "utf8").split("\n").flatMap((line, i) => (/DELETE\b.*\bLIKE\b/.test(line) && !/likeStart\(|likeText\(/.test(line) ? [`${f}:${i + 1}`] : [])));
    expect(bad).toEqual([]);
  });
});

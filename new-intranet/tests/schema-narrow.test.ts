/**
 * 표 바꾸기는 「먼저 넓히고 나중에 좁힌다」(다른 분야 B-03, 규칙은 src/lib/schema.ts 머리말).
 * 지우기·이름 바꾸기·좁히기가 든 sql 파일은 「-- 좁히기: 이유」 표시가 있어야 한다.
 * 표시는 「이 칸을 지금 운영 중인 버전이 이미 안 쓴다」를 확인했다는 뜻이다. 표시 없이 들어가면 배포 도중·되돌린 뒤 지금 버전이 깨진다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { schemaFiles } from "../src/lib/schema";

const DIR = path.resolve(__dirname, "../sql");
/** 문자열 안(준비한 문장 'RENAME TABLE …')까지 본다. 주석은 뺀다 */
const NARROW = /\b(DROP|RENAME|MODIFY|CHANGE|TRUNCATE)\b/i;
/** 이 규칙 전에 이미 운영에 돈 파일(K4-03 지문으로 잠김). 둘 다 지금 버전과 함께 돌 수 있다 */
const BEFORE_RULE: Record<string, string> = {
  "017_widen_quo_num.sql": "칸을 넓히기만 함(MODIFY로 길이를 늘림)",
  "020_partner_account_keep.sql": "새 인트라넷 전용 떠 두는 표를 옮겨 담고 옛 이름을 지움. 그 표는 전환 때만 쓰임",
};

describe("표 바꾸기는 먼저 넓히고 나중에 좁힌다 (다른 분야 B-03)", () => {
  const files = schemaFiles(DIR);
  it("지우기·이름 바꾸기·좁히기가 든 파일엔 「-- 좁히기: 이유」가 있다", () => {
    const bad = files
      .filter(({ file, statements }) => !BEFORE_RULE[file] && statements.some((s) => NARROW.test(s.replace(/^\s*--.*$/gm, ""))))
      .filter(({ file }) => !/^--\s*좁히기:\s*\S/m.test(fs.readFileSync(path.join(DIR, file), "utf8")))
      .map(({ file }) => file);
    expect(bad).toEqual([]);
  });
  it("검사가 실제로 잡는다(예전 파일 두 개는 표시 없이 걸림)", () => {
    const caught = files.filter(({ statements }) => statements.some((s) => NARROW.test(s.replace(/^\s*--.*$/gm, "")))).map((f) => f.file);
    expect(caught).toEqual(expect.arrayContaining(Object.keys(BEFORE_RULE)));
  });
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 로그인해야 보는 화면((app) 아래 모든 page.tsx)은 화면마다 스스로 로그인·권한을 확인해야 한다.
 * 화면 틀(layout)의 확인만 믿으면, 틀과 화면이 따로 그려져 로그인하지 않은 요청의 응답에도 화면 자료가 실려 나간다
 * (2026-11-26 권한 전수조사: 업체 등록·클라이언트 등록 화면에서 실제로 계좌번호가 나갔다).
 */
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe("화면마다 로그인·권한 확인", () => {
  const pages = walk("src/app/(app)").filter((f) => path.basename(f) === "page.tsx");
  it("화면을 찾았다", () => expect(pages.length).toBeGreaterThan(10));
  for (const f of pages)
    it(f, () => expect(fs.readFileSync(f, "utf8")).toMatch(/await require(User|Mgmt|AdminTeam)\(\)/));
});

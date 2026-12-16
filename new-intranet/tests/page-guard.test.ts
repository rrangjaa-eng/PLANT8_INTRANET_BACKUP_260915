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

/**
 * 서버 동작("use server" 파일의 export async function)도 화면과 같다: 화면이 단추를 숨겨도 요청은 직접 보낼 수 있으므로
 * 동작마다 스스로 로그인·권한을 확인해야 한다(2026-12-16 점검 D-16). 다음 함수 전까지를 그 동작의 본문으로 본다.
 */
describe("서버 동작마다 로그인·권한 확인", () => {
  // 이름이 actions.ts 가 아니어도(lineActions·carryActions 등) "use server" 파일이면 모두 본다 (검토 12-16)
  // 로그인 화면의 동작(로그인·로그아웃)은 로그인 전에 부르는 것이라 뺀다
  const files = walk("src/app").filter((f) => !f.startsWith(path.join("src/app", "login")) && /\.tsx?$/.test(f) && /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use server["']/.test(fs.readFileSync(f, "utf8")));
  const acts = files.flatMap((f) => {
    const parts = fs.readFileSync(f, "utf8").split(/^(?=(?:export )?async function )/m);
    // 같은 파일 안에서 먼저 확인하는 도우미(예: ledger의 gate)를 부르는 것도 확인으로 친다
    const helpers = parts
      .filter((x) => x.startsWith("async function ") && /await require(User|Mgmt|AdminTeam)\(\)/.test(x))
      .map((x) => x.match(/^async function (\w+)/)![1]);
    const ok = new RegExp(`(await|return) (require(User|Mgmt|AdminTeam)${helpers.map((h) => `|${h}`).join("")})\\(`);
    return parts
      .filter((x) => x.startsWith("export async function "))
      .map((body) => ({ name: `${f} ${body.match(/^export async function (\w+)/)![1]}`, body, ok }));
  });
  it("서버 동작을 찾았다", () => expect(acts.length).toBeGreaterThan(30));
  for (const a of acts) it(a.name, () => expect(a.body).toMatch(a.ok));
});

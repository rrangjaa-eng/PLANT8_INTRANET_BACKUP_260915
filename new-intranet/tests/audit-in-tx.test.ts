/**
 * 변경 기록은 저장과 같은 트랜잭션에서, 저장한 바로 그 모습으로 남긴다 (결정 2026-12-28 동시-16, 다른 분야 점검의 「기록은 같은 트랜잭션」 결정을 넓힘).
 * 예전엔 프로젝트·법인카드 사용·보유 법인카드·클라이언트·분류의 「바뀐 뒤」 값을 저장 트랜잭션이 끝난 뒤 다시 읽어,
 * 그 틈에 다른 사람(또는 15분 가져오기)이 고친 값이 내 기록에 적히거나, 저장은 됐는데 기록만 빠질 수 있었다.
 * 코드 검사: 화면 동작(src/app)의 audit(…) 은 모두 트랜잭션 연결(c·conn·db)을 넘긴다. 다시 읽은 값을 적는 것만 보던 때에는
 * 화면이 미리 읽어 둔 이름을 트랜잭션 밖에서 적는 것(소분류 추가·사용 중지·지급예정일·페이먼트 삭제)을 놓쳤다(4차 검토 14).
 * 저장과 묶을 것이 없는 곳만 뺀다: 로그인·로그아웃(로그인 기록은 로그인을 내주기 전에 적는다).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));

/** src 안의 audit( 호출마다 괄호 안 글자 */
function auditCalls(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\baudit\(/g)) {
    let depth = 0;
    let i = m.index! + "audit".length;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    out.push(src.slice(m.index! + "audit(".length, i));
  }
  return out;
}

const OUT = new Set(["src/app/login/actions.ts"]);

describe("변경 기록은 저장과 같은 트랜잭션에서 (동시-16)", () => {
  const files = walk(path.join(ROOT, "src", "app"));
  it("변경 기록은 모두 트랜잭션 연결을 넘긴다", () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const a of auditCalls(src)) {
        if (!OUT.has(path.relative(ROOT, f)) && !/,\s*(c|conn|db)\s*$/.test(a)) bad.push(`${path.relative(ROOT, f)}: audit(${a.slice(0, 80)}…`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("기준 자료(업체·클라이언트·카드·분류)의 등록·수정·삭제 기록은 모두 트랜잭션 안에서 남긴다", () => {
    // 지운 뒤 따로 적으면 기록만 빠지거나, 지우기 직전이 아닌 화면에서 읽어 둔 옛 모습이 남는다 (masters.deleteUnused)
    const bad: string[] = [];
    let seen = 0;
    for (const f of files) for (const a of auditCalls(fs.readFileSync(f, "utf8"))) {
      if (!/kind: "(partner|client|cardMaster|category)"/.test(a)) continue;
      seen++;
      if (!/,\s*(c|conn|db)\s*$/.test(a)) bad.push(`${path.relative(ROOT, f)}: audit(${a.slice(0, 80)}…`);
    }
    expect(seen).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
  it("로그인 기록은 로그인을 내주기 전에 적는다", () => {
    const s = fs.readFileSync(path.join(ROOT, "src/app/login/actions.ts"), "utf8");
    expect(s.indexOf('action: "로그인",')).toBeGreaterThan(0);
    expect(s.indexOf('action: "로그인",')).toBeLessThan(s.indexOf("await startSession(m.neo_no"));
  });
  it("트랜잭션 밖에서 방금 저장한 줄을 다시 읽어 기록하지 않는다", () => {
    const bad = files.filter((f) => /const neo = await get\w+\(\w+(\.\w+)?\)/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    expect(bad).toEqual([]);
  });
});

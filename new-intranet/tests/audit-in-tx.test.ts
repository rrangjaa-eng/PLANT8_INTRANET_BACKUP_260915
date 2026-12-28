/**
 * 변경 기록은 저장과 같은 트랜잭션에서, 저장한 바로 그 모습으로 남긴다 (결정 2026-12-28 동시-16, 다른 분야 점검의 「기록은 같은 트랜잭션」 결정을 넓힘).
 * 예전엔 프로젝트·법인카드 사용·보유 법인카드·클라이언트·분류의 「바뀐 뒤」 값을 저장 트랜잭션이 끝난 뒤 다시 읽어,
 * 그 틈에 다른 사람(또는 15분 가져오기)이 고친 값이 내 기록에 적히거나, 저장은 됐는데 기록만 빠질 수 있었다.
 * 코드 검사: 화면 동작(src/app)의 audit(…)은 모두 트랜잭션 연결(c·conn·db)을 넘긴다. 로그인 화면만 뺀다(기록과 묶을 본 저장이 없다).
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

describe("변경 기록은 저장과 같은 트랜잭션에서 (동시-16)", () => {
  const files = walk(path.join(ROOT, "src", "app"));
  it("변경 기록은 모두 트랜잭션 연결을 넘긴다(로그인 화면만 예외)", () => {
    const login = path.join(ROOT, "src", "app", "login") + path.sep;
    const calls = files.filter((f) => !f.startsWith(login)).flatMap((f) => auditCalls(fs.readFileSync(f, "utf8")).map((a) => ({ f, a })));
    expect(calls.length).toBeGreaterThan(30);
    const bad = calls.filter(({ a }) => !/,\s*(c|conn|db),?\s*$/.test(a)).map(({ f, a }) => `${path.relative(ROOT, f)}: audit(${a.slice(0, 80)}…`);
    expect(bad).toEqual([]);
  });
  it("트랜잭션 밖에서 방금 저장한 줄을 다시 읽어 기록하지 않는다", () => {
    const bad = files.filter((f) => /const neo = await get\w+\(\w+(\.\w+)?\)/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    expect(bad).toEqual([]);
  });
});

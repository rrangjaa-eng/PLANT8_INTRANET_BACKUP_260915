import fs from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import config from "../next.config";

const fix = createRequire(import.meta.url)("../scripts/reactReplayFix.cjs") as (s: string) => string;
const FILE = "node_modules/next/dist/compiled/react-dom/cjs/react-dom-client.production.js";

/** 큰 화면을 처음 열 때 화면 전체가 지워졌다 다시 그려지던 오류(React 418)를 빌드할 때 고친다 */
describe("브라우저용 React 이어받기 고침", () => {
  it("지금 설치된 Next 안의 React 에 고칠 자리가 하나 있고, 되풀이하기 전에 이어받던 자리를 되돌린다", () => {
    const out = fix(fs.readFileSync(FILE, "utf8"));
    const at = out.slice(out.indexOf("function replaySuspendedUnitOfWork("));
    expect(at.indexOf("nextHydratableInstance = next.stateNode")).toBeGreaterThan(0);
    expect(at.indexOf("nextHydratableInstance = next.stateNode")).toBeLessThan(at.indexOf("unwindInterruptedWork(current, next)"));
    // 두 번 고치려 하거나 이미 고쳐진 판이면 조용히 넘어가지 않고 멈춘다
    expect(() => fix(out)).toThrow("고칠 자리를 찾지 못했습니다");
  });
  it("운영 빌드의 브라우저 묶음에만 건다", () => {
    const rulesOf = (dev: boolean, isServer: boolean) => {
      const c = { module: { rules: [] as { test: RegExp }[] } };
      config.webpack!(c, { dev, isServer } as never);
      return c.module.rules;
    };
    const [rule] = rulesOf(false, false);
    expect(rule.test.test(FILE)).toBe(true);
    expect(rulesOf(false, true)).toEqual([]);
    expect(rulesOf(true, false)).toEqual([]);
  });
});

import { defineConfig } from "vitest/config";
import fs from "node:fs";
import path from "node:path";

// 「빠른 시험」(npm run test:fast): DB 를 쓰거나 배포 스크립트 같은 다른 프로그램을 부르는 시험 파일은 뺀다. 나머지는 서로 닿는 것이 없어 동시에 돈다.
// 뺄 파일의 이름을 따로 적어 두지 않고 내용으로 가린다: 새 시험이 생겨도 목록을 고칠 일이 없다. 합치기 전에는 늘 「전체」(npm test)를 돌린다
const FAST = process.env.TEST_FAST === "1", DIR = path.resolve(__dirname, "tests");
const slow = FAST ? fs.readdirSync(DIR).filter((f) => f.endsWith(".test.ts") && /dbUp|child_process/.test(fs.readFileSync(path.join(DIR, f), "utf8"))).map((f) => `tests/${f}`) : [];

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // 화면 부품(.tsx)을 시험에서 그려 볼 수 있게(tsconfig 의 jsx: preserve 는 Next 가 쓰는 값이라 시험에서만 바꾼다, 다른 분야 A-04)
  oxc: { jsx: { runtime: "automatic" } },
  // 단언이 하나도 돌지 않은 시험은 실패로 본다(K6-05: 안쪽 조건이 늘 거짓이라 단언 없이 통과하던 시험이 있었다)
  // 시험용 열쇠를 여기 한 곳에서 정한다: 개발자 PC(.env.local)와 GitHub 검사의 환경값이 달라 한쪽에서만 통과하는 일이 없게(비밀값 아님)
  test: { env: { SESSION_SECRET: "vitest-only-key-vitest-only-key-0000" }, include: ["tests/**/*.test.ts"], exclude: slow, globalSetup: FAST ? [] : ["tests/guard.ts"], fileParallelism: FAST, testTimeout: 20000, expect: { requireAssertions: true } },
});

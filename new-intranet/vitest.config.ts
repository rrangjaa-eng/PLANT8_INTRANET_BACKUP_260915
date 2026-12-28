import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // 화면 부품(.tsx)을 시험에서 그려 볼 수 있게(tsconfig 의 jsx: preserve 는 Next 가 쓰는 값이라 시험에서만 바꾼다, 다른 분야 A-04)
  oxc: { jsx: { runtime: "automatic" } },
  // 단언이 하나도 돌지 않은 시험은 실패로 본다(K6-05: 안쪽 조건이 늘 거짓이라 단언 없이 통과하던 시험이 있었다)
  // 시험용 열쇠를 여기 한 곳에서 정한다: 개발자 PC(.env.local)와 GitHub 검사의 환경값이 달라 한쪽에서만 통과하는 일이 없게(비밀값 아님)
  test: { env: { SESSION_SECRET: "vitest-only-key-vitest-only-key-0000" }, include: ["tests/**/*.test.ts"], globalSetup: ["tests/guard.ts"], fileParallelism: false, testTimeout: 20000, expect: { requireAssertions: true } },
});

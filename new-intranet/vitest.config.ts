import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // 화면 부품(.tsx)을 시험에서 그려 볼 수 있게(tsconfig 의 jsx: preserve 는 Next 가 쓰는 값이라 시험에서만 바꾼다, 다른 분야 A-04)
  oxc: { jsx: { runtime: "automatic" } },
  // 단언이 하나도 돌지 않은 시험은 실패로 본다(K6-05: 안쪽 조건이 늘 거짓이라 단언 없이 통과하던 시험이 있었다)
  test: { include: ["tests/**/*.test.ts"], globalSetup: ["tests/guard.ts"], fileParallelism: false, testTimeout: 20000, expect: { requireAssertions: true } },
});

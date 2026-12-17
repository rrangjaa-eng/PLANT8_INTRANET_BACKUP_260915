import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // 단언이 하나도 돌지 않은 시험은 실패로 본다(K6-05: 안쪽 조건이 늘 거짓이라 단언 없이 통과하던 시험이 있었다)
  test: { include: ["tests/**/*.test.ts"], globalSetup: ["tests/guard.ts"], fileParallelism: false, testTimeout: 20000, expect: { requireAssertions: true } },
});

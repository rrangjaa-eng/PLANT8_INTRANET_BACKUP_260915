import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 운영 가져오기 작업은 번들(dist/sync-job.cjs)로 돈다. 번들 안에 섞인 다른 스크립트의 「손으로 실행할 때」 코드가
// 작업 시작을 가로채지 않는지 본다 (검토 12-16: cafe24.ts의 require.main 검사가 번들에서 참이 되어 바로 끝나던 문제)
describe("가져오기 작업 번들", () => {
  it("환경 값 없이 실행하면 자기 확인(PROJECT_ID)에서 멈추고 cafe24 단계로 새지 않는다", () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "syncjob-"));
    try {
      execFileSync("npx", ["esbuild", "scripts/sync-job.ts", "--bundle", "--platform=node", "--target=node22", "--format=cjs", `--outfile=${out}/sync-job.cjs`, "--log-level=error"], { cwd: path.resolve(__dirname, ".."), stdio: "pipe" });
      const r = spawnSync(process.execPath, [`${out}/sync-job.cjs`], { cwd: path.resolve(__dirname, ".."), env: { PATH: process.env.PATH ?? "" } as unknown as NodeJS.ProcessEnv, encoding: "utf8", timeout: 30000 });
      expect(r.stderr).toContain("PROJECT_ID");
      expect(r.stderr).not.toContain("[cafe24]");
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }, 60000);
});

describe("구버전 자료 파일 지문", () => {
  it("cafe24.ts의 지문과 upload-cafe24.sh의 SHA가 같고, 다른 내용은 막는다", async () => {
    const { CAFE24_SHA256, checkCafe24 } = await import("../scripts/cafe24");
    const sh = fs.readFileSync(path.resolve(__dirname, "../deploy/upload-cafe24.sh"), "utf8");
    expect(sh).toContain(`SHA=${CAFE24_SHA256}`);
    expect(() => checkCafe24("SELECT 1;")).toThrow(/지문/);
  });
});

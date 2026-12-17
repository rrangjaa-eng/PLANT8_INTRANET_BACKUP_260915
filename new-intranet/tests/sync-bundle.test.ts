import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 운영 가져오기 작업은 번들(dist/sync-job.cjs)로 돈다. 번들 안에 섞인 다른 스크립트의 「손으로 실행할 때」 코드가
// 작업 시작을 가로채지 않는지 본다 (cafe24.ts의 require.main 검사가 번들에서 참이 되어 바로 끝나던 문제)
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
  it("지문은 cafe24.ts 한 곳에 있고, 셸 스크립트(upload-cafe24.sh·setup-gcp.sh)가 그 줄을 읽어 같은 값을 얻는다", async () => {
    const { CAFE24_SHA256, checkCafe24 } = await import("../scripts/cafe24");
    const root = path.resolve(__dirname, "..");
    for (const [file, varName, pre] of [
      ["deploy/upload-cafe24.sh", "SHA", "HERE=deploy"],
      ["deploy/setup-gcp.sh", "CAFE24_SHA", "APP_DIR=."],
    ] as const) {
      const sh = fs.readFileSync(path.join(root, file), "utf8");
      expect(sh).not.toContain(CAFE24_SHA256); // 값을 따로 적지 않는다
      const line = sh.split("\n").find((l) => l.startsWith(`${varName}="$(sed`));
      expect(line, file).toBeTruthy();
      const r = spawnSync("bash", ["-c", `${pre}; ${line}; printf %s "$${varName}"`], { cwd: root, encoding: "utf8" });
      expect(r.stdout, file).toBe(CAFE24_SHA256);
    }
    expect(() => checkCafe24("SELECT 1;")).toThrow(/지문/);
  });
});

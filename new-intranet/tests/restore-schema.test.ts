/**
 * DB 되살리기(deploy/restore-db.sh)는 저장 막기를 풀기 전에 웹을 새로 켜서 표를 지금 코드에 맞춘다.
 * 되살린 자료의 표 모양은 그 시각 것이라, 그 뒤 배포가 더한 칸(로그인 잠금 등)이 없는 채로 풀면 로그인부터 오류가 난다.
 * 가짜 gcloud 로 스크립트를 처음부터 끝까지 실제로 돌려 부른 차례를 본다.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function run(args: string[], input: string, failUpdate = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-"));
  dirs.push(dir);
  const log = path.join(dir, "calls");
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
[ "$1 $2 $3" != "storage cp -" ] || cat >/dev/null
case "$*" in
  "sql databases describe "*_restoring*) echo "NOT_FOUND: does not exist" >&2; exit 1;;
  "run services update "*) ${failUpdate ? 'echo "revision failed to start" >&2; exit 1' : "exit 0"};;
  *"--format=value(name)"*) case "$*" in *executions*) ;; *) echo op-1;; esac;;
  *"--format=value(state)"*) echo ENABLED;;
  *"--format=value(serviceAccountEmailAddress)"*) echo clone@example.invalid;;
esac
exit 0
`, { mode: 0o755 });
  const id = /^PROJECT_ID=(\S+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1];
  const r = spawnSync("bash", ["deploy/restore-db.sh", id, ...args], { input, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" } });
  const calls = fs.readFileSync(log, "utf8").split("\n");
  const at = (p: RegExp) => calls.findIndex((c) => p.test(c));
  return { r, imported: at(/^sql import sql/), refreshed: at(/^run services update plant8-intranet .*SCHEMA_REFRESHED_AT=\d+/), resumed: at(/scheduler jobs resume/), released: at(/^sql databases delete \S+_restoring/) };
}

describe("되살린 뒤 표 맞추기", () => {
  it("되살리기: 들여온 뒤 웹을 새로 켜고, 그다음에 막기를 푼다", () => {
    const x = run(["2026-12-20 15:00"], "되살리기\n");
    expect(x.r.status, x.r.stdout + x.r.stderr).toBe(0);
    expect(x.imported).toBeGreaterThan(0);
    expect(x.refreshed).toBeGreaterThan(x.imported);
    expect(x.resumed).toBeGreaterThan(x.refreshed);
    expect(x.released).toBeGreaterThan(x.refreshed);
  });
  it("웹이 새로 켜지지 못하면(표 바꾸기 실패) 막은 채로 두고 할 일을 알린다", () => {
    const x = run(["2026-12-20 15:00"], "되살리기\n", true);
    expect(x.r.status).not.toBe(0);
    expect([x.resumed, x.released]).toEqual([-1, -1]);
    expect(x.r.stdout).toContain("--release");
  });
  it("--release 도 같은 차례이고, 실패하면 풀지 않는다", () => {
    const ok = run(["--release"], "풀기\n");
    expect(ok.r.status, ok.r.stdout + ok.r.stderr).toBe(0);
    expect(ok.refreshed).toBeGreaterThan(-1);
    expect(ok.released).toBeGreaterThan(ok.refreshed);
    const bad = run(["--release"], "풀기\n", true);
    expect(bad.r.status).not.toBe(0);
    expect(bad.released).toBe(-1);
  });
});

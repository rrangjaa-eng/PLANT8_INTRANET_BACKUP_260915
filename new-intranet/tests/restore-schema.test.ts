/**
 * DB 되살리기(deploy/restore-db.sh)는 저장 막기를 풀기 전에 웹을 새로 켜서 표를 지금 코드에 맞춘다.
 * 되살린 자료의 표 모양은 그 시각 것이라, 그 뒤 배포가 더한 칸(로그인 잠금 등)이 없는 채로 풀면 로그인부터 오류가 난다.
 * 새로 켜는 명령이 끝나도 표 바꾸기는 아직 돌고 있을 수 있어, 새 웹이 이번 표시를 답할 때까지 기다린다.
 * 가짜 gcloud·curl 로 스크립트를 처음부터 끝까지 실제로 돌려 부른 차례를 본다.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fakeReady, READY_URL_CASE } from "./fakeReady";
import { fakeState } from "./fakeState";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function run(args: string[], input: string, failUpdate = false, ready: Parameters<typeof fakeReady>[2] = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-"));
  dirs.push(dir);
  const log = path.join(dir, "calls");
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
${fakeState(dir)}[ "$1 $2 $3" != "storage cp -" ] || cat >/dev/null
case "$*" in
  "sql databases describe "*_restoring*) echo "NOT_FOUND: does not exist" >&2; exit 1;;
  "run services update "*) ${failUpdate ? 'echo "revision failed to start" >&2; exit 1' : "exit 0"};;
  ${READY_URL_CASE}
  *"--format=value(name)"*) case "$*" in *executions*) ;; *) echo op-1;; esac;;
  *"--format=value(state)"*) echo ENABLED;;
  *"--format=value(serviceAccountEmailAddress)"*) echo clone@example.invalid;;
esac
exit 0
`, { mode: 0o755 });
  fakeReady(dir, log, ready);
  const id = /^PROJECT_ID=(\S+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1];
  const r = spawnSync("bash", ["deploy/restore-db.sh", id, ...args], { input, encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READY_WAIT_SEC: Number.isFinite(ready.oldAnswers ?? 0) && !ready.slow && !ready.cutOff ? "60" : "1" } });
  const calls = fs.readFileSync(log, "utf8").split("\n");
  const at = (p: RegExp) => calls.findIndex((c) => p.test(c));
  const asked = calls.filter((c) => c.startsWith("curl ")).length;
  const maxTimes = calls.flatMap((c) => /^curl .*--max-time (\d+)/.exec(c)?.[1] ?? []).map(Number);
  return { r, asked, maxTimes, lastAsk: calls.map((c) => c.startsWith("curl ")).lastIndexOf(true), imported: at(/^sql import sql/), refreshed: at(/^run services update plant8-intranet .*SCHEMA_REFRESHED_AT=\d+/), resumed: at(/scheduler jobs resume/), released: at(/^sql databases delete \S+_restoring /), loaded: at(/^sql databases create \S+_restoring_loaded /) };
}

describe("되살린 뒤 표 맞추기", () => {
  it("되살리기: 들여온 뒤 웹을 새로 켜고, 그다음에 막기를 푼다", () => {
    const x = run(["2026-12-20 15:00"], "되살리기\n");
    expect(x.r.status, x.r.stdout + x.r.stderr).toBe(0);
    expect(x.imported).toBeGreaterThan(0);
    expect(x.refreshed).toBeGreaterThan(x.imported);
    expect(x.resumed).toBeGreaterThan(x.refreshed);
    expect(x.loaded).toBeGreaterThan(x.imported);
    expect(x.loaded).toBeLessThan(x.refreshed);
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
  it("새 웹이 이번 표시를 답하면 푼다. 예전 버전이 답하거나 아직 준비가 안 됐으면 기다린다", () => {
    for (const ready of [{}, { oldAnswers: 3 }, { oldAnswers: 3, down: true }]) {
      const x = run(["--release"], "풀기\n", false, ready);
      expect(x.r.status, x.r.stdout + x.r.stderr).toBe(0);
      expect(x.asked).toBe((ready.oldAnswers ?? 0) + 1);
      expect(x.lastAsk).toBeGreaterThan(x.refreshed);
      expect(x.released).toBeGreaterThan(x.lastAsk);
    }
  });
  it("기다리는 시간이 끝난 뒤 온 답은 받지 않고, 한 번 묻는 시간도 남은 시간을 넘지 않는다", () => {
    const x = run(["--release"], "풀기\n", false, { slow: 3 });
    expect(x.r.status).not.toBe(0);
    expect(x.released).toBe(-1);
    expect(x.maxTimes.length).toBeGreaterThan(0);
    expect(Math.max(...x.maxTimes)).toBeLessThanOrEqual(1);
  });
  it("답 글자가 다 왔어도 시간 초과·도중 끊김으로 끝난 것은 성공으로 보지 않는다", () => {
    const x = run(["--release"], "풀기\n", false, { cutOff: true });
    expect(x.r.status).not.toBe(0);
    expect(x.asked).toBeGreaterThan(0);
    expect(x.released).toBe(-1);
  });
  it("끝까지 그 답이 없으면 막은 채로 멈추고 다시 하는 법을 알린다", () => {
    for (const [args, input] of [[["--release"], "풀기\n"], [["2026-12-20 15:00"], "되살리기\n"]] as const)
      for (const down of [false, true]) {
        const x = run([...args], input, false, { oldAnswers: Infinity, down });
        expect(x.r.status).not.toBe(0);
        expect(x.asked).toBeGreaterThan(0);
        expect([x.resumed, x.released]).toEqual([-1, -1]);
        expect(x.r.stdout).toContain("저장 막기는 풀지 않았습니다");
        expect(x.r.stdout).toMatch(/다시: bash deploy\/restore-db\.sh \S+ --release/);
      }
  });
});

describe("되살리기를 동시에 두 번 (가짜 gcloud)", () => {
  it("한쪽만 되살리고, 늦은 쪽은 앞선 쪽의 저장 막기·잠금을 지우지 않는다", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gc2-"));
    dirs.push(dir);
    const log = path.join(dir, "calls");
    // 두 실행이 같은 버킷·DB 를 본다. 복제하는 데 시간이 걸려 그동안 둘이 겹친다. 부른 실행을 앞에 적는다
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$WHO $*" >> "${log}"
${fakeState(dir)}[ "$1 $2 $3" != "storage cp -" ] || cat >/dev/null
case "$*" in
  "sql databases describe "*) [ -e "${dir}/db-$4" ] && exit 0; echo "NOT_FOUND: does not exist" >&2; exit 1;;
  "sql databases create "*) touch "${dir}/db-$4"; echo op-1; exit 0;;
  "sql databases delete "*) rm "${dir}/db-$4" 2>/dev/null && exit 0; echo "NOT_FOUND: does not exist" >&2; exit 1;;
  "sql instances clone "*) /bin/sleep 1; echo op-1;;
  ${READY_URL_CASE}
  *"--format=value(name)"*) case "$*" in *executions*) ;; *) echo op-1;; esac;;
  *"--format=value(state)"*) echo ENABLED;;
  *"--format=value(serviceAccountEmailAddress)"*) echo clone@example.invalid;;
esac
exit 0
`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, `db-${/^DB=(\S+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1]}`), "");
    fakeReady(dir, log);
    const id = /^PROJECT_ID=(\S+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1];
    const go = (WHO: string) => new Promise<{ who: string; code: number | null; out: string }>((done) => {
      const p = spawn("bash", ["deploy/restore-db.sh", id, "2026-12-20 15:00"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READY_WAIT_SEC: "60", WHO } });
      let out = "";
      for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (out += d));
      p.on("close", (code) => done({ who: WHO, code, out }));
      p.stdin.end("되살리기\n");
    });
    const both = await Promise.all([go("A"), go("B")]);
    const win = both.find((x) => x.code === 0)!, lose = both.find((x) => x.code !== 0)!;
    expect([win, lose].every(Boolean), both.map((x) => x.out).join("\n----\n")).toBe(true);
    expect(lose.out).toContain("다른 되살리기가 있습니다");
    const calls = fs.readFileSync(log, "utf8").split("\n");
    expect(calls.filter((c) => c.startsWith(`${lose.who} `) && /databases (create|delete)|clone|jobs (pause|resume)|storage rm/.test(c))).toEqual([]);
    expect(calls.filter((c) => /databases delete \S+_restoring /.test(c))).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "bucket-lock"))).toBe(false);
  });
});

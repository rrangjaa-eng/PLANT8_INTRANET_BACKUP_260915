/** 운영 잠금과 배포 함수(deploy/common.sh)를 가짜 gcloud 로 돌림 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DB, PROJECT, common, deployFn, fakeLock, fakeLockCurl, read, rotate, workflow } from "./opsFakes";

describe("배포·비밀 바꾸기·되살리기가 겹치지 않게(운영 잠금 하나)", () => {
  const WEB = "deploy_service --image=x --no-traffic --tag=candidate", JOB = "deploy_job --image=x";
  it("잠금을 얻으면 올리고, 끝나면 푼다", () => {
    for (const c of [WEB, JOB]) {
      const r = deployFn(`lock_take deploy && ${c} && lock_drop && lock_drop`);
      expect(r.status, r.stderr).toBe(0);
      expect(r.calls).toMatch(/run (jobs )?deploy/);
      expect(r.lock).toBe("");
    }
  });
  it("잠금 없이 부르거나, 다른 일이 쥐고 있거나, 확인하지 못하면 올리지 않는다. 남의 잠금은 풀지 않는다", () => {
    for (const c of [WEB, JOB]) {
      expect(deployFn(c).calls).not.toMatch(/run (jobs )?deploy/);
      expect(deployFn(c).status).not.toBe(0);
      for (const o of [{ lock: "rotate-1-1" }, { lock: "restore-1-1" }, { readFail: true }]) {
        const r = deployFn(`trap lock_drop EXIT; lock_take deploy && ${c}`, o);
        expect(r.status).not.toBe(0);
        expect(r.calls).not.toMatch(/run (jobs )?deploy/);
        expect(r.lock).toBe(o.lock ?? "");
      }
    }
  });
  it("둘이 같은 순간에 시작해도 하나만 얻는다(있는지 보고 만드는 것이 아니라, 만들어지면 얻은 것)", () => {
    const fn = read("deploy/common.sh").match(/\nlock_take\(\) \{[\s\S]*?\n\}/)![0];
    expect(fn.indexOf("run jobs create")).toBeLessThan(fn.indexOf("lock_read"));
  });
  it("올리는 사이 잠금이 다른 일로 넘어갔으면 실패해 접속을 넘기지 않고, 그 잠금은 그대로 둔다", () => {
    for (const c of [WEB, JOB]) {
      const r = deployFn(`trap lock_drop EXIT; lock_take deploy && ${c}`, { stolen: true });
      expect(r.status).not.toBe(0);
      expect(r.lock).toBe("rotate-9-9");
    }
  });
  it("자동 배포는 끝난 자동 배포가 남긴 잠금만 이어받는다", () => {
    const r = deployFn("lock_take github && lock_mine && lock_drop", { lock: "github-1-1" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.lock).toBe("");
    // 이름표를 물려받지 않고 새로 얻는다: 그사이 「남은 잠금」을 풀려던 unlock.sh 가 지금 도는 배포의 잠금을 지우지 못하게
    expect(deployFn("lock_take github", { lock: "github-1-1" }).lock).toMatch(/^github-(?!1-1$)/);
    expect(deployFn("lock_take github", { lock: "deploy-1-1" }).status).not.toBe(0);
    expect(deployFn("lock_take deploy", { lock: "github-1-1" }).status).not.toBe(0);
  });
  it("본 잠금과 지우는 순간의 잠금이 다르면(그사이 다른 일이 새로 얻음) 지우지 않는다", () => {
    const r = deployFn("_lock_delete deploy-1-1", { lock: "deploy-1-1", swapTo: "rotate-2-2" });
    expect([r.status, r.lock]).toEqual([2, "rotate-2-2"]);
    const t = deployFn("lock_take github", { lock: "github-1-1", swapTo: "rotate-2-2" });
    expect(t.status).not.toBe(0);
    expect(t.lock).toBe("rotate-2-2");
  });
  it("운영을 바꾸는 gcloud 명령은 모두 바로 앞에서 잠금을 다시 본다(locked). 끝날 때 정리(gtry)와 처음 설치는 뺀다", () => {
    const risky = /gcloud (run services (update|update-traffic|delete)|run jobs (update|delete|deploy)|run deploy|sql databases delete|sql users set-password) /;
    const bad: string[] = [];
    for (const f of fs.readdirSync("deploy").filter((x) => x.endsWith(".sh")))
      read(`deploy/${f}`).split("\n").forEach((l, i, all) => {
        const m = risky.exec(l);
        if (!m || /^\s*#|echo/.test(l) || /(gtry|locked) $/.test(l.slice(0, m.index))) return;
        // 배포 함수는 앞에서 lock_mine 을 부른다. 처음 설치(setup-gcp.sh)의 비밀번호 넣기는 아직 직원이 쓰지 않는 DB 다
        if (all.slice(Math.max(0, i - 6), i).some((x) => /lock_mine \|\| return 1/.test(x)) || (f === "setup-gcp.sh" && /set-password/.test(l))) return;
        bad.push(`${f}:${i + 1}`);
      });
    expect(bad).toEqual([]);
    expect(workflow).toMatch(/common\.sh\n\s+shift_traffic\n/);
    expect(workflow).not.toMatch(/--to-latest/);
  });
  it("관리팀 계정 복구는 잠금을 쥐고, 가장 새 판이 아니라 운영 웹이 쓰는 판의 DB 비밀번호를 읽는다. 처음 설치 말고는 어디서도 가장 새 판을 읽지 않는다", () => {
    expect(deployFn("db_pass").calls).toContain("secrets versions access 5 ");
    const sh = read("deploy/recover-admin.sh");
    expect(sh.indexOf("lock_take setup || exit 1")).toBeGreaterThan(0);
    expect(sh.indexOf("lock_take setup || exit 1")).toBeLessThan(sh.indexOf('DB_PASS="$(db_pass)"'));
    for (const f of fs.readdirSync("deploy").filter((x) => x.endsWith(".sh"))) expect(read(`deploy/${f}`), f).not.toMatch(/versions access latest --secret="\$SECRET_DB_PASS"/);
  });
  it("워크플로는 차례가 온 뒤 이미지를 만들기 전에 얻고, 어떻게 끝나든 마지막에 푼다", () => {
    const yml = read("../.github/workflows/deploy-intranet.yml"), turn = yml.slice(yml.indexOf("id: turn"));
    expect(turn.indexOf("lock_take github")).toBeGreaterThan(0);
    expect(turn.indexOf("lock_take github")).toBeLessThan(turn.indexOf("docker build"));
    expect(turn).toMatch(/if: always\(\) && env\.LOCK_ID != ''\n\s+run: \|\n[^\n]*common\.sh\n\s+lock_drop/);
    expect(turn.indexOf("lock_drop")).toBeGreaterThan(turn.indexOf("update_upload --image"));
  });
  it("운영 웹·가져오기 작업·비밀번호를 바꾸는 스크립트는 모두 잠금을 얻고, 끝날 때 푼다", () => {
    for (const f of fs.readdirSync("deploy").filter((x) => x.endsWith(".sh") && x !== "common.sh")) {
      const sh = read(`deploy/${f}`).split("\n").filter((l) => !l.trimStart().startsWith("#")).join("\n");
      if (!/deploy_service|deploy_job|run services (update|delete)|run jobs (update|delete|execute)|sql databases delete|retain-password|db_pass/.test(sh)) continue;
      expect(sh, f).toMatch(/lock_take \w+ \|\| exit 1/);
      expect(sh, f).toMatch(/lock_drop/);
    }
  });
  it("unlock.sh 는 「풀기」를 적었을 때만 풀고, 되살리기가 안 끝났으면 풀지 않는다", () => {
    const un = (input: string, hold: boolean, swapTo = "") => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unlock-"));
      fs.writeFileSync(path.join(dir, "lock"), "deploy-1-1");
      fakeLockCurl(dir, swapTo);
      fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\n${fakeLock(dir)}case "$*" in "sql databases describe"*) ${hold ? "exit 0" : "echo NOT_FOUND >&2; exit 1"} ;; esac\n`, { mode: 0o755 });
      const r = spawnSync("bash", ["deploy/unlock.sh", PROJECT], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, READ_WAIT_SEC: "0" }, input, encoding: "utf8" });
      return { ...r, left: fs.existsSync(path.join(dir, "lock")) };
    };
    const ok = un("풀기\n", false);
    expect([ok.status, ok.left], ok.stdout + ok.stderr).toEqual([0, false]);
    expect(ok.stdout).toContain("손 배포");
    expect(un("아니\n", false).left).toBe(true);
    expect(un("풀기\n", true).left).toBe(true);
    const late = un("풀기\n", false, "github-2-2");
    expect([late.status, late.left]).toEqual([1, true]);
    expect(late.stdout).toContain("다른 작업이 새로 얻었습니다");
  });
});

describe("가져오기 작업이 아는 웹 커밋(WEB_COMMIT)", () => {
  it("작업을 올릴 때는 지금 직원 접속을 받는 웹의 커밋을 적고, 접속을 넘긴 뒤 다시 적는다(작업이 없으면 건너뜀)", () => {
    expect(deployFn("lock_take deploy && deploy_job --image=x").calls).toContain("WEB_COMMIT=웹커밋");
    expect(deployFn("lock_take deploy && note_web_commit").calls).toMatch(/run jobs update .*WEB_COMMIT=웹커밋/);
    const none = deployFn("note_web_commit", { job: false });
    expect(none.status).toBe(0);
    expect(none.calls).not.toContain("jobs update");
    const yml = read("../.github/workflows/deploy-intranet.yml");
    expect(yml.indexOf("note_web_commit\n")).toBeGreaterThan(yml.indexOf("shift_traffic\n"));
    expect(read("deploy/setup-gcp.sh")).toMatch(/shift_traffic[^\n]*\nnote_web_commit/);
  });
});

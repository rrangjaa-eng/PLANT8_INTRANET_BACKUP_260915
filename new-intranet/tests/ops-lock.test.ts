/** 운영 잠금과 배포 함수(deploy/common.sh)를 가짜 gcloud 로 돌림 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DB, LOCK, PROJECT, UPLOAD, common, deployFn, fakeLock, fakeLockCurl, read, rotate, workflow } from "./opsFakes";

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
    expect(turn.indexOf("lock_drop")).toBeGreaterThan(turn.indexOf("follow_web\n"));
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

describe("잠금 넘겨받기·풀기", () => {
  it("남은 잠금은 지우고 다시 만들지 않고 이름표만 바꿔 넘겨받는다(빈틈이 없다)", () => {
    for (const [cmd, kind] of [["lock_take github", "github"], ["lock_swap github-1-1 restore", "restore"]]) {
      const r = deployFn(cmd, { lock: "github-1-1" });
      expect(r.status, r.stderr).toBe(0);
      expect(r.calls).toMatch(new RegExp(`^PATCH github-1-1 ${kind}-`, "m"));
      expect(r.lock).toMatch(new RegExp(`^${kind}-\\d{10}-[0-9a-f]{24}$`));
    }
    // 그사이 풀렸으면 새로 얻고, 남이 가져갔으면 얻지 못한다
    expect(deployFn("lock_swap github-1-1 restore").lock).toMatch(/^restore-/);
    expect(deployFn("lock_swap github-1-1 restore", { lock: "rotate-1-1" })).toMatchObject({ status: 1, lock: "rotate-1-1" });
  });
  it("주인은 그대로인데 상태 표시만 달라져 거절되면 다시 읽어 푼다. 계속 거절되면 풀지 못했다고 알린다", () => {
    for (const n of [1, 2]) expect(deployFn("lock_take deploy && lock_drop", { conflict: n })).toMatchObject({ status: 0, lock: "" });
    expect(deployFn("lock_take github", { lock: "github-1-1", conflict: 1 }).lock).toMatch(/^github-\d{10}-/);
    const bad = deployFn("lock_take deploy && lock_drop", { conflict: 99 });
    expect(bad.lock).toMatch(/^deploy-/);
    expect(bad.stdout).toContain("deploy/unlock.sh");
  });
  it("같은 순간에 얻으려 해도 이름표가 다르다", () => {
    const [a, b] = deployFn("_lock_id setup; echo; _lock_id setup").stdout.trim().split("\n");
    expect(a).not.toBe(b);
    // Cloud Run 꼬리표 값은 63자까지, 소문자·숫자·붙임표
    expect(a).toMatch(/^[a-z0-9-]{1,63}$/);
  });
  it("넘겨받은 잠금은 작업을 만든 때가 아니라 넘겨받은 때를 보인다", () => {
    expect(deployFn("lock_read", { lock: "github-1766900000-ab" }).stdout.trim()).toBe("github-1766900000-ab 2025-12-28T05:33:20Z");
    expect(deployFn("lock_read", { lock: "github-1-1" }).stdout.trim()).toBe("github-1-1 2026-12-28T10:00:00Z");
  });
  it("되살리기가 끝나지 않았으면(또는 확인하지 못하면) 되살리기 말고는 잠금을 얻지 못하고, 얻었던 것은 도로 푼다", () => {
    for (const hold of [true, "fail"] as const) {
      for (const who of ["deploy", "github", "rotate", "setup", "rollback"]) expect(deployFn(`lock_take ${who}`, { hold }), who).toMatchObject({ status: 1, lock: "" });
      expect(deployFn("lock_take github", { hold, lock: "github-1-1" })).toMatchObject({ status: 1, lock: "" });
      expect(deployFn("lock_take restore", { hold }).status).toBe(0);
    }
    expect(deployFn("lock_take setup", { hold: true }).stderr).toContain("되살리기가 끝나지 않았습니다");
  });
  it("다른 스크립트가 부른 스크립트는 넘겨받은 잠금을 함께 쓰고 풀지 않는다. 그 잠금이 이미 남의 것이면 멈춘다", () => {
    expect(deployFn("LOCK_ID=setup-1-1; lock_take setup && lock_drop", { lock: "setup-1-1" })).toMatchObject({ status: 0, lock: "setup-1-1" });
    expect(deployFn("LOCK_ID=setup-1-1; lock_take setup", { lock: "rotate-1-1" }).status).toBe(1);
    expect(read("deploy/setup-safety.sh")).toContain('LOCK_ID="$LOCK_ID" bash "$HERE/setup-github-deploy.sh"');
  });
  it("설정 스크립트는 운영을 처음 바꾸기 전에 잠금을 얻는다", () => {
    const change = /^\s*(retry )?(db_protect|web_account|job_role|set_lifecycle|deploy_acts_as|gcloud .*(add-iam-policy-binding|remove-iam-policy-binding|(update|patch|pause|execute) ))/;
    for (const f of ["setup-safety.sh", "setup-sync.sh", "setup-github-deploy.sh", "stop-sync.sh", "setup-gcp.sh"]) {
      // 처음 설치(setup-gcp.sh 1~6단계)는 아직 운영이 없다. 함수 안은 부르는 곳을 본다
      const sh = read(`deploy/${f}`).replace(/^\w+\(\) \{\n[\s\S]*?\n\}/gm, "").replace(/^if \[ "\$DEPLOY_ONLY" = 1 \][\s\S]*?\nfi\n\nstep "7\/8/m, "");
      const lines = sh.split("\n"), at = lines.findIndex((l) => /^lock_take/.test(l));
      expect(at, f).toBeGreaterThan(0);
      expect(lines.slice(0, at).filter((l) => change.test(l) && !/web_account_new/.test(l)), f).toEqual([]);
      expect(lines.slice(at).some((l) => change.test(l)), f).toBe(true);
    }
  });
});

describe("웹·가져오기 작업·받는 곳은 한 벌(follow_web)", () => {
  const go = "lock_take github && follow_web";
  it("작업을 올릴 때는 아직 직원 접속을 받는 웹의 커밋을 적는다", () => {
    expect(deployFn("lock_take deploy && deploy_job --image=x").calls).toContain("WEB_COMMIT=웹커밋");
  });
  it("직원 접속을 받는 웹과 다른 것만 그 이미지·커밋으로 맞춘다(접속을 못 넘겼으면 새로 올린 작업이 기존 버전으로 돌아간다)", () => {
    const r = deployFn(go, { job: { app: "새커밋", web: "웹커밋" }, upload: "옛커밋" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toMatch(/run jobs update \S+-sync .*--image=웹이미지 --update-env-vars=APP_COMMIT=웹커밋,WEB_COMMIT=웹커밋/);
    expect(r.calls).toMatch(/run services update \S+-sync-upload .*APP_COMMIT=웹커밋,.*--image=웹이미지/);
    expect(r.calls).toMatch(/run services update-traffic \S+-sync-upload .*--to-latest/);
    // 접속만 넘기고 적지 못한 때: 웹 커밋 표시가 다르다
    const n = deployFn(go, { job: { app: "웹커밋", web: "옛커밋" } });
    expect(n.calls).toMatch(/run jobs update .*WEB_COMMIT=웹커밋/);
    expect(n.calls).not.toMatch(/services update/);
  });
  it("커밋이 아니라 정말 쓰는 이미지로 본다: 커밋을 모르거나(git 없이 손 배포) 같은 커밋을 다시 빌드했어도 웹의 이미지로 맞춘다", () => {
    const web = "a/web@sha256:22", old = "a/web@sha256:11";
    for (const o of [{}, { webCommit: "unknown", job: { app: "unknown", web: "unknown" }, upload: "unknown" }]) {
      const r = deployFn(go, { ...o, imgs: { web, job: old, upload: old } });
      expect(r.status, r.stderr).toBe(0);
      expect(r.calls).toMatch(/run jobs update .*--image=a\/web@sha256:22/);
      expect(r.calls).toMatch(/run services update \S+-upload .*--image=a\/web@sha256:22/);
      // 이미지 지문이 같으면 앞의 이름이 달라도 같은 것
      expect(deployFn("follow_web check", { ...o, imgs: { web, job: "b:꼬리@sha256:22", upload: web } }).stdout).toBe("");
      // 꼬리표만 적힌 작업은 어느 이미지인지 알 수 없어 맞춘다
      expect(deployFn("follow_web check", { ...o, imgs: { web, job: "a/web:커밋", upload: web } }).stdout).toBe("자동 가져오기 작업\n");
    }
  });
  it("받는 곳은 설정이 아니라 정말 올리기를 받는 버전으로 본다. 고쳐도 새 버전이 뜨지 못하면 실패로 끝나고 다시 부르면 또 맞춘다", () => {
    const o = { upload: "옛커밋", stuck: true };
    expect(deployFn("follow_web check", o).stdout).toBe("예전 서버 덤프 받는 곳\n");
    const r = deployFn(go, o);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("맞추지 못했습니다");
    expect(r.calls).toMatch(/run services update \S+-upload .*FOLLOWED_AT=\d+/);
  });
  it("가져오기 설치(setup-sync.sh)는 따로 빌드하지 않고 지금 웹의 이미지·커밋을 쓴다", () => {
    expect(deployFn('use_web_build && echo "$WEB_IMAGE $APP_COMMIT"', { imgs: { web: "i@sha256:1" } }).stdout).toBe("i@sha256:1 웹커밋\n");
    expect(deployFn("use_web_build", { web: { status: {} } }).status).toBe(1);
    const sh = read("deploy/setup-sync.sh");
    expect(sh).not.toContain("--source");
    expect(sh.match(/use_web_build\n(?:[^\n]*\n)?\s*deploy_job --image="\$WEB_IMAGE"/g)?.length).toBe(2);
  });
  it("이미 맞거나 둘 다 없으면 아무것도 바꾸지 않고, check 는 다른 것의 이름만 말한다", () => {
    for (const o of [{}, { job: false as const, upload: false as const }]) expect(deployFn(go, o).calls).not.toMatch(/ update /);
    const c = deployFn("follow_web check", { job: { app: "새커밋", web: "웹커밋" }, upload: "옛커밋" });
    expect(c.stdout).toBe("자동 가져오기 작업\n예전 서버 덤프 받는 곳\n");
    expect(c.calls).not.toMatch(/ update /);
    expect(deployFn("follow_web check").stdout).toBe("");
  });
  it("워크플로는 접속을 넘긴 뒤, 앞 단계가 실패·취소됐어도 잠금을 푸는 것보다 먼저 맞춘다", () => {
    expect(workflow).toMatch(/if: always\(\) && env\.LOCK_ID != ''\n\s+run: \|\n[^\n]*common\.sh\n\s+follow_web\n/);
    const at = ["deploy_job --image", "shift_traffic\n", "follow_web\n", "          lock_drop\n"].map((x) => workflow.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBeGreaterThan(0);
    // 손 배포도 앞이 실패했든 맞춘다
    expect(read("deploy/setup-gcp.sh")).toMatch(/shift_traffic[^\n]*\|\| OK=0\n(#[^\n]*\n)*follow_web \|\| OK=0/);
  });
});

/** 폴더의 st.json(운영 상태)을 읽고 바꾸는 가짜 gcloud 로 스크립트를 돌린다 */
function script(file: string, args: string[], input: string, fake: string, state: Record<string, unknown> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "script-"));
  const st = path.join(dir, "st.json"), log = path.join(dir, "log");
  fs.writeFileSync(st, JSON.stringify(state));
  fs.writeFileSync(path.join(dir, "fake.js"), `const fs = require("fs"); const a = process.argv.slice(2), cmd = a.join(" ");
const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)})); const save = () => fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s));
const say = (o) => console.log(typeof o === "string" ? o : JSON.stringify(o)); const none = () => { console.error("NOT_FOUND"); process.exit(1); };
const no = () => { console.error("실패"); process.exit(1); };
${fake}`);
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\necho "$*" >> "${log}"\n${fakeLock(dir)}case "$*" in "sql databases describe"*) echo NOT_FOUND >&2; exit 1 ;; esac\nexec node "${dir}/fake.js" "$@"\n`, { mode: 0o755 });
  fakeLockCurl(dir);
  const r = spawnSync("bash", [`deploy/${file}`, PROJECT, ...args], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, READ_WAIT_SEC: "0", LOCK_WAIT_SEC: "0" }, input, encoding: "utf8" });
  return { ...r, dir, calls: fs.readFileSync(log, "utf8"), left: fs.existsSync(path.join(dir, "lock")), now: JSON.parse(fs.readFileSync(st, "utf8")) };
}

describe("이전 버전으로 되돌리기(rollback.sh)", () => {
  const rev = (name: string, commit: string, db = "5", o: { sa?: string; ready?: string; svc?: string } = {}) => ({
    metadata: { name, creationTimestamp: "2026-12-28T01:00:00.123456Z", labels: { "serving.knative.dev/service": o.svc ?? LOCK.replace(/-lock$/, "") } }, status: { conditions: [{ type: "Ready", status: o.ready ?? "True" }] },
    spec: { serviceAccountName: o.sa ?? "web@", containers: [{ image: `img-${commit}`, env: [{ name: "APP_COMMIT", value: commit }, { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "d", key: db } } }, { name: "SESSION_SECRET", valueFrom: { secretKeyRef: { name: "s", key: "3" } } }] }] },
  });
  const revs = [rev("r-3", "ccccccc3"), rev("r-2", "bbbbbbb2"), rev("r-1", "aaaaaaa1", "4"), rev("r-0", "0000000", "5", { sa: "old@" }), rev("r-x", "xxxxxxx", "5", { ready: "False" }), rev("r-u", "uuuuuuu", "5", { svc: "다른서비스" })];
  const fake = `const flag = (n) => (a.find((v) => v.startsWith("--" + n + "=")) || "").slice(n.length + 3);
if (cmd.startsWith("run revisions list")) say(s.revs);
else if (cmd.startsWith("run revisions describe")) { const r = s.revs.find((x) => x.metadata.name === a[3]); r ? say(r) : none(); }
else if (cmd.includes("describe ${UPLOAD} ")) none();
else if (cmd.startsWith("run services describe")) say({ status: { latestReadyRevisionName: "r-3", traffic: [{ revisionName: s.at, percent: 100 }] } });
else if (cmd.startsWith("run jobs deploy")) { if (s.noNote) no(); s.note = flag("labels"); save(); }
else if (cmd.startsWith("run jobs describe")) say({ spec: { containers: [{ image: s.img, env: [{ name: "APP_COMMIT", value: s.job }, { name: "WEB_COMMIT", value: s.web }] }] } });
else if (cmd.startsWith("run services update-traffic")) { if (s.stay) no(); s.at = flag("to-revisions").split("=")[0]; save(); if (s.cut) no(); }
else if (cmd.startsWith("run jobs update")) { if (s.noJob) no(); s.img = flag("image"); s.job = s.web = flag("update-env-vars").split("WEB_COMMIT=")[1]; save(); }`;
  const state = { revs, at: "r-3", job: "ccccccc3", web: "ccccccc3", img: "img-ccccccc3" };
  const back = (to: string, o: { input?: string; state?: object } = {}) => script("rollback.sh", to ? [to] : [], o.input ?? "되돌리기\n", fake, { ...state, ...o.state });
  it("버전 이름을 안 주면 목록만 보인다: 가장 새 버전이 아니라 지금 직원 접속을 받는 버전에 표시하고 커밋을 함께 적는다", () => {
    const r = back("", { state: { at: "r-2" } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/2026-12-28 10:00 {2}bbbbbbb {2}r-2 {2}← 지금 직원 접속/);
    expect(r.stdout.match(/← 지금/g)?.length).toBe(1);
    expect(r.calls).not.toMatch(/ update|jobs (create|deploy)/);
  });
  it("잠금을 얻고, 되돌린 때를 먼저 적고, 접속을 옮기고, 가져오기 작업까지 맞춘 뒤 잠금을 푼다", () => {
    const r = back("r-2");
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now).toMatchObject({ at: "r-2", job: "bbbbbbb2", web: "bbbbbbb2" });
    expect(r.now.note).toMatch(/^p8-at=\d{10}$/);
    expect(r.left).toBe(false);
    const at = [`jobs create ${LOCK}`, "run jobs deploy", "update-traffic", "run jobs update"].map((x) => r.calls.indexOf(x));
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(at[0]).toBeGreaterThan(-1);
  });
  it("비밀·실행 계정을 바꾸기 전 버전, 뜨지 못한 버전, 다른 서비스, 없는 버전이면 아무것도 바꾸지 않는다", () => {
    for (const to of ["r-1", "r-0", "r-x", "r-u", "r-없음"]) {
      const r = back(to);
      expect(r.status, to).toBe(1);
      expect(r.stdout, to).toContain("아무것도 바꾸지 않았습니다");
      expect(r.now, to).toEqual(state);
      expect(r.left, to).toBe(false);
    }
    expect(back("r-2", { input: "아니\n" }).calls).not.toContain("jobs create");
  });
  it("접속을 옮긴 답이 끊겨도 정말 받는 버전을 다시 읽어 나머지까지 맞춘다. 옮기지 못했으면 실패로 끝난다", () => {
    const r = back("r-2", { state: { cut: true } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now).toMatchObject({ at: "r-2", job: "bbbbbbb2", img: "img-bbbbbbb2" });
    const n = back("r-2", { state: { stay: true } });
    expect([n.status, n.now.at, n.now.job, n.left]).toEqual([1, "r-3", "ccccccc3", false]);
  });
  it("접속만 옮기고 나머지가 실패했으면 같은 명령을 다시 돌려 이어서 맞춘다. 되돌린 때는 다시 적지 않는다", () => {
    const r = back("r-2", { state: { noJob: true } });
    expect([r.status, r.now.at, r.now.job, r.left]).toEqual([1, "r-2", "ccccccc3", false]);
    const again = back("r-2", { state: { ...r.now, noJob: false, note: "처음" } });
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.now).toMatchObject({ at: "r-2", job: "bbbbbbb2", web: "bbbbbbb2", note: "처음" });
    expect(again.calls).not.toContain("update-traffic");
    // 이미 다 맞으면 아무것도 바꾸지 않고 된 것으로 끝난다
    const same = back("r-3");
    expect([same.status, same.now]).toEqual([0, state]);
  });
  it("되돌린 때를 적지 못하면 접속을 옮기지 않는다(자동 배포가 문제 버전을 다시 올리지 않게)", () => {
    const r = back("r-2", { state: { noNote: true } });
    expect([r.status, r.now.at]).toEqual([1, "r-3"]);
  });
});

describe("손 배포(setup-gcp.sh --deploy-only)", () => {
  // 웹 r-1(옛)이 돌고 있고 배포하면 r-2(새)가 생긴다. cut: 접속은 넘어갔는데 답이 끊김, noDeploy: 새 버전을 못 올림
  const fake = `const flag = (n) => (a.find((v) => v.startsWith("--" + n + "=")) || "").slice(n.length + 3);
if (cmd.includes("sql instances describe")) say(s.db);
else if (cmd.startsWith("run deploy")) { if (s.noDeploy) no(); s.made = "r-2"; save(); }
else if (cmd.startsWith("run services update-traffic")) { if (s.stay) no(); s.at = s.made; save(); if (s.cut) no(); }
else if (cmd.includes("describe ${UPLOAD} ") || cmd.includes("-rotate ")) none();
else if (cmd.startsWith("run services describe")) say(cmd.includes("status.url") ? "http://web" : { spec: { template: { spec: { containers: [{}] } } }, status: { latestReadyRevisionName: s.at, traffic: [{ revisionName: s.at, percent: 100 }] } });
else if (cmd.startsWith("run revisions describe")) say({ spec: { containers: [{ image: "tag", env: [{ name: "APP_COMMIT", value: "unknown" }] }] }, status: { imageDigest: "web@sha256:" + a[3] } });
else if (cmd.startsWith("run jobs describe")) say({ spec: { containers: [{ image: s.job, env: [{ name: "APP_COMMIT", value: "unknown" }, { name: "WEB_COMMIT", value: "unknown" }] }] } });
else if (cmd.startsWith("run jobs update")) { s.job = flag("image"); save(); }
else if (cmd.startsWith("secrets versions describe")) say("x/versions/5");`;
  const db = { settings: { deletionProtectionEnabled: true, backupConfiguration: { enabled: true, binaryLogEnabled: true, transactionLogRetentionDays: 7, backupRetentionSettings: { retainedBackups: 30 } } } };
  const go = (o: object = {}) => script("setup-gcp.sh", ["--deploy-only"], "", fake, { db, at: "r-1", job: "web@sha256:r-1", ...o });
  it("커밋을 몰라도(git 없음) 작업을 새 웹의 이미지로 맞춘다. 접속을 넘긴 답이 끊겨도 정말 받는 버전에 맞추고 실패로 끝난다", () => {
    process.env.DEPLOY_WAIT_SEC = "0";
    const ok = go();
    expect([ok.status, ok.now.at, ok.now.job, ok.left], ok.stdout + ok.stderr).toEqual([0, "r-2", "web@sha256:r-2", false]);
    const cut = go({ cut: true });
    expect([cut.status, cut.now.at, cut.now.job, cut.left], cut.stdout + cut.stderr).toEqual([1, "r-2", "web@sha256:r-2", false]);
    // 넘기지 못했거나 올리지 못했으면 앞선 끊긴 배포가 바꿔 둔 작업을 지금 웹으로 되돌린다
    for (const o of [{ stay: true }, { noDeploy: true }]) {
      const r = go({ ...o, job: "web@sha256:r-9" });
      expect([r.status, r.now.at, r.now.job, r.left], r.stdout + r.stderr).toEqual([1, "r-1", "web@sha256:r-1", false]);
    }
    delete process.env.DEPLOY_WAIT_SEC;
  }, 60_000);
});

describe("전환 30일 뒤 정리(stop-sync.sh)의 15분 실행", () => {
  process.env.UPLOAD_DRAIN_SEC = "0";
  it("마지막 자료를 살펴보기 전에 올리기를 막고, 정리가 멈추면 다시 연다. 정리를 마친 뒤에는 열지 않는다", () => {
    const bad = script("stop-sync.sh", [], "아니\n", fake, { sched: "ENABLED", noClose: true });
    expect(bad.now).toMatchObject({ ingressAtClose: "internal", ingress: "all" });
    for (const o of [{}, { noDelete: true }]) expect(script("stop-sync.sh", [], "", fake, { sched: "ENABLED", ...o }).now).toMatchObject({ ingressAtClose: "internal", ingress: "internal" });
  });
  const fake = `if (cmd.startsWith("scheduler jobs describe")) { if (s.gone) none(); say(s.sched); }
else if (cmd.startsWith("scheduler jobs pause")) { s.sched = "PAUSED"; save(); }
else if (cmd.startsWith("scheduler jobs resume")) { s.sched = "ENABLED"; s.lockAtResume = fs.existsSync(__dirname + "/lock"); save(); }
else if (cmd.startsWith("scheduler jobs delete")) { if (s.noDelete) no(); s.gone = true; save(); }
else if (cmd.startsWith("run services update") && cmd.includes("--ingress=")) { s.ingress = cmd.match(/--ingress=(\\w+)/)[1]; save(); }
else if (cmd.startsWith("run jobs execute")) { s.ingressAtClose = s.ingress; save(); if (s.noClose) no(); }`;
  it("정리가 멈추거나 스케줄러를 못 지우면 다시 켠 뒤에 잠금을 풀고, 작업은 지우지 않는다. 처음부터 꺼져 있던 것은 켜지 않는다", () => {
    for (const bad of [{ noClose: true }, { noDelete: true }]) {
      const r = script("stop-sync.sh", [], "아니\n", fake, { sched: "ENABLED", ...bad });
      expect(r.status).toBe(1);
      expect(r.now).toMatchObject({ sched: "ENABLED", lockAtResume: true });
      expect(r.left).toBe(false);
      expect(r.calls).not.toMatch(/run jobs delete \S+-sync /);
      expect(script("stop-sync.sh", [], "아니\n", fake, { sched: "PAUSED", ...bad }).now.sched).toBe("PAUSED");
    }
    const ok = script("stop-sync.sh", [], "", fake, { sched: "ENABLED" });
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.calls).toMatch(/run jobs delete/);
    expect(ok.calls).not.toContain("scheduler jobs resume");
  });
});

describe("웹 전용 계정으로 바꾸기(setup-safety.sh)", () => {
  const fake = `const u = (x) => x + "@${PROJECT}.iam.gserviceaccount.com";
if (cmd.includes("sql instances describe")) say(s.db);
else if (cmd.startsWith("run services describe") && cmd.includes("status.url")) say("http://web");
else if (cmd.startsWith("run services describe")) say({ spec: { template: { spec: { containers: [{}] } } }, status: { latestReadyRevisionName: "r-new", latestCreatedRevisionName: "r-new", traffic: [{ revisionName: s.pinned ? "r-old" : "r-new", percent: 100 }] } });
else if (cmd.startsWith("run revisions describe")) say({ spec: { serviceAccountName: a[3] === "r-old" ? "old@" : s.sa, containers: [{ image: "i" }] } });
else if (cmd.startsWith("run services update ")) { s.sa = (a.find((v) => v.startsWith("--service-account=")) || "").split("=")[1]; save(); }
else if (cmd.includes("service-accounts describe") && cmd.includes("github")) none();
else if (cmd.startsWith("projects get-iam-policy")) say("roles/secretmanager.secretAccessor\\nroles/cloudsql.client");
else if (cmd.startsWith("projects remove-iam-policy-binding")) { s.removedLocked = fs.existsSync(__dirname + "/lock"); save(); }
else if (cmd.includes("uptime list-configs")) say([{ name: "c/1", monitoredResource: { labels: { host: "http://web" } }, httpCheck: { path: "/login" } }]);
else if (cmd.includes("policies list")) say([]);
else if (cmd.includes("policies create")) { (s.made = s.made || []).push(fs.existsSync(__dirname + "/lock")); save(); }`;
  const db = { settings: { deletionProtectionEnabled: true, backupConfiguration: { enabled: true, binaryLogEnabled: true, transactionLogRetentionDays: 7, backupRetentionSettings: { retainedBackups: 30 } } } };
  it("직원 접속이 이전 버전에 묶여 있으면(가장 새 설정은 전용 계정이라도) 기본 계정 권한을 떼지 않는다", () => {
    const r = script("setup-safety.sh", ["a@b.co"], "", fake, { db, pinned: true, sa: "web@" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("기본 계정 권한은 떼지 않았습니다");
    expect(r.calls).not.toContain("remove-iam-policy-binding");
    expect(r.left).toBe(false);
  });
  it("접속을 받는 버전이 전용 계정이면 잠금을 쥔 채 뗀다", () => {
    const web = `${/^WEB_SA_NAME=(.+)$/m.exec(read("deploy/config.env"))![1].trim()}@${PROJECT}.iam.gserviceaccount.com`;
    const r = script("setup-safety.sh", ["a@b.co"], "", fake, { db, sa: web });
    expect(r.now.removedLocked, r.stdout + r.stderr).toBe(true);
    // 경보도 끝까지 잠금을 쥔 채 만든다(stop-sync.sh 가 작업·경보를 지우는 것과 겹치지 않게)
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.made.length).toBeGreaterThan(3);
    expect(r.now.made.every(Boolean)).toBe(true);
    expect(r.left).toBe(false);
  });
});

describe("방금 만든 계정에 권한 주기(deploy_acts_as)", () => {
  const fast = "sleep() { :; }; ";
  it("이번에 만든 계정은 조회가 아직 「없음」이라도 건너뛰지 않고 권한을 준다. 끝내 안 되면 실패한다", () => {
    const made = `${fast}sa_make "$JOB_SA" "$JOB_SA_NAME" 설명 && deploy_acts_as "$JOB_SA"`;
    const ok = deployFn(made, { noSa: "*" });
    // 자동 배포 계정은 이번에 만든 것이 아니고 정말 없으므로 건너뛴다
    expect([ok.status, /add-iam-policy-binding/.test(ok.calls)]).toEqual([0, false]);
    const both = `${fast}sa_make "$DEPLOY_SA" "$DEPLOY_SA_NAME" 설명 && sa_make "$JOB_SA" "$JOB_SA_NAME" 설명 && deploy_acts_as "$JOB_SA"`;
    expect(deployFn(both, { noSa: "*" }).calls).toMatch(/add-iam-policy-binding \S+ .*serviceAccountUser/);
    expect(deployFn(both, { noSa: "*", noBind: true }).status).toBe(1);
  });
  it("계정은 어느 스크립트든 sa_make 로만 만든다", () => {
    for (const f of fs.readdirSync("deploy").filter((x) => x.endsWith(".sh") && x !== "common.sh")) expect(read(`deploy/${f}`), f).not.toMatch(/^[^#\n]*service-accounts create/m);
  });
});

/**
 * 근무 시간 배포 미루기(2026-12-28 사용자 결정): 규칙 한 곳(src/lib/deployWindow.ts)과
 * 그 값을 쓰는 셸(deploy/common.sh deploy_window)·설정(deploy/config.env)·워크플로(정해진 배포 시각·관문)가 서로 같은지.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { URGENT_LABEL, WORK_FROM, WORK_TO, deployDueAt, inWorkHours } from "@/lib/deployWindow";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
const workflow = read("../.github/workflows/deploy-intranet.yml");
const cfg = (k: string) => read("deploy/config.env").match(new RegExp(`^${k}=(\\S+)$`, "m"))?.[1];

function shellWindow(ev: string, t: Date, labels = "") {
  const r = spawnSync("bash", ["-c", `. deploy/common.sh; deploy_window "$1" "$2" "$3"`, "_", ev, String(Math.floor(t.getTime() / 1000)), labels], {
    env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8",
  });
  const [go, why] = r.stdout.split("\n");
  return { go, why, err: r.stderr };
}

describe("근무 시간 판정", () => {
  it("평일 9시~19시 전(한국)만 근무 시간, 주말은 아님", () => {
    expect(inWorkHours(new Date("2026-12-24T00:00:00Z"))).toBe(true); // 목 09:00
    expect(inWorkHours(new Date("2026-12-23T23:59:00Z"))).toBe(false); // 목 08:59
    expect(inWorkHours(new Date("2026-12-24T09:59:00Z"))).toBe(true); // 목 18:59
    expect(inWorkHours(new Date("2026-12-24T10:00:00Z"))).toBe(false); // 목 19:00
    expect(inWorkHours(new Date("2026-12-26T03:00:00Z"))).toBe(false); // 토 12:00
    expect(inWorkHours(new Date("2026-12-25T03:00:00Z"))).toBe(true); // 성탄절(금)도 평일처럼(공휴일 목록 없음, 사용자 결정)
  });
  it("근무 시간에 합친 것은 그날 19시(한국)에, 아니면 곧바로 배포되기로 한다", () => {
    expect(deployDueAt(new Date("2026-12-24T01:30:00Z")).toISOString()).toBe("2026-12-24T10:00:00.000Z");
    expect(deployDueAt(new Date("2026-12-24T12:00:00Z")).toISOString()).toBe("2026-12-24T12:00:00.000Z");
  });
});

describe("셸·설정·워크플로가 같은 규칙", () => {
  it("config.env 값이 규칙 한 곳과 같다", () => {
    expect(cfg("WORK_HOURS")).toBe(`${String(WORK_FROM).padStart(2, "0")}-${WORK_TO}`);
    expect(cfg("URGENT_LABEL")).toBe(URGENT_LABEL);
  });
  it("정해진 배포는 평일 WORK_TO 시(한국) = UTC 9시간 앞", () => {
    expect(workflow).toMatch(new RegExp(`cron: "0 ${WORK_TO - 9} \\* \\* 1-5"`));
  });
  it("셸 판정이 한 주 내내(30분마다) TS 판정과 같다", () => {
    const start = Date.parse("2026-12-20T15:00:00Z"); // 월 00:00(한국)
    const times = Array.from({ length: 7 * 48 }, (_, i) => new Date(start + i * 30 * 60_000));
    const r = spawnSync("bash", ["-c", `. deploy/common.sh; for t in "$@"; do deploy_window push "$t" "" | head -1; done`, "_",
      ...times.map((t) => String(t.getTime() / 1000))], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" });
    const got = r.stdout.trim().split("\n");
    expect(got.length).toBe(times.length);
    expect(times.filter((t, i) => got[i] !== (inWorkHours(t) ? "wait" : "go")).map((t) => t.toISOString())).toEqual([]);
  });
  it("「급함」 표시·손으로 돌림·정해진 배포는 근무 시간에도 곧바로", () => {
    const work = new Date("2026-12-24T03:00:00Z");
    expect(shellWindow("push", work).why).toContain("Run workflow");
    expect(shellWindow("push", work, `문서\n${URGENT_LABEL}`).go).toBe("go");
    expect(shellWindow("push", work, `${URGENT_LABEL}아님`).go).toBe("wait");
    expect(shellWindow("workflow_dispatch", work).go).toBe("go");
    expect(shellWindow("schedule", work).go).toBe("go");
  });
  it("근무 시간인지는 배포를 시작한 때가 아니라 합친 커밋의 시각으로 본다(뒤처짐 경고와 같은 때)", () => {
    expect(workflow).toContain('deploy_window "$GITHUB_EVENT_NAME" "$(git show -s --format=%ct "$GITHUB_SHA")" "$LABELS"');
  });
  it("시험 주소(candidate)는 앞 단계가 실패해도 지운다", () => {
    expect(workflow).toMatch(/if: always\(\) && steps\.turn\.outputs\.go == 'true'\n\s*run: \|\n\s*[^\n]*common\.sh\n\s*drop_candidate /);
    // 잠금을 잃었으면 다른 배포의 시험 주소일 수 있어 건드리지 않는다
    expect(read("deploy/common.sh")).toMatch(/drop_candidate\(\) \{ locked gcloud run services update-traffic [^\n]*--remove-tags=candidate/);
  });
  it("미루면 검사·배포를 건너뛰고, PR 은 늘 검사한다", () => {
    expect(workflow).toMatch(/gate:[\s\S]*?pull-requests: read[\s\S]*?deploy_window/);
    expect(workflow).toMatch(/check:[\s\S]*?needs: gate\n\s*if: \$\{\{ !cancelled\(\) && \(github\.event_name == 'pull_request' \|\| needs\.gate\.outputs\.go == 'true'\) \}\}/);
    expect(workflow).toMatch(/deploy:[\s\S]*?needs: \[gate, check\][\s\S]*?if: [^\n]*needs\.gate\.outputs\.go == 'true'/);
  });
  it("검사를 나눠 돌려도 모든 시험 파일이 한 번씩 돌고, 시험이 아닌 검사도 빠지지 않으며, 하나라도 실패하면 배포하지 않는다", () => {
    const check = workflow.slice(workflow.indexOf("\n  check:"), workflow.indexOf("\n  deploy:"));
    const shards = JSON.parse(/\n\s*shard: (\[[\d, ]+\])\n/.exec(check)![1]) as number[];
    // 조각 번호가 1부터 빠짐없어야 「번호/조각 수」로 나눈 것을 모으면 전체다
    expect(shards).toEqual(shards.map((_, i) => i + 1));
    expect(check).toContain("npx vitest run --shard=${{ matrix.shard }}/${{ strategy.job-total }} ");
    // 한 조각에서만 돌리는 단계는 있는 조각을 가리킨다
    const only = [...check.matchAll(/matrix\.shard == (\d+)/g)].map((m) => Number(m[1]));
    expect(only).toHaveLength(4);
    for (const n of only) expect(shards).toContain(n);
    for (const run of ["npm audit ", "npm run typecheck", "docker build "]) expect(check).toContain(`run: ${run}`);
    // 눌러 보는 시험은 자동 시험의 DB 를 비우므로 그 뒤에 돈다
    expect(check.indexOf("npm run test:press")).toBeGreaterThan(check.indexOf("npx vitest run"));
    // 조각의 실패를 삼키면 배포 작업(needs: check)이 성공으로 본다
    expect(check).not.toContain("continue-on-error");
    expect(workflow.slice(workflow.indexOf("\n  deploy:"))).toMatch(/needs: \[gate, check\]\n(\s*#[^\n]*\n)*\s*if: (?![^\n]*(always|cancelled|failure)\()/);
  });
  it("관문(정해진 배포)과 배포 작업(차례가 온 뒤)이 같은 판정을 쓰고, 건너뛰면 배포 작업의 뒤 단계가 하나도 돌지 않는다", () => {
    expect(workflow.match(/deploy_skip "\$GITHUB_EVENT_NAME" "\$GITHUB_SHA"/g)?.length).toBe(2);
    const deploy = workflow.slice(workflow.indexOf("\n  deploy:"));
    expect(deploy).toMatch(/concurrency:\n\s*group: \S+\n\s*cancel-in-progress: false\n\s*queue: max\n/);
    expect(deploy).toMatch(/uses: actions\/checkout@v4\n\s*with:\n\s*fetch-depth: 0/);
    const after = deploy.slice(deploy.indexOf("id: turn")).split(/\n {6}- /).slice(1);
    expect(after.length).toBeGreaterThan(5);
    // 둘만 다르다: 건너뛸 때도 이미 얻은 잠금을 풀어야 하고(tests/ops-lock.test.ts), 앞선 배포가 못 맞춘 작업·받는 곳은 맞춘다(웹은 안 바꿈)
    expect(after.filter((s) => !/^name: (운영 잠금 풀기|가져오기 작업·받는 곳을 웹과)/.test(s)).filter((s) => !/\n {8}if: [^\n]*steps\.turn\.outputs\.go == 'true'/.test(s)).map((s) => s.split("\n")[0])).toEqual([]);
  });
});

describe("워크플로의 「정하기」 단계", () => {
  const step = /id: decide[\s\S]*?run: \|\n([\s\S]*?)\n\n/.exec(workflow)![1].replace(/^ {10}/gm, "").replace(". new-intranet/deploy/common.sh", ". deploy/common.sh");
  /** gh 가 failures 번 실패한 뒤 표시를 답한다. stubs: common.sh 뒤에 덮어쓸 함수 */
  const decide = (ev: string, o: { failures?: number; labels?: string; stubs?: string; event?: unknown } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decide-"));
    fs.writeFileSync(path.join(dir, "gh"), `#!/usr/bin/env bash\necho x >> "${dir}/n"\n[ "$(wc -l < "${dir}/n")" -gt ${o.failures ?? 0} ] || { echo 502 >&2; exit 1; }\ncase "$*" in */events*) printf '%s\\n' '${JSON.stringify(o.event ?? { event: "merged", created_at: "2026-12-24T03:00:00Z" })}' ;; *) echo '${JSON.stringify([{ number: 7, merge_commit_sha: "abc", merged_at: "2026-12-24T03:00:00Z", labels: o.labels ? [{ name: o.labels }] : [] }])}' ;; esac\n`, { mode: 0o755 });
    // 합친 때는 목요일 낮(근무 시간)
    fs.writeFileSync(path.join(dir, "git"), `#!/usr/bin/env bash\n[ "$1" != show ] || { echo ${Date.parse("2026-12-24T03:00:00Z") / 1000}; exit 0; }\necho abc\n`, { mode: 0o755 });
    const r = spawnSync("bash", ["-e", "-c", step.replace(". deploy/common.sh", `. deploy/common.sh; ${o.stubs ?? ""}`)], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READ_WAIT_SEC: "0", GITHUB_EVENT_NAME: ev, GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc", GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "sum") }, encoding: "utf8",
    });
    return { ...r, go: fs.existsSync(path.join(dir, "out")) ? fs.readFileSync(path.join(dir, "out"), "utf8").trim() : "" };
  };
  it("PR 표시 조회가 잠깐 실패하면 다시 읽고, 끝내 못 읽으면 「표시 없음」이 아니라 실패로 끝난다", () => {
    expect(decide("push", { failures: 2, labels: URGENT_LABEL }).go).toBe("go=true");
    expect(decide("push").go).toBe("go=false");
    const r = decide("push", { failures: 9 });
    expect([r.status, r.go]).toEqual([1, ""]);
    expect(r.stdout).toContain("표시");
  });
  it("「급함」은 지금이 아니라 합칠 때의 표시로 본다(뒤처짐 경고와 같은 함수): 합친 뒤 떼면 급함, 합친 뒤 붙이면 아님", () => {
    const ev = (event: string) => ({ event, created_at: "2026-12-24T03:01:00Z", label: { name: URGENT_LABEL } });
    const off = decide("push", { event: ev("unlabeled") });
    expect(off.go, off.stderr).toBe("go=true");
    expect(decide("push", { labels: URGENT_LABEL, event: ev("labeled") }).go).toBe("go=false");
    // 부르는 파일은 다른 파일을 불러오지 않아야 Node 가 그대로 읽는다
    expect(read("src/lib/deployWindow.ts")).not.toMatch(/^import /m);
  });
  it("정해진 배포는 웹을 건너뛰어도 가져오기 작업·받는 곳이 웹과 다른 버전이면 배포 작업까지 간다", () => {
    const skip = "deploy_skip() { echo 이미있음; };";
    expect(decide("schedule", { stubs: `${skip} follow_web() { :; }` }).go).toBe("go=false");
    const r = decide("schedule", { stubs: `${skip} follow_web() { [ "$1" = check ] && printf '가\\n나\\n'; }` });
    expect(r.go, r.stderr).toBe("go=true");
    expect(r.stdout).toContain("이미있음 웹과 버전이 다른 것만 맞춥니다: 가, 나");
    expect(decide("schedule", { stubs: `${skip} follow_web() { return 1; }` }).status).toBe(1);
  });
});

describe("빌드하는 사이 취소된 배포는 접속을 넘기지 않는다", () => {
  const deploy = workflow.slice(workflow.indexOf("\n  deploy:"));
  const steps = deploy.split(/\n {6}- /).slice(1);
  const step = (name: string) => steps.find((s) => s.startsWith(`name: ${name}`))!;
  /** skips: 다시 볼 때마다의 판정(빈 글 = 올림, FAIL = 읽지 못함) */
  const go = (name: string, skip: string, ev = "push") => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "off-"));
    const body = /run: \|\n([\s\S]*?)(\n\n|$)/.exec(step(name))![1].replace(/^ {10}/gm, "").replace(". new-intranet/deploy/common.sh", `. deploy/common.sh; deploy_skip() { echo "skip $*" >> "${dir}/log"; ${skip === "FAIL" ? "return 1" : `printf '${skip}'`}; }; gexists() { :; }; deploy_job() { echo job >> "${dir}/log"; }; shift_traffic() { echo shift >> "${dir}/log"; }`);
    const r = spawnSync("bash", ["-e", "-c", body], { env: { ...process.env, PROJECT_ID: "", IMAGE: "x", GITHUB_EVENT_NAME: ev, GITHUB_SHA: "abc", GITHUB_ENV: path.join(dir, "env"), GITHUB_STEP_SUMMARY: path.join(dir, "sum") }, encoding: "utf8" });
    const opt = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "");
    return { status: r.status, out: r.stdout + r.stderr, log: opt("log"), env: opt("env"), sum: opt("sum") };
  };
  it.each([["자동 가져오기 작업 갱신", "job"], ["직원 접속을 새 버전으로 넘기기", "shift"]])("%s: 바꾸기 바로 앞에 차례가 왔을 때와 같은 판단을 한 번 더 한다", (name, act) => {
    for (const ev of ["push", "schedule", "workflow_dispatch"]) {
      const ok = go(name, "", ev);
      expect([ok.status, ok.log, ok.env], ok.out).toEqual([0, `skip ${ev} abc again\n${act}\n`, ""]);
    }
    const off = go(name, "뒤에 합친 것이 되돌림");
    expect([off.status, off.log], off.out).toEqual([0, "skip push abc again\n"]);
    expect(off.env).toBe("CALLED_OFF=1\n");
    expect(off.sum).toContain("뒤에 합친 것이 되돌림");
    expect(off.sum).toContain("넘기지 않았습니다");
    // 판단에 쓸 것을 읽지 못하면 넘기지 않고 실패로 끝난다
    const blind = go(name, "FAIL");
    expect(blind.status).not.toBe(0);
    expect(blind.log).not.toContain(act);
  });
  it("취소됐으면 접속 넘기기와 「운영 배포 완료」를 하지 않고, 작업은 지금 웹에 맞춰 되돌린다", () => {
    for (const n of ["직원 접속을 새 버전으로 넘기기", "결과"]) expect(step(n)).toMatch(/\n {8}if: steps\.turn\.outputs\.go == 'true' && env\.CALLED_OFF != '1'\n/);
    expect(step("가져오기 작업·받는 곳을")).toMatch(/if: always\(\) && env\.LOCK_ID != ''/);
  });
});

describe("이미 올라간 것·되돌린 것을 다시 올리지 않기(deploy_skip)", () => {
  // 커밋 넷: 처음 → 앱1 → 문서(앱 안 바뀜) → 앱2
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "skip-"));
  const git = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).stdout.trim();
  const when = (d: string) => { process.env.GIT_COMMITTER_DATE = d; };
  const put = (f: string, text: string, at = "2026-12-24T01:00:00Z") => {
    when(at);
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
    git("add", "-A");
    git("commit", "-qm", f);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", repo);
  for (const f of ["common.sh", "config.env"]) {
    fs.mkdirSync(path.join(repo, "new-intranet/deploy"), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), "deploy", f), path.join(repo, "new-intranet/deploy", f));
  }
  const base = put("new-intranet/a.ts", "0"), app1 = put("new-intranet/a.ts", "1"), doc = put("README.md", "글", "2026-12-24T03:00:00Z"), app2 = put("new-intranet/a.ts", "2", "2026-12-24T05:00:00Z");
  delete process.env.GIT_COMMITTER_DATE;
  // main 에 없는 가지(app1 에서 갈라짐)
  git("checkout", "-qb", "side", app1);
  const side = put("new-intranet/b.ts", "s");
  delete process.env.GIT_COMMITTER_DATE;
  git("checkout", "-q", "main");
  const head = (sha: string) => git("update-ref", "refs/heads/main", sha);
  afterEach(() => { head(app2); });
  /** serving: 직원 접속을 받는 버전의 커밋, latest: 가장 새로 만든 버전의 커밋 */
  function skip(ev: string, sha: string, serving: string, latest = serving, rollbackAt = "") {
    const r = run(ev, sha, serving, latest, "", rollbackAt);
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim();
  }
  /** fail: 그 글자가 든 gcloud 명령은 실패(권한·일시 오류) */
  function run(ev: string, sha: string, serving: string, latest: string, fail: string, rollbackAt = "", again = "") {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skipbin-"));
    const rev = (c: string) => JSON.stringify({ spec: { containers: [{ env: [{ name: "APP_COMMIT", value: c }] }] } });
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
[ -n "${fail}" ] && [[ "$*" == *"${fail}"* ]] && { echo UNAVAILABLE >&2; exit 1; }
case "$*" in
  "run jobs describe"*-rollback" "*) ${rollbackAt ? `echo '{"metadata":{"labels":{"p8-at":"${Date.parse(rollbackAt) / 1000}"}}}'` : "echo NOT_FOUND >&2; exit 1"} ;;
  "run services describe"*) echo '{"status":{"latestCreatedRevisionName":"r-latest","traffic":[{"revisionName":"r-serving","percent":100}]}}' ;;
  "run revisions describe r-serving"*) echo '${rev(serving)}' ;;
  "run revisions describe r-latest"*) echo '${rev(latest)}' ;;
esac
`, { mode: 0o755 });
    return spawnSync("bash", ["-c", `. "${repo}/new-intranet/deploy/common.sh"; deploy_skip "$1" "$2" "$3"`, "_", ev, sha, again], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READ_WAIT_SEC: "0" }, encoding: "utf8",
    });
  }
  it("기다리는 사이 더 새 버전이 올라갔으면 어떤 배포든 건너뛴다", () => {
    for (const ev of ["push", "schedule", "workflow_dispatch"]) expect(skip(ev, app1, app2)).toContain("이미 더 새 버전");
  });
  it("운영이 옛 버전이면 올린다", () => {
    for (const ev of ["push", "schedule", "workflow_dispatch"]) expect(skip(ev, app2, app1)).toBe("");
  });
  it("정해진 배포는 배포 대상이 같으면(문서만 바뀜) 건너뛰고, 손으로 돌린 것은 같은 커밋이라도 올린다", () => {
    expect(skip("schedule", doc, app1)).toContain("이미 다 들어 있어");
    expect(skip("workflow_dispatch", app2, app2)).toBe("");
  });
  it("기다리던 자동 배포(push)도 같은 코드가 이미 올라갔으면 또 올리지 않는다", () => {
    expect(skip("push", app2, app2)).toContain("이미 다 들어 있어");
  });
  it("이전 버전으로 되돌리기 전에 합쳐진 코드는 자동으로 다시 올리지 않는다. 그 뒤 합친 것과 Run workflow 는 올린다", () => {
    const after2 = "2026-12-24T06:00:00Z", before2 = "2026-12-24T04:00:00Z";
    for (const ev of ["push", "schedule"]) {
      expect(skip(ev, app2, base, app1, after2)).toContain("되돌리기(12월 24일 15:00) 전에 합쳐진");
      expect(skip(ev, app2, base, app1, before2)).toBe("");
      // 되돌린 뒤 배포 대상 밖의 문서만 합쳐졌으면 아직 고친 것이 아니다
      expect(skip(ev, doc, base, base, "2026-12-24T02:00:00Z")).toContain("전에 합쳐진");
    }
    expect(skip("workflow_dispatch", app2, base, app1, after2)).toBe("");
    expect(run("push", app2, base, app1, "-rollback").status).toBe(1);
  });
  it("뒤에 합친 것이 변경을 취소했으면(운영과 같은 코드) 검사가 늦게 끝난 취소된 커밋을 어떤 배포로도 올리지 않는다", () => {
    // app2 를 취소해 app1 로 돌아감 → 그 뒤 다른 것(app3)
    git("checkout", "-q", "main");
    const back = put("new-intranet/a.ts", "1"), app3 = put("new-intranet/a.ts", "3");
    delete process.env.GIT_COMMITTER_DATE;
    for (const tip of [back, app3]) {
      head(tip);
      expect(skip("push", back, app1)).toContain("이미 다 들어 있어"); // 취소한 것이 먼저 차례를 얻어 건너뜀
      for (const ev of ["push", "schedule", "workflow_dispatch"]) expect(skip(ev, app2, app1), ev).toContain("되돌려 건너뜁니다");
      // 취소한 것이 운영과 다르면(운영이 더 옛것) 제 차례에 올라가 바로잡으므로 앞의 것을 막지 않는다
      expect(skip("push", app2, base)).toBe("");
    }
    expect(skip("push", app3, app1)).toBe("");
    // 급한 것 뒤에 일반 합침(저녁까지 미룸)이 들어와도 급한 것은 올라간다
    expect(skip("push", app2, doc)).toContain("되돌려");
    expect(skip("push", app1, base)).toBe("");
    git("reset", "-q", "--hard", app2);
  });
  it("새 버전을 이미 올려 둔 뒤 다시 볼 때(again)는 그 버전을 「올려 봤는데 접속을 못 받는 것」으로 보지 않고, 취소된 것은 똑같이 거른다", () => {
    const again = (ev: string, sha: string, serving: string, latest: string) => run(ev, sha, serving, latest, "", "", "again").stdout.trim();
    for (const ev of ["push", "schedule", "workflow_dispatch"]) expect(again(ev, app2, app1, app2), ev).toBe("");
    expect(skip("schedule", app2, app1, app2)).toContain("이미 올려 본 버전");
    git("checkout", "-q", "main");
    put("new-intranet/a.ts", "1");
    delete process.env.GIT_COMMITTER_DATE;
    for (const ev of ["push", "schedule", "workflow_dispatch"]) expect(again(ev, app2, app1, app2), ev).toContain("되돌려 건너뜁니다");
    git("reset", "-q", "--hard", app2);
  });
  it("main 에 없는 커밋은 올리지 않고, 운영과 앞뒤를 견줄 수 없으면 main 의 최신 코드만 올린다", () => {
    for (const ev of ["push", "schedule", "workflow_dispatch"]) {
      expect(skip(ev, side, base)).toContain("지금 main 에 없어");
      for (const odd of [side, "unknown", "0".repeat(40)]) {
        expect(skip(ev, doc, odd)).toContain("견줄 수 없고");
        expect(skip(ev, app2, odd)).toBe("");
      }
    }
  });
  it("올려 봤지만 접속을 받지 않는 것(시험 접속 실패·되돌림)은 정해진 배포가 저절로 다시 올리지 않는다. 손으로 돌리거나 고친 것을 합치면 올린다", () => {
    head(doc);
    expect(skip("schedule", app1, base, app1)).toContain("직원 접속을 받고 있지 않습니다");
    expect(skip("schedule", doc, base, app1)).toContain("직원 접속을 받고 있지 않습니다");
    expect(skip("workflow_dispatch", app1, base, app1)).toBe("");
    head(app2);
    expect(skip("schedule", app2, base, app1)).toBe("");
  });
  it("운영 버전에 커밋 표시가 없으면(손 배포) 올린다", () => {
    expect(skip("schedule", app2, "unknown")).toBe("");
  });
  it("운영 버전이나 main 을 읽지 못하면 넘겨짚지 않고 배포를 멈춘다(더 새 버전을 옛 코드로 덮지 않게)", () => {
    for (const fail of ["run services describe", "revisions describe r-serving"])
      for (const ev of ["push", "schedule", "workflow_dispatch"]) {
        const r = run(ev, app1, app2, app2, fail);
        expect(r.status).toBe(1);
        expect(r.stdout).toBe("");
        expect(r.stderr).toContain("배포하지 않습니다");
      }
    expect(run("schedule", app2, app1, app2, "revisions describe r-latest").status).toBe(1);
    git("remote", "set-url", "origin", "/없는/곳");
    expect(run("push", app2, app1, app1, "").status).toBe(1);
    git("remote", "set-url", "origin", repo);
  });
});

describe("지금 직원 접속을 받는 운영 커밋", () => {
  function serving(svc: unknown, rev: unknown) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serving-"));
    fs.writeFileSync(path.join(dir, "svc"), JSON.stringify(svc));
    fs.writeFileSync(path.join(dir, "rev"), JSON.stringify(rev));
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
case "$*" in
  "run services describe"*) cat "${dir}/svc" ;;
  "run revisions describe r-old"*) cat "${dir}/rev" ;;
  *) echo "NOT_FOUND" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
    return spawnSync("bash", ["-c", ". deploy/common.sh; serving_commit"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
  }
  const rev = { spec: { containers: [{ env: [{ name: "APP_COMMIT", value: "abc123" }] }] } };
  it("접속을 받는 판의 커밋을 읽는다(시험 주소만 붙은 새 판은 보지 않음)", () => {
    const svc = { status: { traffic: [{ revisionName: "r-new", tag: "candidate", percent: 0 }, { revisionName: "r-old", percent: 100 }] } };
    expect(serving(svc, rev).stdout.trim()).toBe("abc123");
  });
  it("접속이 둘로 나뉘었거나 어디로 가는지 비어 있으면 하나를 짐작하지 않고 실패한다. 한 번도 뜬 적이 없으면 빈 값", () => {
    const old = { revisionName: "r-old", percent: 50 };
    expect(serving({ status: { traffic: [old, { revisionName: "r-new", percent: 50 }] } }, rev).status).toBe(1);
    expect(serving({ status: { latestReadyRevisionName: "r-old" } }, rev).status).toBe(1);
    const none = serving({ status: { latestCreatedRevisionName: "r-1" } }, rev);
    expect([none.status, none.stdout.trim()]).toEqual([0, ""]);
  });
  it("못 읽으면 실패, 버전에 커밋 표시가 없으면 빈 값", () => {
    expect(serving({ status: { traffic: [{ revisionName: "r-x", percent: 100 }] } }, rev).status).toBe(1);
    const r = serving({ status: { traffic: [{ revisionName: "r-old", percent: 100 }] } }, { spec: { containers: [{}] } });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("");
  });
});

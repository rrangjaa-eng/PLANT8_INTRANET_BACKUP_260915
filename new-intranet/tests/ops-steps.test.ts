/**
 * 여러 단계를 도는 배포 스크립트가 「없음·건너뜀·조회 실패·도중에 끊김」을 「끝남」으로 넘기지 않는지 본다.
 * 가짜 gcloud 를 PATH 앞에 두고 스크립트를 실제로 돌린다(실제 Google Cloud 에 닿지 않는다).
 * --filter 글자는 이 컴퓨터에 깔린 gcloud 의 거르기 코드로 돌려 본다(가짜 gcloud 는 그 글자가 통하는지 모른다).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyDbs, moveTemp, syncDbs } from "@/lib/afterCutover";
import { describe, expect, it } from "vitest";
import { HOLD, ROTATE, UPLOAD, fakeBucket, fakeLock, fakeLockCurl } from "./opsFakes";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const cfg = (k: string) => new RegExp(`^${k}=(.+)$`, "m").exec(read("deploy/config.env"))![1].trim();
const PROJECT = cfg("PROJECT_ID"), DB = cfg("DB");
const DONE = "2026-12-28T01:02:03.123456Z";
const run = (name: string, over: object = {}) => ({ metadata: { name, creationTimestamp: "2099-01-01T00:00:00Z" }, spec: {}, status: { completionTime: DONE }, ...over });

/** 가짜 gcloud 앞에 넣는 것: 운영 잠금(lock 파일)과, 비밀 바꾸기·되살리기가 도는 중이 아니라는 답(hold 파일이 있으면 되살리기가 안 끝남) */
const LOCKS = `${fakeLock("$D")}case "$*" in
  "run jobs describe ${ROTATE} "*) echo NOT_FOUND >&2; exit 1;;
  "sql databases list"*) echo mysql; [ ! -e "$D/hold" ] || echo ${HOLD}; for x in "$D"/db-*; do [ ! -e "$x" ] || echo "\${x##*/db-}"; done; exit 0;;
esac
`;
/** 지금 직원 접속을 받는 웹 한 벌(이미지 지문·커밋·비밀 판). 가져오기 작업·받는 곳도 같은 것을 쓴다 */
const SERVICE_JSON = JSON.stringify({ status: { traffic: [{ revisionName: "r-1", percent: 100 }], latestReadyRevisionName: "r-1", latestCreatedRevisionName: "r-1" } });
const REV_JSON = JSON.stringify({ spec: { containers: [{ image: "web@sha256:1", env: [{ name: "APP_COMMIT", value: "c1" }, { name: "WEB_COMMIT", value: "c1" }, { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { key: "5" } } }] }] } });
/** 가짜 명령 폴더. files = 이름 → bash 몸통. 부른 인자는 log 에 「이름 인자」로 남는다 */
function fakes(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "steps-"));
  const log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  for (const [n, body] of Object.entries({ sleep: "", ...files })) fs.writeFileSync(path.join(dir, n), `#!/usr/bin/env bash\necho "${n} $*" >> "${log}"\nD="${dir}"\n${body}\n`, { mode: 0o755 });
  // 운영 잠금을 지우는 주소만 답한다. curl 을 따로 준 시험은 그것을 쓴다
  if (!("curl" in files)) fakeLockCurl(dir);
  return { dir, calls: () => fs.readFileSync(log, "utf8") };
}
function sh(f: { dir: string }, args: string[], input = "", env: Record<string, string> = {}, cwd = root) {
  const r = spawnSync("bash", args, { cwd, env: { ...process.env, PATH: `${f.dir}:${process.env.PATH}`, HOME: f.dir, PROJECT_ID: "", ...env }, input, encoding: "utf8" });
  expect(r.stderr, "없는 명령·함수를 부름").not.toContain("command not found");
  return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout };
}

const scripts = [
  ...fs.readdirSync("deploy").filter((f) => f.endsWith(".sh")).map((f) => `deploy/${f}`),
  ...fs.readdirSync("../.github/workflows").map((f) => `../.github/workflows/${f}`),
];
const lines = scripts.flatMap((f) => read(f).split("\n").map((l, i) => ({ at: `${f}:${i + 1}`, l })).filter((x) => !x.l.trimStart().startsWith("#")));

describe("gcloud --filter", () => {
  /** 스크립트에서 --filter 글자를 모두 꺼내 셸이 푼 모양으로 만든다 */
  const vars: Record<string, string> = { JOB_SA: "a@p.iam.gserviceaccount.com", RUN_SA: "a@p.iam.gserviceaccount.com", title: "인트라넷: 가", CLONE: "restore-1-1" };
  const filters = lines.flatMap(({ at, l }) => [...l.matchAll(/--filter=(?:'([^']*)'|"((?:\\.|[^"\\])*)")/g)].map((m) => ({
    at, l, filter: m[1] ?? m[2].replace(/\\(.)/g, "$1").replace(/\$\{?(\w+)\}?/g, (_, v: string) => { if (!(v in vars)) throw new Error(`${at}: ${v} 의 시험 값을 vars 에 더하세요`); return vars[v]; }),
  })));
  const iam = (role: string, who: string) => ({ bindings: { role, members: `serviceAccount:${who}@p.iam.gserviceaccount.com` } });
  /** 명령마다 [걸려야 하는 것, 걸리면 안 되는 것]. 회차는 끝난 것·도는 것·막 만든 것(status 없음)을 섞는다 */
  const samples: [RegExp, object[], object[]][] = [
    [/jobs executions list/, [run("on", { status: {} }), run("new", { status: undefined })], [run("off")]],
    [/sql operations list/, [{ status: "RUNNING" }, { status: "PENDING" }], [{ status: "DONE" }]],
    [/get-iam-policy/, [iam("roles/cloudsql.admin", "a")], [iam("roles/cloudsql.admin", "b"), { bindings: { role: "roles/x" } }]],
    [/sql backups list/, [{ description: "되살리기 전 restore-1-1" }], [{ description: "되살리기 전 restore-2-2" }, {}]],
    [/monitoring policies list/, [{ displayName: "인트라넷: 가" }], [{ displayName: "인트라넷: 나" }, {}]],
  ];
  // 깔린 곳은 컴퓨터마다 다르다(GitHub 검사는 /usr/lib, Cloud Shell 은 또 다름): gcloud 에게 묻고, gcloud 가 쓰는 파이썬으로 돌린다
  const [lib, python] = (spawnSync("gcloud", ["info", "--format=value(installation.sdk_root,basic.python_location)"], { encoding: "utf8" }).stdout ?? "").trim().split("\t");
  const evaluate = (cases: { filter: string; rows: unknown[] }[]) => {
    const r = spawnSync(python, ["-I", "-c", `
import sys, json
sys.path[:0] = [sys.argv[1] + "/lib", sys.argv[1] + "/lib/third_party"]
from googlecloudsdk.core.resource import resource_filter
for c in json.load(sys.stdin):
    try:
        q = resource_filter.Compile(c["filter"]); r = [bool(q.Evaluate(x)) for x in c["rows"]]
    except Exception as e:
        r = type(e).__name__
    print(json.dumps(r))
`, lib], { input: JSON.stringify(cases), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim().split("\n").map((x) => JSON.parse(x) as boolean[] | string);
  };
  it.skipIf(!fs.existsSync(`${lib}/lib/googlecloudsdk/core/resource/resource_filter.py`))("모든 --filter 를 진짜 gcloud 의 거르기 코드로 돌리면 오류 없이 맞는 것만 고른다", () => {
    expect(filters.length).toBeGreaterThan(0);
    const cases = filters.map(({ at, l, filter }) => {
      const s = samples.find(([re]) => re.test(l));
      if (!s) throw new Error(`${at}: 이 명령의 가짜 자료를 samples 에 더하세요`);
      return { at, filter, rows: [...s[1], ...s[2]], want: [...s[1].map(() => true), ...s[2].map(() => false)] };
    });
    const got = evaluate(cases);
    expect(cases.map((c, i) => ({ at: c.at, filter: c.filter, got: got[i] }))).toEqual(cases.map((c) => ({ at: c.at, filter: c.filter, got: c.want })));
    // 이 시험이 잡으려는 것: 날짜 칸에 글자를 견주면 끝난 회차가 하나만 있어도 오류로 끝난다
    expect(evaluate([{ filter: "NOT status.completionTime:*", rows: [run("off")] }, { filter: "status.completionTime=null", rows: [run("off")] }])).toEqual(["DateTimeSyntaxError", "DateTimeSyntaxError"]);
  });
  it("날짜 칸은 --filter 로 거르지 않는다(도는 회차는 common.sh running_execs)", () => {
    expect(filters.filter((f) => /time/i.test(f.filter)).map((f) => f.at)).toEqual([]);
    expect(lines.filter((x) => /executions list/.test(x.l)).map((x) => x.at.split(":")[0]).filter((f) => f !== "deploy/common.sh" && !/setup-sync/.test(f))).toEqual([]);
  });
  it("for … in $(gcloud …) 를 쓰지 않는다(조회 실패가 「0개」로 보인다)", () => {
    expect(lines.filter((x) => /for \w+ in [^;]*\$\(\s*gcloud/.test(x.l)).map((x) => x.at)).toEqual([]);
  });
});

describe("아직 도는 회차 묻기(common.sh running_execs)", () => {
  const ask = (body: string) => sh(fakes({ gcloud: body }), ["-c", '. deploy/common.sh; r="$(running_execs)" || { echo FAIL; exit 3; }; echo "[$r]"']);
  const json = (v: unknown) => `cat <<'J'\n${JSON.stringify(v)}\nJ`;
  it("끝난 것은 빼고 도는 것·막 만든 것만 답한다", () => {
    expect(ask(json([run("off"), run("on", { status: {} }), run("new", { status: undefined })])).stdout).toBe("[on\nnew]\n");
    expect(ask(json([run("off")])).stdout).toBe("[]\n");
    expect(ask(json([])).stdout).toBe("[]\n");
  });
  it("조회에 실패하면 「없음」이 아니라 실패", () => {
    expect(ask("echo PERMISSION_DENIED >&2; exit 1").status).toBe(3);
    expect(ask("echo 이상한 답").status).toBe(3);
  });
});

describe("있는가 묻기(gexists)와 버킷", () => {
  it("버킷·파일이 없을 때의 답(not found: 404, matched no objects)도 「없음」으로 안다", () => {
    for (const msg of ["ERROR: (gcloud.storage.buckets.describe) gs://b not found: 404.", "ERROR: (gcloud.storage.ls) One or more URLs matched no objects."])
      expect(sh(fakes({ gcloud: `echo "${msg}" >&2; exit 1` }), ["-c", ". deploy/common.sh; if gexists gcloud storage x; then echo YES; else echo NO; fi"]).stdout, msg).toBe("NO\n");
  });
});

describe("전환 스크립트(cutover.sh)가 기다리다 끊겼을 때", () => {
  const cut = (list: string) => sh(fakes({ gcloud: `${LOCKS}case "$*" in "run jobs execute"*) echo "연결이 끊김" >&2; exit 1;; *"executions list"*) ${list};; esac` }), ["deploy/cutover.sh", PROJECT], "전환\n");
  const mine = { spec: { template: { spec: { containers: [{ env: [{ name: "FULL_REPLACE", value: "1" }] }] } } } };
  const json = (v: unknown) => `echo '${JSON.stringify(v)}'`;
  it("아직 도는 중이면 실패했다고 하지 않는다", () => {
    const r = cut(json([run("a"), run("b", { ...mine, status: {} })]));
    expect(r.status).toBe(1);
    expect(r.out).toContain("아직 돌고 있습니다");
    expect(r.out).not.toMatch(/실패했습니다|끝났습니다/);
  });
  it("그사이 성공으로 끝났으면 끝났다고 한다", () => {
    const r = cut(json([run("b", { ...mine, status: { completionTime: DONE, conditions: [{ type: "Completed", status: "True" }] } })]));
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain("이제 새 인트라넷에 입력을 시작해도 됩니다");
  });
  it("실패로 끝났으면 실패라고 한다", () => {
    const r = cut(json([run("b", { ...mine, status: { completionTime: DONE, conditions: [{ type: "Completed", status: "False" }] } })]));
    expect(r.status).toBe(1);
    expect(r.out).toContain("실패했습니다");
  });
  it.each([
    ["조회 실패", "exit 1"],
    ["이번 회차가 목록에 없음", json([run("a")])],
    ["앞서 성공한 전환만 있음", json([run("old", { ...mine, metadata: { name: "old", creationTimestamp: "2020-01-01T00:00:00Z" }, status: { completionTime: DONE, conditions: [{ type: "Completed", status: "True" }] } })])],
  ])("%s: 모른다고 하고 볼 화면을 알린다", (_n, list) => {
    const r = cut(list);
    expect(r.status).toBe(1);
    expect(r.out).toContain("확인하지 못했습니다");
    expect(r.out).toContain("자료 가져오기·전환");
    expect(r.out).not.toMatch(/실패했습니다|끝났습니다/);
  });
  it("끝난 뒤 안내는 자동 실행의 실제 상태를 따른다: 켜져 있을 때만 15분마다 살핀다고 하고, 꺼져 있거나 되살리기가 안 끝났거나 볼 수 없으면 그대로 알린다", () => {
    const make = (sched: string) => fakes({ gcloud: `${LOCKS}case "$*" in "scheduler jobs describe"*) ${sched};; esac` });
    const done = (sched: string) => {
      const f = make(sched);
      const r = sh(f, ["deploy/cutover.sh", PROJECT], "전환\n");
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("이제 새 인트라넷에 입력을 시작해도 됩니다");
      return r.out;
    };
    expect(done("echo ENABLED")).toMatch(/30일 동안 [^\n]*15분마다 살핍니다/);
    const off = done("echo PAUSED");
    expect(off).toMatch(/꺼져 있[^\n]*scheduler jobs resume/);
    expect(off).not.toContain("15분마다 살핍니다");
    const f = make("echo PAUSED");
    fs.writeFileSync(path.join(f.dir, "hold"), "");
    const held = sh(f, ["-c", ". deploy/common.sh; sched_off"]).out;
    expect(held).toContain("DB 되살리기가 끝나지 않아");
    expect(held).not.toContain("scheduler jobs resume");
    const blind = done("echo UNAVAILABLE >&2; exit 1");
    expect(blind).toContain("켜져 있는지 확인하지 못했습니다");
    expect(blind).not.toContain("15분마다 살핍니다");
  });
  it("남는 것 안내에 리저브 장부가 있고, 모두 사라진다고 하지 않는다", () => {
    const sh = read("deploy/cutover.sh");
    expect(sh).toMatch(/리저브 장부[^\n]*그대로 남고/);
    expect(sh).not.toContain("모두 사라지고");
  });
});

/** setup-sync.sh 를 토큰·꼬리표를 기억하는 가짜 gcloud 로 돌린다. dir 를 다시 주면 앞 실행의 상태에서 이어진다 */
function syncFakes() {
  const f = fakes({ gcloud: `
bad="$(cat "$D/fail" 2>/dev/null || true)"; [ -z "$bad" ] || case "$*" in *"$bad"*) echo "빌드 실패" >&2; exit 1;; esac
${LOCKS}v="$(cat "$D/ver" 2>/dev/null || echo 0)"
label() { for a in "$@"; do case "$a" in --labels=*|--update-labels=*) echo "\${a#*=ec2-paste=}" > "$D/label";; --remove-labels=*) rm -f "$D/label";; esac; done; }
case "$*" in
  "run services describe"*"--format=json"*) echo '${SERVICE_JSON}';;
  "run revisions describe"*|"run jobs describe"*"--format=json"*) echo '${REV_JSON}';;
  "scheduler jobs pause"*) echo PAUSED > "$D/sched";;
  "scheduler jobs resume"*) echo ENABLED > "$D/sched";;
  "secrets describe intranet-sync"*"labels"*) cat "$D/label" 2>/dev/null || true;;
  "secrets describe intranet-sync"*) [ "$v" != 0 ] || { echo NOT_FOUND >&2; exit 1; };;
  "secrets create intranet-sync"*) cat > "$D/tok1"; echo 1 > "$D/ver"; label "$@";;
  "secrets versions add intranet-sync"*) v=$((v+1)); cat > "$D/tok$v"; echo $v > "$D/ver";;
  "secrets versions describe latest"*) echo "projects/1/secrets/x/versions/$v";;
  "secrets versions access"*) n="$4"; [ "$n" != latest ] || n=$v; cat "$D/tok$n";;
  "secrets update intranet-sync"*) label "$@";;
  "storage ls"*"/sync/"*) [ ! -e "$D/lsfail" ] || { echo PERMISSION_DENIED >&2; exit 1; }; [ -s "$D/sync" ] || { echo "One or more URLs matched no objects." >&2; exit 1; }; cat "$D/sync";;
  "storage cp"*) cp "$3" "$D/install.sh";;
  "storage sign-url"*) echo https://signed.example.invalid;;
  *"value(status.url)"*) echo https://upload.example.invalid;;
  *"value(state)"*) cat "$D/sched" 2>/dev/null || echo ENABLED;;
  *"value("*) case "$*" in *get-iam-policy*) ;; *) echo x;; esac;;
esac
exit 0` });
  const put = (n: string, s: string) => fs.writeFileSync(path.join(f.dir, n), s);
  const get = (n: string) => (fs.existsSync(path.join(f.dir, n)) ? fs.readFileSync(path.join(f.dir, n), "utf8").trim() : "");
  return { ...f, put, get, go: (env: Record<string, string> = {}) => { put("log", ""); return sh(f, ["deploy/setup-sync.sh", PROJECT], "", env); } };
}
const KEEP = "EC2는 그대로 두세요", PASTE = "꼭 다시 붙여 넣";
describe("업로드 토큰 바꾸기(setup-sync.sh)가 도중에 끊겼을 때", () => {
  const stamp = (sec: number) => new Date(sec * 1000).toISOString().replace(/[-:]|\.\d+/g, "");
  const now = () => Math.floor(Date.now() / 1000);
  it("처음 설치·바꾸기 뒤에는 붙여 넣으라고 하고, 새 토큰으로 올라온 것이 있으면 그때부터 그대로 두라고 한다", () => {
    const s = syncFakes();
    const first = s.go();
    expect(first.status, first.out).toBe(0);
    expect(first.out).toContain(PASTE);
    // 아직 안 붙였다: 받는 곳을 다시 올리기 전 것만 있다
    s.put("sync", `gs://b/sync/${stamp(now() - 3600)}.fp.txt\n`);
    const again = s.go();
    expect(again.out).toContain(PASTE);
    expect(again.out).not.toContain(KEEP);
    s.put("sync", `gs://b/sync/${stamp(now() - 3600)}.fp.txt\ngs://b/sync/${stamp(now() + 60)}.fp.txt\n`);
    const done = s.go();
    expect(done.status, done.out).toBe(0);
    expect(done.out).toContain(KEEP);
    expect(s.get("label")).toBe("");
    expect(s.go().out).toContain(KEEP);
  });
  it("새 토큰을 넣은 뒤 빌드에서 끊기고 그냥 다시 돌려도 붙여 넣으라고 안내한다", () => {
    const s = syncFakes();
    s.put("ver", "1"); s.put("tok1", "old-token");
    s.put("fail", "run jobs deploy");
    expect(s.go({ ROTATE_TOKEN: "1" }).status).not.toBe(0);
    expect(s.get("ver")).toBe("2");
    // 끊긴 사이 예전 토큰으로 계속 올라온다: 새 토큰을 붙였다는 뜻이 아니다
    s.put("sync", `gs://b/sync/${stamp(now() + 60)}.fp.txt\n`);
    s.put("fail", "");
    const r = s.go();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(PASTE);
    expect(r.out).not.toContain(KEEP);
    expect(s.get("install.sh")).toContain(s.get("tok2"));
  });
  it("표시를 새 판보다 먼저 적는다(판을 넣은 바로 뒤 끊겨도 안다)", () => {
    const s = syncFakes();
    s.put("ver", "1"); s.put("tok1", "old-token");
    s.go({ ROTATE_TOKEN: "1" });
    expect(s.calls().indexOf("--update-labels=ec2-paste=pending")).toBeGreaterThan(0);
    expect(s.calls().indexOf("--update-labels=ec2-paste=pending")).toBeLessThan(s.calls().indexOf("secrets versions add"));
  });
  it("올라온 것을 볼 수 없으면 붙였다고 넘겨짚지 않는다", () => {
    const s = syncFakes();
    s.go(); s.put("lsfail", "");
    const r = s.go();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(PASTE);
  });
  it("받는 곳은 토큰을 판 번호로 읽는다(:latest 면 다시 올리기 전에 새 토큰으로 바뀌어 올리기가 끊긴다)", () => {
    const s = syncFakes();
    s.go();
    expect(s.calls()).toMatch(/UPLOAD_TOKEN=[^: ]+:1/);
    expect(read("deploy/setup-sync.sh")).not.toMatch(/SECRET_UPLOAD_TOKEN\}?:latest/);
  });
});

describe("다시 설치(setup-sync.sh)할 때 꺼져 있던 15분 자동 실행", () => {
  const JOB_ON = /gcloud scheduler jobs resume \S+ --location=/;
  it("사람이 꺼 둔 것은 켜지 않고, 끈 까닭이 끝났으면 켜는 명령을 끝 안내에도 적는다", () => {
    const s = syncFakes();
    s.put("sched", "PAUSED");
    const r = s.go();
    expect(r.status, r.out).toBe(0);
    expect([s.get("sched"), s.get("lock")]).toEqual(["PAUSED", ""]);
    // 일부만 하는 실행도 다음 회차가 저절로 돈다고 하지 않는다
    for (const only of ["--role-only", "--job-only"]) {
      const x = sh(s, ["deploy/setup-sync.sh", PROJECT, only]);
      expect(x.status, x.out).toBe(0);
      expect(x.out).toMatch(/완료[^\n]*\n?[^\n]*꺼져 있[^\n]*scheduler jobs resume/);
      expect(x.out).not.toContain("매시 5·20·35·50분");
      s.put("sched", "ENABLED");
      expect(sh(s, ["deploy/setup-sync.sh", PROJECT, only]).out).toMatch(/완료[^\n]*매시 5·20·35·50분/);
      s.put("sched", "PAUSED");
    }
    expect(s.calls()).not.toContain("scheduler jobs resume");
    expect(r.out).toContain("15분 자동 실행은 꺼져 있던 그대로 두었습니다");
    expect(r.out.slice(r.out.indexOf("■ 6/6"))).toMatch(JOB_ON);
    expect(r.out).not.toContain("15분 안에 자동 실행");
  });
  it("되살리기가 도중에 멈춰 꺼 둔 것이면 켜는 명령 대신 되살리기 안내를 보게 한다", () => {
    const s = syncFakes();
    s.put("sched", "PAUSED"); s.put("hold", "");
    const r = s.go();
    // 되살리기가 안 끝났으면 다른 단계에서 먼저 멈춰도 된다. 어느 쪽이든 켜지 않는다
    expect(s.get("sched")).toBe("PAUSED");
    expect(s.calls()).not.toContain("scheduler jobs resume");
    expect(r.out).toContain("DB 되살리기가 도중에 멈췄을 때");
    expect(r.out).not.toMatch(JOB_ON);
  });
  it("켜져 있으면 그대로 두고 따로 알리지 않는다", () => {
    const s = syncFakes();
    const r = s.go();
    expect(r.status, r.out).toBe(0);
    expect(s.calls()).not.toMatch(/scheduler jobs (pause|resume)/);
    expect(r.out).toContain("15분 안에 자동 실행");
    expect(r.out).not.toContain("꺼져 있던");
  });
});

/** ec2-sync.sh 의 정해진 경로를 임시 폴더로 바꿔 돌린다 */
function ec2(opt: { last?: boolean; locked?: boolean; moving?: boolean; force?: boolean; reject?: boolean }) {
  const f = fakes({ curl: opt.reject ? "exit 22" : "", stat: "echo 0", flock: opt.locked ? "exit 1" : "" });
  const p = (n: string) => path.join(f.dir, n);
  fs.mkdirSync(p("etc")); fs.mkdirSync(p("state"));
  fs.writeFileSync(p("etc/env"), `CONF=x\nUPLOAD_URL=https://u.example.invalid\n`);
  fs.writeFileSync(p("etc/fingerprint.sql"), ""); fs.writeFileSync(p("etc/auth-header"), "");
  const lib = `ec2_read_conf() { echo db; }\nec2_mycnf() { :; }\nec2_fingerprint() { ${opt.moving ? "echo x >> \"" + p("n") + "\"; wc -l < \"" + p("n") + "\"" : "echo same"}; }\nec2_dump() { printf data | gzip -n; }`;
  fs.writeFileSync(p("run.sh"), read("deploy/ec2-sync.sh").replace("__DUMP_LIB__", lib)
    .replace("ETC=/etc/plant8-intranet-sync", `ETC=${p("etc")}`).replace("STATE=/var/lib/plant8-intranet-sync", `STATE=${p("state")}`)
    .replace("/var/log/plant8-intranet-sync.log", p("sync.log")).replace("/run/plant8-intranet-sync.lock", p("lock")));
  if (opt.last) fs.writeFileSync(p("state/last.sha256"), spawnSync("bash", ["-c", "printf data | gzip -n | sha256sum | cut -d' ' -f1"], { encoding: "utf8" }).stdout);
  const r = sh(f, [p("run.sh")], "", opt.force ? { SYNC_FORCE: "1" } : {});
  return { ...r, sent: (f.calls().match(/^curl /gm) ?? []).length };
}
describe("예전 서버 설치의 첫 올리기(ec2-sync.sh)", () => {
  it("15분 회차는 전처럼 바뀐 것이 없거나 앞 회차가 돌면 조용히 건너뛴다", () => {
    expect(ec2({ last: true })).toMatchObject({ status: 0, sent: 0 });
    expect(ec2({ locked: true })).toMatchObject({ status: 0, sent: 0 });
    expect(ec2({ moving: true })).toMatchObject({ status: 0, sent: 0 });
    expect(ec2({})).toMatchObject({ status: 0, sent: 2 });
  });
  it("설치 때(SYNC_FORCE=1)는 바뀐 것이 없어도 올려 보고, 못 올리면 실패로 끝난다", () => {
    expect(ec2({ force: true, last: true })).toMatchObject({ status: 0, sent: 2 });
    expect(ec2({ force: true, locked: true }).status).not.toBe(0);
    expect(ec2({ force: true, moving: true }).status).not.toBe(0);
    expect(ec2({ force: true, reject: true }).status).not.toBe(0);
  });
  it("설치 스크립트가 그 값을 주고, 실패하면 「완료」까지 가지 않는다", () => {
    expect(read("deploy/ec2-sync-install.sh")).toMatch(/^SYNC_FORCE=1 \/usr\/local\/sbin\/plant8-intranet-sync \|\| \{.*exit 1; \}$/m);
  });
});

/** setup-gcp.sh 를 DB 목록을 기억하는 가짜 gcloud 로 돌린다. fail = 그 글자가 든 gcloud 명령은 실패 */
function gcpFakes() {
  const f = fakes({
    npx: `case "$*" in *guard-dump.ts*) cp "$3" "$4";; esac`, npm: "", openssl: "echo r", "cloud-sql-proxy": "",
    mysql: `cat >/dev/null; cat "$D/fp"`,
    gcloud: `
bad="$(cat "$D/fail" 2>/dev/null || true)"; [ -z "$bad" ] || case "$*" in *"$bad"*) echo "PERMISSION_DENIED" >&2; exit 1;; esac
${LOCKS}${fakeBucket}case "$1 $2 $3" in
  "run services describe") case "$*" in *${UPLOAD}*) echo "Cannot find service" >&2; exit 1;; *json*) echo '${SERVICE_JSON}';; *value*) echo https://web;; *) [ -e "$D/web" ] || { echo "Cannot find service" >&2; exit 1; };; esac;;
  "run revisions describe") echo '${REV_JSON}';;
  "run jobs describe") echo "Cannot find job" >&2; exit 1;;
  "run deploy "*) touch "$D/web";;
  "sql databases create") touch "$D/db-$4";;
  "sql databases delete") rm -f "$D/db-$4";;
  "storage objects describe") [ -e "$D/cafe24" ] || { echo "gs://b/x not found: 404." >&2; exit 1; };;
  "sql instances describe") case "$*" in *json*) echo '{"settings":{"deletionProtectionEnabled":true,"backupConfiguration":{"enabled":true,"binaryLogEnabled":true,"transactionLogRetentionDays":99,"backupRetentionSettings":{"retainedBackups":999}}}}';; *) echo x;; esac;;
  *) case "$*" in *billingEnabled*) echo True;; *value*) echo x;; esac;;
esac
exit 0` });
  const p = (n: string) => path.join(f.dir, n);
  // 덤프 이름에는 뜬 때가 있어야 한다(없으면 멈춘다)
  const DUMP = "intranet_261216_0900.sql.gz";
  spawnSync("bash", ["-c", `printf d | gzip > "${p(DUMP)}"`]);
  fs.writeFileSync(p("fp"), "1\n"); fs.writeFileSync(p("fp.txt"), "1\n");
  const has = (n: string) => fs.existsSync(p(`db-${n}`));
  return { ...f, p, has, DUMP, install: () => sh(f, ["deploy/setup-gcp.sh", PROJECT, p(DUMP), p("fp.txt")]), deployOnly: () => sh(f, ["deploy/setup-gcp.sh", PROJECT, "--deploy-only"]) };
}
describe("처음 설치(setup-gcp.sh)가 도중에 끊겼을 때", () => {
  const MARK = `${DB}_installing`;
  it("끝까지 되면 표시를 남기지 않고, 그 뒤 다시 돌리면 「이미 있음」이고 배포만 하기는 된다", () => {
    const s = gcpFakes();
    const r = s.install();
    expect(r.status, r.out).toBe(0);
    expect([s.has(DB), s.has(MARK)]).toEqual([true, false]);
    expect(s.install().out).toContain("이미 돌고 있어");
    expect(s.deployOnly().status).toBe(0);
  });
  it.each([
    ["덤프 들여오기 실패", (s: ReturnType<typeof gcpFakes>) => fs.writeFileSync(s.p("fail"), "sql import sql")],
    ["지문이 다름", (s: ReturnType<typeof gcpFakes>) => fs.writeFileSync(s.p("fp"), "2\n")],
    ["구버전 자료 지문이 다름", (s: ReturnType<typeof gcpFakes>) => { fs.writeFileSync(s.p("cafe24"), ""); fs.writeFileSync("/tmp/cafe24-import.sql", "x"); }],
    ["구버전 자료를 볼 권한이 없음", (s: ReturnType<typeof gcpFakes>) => fs.writeFileSync(s.p("fail"), "storage objects describe")],
  ])("%s: 배포하지 않고, 다시 돌리면 도중에 멈춘 것으로 안내하며 배포만 하기도 막는다", (_n, breakIt) => {
    const s = gcpFakes();
    breakIt(s);
    const r = s.install();
    expect(r.status).not.toBe(0);
    expect(r.out).not.toContain("아무것도 바꾸지 않았습니다");
    expect(s.calls()).not.toContain("run deploy");
    const again = s.install();
    expect(again.status).toBe(1);
    expect(again.out).toContain("도중에 멈췄");
    expect(again.out).toContain(`gcloud sql databases delete ${DB}`);
    expect(again.out).not.toContain("--deploy-only");
    const only = s.deployOnly();
    expect(only.status).toBe(1);
    expect(s.calls()).not.toContain("run deploy");
    // 안내대로 반쪽 DB 를 지우고 고친 뒤 다시 돌리면 끝까지 간다
    fs.rmSync(s.p(`db-${DB}`)); fs.rmSync(s.p("fail"), { force: true }); fs.rmSync(s.p("cafe24"), { force: true }); fs.writeFileSync(s.p("fp"), "1\n");
    const ok = s.install();
    expect(ok.status, ok.out).toBe(0);
    expect(s.has(MARK)).toBe(false);
  });
  it("원본과 같다고 확인한 덤프를 가져오기의 기준으로 남긴다(버킷 keep/ 과 「여기까지 반영함」, 이름의 한국 시각은 UTC 로)", () => {
    const s = gcpFakes();
    const [dump, fp] = [s.p("intranet_261217_1242.sql.gz"), s.p("intranet_261217_1242.fingerprint.txt")];
    fs.copyFileSync(s.p(s.DUMP), dump); fs.copyFileSync(s.p("fp.txt"), fp);
    const r = sh(s, ["deploy/setup-gcp.sh", PROJECT, dump, fp]);
    expect(r.status, r.out).toBe(0);
    const calls = s.calls();
    const at = (x: string) => { expect(calls).toContain(x); return calls.indexOf(x); };
    const steps = [at("migrate.ts --rehash-all --after-import --imported-dump=sync/20261217T034200Z.fp.txt"), at("/keep/20261217T034200Z.sql.gz"), at("/keep/20261217T034200Z.fp.txt"), at(`sql databases delete ${MARK}`)];
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(calls).toContain(`storage cp ${dump} `);
  });
  it("덤프와 지문을 상대 경로로 주어도 앱 폴더로 옮긴 뒤의 단계까지 처음 확인한 그 파일을 쓴다", () => {
    const s = gcpFakes();
    const r = sh(s, [path.resolve("deploy/setup-gcp.sh"), PROJECT, s.DUMP, "fp.txt"], "", {}, s.dir);
    expect(r.status, r.out).toBe(0);
    expect(s.calls()).toContain(`storage cp ${s.p(s.DUMP)} `);
    expect(s.calls()).toContain(`storage cp ${s.p("fp.txt")} `);
  });
  it.each(["dump.sql.gz", "db_backup_260915.sql.gz", "intranet_269917_9942.sql.gz"])("덤프 이름(%s)에서 뜬 때를 알 수 없으면 짐작하지 않고 아무것도 바꾸기 전에 멈춘다", (name) => {
    const s = gcpFakes();
    fs.copyFileSync(s.p(s.DUMP), s.p(name));
    for (const dump of [s.p(name), `gs://b/migrate/${name}`]) {
      const r = sh(s, ["deploy/setup-gcp.sh", PROJECT, dump, s.p("fp.txt")]);
      expect(r.status).toBe(1);
      expect(r.out).toMatch(/뜬 때를 알 수 없습니다[^]*intranet_YYMMDD_HHMM\.sql\.gz/);
    }
    expect(s.calls()).not.toMatch(/gcloud (config|sql|services|run|secrets)/);
  });
  it("기준을 남기지 못하면 배포하지 않고 도중에 멈춘 것으로 본다", () => {
    const s = gcpFakes();
    fs.writeFileSync(s.p("fail"), "/keep/");
    const r = s.install();
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("도중에 멈췄");
    expect(s.has(MARK)).toBe(true);
    expect(s.calls()).not.toContain("run deploy");
  });
  it("표시 없이 DB만 있으면(설치를 마친 뒤 웹만 지워짐) 전처럼 배포만 하라고 한다", () => {
    const s = gcpFakes();
    fs.writeFileSync(s.p(`db-${DB}`), "");
    expect(s.install().out).toContain("--deploy-only");
    expect(s.deployOnly().status).toBe(0);
  });
});

describe("권한을 뗐는지(setup-safety.sh·setup-github-deploy.sh)", () => {
  /** 스크립트에서 기본 계정 권한 떼기 부분만 잘라 돌린다(앞뒤는 다른 시험이 본다) */
  const cut = (f: string, from: string, to: string) => { const s = read(f); const a = s.indexOf(from), b = s.indexOf(to, a); expect(a, from).toBeGreaterThan(0); expect(b, to).toBeGreaterThan(a); return s.slice(a, b); };
  const part = (body: string, gcloud: string) => { const f = fakes({ gcloud }); const r = sh(f, ["-c", `set -euo pipefail\n. deploy/common.sh\n${body}\necho NEXT`]); return { ...r, calls: f.calls() }; };
  const safety = () => cut("deploy/setup-safety.sh", 'RUN_SA="$(run_default_sa)"', 'step "5/5');
  const github = () => cut("deploy/setup-github-deploy.sh", "# 예전에는 웹이 프로젝트 기본 계정으로 돌아", "# 자동 가져오기 작업, 예전 서버 덤프");
  const OK = "권한 없음 확인";
  it("정말 없으면 없다고 하고, 있으면 떼고 다시 본다", () => {
    expect(part(safety(), `case "$*" in *projectNumber*) echo 1;; esac`).out).toContain(OK);
    const r = part(safety(), `case "$*" in *projectNumber*) echo 1;; *get-iam-policy*) [ -e "$D/off" ] || echo roles/cloudsql.client;; *remove-iam*) touch "$D/off";; esac`);
    expect(r.out).toContain(OK);
    expect(r.calls).toContain("remove-iam-policy-binding");
  });
  it.each([
    ["권한 목록 조회 실패", `case "$*" in *projectNumber*) echo 1;; *get-iam-policy*) echo PERMISSION_DENIED >&2; exit 1;; esac`],
    ["뗀 뒤 다시 보기 실패", `case "$*" in *projectNumber*) echo 1;; *get-iam-policy*) [ ! -e "$D/one" ] || exit 1; touch "$D/one";; esac`],
    ["기본 계정 이름을 못 읽음", `case "$*" in *projectNumber*) exit 1;; esac`],
  ])("%s: 확인했다고 하지 않고 멈춘다", (_n, g) => {
    const r = part(safety(), g);
    expect(r.status).not.toBe(0);
    expect(r.out).not.toMatch(/권한 없음 확인|NEXT/);
  });
  it("배포 계정이 기본 계정을 쓸 권한도 떼고 나서 남았는지 본다", () => {
    const pol = (m: string) => `echo '{"bindings":[{"role":"roles/iam.serviceAccountUser","members":["serviceAccount:${m}"]}]}'`;
    const me = `${cfg("DEPLOY_SA_NAME")}@${PROJECT}.iam.gserviceaccount.com`;
    const pre = 'SA="$DEPLOY_SA"\n';
    const g = (policy: string) => `case "$*" in *projectNumber*) echo 1;; *"service-accounts get-iam-policy"*) ${policy};; *remove-iam*) exit 1;; esac`;
    expect(part(pre + github(), g(pol("other@x"))).out).toContain("NEXT");
    expect(part(pre + github(), g("echo '{}'")).out).toContain("NEXT");
    for (const bad of [pol(me), "echo PERMISSION_DENIED >&2; exit 1"]) {
      const r = part(pre + github(), g(bad));
      expect(r.status, bad).not.toBe(0);
      expect(r.out).not.toContain("NEXT");
    }
  });
});

describe("한 달 뒤 정리가 보는 사본 DB 이름", () => {
  it("작업이 지우는 DB(src/lib/afterCutover.ts copyDbs)를 stop-sync.sh 도 모두 안다", () => {
    const m = /CLOSE_DBS="([^"]+)"/.exec(read("deploy/stop-sync.sh"));
    const { live, ...copies } = syncDbs("X");
    expect(live).toBe("X");
    const all = copyDbs("X");
    expect(m?.[1].split(" ").map((s) => `X${s}`).sort()).toEqual([...all].sort());
    // 표를 옮기는 동안의 임시 이름(syncMerge.moveDb)과 옛 버전이 쓰던 이름까지
    for (const n of Object.values(copies)) expect(all).toEqual(expect.arrayContaining([n, moveTemp(n)]));
    expect(all).toContain("X_old_input_new");
    expect(all).not.toContain("X");
  });
});

describe("운영 안내서를 가리키는 글", () => {
  it("「docs/operations.md 「제목」」이 가리키는 제목이 그 문서에 있다", () => {
    const root = path.resolve(__dirname, "..");
    const doc = fs.readFileSync(path.join(root, "docs/operations.md"), "utf8");
    const titles = doc.split("\n").filter((l) => l.startsWith("#")).map((l) => l.replace(/^#+\s*/, "").trim());
    const files = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(`${dir}/${e.name}`) : /\.(tsx?|sh|json)$/.test(e.name) ? [`${dir}/${e.name}`] : []);
    let seen = 0;
    const lost = ["src", "scripts", "deploy"].flatMap(files).flatMap((f) =>
      [...fs.readFileSync(path.join(root, f), "utf8").matchAll(/operations\.md\s*「([^」]+)」/g)].filter((m) => { seen++; return !titles.includes(m[1]); }).map((m) => `${f}: ${m[1]}`));
    expect(seen).toBeGreaterThan(0);
    expect(lost).toEqual([]);
  });
});

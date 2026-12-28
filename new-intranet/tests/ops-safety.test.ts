/**
 * 운영 안전장치가 빠지지 않게 본다.
 *  - 부품 보안 점검이 자동 배포 검사에 있고, 부품 갱신 알림이 켜져 있다
 *  - 웹은 웹 전용 계정으로 뜨고, 어떤 스크립트도 프로젝트 기본 계정에 비밀·DB 권한을 주지 않는다
 *  - 배포 전에 운영 DB 보호 설정을 확인하고, 빠졌으면 멈춘다
 *  - 경보 정의(deploy/alerts)의 빈칸을 설치 스크립트가 모두 채운다
 * 가짜 gcloud 를 PATH 앞에 두고 돌린다(실제 Google Cloud 에 닿지 않는다).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeReady, READY_URL_CASE } from "./fakeReady";
import { fakeState, LOCK_RUN, LOCK_STOP } from "./fakeState";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const workflow = read("../.github/workflows/deploy-intranet.yml");
const common = path.resolve("deploy/common.sh");

describe("부품 보안", () => {
  it("검사에서 운영 부품의 높음 이상 보안 문제에 멈추고, 갱신 알림을 켠다", () => {
    expect(workflow).toMatch(/run: npm audit --omit=dev --audit-level=high/);
    const bot = read("../.github/dependabot.yml");
    expect(bot).toMatch(/package-ecosystem: npm\s+directory: \/new-intranet/);
    expect(bot).toMatch(/package-ecosystem: github-actions/);
  });
  it("next 빌드 도구 postcss 는 고친 판으로 고정", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.overrides?.next?.postcss).toMatch(/^\^8\.5\./);
  });
});

describe("웹 전용 계정", () => {
  it("웹 배포는 웹 전용 계정으로 뜬다", () => {
    const fn = read("deploy/common.sh").match(/deploy_service\(\) \{[\s\S]*?\n\}/)![0];
    expect(fn).toContain('--service-account="$WEB_SA"');
  });
  it("기본 계정(…-compute@)에 비밀 읽기·DB 접속 권한을 주는 스크립트가 없다", () => {
    const hits = fs.readdirSync("deploy").filter((f) => f.endsWith(".sh")).flatMap((f) =>
      read(`deploy/${f}`).split("\n").filter((l) => !l.trimStart().startsWith("#"))
        .filter((l) => /add-iam-policy-binding/.test(l) && /(RUN_SA|run_default_sa|compute@)/.test(l) && !/cloudbuild\.builds\.builder/.test(l))
        .map((l) => `${f}: ${l.trim()}`));
    expect(hits).toEqual([]);
  });
});

function fakeGcloud(json: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbprot-"));
  fs.writeFileSync(path.join(dir, "json"), JSON.stringify(json));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\ncat "${dir}/json"\n`, { mode: 0o755 });
  return spawnSync("bash", ["-c", `. "${common}"; check_db_protection`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
}
const good = { settings: { deletionProtectionEnabled: true, backupConfiguration: { enabled: true, binaryLogEnabled: true, transactionLogRetentionDays: 7, backupRetentionSettings: { retainedBackups: 30 } } } };

describe("운영 DB 보호 확인", () => {
  it("다 켜져 있으면 통과", () => {
    const r = fakeGcloud(good);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("확인");
  });
  it("삭제 보호가 꺼졌거나 보관이 모자라면 무엇이 빠졌는지 적고 멈춘다", () => {
    const off = structuredClone(good);
    off.settings.deletionProtectionEnabled = false;
    off.settings.backupConfiguration.backupRetentionSettings.retainedBackups = 7;
    const r = fakeGcloud(off);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("삭제 보호가 꺼져 있음");
    expect(r.stderr).toMatch(/백업 보관이 \d+개보다 적음/);
  });
  it("시각 지정 되살리기 기간이 되살리기 스크립트가 약속한 날수(PITR_DAYS)보다 짧으면 멈춘다", () => {
    const short = structuredClone(good);
    short.settings.backupConfiguration.transactionLogRetentionDays = 3;
    const r = fakeGcloud(short);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/시각 지정 되살리기 기간이 \d+일보다 짧음/);
  });
  it("설정을 읽지 못하면(빈 답) 통과로 넘기지 않는다", () => {
    expect(fakeGcloud({}).status).toBe(1);
  });
  it("자동 배포는 새 버전을 올리기 전에 확인한다", () => {
    const check = workflow.indexOf("check_db_protection");
    const deploy = workflow.indexOf("deploy_service --image");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(deploy);
  });
});

describe("경보 정의", () => {
  const files = fs.readdirSync("deploy/alerts").filter((f) => f.endsWith(".json"));
  const installer = read("deploy/setup-safety.sh");
  it("경보마다 이름·할 일 안내·조건이 있다", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const p = JSON.parse(read(`deploy/alerts/${f}`));
      expect(p.displayName, f).toMatch(/^인트라넷: /);
      expect(p.documentation?.content, f).toMatch(/docs\/operations\.md/);
      expect(p.conditions?.length, f).toBeGreaterThan(0);
    }
  });
  it("정의의 빈칸(__이름__)은 설치 스크립트가 모두 채운다", () => {
    const holes = new Set(files.flatMap((f) => [...read(`deploy/alerts/${f}`).matchAll(/__([A-Z_]+?)__/g)].map((m) => m[1])));
    expect([...holes].filter((h) => !installer.includes(`s|__${h}__|`))).toEqual([]);
  });
  it("자동 가져오기가 한 시간 넘게 성공하지 않으면 알린다", () => {
    const p = JSON.parse(read("deploy/alerts/sync-stalled.json"));
    const c = p.conditions[0].conditionAbsent;
    expect(c.filter).toMatch(/run\.googleapis\.com\/job\/completed_execution_count/);
    expect(c.filter).toMatch(/result="succeeded"/);
    expect(c.filter).toContain("__JOB__");
    expect(c.duration).toBe("3600s");
  });
  it("가져오기 작업이 없으면 작업 경보는 만들지 않고, 가져오기를 끝낼 때(stop-sync.sh) 작업 경보도 지운다", () => {
    expect(installer).toMatch(/HAS_JOB" = 0 \] && grep -q "__JOB__"/);
    const stop = read("deploy/stop-sync.sh");
    const at = stop.indexOf('grep -q "__JOB__"');
    expect(at).toBeGreaterThan(0);
    expect(stop.slice(at, at + 600)).toMatch(/monitoring policies delete/);
  });
  it("안내서에 경보마다 할 일이 있다", () => {
    const ops = read("docs/operations.md");
    for (const f of files) {
      const doc: string = JSON.parse(read(`deploy/alerts/${f}`)).documentation.content;
      for (const m of doc.matchAll(/「([^」]+)」/g)) if (!/로그인 하기/.test(m[1])) expect(ops, `${f}: ${m[1]}`).toContain(`## ${m[1]}`);
    }
  });
});

const PROJECT = /^PROJECT_ID=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
const DB = /^DB=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
const HOLD = `${DB}_restoring`;
/**
 * 가짜 gcloud(부른 인자를 log 에 적는다)로 되살리기 스크립트를 돌린다. Cloud SQL DB 는 dbs 폴더의 파일로 흉내 낸다:
 * databases create/delete/describe 가 그 파일을 만들고·지우고·본다(없으면 NOT_FOUND). failOn 글자가 든 명령은 실패한다
 */
function runRestore(args: string[], answer = "", failOn = "", start: { hold?: boolean; noLive?: boolean; lock?: string; more?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const log = path.join(dir, "log");
  const dbs = path.join(dir, "dbs");
  fs.mkdirSync(dbs);
  if (!start.noLive) fs.writeFileSync(path.join(dbs, DB), "");
  if (start.hold) fs.writeFileSync(path.join(dbs, HOLD), "");
  if (start.lock) fs.writeFileSync(path.join(dir, "bucket-lock"), start.lock);
  const fail = failOn ? `case "$*" in *"${failOn}"*) echo 실패 >&2; exit 1;; esac\n` : "";
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
${start.more ?? ""}
${fail}${fakeState(dir)}case "$1 $2 $3" in
  "sql databases create") touch "${dbs}/$4"; echo op-1; exit 0;;
  "sql databases delete") [ -e "${dbs}/$4" ] && { rm -f "${dbs}/$4"; exit 0; }; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
  "sql databases describe") [ -e "${dbs}/$4" ] && exit 0; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
esac
case "$*" in
  *"executions list"*) exit 0;;
  *"scheduler jobs describe"*"value(state)"*) [ -e "${dir}/paused" ] && echo PAUSED || echo ENABLED; exit 0;;
  "scheduler jobs pause"*) touch "${dir}/paused"; exit 0;;
  "scheduler jobs resume"*) rm "${dir}/paused" 2>/dev/null && exit 0; echo "FAILED_PRECONDITION: job is not paused" >&2; exit 1;;
  ${READY_URL_CASE}
esac
echo op-1
`, { mode: 0o755 });
  fakeReady(dir, log);
  const r = spawnSync("bash", [path.join(root, "deploy/restore-db.sh"), PROJECT, ...args], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, input: answer, encoding: "utf8",
  });
  return { ...r, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "", holdLeft: fs.existsSync(path.join(dbs, HOLD)), loadedLeft: fs.existsSync(path.join(dbs, `${HOLD}_loaded`)), lock: fs.existsSync(path.join(dir, "bucket-lock")) ? fs.readFileSync(path.join(dir, "bucket-lock"), "utf8") : "" };
}

describe("예전 서버 업로드 통로·15분 실행", () => {
  it("자동 배포가 웹 트래픽을 옮긴 뒤 업로드 통로도 같은 이미지로 갱신한다(배포 계정이 그 계정으로 실행할 권한을 받는다)", () => {
    const traffic = workflow.indexOf("update-traffic");
    const upload = workflow.indexOf("update_upload --image=");
    expect(traffic).toBeGreaterThan(0);
    expect(upload).toBeGreaterThan(traffic);
    expect(read("deploy/setup-github-deploy.sh")).toMatch(/add-iam-policy-binding "\$EC2_SA" --member="serviceAccount:\$SA" --role=roles\/iam\.serviceAccountUser/);
    expect(read("deploy/common.sh")).toMatch(/update_upload\(\) \{[\s\S]*?--update-env-vars="APP_COMMIT=/);
  });
  it("setup-sync.sh 는 되살리기가 안 끝났으면 15분 실행을 켜지 않고, 켜기 실패를 숨기지 않는다", () => {
    const sh = read("deploy/setup-sync.sh");
    expect(sh).toMatch(/gexists gcloud sql databases describe "\$HOLD_DB"/);
    expect(sh).not.toMatch(/scheduler jobs resume[^\n]*\|\| true/);
  });
});

describe("DB 되살리기 스크립트", () => {
  it("한국 시간을 UTC로 바르게 바꿔 복제한다(9시간 앞)", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("2026-12-20T06:00:00Z");
    expect(r.calls).toMatch(/sql instances clone \S+ \S+-at-12201500-r\d{8} --point-in-time=2026-12-20T06:00:00Z --async/);
  });
  it("연습은 저장을 막지도 가져오기를 멈추지도 않는다", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.calls).not.toMatch(/databases create|scheduler jobs pause/);
  });
  it("오래 걸리는 작업은 끝까지 기다린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(r.status, r.stderr).toBe(0);
    const waits = r.calls.split("\n").filter((l) => l.startsWith("sql operations wait")).length;
    expect(waits).toBe(7); // 저장 막기 표시·복제·내보내기·백업·DB 만들기·들여오기·들여옴 표시
  });
  it("맨 먼저 저장을 막고 가져오기를 멈춘 뒤 도는 회차를 기다리고, 끝나면 둘 다 푼다(사용자 결정 「되살리는 동안 보기만」)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const c = r.calls;
    const i = (s: string) => c.indexOf(s);
    expect(i(`sql databases create ${HOLD}`)).toBeGreaterThan(-1);
    expect(i(`sql databases create ${HOLD}`)).toBeLessThan(i("sql instances clone"));
    expect(i("scheduler jobs pause")).toBeLessThan(i("sql instances clone"));
    expect(i("executions list")).toBeLessThan(i("sql instances clone"));
    expect(i(`sql databases delete ${DB} `)).toBeLessThan(i(`sql databases create ${DB} `));
    expect(i(`sql databases create ${DB} `)).toBeLessThan(i("sql import sql"));
    expect(i("scheduler jobs resume")).toBeGreaterThan(i("sql import sql"));
    expect(i(`sql databases delete ${HOLD}`)).toBeGreaterThan(i("sql import sql"));
    expect([r.holdLeft, r.loadedLeft, r.lock]).toEqual([false, false, ""]);
    expect(c).toContain("remove-iam-policy-binding");
    expect(r.stdout).not.toContain("직원들에게");
  });
  it("끝날 때 가져오기를 다시 켜지 못해도 저장 막기는 풀고 복제본도 지운 뒤 --release 를 안내한다(정리가 도중에 멈추지 않는다)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).toContain("sql instances delete");
    expect(r.status).not.toBe(0); // 뒷정리를 못 했으면 성공이 아니다
    expect(r.stdout).not.toContain("완료:");
    expect(r.lock).toMatch(/ 1$/); // 되살리기가 껐다는 기록을 남겨 --release 가 다시 켠다
    expect(r.stdout).toContain("자동 가져오기를 다시 켜지 못했습니다");
    expect(r.stdout).toContain("--release");
  });
  it("가져오기를 멈추지 못하면 운영 DB를 바꾸지 않고 저장 막기를 푼다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs pause");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("sql instances clone");
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
  });
  it("운영 DB를 비운 뒤 실패하면 저장 막기·가져오기 멈춤을 풀지 않고, 되돌리는 명령과 --release 를 안내한다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(true);
    expect(r.stdout).toContain("gcloud sql backups restore");
    expect(r.stdout).toContain(`restore-db.sh ${PROJECT} --release`);
  });
  it("운영 DB를 바꾸기 전에 실패하면 저장 막기를 풀고 가져오기를 다시 켠다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone");
    expect(r.status).not.toBe(0);
    expect(r.calls).toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).not.toMatch(/databases delete \S+ --instance=\S+ --quiet\n[\s\S]*import/);
    expect(r.stdout).toContain("운영 DB는 바꾸지 않았습니다");
  });
  it("앞선 되살리기가 끝나지 않았으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { hold: true });
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|scheduler jobs pause|databases delete/);
  });
  it("--release 는 「풀기」를 적으면 가져오기를 켜고 저장 막기를 푼다. 운영 DB가 없으면 풀지 않는다", () => {
    const ok = runRestore(["--release"], "풀기\n", "", { hold: true, lock: LOCK_STOP });
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.calls).toContain("scheduler jobs resume");
    expect([ok.holdLeft, ok.loadedLeft, ok.lock]).toEqual([false, false, ""]);
    const no = runRestore(["--release"], "아니\n", "", { hold: true });
    expect(no.status).toBe(1);
    expect(no.holdLeft).toBe(true);
    const gone = runRestore(["--release"], "풀기\n", "", { hold: true, noLive: true });
    expect(gone.status).toBe(1);
    expect(gone.holdLeft).toBe(true);
    expect(gone.calls).not.toContain("scheduler jobs resume");
  });
  it("저장 막기를 풀지 못하면 실패로 끝나고 --release 를 안내한다", () => {
    for (const [args, input, start] of [[["2026-12-20 15:00"], "되살리기\n", {}], [["--release"], "풀기\n", { hold: true, lock: LOCK_STOP }]] as const) {
      const r = runRestore([...args], input, `sql databases delete ${HOLD} `, start);
      expect(r.status).not.toBe(0);
      expect(r.holdLeft).toBe(true);
      expect(r.lock).not.toBe("");
      expect(r.stdout).not.toContain("완료:");
      expect(r.stdout).toContain("--release");
    }
  });
  it("다른 되살리기가 잠금을 쥐고 있으면 아무것도 바꾸지 않고, 그쪽 표시·잠금을 지우지 않는다", () => {
    for (const hold of [false, true]) {
      const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { hold, lock: LOCK_RUN });
      expect(r.status).not.toBe(0);
      expect(r.stdout).toContain("다른 되살리기가 있습니다");
      expect(r.calls).not.toMatch(/databases (create|delete)|clone|scheduler jobs (pause|resume)|storage rm/);
      expect([r.holdLeft, r.lock]).toEqual([hold, LOCK_RUN]);
    }
  });
  it("되살리는 도중 잠금이 다른 실행으로 넘어가면 운영 DB 를 비우지 않고 남의 막기도 풀지 않는다", () => {
    // 백업을 만드는 순간 다른 실행이 잠금을 가져간 것처럼 바꾼다
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { more: `case "$*" in "sql backups create"*) echo "${LOCK_RUN}" > "$(dirname "$0")/bucket-lock";; esac` });
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toMatch(new RegExp(`databases delete ${DB} |scheduler jobs resume`));
    expect(r.holdLeft).toBe(true);
    expect(r.lock.trim()).toBe(LOCK_RUN);
  });
  it("원래 꺼져 있던 자동 가져오기는 켜지 않는다(끝까지 됐을 때와 --release 모두)", () => {
    const off = `[ -e "$(dirname "$0")/log2" ] || { touch "$(dirname "$0")/log2" "$(dirname "$0")/paused"; }`;
    for (const [args, input, start] of [
      [["2026-12-20 15:00"], "되살리기\n", {}],
      [["--release"], "풀기\n", { hold: true, lock: LOCK_STOP.replace(/1$/, "0") }],
      [["--release"], "풀기\n", { hold: true }],
    ] as const) {
      const r = runRestore([...args], input, "", { ...start, more: off });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.calls).not.toMatch(/scheduler jobs (pause|resume)/);
      expect(r.holdLeft).toBe(false);
    }
  });
  it("--release 는 도는 중인 되살리기의 막기를 풀지 않는다(「닫힘」 확인, Cloud SQL 에서 도는 작업)", () => {
    const run = runRestore(["--release"], "풀기\n풀기\n", "", { hold: true, lock: LOCK_RUN });
    expect([run.status, run.holdLeft, run.lock]).toEqual([1, true, LOCK_RUN]);
    const closed = runRestore(["--release"], "닫힘\n풀기\n", "", { hold: true, lock: LOCK_RUN });
    expect([closed.status, closed.holdLeft, closed.lock]).toEqual([0, false, ""]);
    expect(closed.calls).toContain("scheduler jobs resume"); // 가져오기를 끈 뒤 창이 닫혔어도 기록을 보고 다시 켠다
    const busy = runRestore(["--release"], "풀기\n", "", { hold: true, lock: LOCK_STOP, more: `case "$*" in "sql operations list"*) echo IMPORT; exit 0;; esac` });
    expect([busy.status, busy.holdLeft, busy.lock]).toEqual([1, true, LOCK_STOP]);
    const unknown = runRestore(["--release"], "풀기\n", "storage cat", { hold: true, lock: LOCK_STOP });
    expect([unknown.status, unknown.holdLeft]).toEqual([1, true]);
  });
  it("비운 뒤 멈추면 잠금에 「멈춤」과 가져오기를 껐다는 것을 남긴다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(r.lock).toMatch(/ stop 1$/);
  });
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
  });
});

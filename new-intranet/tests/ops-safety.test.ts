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
import { SECRETS_OK } from "@/lib/settings";
import { describe, expect, it } from "vitest";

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
/** 운영 잠금(common.sh lock_take): 이름이 같은 Cloud Run 작업. 이미 있으면 만들기가 실패한다 */
const LOCK = `${/^SERVICE=(.+)$/m.exec(read("deploy/config.env"))![1].trim()}-lock`;
/** 가짜 gcloud(bash)에 넣는 잠금 흉내: 폴더의 lock 파일이 잠금이고 내용이 이름표다 */
const fakeLock = (dir: string) => `case "$*" in
  "run jobs create ${LOCK} "*) [ ! -e "${dir}/lock" ] || { echo "Job [${LOCK}] already exists." >&2; exit 1; }; v="$*"; v="\${v#*p8-lock=}"; echo "\${v%% *}" > "${dir}/lock"; exit 0 ;;
  "run jobs describe ${LOCK} "*) [ -e "${dir}/lock" ] || { echo NOT_FOUND >&2; exit 1; }; echo "{\\"metadata\\":{\\"creationTimestamp\\":\\"2026-12-28T10:00:00Z\\",\\"labels\\":{\\"p8-lock\\":\\"$(cat "${dir}/lock")\\"}}}"; exit 0 ;;
  "auth print-access-token"*) echo tok; exit 0 ;;
esac
`;
/**
 * 잠금 지우기(Cloud Run 주소를 바로 부름)를 흉내 내는 curl: 상태 표시(etag)가 지금 것과 같을 때만 지운다. 읽는 법과 지우는 법은 lock(자바스크립트 식)·drop(문장)
 * swap 을 주면 읽은 직후 다른 작업이 새로 얻은 것처럼 그 이름표로 바꾼다
 */
const fakeCurl = (dir: string, lock: string, drop: string, swap = "") => fs.writeFileSync(path.join(dir, "curl"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2); const url = a.find((x) => x.startsWith("https://run.googleapis.com/v2/"));
if (!url) process.exit(0);
if (!/Authorization: Bearer tok/.test(fs.readFileSync(0, "utf8")) || a.join(" ").includes("tok")) { console.log("{}\\n401"); process.exit(0); }
const now = ${lock}; const say = (o, c) => process.stdout.write(JSON.stringify(o) + "\\n" + c);
if (!now) say({}, 404);
else if (!a.includes("DELETE")) { say({ etag: '"' + now + '"', labels: { "p8-lock": now } }, 200); ${swap} }
else if (new URL(url).searchParams.get("etag") !== '"' + now + '"') say({}, 409);
else { ${drop}; say({}, 200); }
`, { mode: 0o755 });
const lockFile = (dir: string) => JSON.stringify(path.join(dir, "lock"));
const fakeLockCurl = (dir: string, swapTo = "") => fakeCurl(dir, `fs.existsSync(${lockFile(dir)}) ? fs.readFileSync(${lockFile(dir)}, "utf8").trim() : ""`, `fs.rmSync(${lockFile(dir)})`, swapTo && `fs.writeFileSync(${lockFile(dir)}, ${JSON.stringify(swapTo)});`);
/**
 * 가짜 gcloud(부른 인자를 log 에 적는다)로 되살리기 스크립트를 돌린다. Cloud SQL DB 는 dbs 폴더의 파일로 흉내 낸다:
 * databases create/delete/describe 가 그 파일을 만들고·지우고·본다(없으면 NOT_FOUND). failOn 글자가 든 명령은 실패한다
 */
function runRestore(args: string[], answer = "", failOn = "", start: { hold?: boolean; noLive?: boolean; lock?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const log = path.join(dir, "log");
  const dbs = path.join(dir, "dbs");
  fs.mkdirSync(dbs);
  if (!start.noLive) fs.writeFileSync(path.join(dbs, DB), "");
  if (start.hold) fs.writeFileSync(path.join(dbs, HOLD), "");
  if (start.lock) fs.writeFileSync(path.join(dir, "lock"), start.lock);
  const fail = failOn ? `case "$*" in *"${failOn}"*) echo 실패 >&2; exit 1;; esac\n` : "";
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
[ "$1 $2 $3" != "storage cp -" ] || cat >/dev/null
${fail}${fakeLock(dir)}case "$1 $2 $3" in
  "sql databases create") touch "${dbs}/$4"; echo op-1; exit 0;;
  "sql databases delete") [ -e "${dbs}/$4" ] && { rm -f "${dbs}/$4"; exit 0; }; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
  "sql databases describe") [ -e "${dbs}/$4" ] && exit 0; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
esac
case "$*" in
  *"executions list"*) exit 0;;
  *"scheduler jobs describe"*"value(state)"*) echo ENABLED; exit 0;;
  "run services describe"*) echo '{"status":{"traffic":[{"revisionName":"r-1","percent":100}]}}'; exit 0;;
  "run revisions describe"*) echo '${JSON.stringify({ spec: { containers: [{ image: "img-serving", env: [ref("DB_PASSWORD", "5")] }] } })}'; exit 0;;
esac
echo op-1
`, { mode: 0o755 });
  fakeLockCurl(dir);
  const r = spawnSync("bash", [path.join(root, "deploy/restore-db.sh"), PROJECT, ...args], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, READ_WAIT_SEC: "0" }, input: answer, encoding: "utf8",
  });
  return { ...r, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "", holdLeft: fs.existsSync(path.join(dbs, HOLD)), lock: fs.existsSync(path.join(dir, "lock")) ? fs.readFileSync(path.join(dir, "lock"), "utf8").trim() : "" };
}

describe("예전 서버 업로드 통로·15분 실행", () => {
  it("자동 배포가 웹 트래픽을 옮긴 뒤 업로드 통로도 같은 이미지로 갱신한다(배포 계정이 그 계정으로 실행할 권한을 받는다)", () => {
    const traffic = workflow.indexOf("shift_traffic");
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
    expect(waits).toBe(15); // 저장 막기 표시·복제·내보내기·백업·변경 기록 내보내기·메일 비밀번호 내보내기·DB 만들기·들여오기·메일 비밀번호 넣기 셋·다시 넣기 셋(임시 표·받은 기록·넣기)·사람별 건수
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
    expect(r.holdLeft).toBe(false);
    expect(c).toContain("remove-iam-policy-binding");
    expect(r.stdout).not.toContain("직원들에게");
  });
  it("끝날 때 가져오기를 다시 켜지 못해도 저장 막기는 풀고 복제본도 지운 뒤 --release 를 안내한다(정리가 도중에 멈추지 않는다)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).toContain("sql instances delete");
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
    const ok = runRestore(["--release"], "풀기\n", "", { hold: true });
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.calls).toContain("scheduler jobs resume");
    expect(ok.holdLeft).toBe(false);
    const no = runRestore(["--release"], "아니\n", "", { hold: true });
    expect(no.status).toBe(1);
    expect(no.holdLeft).toBe(true);
    const gone = runRestore(["--release"], "풀기\n", "", { hold: true, noLive: true });
    expect(gone.status).toBe(1);
    expect(gone.holdLeft).toBe(true);
    expect(gone.calls).not.toContain("scheduler jobs resume");
  });
  it("변경 기록 파일을 확인하지 못하면 「사라진 입력 없음」으로 넘기지 않고 운영 DB 를 지우기 전에 멈춘다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "storage objects describe");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
    expect(r.stdout).toContain("변경 기록 파일을 확인하지 못해");
  });
  it("변경 기록을 다시 넣다 실패해도 되살리기는 끝나고 파일 위치를 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "--table=app_audit_restore_tmp");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/다시 넣지 못했습니다.*-lost\.csv/);
    expect(r.holdLeft).toBe(false);
  });
  it("메일 보내는 곳은 되살린 것 대신 지금 것을 둔다: 운영 DB 를 지우기 전에 받고, 넣지 못하면 다시 적을 곳을 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const out = r.calls.indexOf("FROM app_setting WHERE k IN ('smtpHost'"), drop = r.calls.indexOf(`sql databases delete ${DB} `), back = r.calls.indexOf("--table=app_setting_restore_tmp");
    expect(out).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(out);
    expect(back).toBeGreaterThan(drop);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "--table=app_setting_restore_tmp");
    expect(bad.status, bad.stderr).toBe(0);
    expect(bad.stdout).toMatch(/할 일: 반려 메일 보내는 곳을[^\n]*시스템 설정/);
    expect(bad.holdLeft).toBe(false);
  });
  it("배포나 비밀 바꾸기가 도는 중이면 되살리지 않고, 남의 잠금은 그대로 둔다", () => {
    for (const lock of ["rotate-1-1", "github-1-1", "deploy-1-1"]) {
      const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { lock });
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
      expect(r.stderr).toContain("unlock.sh");
      expect(r.lock).toBe(lock);
    }
  });
  it("운영 잠금을 맨 먼저 얻고 끝나면 푼다. 운영 DB 를 비운 뒤 멈추면 쥔 채 두고 --release 가 저장 막기와 함께 푼다", () => {
    const ok = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(ok.calls.indexOf(`run jobs create ${LOCK}`)).toBeGreaterThan(-1);
    expect(ok.calls.indexOf(`run jobs create ${LOCK}`)).toBeLessThan(ok.calls.indexOf(`databases create ${HOLD}`));
    expect(ok.lock).toBe("");
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone").lock).toBe("");
    const half = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(half.lock).toMatch(/^restore-/);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: half.lock }).lock).toBe("");
    const other = runRestore(["--release"], "풀기\n", "", { hold: true, lock: "deploy-1-1" });
    expect(other.status).toBe(1);
    expect(other.holdLeft).toBe(true);
    expect(other.lock).toBe("deploy-1-1");
  });
  it("저장 막기를 풀기 전에 되살린 자료의 표를 지금 버전에 맞춘다. 맞추지 못하면 풀지 않고, --release 가 다시 맞춘다", () => {
    const ok = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const mig = ok.calls.indexOf("-migrate --project"), open = ok.calls.indexOf(`databases delete ${HOLD}`);
    expect(ok.calls).toMatch(/run jobs deploy \S+-migrate .*--image=img-serving .*DB_PASSWORD=\S+:5 .*--execute-now --wait/);
    expect(mig).toBeGreaterThan(ok.calls.lastIndexOf("sql import"));
    expect(mig).toBeLessThan(open);
    expect(ok.calls).toMatch(/run jobs delete \S+-migrate/);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "-migrate --project");
    expect(bad.status).not.toBe(0);
    expect(bad.holdLeft).toBe(true);
    expect(bad.lock).toMatch(/^restore-/);
    const still = runRestore(["--release"], "풀기\n", "-migrate --project", { hold: true, lock: bad.lock });
    expect([still.status, still.holdLeft]).toEqual([1, true]);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: still.lock }).holdLeft).toBe(false);
  });
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
  });
});

// 비밀 판 고정: 배포가 「:latest」로 두면 서버마다 켜질 때 다른 판을 읽을 수 있다(로그인 서명 키면 무작위 로그아웃)
function secretVer(svcEnv: unknown[] | null, latest: string | null, env = "SESSION_SECRET") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secver-"));
  // 가장 새 설정(template)은 접속을 못 넘긴 99판, 접속을 받는 버전(r-1)이 svcEnv
  const stale = [ref("SESSION_SECRET", "99"), ref("DB_PASSWORD", "99")];
  const svc = svcEnv ? JSON.stringify({ spec: { template: { spec: { containers: [{ env: stale }] } } }, status: { traffic: [{ revisionName: "r-9", tag: "candidate" }, { revisionName: "r-1", percent: 100 }] } }) : "";
  fs.writeFileSync(path.join(dir, "svc"), svc);
  fs.writeFileSync(path.join(dir, "rev"), JSON.stringify({ spec: { containers: [{ env: svcEnv ?? [] }] } }));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
case "$*" in
  "run services describe"*) [ -s "${dir}/svc" ] && cat "${dir}/svc" || { echo "NOT_FOUND" >&2; exit 1; } ;;
  "run revisions describe r-1 "*) cat "${dir}/rev" ;;
  "secrets versions describe latest"*) ${latest ? `echo "projects/1/secrets/s/versions/${latest}"` : `echo "PERMISSION_DENIED" >&2; exit 1`} ;;
  *) exit 9 ;;
esac
`, { mode: 0o755 });
  return spawnSync("bash", ["-c", `. "${common}"; secret_ver ${env} intranet-session-secret`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
}
const ref = (name: string, key: string) => ({ name, valueFrom: { secretKeyRef: { name: "s", key } } });

describe("비밀 판 고정", () => {
  it("배포 명령에 :latest 가 없다(웹·가져오기 모두 secret_ver 로 판을 정한다)", () => {
    const sh = read("deploy/common.sh");
    for (const name of ["deploy_service", "deploy_job"]) {
      const fn = sh.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))![0];
      expect(fn).not.toMatch(/:latest/);
      expect(fn).toMatch(/d="\$\(secret_ver DB_PASSWORD "\$SECRET_DB_PASS"\)"/);
      expect(fn).toContain("DB_PASSWORD=${SECRET_DB_PASS}:${d}");
    }
  });
  it("운영 웹이 쓰는 판을 그대로 이어 쓴다", () => {
    const r = secretVer([ref("DB_PASSWORD", "2"), ref("SESSION_SECRET", "7")], "9");
    expect(r.stdout).toBe("7");
  });
  it("운영 웹이 latest 면 지금 최신 판 번호로 고정한다", () => {
    expect(secretVer([ref("SESSION_SECRET", "latest")], "9").stdout).toBe("9");
    expect(secretVer(null, "4").stdout).toBe("4");
  });
  it("번호를 읽을 권한이 없으면 latest 로 두고 알린다(배포는 멈추지 않음)", () => {
    const r = secretVer([ref("SESSION_SECRET", "latest")], null);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("latest");
    expect(r.stderr).toContain("rotate-secret.sh");
  });
  it("운영 웹이 있는데 상태를 읽지 못하면 최신 판으로 넘겨짚지 않고 배포를 멈춘다", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secver-"));
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\necho "$*" >> "${dir}/log"\ncase "$*" in "run services describe"*) echo UNAVAILABLE >&2; exit 1;; "sql databases describe"*) echo NOT_FOUND >&2; exit 1;; esac\necho 9\n`, { mode: 0o755 });
    const r = spawnSync("bash", ["-c", `. "${common}"; lock_mine() { :; }; deploy_service --image=x`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(path.join(dir, "log"), "utf8")).not.toContain("run deploy");
  });
});

/**
 * 가짜 gcloud 로 rotate-secret.sh 를 실제로 돌린다. 운영 웹(버전·접속·비밀 판)과 비밀·DB 상태를 파일(state)에 두고 명령마다 바꾼다.
 * noLog: 서버가 「모두 지금 열쇠로 풀림」을 남기지 않음, pinned: 접속이 이전 버전에 묶여 있음, failOn: 그 글자가 든 명령은 실패
 */
type Web = { env: Record<string, string>; secrets: Record<string, number>; label?: string; pinned?: boolean; tag?: boolean; job?: string; db?: string[]; dbs?: string[]; lock?: string };
function rotate(what: string, web: Web, opt: { noLog?: boolean; failOn?: string; input?: string; jobBack?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rotate-"));
  const st = path.join(dir, "state.json");
  fs.writeFileSync(st, JSON.stringify({ rev: 1, dbs: web.dbs ?? [], lock: web.lock ?? "", env: web.env, secrets: web.secrets, label: web.label ?? "", pinned: !!web.pinned, tag: !!web.tag, job: web.job ?? web.env.DB_PASSWORD, db: web.db ?? ["pw" + (web.env.DB_PASSWORD === "latest" ? Object.values(web.secrets)[1] : web.env.DB_PASSWORD)] }));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2); const cmd = a.join(" ");
fs.appendFileSync(${JSON.stringify(path.join(dir, "log"))}, cmd + "\\n");
const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)})); const save = () => fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s));
const flag = (n) => { const x = a.find((v) => v.startsWith("--" + n + "=")); return x && x.slice(n.length + 3); };
const bad = ${JSON.stringify(opt.failOn ?? "")}; if (bad && cmd.includes(bad)) { console.error("실패"); process.exit(1); }
if (cmd.startsWith("run jobs create ${LOCK} ")) { if (s.lock) { console.error("Job already exists."); process.exit(1); } s.lock = flag("labels").split("=")[1]; save(); }
else if (cmd.startsWith("run jobs describe ${LOCK} ")) { if (!s.lock) { console.error("NOT_FOUND"); process.exit(1); } console.log(JSON.stringify({ metadata: { creationTimestamp: "2026-12-28T10:00:00Z", labels: { "p8-lock": s.lock } } })); }
else if (cmd.startsWith("auth print-access-token")) console.log("tok");
else if (cmd.startsWith("run services describe")) {
  const envs = Object.entries(s.env).map(([name, key]) => ({ name, valueFrom: { secretKeyRef: { name: "x", key } } }));
  const rev = "r-" + s.rev;
  console.log(JSON.stringify({ spec: { template: { spec: { containers: [{ env: envs }] } } }, status: { url: "http://web", latestCreatedRevisionName: rev, latestReadyRevisionName: rev, traffic: [s.pinned ? { revisionName: "r-0", percent: 100 } : { revisionName: rev, latestRevision: true, percent: 100 }, ...(s.tag ? [{ revisionName: "r-0", tag: "candidate" }] : [])] } }));
} else if (cmd.startsWith("run services update-traffic")) { s.tag = false; save();
} else if (cmd.startsWith("run services update ")) {
  const was = JSON.stringify(s.env);
  for (const p of (flag("update-secrets") || "").split(",").filter(Boolean)) { const [k, v] = p.split("="); s.env[k] = v.split(":")[1]; }
  if (flag("remove-secrets")) delete s.env[flag("remove-secrets")];
  // 진짜처럼: 바뀐 것이 없으면 새 버전을 만들지 않는다
  if (flag("update-env-vars") || flag("remove-env-vars") || JSON.stringify(s.env) !== was) s.rev++;
  save();
} else if (cmd.startsWith("secrets versions describe latest")) console.log("projects/1/secrets/x/versions/" + s.secrets[flag("secret")]);
else if (cmd.startsWith("secrets versions add")) { fs.readFileSync(0); s.secrets[a[3]]++; save(); console.log("projects/1/secrets/x/versions/" + s.secrets[a[3]]); }
else if (cmd.startsWith("secrets versions access")) console.log("pw" + a[3]);
else if (cmd.startsWith("secrets describe")) console.log(s.label);
else if (cmd.startsWith("secrets update")) { s.label = (flag("update-labels") || "").split("=")[1] || ""; save(); }
else if (cmd.startsWith("sql databases describe")) { if (!s.dbs.includes(a[3])) { console.error("NOT_FOUND"); process.exit(1); } }
else if (cmd.startsWith("sql databases create")) { s.dbs.push(a[3]); save(); }
else if (cmd.startsWith("sql databases delete")) { s.dbs = s.dbs.filter((d) => d !== a[3]); save(); }
else if (cmd.startsWith("run jobs executions list")) { const back = ${JSON.stringify(opt.jobBack ?? "")}; if (back) { s.job = back; save(); } }
else if (cmd.startsWith("run jobs describe")) console.log(JSON.stringify({ spec: { template: { spec: { template: { spec: { containers: [{ env: [{ name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "x", key: s.job } } }] }] } } } } } }));
else if (cmd.startsWith("run jobs update")) { s.job = flag("update-secrets").split(":")[1]; save(); }
// MySQL 8.0 과 같게: RETAIN 은 지금 것을 둘째로 두고 새것을 첫째로, DISCARD 는 둘째를 버린다. 새로 만든 비밀번호는 그 판의 "pw번호"로 본다
else if (cmd.startsWith("sql users set-password")) {
  const p = flag("password"); const id = p && (p.startsWith("pw") ? p : "pw" + Math.max(...Object.values(s.secrets)));
  s.db = a.includes("--discard-dual-password") ? [s.db[0]] : [id, s.db[0]]; save();
}
else if (cmd.startsWith("logging read")) { if (!${!!opt.noLog}) console.log("ok"); }
`, { mode: 0o755 });
  fakeCurl(dir, `JSON.parse(fs.readFileSync(${JSON.stringify(st)}, "utf8")).lock`, `const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)}, "utf8")); s.lock = ""; fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s))`);
  const r = spawnSync("bash", [path.join(root, "deploy/rotate-secret.sh"), PROJECT, what], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ROTATE_STEP_SEC: "0", READ_WAIT_SEC: "0" }, input: opt.input ?? "yes\n", encoding: "utf8",
  });
  const now = JSON.parse(fs.readFileSync(st, "utf8")) as { env: Record<string, string>; secrets: Record<string, number>; label: string; tag: boolean; job: string; db: string[]; dbs: string[]; lock: string };
  return { ...r, now, calls: fs.readFileSync(path.join(dir, "log"), "utf8") };
}

describe("비밀 바꾸기 스크립트(rotate-secret.sh)를 가짜 gcloud 로 돌림", () => {
  const S = /^SECRET_SESSION=(.+)$/m.exec(read("deploy/config.env"))![1], D = /^SECRET_DB_PASS=(.+)$/m.exec(read("deploy/config.env"))![1];
  const base = (over: Partial<Web> = {}): Web => ({ env: { SESSION_SECRET: "3", DB_PASSWORD: "5" }, secrets: { [S]: 3, [D]: 5 }, ...over });

  it("session: 새 키와 예전 키를 함께 넣고, 서버의 확인 글을 본 뒤 예전 키를 뺀다", () => {
    const r = rotate("session", base());
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
    const c = r.calls;
    expect(c.indexOf(`SESSION_SECRET=${S}:4,SESSION_SECRET_PREV=${S}:3`)).toBeGreaterThan(0);
    expect(c.indexOf("logging read")).toBeLessThan(c.indexOf("--remove-secrets=SESSION_SECRET_PREV"));
    expect(c).toContain("revision_name=r-2");
    expect(read("deploy/rotate-secret.sh")).toContain(`SECRETS_OK="${SECRETS_OK}"`);
    expect(read("src/lib/secretBox.ts")).toContain("SESSION_SECRET_PREV");
  });
  it("session: 확인 글이 없으면 예전 키를 남기고 멈추고, 다시 돌리면 새 키를 또 만들지 않고 이어서 한다", () => {
    const stop = rotate("session", base(), { noLog: true });
    expect(stop.status).toBe(1);
    expect(stop.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5", SESSION_SECRET_PREV: "3" });
    const again = rotate("session", { env: stop.now.env, secrets: stop.now.secrets });
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.calls).not.toContain("versions add");
    expect(again.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
  });
  it("접속이 가장 새 버전으로 가고 있지 않으면(배포 실패·되돌림) 아무것도 바꾸지 않는다", () => {
    for (const what of ["session", "db", "pin"]) {
      const r = rotate(what, base({ pinned: true }));
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/versions add|set-password|services update|jobs update/);
    }
  });
  it("db: 예전 비밀번호도 함께 통하게 넣고, 웹과 가져오기를 옮긴 뒤 막는다", () => {
    const r = rotate("db", base());
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env.DB_PASSWORD).toBe("6");
    const at = (re: RegExp) => r.calls.split("\n").findIndex((l) => re.test(l));
    const to6 = `DB_PASSWORD=[^ ,]*:6`;
    const order = [/--retain-password/, new RegExp(`services update .*${to6}`), new RegExp(`jobs update .*${to6}`), /executions list/, /--discard-dual-password/].map(at);
    expect(order[0], r.calls).toBeGreaterThan(-1);
    expect(order, r.calls).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });
  it("db: 어느 단계에서 멈춰도 웹·가져오기가 쓰는 비밀번호가 DB 에서 계속 통하고, 다시 돌리면 같은 새 비밀번호로 끝낸다", () => {
    const alive = (n: { env: Record<string, string>; job: string; db: string[] }) => { expect(n.db).toContain(`pw${n.env.DB_PASSWORD}`); expect(n.db).toContain(`pw${n.job}`); };
    for (const failOn of ["--update-labels", "--retain-password", "services update ", `jobs update`, "executions list", "--discard-dual-password", "--remove-labels"]) {
      const stop = rotate("db", base(), { failOn });
      expect(stop.status, failOn).not.toBe(0);
      alive(stop.now);
      // 이어서 하다 같은 곳에서 한 번 더 멈춰도 마찬가지
      const twice = rotate("db", stop.now, { failOn });
      alive(twice.now);
      const again = rotate("db", twice.now);
      expect(again.status, `${failOn}: ${again.stdout}${again.stderr}`).toBe(0);
      alive(again.now);
      expect(again.now.db).toHaveLength(1);
      expect(again.now.label).toBe("");
      expect(again.now.job).toBe(again.now.env.DB_PASSWORD);
      if (!/labels|jobs/.test(failOn)) expect(again.calls).not.toContain("versions add");
    }
  });
  it("db: 웹은 옮겼고 가져오기는 아직이면 새로 바꾸지 않고 이어서 한다. 적어 둔 것과 웹의 판이 맞지 않으면 멈춘다", () => {
    const half = { ...base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "6" }, secrets: { [S]: 3, [D]: 6 } }), label: "5-6", job: "5", db: ["pw6", "pw5"] };
    const r = rotate("db", half);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.calls).not.toContain("versions add");
    expect(r.now).toMatchObject({ job: "6", db: ["pw6"], label: "" });
    const odd = rotate("db", { ...half, label: "1-2" });
    expect(odd.status).toBe(1);
    expect(odd.calls).not.toMatch(/set-password|versions add|jobs update/);
  });
  it("db: 예전 비밀번호를 막은 뒤 마무리 기록만 실패했으면, 다시 돌려도 예전 비밀번호를 되살리지 않고 막기만 이어서 한다", () => {
    const stop = rotate("db", base(), { failOn: "--remove-labels" });
    expect(stop.now).toMatchObject({ db: ["pw6"], label: "5-6-close" });
    const again = rotate("db", stop.now);
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.calls).not.toMatch(/--retain-password|versions add|services update /);
    expect(again.now).toMatchObject({ db: ["pw6"], label: "" });
    // 그 사이 웹이나 가져오기가 예전 판으로 돌아가 있으면 막지 않고 멈춘다
    const odd = rotate("db", { ...stop.now, db: ["pw6", "pw5"], job: "5" });
    expect(odd.status).toBe(1);
    expect(odd.calls).not.toContain("--discard-dual-password");
  });
  it("바꾸는 동안 운영 잠금을 쥐고(웹 상태를 읽기 전에) 끝나거나 멈추면 푼다. 접속이 이전 버전에 묶여 있으면 바꾸지 않는다", () => {
    for (const what of ["pin", "session", "db"]) {
      const r = rotate(what, base());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.calls.indexOf(`run jobs create ${LOCK}`)).toBeGreaterThan(-1);
      expect(r.calls.indexOf(`run jobs create ${LOCK}`)).toBeLessThan(r.calls.search(/run services describe [^\n]*--format=json/));
      expect(r.now.lock).toBe("");
      const busy = rotate(what, base({ pinned: true }));
      expect(busy.status).toBe(1);
      expect(busy.stdout).toContain("바뀐 것은 없습니다");
      expect(busy.calls).not.toMatch(/versions add|services update |jobs update/);
      expect(busy.now.lock).toBe("");
    }
  });
  it("다른 일이 잠금을 쥐고 있거나 되살리는 중이면 하지 않는다", () => {
    for (const lock of ["github-1-1", "restore-1-1", "rotate-1-1"]) {
      const r = rotate("db", base({ lock }));
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/versions add|set-password|services update/);
      expect(r.now.lock).toBe(lock);
    }
    const held = rotate("db", base({ dbs: [HOLD] }));
    expect(held.status).toBe(1);
    expect(held.calls).not.toContain("versions add");
    expect(held.now.lock).toBe("");
  });
  it("db: 막기 바로 앞에 가져오기가 예전 판으로 돌아가 있으면 예전 비밀번호를 막지 않는다", () => {
    const r = rotate("db", base(), { jobBack: "5" });
    expect(r.status).toBe(1);
    expect(r.calls).not.toContain("--discard-dual-password");
    expect(r.now.db).toContain("pw5");
  });
  it("session: 두 키가 같은 판으로 남아 있으면 하던 것으로 보지 않고 새 키를 만든다", () => {
    const r = rotate("session", base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "5", SESSION_SECRET_PREV: "3" } }));
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
  });
  it("latest 로 돌던 중이면 새 판을 만들기 전에 웹·가져오기를 지금 판 번호로 고정한다. 고정하지 못하면 새 판을 만들지 않는다", () => {
    const loose = () => base({ env: { SESSION_SECRET: "latest", DB_PASSWORD: "latest" }, job: "latest" });
    for (const what of ["session", "db"]) {
      const stop = rotate(what, loose(), { failOn: "services update " });
      expect(stop.status).toBe(1);
      expect(stop.calls).not.toContain("versions add");
      const r = rotate(what, loose());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      const pin = r.calls.indexOf(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
      expect(pin).toBeGreaterThan(0);
      expect(pin).toBeLessThan(r.calls.indexOf("versions add"));
      expect(r.calls.indexOf(`DB_PASSWORD=${D}:5`, pin + 60)).toBeLessThan(r.calls.indexOf("versions add"));
    }
  });
  it("시험 주소(태그)를 새 판을 만들기 전에 없앤다. 없애지 못하면 바꾸지 않는다", () => {
    for (const what of ["session", "db"]) {
      const r = rotate(what, base({ tag: true }));
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.now.tag).toBe(false);
      expect(r.calls.indexOf("--clear-tags")).toBeLessThan(r.calls.indexOf("versions add"));
      const no = rotate(what, base({ tag: true }), { failOn: "--clear-tags" });
      expect(no.status).toBe(1);
      expect(no.calls).not.toContain("versions add");
    }
  });
  it("pin: 이미 번호면 더 새 판이 있어도 그대로, latest 면 지금 최신 번호, 못 읽으면 멈춘다", () => {
    const kept = rotate("pin", base({ secrets: { [S]: 9, [D]: 9 } }));
    expect(kept.status, kept.stderr).toBe(0);
    expect(kept.now.env).toEqual({ SESSION_SECRET: "3", DB_PASSWORD: "5" });
    expect(kept.calls).toMatch(new RegExp(`jobs update .*${D}:5`));
    expect(rotate("pin", base({ env: { SESSION_SECRET: "latest", DB_PASSWORD: "5" } })).now.env).toEqual({ SESSION_SECRET: "3", DB_PASSWORD: "5" });
    const none = rotate("pin", base({ env: { SESSION_SECRET: "3" } }));
    expect(none.status).not.toBe(0);
    expect(none.calls).not.toMatch(/services update|jobs update/);
  });
});

/** 배포 함수(common.sh)를 가짜 gcloud 로 돌림. lock: 이미 있는 잠금, stolen: 올리는 사이 누가 잠금을 풀고 다른 일이 얻음 */
function deployFn(cmd: string, o: { lock?: string; stolen?: boolean; readFail?: boolean; job?: boolean; swapTo?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deployfn-"));
  const rev = JSON.stringify({ spec: { containers: [{ env: [ref("SESSION_SECRET", "3"), ref("DB_PASSWORD", "5"), { name: "APP_COMMIT", value: "웹커밋" }] }] } });
  if (o.lock) fs.writeFileSync(path.join(dir, "lock"), o.lock);
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${dir}/log"
${o.readFail ? `case "$*" in "run jobs"*"${LOCK} "*) echo UNAVAILABLE >&2; exit 1 ;; esac` : ""}
${fakeLock(dir)}case "$*" in
  "run services describe"*) echo '{"status":{"traffic":[{"revisionName":"r-1","percent":100}]}}' ;;
  "run revisions describe"*) echo '${rev}' ;;
  "run jobs describe"*) ${o.job === false ? "echo NOT_FOUND >&2; exit 1" : ":"} ;;
  "run deploy"*|"run jobs deploy"*) ${o.stolen ? `echo rotate-9-9 > "${dir}/lock"` : ":"} ;;
esac
`, { mode: 0o755 });
  fakeLockCurl(dir, o.swapTo);
  const r = spawnSync("bash", ["-c", `. "${common}"; ${cmd}`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READ_WAIT_SEC: "0" }, encoding: "utf8" });
  return { ...r, dir, lock: fs.existsSync(path.join(dir, "lock")) ? fs.readFileSync(path.join(dir, "lock"), "utf8").trim() : "", calls: fs.existsSync(path.join(dir, "log")) ? fs.readFileSync(path.join(dir, "log"), "utf8") : "" };
}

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

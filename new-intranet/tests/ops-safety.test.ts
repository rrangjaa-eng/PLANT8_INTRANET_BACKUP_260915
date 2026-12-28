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
function runRestore(args: string[], answer = "", failOn = "", start: { hold?: boolean; noLive?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const log = path.join(dir, "log");
  const dbs = path.join(dir, "dbs");
  fs.mkdirSync(dbs);
  if (!start.noLive) fs.writeFileSync(path.join(dbs, DB), "");
  if (start.hold) fs.writeFileSync(path.join(dbs, HOLD), "");
  const fail = failOn ? `case "$*" in *"${failOn}"*) echo 실패 >&2; exit 1;; esac\n` : "";
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
${fail}case "$1 $2 $3" in
  "sql databases create") touch "${dbs}/$4"; echo op-1; exit 0;;
  "sql databases delete") [ -e "${dbs}/$4" ] && { rm -f "${dbs}/$4"; exit 0; }; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
  "sql databases describe") [ -e "${dbs}/$4" ] && exit 0; echo "NOT_FOUND: database does not exist" >&2; exit 1;;
esac
case "$*" in
  *"executions list"*) exit 0;;
  *"scheduler jobs describe"*"value(state)"*) echo ENABLED; exit 0;;
esac
echo op-1
`, { mode: 0o755 });
  const r = spawnSync("bash", [path.join(root, "deploy/restore-db.sh"), PROJECT, ...args], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, input: answer, encoding: "utf8",
  });
  return { ...r, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "", holdLeft: fs.existsSync(path.join(dbs, HOLD)) };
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
    expect(waits).toBe(9); // 저장 막기 표시·복제·내보내기·백업·사라질 변경 기록 내보내기 둘·DB 만들기·들여오기·변경 기록 다시 넣기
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
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
  });
});

// 비밀 판 고정: 배포가 「:latest」로 두면 서버마다 켜질 때 다른 판을 읽을 수 있다(로그인 서명 키면 무작위 로그아웃)
function secretVer(svcEnv: unknown[] | null, latest: string | null, env = "SESSION_SECRET") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secver-"));
  const svc = svcEnv ? JSON.stringify({ spec: { template: { spec: { containers: [{ env: svcEnv }] } } } }) : "";
  fs.writeFileSync(path.join(dir, "svc"), svc);
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
case "$*" in
  "run services describe"*) [ -s "${dir}/svc" ] && cat "${dir}/svc" || { echo "NOT_FOUND" >&2; exit 1; } ;;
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
      expect(fn).toMatch(/\$\(secret_ver DB_PASSWORD "\$SECRET_DB_PASS"\)/);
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
  it("판 바꾸기 스크립트는 예전 키를 SESSION_SECRET_PREV 로 함께 넣었다가 확인 뒤 뺀다(이름은 secretBox 와 같음)", () => {
    const sh = read("deploy/rotate-secret.sh");
    expect(read("src/lib/secretBox.ts")).toContain("SESSION_SECRET_PREV");
    const add = sh.indexOf("SESSION_SECRET_PREV=${SECRET_SESSION}:${OLD}");
    const check = sh.indexOf('jsonPayload.message:\\"[settings]\\"');
    const remove = sh.indexOf("--remove-secrets=SESSION_SECRET_PREV");
    expect(add).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(add);
    expect(remove).toBeGreaterThan(check);
    expect(spawnSync("bash", ["-n", "deploy/rotate-secret.sh"]).status).toBe(0);
  });
});

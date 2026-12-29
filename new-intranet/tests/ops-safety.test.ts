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
import { DB, common, read, workflow } from "./opsFakes";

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

describe("예전 서버 업로드 통로·15분 실행", () => {
  it("자동 배포가 웹 트래픽을 옮긴 뒤 업로드 통로도 같은 이미지로 갱신한다(배포 계정이 그 계정으로 실행할 권한을 받는다)", () => {
    const traffic = workflow.indexOf("shift_traffic");
    const upload = workflow.indexOf("follow_web\n");
    expect(traffic).toBeGreaterThan(0);
    expect(upload).toBeGreaterThan(traffic);
    // 자동 배포 설정과 가져오기 설치 가운데 어느 것을 나중에 돌려도 권한이 빠지지 않는다
    for (const f of ["setup-github-deploy.sh", "setup-sync.sh"])
      for (const sa of ["JOB_SA", "EC2_SA"]) expect(read(`deploy/${f}`), f).toContain(`deploy_acts_as "$${sa}"`);
    const sync = read("deploy/setup-sync.sh");
    expect(sync.indexOf('deploy_acts_as "$JOB_SA"')).toBeGreaterThan(sync.indexOf('sa_make "$JOB_SA"'));
    expect(read("deploy/common.sh")).toMatch(/deploy_acts_as\(\) \{[\s\S]*?--role=roles\/iam\.serviceAccountUser/);
    expect(read("deploy/common.sh")).toMatch(/update_upload\(\) \{[\s\S]*?--update-env-vars="APP_COMMIT=/);
  });
  it("setup-sync.sh 는 꺼져 있던 15분 실행을 켜지 않는다(돌려 보는 시험은 ops-steps)", () => {
    const sh = read("deploy/setup-sync.sh");
    // 되살리기가 안 끝나 꺼 둔 것인지까지 보는 한 곳(common.sh sched_off)을 쓴다
    expect(sh).toMatch(/SCHED_OFF="\$\(sched_off\)"/);
    expect(read("deploy/common.sh")).toMatch(/\nsched_off\(\) \{[\s\S]*?db_has "\$HOLD_DB"/);
    expect(sh.split("\n").filter((l) => /^\s*(locked |gtry |retry )?gcloud scheduler jobs resume/.test(l))).toEqual([]);
  });
});

describe("응답을 보낸 뒤로 미루는 일", () => {
  it("웹 서버 코드는 next/server 의 after 를 쓰지 않는다: 운영(Cloud Run)은 응답 뒤 CPU 를 멈춰 일이 끝나지 않을 수 있다", () => {
    const files = fs.readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    const bad = files.filter((f) => /import\s*\{[^}]*\b(?:unstable_)?after\b[^}]*\}\s*from\s*["']next\/server["']/.test(fs.readFileSync(`src/${f}`, "utf8")));
    expect(bad).toEqual([]);
  });
});

/**
 * 운영 안전장치가 빠지지 않게 본다(2026-12-17 다른 분야 빈틈 전수조사).
 *  - 다른 분야 S-03: 부품 보안 점검이 자동 배포 검사에 있고, 부품 갱신 알림이 켜져 있다
 *  - 다른 분야 S-02: 웹은 웹 전용 계정으로 뜨고, 어떤 스크립트도 프로젝트 기본 계정에 비밀·DB 권한을 주지 않는다
 *  - 다른 분야 B-01: 배포 전에 운영 DB 보호 설정을 확인하고, 빠졌으면 멈춘다
 *  - 다른 분야 O-01: 경보 정의(deploy/alerts)의 빈칸을 설치 스크립트가 모두 채운다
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

describe("부품 보안 (다른 분야 S-03)", () => {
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

describe("웹 전용 계정 (다른 분야 S-02)", () => {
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
const good = { settings: { deletionProtectionEnabled: true, backupConfiguration: { enabled: true, binaryLogEnabled: true, backupRetentionSettings: { retainedBackups: 30 } } } };

describe("운영 DB 보호 확인 (다른 분야 B-01)", () => {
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

describe("경보 정의 (다른 분야 O-01)", () => {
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
  it("안내서에 경보마다 할 일이 있다", () => {
    const ops = read("docs/operations.md");
    for (const f of files) {
      const doc: string = JSON.parse(read(`deploy/alerts/${f}`)).documentation.content;
      for (const m of doc.matchAll(/「([^」]+)」/g)) if (!/로그인 하기/.test(m[1])) expect(ops, `${f}: ${m[1]}`).toContain(`## ${m[1]}`);
    }
  });
});

const PROJECT = /^PROJECT_ID=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
/** 가짜 gcloud(부른 인자를 log 에 적고 늘 성공)로 되살리기 스크립트를 돌린다 */
function runRestore(args: string[], answer = "", failOn = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const log = path.join(dir, "log");
  const fail = failOn ? `case "$*" in *"${failOn}"*) echo 실패 >&2; exit 1;; esac\n` : "";
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\necho "$*" >> "${log}"\n${fail}echo op-1\n`, { mode: 0o755 });
  const r = spawnSync("bash", [path.join(root, "deploy/restore-db.sh"), PROJECT, ...args], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, input: answer, encoding: "utf8",
  });
  return { ...r, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "" };
}

describe("DB 되살리기 스크립트 (다른 분야 B-02)", () => {
  it("한국 시간을 UTC로 바르게 바꿔 복제한다(9시간 앞)", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("2026-12-20T06:00:00Z");
    expect(r.calls).toMatch(/sql instances clone \S+ \S+-at-12201500-r\d{8} --point-in-time=2026-12-20T06:00:00Z --async/);
  });
  it("오래 걸리는 작업은 끝까지 기다린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(r.status, r.stderr).toBe(0);
    const waits = r.calls.split("\n").filter((l) => l.startsWith("sql operations wait")).length;
    expect(waits).toBe(5); // 복제·내보내기·백업·DB 만들기·들여오기
  });
  it("운영 DB는 비운 뒤 들여오고, 끝나면 자동 가져오기를 다시 켜고 버킷 권한을 뗀다", () => {
    const c = runRestore(["2026-12-20 15:00"], "되살리기\n").calls;
    const i = (s: string) => c.indexOf(s);
    expect(i("scheduler jobs pause")).toBeGreaterThan(-1);
    expect(i("sql databases delete")).toBeLessThan(i("sql databases create"));
    expect(i("sql databases create")).toBeLessThan(i("sql import sql"));
    expect(i("scheduler jobs resume")).toBeGreaterThan(i("sql import sql"));
    expect(c).toContain("remove-iam-policy-binding");
  });
  it("들여오기가 실패해도 자동 가져오기를 다시 켜고 실패로 끝난다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(r.status).not.toBe(0);
    expect(r.calls).toContain("scheduler jobs resume");
  });
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete/);
  });
});
